import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crop,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Minus,
  Send,
  Settings2,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import chubbyHinataSticker from '../assets/images/chubby_hinata_sticker.png';
import { getActiveApiBaseUrl } from '../services/api';
import { RichAiText } from './RichAiText';
import {
  isNativeHinataAssistantAvailable,
  nativeHinataAssistant,
  type HinataAssistantStatus,
} from '../services/nativeHinataAssistant';

interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreview?: string;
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
  onOpenSheet,
  onMinimize,
  onCloseCompletely,
}: HinataLiveAssistantProps) {
  const isNative = isNativeHinataAssistantAvailable();
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [inputText, setInputText] = useState('');
  const [stagedImage, setStagedImage] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: 'image/jpeg' | 'image/png';
  } | null>(null);
  const [asking, setAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nativeStatus, setNativeStatus] = useState<HinataAssistantStatus | null>(null);

  // Interactive screen region selector ("Select from Screen" / drag-to-box)
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const filePickerRef = useRef<HTMLInputElement | null>(null);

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

  const refreshNativeStatus = useCallback(async () => {
    if (!isNative) return;
    const st = await nativeHinataAssistant.getStatus();
    setNativeStatus(st);
  }, [isNative]);

  useEffect(() => {
    if (open) {
      void refreshNativeStatus();
    }
  }, [open, refreshNativeStatus]);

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

  useEffect(() => {
    return () => {
      stopLiveVoice();
    };
  }, [stopLiveVoice]);

  const playPcm24kChunk = useCallback((base64Pcm: string) => {
    let ctx = outputAudioCtxRef.current;
    if (!ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
        ws.send(
          JSON.stringify({
            type: 'config',
            userName: userName || undefined,
            studentClass: studentClass || undefined,
            voiceName: 'Zephyr',
          })
        );
        // If user already cropped/selected a screen region, immediately share it into Live API!
        if (stagedImage?.base64) {
          ws.send(
            JSON.stringify({
              type: 'image',
              image: stagedImage.base64,
              mimeType: stagedImage.mimeType,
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
            // Begin streaming 16kHz PCM mic audio into Gemini Live API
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
  }, [liveState, playPcm24kChunk, stagedImage, stopLiveVoice, stopScheduledPlayback, studentClass, userName]);

  const askRichExplanation = useCallback(
    async (
      promptText: string,
      imgOverride?: { dataUrl: string; base64: string; mimeType: 'image/jpeg' | 'image/png' } | null
    ) => {
      const targetImage = imgOverride !== undefined ? imgOverride : stagedImage;
      const cleanQuestion = promptText.trim();
      if (!cleanQuestion && !targetImage) return;

      setErrorMsg(null);
      setAsking(true);

      const userTurn: AssistantTurn = {
        id: `ast-u-${Date.now()}`,
        role: 'user',
        text: cleanQuestion || 'Selected from screen — explain clearly',
        imagePreview: targetImage?.dataUrl,
      };
      setTurns((prev) => [...prev, userTurn]);
      setInputText('');
      if (imgOverride === undefined) {
        setStagedImage(null);
      }

      // If Gemini Live voice session is currently open, also push image + question into Live API!
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        if (targetImage?.base64) {
          wsRef.current.send(
            JSON.stringify({
              type: 'image',
              image: targetImage.base64,
              mimeType: targetImage.mimeType,
              text: cleanQuestion || 'Explain this selected part of the screen clearly.',
            })
          );
        } else if (cleanQuestion) {
          wsRef.current.send(JSON.stringify({ type: 'text', text: cleanQuestion }));
        }
      }

      try {
        const apiBase = getActiveApiBaseUrl();
        const url = apiBase ? `${apiBase}/api/assistant/screen-ask` : '/api/assistant/screen-ask';
        const history = turns.slice(-6).map((t) => ({ role: t.role, text: t.text }));
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: cleanQuestion,
            imageBase64: targetImage?.base64,
            mimeType: targetImage?.mimeType,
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
        if (!res.ok || !data.reply) {
          throw new Error(data.error || 'Could not get explanation right now.');
        }
        setTurns((prev) => [
          ...prev,
          {
            id: `ast-a-${Date.now()}`,
            role: 'assistant',
            text: data.reply!,
            modelLabel: data.modelLabel,
          },
        ]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Assistant request failed.');
      } finally {
        setAsking(false);
      }
    },
    [stagedImage, studentClass, turns, userName]
  );

  // Consume incoming screenshot / cropped selection from Android Digital Assistant or Native Screen Selector
  useEffect(() => {
    if (!pendingScreenImage) return;
    const dataUrl = `data:${pendingScreenImage.mimeType};base64,${pendingScreenImage.imageBase64}`;
    if (pendingScreenImage.autoOpenCropper) {
      setCropSourceUrl(dataUrl);
    } else {
      const payload = {
        dataUrl,
        base64: pendingScreenImage.imageBase64,
        mimeType: pendingScreenImage.mimeType,
      };
      setStagedImage(payload);
      void askRichExplanation('Explain this selected part from my screen clearly.', payload);
    }
    onClearPendingScreenImage();
  }, [pendingScreenImage, onClearPendingScreenImage, askRichExplanation]);

  // "Select from Screen" button handler (Native Android overlay cropper OR Browser capture + interactive drag-to-box)
  const handleSelectFromScreen = async () => {
    setErrorMsg(null);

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

  const handleImagePickedForCrop = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCropSourceUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const finishInteractiveCrop = () => {
    const img = cropImgRef.current;
    if (!img || !cropSourceUrl || !dragBox) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const x1 = Math.max(0, Math.min(dragBox.startX, dragBox.curX));
    const y1 = Math.max(0, Math.min(dragBox.startY, dragBox.curY));
    const x2 = Math.min(rect.width, Math.max(dragBox.startX, dragBox.curX));
    const y2 = Math.min(rect.height, Math.max(dragBox.startY, dragBox.curY));
    const selW = x2 - x1;
    const selH = y2 - y1;

    // If user just tapped without dragging, use full screenshot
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
    setDragBox(null);

    const payload = {
      dataUrl: croppedDataUrl,
      base64,
      mimeType: 'image/jpeg' as const,
    };
    setStagedImage(payload);
    void askRichExplanation('Explain this selected part from my screen clearly.', payload);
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
        className="hidden"
        onChange={(e) => {
          handleImagePickedForCrop(e.target.files?.[0] ?? null);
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

      {/* INTERACTIVE "SELECT FROM SCREEN" GLOWING REGION CROPPER */}
      {cropSourceUrl && (
        <div className="fixed inset-0 z-[110] flex flex-col bg-slate-950/95 backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-purple-500/30 px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Crop className="h-4 w-4 text-cyan-300" />
              <span className="font-display text-sm font-bold">
                Drag over any question or diagram to catch it
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const fullBase64 = cropSourceUrl.replace(/^data:[^;]+;base64,/, '');
                  const payload = {
                    dataUrl: cropSourceUrl,
                    base64: fullBase64,
                    mimeType: 'image/jpeg' as const,
                  };
                  setCropSourceUrl(null);
                  setDragBox(null);
                  setStagedImage(payload);
                  void askRichExplanation('Explain this screen clearly.', payload);
                }}
                className="rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30"
              >
                Use Full Screen
              </button>
              <button
                type="button"
                onClick={() => {
                  setCropSourceUrl(null);
                  setDragBox(null);
                }}
                className="rounded-xl border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20"
                aria-label="Cancel screen selection"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center overflow-hidden p-3">
            <div
              className="relative inline-block max-h-full max-w-full select-none"
              style={{ touchAction: 'none' }}
              onPointerDown={(e) => {
                const img = cropImgRef.current;
                if (!img) return;
                const rect = img.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragBox({ startX: x, startY: y, curX: x, curY: y });
              }}
              onPointerMove={(e) => {
                if (!dragBox || !cropImgRef.current) return;
                const rect = cropImgRef.current.getBoundingClientRect();
                setDragBox((prev) =>
                  prev
                    ? {
                        ...prev,
                        curX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
                        curY: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
                      }
                    : null
                );
              }}
              onPointerUp={() => {
                if (dragBox) {
                  finishInteractiveCrop();
                }
              }}
            >
              <img
                ref={cropImgRef}
                src={cropSourceUrl}
                alt="Screen capture to select"
                draggable={false}
                className="block max-h-[78dvh] max-w-full rounded-xl object-contain"
              />
              {dragBox && (
                <div
                  style={{
                    left: `${Math.min(dragBox.startX, dragBox.curX)}px`,
                    top: `${Math.min(dragBox.startY, dragBox.curY)}px`,
                    width: `${Math.abs(dragBox.curX - dragBox.startX)}px`,
                    height: `${Math.abs(dragBox.curY - dragBox.startY)}px`,
                  }}
                  className="pointer-events-none absolute rounded-2xl border-2 border-cyan-300 bg-cyan-400/15 shadow-[0_0_24px_rgba(34,211,238,0.75)]"
                />
              )}
            </div>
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
                      Hinata Live Assistant
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                      <Sparkles className="h-2.5 w-2.5" />
                      Live API
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-purple-200/75">
                    {liveState === 'connected'
                      ? liveSpeaking
                        ? 'Hinata is speaking live...'
                        : 'Listening live · speak or select from screen'
                      : 'Voice Live API · Select from Screen · Rich Highlights'}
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
            {isNative && nativeStatus && (!nativeStatus.isDefaultAssistant || !nativeStatus.hasOverlayPermission) && (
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

            {/* Quick Action Bar: Select from Screen + Live Voice + Image Pick */}
            <div className="flex flex-wrap items-center gap-2 border-b border-purple-500/20 px-4 py-2.5">
              <button
                type="button"
                onClick={() => void handleSelectFromScreen()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-300/50 bg-gradient-to-r from-cyan-500/25 via-sky-500/25 to-purple-500/25 px-3 py-2 text-xs font-bold text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.25)] transition hover:brightness-115 active:scale-95"
              >
                <Crop className="h-3.5 w-3.5 text-cyan-300" />
                <span>Select from Screen</span>
              </button>

              <button
                type="button"
                onClick={() => void startLiveVoice()}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition active:scale-95 ${
                  liveState === 'connected'
                    ? 'border-rose-400/70 bg-rose-500/25 text-rose-100 shadow-[0_0_18px_rgba(244,63,94,0.35)]'
                    : liveState === 'connecting'
                      ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                      : 'border-fuchsia-400/50 bg-gradient-to-r from-fuchsia-600/35 to-purple-600/35 text-fuchsia-100 hover:brightness-115'
                }`}
              >
                {liveState === 'connecting' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : liveState === 'connected' ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-fuchsia-300" />
                )}
                <span>
                  {liveState === 'connecting'
                    ? 'Connecting Live...'
                    : liveState === 'connected'
                      ? 'Stop Live Voice'
                      : 'Talk Live (Voice)'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => filePickerRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-purple-400/30 bg-purple-900/40 px-2.5 py-2 text-xs font-semibold text-purple-100 hover:bg-purple-800/55"
              >
                <ImagePlus className="h-3.5 w-3.5 text-purple-300" />
                <span>Photo Crop</span>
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
                    Tap &ldquo;Select from Screen&rdquo; or talk live with Hinata!
                  </p>
                  <p className="mt-1 max-w-sm text-xs leading-relaxed text-purple-200/75">
                    Draw a box around any question, formula, or diagram on screen — Hinata explains
                    it with <strong className="text-cyan-300">color highlights</strong>,{' '}
                    <strong className="text-amber-300">bold key points</strong>, and{' '}
                    <strong className="text-fuchsia-300">underlines</strong>, or talks live via
                    Gemini 3.8 Live API.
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
                    {turn.imagePreview && (
                      <img
                        src={turn.imagePreview}
                        alt="Selected region"
                        className="mb-2 max-h-40 rounded-xl border border-white/20 object-contain"
                      />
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
                <div className="flex items-center gap-2 text-xs text-purple-200">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                  <span>Hinata is analyzing with colored highlights &amp; underlines...</span>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Staged Screen Crop Preview */}
            {stagedImage && (
              <div className="flex items-center justify-between gap-2 border-t border-purple-500/20 bg-purple-950/50 px-4 py-2">
                <div className="flex items-center gap-2">
                  <img
                    src={stagedImage.dataUrl}
                    alt="Staged screen selection"
                    className="h-11 w-14 rounded-lg border border-cyan-400/40 object-cover"
                  />
                  <span className="text-[11px] font-semibold text-cyan-200">
                    Screen selection attached
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setStagedImage(null)}
                  className="rounded-lg p-1 text-purple-200 hover:bg-white/10"
                  aria-label="Remove attached selection"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Bottom Prompt Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askRichExplanation(inputText);
              }}
              className="flex items-center gap-2 border-t border-purple-500/25 bg-[#0a0721] px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask Hinata anything or tap Select from Screen..."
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
                disabled={asking || (!inputText.trim() && !stagedImage)}
                aria-label="Send to Hinata Assistant"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-r from-cyan-500 via-fuchsia-500 to-purple-600 text-white shadow-[0_0_16px_rgba(217,70,239,0.45)] transition hover:brightness-110 disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
