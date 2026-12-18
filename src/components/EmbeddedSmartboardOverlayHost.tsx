import React, { useEffect, useState } from 'react';
import { getApiBaseUrl, wakeBackendHealth } from '../utils/apiBase';
import { WhiteboardTutorModal } from './WhiteboardTutorModal';
import { compressImageForAi } from '../utils/imageCompress';
import type {
  WhiteboardAutoTriggerReason,
  WhiteboardInitialImage,
} from '../types/whiteboardTutor';

interface EmbeddedSmartboardPayload {
  prompt?: string;
  images?: WhiteboardInitialImage[];
  reason?: WhiteboardAutoTriggerReason;
  studentName?: string;
  classLabel?: string;
  sessionKey?: number;
}

declare global {
  interface Window {
    __HINATA_SMARTBOARD_PAYLOAD__?: EmbeddedSmartboardPayload;
    __HINATA_LAUNCH_SMARTBOARD__?: (payload: EmbeddedSmartboardPayload) => void;
    AndroidSmartboardBridge?: {
      getApiBaseUrl?: () => string;
      onClose?: () => void;
      onAskInApp?: (prompt: string) => void;
    };
  }
}

function readInitialPayload(): {
  prompt: string;
  images: WhiteboardInitialImage[];
  reason: WhiteboardAutoTriggerReason;
  studentName?: string;
  classLabel?: string;
  sessionKey: number;
} {
  if (typeof window === 'undefined') {
    return { prompt: '', images: [], reason: 'toggle_on', sessionKey: 1 };
  }
  const injected = window.__HINATA_SMARTBOARD_PAYLOAD__;
  if (injected && (injected.prompt || (injected.images && injected.images.length > 0))) {
    return {
      prompt: String(injected.prompt || '').trim(),
      images: Array.isArray(injected.images) ? injected.images : [],
      reason: injected.reason || 'toggle_on',
      studentName: injected.studentName,
      classLabel: injected.classLabel,
      sessionKey: injected.sessionKey || Date.now(),
    };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    prompt: (params.get('prompt') || '').trim(),
    images: [],
    reason: 'toggle_on',
    studentName: params.get('studentName') || undefined,
    classLabel: params.get('classLabel') || undefined,
    sessionKey: 1,
  };
}

export default function EmbeddedSmartboardOverlayHost() {
  const [payload, setPayload] = useState(readInitialPayload);
  const hasNativeBridge =
    typeof window !== 'undefined' && Boolean(window.AndroidSmartboardBridge);

  useEffect(() => {
    // Wake the remote Render backend proactively inside Android Assistant overlay WebViews
    const controller = new AbortController();
    const backendHttpUrl = getApiBaseUrl();
    void wakeBackendHealth(backendHttpUrl, {
      maxRetries: 2,
      totalBudgetMs: 15_000,
      signal: controller.signal,
    });

    window.__HINATA_LAUNCH_SMARTBOARD__ = async (next: EmbeddedSmartboardPayload) => {
      if (!next) return;
      const rawImgs = Array.isArray(next.images) ? next.images : [];
      const compressedImgs = await Promise.all(
        rawImgs.map(async (img) => {
          if (!img?.data) return img;
          try {
            const dataUrl = img.data.startsWith('data:')
              ? img.data
              : `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
            const res = await compressImageForAi(dataUrl, 1024, 0.72);
            return {
              data: res.base64,
              mimeType: res.mimeType,
            };
          } catch {
            return img;
          }
        })
      );
      setPayload({
        prompt: String(next.prompt || '').trim(),
        images: compressedImgs,
        reason: next.reason || 'toggle_on',
        studentName: next.studentName,
        classLabel: next.classLabel,
        sessionKey: Date.now(),
      });
    };
    return () => {
      controller.abort();
      delete window.__HINATA_LAUNCH_SMARTBOARD__;
    };
  }, []);

  if (!payload.prompt && payload.images.length === 0) {
    return (
      <div className="flex h-[100dvh] w-full flex-col items-center justify-center bg-[#09061d] px-6 text-center text-white">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-fuchsia-400 border-t-transparent" />
        <p className="mt-3 text-xs font-bold tracking-wide text-indigo-100">
          Preparing AI Smartboard...
        </p>
      </div>
    );
  }

  return (
    <div className={hasNativeBridge ? 'h-[100dvh] w-full bg-transparent' : 'min-h-[100dvh] w-full bg-[#050312]'}>
      <WhiteboardTutorModal
        key={payload.sessionKey}
        isOpen={true}
        embeddedInNativeOverlay={hasNativeBridge}
        initialPrompt={payload.prompt}
        initialImages={payload.images}
        triggerReason={payload.reason}
        studentContext={{
          studentName: payload.studentName,
          classLabel: payload.classLabel,
        }}
        onClose={() => {
          if (window.AndroidSmartboardBridge?.onClose) {
            window.AndroidSmartboardBridge.onClose();
          }
        }}
        onAskInApp={(promptText) => {
          if (window.AndroidSmartboardBridge?.onAskInApp) {
            window.AndroidSmartboardBridge.onAskInApp(promptText || payload.prompt);
          }
        }}
      />
    </div>
  );
}
