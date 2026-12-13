import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Download,
  Smartphone,
  Lock,
  CheckCircle2,
  Sparkles,
  WifiOff,
  Trophy,
  Zap,
} from 'lucide-react';
import { ChallengeReleaseInfo } from '../types/challenge';
import { APP_VERSION_NAME, DEFAULT_APK_DOWNLOAD_URL } from '../config/appVersion';

interface BrowserDownloadAppModalProps {
  isOpen: boolean;
  latestRelease?: ChallengeReleaseInfo | null;
  playerScorePercent?: number;
  onClose: () => void;
}

const COUNTDOWN_SECONDS = 10;

const PROGRESS_WIDTH_CLASSES: Record<number, string> = {
  10: 'w-0',
  9: 'w-[10%]',
  8: 'w-[20%]',
  7: 'w-[30%]',
  6: 'w-[40%]',
  5: 'w-[50%]',
  4: 'w-[60%]',
  3: 'w-[70%]',
  2: 'w-[80%]',
  1: 'w-[90%]',
  0: 'w-full',
};

export const BrowserDownloadAppModal: React.FC<BrowserDownloadAppModalProps> = ({
  isOpen,
  latestRelease,
  playerScorePercent,
  onClose,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    if (!isOpen || isNative) return;
    setSecondsLeft(COUNTDOWN_SECONDS);

    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isOpen, isNative]);

  useEffect(() => {
    if (!isOpen || isNative) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (secondsLeft > 0) {
          e.preventDefault();
          e.stopPropagation();
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isNative, secondsLeft, onClose]);

  if (!isOpen || isNative) {
    return null;
  }

  const downloadUrl = latestRelease?.apkUrl || DEFAULT_APK_DOWNLOAD_URL;
  const versionName = latestRelease?.versionName || APP_VERSION_NAME;
  const isLocked = secondsLeft > 0;
  const progressWidthClass = PROGRESS_WIDTH_CLASSES[secondsLeft] || 'w-full';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="browser-download-modal-title"
      className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      onClick={() => {
        if (!isLocked) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-3xl border border-indigo-400/25 bg-[#10152B] text-slate-100 shadow-2xl shadow-indigo-950/80"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative border-b border-white/10 bg-gradient-to-br from-indigo-600/30 via-violet-600/20 to-transparent px-6 pb-5 pt-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/30">
            <Smartphone className="h-7 w-7 text-white" />
          </div>

          {typeof playerScorePercent === 'number' && (
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Score Submitted ({playerScorePercent}%)
            </div>
          )}

          <h2
            id="browser-download-modal-title"
            className="text-xl font-extrabold tracking-tight text-white"
          >
            Get the Full StudyQuiz AI App
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            Your ranking is live! Download the latest Android app{' '}
            <span className="font-bold text-indigo-300">v{versionName}</span> for instant
            one-tap friend challenges and offline exam practice.
          </p>
        </div>

        <div className="space-y-2.5 border-b border-white/10 bg-[#0B1022]/80 px-6 py-4 text-xs text-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300">
              <Trophy className="h-4 w-4" />
            </div>
            <span>Open friend challenge links directly inside the app with live rankings</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
              <WifiOff className="h-4 w-4" />
            </div>
            <span>Offline CBT exam mode, PDF note generator &amp; AI doubt solver</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
              <Zap className="h-4 w-4" />
            </div>
            <span>Latest release v{versionName} — faster, smoother, ad-free</span>
          </div>
        </div>

        <div className="space-y-3.5 p-6">
          <a
            href={downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 via-violet-600 to-indigo-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-indigo-600/30 transition hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <Download className="h-4.5 w-4.5" />
            <span>Download Latest Version (v{versionName})</span>
          </a>

          <div className="space-y-2 pt-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full bg-gradient-to-r from-indigo-400 to-emerald-400 transition-all duration-1000 ease-linear ${progressWidthClass}`}
              />
            </div>

            <button
              type="button"
              disabled={isLocked}
              onClick={() => {
                if (!isLocked) {
                  onClose();
                }
              }}
              className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-bold transition ${
                isLocked
                  ? 'cursor-not-allowed border-white/10 bg-white/5 text-slate-400'
                  : 'cursor-pointer border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400'
              }`}
            >
              {isLocked ? (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  <span>Close in {secondsLeft}s</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Close &amp; View Leaderboard</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
