import React, { useCallback, useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  Bell,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Download,
  GraduationCap,
  LogOut,
  Moon,
  Pencil,
  RefreshCw,
  RotateCcw,
  Scan,
  Share2,
  Smartphone,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import {
  CLASS_DEFINITIONS,
  doesClassRequireBoard,
  formatProfileClassAndBoard,
  parseProfileClassAndBoard,
  PROFILE_BOARD_PRESETS,
} from '../data/subjectsSyllabus';
import { api } from '../services/api';
import type { AppSettings, StudyProfileStats } from '../types';
import {
  isNativeHinataAssistantAvailable,
  nativeHinataAssistant,
  type HinataAssistantStatus,
} from '../services/nativeHinataAssistant';
import { LearnAboutModal } from './LearnAboutModal';
import { SecretsApiKeySection } from './SecretsApiKeySection';
import { UpdateHistoryFooterButton } from './UpdateHistoryFooterButton';
import { getActiveLocalWebBundleVersion } from '../services/otaWebUpdater';
import {
  DEFAULT_NEON_WAVE_SETTINGS,
  type NeonWaveSettings,
} from '../utils/neonWaveSettings';

interface SettingsViewProps {
  settings: AppSettings;
  stats: StudyProfileStats | null;
  cloudUser: FirebaseUser | null;
  cloudSyncing: boolean;
  cloudError: string | null;
  onSignOutGoogle: () => Promise<void>;
  onResendVerification?: () => Promise<void>;
  onCheckEmailVerified?: () => Promise<boolean>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onUpdateUserProfile: (name: string, studentClass: string) => Promise<void>;
  onResetProfile: () => Promise<void>;
  onDownloadBackup?: () => Promise<void>;
  onRestoreBackupFile?: (file: File) => Promise<void>;
  onOpenAdminVault?: () => void;
  adminToken?: string | null;
  onTestFloatingOrb: () => void;
  onOpenHinataAssistant?: () => void;
  appVersionName: string;
  checkingForUpdate: boolean;
  updateStatusMessage: string | null;
  onCheckForUpdates: () => Promise<void>;
  neonWaveSettings?: NeonWaveSettings;
  onUpdateNeonWaveSettings?: (patch: Partial<NeonWaveSettings>) => void;
  currentOtaVersion?: string;
  onManualCheckUpdates?: () => Promise<{ foundUpdate?: boolean; message?: string } | void>;
}

export function SettingsView({
  settings,
  stats,
  cloudUser,
  cloudSyncing,
  cloudError,
  onSignOutGoogle,
  onResendVerification,
  onCheckEmailVerified,
  onUpdateSettings,
  onUpdateUserProfile,
  onResetProfile,
  onTestFloatingOrb,
  onOpenHinataAssistant,
  appVersionName,
  checkingForUpdate,
  updateStatusMessage,
  onCheckForUpdates,
  neonWaveSettings = DEFAULT_NEON_WAVE_SETTINGS,
  onUpdateNeonWaveSettings,
  currentOtaVersion,
  onManualCheckUpdates,
}: SettingsViewProps) {
  const activeOtaVer = currentOtaVersion ?? getActiveLocalWebBundleVersion();
  const handleRecheckAll =
    onManualCheckUpdates ??
    (async () => {
      await onCheckForUpdates();
    });
  const isNative = isNativeHinataAssistantAvailable();
  const initialParsed = parseProfileClassAndBoard(stats?.studentClass);
  const [nameInput, setNameInput] = useState(
    () => stats?.userName?.trim() || cloudUser?.displayName?.trim() || 'Student'
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(initialParsed.classId);
  const [customClassInput, setCustomClassInput] = useState<string>(initialParsed.customClassInput);
  const [selectedBoardKey, setSelectedBoardKey] = useState<string>(initialParsed.boardKey);
  const [customBoardInput, setCustomBoardInput] = useState<string>(initialParsed.customBoardInput);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [confirmResetProfile, setConfirmResetProfile] = useState(false);
  const [showLearnModal, setShowLearnModal] = useState(false);
  const [assistantStatus, setAssistantStatus] = useState<HinataAssistantStatus | null>(null);
  const [openingAssistantSettings, setOpeningAssistantSettings] = useState(false);

  // Sync profile inputs whenever stats load or change
  useEffect(() => {
    if (stats?.userName?.trim()) {
      setNameInput(stats.userName.trim());
    }
    if (stats?.studentClass?.trim()) {
      const parsed = parseProfileClassAndBoard(stats.studentClass.trim());
      setSelectedClassId(parsed.classId);
      setCustomClassInput(parsed.customClassInput);
      setSelectedBoardKey(parsed.boardKey);
      setCustomBoardInput(parsed.customBoardInput);
    }
  }, [stats?.userName, stats?.studentClass]);

  const activeClassDef = CLASS_DEFINITIONS.find((c) => c.id === selectedClassId);
  const requiresBoard = doesClassRequireBoard(
    selectedClassId,
    selectedClassId === 'other' ? customClassInput : activeClassDef?.label
  );

  const refreshAssistantStatus = useCallback(async () => {
    if (!isNative) return;
    const st = await nativeHinataAssistant.getStatus();
    setAssistantStatus(st);
  }, [isNative]);

  useEffect(() => {
    void refreshAssistantStatus();
    if (!isNative) return;
    const onFocus = () => {
      void refreshAssistantStatus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [isNative, refreshAssistantStatus]);

  const flashStatus = (msg: string) => {
    setErrorMessage(null);
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage(null), 3800);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    if (selectedClassId === 'other' && customClassInput.trim().length < 2) {
      setErrorMessage('Please enter your custom class or exam name.');
      return;
    }
    if (requiresBoard && selectedBoardKey === 'other' && customBoardInput.trim().length < 2) {
      setErrorMessage('Please enter your custom board name.');
      return;
    }

    const formatted = formatProfileClassAndBoard({
      classId: selectedClassId,
      customClassInput,
      boardKey: selectedBoardKey,
      customBoardInput,
    });

    setSavingName(true);
    try {
      await api.saveSubjectsPreference({
        classId: formatted.resolvedClassId,
        classLabel: formatted.resolvedClassLabel,
        boardId: formatted.resolvedBoardId,
      });
      await onUpdateUserProfile(trimmed, formatted.formattedStudentClass);
      flashStatus(`Profile saved: ${trimmed} · ${formatted.formattedStudentClass}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingName(false);
    }
  };

  const handleSelectDeviceAssistantApp = async () => {
    setErrorMessage(null);
    setOpeningAssistantSettings(true);
    try {
      if (isNative) {
        const opened = await nativeHinataAssistant.openDefaultAssistantSettings();
        if (opened) {
          flashStatus(
            'Android Default Digital Assistant settings opened — select "StudyQuiz AI" as your Device Assistant app.'
          );
        } else {
          flashStatus('Select "StudyQuiz AI" under Default Digital Assistant App in Android Settings.');
        }
        window.setTimeout(() => {
          void refreshAssistantStatus();
        }, 1500);
      } else {
        onOpenHinataAssistant?.();
        flashStatus(
          'On Android APK, this button opens Default Digital Assistant settings to select StudyQuiz AI. Opened Live Assistant preview!'
        );
      }
    } finally {
      setOpeningAssistantSettings(false);
    }
  };

  const handleAllowStickerOverlay = async () => {
    if (!isNative) {
      onOpenHinataAssistant?.();
      return;
    }
    await nativeHinataAssistant.requestOverlayPermission();
    flashStatus('Allow "Display over other apps" for StudyQuiz AI so the popup works over any screen.');
    window.setTimeout(() => {
      void refreshAssistantStatus();
    }, 1500);
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-4 pb-28 sm:px-6 lg:px-8 lg:pb-24">
      {/* Header Banner */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1 text-[11px] font-bold tracking-wide text-purple-600 uppercase dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-300">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Personalize Workspace
          </span>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
            Settings &amp; Preferences
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-indigo-200/75 sm:text-sm">
            Manage your student profile, set StudyQuiz AI as your Device Assistant app, customize theme, and control quiz sharing.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/80 px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm dark:border-purple-500/25 dark:bg-[#110c2e]/90 dark:text-indigo-100">
          <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          <span>Installed v{appVersionName}</span>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mb-5 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <SecretsApiKeySection />

      {/* BENTO LAYOUT */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 1. STUDENT PROFILE & CLOUD ACCOUNT HERO CARD (7 columns on desktop) */}
        <section className="glass-card relative overflow-hidden rounded-3xl border border-purple-500/25 p-5 sm:p-6 lg:col-span-7">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-purple-500 via-fuchsia-500 to-cyan-400" />

          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-purple-600 to-fuchsia-600 text-white shadow-[0_0_20px_rgba(168,85,247,0.4)]">
                <User className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                  Student Profile
                </h2>
                <p className="text-xs text-slate-500 dark:text-indigo-200/75">
                  AI automatically knows your Name, Class{requiresBoard ? ' & Board' : ''} everywhere in the app
                </p>
              </div>
            </div>

            {cloudUser && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cloud Synced</span>
              </span>
            )}
          </div>

          <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
            {/* Display Name */}
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]/90">
              <label
                htmlFor="settings-name-input"
                className="mb-1.5 block text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-cyan-300/85"
              >
                Display Name
              </label>
              <input
                id="settings-name-input"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Enter your name"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/30 dark:bg-[#15103a] dark:text-white"
              />
            </div>

            {/* Separate Class / Target Exam Selector */}
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]/90">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-cyan-300/85">
                  <GraduationCap className="h-3.5 w-3.5" />
                  <span>Class / Exam Track</span>
                </span>
                <span className="text-[11px] font-semibold text-purple-600 dark:text-fuchsia-300">
                  {selectedClassId === 'other'
                    ? customClassInput || 'Custom'
                    : activeClassDef?.label}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {CLASS_DEFINITIONS.map((cls) => {
                  const active = selectedClassId === cls.id;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => setSelectedClassId(cls.id)}
                      className={`rounded-xl px-2.5 py-2 text-center text-xs font-bold transition-all ${
                        active
                          ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-[0_4px_14px_rgba(168,85,247,0.4)]'
                          : 'border border-slate-200 bg-white text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-indigo-100'
                      }`}
                    >
                      {cls.shortLabel}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setSelectedClassId('other')}
                  className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition-all ${
                    selectedClassId === 'other'
                      ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-[0_4px_14px_rgba(168,85,247,0.4)]'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-indigo-100'
                  }`}
                >
                  <Pencil className="h-3 w-3" />
                  <span>Other</span>
                </button>
              </div>

              {selectedClassId === 'other' && (
                <input
                  type="text"
                  maxLength={48}
                  value={customClassInput}
                  onChange={(e) => setCustomClassInput(e.target.value)}
                  placeholder="Enter custom class or exam (e.g., NEET UG, B.Sc, Diploma)"
                  className="mt-2.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/30 dark:bg-[#15103a] dark:text-white"
                />
              )}
            </div>

            {/* Separate Education Board Selector — Automatically Hidden when JEE / Competitive Track is Selected */}
            {requiresBoard ? (
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]/90">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-cyan-300/85">
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>Education Board</span>
                  </span>
                  <span className="text-[11px] font-semibold text-fuchsia-600 dark:text-fuchsia-300">
                    {selectedBoardKey === 'other'
                      ? customBoardInput || 'Custom Board'
                      : PROFILE_BOARD_PRESETS.find((b) => b.key === selectedBoardKey)?.label}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {PROFILE_BOARD_PRESETS.map((b) => {
                    const active = selectedBoardKey === b.key;
                    return (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => setSelectedBoardKey(b.key)}
                        className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-bold transition-all ${
                          active
                            ? 'bg-gradient-to-r from-fuchsia-600 to-purple-600 text-white shadow-[0_4px_14px_rgba(217,70,239,0.4)]'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-indigo-100'
                        }`}
                      >
                        <span className="truncate">{b.shortLabel}</span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {selectedBoardKey === 'other' && (
                  <input
                    type="text"
                    maxLength={40}
                    value={customBoardInput}
                    onChange={(e) => setCustomBoardInput(e.target.value)}
                    placeholder="Enter your Board name (e.g., MP Board, RBSE, JAC)"
                    className="mt-2.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/30 dark:bg-[#15103a] dark:text-white"
                  />
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2.5 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-800 dark:text-cyan-200">
                <Sparkles className="h-4 w-4 shrink-0 text-cyan-500" />
                <span>
                  <strong>IIT-JEE Bilingual Track Selected:</strong> Board selection is automatically hidden because JEE Main &amp; JEE Advance use a unified national syllabus in Hindi + English together.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                {confirmResetProfile ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmResetProfile(false);
                        void onResetProfile();
                      }}
                      className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500"
                    >
                      Confirm Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetProfile(false)}
                      className="rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-500 dark:text-indigo-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResetProfile(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-rose-400 hover:text-rose-600 dark:border-purple-500/30 dark:text-indigo-200 dark:hover:text-rose-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reset Profile</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={savingName || !nameInput.trim()}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 via-fuchsia-600 to-cyan-500 px-5 py-2.5 text-xs font-bold text-white shadow-[0_0_20px_rgba(168,85,247,0.4)] transition hover:brightness-110 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{savingName ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>

          {/* Connected Google/Firebase Account Strip (when signed in) */}
          {cloudUser && (
            <div className="mt-5 rounded-2xl border border-cyan-500/25 bg-cyan-500/5 p-3.5 dark:bg-[#0d0a26]/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {cloudUser.displayName || cloudUser.email}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-indigo-200/75">
                    {cloudUser.email} ·{' '}
                    {cloudUser.emailVerified ? 'Live Cloud Sync Active' : 'Pending email verification'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {!cloudUser.emailVerified && onResendVerification && onCheckEmailVerified && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void onCheckEmailVerified().then((ok) => {
                            if (ok) flashStatus('Email verified! Firebase Cloud Sync is now active.');
                            else flashStatus('Not verified yet — click the link in your inbox first.');
                          });
                        }}
                        className="rounded-lg bg-cyan-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-cyan-500"
                      >
                        Verified
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onResendVerification()
                            .then(() => flashStatus(`Verification email sent to ${cloudUser.email}.`))
                            .catch((e) =>
                              setErrorMessage(e instanceof Error ? e.message : 'Could not send email.')
                            );
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:border-purple-500/30 dark:bg-[#120d2f] dark:text-indigo-100"
                      >
                        Resend Link
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={cloudSyncing}
                    onClick={() => void onSignOutGoogle()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-purple-500/30 dark:bg-[#15103a] dark:text-indigo-100"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
              {cloudError && (
                <p className="mt-2 text-[11px] font-medium text-rose-600 dark:text-rose-300">
                  {cloudError}
                </p>
              )}
            </div>
          )}
        </section>

        {/* 2. DEVICE ASSISTANT APP (STUDYQUIZ AI) SETUP CARD (5 columns on desktop) */}
        <section className="glass-card relative flex flex-col justify-between overflow-hidden rounded-3xl border border-cyan-400/35 bg-gradient-to-br from-purple-900/15 via-indigo-950/20 to-cyan-900/15 p-5 sm:p-6 lg:col-span-5">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-purple-500" />

          <div>
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 via-fuchsia-500 to-purple-600 text-white shadow-[0_0_22px_rgba(34,211,238,0.45)]">
                  <Smartphone className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold tracking-wider text-cyan-600 uppercase dark:text-cyan-300">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Home Button Long-Press
                  </span>
                  <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                    Device Assistant App
                  </h2>
                </div>
              </div>

              {isNative && assistantStatus?.isDefaultAssistant ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  <span>Active</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/20 px-2.5 py-1 text-[10px] font-bold text-cyan-700 dark:text-cyan-200">
                  <span>1-Tap Setup</span>
                </span>
              )}
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-indigo-100/85">
              Set <strong className="text-slate-900 dark:text-white">StudyQuiz AI</strong> as your
              phone&apos;s Default Digital Assistant. Then long-press the{' '}
              <strong className="text-purple-600 dark:text-cyan-300">Center / Home button</strong>{' '}
              from any app or PDF to open the instant popup, attach up to{' '}
              <strong className="text-fuchsia-600 dark:text-fuchsia-300">10 images</strong>, or crop
              your screen!
            </p>

            {/* Status Pills */}
            <div className="mt-3.5 flex flex-wrap gap-2 text-[11px]">
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 font-semibold ${
                  assistantStatus?.isDefaultAssistant
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-purple-400/30 bg-purple-500/10 text-purple-700 dark:text-purple-200'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {assistantStatus?.isDefaultAssistant
                    ? 'StudyQuiz AI Selected as Default'
                    : 'Select "StudyQuiz AI" in Assistant Settings'}
                </span>
              </span>
            </div>
          </div>

          <div className="mt-5 space-y-2.5">
            <button
              type="button"
              disabled={openingAssistantSettings}
              onClick={() => void handleSelectDeviceAssistantApp()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-cyan-500 via-fuchsia-500 to-purple-600 px-4 py-3 text-xs font-extrabold text-white shadow-[0_0_24px_rgba(217,70,239,0.45)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
            >
              <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {assistantStatus?.isDefaultAssistant
                  ? 'Change / Verify Device Assistant App (StudyQuiz AI)'
                  : 'Select StudyQuiz AI as Device Assistant'}
              </span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              {isNative && !assistantStatus?.hasOverlayPermission ? (
                <button
                  type="button"
                  onClick={() => void handleAllowStickerOverlay()}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/15 px-3 py-2 text-[11px] font-bold text-fuchsia-700 hover:bg-fuchsia-500/25 dark:text-fuchsia-200"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Allow Popup Overlay</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSelectDeviceAssistantApp()}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-[11px] font-bold text-slate-700 hover:border-cyan-400 dark:border-purple-500/30 dark:bg-[#120d2f] dark:text-indigo-100"
                >
                  <Smartphone className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" />
                  <span>Assistant Settings</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onOpenHinataAssistant?.()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-[11px] font-bold text-cyan-800 hover:bg-cyan-500/25 dark:text-cyan-200"
              >
                <Sparkles className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                <span>Test Assistant Popup</span>
              </button>
            </div>
          </div>
        </section>

        {/* 3. APPEARANCE & APP THEME CARD (6 columns on desktop) */}
        <section className="glass-card rounded-3xl border border-purple-500/20 p-5 sm:p-6 lg:col-span-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
              {settings.theme === 'dark' ? (
                <Moon className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Sun className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                App Theme &amp; Alerts
              </h2>
              <p className="text-xs text-slate-500 dark:text-indigo-200/75">
                Choose your visual style and real-time study notifications
              </p>
            </div>
          </div>

          {/* Visual Theme Cards */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void onUpdateSettings({ theme: 'dark' })}
              className={`group flex flex-col items-start justify-between rounded-2xl border p-3.5 text-left transition-all ${
                settings.theme === 'dark'
                  ? 'border-fuchsia-400 bg-gradient-to-br from-[#191142] to-[#0b0722] text-white shadow-[0_0_24px_rgba(217,70,239,0.3)]'
                  : 'border-slate-200 bg-white/80 text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#0d0a26] dark:text-indigo-200'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/20 text-fuchsia-300">
                  <Moon className="h-4 w-4" aria-hidden="true" />
                </span>
                {settings.theme === 'dark' && (
                  <span className="rounded-full bg-fuchsia-500/30 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200">
                    Selected
                  </span>
                )}
              </div>
              <div className="mt-3">
                <p className="font-display text-xs font-extrabold">Midnight Dark</p>
                <p className="mt-0.5 text-[11px] opacity-75">
                  Deep cosmic neon · Eye-friendly
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void onUpdateSettings({ theme: 'light' })}
              className={`group flex flex-col items-start justify-between rounded-2xl border p-3.5 text-left transition-all ${
                settings.theme === 'light'
                  ? 'border-purple-500 bg-gradient-to-br from-white to-purple-50 text-slate-900 shadow-[0_0_20px_rgba(168,85,247,0.2)]'
                  : 'border-slate-200 bg-white/80 text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#0d0a26] dark:text-indigo-200'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/20 text-amber-500">
                  <Sun className="h-4 w-4" aria-hidden="true" />
                </span>
                {settings.theme === 'light' && (
                  <span className="rounded-full bg-purple-600/15 px-2 py-0.5 text-[10px] font-bold text-purple-700">
                    Selected
                  </span>
                )}
              </div>
              <div className="mt-3">
                <p className="font-display text-xs font-extrabold">Daylight Light</p>
                <p className="mt-0.5 text-[11px] opacity-75">
                  Crisp textbook paper contrast
                </p>
              </div>
            </button>
          </div>

          {/* Notifications Toggle */}
          <label className="mt-3.5 flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
            <div className="flex items-start gap-2.5">
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-purple-500 dark:text-purple-400" aria-hidden="true" />
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Real Study &amp; Update Notifications
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-indigo-200/75">
                  Alerts for saved quizzes, community quizzes &amp; daily revision reminders
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) => void onUpdateSettings({ notificationsEnabled: e.target.checked })}
              className="h-4 w-4 accent-purple-500"
            />
          </label>
        </section>

        {/* 4. SHARE GENERATED QUIZZES TO OTHERS CARD (6 columns on desktop) */}
        <section className="glass-card flex flex-col justify-between rounded-3xl border border-purple-500/20 p-5 sm:p-6 lg:col-span-6">
          <div>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                  <Share2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                    Share Generated Quiz to Others
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-indigo-200/75">
                    Help classmates practice in &ldquo;Others&apos; Quizzes&rdquo;
                  </p>
                </div>
              </div>

              <span
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                  settings.autoShareQuizzes
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-purple-950 dark:text-indigo-200'
                }`}
              >
                {settings.autoShareQuizzes ? 'Sharing ON' : 'Private'}
              </span>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 transition hover:border-emerald-400/50 dark:bg-[#0d0a26]">
              <div>
                <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                  Share generated quizzes in &ldquo;Others&apos; Quizzes&rdquo;
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-indigo-200/80">
                  When ON, full quizzes (50+ questions) you generate are automatically published to
                  the community feed without exposing your private score history.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoShareQuizzes}
                onChange={(e) => void onUpdateSettings({ autoShareQuizzes: e.target.checked })}
                className="h-5 w-5 shrink-0 accent-emerald-500"
              />
            </label>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-2xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-2.5 text-[11px] text-slate-600 dark:border-purple-500/20 dark:bg-[#0d0a26]/70 dark:text-indigo-200/80">
            <span>You can also share or unshare individual quizzes anytime from My Quizzes.</span>
          </div>
        </section>

        {/* NEON WAVE TOUCH SETTINGS CARD */}
        <section
          data-radius="24"
          className="glow-target glass-card rounded-3xl border border-purple-500/20 p-5 sm:p-6 lg:col-span-12"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 via-fuchsia-500/20 to-amber-500/20 text-cyan-500 dark:text-cyan-300">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  Neon Wave Touch
                </h2>
                <p className="text-xs text-slate-500 dark:text-indigo-200/75">
                  All-color 60fps touch light waves &amp; LED button borders (paused automatically inside Quiz Mode)
                </p>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs font-bold text-slate-900 dark:border-purple-500/25 dark:bg-[#0d0a26] dark:text-white">
              <span>{neonWaveSettings.enabled ? 'Enabled' : 'Off'}</span>
              <input
                type="checkbox"
                aria-label="Enable Neon Wave Touch"
                checked={neonWaveSettings.enabled}
                onChange={(e) => onUpdateNeonWaveSettings?.({ enabled: e.target.checked })}
                className="h-4 w-4 accent-cyan-400"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="neon-wave-speed"
                  className="font-bold text-slate-900 dark:text-white"
                >
                  Wave Speed
                </label>
                <span className="font-mono text-xs font-bold tabular-nums text-cyan-600 dark:text-cyan-300">
                  {Math.round(neonWaveSettings.speed)} px/s
                </span>
              </div>
              <input
                id="neon-wave-speed"
                type="range"
                min={260}
                max={1000}
                step={20}
                value={neonWaveSettings.speed}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({ speed: Number(e.target.value) })
                }
                className="w-full accent-cyan-400 disabled:opacity-45"
              />
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="neon-wave-width"
                  className="font-bold text-slate-900 dark:text-white"
                >
                  Wave Width
                </label>
                <span className="font-mono text-xs font-bold tabular-nums text-fuchsia-600 dark:text-fuchsia-300">
                  {Math.round(neonWaveSettings.waveWidth)} px
                </span>
              </div>
              <input
                id="neon-wave-width"
                type="range"
                min={40}
                max={160}
                step={4}
                value={neonWaveSettings.waveWidth}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({ waveWidth: Number(e.target.value) })
                }
                className="w-full accent-fuchsia-400 disabled:opacity-45"
              />
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="neon-wave-intensity"
                  className="font-bold text-slate-900 dark:text-white"
                >
                  Glow Intensity
                </label>
                <span className="font-mono text-xs font-bold tabular-nums text-amber-600 dark:text-amber-300">
                  {Math.round(neonWaveSettings.glowIntensity * 100)}%
                </span>
              </div>
              <input
                id="neon-wave-intensity"
                type="range"
                min={50}
                max={180}
                step={5}
                value={Math.round(neonWaveSettings.glowIntensity * 100)}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({
                    glowIntensity: Number(e.target.value) / 100,
                  })
                }
                className="w-full accent-amber-400 disabled:opacity-45"
              />
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">Continuous Drag Trail</p>
                <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">
                  Stream neon ripples while swiping
                </p>
              </div>
              <input
                type="checkbox"
                checked={neonWaveSettings.dragTrail}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({ dragTrail: e.target.checked })
                }
                className="h-4 w-4 accent-cyan-400 disabled:opacity-45"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">Tap Sound</p>
                <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">
                  Soft synth chime on tap
                </p>
              </div>
              <input
                type="checkbox"
                checked={neonWaveSettings.sound}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({ sound: e.target.checked })
                }
                className="h-4 w-4 accent-fuchsia-400 disabled:opacity-45"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">Auto Pulse Demo</p>
                <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">
                  Periodic ambient pulse on cards
                </p>
              </div>
              <input
                type="checkbox"
                checked={neonWaveSettings.autoPulse}
                disabled={!neonWaveSettings.enabled}
                onChange={(e) =>
                  onUpdateNeonWaveSettings?.({ autoPulse: e.target.checked })
                }
                className="h-4 w-4 accent-amber-400 disabled:opacity-45"
              />
            </label>
          </div>
        </section>

        {/* 5. SMART CAPTURE & FLOATING QUESTION FINDER ORB (12 columns full-width bento card) */}
        <section className="glass-card rounded-3xl border border-purple-500/20 p-5 sm:p-6 lg:col-span-12">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300">
                <Scan className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  Floating AI Question Finder &amp; Smart Scan
                </h2>
                <p className="text-xs text-slate-500 dark:text-indigo-200/75">
                  Configure floating orb size, glow ring, and auto-capture intervals
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onTestFloatingOrb}
              className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600/20 px-3.5 py-2 text-xs font-bold text-purple-700 hover:bg-purple-600/30 dark:text-purple-200"
            >
              <Scan className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Launch / Preview Orb</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {/* Screen & Camera Scan Intervals */}
            <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Camera className="h-4 w-4 text-cyan-500" aria-hidden="true" />
                <span>Auto-Scan Intervals</span>
              </div>

              <div>
                <label
                  htmlFor="capture-interval-setting"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-indigo-200/80"
                >
                  Screen Study Scan Interval
                </label>
                <select
                  id="capture-interval-setting"
                  value={settings.captureIntervalSec}
                  onChange={(e) =>
                    void onUpdateSettings({ captureIntervalSec: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-white"
                >
                  <option value={5}>Every 5 seconds (Recommended)</option>
                  <option value={6}>Every 6 seconds</option>
                  <option value={10}>Every 10 seconds</option>
                  <option value={15}>Every 15 seconds</option>
                  <option value={20}>Every 20 seconds</option>
                  <option value={30}>Every 30 seconds</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="camera-interval-setting"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-indigo-200/80"
                >
                  Camera Auto-Scan Interval
                </label>
                <select
                  id="camera-interval-setting"
                  value={settings.cameraAutoScanIntervalSec}
                  onChange={(e) =>
                    void onUpdateSettings({ cameraAutoScanIntervalSec: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-white"
                >
                  <option value={5}>Every 5 seconds</option>
                  <option value={8}>Every 8 seconds (Recommended)</option>
                  <option value={12}>Every 12 seconds</option>
                  <option value={20}>Every 20 seconds</option>
                </select>
              </div>
            </div>

            {/* Batch Size & Smart Frame Filter */}
            <div className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="questions-per-capture"
                    className="font-bold text-slate-900 dark:text-white"
                  >
                    Questions per Capture
                  </label>
                  <span className="rounded-lg bg-purple-500/20 px-2 py-0.5 font-mono text-xs font-extrabold text-purple-700 dark:text-purple-300">
                    {settings.questionsPerCapture} Qs
                  </span>
                </div>
                <input
                  id="questions-per-capture"
                  type="range"
                  min={2}
                  max={8}
                  step={1}
                  value={settings.questionsPerCapture}
                  onChange={(e) =>
                    void onUpdateSettings({ questionsPerCapture: Number(e.target.value) })
                  }
                  className="w-full accent-purple-500"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-white/80 p-2.5 dark:border-purple-500/20 dark:bg-[#15103a]">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">
                    Skip Unchanged Slides
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-indigo-200/75">
                    Avoid duplicate questions on static pages
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoDetectChangesOnly}
                  onChange={(e) =>
                    void onUpdateSettings({ autoDetectChangesOnly: e.target.checked })
                  }
                  className="h-4 w-4 accent-purple-500"
                />
              </label>
            </div>

            {/* Floating Orb Size & Glow */}
            <div className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-purple-500/20 dark:bg-[#0d0a26]">
              <div>
                <p className="mb-1.5 font-bold text-slate-900 dark:text-white">Floating Orb Size</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => void onUpdateSettings({ orbSize: sz })}
                      className={`rounded-xl py-2 text-xs font-bold capitalize transition-all ${
                        settings.orbSize === sz
                          ? 'btn-selected-red-glow'
                          : 'border border-slate-200 bg-white text-slate-600 dark:border-purple-500/25 dark:bg-[#15103a] dark:text-indigo-200'
                      }`}
                    >
                      {sz === 'sm' ? 'Small' : sz === 'md' ? 'Medium' : 'Large'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-white/80 p-2.5 dark:border-purple-500/20 dark:bg-[#15103a]">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">
                    Rotating Neon Ring Glow
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">
                    Fade after {settings.orbIdleTimeoutSec}s idle
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.orbGlowEnabled}
                  onChange={(e) => void onUpdateSettings({ orbGlowEnabled: e.target.checked })}
                  className="h-4 w-4 accent-purple-500"
                />
              </label>
            </div>
          </div>
        </section>

        {/* 6. APP UPDATES & COMPLETE FEATURE GUIDE (2 cards side-by-side) */}
        <section className="glass-card flex flex-col justify-between rounded-3xl border border-purple-500/20 p-5 lg:col-span-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">
              <Download className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                App Version &amp; Auto-Updates
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-indigo-200/80">
                Installed version:{' '}
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  v{appVersionName}
                </span>{' '}
                · Checks for new releases automatically.
              </p>
              {updateStatusMessage && (
                <p className="mt-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                  {updateStatusMessage}
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3.5 dark:border-purple-500/20">
            <span className="text-[11px] text-slate-500 dark:text-indigo-200/70">
              One-tap APK &amp; web bundle update check
            </span>
            <button
              type="button"
              disabled={checkingForUpdate}
              onClick={() => void onCheckForUpdates()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-cyan-500 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${checkingForUpdate ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{checkingForUpdate ? 'Checking...' : 'Check for Updates'}</span>
            </button>
          </div>
        </section>

        <section className="lg:col-span-6">
          <button
            type="button"
            onClick={() => setShowLearnModal(true)}
            className="glass-card group flex h-full w-full items-center justify-between gap-4 rounded-3xl border border-purple-500/35 bg-gradient-to-r from-purple-600/15 via-indigo-600/10 to-cyan-500/15 p-5 text-left transition-all hover:border-cyan-400/60 hover:shadow-[0_12px_32px_-12px_rgba(34,211,238,0.45)]"
          >
            <div className="flex items-center gap-3.5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_22px_rgba(168,85,247,0.5)]">
                <BookOpen className="h-6 w-6" aria-hidden="true" />
              </span>
              <div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-purple-600 dark:text-cyan-300">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Complete Feature Guide</span>
                </span>
                <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  Learn about StudyQuiz AI
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-indigo-200/75">
                  Walkthrough of Device Assistant Popup, AI Chat, Subjects, Camera Scan &amp; CBT Tests.
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-5 w-5 shrink-0 text-purple-500 transition-transform group-hover:translate-x-1 dark:text-cyan-300"
              aria-hidden="true"
            />
          </button>
        </section>
      </div>

      <UpdateHistoryFooterButton
        currentApkVersion={appVersionName}
        currentOtaVersion={activeOtaVer}
        onManualCheckUpdates={handleRecheckAll}
      />

      <LearnAboutModal open={showLearnModal} onClose={() => setShowLearnModal(false)} />
    </div>
  );
}
