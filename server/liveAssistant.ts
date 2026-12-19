import type http from 'node:http';
import { Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import { getGeminiClient } from './gemini.ts';
import { maskGeminiKey } from './aiClientFactory.ts';
import { buildOnDemandAppContext } from './appSelfAwareness.ts';
import {
  extractValidUserGeminiKey,
  runWithUserGeminiKey,
} from './requestGeminiContext.ts';

const LIVE_ASSISTANT_MODEL = 'gemini-3.8-live';
const MAX_CONCURRENT_LIVE_SESSIONS = 16;

interface ClientLivePacket {
  type?: 'config' | 'audio' | 'image' | 'text' | 'end_turn';
  audio?: string; // base64 16kHz 16-bit PCM mono
  image?: string; // base64 JPEG frame / cropped screen selection
  mimeType?: string;
  text?: string;
  userName?: string;
  studentClass?: string;
  voiceName?: string;
  userApiKey?: string;
}

const ALLOWED_VOICES = new Set(['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir']);

function buildLiveSystemInstruction(userName?: string, studentClass?: string): string {
  const student = userName?.trim() || 'Student';
  const cls = studentClass?.trim() ? ` (${studentClass.trim()})` : '';
  return [
    `You are an independent, natural, real-time AI voice assistant helping ${student}${cls} via Gemini Live.`,
    'Speak warmly, clearly, and naturally in the exact language the user speaks (Hindi, Hinglish, or English).',
    'Adapt freely to what is shared on screen: if it is a study question, MCQ, or math problem, solve it accurately step-by-step; if it is a short video, reel, meme, or casual screen, respond directly and conversationally without forcing any structured breakdown.',
    'Keep spoken answers crisp, accurate, and easy to follow without rambling.',
  ].join('\n');
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket send races
    }
  }
}

