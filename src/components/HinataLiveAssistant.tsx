import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Crop,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Minus,
  PenTool,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import chubbyHinataSticker from '../assets/images/chubby_hinata_sticker.png';
import { api, getActiveApiBaseUrl } from '../services/api';
import { RichAiText } from './RichAiText';
import { WhiteboardTutorModal } from './WhiteboardTutorModal';
import {
  evaluateWhiteboardAutoTrigger,
  type WhiteboardAutoTriggerReason,
  type WhiteboardInitialImage,
} from '../types/whiteboardTutor';
import {
  isNativeHinataAssistantAvailable,
  nativeHinataAssistant,
  type HinataAssistantStatus,
} from '../services/nativeHinataAssistant';
import { getPersonalGeminiKey, getPersonalKeyHeaders } from '../utils/userApiKeyStore';
import { directScreenAsk } from '../services/directUserGemini';

export const MAX_POPUP_IMAGES = 10;

export interface StagedPopupImage {
  id: string;
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png';
}

interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreviews?: string[];
  isLiveTranscript?: boolean;
  modelLabel?: string;
}

interface HinataLiveAssistantProps {
  open: boolean;
  minimized: boolean;
  userName?: string | null;
  studentClass?: string | null;
  pendingScreenImage?: {
    imageBase64: string;
    mimeType: 'image/jpeg' | 'image/png';
    autoOpenCropper?: boolean;
  } | null;
  onClearPendingScreenImage: () => void;
  onAskInApp?: (payload: { prompt: string; images: StagedPopupImage[] }) => void;
  onOpenSheet: () => void;
  onMinimize: () => void;
  onCloseCompletely: () => void;
}

