import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Layers,
  Mic,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  nativeHinataAssistant,
  type HinataAssistantStatus,
} from '../services/nativeHinataAssistant';

interface FirstLaunchPermissionsModalProps {
  open: boolean;
  onComplete: () => void;
}

/**
 * Shown ONCE on first launch of the installed Android APK to request all required permissions
 * upfront (Camera, Microphone, Notifications, Display Over Other Apps, and Default Digital
 * Assistant App) so the user is never nagged again later.
 */
export function FirstLaunchPermissionsModal({
  open,
  onComplete,
}: FirstLaunchPermissionsModalProps) {
  const [status, setStatus] = useState<HinataAssistantStatus | null>(null);
  const [requestingCore, setRequestingCore] = useState(false);

  const refreshStatus = useCallback(async () => {
    const next = await nativeHinataAssistant.getStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshStatus();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [open, refreshStatus]);

  if (!open) return null;

  const coreAllGranted = Boolean(
    status?.hasCameraPermission &&
      status?.hasMicrophonePermission &&
      status?.hasNotificationPermission
  );
  const overlayGranted = Boolean(status?.hasOverlayPermission);
  const defaultAssistantGranted = Boolean(status?.isDefaultAssistant);
  const allReady = coreAllGranted && overlayGranted && defaultAssistantGranted;

  const handleRequestCore = async () => {
    setRequestingCore(true);
    try {
      await nativeHinataAssistant.requestAllRuntimePermissions();
      await refreshStatus();
    } finally {
      setRequestingCore(false);
    }
  };

  const handleRequestOverlay = async () => {
    await nativeHinataAssistant.requestOverlayPermission();
    window.setTimeout(() => void refreshStatus(), 900);
  };

  const handleOpenDefaultAssistant = async () => {
    await nativeHinataAssistant.openDefaultAssistantSettings();
    window.setTimeout(() => void refreshStatus(), 1100);
  };

  const handleFinish = async () => {
    await nativeHinataAssistant.markPermissionsSetupDone();
    onComplete();
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-launch-perms-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-purple-400/35 bg-gradient-to-b from-[#16103e] via-[#0e0a2c] to-[#08061a] text-white shadow-[0_24px_64px_rgba(0,0,0,0.7)]">
        <div className="border-b border-purple-500/20 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-300">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="first-launch-perms-title"
                className="font-display text-lg font-bold tracking-tight text-white"
              >
                One-Time Permission Setup
              </h2>
              <p className="text-xs text-purple-200/80">
                Allow once now so StudyQuiz AI never asks again.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3 p-5">
          {/* Step 1: Camera, Mic, Notifications in a single Android prompt */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 px-3.5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-500/20 text-purple-200">
                <Camera className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  Camera, Mic &amp; Notifications
                </p>
                <p className="text-[11px] text-purple-200/75">
                  Photo scan, Live Voice &amp; background task alerts
                </p>
              </div>
            </div>
            {coreAllGranted ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-label="Allowed" />
            ) : (
              <button
                type="button"
                disabled={requestingCore}
                onClick={() => void handleRequestCore()}
                className="shrink-0 rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 active:scale-95 disabled:opacity-60"
              >
                {requestingCore ? 'Asking...' : 'Allow All'}
              </button>
            )}
          </div>

          {/* Step 2: Display Over Other Apps */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 px-3.5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fuchsia-500/20 text-fuchsia-200">
                <Layers className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  Display Over Other Apps
                </p>
                <p className="text-[11px] text-purple-200/75">
                  Floating Hinata sticker &amp; Select from Screen overlay
                </p>
              </div>
            </div>
            {overlayGranted ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-label="Allowed" />
            ) : (
              <button
                type="button"
                onClick={() => void handleRequestOverlay()}
                className="shrink-0 rounded-xl bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500 active:scale-95"
              >
                Enable
              </button>
            )}
          </div>

          {/* Step 3: Default Digital Assistant (Home button long-press) */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 px-3.5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-200">
                <Smartphone className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  Default Digital Assistant
                </p>
                <p className="text-[11px] text-purple-200/75">
                  Hold middle Home button in any app to open StudyQuiz overlay
                </p>
              </div>
            </div>
            {defaultAssistantGranted ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-label="Selected" />
            ) : (
              <button
                type="button"
                onClick={() => void handleOpenDefaultAssistant()}
                className="shrink-0 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 active:scale-95"
              >
                Select
              </button>
            )}
          </div>

          <p className="flex items-center gap-1.5 px-1 text-[11px] text-purple-200/65">
            <Mic className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
            <span>
              In Digital Assistant settings, choose <strong>StudyQuiz AI</strong> once.
            </span>
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-purple-500/20 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void handleFinish()}
            className="text-xs font-medium text-purple-200/70 transition hover:text-white"
          >
            Skip for now
          </button>
          <button
            type="button"
            onClick={() => void handleFinish()}
            className="rounded-xl bg-gradient-to-r from-cyan-500 via-purple-600 to-fuchsia-600 px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:brightness-110 active:scale-95"
          >
            {allReady ? 'All Set — Continue' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
}
