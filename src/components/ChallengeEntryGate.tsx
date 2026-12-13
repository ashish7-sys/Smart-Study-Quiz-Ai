import React, { useState } from 'react';
import {
  Trophy,
  Smartphone,
  Globe,
  Download,
  Users,
  BookOpen,
  HelpCircle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Target,
} from 'lucide-react';
import { FriendChallenge } from '../types';
import { ChallengeReleaseInfo } from '../types/challenge';
import { APP_VERSION_NAME, DEFAULT_APK_DOWNLOAD_URL } from '../config/appVersion';

interface ChallengeEntryGateProps {
  challenge: FriendChallenge;
  latestRelease?: ChallengeReleaseInfo | null;
  onContinueInBrowser: (playerName: string) => void;
  onDismiss?: () => void;
}

export const ChallengeEntryGate: React.FC<ChallengeEntryGateProps> = ({
  challenge,
  latestRelease,
  onContinueInBrowser,
  onDismiss,
}) => {
  const [step, setStep] = useState<'choice' | 'name'>('choice');
  const [playerName, setPlayerName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [openingApp, setOpeningApp] = useState(false);

  const cleanCode = encodeURIComponent(challenge.code.trim().toUpperCase());
  const downloadUrl = latestRelease?.apkUrl || DEFAULT_APK_DOWNLOAD_URL;
  const versionLabel = latestRelease?.versionName || APP_VERSION_NAME;
  const playerCount = Math.max(1, challenge.leaderboard?.length || 1);
  const questionCount = challenge.quiz?.questions?.length || 0;
  const challengeTitle = challenge.quiz?.title || 'Friend Quiz Challenge';
  const challengeSubject = challenge.quiz?.subject || 'General Practice';
  const targetPercent =
    typeof challenge.challengerScore?.scorePercent === 'number'
      ? challenge.challengerScore.scorePercent
      : null;

  const handleOpenInApp = () => {
    setOpeningApp(true);
    const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
    const isAndroid =
      typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');

    if (isAndroid) {
      const fallbackUrl = encodeURIComponent(currentUrl);
      const intentUrl = `intent://challenge/${cleanCode}#Intent;scheme=studyquiz;package=com.studyquiz.ai;S.browser_fallback_url=${fallbackUrl};end`;
      window.location.href = intentUrl;
    } else {
      window.location.href = `studyquiz://challenge/${cleanCode}`;
    }

    window.setTimeout(() => {
      setOpeningApp(false);
    }, 2200);
  };

  const handleStartBrowserQuiz = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = playerName.trim().slice(0, 40);
    if (trimmed.length < 2) {
      setNameError('Please enter at least 2 characters for the leaderboard.');
      return;
    }
    setNameError(null);
    onContinueInBrowser(trimmed);
  };

  return (
    <div className="fixed inset-0 z-[120] overflow-y-auto bg-[#080B16] text-slate-100">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-28 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-72 w-72 rounded-full bg-violet-600/15 blur-3xl" />
      </div>

      <div className="relative flex min-h-full flex-col items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-md overflow-hidden rounded-3xl border border-indigo-400/20 bg-[#11162A]/95 shadow-2xl shadow-indigo-950/60 backdrop-blur-xl">
          <div className="relative border-b border-white/10 bg-gradient-to-br from-indigo-600/25 via-violet-600/15 to-transparent px-6 pb-6 pt-7 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/30">
              <Trophy className="h-7 w-7 text-white" />
            </div>

            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-indigo-400/30 bg-indigo-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-200">
              <Sparkles className="h-3 w-3" />
              StudyQuiz AI Challenge
            </div>

            <h1 className="text-xl font-extrabold leading-snug tracking-tight text-white sm:text-2xl">
              {challengeTitle}
            </h1>

            <p className="mt-2 text-sm text-slate-300">
              <span className="font-bold text-indigo-300">
                {challenge.challengerName || 'A Friend'}
              </span>{' '}
              challenged you to beat their score!
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/10 border-b border-white/10 bg-[#0D1224]/70">
            <div className="px-3 py-3.5 text-center">
              <div className="mb-1 flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <Target className="h-3 w-3 text-amber-400" />
                Target
              </div>
              <div className="text-base font-extrabold text-amber-300">
                {targetPercent !== null ? `${targetPercent}%` : 'Open'}
              </div>
            </div>
            <div className="px-3 py-3.5 text-center">
              <div className="mb-1 flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <HelpCircle className="h-3 w-3 text-indigo-400" />
                Questions
              </div>
              <div className="text-base font-extrabold text-white">{questionCount}</div>
            </div>
            <div className="px-3 py-3.5 text-center">
              <div className="mb-1 flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <Users className="h-3 w-3 text-emerald-400" />
                Players
              </div>
              <div className="text-base font-extrabold text-emerald-300">{playerCount}</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-white/5 bg-white/[0.02] px-6 py-2.5 text-xs text-slate-300">
            <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span className="truncate">{challengeSubject}</span>
            </span>
            <span className="shrink-0 rounded-md bg-white/5 px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider text-indigo-200">
              {challenge.code}
            </span>
          </div>

          <div className="p-6">
            {step === 'choice' ? (
              <div className="space-y-4">
                <div className="flex flex-col items-center">
                  <button
                    type="button"
                    onClick={handleOpenInApp}
                    className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-indigo-600/30 transition hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <Smartphone className="h-4.5 w-4.5" />
                    <span>{openingApp ? 'Opening StudyQuiz AI...' : 'Open in App'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <a
                    href={downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300 underline decoration-indigo-400/50 underline-offset-4 transition hover:text-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download</span>
                    <span className="text-[11px] font-normal text-slate-400 no-underline">
                      (Latest APK v{versionLabel})
                    </span>
                  </a>
                </div>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-white/10" />
                  <span className="mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    or play instantly
                  </span>
                  <div className="flex-grow border-t border-white/10" />
                </div>

                <button
                  type="button"
                  onClick={() => setStep('name')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-5 py-3.5 text-sm font-bold text-slate-100 transition hover:border-indigo-400/40 hover:bg-white/10 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <Globe className="h-4 w-4 text-indigo-300" />
                  <span>Continue with Browser</span>
                </button>

                {onDismiss && (
                  <button
                    type="button"
                    onClick={onDismiss}
                    className="w-full pt-1 text-center text-xs font-medium text-slate-400 transition hover:text-slate-200"
                  >
                    Back to StudyQuiz Home
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleStartBrowserQuiz} className="space-y-4">
                <div>
                  <label
                    htmlFor="challenge-guest-name"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-indigo-200"
                  >
                    Enter Your Name for the Leaderboard
                  </label>
                  <input
                    id="challenge-guest-name"
                    type="text"
                    autoFocus
                    maxLength={40}
                    value={playerName}
                    onChange={(e) => {
                      setPlayerName(e.target.value);
                      if (nameError) setNameError(null);
                    }}
                    placeholder="e.g. Aarav, Priya..."
                    className="w-full rounded-xl border border-indigo-400/30 bg-[#0A0E1E] px-4 py-3 text-sm font-semibold text-white placeholder-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  {nameError && (
                    <p className="mt-1.5 text-xs font-medium text-rose-400">{nameError}</p>
                  )}
                </div>

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-emerald-600/25 transition hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <span>Start Quiz Now</span>
                  <ArrowRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStep('choice');
                    setNameError(null);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 py-1.5 text-xs font-semibold text-slate-400 transition hover:text-slate-200"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to options</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