export function attachLiveAssistantWebSocket(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 6 * 1024 * 1024, // up to 6MB for high-res cropped screen frames
  });

  let activeSessions = 0;

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws/live-assistant') {
      return;
    }
    if (activeSessions >= MAX_CONCURRENT_LIVE_SESSIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs) => {
    activeSessions += 1;
    let liveSession: Awaited<ReturnType<ReturnType<typeof getGeminiClient>['live']['connect']>> | null =
      null;
    let sessionPromise: Promise<
      Awaited<ReturnType<ReturnType<typeof getGeminiClient>['live']['connect']>>
    > | null = null;
    let closed = false;
    let lastImageSentMs = 0;
    let socketUserKey: string | undefined;

    const closeAll = () => {
      if (closed) return;
      closed = true;
      activeSessions = Math.max(0, activeSessions - 1);
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
      if (clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.close();
        } catch {
          // ignore
        }
      }
    };

    const ensureSession = (opts?: {
      userName?: string;
      studentClass?: string;
      voiceName?: string;
    }) => {
      if (sessionPromise) return sessionPromise;
      const ai = runWithUserGeminiKey(socketUserKey, () => getGeminiClient());
      const chosenVoice =
        opts?.voiceName && ALLOWED_VOICES.has(opts.voiceName) ? opts.voiceName : 'Zephyr';

      sessionPromise = ai.live
        .connect({
          model: LIVE_ASSISTANT_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: chosenVoice },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: buildLiveSystemInstruction(opts?.userName, opts?.studentClass),
          },
          callbacks: {
            onopen: () => {
              if (!closed) {
                safeSend(clientWs, { type: 'ready', model: LIVE_ASSISTANT_MODEL });
              }
            },
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeSend(clientWs, {
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                safeSend(clientWs, {
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSend(clientWs, {
                    type: 'audio',
                    audio: part.inlineData.data,
                    mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                  });
                }
                if (part.text) {
                  safeSend(clientWs, { type: 'text', text: part.text });
                }
              }
              if (content?.interrupted) {
                safeSend(clientWs, { type: 'interrupted' });
              }
              if (content?.turnComplete) {
                safeSend(clientWs, { type: 'turn_complete' });
              }
            },
            onerror: (err: unknown) => {
              const msg =
                err instanceof Error ? err.message : 'Gemini Live connection interrupted.';
              safeSend(clientWs, { type: 'error', message: msg });
            },
            onclose: () => {
              if (!closed) {
                safeSend(clientWs, { type: 'closed' });
                closeAll();
              }
            },
          },
        })
        .then((session) => {
          if (closed) {
            try {
              session.close();
            } catch {
              // ignore
            }
            return session;
          }
          liveSession = session;
          return session;
        })
        .catch((err) => {
          const msg =
            err instanceof Error ? err.message : 'Could not connect to Gemini Live API.';
          safeSend(clientWs, { type: 'error', message: msg });
          closeAll();
          throw err;
        });

      return sessionPromise;
    };

    // Idle keepalive ping so mobile networks/Render proxies keep WebSocket alive
    const pingTimer = setInterval(() => {
      if (clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 25_000);

    clientWs.on('message', async (raw) => {
      if (closed) return;
      let packet: ClientLivePacket;
      try {
        packet = JSON.parse(raw.toString()) as ClientLivePacket;
      } catch {
        return;
      }

      try {
        if (packet.type === 'config') {
          if (typeof packet.userApiKey === 'string' && packet.userApiKey.trim()) {
            const validKey = extractValidUserGeminiKey(packet.userApiKey);
            if (!validKey) {
              safeSend(clientWs, {
                type: 'error',
                message: 'Your saved personal Gemini API key appears invalid. Please update it in Settings > SECRETS.',
              });
              closeAll();
              return;
            }
            socketUserKey = validKey;
          }
          await ensureSession({
            userName: packet.userName,
            studentClass: packet.studentClass,
            voiceName: packet.voiceName,
          });
          return;
        }

        const session = await ensureSession();
        if (closed) return;

        if (packet.type === 'audio' && typeof packet.audio === 'string' && packet.audio.length > 0) {
          session.sendRealtimeInput({
            audio: {
              data: packet.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
          return;
        }

        if (packet.type === 'image' && typeof packet.image === 'string' && packet.image.length > 20) {
          // Respect Live API 1 FPS video/frame rate guidance
          const now = Date.now();
          if (now - lastImageSentMs < 900) {
            return;
          }
          lastImageSentMs = now;
          const cleanBase64 = packet.image.replace(/^data:[^;]+;base64,/, '');
          session.sendRealtimeInput({
            video: {
              data: cleanBase64,
              mimeType:
                packet.mimeType === 'image/png' || packet.mimeType === 'image/webp'
                  ? packet.mimeType
                  : 'image/jpeg',
            },
          });
          if (typeof packet.text === 'string' && packet.text.trim()) {
            const rawText = packet.text.trim().slice(0, 1000);
            const appContext = buildOnDemandAppContext({
              userText: rawText,
              isPersonalKey: Boolean(socketUserKey),
              maskedPersonalKey: maskGeminiKey(socketUserKey),
            });
            session.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [{ text: appContext ? `${appContext}\n\n${rawText}` : rawText }],
                },
              ],
              turnComplete: true,
            });
          }
          return;
        }

        if (packet.type === 'text' && typeof packet.text === 'string' && packet.text.trim()) {
          const rawText = packet.text.trim().slice(0, 2000);
          const appContext = buildOnDemandAppContext({
            userText: rawText,
            isPersonalKey: Boolean(socketUserKey),
            maskedPersonalKey: maskGeminiKey(socketUserKey),
          });
          session.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [{ text: appContext ? `${appContext}\n\n${rawText}` : rawText }],
              },
            ],
            turnComplete: true,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Live session error.';
        safeSend(clientWs, { type: 'error', message: msg });
      }
    });

    clientWs.on('close', () => {
      clearInterval(pingTimer);
      closeAll();
    });

    clientWs.on('error', () => {
      clearInterval(pingTimer);
      closeAll();
    });
  });

  return wss;
}
