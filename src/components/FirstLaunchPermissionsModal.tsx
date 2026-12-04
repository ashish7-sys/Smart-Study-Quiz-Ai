import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Layers,
  Mic,
  Play,
  RotateCcw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import {
  nativeHinataAssistant,
  type HinataAssistantStatus,
} from '../services/nativeHinataAssistant';

interface FirstLaunchPermissionsModalProps {
  open: boolean;
  onComplete: () => void;
}

const ANIMATION_STEPS = [
  {
    badge: 'Step 1 of 4',
    title: 'Tap "Digital assistant app"',
    caption: 'In Android Settings, tap Digital assistant app (or Device assistance app).',
  },
  {
    badge: 'Step 2 of 4',
    title: 'Choose "StudyQuiz AI"',
    caption: 'Select StudyQuiz AI from the assistant list so it stays active.',
  },
  {
    badge: 'Step 3 of 4',
    title: 'Tap "OK" to confirm',
    caption: 'Confirm the Android popup so it never resets back to None.',
  },
  {
    badge: 'Step 4 of 4',
    title: 'Hold Home Button Anytime!',
    caption: 'Return here — then long-press your middle Home button in any app.',
  },
] as const;

const REDIRECT_TOTAL_SECONDS = 5;

function AssistantSetupAnimation({
  secondsLeft,
  redirected,
  onOpenSettingsNow,
  onReplay,
  onCloseGuide,
}: {
  secondsLeft: number;
  redirected: boolean;
  onOpenSettingsNow: () => void;
  onReplay: () => void;
  onCloseGuide: () => void;
}) {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPhase((prev) => (prev + 1) % ANIMATION_STEPS.length);
    }, 1250);
    return () => window.clearInterval(timer);
  }, []);

  const currentStep = ANIMATION_STEPS[phase];

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-cyan-400/40 bg-slate-950/90 p-3 shadow-[0_12px_36px_rgba(6,182,212,0.18)]">
      {/* Header strip with live countdown */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {currentStep.badge}
        </span>
        <span className="text-[11px] font-semibold text-cyan-200/90">
          {redirected
            ? 'Opening Settings...'
            : `Opening Settings in ${secondsLeft}s`}
        </span>
      </div>

      {/* Animated Phone Screen Mockup */}
      <div className="relative mx-auto w-full max-w-[260px] overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-b from-[#111827] via-[#0b1120] to-[#060914] p-2.5 shadow-inner">
        {/* Mini Android Status Bar */}
        <div className="mb-2 flex items-center justify-between px-1 text-[9px] font-medium text-slate-400">
          <span>9:41</span>
          <div className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400/80" />
            <span className="h-1.5 w-3 rounded-sm bg-slate-500/80" />
          </div>
        </div>

        {/* Scene Container */}
        <div className="relative h-[132px] overflow-hidden rounded-xl border border-white/10 bg-slate-900/95 p-2">
          {/* SCENE 0: Android Settings -> Tap Digital assistant app */}
          {phase === 0 && (
            <div className="flex h-full flex-col justify-between">
              <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-200">
                <Settings className="h-3 w-3 text-cyan-300" aria-hidden="true" />
                <span>Default apps</span>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between rounded-lg bg-white/5 px-2 py-1.5 text-[10px] text-slate-400">
                  <span>Browser app</span>
                  <ChevronRight className="h-3 w-3 opacity-50" />
                </div>
                <div className="relative flex items-center justify-between rounded-lg border border-cyan-400/80 bg-cyan-500/15 px-2 py-1.5 text-[10px] font-semibold text-white shadow-[0_0_16px_rgba(34,211,238,0.35)]">
                  <div>
                    <p className="leading-tight">Digital assistant app</p>
                    <p className="text-[8px] font-normal text-cyan-200/80">
                      Device assistance app
                    </p>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-cyan-300" />
                  {/* Animated Tap Indicator */}
                  <span
                    className="pointer-events-none absolute right-6 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  >
                    <span className="absolute -inset-2 animate-ping rounded-full bg-cyan-400/60" />
                    <span className="relative block h-3.5 w-3.5 rounded-full border-2 border-white bg-cyan-400 shadow-lg" />
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-white/5 px-2 py-1 text-[10px] text-slate-500">
                  <span>Home app</span>
                  <ChevronRight className="h-3 w-3 opacity-40" />
                </div>
              </div>
            </div>
          )}

          {/* SCENE 1: Assistant Picker -> Select StudyQuiz AI */}
          {phase === 1 && (
            <div className="flex h-full flex-col justify-between">
              <p className="text-[10px] font-bold text-slate-200">
                Default digital assistant
              </p>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 rounded-lg bg-white/5 px-2 py-1 text-[10px] text-slate-400">
                  <span className="h-3 w-3 rounded-full border border-slate-500" />
                  <span>None</span>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-white/5 px-2 py-1 text-[10px] text-slate-400">
                  <span className="h-3 w-3 rounded-full border border-slate-500" />
                  <span>Google</span>
                </div>
                <div className="relative flex items-center justify-between rounded-lg border border-emerald-400/80 bg-emerald-500/15 px-2 py-1.5 text-[10px] font-bold text-white shadow-[0_0_16px_rgba(16,185,129,0.35)]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-emerald-300 bg-emerald-400 text-slate-950">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                    <span>StudyQuiz AI</span>
                  </div>
                  <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-[8px] font-bold text-emerald-200">
                    SELECTED
                  </span>
                  <span
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  >
                    <span className="absolute -inset-2 animate-ping rounded-full bg-emerald-400/60" />
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* SCENE 2: Confirmation Popup -> Tap OK */}
          {phase === 2 && (
            <div className="flex h-full flex-col items-center justify-center">
              <div className="w-full rounded-xl border border-purple-400/40 bg-[#1a1638] p-2.5 shadow-lg">
                <p className="text-[10px] font-bold text-white">
                  Set StudyQuiz AI as assistant?
                </p>
                <p className="mt-0.5 text-[9px] leading-snug text-purple-200/75">
                  StudyQuiz AI will read the screen when you hold Home.
                </p>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <span className="rounded-md px-2 py-0.5 text-[9px] text-slate-400">
                    Cancel
                  </span>
                  <span className="relative rounded-md bg-cyan-400 px-2.5 py-0.5 text-[9px] font-extrabold text-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.65)]">
                    OK
                    <span
                      className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 animate-ping rounded-full bg-white/80"
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* SCENE 3: Long-Press Home Button -> StudyQuiz AI Overlay Rises */}
          {phase === 3 && (
            <div className="flex h-full flex-col justify-between">
              <div className="rounded-lg border border-cyan-400/40 bg-gradient-to-r from-cyan-500/20 via-purple-500/20 to-fuchsia-500/20 p-2 text-center shadow-md transition-all">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-cyan-200">
                  <Sparkles className="h-3 w-3 text-cyan-300" aria-hidden="true" />
                  <span>StudyQuiz AI Ready!</span>
                </div>
                <p className="mt-0.5 text-[8.5px] text-purple-100/80">
                  Circle &amp; solve any question on screen
                </p>
              </div>
              <div className="text-center text-[9px] font-semibold text-cyan-300">
                Hold center Home button (1 sec)
              </div>
              {/* Mini Android Nav Bar */}
              <div className="flex items-center justify-around rounded-lg bg-slate-950/90 py-1.5">
                <span className="h-2 w-2 rotate-45 border-b border-l border-slate-500" />
                <span className="relative flex h-4 w-4 items-center justify-center">
                  <span className="absolute -inset-1.5 animate-ping rounded-full bg-cyan-400/60" />
                  <span className="relative h-3.5 w-3.5 rounded-full border-2 border-cyan-300 bg-cyan-400/30 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
                </span>
                <span className="h-2.5 w-2.5 rounded-[2px] border border-slate-500" />
              </div>
            </div>
          )}
        </div>

        {/* Step Indicator Dots */}
        <div className="mt-2 flex items-center justify-center gap-1.5">
          {ANIMATION_STEPS.map((s, idx) => (
            <button
              key={s.badge}
              type="button"
              onClick={() => setPhase(idx)}
              aria-label={`View ${s.badge}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === phase
                  ? 'w-5 bg-cyan-400'
                  : 'w-1.5 bg-white/25 hover:bg-white/40'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Live Step Caption */}
      <div className="mt-2.5 text-center">
        <p className="text-xs font-bold text-white">{currentStep.title}</p>
        <p className="mt-0.5 text-[11px] leading-snug text-purple-200/80">
          {currentStep.caption}
        </p>
      </div>

      {/* Countdown Progress Bar */}
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-purple-400 to-fuchsia-400 transition-all duration-1000 ease-linear"
          style={{
            width: `${Math.min(
              100,
              Math.max(
                8,
                ((REDIRECT_TOTAL_SECONDS - secondsLeft) /
                  REDIRECT_TOTAL_SECONDS) *
                  100
              )
            )}%`,
          }}
        />
      </div>

      {/* Action Buttons */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onReplay}
          className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-purple-100 transition hover:bg-white/10 active:scale-95"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Replay
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCloseGuide}
            className="rounded-xl px-2 py-1.5 text-[11px] font-medium text-purple-200/75 transition hover:text-white"
          >
            Hide
          </button>
          <button
            type="button"
            onClick={onOpenSettingsNow}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 shadow-sm transition hover:bg-cyan-400 active:scale-95"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            Open Settings Now
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Shown ONCE on first launch of the installed Android APK (immediately after the intro splash
 * animation and BEFORE the login / student details pages) to request all required permissions
 * upfront (Camera, Microphone, Notifications, Display Over Other Apps, and Default Digital
 * Assistant App) so the user is never nagged again later and onboarding never crashes.
 */
export function FirstLaunchPermissionsModal({
  open,
  onComplete,
}: FirstLaunchPermissionsModalProps) {
  const [status, setStatus] = useState<HinataAssistantStatus | null>(null);
  const [requestingCore, setRequestingCore] = useState(false);
  const [showAssistantGuide, setShowAssistantGuide] = useState(false);
  const [guideSecondsLeft, setGuideSecondsLeft] = useState(
    REDIRECT_TOTAL_SECONDS
  );
  const [guideRedirected, setGuideRedirected] = useState(false);
  const redirectTriggeredRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    const next = await nativeHinataAssistant.getStatus();
    setStatus(next);
  }, []);

  const launchDefaultAssistantSettings = useCallback(async () => {
    if (redirectTriggeredRef.current) return;
    redirectTriggeredRef.current = true;
    setGuideRedirected(true);
    try {
      await nativeHinataAssistant.openDefaultAssistantSettings();
    } finally {
      window.setTimeout(() => {
        redirectTriggeredRef.current = false;
        void refreshStatus();
      }, 1100);
    }
  }, [refreshStatus]);

  useEffect(() => {
    if (!open) {
      setShowAssistantGuide(false);
      setGuideSecondsLeft(REDIRECT_TOTAL_SECONDS);
      setGuideRedirected(false);
      redirectTriggeredRef.current = false;
      return;
    }
    void refreshStatus();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [open, refreshStatus]);

  // Countdown timer that plays the coded setup animation first, then redirects to Android Settings
  useEffect(() => {
    if (!open || !showAssistantGuide || guideRedirected) return;
    if (guideSecondsLeft <= 0) {
      void launchDefaultAssistantSettings();
      return;
    }
    const timer = window.setTimeout(() => {
      setGuideSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    open,
    showAssistantGuide,
    guideSecondsLeft,
    guideRedirected,
    launchDefaultAssistantSettings,
  ]);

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

  const handleSelectDefaultAssistant = () => {
    redirectTriggeredRef.current = false;
    setGuideRedirected(false);
    setGuideSecondsLeft(REDIRECT_TOTAL_SECONDS);
    setShowAssistantGuide(true);
  };

  const handleOpenSettingsImmediately = () => {
    setGuideSecondsLeft(0);
    void launchDefaultAssistantSettings();
  };

  const handleReplayGuide = () => {
    redirectTriggeredRef.current = false;
    setGuideRedirected(false);
    setGuideSecondsLeft(REDIRECT_TOTAL_SECONDS);
  };

  const handleFinish = async () => {
    setShowAssistantGuide(false);
    await nativeHinataAssistant.markPermissionsSetupDone();
    onComplete();
  };

  return (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/85 p-3 sm:p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-launch-perms-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-purple-400/35 bg-gradient-to-b from-[#16103e] via-[#0e0a2c] to-[#08061a] text-white shadow-[0_24px_64px_rgba(0,0,0,0.75)]">
        <div className="shrink-0 border-b border-purple-500/20 px-5 py-4">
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
                Allow once before login so StudyQuiz AI runs smoothly without interruptions.
              </p>
            </div>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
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
              <CheckCircle2
                className="h-5 w-5 shrink-0 text-emerald-400"
                aria-label="Allowed"
              />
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
              <CheckCircle2
                className="h-5 w-5 shrink-0 text-emerald-400"
                aria-label="Allowed"
              />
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

          {/* Step 3: Default Digital Assistant (Home button long-press) + Method + Coded Animation */}
          <div className="rounded-2xl border border-cyan-400/25 bg-white/5 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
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
                <CheckCircle2
                  className="h-5 w-5 shrink-0 text-emerald-400"
                  aria-label="Selected"
                />
              ) : (
                <button
                  type="button"
                  onClick={handleSelectDefaultAssistant}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 active:scale-95"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  Select
                </button>
              )}
            </div>

            {/* Step-by-Step Method directly below Default Digital Assistant */}
            <div className="mt-3 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2.5">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-cyan-300">
                How to enable (Step-by-Step Method)
              </p>
              <ol className="space-y-1 text-[11px] leading-relaxed text-purple-100/85">
                <li className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-bold text-cyan-300">
                    1
                  </span>
                  <span>
                    Tap <strong className="text-white">Select</strong> above — a quick animated guide plays, then Android Settings opens automatically.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-bold text-cyan-300">
                    2
                  </span>
                  <span>
                    Tap <strong className="text-white">Digital assistant app</strong> (or <strong className="text-white">Device assistance app</strong> on Samsung).
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-bold text-cyan-300">
                    3
                  </span>
                  <span>
                    Select <strong className="text-emerald-300">StudyQuiz AI</strong> and tap <strong className="text-white">OK</strong> to confirm.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-bold text-cyan-300">
                    4
                  </span>
                  <span>
                    Press <strong className="text-white">Back</strong> to return here — now hold the center <strong className="text-white">Home button</strong> anywhere!
                  </span>
                </li>
              </ol>
            </div>

            {/* Coded Animated Guide (appears immediately on clicking Select, then redirects to Settings) */}
            {showAssistantGuide && !defaultAssistantGranted && (
              <AssistantSetupAnimation
                secondsLeft={guideSecondsLeft}
                redirected={guideRedirected}
                onOpenSettingsNow={handleOpenSettingsImmediately}
                onReplay={handleReplayGuide}
                onCloseGuide={() => setShowAssistantGuide(false)}
              />
            )}
          </div>

          <p className="flex items-center gap-1.5 px-1 text-[11px] text-purple-200/65">
            <Mic
              className="h-3.5 w-3.5 shrink-0 text-cyan-300"
              aria-hidden="true"
            />
            <span>
              You can change these permissions anytime from Android Settings.
            </span>
          </p>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-purple-500/20 px-5 py-3.5">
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
            {allReady ? 'All Set — Continue' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