function buildLiveWsUrl(): string {
  const apiBase = getActiveApiBaseUrl();
  if (apiBase && (apiBase.startsWith('https://') || apiBase.startsWith('http://'))) {
    return `${apiBase.replace(/^http/, 'ws').replace(/\/$/, '')}/ws/live-assistant`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/live-assistant`;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pcm24kBase64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(len / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function HinataLiveAssistant({
  open,
  minimized,
  userName,
  studentClass,
  pendingScreenImage,
  onClearPendingScreenImage,
  onAskInApp,
  onOpenSheet,
  onMinimize,
  onCloseCompletely,
}: HinataLiveAssistantProps) {
  const isNative = isNativeHinataAssistantAvailable();
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [inputText, setInputText] = useState('');
  const [stagedImages, setStagedImages] = useState<StagedPopupImage[]>([]);
  const [asking, setAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nativeStatus, setNativeStatus] = useState<HinataAssistantStatus | null>(null);
  const [isPreConnected, setIsPreConnected] = useState(false);
  const [preExtractingImages, setPreExtractingImages] = useState(false);
  const [drawExplainMode, setDrawExplainMode] = useState(false);
  const [whiteboardModalState, setWhiteboardModalState] = useState<{
    open: boolean;
    prompt: string;
    images: WhiteboardInitialImage[];
    reason: WhiteboardAutoTriggerReason;
  }>({ open: false, prompt: '', images: [], reason: 'none' });

  // Interactive resizable screen region selector (draw -> adjust 4 corners/4 edges/move -> confirm)
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [cropRect, setCropRect] = useState<{
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  const cropDragRef = useRef<{
    mode: 'draw' | 'tl' | 'tr' | 'bl' | 'br' | 'left' | 'right' | 'top' | 'bottom' | 'move';
    originX: number;
    originY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLInputElement | null>(null);

  // Background pre-extraction cache while user is typing
  const preExtractedRef = useRef<{
    signature: string;
    combinedContext: string;
    promise?: Promise<string>;
  }>({ signature: '', combinedContext: '' });

  // Gemini Live API (gemini-3.8-live) real-time audio refs (useRef to avoid stale closures)
  const [liveState, setLiveState] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveSpeaking, setLiveSpeaking] = useState(false);
  const [liveInputTranscript, setLiveInputTranscript] = useState('');
  const [liveOutputTranscript, setLiveOutputTranscript] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const outputTranscriptBufferRef = useRef<string>('');
  const inputTranscriptBufferRef = useRef<string>('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Draggable minimized chubby Hinata sticker position (NO CIRCLE!)
  const [stickerPos, setStickerPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 96) : 280,
    y: typeof window !== 'undefined' ? Math.max(120, Math.round(window.innerHeight * 0.62)) : 420,
  }));
  const stickerDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const restoreKeyboardFocus = useCallback(() => {
    const attemptFocus = () => {
      const el = promptInputRef.current;
      if (!el) return;
      try {
        el.removeAttribute('readonly');
        el.focus({ preventScroll: false });
        const len = el.value.length;
        el.setSelectionRange?.(len, len);
      } catch {
        // ignore selection errors
      }
      if (isNative) {
        void nativeHinataAssistant.requestInputFocus();
      }
    };
    setTimeout(attemptFocus, 60);
    setTimeout(attemptFocus, 210);
  }, [isNative]);

  const focusPromptInput = restoreKeyboardFocus;

  const addStagedImages = useCallback(
    (incoming: Array<{ dataUrl: string; base64: string; mimeType: 'image/jpeg' | 'image/png' }>) => {
      if (incoming.length === 0) return;
      setStagedImages((prev) => {
        const next = [...prev];
        let added = 0;
        for (const item of incoming) {
          if (next.length >= MAX_POPUP_IMAGES) break;
          if (!item.base64) continue;
          if (next.some((existing) => existing.base64 === item.base64)) continue;
          next.push({
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl: item.dataUrl,
            base64: item.base64,
            mimeType: item.mimeType,
          });
          added += 1;
        }
        if (added === 0 && prev.length >= MAX_POPUP_IMAGES) {
          setErrorMsg(`Maximum ${MAX_POPUP_IMAGES} images can be attached at one time in the popup.`);
        }
        return next;
      });
      focusPromptInput();
    },
    [focusPromptInput]
  );

  const refreshNativeStatus = useCallback(async () => {
    if (!isNative) return;
    const st = await nativeHinataAssistant.getStatus();
    setNativeStatus(st);
  }, [isNative]);

  // Pre-connect / pre-warm StudyQuiz AI server the exact instant the popup opens (before pressing Send!)
  useEffect(() => {
    if (!open) return;
    void refreshNativeStatus();
    let cancelled = false;
    const apiBase = getActiveApiBaseUrl();
    const url = apiBase ? `${apiBase}/api/assistant/prewarm` : '/api/assistant/prewarm';
    fetch(url, { method: 'GET' })
      .then((res) => {
        if (!cancelled && res.ok) {
          setIsPreConnected(true);
        }
      })
      .catch(() => {
        // Ignore background prewarm network errors
      });
    return () => {
      cancelled = true;
    };
  }, [open, refreshNativeStatus]);

  // Background vision pre-extraction while the user is typing their question
  useEffect(() => {
    if (stagedImages.length === 0) {
      preExtractedRef.current = { signature: '', combinedContext: '' };
      setPreExtractingImages(false);
      return;
    }
    const signature = stagedImages
      .map((img) => `${img.base64.length}:${img.base64.slice(0, 32)}`)
      .join('|');
    if (preExtractedRef.current.signature === signature && preExtractedRef.current.combinedContext) {
      return;
    }

    let cancelled = false;
    setPreExtractingImages(true);
    const apiBase = getActiveApiBaseUrl();
    const url = apiBase ? `${apiBase}/api/chat/extract-images` : '/api/chat/extract-images';

    const extractionPromise = fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getPersonalKeyHeaders() },
      body: JSON.stringify({
        images: stagedImages.map((img) => ({
          data: img.base64,
          mimeType: img.mimeType,
        })),
      }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { combinedContext?: string };
        const ctx = typeof data.combinedContext === 'string' ? data.combinedContext.trim() : '';
        if (!cancelled && ctx) {
          preExtractedRef.current = { signature, combinedContext: ctx };
        }
        return ctx;
      })
      .catch(() => '')
      .finally(() => {
        if (!cancelled) {
          setPreExtractingImages(false);
        }
      });

    preExtractedRef.current = {
      signature,
      combinedContext: '',
      promise: extractionPromise,
    };

    return () => {
      cancelled = true;
    };
  }, [stagedImages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, liveOutputTranscript, asking]);

  const stopScheduledPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.clear();
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    setLiveSpeaking(false);
  }, []);

  const stopLiveVoice = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    stopScheduledPlayback();
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setLiveState('idle');
    setLiveSpeaking(false);
    setLiveInputTranscript('');
    setLiveOutputTranscript('');
    outputTranscriptBufferRef.current = '';
    inputTranscriptBufferRef.current = '';
  }, [stopScheduledPlayback]);

  const prevOpenRef = useRef<boolean>(false);

  // Fresh Pop-Up Reset: guarantee zero pre-selected buttons when opening a fresh pop-up
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      setDrawExplainMode(false);
      setWhiteboardModalState({ open: false, prompt: '', images: [], reason: 'none' });
      stopLiveVoice();
    }
  }, [open, stopLiveVoice]);

  useEffect(() => {
    return () => {
      stopLiveVoice();
    };
  }, [stopLiveVoice]);

  const playPcm24kChunk = useCallback((base64Pcm: string) => {
    let ctx = outputAudioCtxRef.current;
    if (!ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx({ sampleRate: 24000 });
      outputAudioCtxRef.current = ctx;
      nextStartTimeRef.current = ctx.currentTime;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const floats = pcm24kBase64ToFloat32(base64Pcm);
    if (floats.length === 0) return;
    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.getChannelData(0).set(floats);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    setLiveSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setLiveSpeaking(false);
      }
    };
  }, []);

  const startLiveVoice = useCallback(async () => {
    if (liveState !== 'idle') {
      stopLiveVoice();
      return;
    }
    setErrorMsg(null);
    setLiveState('connecting');

    try {
      if (isNative) {
        const micAllowed = await nativeHinataAssistant.requestMicrophonePermission();
        if (!micAllowed) {
          setErrorMsg('Please allow Microphone permission so Hinata Live Voice can hear your question.');
          setLiveState('idle');
          return;
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inCtx = new AudioCtx({ sampleRate: 16000 });
      const outCtx = new AudioCtx({ sampleRate: 24000 });
      inputAudioCtxRef.current = inCtx;
      outputAudioCtxRef.current = outCtx;
      nextStartTimeRef.current = outCtx.currentTime;

      const ws = new WebSocket(buildLiveWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        const userKey = getPersonalGeminiKey();
        ws.send(
          JSON.stringify({
            type: 'config',
            userName: userName || undefined,
            studentClass: studentClass || undefined,
            voiceName: 'Zephyr',
            ...(userKey ? { userApiKey: userKey } : {}),
          })
        );
        // Share all staged screen/gallery images into Live API
        for (const img of stagedImages) {
          ws.send(
            JSON.stringify({
              type: 'image',
              image: img.base64,
              mimeType: img.mimeType,
            })
          );
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            audio?: string;
            text?: string;
            message?: string;
          };
          if (msg.type === 'ready') {
            setLiveState('connected');
            const source = inCtx.createMediaStreamSource(stream);
            const processor = inCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            processor.onaudioprocess = (ev) => {
              if (wsRef.current?.readyState !== WebSocket.OPEN) return;
              const pcmBase64 = float32ToPcm16Base64(ev.inputBuffer.getChannelData(0));
              wsRef.current.send(JSON.stringify({ type: 'audio', audio: pcmBase64 }));
            };
            source.connect(processor);
            processor.connect(inCtx.destination);
          } else if (msg.type === 'audio' && msg.audio) {
            playPcm24kChunk(msg.audio);
          } else if (msg.type === 'input_transcript' && msg.text) {
            inputTranscriptBufferRef.current += msg.text;
            setLiveInputTranscript(inputTranscriptBufferRef.current);
          } else if (msg.type === 'output_transcript' && msg.text) {
            outputTranscriptBufferRef.current += msg.text;
            setLiveOutputTranscript(outputTranscriptBufferRef.current);
          } else if (msg.type === 'interrupted') {
            stopScheduledPlayback();
          } else if (msg.type === 'turn_complete') {
            const spokenUser = inputTranscriptBufferRef.current.trim();
            const spokenAi = outputTranscriptBufferRef.current.trim();
            if (spokenUser || spokenAi) {
              setTurns((prev) => {
                const next = [...prev];
                if (spokenUser) {
                  next.push({
                    id: `live-u-${Date.now()}`,
                    role: 'user',
                    text: spokenUser,
                    isLiveTranscript: true,
                  });
                }
                if (spokenAi) {
                  next.push({
                    id: `live-a-${Date.now() + 1}`,
                    role: 'assistant',
                    text: spokenAi,
                    isLiveTranscript: true,
                    modelLabel: 'Gemini 3.8 Live',
                  });
                }
                return next;
              });
            }
            inputTranscriptBufferRef.current = '';
            outputTranscriptBufferRef.current = '';
            setLiveInputTranscript('');
            setLiveOutputTranscript('');
          } else if (msg.type === 'error') {
            setErrorMsg(msg.message || 'Live voice connection failed.');
            stopLiveVoice();
          }
        } catch {
          // ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        setErrorMsg('Could not connect to Gemini Live voice server. Check internet and try again.');
        stopLiveVoice();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopLiveVoice();
        }
      };
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Microphone permission is required for Gemini Live voice.'
      );
      stopLiveVoice();
    }
  }, [
    isNative,
    liveState,
    playPcm24kChunk,
    stagedImages,
    stopLiveVoice,
    stopScheduledPlayback,
    studentClass,
    userName,
  ]);

  const askRichExplanation = useCallback(
    async (
      promptText: string,
      imagesOverride?: Array<{ dataUrl: string; base64: string; mimeType: 'image/jpeg' | 'image/png' }>
    ) => {
      const targetImages = imagesOverride !== undefined ? imagesOverride : stagedImages;
      const cleanQuestion = promptText.trim();
      if (!cleanQuestion && targetImages.length === 0) return;

      // Smart Whiteboard Auto-Trigger: launches 80%-height dark Whiteboard Tutor when toggle is ON,
      // OR when user explicitly asks for a diagram/drawing, OR on repeated confusion (2nd+ retry).
      const recentUserMessages = turns.filter((t) => t.role === 'user').map((t) => t.text);
      const triggerCheck = evaluateWhiteboardAutoTrigger({
        toggleOn: drawExplainMode,
        userPrompt: cleanQuestion,
        recentUserMessages,
      });

      if (triggerCheck.shouldOpen) {
        stopLiveVoice();
        setErrorMsg(null);
        setWhiteboardModalState({
          open: true,
          prompt:
            cleanQuestion ||
            'Please carefully inspect the attached screen selection and draw a colorful step-by-step visual explanation on the whiteboard.',
          images: targetImages.slice(0, 4).map((img) => ({
            data: img.base64,
            mimeType: img.mimeType,
          })),
          reason: triggerCheck.reason,
        });
        setInputText('');
        if (imagesOverride === undefined) {
          setStagedImages([]);
        }
        return;
      }

      setErrorMsg(null);
      setAsking(true);

      const userTurn: AssistantTurn = {
        id: `ast-u-${Date.now()}`,
        role: 'user',
        text:
          cleanQuestion ||
          (targetImages.length > 1
            ? `Analyze ${targetImages.length} attached images`
            : 'Analyze selected screen'),
        imagePreviews: targetImages.map((img) => img.dataUrl),
      };
      setTurns((prev) => [...prev, userTurn]);
      setInputText('');
      if (imagesOverride === undefined) {
        setStagedImages([]);
      }

      // If Gemini Live voice session is currently open, also push images + question into Live API!
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        if (targetImages.length > 0) {
          targetImages.forEach((img, idx) => {
            wsRef.current?.send(
              JSON.stringify({
                type: 'image',
                image: img.base64,
                mimeType: img.mimeType,
                text:
                  idx === targetImages.length - 1
                    ? cleanQuestion || 'Respond naturally to the selected part of the screen.'
                    : undefined,
              })
            );
          });
        } else if (cleanQuestion) {
          wsRef.current.send(JSON.stringify({ type: 'text', text: cleanQuestion }));
        }
      }

      try {
        // Use background pre-extracted vision context if available (or wait up to 700ms if almost ready)
        let extractedImageContext = preExtractedRef.current.combinedContext || '';
        if (!extractedImageContext && preExtractedRef.current.promise && targetImages.length > 0) {
          extractedImageContext = await Promise.race([
            preExtractedRef.current.promise,
            new Promise<string>((r) => setTimeout(() => r(''), 700)),
          ]);
        }

        const apiBase = getActiveApiBaseUrl();
        const url = apiBase ? `${apiBase}/api/assistant/screen-ask` : '/api/assistant/screen-ask';
        const history = turns.slice(-6).map((t) => ({ role: t.role, text: t.text }));

        let replyText = '';
        let replyModelLabel: string | undefined;

        const savedUserKey = getPersonalGeminiKey();
        if (savedUserKey) {
          const directRes = await directScreenAsk(savedUserKey, {
            question: cleanQuestion,
            imageBase64: targetImages[0]?.base64,
            imageMimeType: targetImages[0]?.mimeType,
          });
          replyText = directRes.reply;
          replyModelLabel = directRes.modelUsed;
        } else {
          try {
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...getPersonalKeyHeaders() },
              body: JSON.stringify({
                question: cleanQuestion,
                imageBase64: targetImages[0]?.base64,
                mimeType: targetImages[0]?.mimeType,
                images: targetImages.map((img) => ({
                  data: img.base64,
                  mimeType: img.mimeType,
                })),
                extractedImageContext: extractedImageContext || undefined,
                history,
                userName: userName || undefined,
                studentClass: studentClass || undefined,
              }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              reply?: string;
              error?: string;
              modelLabel?: string;
            };
            if (res.ok && data.reply) {
              replyText = data.reply;
              replyModelLabel = data.modelLabel;
            } else if (res.status !== 404 && data.error && !/404|not found|cannot post/i.test(data.error)) {
              throw new Error(data.error);
            }
          } catch (primaryErr) {
            const msg = primaryErr instanceof Error ? primaryErr.message : '';
            if (msg && !/failed to fetch|networkerror|load failed|404|not found/i.test(msg)) {
              throw primaryErr;
            }
          }
        }

        if (!replyText) {
          const fallbackChat = await api.sendAiChat({
            messages: [
              ...history,
              {
                role: 'user',
                text:
                  cleanQuestion ||
                  'Respond naturally to the attached screen selection — solve if it is a question, or reply directly without forcing a breakdown.',
              },
            ],
            images: targetImages.slice(0, 4).map((img, i) => ({
              mimeType: img.mimeType,
              data: img.base64,
              label: `Screen Image ${i + 1}`,
            })),
            extractedImageContext: extractedImageContext || undefined,
            forceQuiz: false,
          });
          replyText = fallbackChat.reply;
          replyModelLabel = fallbackChat.modelLabel;
        }

        if (!replyText) {
          throw new Error('Could not get explanation right now.');
        }

        setTurns((prev) => [
          ...prev,
          {
            id: `ast-a-${Date.now()}`,
            role: 'assistant',
            text: replyText,
            modelLabel: replyModelLabel,
          },
        ]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Assistant request failed.');
      } finally {
        setAsking(false);
        focusPromptInput();
      }
    },
    [drawExplainMode, focusPromptInput, stagedImages, stopLiveVoice, studentClass, turns, userName]
  );

  // Consume incoming screenshot / cropped selection from Android Digital Assistant or Native Screen Selector
  // Stage it into stagedImages (up to 10) and focus the text input so the user can type or attach more images!
  useEffect(() => {
    if (!pendingScreenImage) return;
    const dataUrl = `data:${pendingScreenImage.mimeType};base64,${pendingScreenImage.imageBase64}`;
    if (pendingScreenImage.autoOpenCropper) {
      setCropSourceUrl(dataUrl);
    } else {
      addStagedImages([
        {
          dataUrl,
          base64: pendingScreenImage.imageBase64,
          mimeType: pendingScreenImage.mimeType,
        },
      ]);
    }
    onClearPendingScreenImage();
  }, [pendingScreenImage, onClearPendingScreenImage, addStagedImages]);

  // "Select from Screen" button handler (Native Android overlay cropper OR Browser capture + interactive drag-to-box)
  const handleSelectFromScreen = async () => {
    setErrorMsg(null);
    if (stagedImages.length >= MAX_POPUP_IMAGES) {
      setErrorMsg(`Maximum ${MAX_POPUP_IMAGES} images already attached. Remove one to add another.`);
      return;
    }

    if (isNative) {
      const res = await nativeHinataAssistant.startScreenSelection();
      if (res.started) {
        return;
      }
      if (res.needsProjection) {
        setErrorMsg('Tap Allow on Android Screen Capture popup to select anything on your screen.');
        return;
      }
    }

    // Browser / Desktop screen capture -> interactive drag-to-box region selector
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: 'never' } as MediaTrackConstraints,
          audio: false,
        });
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        await video.play();
        await new Promise((r) => setTimeout(r, 220));
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
        stream.getTracks().forEach((t) => t.stop());
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        canvas.width = 0;
        canvas.height = 0;
        setCropSourceUrl(dataUrl);
        return;
      } catch {
        // User canceled or mobile browser lacks getDisplayMedia -> fall back to screenshot/image picker
      }
    }

    filePickerRef.current?.click();
  };

  // Multi-image file picker handler (supports selecting up to 10 images at once)
  const handleFilesPicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const remainingSlots = MAX_POPUP_IMAGES - stagedImages.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Maximum ${MAX_POPUP_IMAGES} images can be attached at one time.`);
      return;
    }

    const files = Array.from(fileList).slice(0, remainingSlots);
    const readAsDataUrl = (file: File): Promise<string | null> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });

    const dataUrls = await Promise.all(files.map(readAsDataUrl));
    const validPayloads: Array<{
      dataUrl: string;
      base64: string;
      mimeType: 'image/jpeg' | 'image/png';
    }> = [];

    for (const dataUrl of dataUrls) {
      if (!dataUrl) continue;
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      const mimeType: 'image/jpeg' | 'image/png' = dataUrl.startsWith('data:image/png')
        ? 'image/png'
        : 'image/jpeg';
      validPayloads.push({ dataUrl, base64, mimeType });
    }

    if (validPayloads.length > 0) {
      addStagedImages(validPayloads);
    }
    if (fileList.length > remainingSlots) {
      setErrorMsg(`Attached ${remainingSlots} image(s). Maximum limit is ${MAX_POPUP_IMAGES} images.`);
    }
  };

  const finishInteractiveCrop = () => {
    const img = cropImgRef.current;
    if (!img || !cropSourceUrl || !cropRect) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const x1 = Math.max(0, Math.min(cropRect.left, cropRect.right));
    const y1 = Math.max(0, Math.min(cropRect.top, cropRect.bottom));
    const x2 = Math.min(rect.width, Math.max(cropRect.left, cropRect.right));
    const y2 = Math.min(rect.height, Math.max(cropRect.top, cropRect.bottom));
    const selW = x2 - x1;
    const selH = y2 - y1;

    // If selection is tiny, use full screenshot
    const useFull = selW < 18 || selH < 18;
    const scaleX = img.naturalWidth / rect.width;
    const scaleY = img.naturalHeight / rect.height;

    const sx = useFull ? 0 : Math.round(x1 * scaleX);
    const sy = useFull ? 0 : Math.round(y1 * scaleY);
    const sw = useFull ? img.naturalWidth : Math.max(24, Math.round(selW * scaleX));
    const sh = useFull ? img.naturalHeight : Math.max(24, Math.round(selH * scaleY));

    const maxDim = 1280;
    const ratio = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(24, Math.round(sw * ratio));
    const outH = Math.max(24, Math.round(sh * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    }
    const croppedDataUrl = canvas.toDataURL('image/jpeg', 0.88);
    canvas.width = 0;
    canvas.height = 0;

    const base64 = croppedDataUrl.replace(/^data:[^;]+;base64,/, '');
    setCropSourceUrl(null);
    setCropRect(null);
    cropDragRef.current = null;

    // Stage the cropped screen selection and focus the input box so the user can type their question!
    addStagedImages([
      {
        dataUrl: croppedDataUrl,
        base64,
        mimeType: 'image/jpeg',
      },
    ]);
  };

  const handleAskInAppClick = () => {
    stopLiveVoice();
    const promptToPass = inputText.trim();
    const imagesToPass = [...stagedImages];
    setInputText('');
    setStagedImages([]);
    if (onAskInApp) {
      onAskInApp({ prompt: promptToPass, images: imagesToPass });
    }
  };

  const handleMinimizeClick = async () => {
    onMinimize();
    if (isNative) {
      const st = await nativeHinataAssistant.getStatus();
      if (st.hasOverlayPermission) {
        await nativeHinataAssistant.startMinimizedSticker();
      }
    }
  };

  const handleCloseClick = async () => {
    stopLiveVoice();
    if (isNative) {
      await nativeHinataAssistant.stopSticker();
    }
    onCloseCompletely();
  };

  // Draggable Chubby Hinata Sticker handlers (NO CIRCLE!)
  const onStickerPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    stickerDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: stickerPos.x,
      origY: stickerPos.y,
      moved: false,
    };
  };

  const onStickerPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = stickerDragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      drag.moved = true;
    }
    const maxX = Math.max(8, window.innerWidth - 84);
    const maxY = Math.max(8, window.innerHeight - 96);
    setStickerPos({
      x: Math.max(6, Math.min(maxX, drag.origX + dx)),
      y: Math.max(48, Math.min(maxY, drag.origY + dy)),
    });
  };

  const onStickerPointerUp = () => {
    const drag = stickerDragRef.current;
    stickerDragRef.current = null;
    if (drag && !drag.moved) {
      onOpenSheet();
    }
  };

  if (!open && !minimized) return null;

  return (
    <>
      <input
        ref={filePickerRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesPicked(e.target.files);
          e.target.value = '';
        }}
      />

      {/* MINIMIZED CHUBBY HINATA STICKER — PURE DIE-CUT TRANSPARENT STICKER, NO CIRCLE BORDER! */}
      {minimized && !open && (
        <button
          type="button"
          aria-label="Open Hinata Live Study Assistant"
          title="Tap Hinata to ask or select from screen (drag to move)"
          onPointerDown={onStickerPointerDown}
          onPointerMove={onStickerPointerMove}
          onPointerUp={onStickerPointerUp}
          style={{
            left: `${stickerPos.x}px`,
            top: `${stickerPos.y}px`,
            touchAction: 'none',
          }}
          className="fixed z-[95] flex h-[86px] w-[78px] cursor-grab items-center justify-center bg-transparent p-0 active:cursor-grabbing focus-visible:outline-none"
        >
          <img
            src={chubbyHinataSticker}
            alt="Hinata Assistant Sticker"
            draggable={false}
            className="pointer-events-none h-full w-full select-none object-contain drop-shadow-[0_6px_14px_rgba(168,85,247,0.55)] transition-transform duration-150 hover:scale-105 active:scale-95"
          />
        </button>
      )}

      {/* INTERACTIVE "SELECT FROM SCREEN" RESIZABLE REGION CROPPER (Corners + Edges + Move + Confirm) */}
      {cropSourceUrl && (
        <div
          className="fixed inset-0 z-[110] flex flex-col bg-slate-950/95 backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-purple-500/30 px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Crop className="h-4 w-4 text-cyan-300" />
              <span className="font-display text-xs font-bold sm:text-sm">
                Drag a box · pull any corner/edge to resize ({stagedImages.length}/{MAX_POPUP_IMAGES})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const fullBase64 = cropSourceUrl.replace(/^data:[^;]+;base64,/, '');
                  setCropSourceUrl(null);
                  setCropRect(null);
                  cropDragRef.current = null;
                  addStagedImages([
                    {
                      dataUrl: cropSourceUrl,
                      base64: fullBase64,
                      mimeType: 'image/jpeg',
                    },
                  ]);
                }}
                className="rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30"
              >
                Use Full Screen
              </button>
              <button
                type="button"
                onClick={() => {
                  setCropSourceUrl(null);
                  setCropRect(null);
                  cropDragRef.current = null;
                  focusPromptInput();
                }}
                className="rounded-xl border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20"
                aria-label="Cancel screen selection"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden p-3">
            <div
              className="relative inline-block max-h-full max-w-full select-none"
              style={{ touchAction: 'none' }}
              onPointerDown={(e) => {
                const img = cropImgRef.current;
                if (!img) return;
                const rect = img.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                e.currentTarget.setPointerCapture(e.pointerId);

                let mode: NonNullable<typeof cropDragRef.current>['mode'] = 'draw';
                if (cropRect) {
                  const cornerHit = 28;
                  const edgeHit = 18;
                  const dist = (ax: number, ay: number, bx: number, by: number) =>
                    Math.hypot(ax - bx, ay - by);
                  if (dist(x, y, cropRect.left, cropRect.top) <= cornerHit) mode = 'tl';
                  else if (dist(x, y, cropRect.right, cropRect.top) <= cornerHit) mode = 'tr';
                  else if (dist(x, y, cropRect.left, cropRect.bottom) <= cornerHit) mode = 'bl';
                  else if (dist(x, y, cropRect.right, cropRect.bottom) <= cornerHit) mode = 'br';
                  else if (Math.abs(x - cropRect.left) <= edgeHit && y >= cropRect.top && y <= cropRect.bottom)
                    mode = 'left';
                  else if (Math.abs(x - cropRect.right) <= edgeHit && y >= cropRect.top && y <= cropRect.bottom)
                    mode = 'right';
                  else if (Math.abs(y - cropRect.top) <= edgeHit && x >= cropRect.left && x <= cropRect.right)
                    mode = 'top';
                  else if (Math.abs(y - cropRect.bottom) <= edgeHit && x >= cropRect.left && x <= cropRect.right)
                    mode = 'bottom';
                  else if (x > cropRect.left && x < cropRect.right && y > cropRect.top && y < cropRect.bottom)
                    mode = 'move';
                }

                cropDragRef.current = { mode, originX: x, originY: y, lastX: x, lastY: y };
                if (mode === 'draw') {
                  setCropRect({ left: x, top: y, right: x, bottom: y });
                }
              }}
              onPointerMove={(e) => {
                const drag = cropDragRef.current;
                const img = cropImgRef.current;
                if (!drag || !img) return;
                const rect = img.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                const minDim = 36;

                setCropRect((prev) => {
                  if (drag.mode === 'draw') {
                    return {
                      left: Math.min(drag.originX, x),
                      top: Math.min(drag.originY, y),
                      right: Math.max(drag.originX, x),
                      bottom: Math.max(drag.originY, y),
                    };
                  }
                  if (!prev) return prev;
                  if (drag.mode === 'tl') {
                    return { ...prev, left: Math.min(x, prev.right - minDim), top: Math.min(y, prev.bottom - minDim) };
                  }
                  if (drag.mode === 'tr') {
                    return { ...prev, right: Math.max(x, prev.left + minDim), top: Math.min(y, prev.bottom - minDim) };
                  }
                  if (drag.mode === 'bl') {
                    return { ...prev, left: Math.min(x, prev.right - minDim), bottom: Math.max(y, prev.top + minDim) };
                  }
                  if (drag.mode === 'br') {
                    return { ...prev, right: Math.max(x, prev.left + minDim), bottom: Math.max(y, prev.top + minDim) };
                  }
                  if (drag.mode === 'left') {
                    return { ...prev, left: Math.min(x, prev.right - minDim) };
                  }
                  if (drag.mode === 'right') {
                    return { ...prev, right: Math.max(x, prev.left + minDim) };
                  }
                  if (drag.mode === 'top') {
                    return { ...prev, top: Math.min(y, prev.bottom - minDim) };
                  }
                  if (drag.mode === 'bottom') {
                    return { ...prev, bottom: Math.max(y, prev.top + minDim) };
                  }
                  if (drag.mode === 'move') {
                    const dx = x - drag.lastX;
                    const dy = y - drag.lastY;
                    const w = prev.right - prev.left;
                    const h = prev.bottom - prev.top;
                    const nextL = Math.max(0, Math.min(rect.width - w, prev.left + dx));
                    const nextT = Math.max(0, Math.min(rect.height - h, prev.top + dy));
                    return { left: nextL, top: nextT, right: nextL + w, bottom: nextT + h };
                  }
                  return prev;
                });
                drag.lastX = x;
                drag.lastY = y;
              }}
              onPointerUp={() => {
                const img = cropImgRef.current;
                const drag = cropDragRef.current;
                cropDragRef.current = null;
                if (drag?.mode === 'draw' && img && cropRect) {
                  const rect = img.getBoundingClientRect();
                  if (cropRect.right - cropRect.left < 36 || cropRect.bottom - cropRect.top < 36) {
                    const padW = rect.width * 0.35;
                    const padH = rect.height * 0.18;
                    setCropRect({
                      left: Math.max(0, drag.lastX - padW),
                      top: Math.max(0, drag.lastY - padH),
                      right: Math.min(rect.width, drag.lastX + padW),
                      bottom: Math.min(rect.height, drag.lastY + padH),
                    });
                  }
                }
              }}
            >
              <img
                ref={cropImgRef}
                src={cropSourceUrl}
                alt="Screen capture to select"
                draggable={false}
                className="block max-h-[72dvh] max-w-full rounded-xl object-contain"
              />
              {cropRect && (
                <div
                  style={{
                    left: `${cropRect.left}px`,
                    top: `${cropRect.top}px`,
                    width: `${Math.max(0, cropRect.right - cropRect.left)}px`,
                    height: `${Math.max(0, cropRect.bottom - cropRect.top)}px`,
                  }}
                  className="pointer-events-none absolute rounded-2xl border-2 border-cyan-300 bg-cyan-400/15 shadow-[0_0_24px_rgba(34,211,238,0.75)]"
                >
                  {/* 4 Luminous Corner Grip Dots */}
                  <span className="absolute -left-2 -top-2 h-4 w-4 rounded-full border-2 border-pink-500 bg-white shadow" />
                  <span className="absolute -right-2 -top-2 h-4 w-4 rounded-full border-2 border-pink-500 bg-white shadow" />
                  <span className="absolute -bottom-2 -left-2 h-4 w-4 rounded-full border-2 border-pink-500 bg-white shadow" />
                  <span className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full border-2 border-pink-500 bg-white shadow" />
                  {/* 4 Edge Midpoint Grab Bars */}
                  <span className="absolute -top-1 left-1/2 h-1.5 w-7 -translate-x-1/2 rounded-full bg-white/95" />
                  <span className="absolute -bottom-1 left-1/2 h-1.5 w-7 -translate-x-1/2 rounded-full bg-white/95" />
                  <span className="absolute -left-1 top-1/2 h-7 w-1.5 -translate-y-1/2 rounded-full bg-white/95" />
                  <span className="absolute -right-1 top-1/2 h-7 w-1.5 -translate-y-1/2 rounded-full bg-white/95" />
                </div>
              )}
            </div>

            {/* Confirm / Cancel bar after drawing & resizing */}
            {cropRect && cropRect.right - cropRect.left >= 18 && cropRect.bottom - cropRect.top >= 18 && (
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setCropRect(null)}
                  className="rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20"
                >
                  Redraw
                </button>
                <button
                  type="button"
                  onClick={finishInteractiveCrop}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 via-fuchsia-500 to-purple-600 px-5 py-2 text-xs font-bold text-white shadow-[0_0_20px_rgba(236,72,153,0.55)] hover:brightness-110"
                >
                  <Check className="h-4 w-4" />
                  <span>Use Selection</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* GEMINI-STYLE BOTTOM OVERLAY SHEET */}
      {open && (
        <div className="fixed inset-0 z-[100] flex flex-col justify-end bg-slate-950/55 backdrop-blur-[2px]">
          <button
            type="button"
            aria-label="Minimize Hinata Assistant"
            onClick={() => void handleMinimizeClick()}
            className="flex-1 cursor-default"
          />

          <section
            aria-label="Hinata Live Study Assistant"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="relative mx-auto flex max-h-[82dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[28px] border-t border-x border-fuchsia-400/45 bg-gradient-to-b from-[#130d38] via-[#0c0826] to-[#070518] text-white shadow-[0_-12px_48px_rgba(168,85,247,0.45)]"
          >
            {/* Top Gemini-style iridescent glow line */}
            <div className="h-[3px] w-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-purple-500" />

            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-purple-500/25 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={chubbyHinataSticker}
                  alt="Hinata"
                  className="h-10 w-10 shrink-0 object-contain drop-shadow-[0_2px_8px_rgba(217,70,239,0.55)]"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate font-display text-sm font-extrabold tracking-tight text-white">
                      StudyQuiz AI
                    </h2>
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                      <Sparkles className="h-2.5 w-2.5" />
                      {isPreConnected ? 'Ready' : 'Live'}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-purple-200/75">
                    {liveState === 'connected'
                      ? liveSpeaking
                        ? 'Speaking live...'
                        : 'Listening live · speak or select screen'
                      : `Up to ${MAX_POPUP_IMAGES} Images · Select from Screen · ASK IN APP`}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleMinimizeClick()}
                  title="Minimize to Chubby Hinata Sticker"
                  aria-label="Minimize to Hinata sticker"
                  className="inline-flex items-center gap-1 rounded-xl border border-purple-400/35 bg-purple-900/50 px-2.5 py-1.5 text-xs font-semibold text-purple-100 hover:bg-purple-800/70"
                >
                  <Minus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Minimize</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCloseClick()}
                  title="Close Assistant"
                  aria-label="Close Hinata Assistant"
                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-purple-100 hover:bg-rose-500/30"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Android System Default Digital Assistant Setup Strip (1-tap setup for Home-button hold from ANY app) */}
            {isNative &&
              nativeStatus &&
              (!nativeStatus.isDefaultAssistant || !nativeStatus.hasOverlayPermission) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-400/20 bg-cyan-950/35 px-4 py-2 text-[11px] text-cyan-100">
                  <span className="flex items-center gap-1.5">
                    <Settings2 className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                    <span>
                      Enable Home-button hold from any app (even when StudyQuiz AI is closed):
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {!nativeStatus.hasOverlayPermission && (
                      <button
                        type="button"
                        onClick={async () => {
                          await nativeHinataAssistant.requestOverlayPermission();
                          setTimeout(() => void refreshNativeStatus(), 1200);
                        }}
                        className="rounded-lg bg-fuchsia-600 px-2.5 py-1 font-bold text-white hover:bg-fuchsia-500"
                      >
                        Allow Sticker Overlay
                      </button>
                    )}
                    {!nativeStatus.isDefaultAssistant && (
                      <button
                        type="button"
                        onClick={async () => {
                          await nativeHinataAssistant.openDefaultAssistantSettings();
                          setTimeout(() => void refreshNativeStatus(), 1500);
                        }}
                        className="rounded-lg bg-cyan-500 px-2.5 py-1 font-bold text-slate-950 hover:bg-cyan-400"
                      >
                        Set Default Assistant
                      </button>
                    )}
                  </div>
                </div>
              )}

            {/* Toggle Row ABOVE Select from Screen / ASK IN APP: "Explain Step by step with drawing" (Soft Crimson / Red-Pink pop-up palette) */}
            <div className="flex items-center justify-between gap-2 border-b border-rose-500/20 bg-[#1f0714]/85 px-4 py-2">
              <button
                type="button"
                role="switch"
                aria-checked={drawExplainMode}
                data-testid="assistant-whiteboard-toggle"
                onClick={() => setDrawExplainMode((prev) => !prev)}
                className={`inline-flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition active:scale-[0.99] ${
                  drawExplainMode
                    ? 'border-rose-300/85 bg-gradient-to-r from-[#be185d]/85 via-[#e11d48]/80 to-[#db2777]/80 text-white shadow-[0_0_20px_rgba(244,63,94,0.45)]'
                    : 'border-rose-400/40 bg-[#2c0b1c]/85 text-rose-100 hover:border-rose-300/65 hover:bg-[#3a1026]/85'
                }`}
              >
                <span className="flex items-center gap-2">
                  <PenTool
                    className={`h-3.5 w-3.5 shrink-0 ${
                      drawExplainMode ? 'text-rose-100' : 'text-rose-300'
                    }`}
                  />
                  <span>Explain Step by step with drawing</span>
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-black uppercase ${
                    drawExplainMode
                      ? 'bg-rose-100 text-[#4c0519]'
                      : 'bg-rose-500/20 text-rose-200/85'
                  }`}
                >
                  {drawExplainMode ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Quick Action Bar: Soft Crimson / Red-Pink pop-up buttons fitted cleanly for Android */}
            <div className="flex flex-wrap items-center gap-2 border-b border-rose-500/20 bg-[#190611]/70 px-4 py-2.5">
              <button
                type="button"
                onClick={() => void handleSelectFromScreen()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-[#2c0b1c]/90 px-3 py-2 text-xs font-bold text-rose-50 shadow-[0_0_16px_rgba(244,63,94,0.25)] transition hover:bg-[#3d1027] active:scale-95"
              >
                <Crop className="h-3.5 w-3.5 text-rose-300" />
                <span>Select from Screen</span>
              </button>

              <button
                type="button"
                onClick={handleAskInAppClick}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300/65 bg-gradient-to-r from-[#be185d]/85 to-[#e11d48]/85 px-3 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(244,63,94,0.35)] transition hover:brightness-110 active:scale-95"
              >
                <ArrowUpRight className="h-3.5 w-3.5 text-rose-100" />
                <span>ASK IN APP</span>
              </button>

              <button
                type="button"
                onClick={() => void startLiveVoice()}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition active:scale-95 ${
                  liveState === 'connected'
                    ? 'border-rose-300/80 bg-rose-600/85 text-white shadow-[0_0_18px_rgba(244,63,94,0.45)]'
                    : liveState === 'connecting'
                      ? 'border-amber-400/55 bg-amber-500/25 text-amber-100'
                      : 'border-rose-400/45 bg-[#2c0b1c]/90 text-rose-100 hover:bg-[#3d1027]'
                }`}
              >
                {liveState === 'connecting' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : liveState === 'connected' ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-rose-300" />
                )}
                <span>
                  {liveState === 'connecting'
                    ? 'Connecting Live...'
                    : liveState === 'connected'
                      ? 'Stop Live Voice'
                      : 'Talk Live'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => filePickerRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-[#280a19]/80 px-2.5 py-2 text-xs font-semibold text-rose-100 hover:bg-[#3b1026]"
              >
                <ImagePlus className="h-3.5 w-3.5 text-rose-300" />
                <span>Photos ({stagedImages.length}/{MAX_POPUP_IMAGES})</span>
              </button>
            </div>

            {/* Conversation / Live Transcript Viewport */}
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {turns.length === 0 && !liveInputTranscript && !liveOutputTranscript && (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <img
                    src={chubbyHinataSticker}
                    alt="Chubby Hinata"
                    className="h-24 w-24 object-contain drop-shadow-[0_8px_22px_rgba(168,85,247,0.45)]"
                  />
                  <p className="mt-2 font-display text-sm font-bold text-white">
                    Ask anything, select from screen, or open in AI Chat!
                  </p>
                  <p className="mt-1 max-w-sm text-xs leading-relaxed text-purple-200/75">
                    Use <strong className="text-cyan-300">Select from Screen</strong> to draw and
                    freely resize your selection box, attach up to 10 images, or tap{' '}
                    <strong className="text-fuchsia-300">ASK IN APP</strong> to jump straight into
                    AI Chat.
                  </p>
                </div>
              )}

              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      turn.role === 'user'
                        ? 'bg-gradient-to-r from-fuchsia-600 to-purple-600 text-white'
                        : 'border border-purple-400/25 bg-[#191246]/95 text-slate-100'
                    }`}
                  >
                    {turn.imagePreviews && turn.imagePreviews.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {turn.imagePreviews.map((src, idx) => (
                          <img
                            key={`${turn.id}-img-${idx}`}
                            src={src}
                            alt={`Attached ${idx + 1}`}
                            className="max-h-28 rounded-xl border border-white/20 object-contain"
                          />
                        ))}
                      </div>
                    )}
                    {turn.role === 'assistant' ? (
                      <div className="dark">
                        <RichAiText content={turn.text} compact />
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap">{turn.text}</p>
                    )}
                    {turn.modelLabel && (
                      <p className="mt-1.5 text-[10px] font-semibold text-cyan-300/75">
                        {turn.modelLabel}
                      </p>
                    )}
                  </div>
                </div>
              ))}

              {/* Real-time Live API streaming transcripts */}
              {liveInputTranscript && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl border border-fuchsia-400/40 bg-fuchsia-600/35 px-3 py-2 text-xs text-white">
                    <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-cyan-300" />
                    {liveInputTranscript}
                  </div>
                </div>
              )}
              {liveOutputTranscript && (
                <div className="flex justify-start">
                  <div className="max-w-[90%] rounded-2xl border border-cyan-400/35 bg-[#1b144d] px-3.5 py-2.5 text-xs text-cyan-50">
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold text-cyan-300">
                      <Volume2 className="h-3 w-3 animate-pulse" />
                      <span>Hinata Live</span>
                    </div>
                    <div className="dark">
                      <RichAiText content={liveOutputTranscript} compact />
                    </div>
                  </div>
                </div>
              )}

              {asking && (
                <div
                  data-testid="warp-scan-thinking-bar"
                  className="warp-scan-bar flex items-center gap-3 rounded-2xl px-4 py-3 text-xs font-bold text-pink-50"
                >
                  <div className="warp-scan-beam" aria-hidden="true">
                    <div className="warp-scan-laser-line" />
                  </div>
                  <span className="warp-scan-dot relative z-10 h-2.5 w-2.5 shrink-0 rounded-full bg-cyan-300" />
                  <span className="relative z-10 tracking-wide">Just a sec...</span>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Staged Multi-Image Strip (Up to 10 Images) */}
            {stagedImages.length > 0 && (
              <div className="border-t border-purple-500/25 bg-purple-950/60 px-3.5 py-2">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 font-bold text-cyan-200">
                    <span>
                      Attached ({stagedImages.length}/{MAX_POPUP_IMAGES})
                    </span>
                    {preExtractingImages && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-normal text-purple-200/80">
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-cyan-300" />
                        pre-scanning...
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    {stagedImages.length < MAX_POPUP_IMAGES && (
                      <button
                        type="button"
                        onClick={() => void handleSelectFromScreen()}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/25"
                      >
                        + Screen
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setStagedImages([])}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      Clear all
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {stagedImages.map((img, idx) => (
                    <div
                      key={img.id}
                      className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl border border-cyan-400/45 bg-slate-900"
                    >
                      <img
                        src={img.dataUrl}
                        alt={`Staged ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute bottom-0.5 left-1 rounded bg-slate-950/80 px-1 text-[9px] font-bold text-cyan-200">
                        #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStagedImages((prev) => prev.filter((item) => item.id !== img.id))
                        }
                        aria-label={`Remove image ${idx + 1}`}
                        className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600/90 text-white hover:bg-rose-500"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Bottom Prompt Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askRichExplanation(inputText);
              }}
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 border-t border-purple-500/25 bg-[#0a0721] px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]"
            >
              <input
                ref={promptInputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.focus();
                  if (isNative) void nativeHinataAssistant.requestInputFocus();
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  e.currentTarget.focus();
                  if (isNative) void nativeHinataAssistant.requestInputFocus();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.focus();
                }}
                placeholder="ASK for anything you want •"
                className="flex-1 rounded-2xl border border-purple-400/35 bg-[#161042] px-3.5 py-2.5 text-xs text-white placeholder:text-purple-200/55 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void startLiveVoice()}
                aria-label={liveState === 'connected' ? 'Mute Live Mic' : 'Start Live Voice'}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition ${
                  liveState === 'connected'
                    ? 'border-rose-400 bg-rose-500 text-white shadow-[0_0_16px_rgba(244,63,94,0.6)]'
                    : 'border-purple-400/35 bg-purple-900/50 text-purple-100 hover:bg-purple-800/70'
                }`}
              >
                {liveState === 'connected' ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
              <button
                type="submit"
                disabled={asking || (!inputText.trim() && stagedImages.length === 0)}
                aria-label="Send to Hinata Assistant"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-r from-cyan-500 via-fuchsia-500 to-purple-600 text-white shadow-[0_0_16px_rgba(217,70,239,0.45)] transition hover:brightness-110 disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      )}

      {/* 90%-Height Dark Purple/Navy Interactive Smartboard Modal right inside Pop-Up with Soft Red-Pink Top Actions */}
      <WhiteboardTutorModal
        isOpen={whiteboardModalState.open}
        onClose={() =>
          setWhiteboardModalState((prev) => ({
            ...prev,
            open: false,
          }))
        }
        initialPrompt={whiteboardModalState.prompt}
        initialImages={whiteboardModalState.images}
        triggerReason={whiteboardModalState.reason}
        studentContext={{
          studentName: userName || undefined,
          classLabel: studentClass || undefined,
        }}
        talkLiveActive={liveState === 'connected'}
        onTalkLive={() => {
          setWhiteboardModalState((prev) => ({ ...prev, open: false }));
          void startLiveVoice();
        }}
        onSelectFromScreen={() => {
          setWhiteboardModalState((prev) => ({ ...prev, open: false }));
          void handleSelectFromScreen();
        }}
        onAskInApp={(prompt) => {
          const imagesToHandOff: StagedPopupImage[] = whiteboardModalState.images.map((img, i) => ({
            id: `wb-img-${i}`,
            base64: img.data,
            mimeType: img.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
            dataUrl: `data:${img.mimeType};base64,${img.data}`,
          }));
          setWhiteboardModalState((prev) => ({ ...prev, open: false }));
          if (onAskInApp) {
            onAskInApp({
              prompt: prompt || whiteboardModalState.prompt,
              images: imagesToHandOff.length > 0 ? imagesToHandOff : stagedImages,
            });
          }
        }}
        onMinimize={() => {
          setWhiteboardModalState((prev) => ({ ...prev, open: false }));
          void handleMinimizeClick();
        }}
      />
    </>
  );
}
