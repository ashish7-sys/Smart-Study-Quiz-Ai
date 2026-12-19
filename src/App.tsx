import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { generateInstantChatTitle } from './utils/chatHelpers';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { AlertCircle, Bell, BookOpen, Check, Cloud, Loader2, Menu, RefreshCw, X } from 'lucide-react';
import type {
  AiChatMessage,
  AiChatSession,
  AppSettings,
  ChapterAiContext,
  ExtractionQueueItem,
  FriendChallenge,
  NotificationItem,
  QuizAttemptSummary,
  QuizFile,
  ReviewRating,
  SourceType,
  StudyProfileStats,
  WorkspaceTab,
} from './types';
import { api, getActiveApiBaseUrl } from './services/api';
import { exportFileCrossPlatform } from './services/nativeFileExporter';
import {
  localOfflineStore,
  normalizeQuizFile,
  normalizeQuizQuestion,
  resetGuestSessionStorage,
  setActiveStorageUser,
  syncServerSnapshotToLocal,
} from './services/localOfflineStore';
import {
  isNativeAndroidOverlayAvailable,
  nativeFloatingOverlay,
  type NativeCapturedFrame,
} from './services/nativeFloatingOverlay';
import {
  isFirstLaunchPermissionsDoneLocally,
  isNativeHinataAssistantAvailable,
  nativeHinataAssistant,
} from './services/nativeHinataAssistant';
import {
  auth,
  clearCachedAuthSession,
  completeGoogleAuthCallbackUrl,
  isMobileGoogleAuthInProgress,
  isNativeCapacitorApp,
  loadCachedAuthSession,
  reloadCurrentUser,
  resendVerificationEmail,
  saveCachedAuthSession,
  signOutFirebase,
  verifyFirebaseUserInBackground,
  type CachedAuthSession,
} from './firebase';
import {
  computeQuizFingerprintId,
  deleteMyQuizFromCloud,
  ensureCloudUserProfile,
  MAX_SESSION_QUIZ_QUESTIONS,
  MIN_SHARED_QUIZ_QUESTIONS,
  publishSharedQuizOnceToCloud,
  subscribeCloudMyQuizzes,
  subscribeCloudSharedQuizzes,
  syncMyQuizToCloud,
  unpublishSharedQuizFromCloud,
} from './services/firestoreSync';
import { isFirestoreQuotaPaused } from './utils/firestoreQuotaGuard';
import { shouldBypassAuthForEmbeddedSmartboard } from './utils/smartboardEmbedGuard';
import { isDeviceAssistantPopup } from './utils/assistantMode';
import { computeSpacedRepetition, evaluateCbtQuiz } from './utils/quizLogic';
import {
  captureFrameFromVideoElement,
  computeFrameChangeScore,
  type CapturedImagePayload,
} from './utils/mediaCapture';
import { Sidebar } from './components/Sidebar';
import { HomeDashboard } from './components/HomeDashboard';
import { BottomNav } from './components/BottomNav';
import {
  FloatingQuestionFinder,
  FloatingScanStatusBar,
} from './components/FloatingQuestionFinder';
import { MyQuizzesView } from './components/MyQuizzesView';
import {
  getTrackedBackgroundJobs,
  loadChatSessions,
  markBackgroundJobApplied,
  onBackgroundJobCompleted,
  saveCachedFullExplain,
  saveCachedTutorReply,
  saveChatSessions,
  saveLastVideoStudyResult,
  savePersistedChatMessages,
  setBackgroundJobUserScope,
  syncBackgroundJobsNow,
  type TrackedBackgroundJob,
} from './services/backgroundJobs';
import { FirstRunNameModal } from './components/FirstRunNameModal';
import { StudyQuizLogoMark } from './components/MascotAndIcons';
import { AuthWelcomeScreen } from './components/AuthWelcomeScreen';
import { StudyQuizLoadingScreen } from './components/StudyQuizLoadingScreen';
import {
  QuantumTransitionOverlay,
  type QuantumThemeKey,
} from './components/QuantumTransitionOverlay';
import ProfileAvatar from './components/ProfileAvatar';
import { attachCurriculumScopeToQuiz } from './utils/quizCurriculumMatcher';
import { extractChallengeCodeFromUrl, type ChallengeReleaseInfo } from './types/challenge';
import { ChallengeEntryGate } from './components/ChallengeEntryGate';
import { BrowserDownloadAppModal } from './components/BrowserDownloadAppModal';
import { NeonWaveTouchOverlay } from './components/NeonWaveTouchOverlay';
import {
  loadNeonWaveSettings,
  saveNeonWaveSettings,
  type NeonWaveSettings,
} from './utils/neonWaveSettings';

const QUANTUM_DURATION_MS = 2000;
const QUANTUM_TAB_THEMES: Partial<Record<WorkspaceTab, QuantumThemeKey>> = {
  // Group 1 (First 1/3): Quantum Cyan (#22d3ee + #818cf8)
  capture: 'cyan',
  video: 'cyan',
  chat: 'cyan',
  subjects: 'cyan',
  home: 'cyan',
  // Group 2 (Second 1/3): Solar Gold (#fbbf24 + #fb7185)
  analytics: 'gold',
  weak: 'gold',
  settings: 'gold',
  quizzes: 'gold',
  // Group 3 (Final 1/3): Plasma Magenta (#e879f9 + #38bdf8)
  quiz: 'magenta',
  flashcards: 'magenta',
};

import {
  awaitWithTimeout,
  createPreloadableLazy,
  createTabPreloader,
} from './utils/tabPreloader';

// Code-split heavy secondary views & modals to reduce initial WebView cold-boot JS parse time (AUD-017)
const loadStudyCaptureWorkspace = () =>
  import('./components/StudyCaptureWorkspace').then((m) => ({ default: m.StudyCaptureWorkspace }));
const loadVideoLinkStudyView = () =>
  import('./components/VideoLinkStudyView').then((m) => ({ default: m.VideoLinkStudyView }));
const loadQuizRunner = () =>
  import('./components/QuizRunner').then((m) => ({ default: m.QuizRunner }));
const loadFlashcardsView = () =>
  import('./components/FlashcardsView').then((m) => ({ default: m.FlashcardsView }));
const loadWeakBankView = () =>
  import('./components/WeakBankView').then((m) => ({ default: m.WeakBankView }));
const loadAnalyticsDashboard = () =>
  import('./components/AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard }));
const loadSettingsView = () =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }));
const loadAiStudyChatView = () =>
  import('./components/AiStudyChatView').then((m) => ({ default: m.AiStudyChatView }));
const loadSubjectsWorkspace = () =>
  import('./components/SubjectsWorkspace').then((m) => ({ default: m.SubjectsWorkspace }));

const lazyStudyCaptureWorkspace = createPreloadableLazy(loadStudyCaptureWorkspace);
const StudyCaptureWorkspace = lazyStudyCaptureWorkspace.Component;

const lazyVideoLinkStudyView = createPreloadableLazy(loadVideoLinkStudyView);
const VideoLinkStudyView = lazyVideoLinkStudyView.Component;

const lazyQuizRunner = createPreloadableLazy(loadQuizRunner);
const QuizRunner = lazyQuizRunner.Component;

const lazyFlashcardsView = createPreloadableLazy(loadFlashcardsView);
const FlashcardsView = lazyFlashcardsView.Component;

const lazyWeakBankView = createPreloadableLazy(loadWeakBankView);
const WeakBankView = lazyWeakBankView.Component;

const lazyAnalyticsDashboard = createPreloadableLazy(loadAnalyticsDashboard);
const AnalyticsDashboard = lazyAnalyticsDashboard.Component;

const lazySettingsView = createPreloadableLazy(loadSettingsView);
const SettingsView = lazySettingsView.Component;

const lazyAiStudyChatView = createPreloadableLazy(loadAiStudyChatView);
const AiStudyChatView = lazyAiStudyChatView.Component;

const lazySubjectsWorkspace = createPreloadableLazy(loadSubjectsWorkspace);
const SubjectsWorkspace = lazySubjectsWorkspace.Component;

const { preloadTab } = createTabPreloader({
  capture: lazyStudyCaptureWorkspace.load,
  video: lazyVideoLinkStudyView.load,
  quiz: lazyQuizRunner.load,
  flashcards: lazyFlashcardsView.load,
  weak: lazyWeakBankView.load,
  analytics: lazyAnalyticsDashboard.load,
  settings: lazySettingsView.load,
  chat: lazyAiStudyChatView.load,
  subjects: lazySubjectsWorkspace.load,
});

const EmbeddedSmartboardOverlayHost = lazy(() =>
  import('./components/EmbeddedSmartboardOverlayHost')
);
const AdminVaultModal = lazy(() =>
  import('./components/AdminVaultModal').then((m) => ({ default: m.AdminVaultModal }))
);
const QuizPerformanceModal = lazy(() =>
  import('./components/QuizPerformanceModal').then((m) => ({ default: m.QuizPerformanceModal }))
);
const AppUpdateModal = lazy(() =>
  import('./components/AppUpdateModal').then((m) => ({ default: m.AppUpdateModal }))
);
const MobileGoogleAuthBridge = lazy(() =>
  import('./components/MobileGoogleAuthBridge').then((m) => ({ default: m.MobileGoogleAuthBridge }))
);
const HinataLiveAssistant = lazy(() =>
  import('./components/HinataLiveAssistant').then((m) => ({ default: m.HinataLiveAssistant }))
);
const FirstLaunchPermissionsModal = lazy(() =>
  import('./components/FirstLaunchPermissionsModal').then((m) => ({
    default: m.FirstLaunchPermissionsModal,
  }))
);
const ApiKeySetupGateModal = lazy(() =>
  import('./components/ApiKeySetupGateModal').then((m) => ({
    default: m.ApiKeySetupGateModal,
  }))
);
import {
  hydratePersonalGeminiKeyFromDevice,
  isByokSkippedThisSession,
} from './utils/userApiKeyStore';
import { APP_VERSION_NAME } from './config/appVersion';
import {
  checkForAppUpdate,
  getInstalledAppVersion,
  type AppUpdateReleaseInfo,
} from './services/appUpdater';
import {
  checkAndApplyOtaWebUpdate,
  getActiveLocalWebBundleVersion,
  reloadAppliedOtaBundleNow,
  scheduleStartupOtaWebUpdate,
} from './services/otaWebUpdater';
import {
  getUpdateHistory,
  recordAppUpdate,
} from './utils/updateHistoryStore';

const PROFILE_ONBOARDED_PREFIX = 'studyquiz_profile_onboarded_';
const TOOLTIP_DISMISSED_KEY = 'studyquiz_finder_tooltip_dismissed';
const FINDER_PERMISSION_GRANTED_KEY = 'studyquiz_finder_permission_granted';
const NOTIFICATIONS_STORAGE_KEY = 'sq_real_notifications_v1';
const DAILY_REVISION_NOTIF_KEY = 'sq_daily_revision_notif_date';
const LAST_UPDATE_NOTIF_VER_KEY = 'sq_last_update_notif_ver';

type PushNotificationOptions = {
  quizId?: string;
  actionTab?: WorkspaceTab;
  isUpdateAlert?: boolean;
  category?: NotificationItem['category'];
  sendSystemAlert?: boolean;
  dedupKey?: string;
};

function loadSavedNotifications(uid: string | null): NotificationItem[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${NOTIFICATIONS_STORAGE_KEY}_${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is NotificationItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          item.id !== 'notif-welcome' &&
          typeof item.title === 'string' &&
          typeof item.message === 'string' &&
          typeof item.timestamp === 'string'
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

function formatRelativeNotifTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  aiModel: 'gemini-3.5-flash-lite',
  questionsPerCapture: 4,
  captureIntervalSec: 5,
  cameraAutoScanIntervalSec: 8,
  autoDetectChangesOnly: true,
  orbIdleTimeoutSec: 5,
  orbIdleOpacity: 0.1,
  orbSize: 'md',
  orbGlowEnabled: true,
  notificationsEnabled: true,
  autoShareQuizzes: true,
};

function StudyQuizMainApp() {
  // 1. Synchronous Optimistic Local Session Check (0ms instant Home routing for returning users)
  const initialBootstrap = useMemo(() => {
    const saved = loadCachedAuthSession();
    if (!saved?.uid) {
      return {
        session: null as CachedAuthSession | null,
        quizzes: [] as QuizFile[],
        stats: null as StudyProfileStats | null,
        settings: DEFAULT_SETTINGS,
        activeQuizId: null as string | null,
        notifications: [] as NotificationItem[],
      };
    }
    setActiveStorageUser(saved.uid);
    const localData = localOfflineStore.listQuizzes();
    const firstOwn =
      localData.quizzes.find((q) => !q.isCommunity) ?? localData.quizzes[0] ?? null;
    return {
      session: saved,
      quizzes: localData.quizzes,
      stats: localData.stats,
      settings: localData.settings,
      activeQuizId: firstOwn?.id ?? null,
      notifications: loadSavedNotifications(saved.uid),
    };
  }, []);

  const [quizzes, setQuizzes] = useState<QuizFile[]>(() => initialBootstrap.quizzes);
  const quizzesRef = useRef<QuizFile[]>(initialBootstrap.quizzes);
  quizzesRef.current = quizzes;
  const [stats, setStats] = useState<StudyProfileStats | null>(() => initialBootstrap.stats);
  const [settings, setSettings] = useState<AppSettings>(() => initialBootstrap.settings);
  const [neonWaveSettings, setNeonWaveSettings] = useState<NeonWaveSettings>(() =>
    loadNeonWaveSettings()
  );
  const updateNeonWaveSettings = useCallback((patch: Partial<NeonWaveSettings>) => {
    setNeonWaveSettings((prev) => {
      const next = { ...prev, ...patch };
      saveNeonWaveSettings(next);
      return next;
    });
  }, []);
  const [loading, setLoading] = useState(() => !initialBootstrap.session);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Firebase Auth, Optimistic Cached Session & Real-Time Firestore Cloud Sync state
  const [cachedSession, setCachedSession] = useState<CachedAuthSession | null>(
    () => initialBootstrap.session
  );
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const explicitSignOutRef = useRef(false);
  const lastLoadedWorkspaceUidRef = useRef<string | null | undefined>(
    initialBootstrap.session ? initialBootstrap.session.uid : undefined
  );
  // Single-mount Studio Intro v2 lifecycle (4.40s animation + 350ms fade-out managed inside StudyQuizLoadingScreen)
  const [bootSplashGone, setBootSplashGone] = useState(false);
  const handleBootSplashFinish = useCallback(() => {
    setBootSplashGone(true);
  }, []);

  // Absolute outer failsafe: guarantees splash screen can NEVER block the app past 6s
  useEffect(() => {
    if (bootSplashGone) return;
    const hardStop = window.setTimeout(() => {
      setBootSplashGone(true);
    }, 6000);
    return () => window.clearTimeout(hardStop);
  }, [bootSplashGone]);

  // Session-only skip flag (intentionally NOT persisted to localStorage so login appears again next open)
  const [skippedAuthThisSession, setSkippedAuthThisSession] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudMyQuizzes, setCloudMyQuizzes] = useState<QuizFile[]>([]);
  const [cloudSharedQuizzes, setCloudSharedQuizzes] = useState<QuizFile[]>([]);
  const [serverSharedQuizzes, setServerSharedQuizzes] = useState<QuizFile[]>([]);
  const cloudMigratedUidRef = useRef<string | null>(null);
  const publishedSharedSignatureRef = useRef<Set<string>>(new Set());

  const effectiveUid = firebaseUser?.uid ?? cachedSession?.uid ?? null;
  const effectiveCloudUser = useMemo<FirebaseUser | null>(() => {
    if (firebaseUser) return firebaseUser;
    if (!cachedSession) return null;
    return {
      uid: cachedSession.uid,
      email: cachedSession.email,
      displayName: cachedSession.displayName,
      photoURL: cachedSession.photoURL,
      emailVerified: cachedSession.emailVerified,
    } as FirebaseUser;
  }, [firebaseUser, cachedSession]);
  const isCloudAuthenticated = Boolean(firebaseUser && firebaseUser.emailVerified);

  const [activeQuizId, setActiveQuizId] = useState<string | null>(
    () => initialBootstrap.activeQuizId
  );
  // Past Performance Modal target quiz ID (opened by clicking an attempted quiz's green tick mark)
  const [performanceQuizId, setPerformanceQuizId] = useState<string | null>(null);
  // Transient Weak Bank practice CBT session or Friend Challenge quiz (never duplicates into My Quizzes)
  const [ephemeralWeakQuiz, setEphemeralWeakQuiz] = useState<QuizFile | null>(null);
  // Active Friend Challenge session (from ?challenge=CODE link or Join Challenge UI)
  const [activeChallenge, setActiveChallenge] = useState<FriendChallenge | null>(null);
  // Launch onto the futuristic mobile-first Home Page
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [activeChapterContext, setActiveChapterContext] = useState<ChapterAiContext | null>(null);

  // Quantum Prism Teleport controller for existing in-app screen transitions (never touches app launch splash)
  const [quantumActive, setQuantumActive] = useState(false);
  const [quantumTheme, setQuantumTheme] = useState<QuantumThemeKey>('cyan');
  const [quantumPhase, setQuantumPhase] = useState<'idle' | 'implode' | 'materialize'>('idle');
  const [quantumRunId, setQuantumRunId] = useState(0);
  const quantumSwapTimerRef = useRef<number | null>(null);
  const quantumEndTimerRef = useRef<number | null>(null);
  const quantumSeqRef = useRef(0);
  const bootSplashGoneRef = useRef(bootSplashGone);
  bootSplashGoneRef.current = bootSplashGone;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    return () => {
      quantumSeqRef.current += 1;
      if (quantumSwapTimerRef.current !== null) window.clearTimeout(quantumSwapTimerRef.current);
      if (quantumEndTimerRef.current !== null) window.clearTimeout(quantumEndTimerRef.current);
    };
  }, []);

  // Gently warm primary secondary sections after startup splash finishes so transitions open immediately
  useEffect(() => {
    if (!bootSplashGone) return;
    let cancelled = false;
    const warmTabs: WorkspaceTab[] = ['chat', 'capture', 'settings', 'subjects', 'weak', 'flashcards', 'quiz', 'analytics', 'video'];
    const timers: number[] = [];
    warmTabs.forEach((tab, idx) => {
      const tid = window.setTimeout(() => {
        if (!cancelled) void preloadTab(tab);
      }, 900 + idx * 350);
      timers.push(tid);
    });
    return () => {
      cancelled = true;
      timers.forEach((tid) => window.clearTimeout(tid));
    };
  }, [bootSplashGone]);

  // Silent non-blocking backend warmup + 8-min keepalive ping on app mount so backend stays warm without cold-start lag
  useEffect(() => {
    const apiBase = getActiveApiBaseUrl();
    const healthUrl = apiBase ? `${apiBase.replace(/\/+$/, '')}/api/health` : '/api/health';
    fetch(healthUrl, { method: 'GET', cache: 'no-store' }).catch(() => {});
    const keepaliveId = window.setInterval(() => {
      fetch(healthUrl, { method: 'GET', cache: 'no-store' }).catch(() => {});
    }, 8 * 60 * 1000);
    return () => window.clearInterval(keepaliveId);
  }, []);

  const triggerQuantumTransition = useCallback(
    (targetTab: WorkspaceTab, theme: QuantumThemeKey, onSwap: () => void) => {
      const seq = ++quantumSeqRef.current;
      if (quantumSwapTimerRef.current !== null) {
        window.clearTimeout(quantumSwapTimerRef.current);
        quantumSwapTimerRef.current = null;
      }
      if (quantumEndTimerRef.current !== null) {
        window.clearTimeout(quantumEndTimerRef.current);
        quantumEndTimerRef.current = null;
      }

      // Start loading the target view chunk immediately during implode (zero blank Suspense after animation)
      const chunkReady = preloadTab(targetTab);

      if (!bootSplashGoneRef.current) {
        onSwap();
        return;
      }

      setQuantumTheme(theme);
      setQuantumPhase('implode');
      setQuantumActive(true);
      setQuantumRunId((id) => id + 1);

      const swapDelay = Math.round(QUANTUM_DURATION_MS * 0.46);
      const minSwapWait = new Promise<void>((resolve) => {
        quantumSwapTimerRef.current = window.setTimeout(() => {
          quantumSwapTimerRef.current = null;
          resolve();
        }, swapDelay);
      });

      void Promise.all([minSwapWait, awaitWithTimeout(chunkReady, 3500)]).then(() => {
        if (quantumSeqRef.current !== seq) return;
        onSwap();
        setQuantumPhase('materialize');

        const materializeDuration = Math.round(QUANTUM_DURATION_MS * 0.54) + 60;
        quantumEndTimerRef.current = window.setTimeout(() => {
          if (quantumSeqRef.current !== seq) return;
          quantumEndTimerRef.current = null;
          setQuantumPhase('idle');
          setQuantumActive(false);
        }, materializeDuration);
      });
    },
    []
  );

  const switchTab = useCallback(
    (targetTab: WorkspaceTab, beforeSwap?: () => void) => {
      void preloadTab(targetTab);
      const theme = QUANTUM_TAB_THEMES[targetTab];
      if (!theme || targetTab === activeTabRef.current) {
        beforeSwap?.();
        setActiveTab(targetTab);
        return;
      }
      triggerQuantumTransition(targetTab, theme, () => {
        beforeSwap?.();
        setActiveTab(targetTab);
      });
    },
    [triggerQuantumTransition]
  );

  // Browser Challenge Entry Gate, Deep-Link Loading/Error & Post-Quiz Download Popup state
  const [pendingBrowserChallenge, setPendingBrowserChallenge] = useState<FriendChallenge | null>(
    null
  );
  const [browserChallengePlayerName, setBrowserChallengePlayerName] = useState<string | null>(null);
  const [autoStartChallengeQuiz, setAutoStartChallengeQuiz] = useState<boolean>(false);
  const [loadingChallengeCode, setLoadingChallengeCode] = useState<string | null>(null);
  const [challengeLoadError, setChallengeLoadError] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const [latestReleaseInfo, setLatestReleaseInfo] = useState<ChallengeReleaseInfo | null>(null);
  const [showBrowserDownloadPopup, setShowBrowserDownloadPopup] = useState<boolean>(false);
  const [lastChallengeScorePercent, setLastChallengeScorePercent] = useState<number | undefined>(
    undefined
  );
  const [initialChallengeBootPending, setInitialChallengeBootPending] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(extractChallengeCodeFromUrl(window.location.href)) : false
  );

  const clearChallengeUrlFromAddressBar = useCallback(() => {
    setInitialChallengeBootPending(false);
    if (typeof window === 'undefined') return;
    try {
      const pathIsChallenge = /^\/challenge\/[^/]+/i.test(window.location.pathname);
      const params = new URLSearchParams(window.location.search);
      const hadChallengeParam = params.has('challenge') || params.has('sqc');
      if (pathIsChallenge) {
        window.history.replaceState({}, '', '/');
      } else if (hadChallengeParam) {
        params.delete('challenge');
        params.delete('sqc');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // Ignore history errors in restricted frames
    }
  }, []);

  const loadChallengeByCode = useCallback(async (rawUrlOrCode: string) => {
    const extractedCode = extractChallengeCodeFromUrl(rawUrlOrCode);
    if (!extractedCode) return;

    setLoadingChallengeCode(extractedCode);
    setChallengeLoadError(null);
    setSkippedAuthThisSession(true);

    if (!Capacitor.isNativePlatform()) {
      void checkForAppUpdate()
        .then((res) => {
          if (res.latest) {
            setLatestReleaseInfo({
              versionName: res.latest.versionName,
              apkUrl: res.latest.apkUrl,
              releasePageUrl: res.latest.releasePageUrl,
              releaseNotes: res.latest.releaseNotes,
            });
          }
        })
        .catch(() => {});
    }

    try {
      const challenge = await api.getFriendChallenge(rawUrlOrCode, { bypassCache: true });
      setLoadingChallengeCode(null);
      setInitialChallengeBootPending(false);
      setChallengeLoadError(null);

      if (Capacitor.isNativePlatform()) {
        setPendingBrowserChallenge(null);
        setShowBrowserDownloadPopup(false);
        setBrowserChallengePlayerName(null);
        setActiveChallenge(challenge);
        setEphemeralWeakQuiz(challenge.quiz);
        setAutoStartChallengeQuiz(true);
        setActiveTab('quiz');
      } else {
        setShowBrowserDownloadPopup(false);
        setPendingBrowserChallenge(challenge);
      }
    } catch (err) {
      setLoadingChallengeCode(null);
      setInitialChallengeBootPending(false);
      setChallengeLoadError({
        code: extractedCode,
        message:
          err instanceof Error
            ? err.message
            : 'Unable to load this challenge right now. Please try again.',
      });
    }
  }, []);

  // Auto-open shared Friend Challenge links (/challenge/:code, ?challenge=:code, studyquiz://challenge/:code)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const initialCode = extractChallengeCodeFromUrl(window.location.href);
      if (initialCode) {
        void loadChallengeByCode(window.location.href);
      }
    }

    if (!Capacitor.isNativePlatform()) return;

    let listenerHandle: { remove: () => Promise<void> } | null = null;

    void CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (launch?.url && extractChallengeCodeFromUrl(launch.url)) {
          void loadChallengeByCode(launch.url);
        }
      })
      .catch(() => {});

    void CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      if (url && extractChallengeCodeFromUrl(url)) {
        void loadChallengeByCode(url);
      }
    })
      .then((handle) => {
        listenerHandle = handle;
      })
      .catch(() => {});

    return () => {
      if (listenerHandle) {
        void listenerHandle.remove();
      }
    };
  }, [loadChallengeByCode]);

  // Capture focus mode passed from Home Quick Actions (Camera / Photos / Screen)
  const [captureInitialFocus, setCaptureInitialFocus] = useState<'screen' | 'camera' | 'photos' | null>(
    null
  );

  // One-time onboarding name modal
  const [showNameModal, setShowNameModal] = useState(false);

  // Real Notifications popover (persisted strictly per signed-in user UID; ephemeral in Guest mode)
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    () => initialBootstrap.notifications
  );
  const notificationsEnabledRef = useRef<boolean>(settings.notificationsEnabled);
  notificationsEnabledRef.current = settings.notificationsEnabled;
  const seenCommunityQuizIdsRef = useRef<Set<string>>(new Set());
  const communityNotifReadyRef = useRef<boolean>(false);

  useEffect(() => {
    if (!effectiveUid) return;
    try {
      window.localStorage.setItem(
        `${NOTIFICATIONS_STORAGE_KEY}_${effectiveUid}`,
        JSON.stringify(notifications.slice(0, 30))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [effectiveUid, notifications]);

  // Admin vault modal (token kept strictly in React memory)
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  // Background extraction queue
  const [queue, setQueue] = useState<ExtractionQueueItem[]>([]);

  // Gemini-style AI Study Chat state + multi-session Old Chats History (persisted per user!)
  // Always open a fresh New Chat when the app starts/reopens while keeping all previous chats in the History drawer!
  const [chatSessions, setChatSessions] = useState<AiChatSession[]>(() =>
    loadChatSessions(initialBootstrap.session?.uid || 'guest')
  );
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>([]);

  // Sync persisted chat history & background job scope whenever active user scope changes
  useEffect(() => {
    const scope = effectiveUid || 'guest';
    setBackgroundJobUserScope(effectiveUid);
    const loadedSessions = loadChatSessions(scope);
    setChatSessions(loadedSessions);
    setActiveChatSessionId(null);
    setChatMessages([]);
    void syncBackgroundJobsNow();
  }, [effectiveUid]);

  // Keep active chat session synchronized into Old Chats History whenever messages change
  useEffect(() => {
    const scope = effectiveUid || 'guest';
    if (chatMessages.length === 0) return;
    savePersistedChatMessages(scope, chatMessages);

    const nowIso = new Date().toISOString();
    const targetId =
      activeChatSessionId ||
      `chat-sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    if (!activeChatSessionId) {
      setActiveChatSessionId(targetId);
    }

    setChatSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === targetId);
      const existingSession = idx >= 0 ? prev[idx] : undefined;
      // Pick the latest AI-decided topic title from assistant turns (never overwrite with raw prompt letters)
      const latestAiTitle = [...chatMessages]
        .reverse()
        .find((m) => m.role === 'assistant' && typeof m.chatTitle === 'string' && m.chatTitle.trim().length > 1)
        ?.chatTitle?.trim();
      const quizSuggestedTitle = [...chatMessages]
        .reverse()
        .find((m) => m.createdQuiz?.title)?.createdQuiz?.title;
      const resolvedAiTitle = latestAiTitle || existingSession?.aiTitle || quizSuggestedTitle;
      const firstUserText = chatMessages.find((m) => m.role === 'user')?.text || '';
      const instantFallbackTitle = firstUserText ? generateInstantChatTitle(firstUserText) : 'New Study Chat';
      const displayTitle =
        resolvedAiTitle ||
        (existingSession?.title && existingSession.title !== 'New Study Chat'
          ? existingSession.title
          : instantFallbackTitle);

      const nextSession: AiChatSession = {
        id: targetId,
        title: displayTitle,
        ...(resolvedAiTitle ? { aiTitle: resolvedAiTitle } : {}),
        messages: chatMessages,
        createdAt: existingSession ? existingSession.createdAt : chatMessages[0]?.timestamp || nowIso,
        updatedAt: chatMessages[chatMessages.length - 1]?.timestamp || nowIso,
      };
      const updated =
        idx >= 0
          ? [nextSession, ...prev.filter((s) => s.id !== targetId)]
          : [nextSession, ...prev];
      const trimmed = updated.slice(0, 40);
      saveChatSessions(scope, trimmed);
      return trimmed;
    });
  }, [effectiveUid, chatMessages, activeChatSessionId]);

  const handleNewChatSession = useCallback(() => {
    setActiveChatSessionId(null);
    setChatMessages([]);
  }, []);

  const handleSelectChatSession = useCallback(
    (sessionId: string) => {
      const target = chatSessions.find((s) => s.id === sessionId);
      if (!target) return;
      setActiveChatSessionId(target.id);
      setChatMessages(target.messages);
    },
    [chatSessions]
  );

  const handleDeleteChatSession = useCallback(
    (sessionId: string) => {
      const scope = effectiveUid || 'guest';
      setChatSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== sessionId);
        saveChatSessions(scope, remaining);
        if (activeChatSessionId === sessionId) {
          if (remaining.length > 0) {
            setActiveChatSessionId(remaining[0].id);
            setChatMessages(remaining[0].messages);
          } else {
            setActiveChatSessionId(null);
            setChatMessages([]);
          }
        }
        return remaining;
      });
    },
    [effectiveUid, activeChatSessionId]
  );

  // Global Background AI Task Reconciler: runs on boot, online reconnect, app resume, and while jobs are active
  useEffect(() => {
    void syncBackgroundJobsNow();

    const handleResumeOrOnline = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncBackgroundJobsNow();
    };

    window.addEventListener('online', handleResumeOrOnline);
    document.addEventListener('visibilitychange', handleResumeOrOnline);

    const pollTimer = window.setInterval(() => {
      const hasRunning = getTrackedBackgroundJobs().some((j) => j.status === 'running');
      if (hasRunning && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        void syncBackgroundJobsNow();
      }
    }, 5000);

    return () => {
      window.removeEventListener('online', handleResumeOrOnline);
      document.removeEventListener('visibilitychange', handleResumeOrOnline);
      window.clearInterval(pollTimer);
    };
  }, []);

  // Floating AI Question Finder & Live Screen Capture State
  const [orbVisible, setOrbVisible] = useState(false);

  // Independent Hinata Live Assistant State (100% separate from Question Finder!)
  const [hinataAssistantOpen, setHinataAssistantOpen] = useState(false);
  const [hinataAssistantMinimized, setHinataAssistantMinimized] = useState(false);
  const [firstLaunchPermsOpen, setFirstLaunchPermsOpen] = useState(false);
  const [showApiKeyGate, setShowApiKeyGate] = useState(false);
  const [hinataPendingScreenImage, setHinataPendingScreenImage] = useState<{
    imageBase64: string;
    mimeType: 'image/jpeg' | 'image/png';
    autoOpenCropper?: boolean;
  } | null>(null);
  const [pendingAiChatHandoff, setPendingAiChatHandoff] = useState<{
    id: string;
    prompt: string;
    images: CapturedImagePayload[];
    openWhiteboard?: boolean;
  } | null>(null);

  // Sync backend URL on Android APK mount
  useEffect(() => {
    if (!isNativeHinataAssistantAvailable()) return;
    const baseUrl = getActiveApiBaseUrl();
    if (baseUrl) {
      void nativeHinataAssistant.setApiBaseUrl(baseUrl);
    }
  }, []);

  // Trigger one-time First-Launch Permissions setup IMMEDIATELY after the intro splash finishes
  // (before Login / AuthWelcomeScreen and before Student Details modal so onboarding never crashes)
  useEffect(() => {
    if (!bootSplashGone) return;
    if (!isNativeHinataAssistantAvailable()) return;
    if (isFirstLaunchPermissionsDoneLocally()) return;
    let cancelled = false;

    void (async () => {
      const st = await nativeHinataAssistant.getStatus();
      if (cancelled) return;
      if (st.permissionsSetupDone) {
        await nativeHinataAssistant.markPermissionsSetupDone();
        return;
      }
      const everythingAlreadyGranted = Boolean(
        st.hasCameraPermission &&
          st.hasMicrophonePermission &&
          st.hasNotificationPermission &&
          st.hasOverlayPermission &&
          st.isDefaultAssistant
      );
      if (everythingAlreadyGranted) {
        await nativeHinataAssistant.markPermissionsSetupDone();
      } else {
        setFirstLaunchPermsOpen(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bootSplashGone]);

  const openAiChatWithHandoffRef = useRef<
    (
      prompt: string,
      images: Array<{ data: string; mimeType?: 'image/jpeg' | 'image/png' | 'image/webp' }>,
      openWhiteboard?: boolean
    ) => void
  >(() => {});

  const handleOpenAiChatWithHandoff = useCallback(
    (
      prompt: string,
      images: Array<{ data: string; mimeType?: 'image/jpeg' | 'image/png' | 'image/webp' }>,
      openWhiteboard = false
    ) => {
      const cleanPrompt = (prompt || '').trim();
      const mappedImages: CapturedImagePayload[] = (images || [])
        .filter((img) => img && typeof img.data === 'string' && img.data.trim().length > 10)
        .slice(0, 10)
        .map((img, idx) => {
          const cleanBase64 = img.data.trim().replace(/^data:[^;]+;base64,/, '');
          const mimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
            img.mimeType === 'image/png' || img.mimeType === 'image/webp'
              ? img.mimeType
              : 'image/jpeg';
          return {
            mimeType,
            data: cleanBase64,
            label: `Assistant Selection #${idx + 1}`,
            previewUrl: `data:${mimeType};base64,${cleanBase64}`,
          };
        });

      setHinataAssistantOpen(false);
      setHinataAssistantMinimized(false);
      setActiveChapterContext(null);
      setActiveChatSessionId(null);
      setChatMessages([]);
      setPendingAiChatHandoff({
        id: `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        prompt: cleanPrompt,
        images: mappedImages,
        openWhiteboard: Boolean(openWhiteboard),
      });
      switchTab('chat');
    },
    [switchTab]
  );
  openAiChatWithHandoffRef.current = handleOpenAiChatWithHandoff;

  useEffect(() => {
    if (!isNativeHinataAssistantAvailable()) return;
    let active = true;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const checkPendingAssist = async () => {
      // 1. Check "ASK IN APP" AI Chat handoff FIRST so MainActivity jumps directly into AI Chat!
      const chatHandoff = await nativeHinataAssistant.consumePendingAiChatHandoff();
      if (!active) return;
      if (chatHandoff.hasHandoff) {
        openAiChatWithHandoffRef.current(
          chatHandoff.prompt,
          chatHandoff.images,
          Boolean(chatHandoff.openWhiteboard)
        );
        return;
      }

      // 2. Otherwise check standard assist screenshot launch
      const pending = await nativeHinataAssistant.consumePendingAssistLaunch();
      if (!active || !pending.launchedFromAssist) return;
      setHinataAssistantMinimized(false);
      setHinataAssistantOpen(true);
      if (pending.hasScreenshot && pending.imageBase64) {
        setHinataPendingScreenImage({
          imageBase64: pending.imageBase64,
          mimeType: pending.mimeType || 'image/jpeg',
          autoOpenCropper: true,
        });
      }
    };

    void checkPendingAssist();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkPendingAssist();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    void (async () => {
      const h0 = await nativeHinataAssistant.onOpenAiChat((ev) => {
        if (!active) return;
        openAiChatWithHandoffRef.current(
          ev?.prompt || '',
          Array.isArray(ev?.images) ? ev.images : [],
          Boolean(ev?.openWhiteboard)
        );
      });
      if (h0) handles.push(h0);

      const h1 = await nativeHinataAssistant.onOpenSheet(() => {
        if (!active) return;
        setHinataAssistantMinimized(false);
        setHinataAssistantOpen(true);
      });
      if (h1) handles.push(h1);

      const h2 = await nativeHinataAssistant.onScreenSelected((ev) => {
        if (!active || !ev?.imageBase64) return;
        setHinataAssistantMinimized(false);
        setHinataAssistantOpen(true);
        setHinataPendingScreenImage({
          imageBase64: ev.imageBase64,
          mimeType: ev.mimeType || 'image/jpeg',
          autoOpenCropper: ev.source === 'assist_screenshot',
        });
      });
      if (h2) handles.push(h2);

      const h3 = await nativeHinataAssistant.onStickerClosed(() => {
        if (!active) return;
        setHinataAssistantMinimized(false);
        setHinataAssistantOpen(false);
      });
      if (h3) handles.push(h3);
    })();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      handles.forEach((h) => void h.remove());
    };
  }, []);
  const [finderPermissionOpen, setFinderPermissionOpen] = useState(false);
  const [showFinderTooltip, setShowFinderTooltip] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(TOOLTIP_DISMISSED_KEY) !== '1';
  });
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [isScreenScanPaused, setIsScreenScanPaused] = useState(false);
  const [captureTargetQuizId, setCaptureTargetQuizId] = useState<string | null>(null);
  const [lastCapturedPreview, setLastCapturedPreview] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [finderExtractedCount, setFinderExtractedCount] = useState(0);
  const [finderSkippedUnchanged, setFinderSkippedUnchanged] = useState(0);
  const [nativeOverlayGranted, setNativeOverlayGranted] = useState(false);
  const [nativeCapturedSlidesCount, setNativeCapturedSlidesCount] = useState(0);
  const [pendingNativeFrames, setPendingNativeFrames] = useState<NativeCapturedFrame[]>([]);
  const [isRetryingPendingSlides, setIsRetryingPendingSlides] = useState(false);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenTimerRef = useRef<number | null>(null);
  const frameCounterRef = useRef<number>(0);
  const lastScreenFingerprintRef = useRef<number[] | null>(null);
  const lastAutoScreenCaptureAtRef = useRef<number>(0);
  const isScreenScanPausedRef = useRef<boolean>(false);
  const isAutoExtractingRef = useRef<boolean>(false);
  const captureTargetQuizIdRef = useRef<string | null>(null);
  const finderExtractedCountRef = useRef<number>(0);
  const creatingScreenQuizPromiseRef = useRef<Promise<string> | null>(null);
  const nativeFrameQueueRef = useRef<NativeCapturedFrame[]>([]);
  const isDrainingNativeQueueRef = useRef<boolean>(false);
  const processingNativeFrameIdsRef = useRef<Set<string>>(new Set());
  const pendingNativeFramesRef = useRef<NativeCapturedFrame[]>([]);
  const retryAttemptCountRef = useRef<number>(0);
  const retryTimerRef = useRef<number | null>(null);
  // First-time-only 1-minute auto-start safety net for web screen capture (never fires after manual pause)
  const hasEverStartedRecordingRef = useRef<boolean>(false);
  const firstAutoStartTimerRef = useRef<number | null>(null);
  const isDark = settings.theme === 'dark';

  // Real In-App Auto-Updater state (checks GitHub Releases & version.json automatically on app open)
  const [installedVersionName, setInstalledVersionName] = useState<string>(APP_VERSION_NAME);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateReleaseInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [checkingForUpdate, setCheckingForUpdate] = useState(false);
  const [updateStatusMessage, setUpdateStatusMessage] = useState<string | null>(null);
  const [otaReadyVersion, setOtaReadyVersion] = useState<string | null>(null);

  // Silent background OTA Live Web-Bundle check (runs 3s after launch so startup stays instant)
  useEffect(() => {
    return scheduleStartupOtaWebUpdate((newVersion) => {
      setOtaReadyVersion(newVersion);
    }, 3000);
  }, []);

  const pushNotification = useCallback(
    (title: string, message: string, quizIdOrOptions?: string | PushNotificationOptions) => {
      if (!notificationsEnabledRef.current) return;
      const opts: PushNotificationOptions =
        typeof quizIdOrOptions === 'string' ? { quizId: quizIdOrOptions } : quizIdOrOptions ?? {};

      const notifId =
        opts.dedupKey ?? `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      setNotifications((prev) => {
        if (opts.dedupKey && prev.some((n) => n.id === opts.dedupKey)) {
          return prev;
        }
        return [
          {
            id: notifId,
            title,
            message,
            timestamp: new Date().toISOString(),
            read: false,
            quizId: opts.quizId,
            actionTab: opts.actionTab,
            isUpdateAlert: opts.isUpdateAlert,
            category: opts.category,
          },
          ...prev.slice(0, 29),
        ];
      });

      if (opts.sendSystemAlert) {
        if (isNativeAndroidOverlayAvailable()) {
          void nativeFloatingOverlay
            .showLocalNotification({ title, body: message })
            .catch(() => {});
        } else if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(title, { body: message });
          } catch {
            // Ignore browser Notification constructor restrictions
          }
        }
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    let lastSuccessfulCheckAt = 0;
    let inFlight = false;

    void getInstalledAppVersion().then((info) => {
      if (!cancelled) setInstalledVersionName(info.versionName);
    });

    const runSilentUpdateCheck = (forceRetry = false) => {
      if (inFlight) return;
      const now = Date.now();
      if (!forceRetry && lastSuccessfulCheckAt > 0 && now - lastSuccessfulCheckAt < 15 * 60_000) {
        return;
      }
      inFlight = true;
      void checkForAppUpdate()
        .then((res) => {
          if (cancelled) return;
          setInstalledVersionName(res.installed.versionName);
          if (!res.offline) {
            lastSuccessfulCheckAt = Date.now();
          }
          if (res.latest) {
            setLatestReleaseInfo({
              versionName: res.latest.versionName,
              apkUrl: res.latest.apkUrl,
              releasePageUrl: res.latest.releasePageUrl,
              releaseNotes: res.latest.releaseNotes,
            });
          }
          if (res.updateAvailable && res.latest) {
            setAvailableUpdate(res.latest);
            setUpdateModalOpen(true);
            const lastAlertedVer = window.localStorage.getItem(LAST_UPDATE_NOTIF_VER_KEY);
            const shouldFireOsAlert = lastAlertedVer !== res.latest.versionName;
            if (shouldFireOsAlert) {
              window.localStorage.setItem(LAST_UPDATE_NOTIF_VER_KEY, res.latest.versionName);
            }
            pushNotification(
              `App Update Available · v${res.latest.versionName}`,
              res.latest.releaseNotes?.[0]?.trim() ||
                'Tap to download and install the latest StudyQuiz AI version.',
              {
                isUpdateAlert: true,
                category: 'update',
                sendSystemAlert: shouldFireOsAlert,
                dedupKey: `update-${res.latest.versionName}`,
              }
            );
          }
        })
        .catch(() => {
          // Silent when offline; next foreground/online event retries automatically
        })
        .finally(() => {
          inFlight = false;
        });
    };

    // Silently check ~1.5s after launch, on reconnect, and whenever returning to foreground
    const timer = window.setTimeout(() => runSilentUpdateCheck(false), 1500);
    const onForeground = () => {
      if (document.visibilityState === 'visible') {
        runSilentUpdateCheck(false);
      }
    };
    const onOnline = () => {
      runSilentUpdateCheck(lastSuccessfulCheckAt === 0);
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('online', onOnline);
    };
  }, [pushNotification]);

  // Ensure current APK and active OTA versions are recorded in update history
  useEffect(() => {
    try {
      const activeOta = getActiveLocalWebBundleVersion();
      const currentHistory = getUpdateHistory(installedVersionName, activeOta);
      const hasApk = currentHistory.some(
        (item) => item.type === 'APK' && item.version === installedVersionName
      );
      if (!hasApk) {
        recordAppUpdate({
          type: 'APK',
          version: installedVersionName,
          notes: 'Base Android APK installed',
        });
      }
      const hasOta = currentHistory.some(
        (item) => item.type === 'OTA' && item.version === activeOta
      );
      if (!hasOta && activeOta) {
        recordAppUpdate({
          type: 'OTA',
          version: activeOta,
          notes: 'Active web bundle',
        });
      }
    } catch {
      // non-blocking
    }
  }, [installedVersionName]);

  const handleManualCheckUpdatesAll = useCallback(async () => {
    setCheckingForUpdate(true);
    setUpdateStatusMessage(null);
    try {
      let otaUpdated = false;
      let otaVer = '';
      try {
        const otaRes = await checkAndApplyOtaWebUpdate();
        if (otaRes.status === 'applied_background' && otaRes.newVersion) {
          otaUpdated = true;
          otaVer = otaRes.newVersion;
          setOtaReadyVersion(otaRes.newVersion);
        }
      } catch {
        // Continue to native APK check
      }

      const res = await checkForAppUpdate();
      setInstalledVersionName(res.installed.versionName);

      if (otaUpdated) {
        return {
          foundUpdate: true,
          message: `OTA Update v${otaVer} downloaded and applied!`,
        };
      }

      if (res.offline) {
        setUpdateStatusMessage(
          'Could not reach update server right now. Check your internet connection and try again.'
        );
        return {
          foundUpdate: false,
          message: 'Could not reach update server. Check connection.',
        };
      } else if (res.updateAvailable && res.latest) {
        setAvailableUpdate(res.latest);
        setUpdateModalOpen(true);
        setUpdateStatusMessage(`New version v${res.latest.versionName} is ready to install!`);
        window.localStorage.setItem(LAST_UPDATE_NOTIF_VER_KEY, res.latest.versionName);
        pushNotification(
          `App Update Available · v${res.latest.versionName}`,
          'Tap to download and install the latest StudyQuiz AI update.',
          {
            isUpdateAlert: true,
            category: 'update',
            sendSystemAlert: true,
            dedupKey: `update-${res.latest.versionName}`,
          }
        );
        return {
          foundUpdate: true,
          message: `New APK update v${res.latest.versionName} is available!`,
        };
      } else {
        const activeOta = getActiveLocalWebBundleVersion();
        setUpdateStatusMessage(`You are on the latest version (v${res.installed.versionName}).`);
        return {
          foundUpdate: false,
          message: `App is up to date (v${res.installed.versionName} • OTA v${activeOta})`,
        };
      }
    } catch {
      setUpdateStatusMessage('Unable to check for updates right now. Please try again later.');
      return {
        foundUpdate: false,
        message: 'Could not reach update server',
      };
    } finally {
      setCheckingForUpdate(false);
    }
  }, [pushNotification]);

  const handleManualCheckForUpdates = useCallback(async () => {
    setCheckingForUpdate(true);
    setUpdateStatusMessage(null);
    try {
      const res = await checkForAppUpdate();
      setInstalledVersionName(res.installed.versionName);
      if (res.offline) {
        setUpdateStatusMessage(
          'Could not reach update server right now. Check your internet connection and try again.'
        );
      } else if (res.updateAvailable && res.latest) {
        setAvailableUpdate(res.latest);
        setUpdateModalOpen(true);
        setUpdateStatusMessage(`New version v${res.latest.versionName} is ready to install!`);
        window.localStorage.setItem(LAST_UPDATE_NOTIF_VER_KEY, res.latest.versionName);
        pushNotification(
          `App Update Available · v${res.latest.versionName}`,
          'Tap to download and install the latest StudyQuiz AI update.',
          {
            isUpdateAlert: true,
            category: 'update',
            sendSystemAlert: true,
            dedupKey: `update-${res.latest.versionName}`,
          }
        );
      } else {
        setUpdateStatusMessage(`You are on the latest version (v${res.installed.versionName}).`);
      }
    } catch {
      setUpdateStatusMessage('Unable to check for updates right now. Please try again later.');
    } finally {
      setCheckingForUpdate(false);
    }
  }, [pushNotification]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const loadIsolatedWorkspaceForUser = useCallback((uid: string | null) => {
    setLoading(true);
    setLoadError(null);
    if (!uid) {
      // Brand-new blank ephemeral Guest app (ZERO leftover data from any user or previous guest session)
      resetGuestSessionStorage();
      const freshGuest = localOfflineStore.listQuizzes();
      quizzesRef.current = [];
      setQuizzes([]);
      setCloudMyQuizzes([]);
      setCloudSharedQuizzes([]);
      setStats(freshGuest.stats);
      setSettings(freshGuest.settings);
      setActiveQuizId(null);
      setEphemeralWeakQuiz(null);
      setChatMessages([]);
      setNotifications([]);
      setShowNameModal(false);
      setLoading(false);
      return;
    }

    // Signed-in Firebase user: load ONLY this user's private UID-scoped offline cache (Firebase cloud listener overlays live data)
    setActiveStorageUser(uid);
    const userLocalData = localOfflineStore.listQuizzes();
    quizzesRef.current = userLocalData.quizzes;
    setQuizzes(userLocalData.quizzes);
    setStats(userLocalData.stats);
    setSettings(userLocalData.settings);
    setNotifications(loadSavedNotifications(uid));
    if (userLocalData.quizzes.length > 0) {
      const firstOwn =
        userLocalData.quizzes.find((q) => !q.isCommunity) ?? userLocalData.quizzes[0];
      setActiveQuizId((prev) =>
        prev && userLocalData.quizzes.some((q) => q.id === prev) ? prev : firstOwn.id
      );
    } else {
      setActiveQuizId(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // If we have neither an optimistic cached session nor resolved Firebase auth yet, wait briefly for local check
    if (!authReady && !cachedSession) return;
    if (lastLoadedWorkspaceUidRef.current === effectiveUid) return;
    lastLoadedWorkspaceUidRef.current = effectiveUid;
    loadIsolatedWorkspaceForUser(effectiveUid);
  }, [authReady, cachedSession, effectiveUid, loadIsolatedWorkspaceForUser]);

  useEffect(() => {
    return () => {
      if (screenTimerRef.current !== null) {
        window.clearInterval(screenTimerRef.current);
      }
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Non-blocking background Firebase Auth listener + token verification
  // Returning users with a cached local session are ALREADY on Home immediately (0ms delay).
  useEffect(() => {
    let disposed = false;
    let settled = false;
    let invalidSessionTimer: number | null = null;

    // Brief failsafe only so first-time users without local session never hang if IndexedDB is slow
    const authFallbackTimer = window.setTimeout(() => {
      if (!settled && !disposed) {
        settled = true;
        setAuthReady(true);
      }
    }, 1800);

    const handleUnauthorizedEviction = async () => {
      if (disposed) return;
      explicitSignOutRef.current = true;
      clearCachedAuthSession();
      setCachedSession(null);
      setFirebaseUser(null);
      setCloudMyQuizzes([]);
      setCloudSharedQuizzes([]);
      cloudMigratedUidRef.current = null;
      setSkippedAuthThisSession(false);
      lastLoadedWorkspaceUidRef.current = null;
      loadIsolatedWorkspaceForUser(null);
      await signOutFirebase().catch(() => {});
    };

    const unsub = onAuthStateChanged(
      auth,
      (user) => {
        if (disposed) return;
        settled = true;
        window.clearTimeout(authFallbackTimer);
        if (invalidSessionTimer !== null) {
          window.clearTimeout(invalidSessionTimer);
          invalidSessionTimer = null;
        }

        if (user) {
          explicitSignOutRef.current = false;
          setFirebaseUser(user);
          const refreshedSession = saveCachedAuthSession(user);
          setCachedSession(refreshedSession);
          setAuthReady(true);

          // Verify token asynchronously in the background — ONLY log out on explicit unauthorized/revoked error
          void verifyFirebaseUserInBackground(user).then((status) => {
            if (disposed) return;
            if (status === 'unauthorized') {
              void handleUnauthorizedEviction();
            } else if (status === 'valid' && auth.currentUser) {
              const latestSaved = saveCachedAuthSession(auth.currentUser);
              setCachedSession(latestSaved);
            }
          });
          return;
        }

        setFirebaseUser(null);
        setAuthReady(true);
        setCloudMyQuizzes([]);
        setCloudSharedQuizzes([]);
        cloudMigratedUidRef.current = null;

        // If user explicitly logged out, ensure local session is gone immediately
        if (explicitSignOutRef.current) {
          clearCachedAuthSession();
          setCachedSession(null);
          return;
        }

        // If offline or device network is down, NEVER log out a cached user!
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return;
        }

        // Wait for Firebase Auth persistence to fully settle before ever invalidating an optimistic cached session
        const checkAuthReady = typeof auth.authStateReady === 'function'
          ? auth.authStateReady()
          : Promise.resolve();
        void checkAuthReady.then(() => {
          if (disposed || explicitSignOutRef.current) return;
          if (auth.currentUser || isMobileGoogleAuthInProgress()) return;
          // Grace period in case a native credential sign-in is mid-flight
          invalidSessionTimer = window.setTimeout(() => {
            if (disposed || auth.currentUser || isMobileGoogleAuthInProgress()) return;
            if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
            if (loadCachedAuthSession()) {
              clearCachedAuthSession();
              setCachedSession(null);
              lastLoadedWorkspaceUidRef.current = null;
              loadIsolatedWorkspaceForUser(null);
            }
          }, 1500);
        });
      },
      () => {
        if (disposed) return;
        settled = true;
        window.clearTimeout(authFallbackTimer);
        // Never wipe cachedSession on network/SDK init error
        setAuthReady(true);
      }
    );
    return () => {
      disposed = true;
      window.clearTimeout(authFallbackTimer);
      if (invalidSessionTimer !== null) window.clearTimeout(invalidSessionTimer);
      unsub();
    };
  }, [loadIsolatedWorkspaceForUser]);

  // Attach real-time Firestore listeners ONLY when auth is ready and email is verified
  useEffect(() => {
    if (!authReady || !isCloudAuthenticated || !firebaseUser) return;
    let cancelled = false;
    let unsubMine: (() => void) | null = null;

    const initCloud = async () => {
      setCloudSyncing(true);
      setCloudError(null);
      try {
        const alreadyOnboarded =
          window.localStorage.getItem(`${PROFILE_ONBOARDED_PREFIX}${firebaseUser.uid}`) === '1';
        const cloudProfile = await ensureCloudUserProfile(firebaseUser, {
          userName: stats?.userName || firebaseUser.displayName,
          studentClass: stats?.studentClass || 'All Classes',
          streakDays: stats?.streakDays ?? 1,
          theme: settings.theme,
          autoShareQuizzes: settings.autoShareQuizzes,
          readOnlyIfExists: true,
        });
        if (cancelled) return;

        if (cloudProfile.isNewProfile && !alreadyOnboarded) {
          // Brand-new login: ask for Name & optional Class once right after signing in
          setShowNameModal(true);
        } else if (cloudProfile.userName) {
          // Returning cloud user: restore saved Name & Class quietly into this UID's isolated store
          window.localStorage.setItem(`${PROFILE_ONBOARDED_PREFIX}${firebaseUser.uid}`, '1');
          if (
            cloudProfile.userName !== stats?.userName ||
            (cloudProfile.studentClass && cloudProfile.studentClass !== stats?.studentClass)
          ) {
            void api
              .saveUserProfile({
                userName: cloudProfile.userName,
                studentClass: cloudProfile.studentClass,
              })
              .then((r) => setStats(r.stats))
              .catch(() => {});
          }
          setShowNameModal(false);
        }

        unsubMine = subscribeCloudMyQuizzes(
          firebaseUser,
          (items) => {
            if (!cancelled) setCloudMyQuizzes(items);
          },
          (err) => {
            if (!cancelled) setCloudError(err.message);
          }
        );
      } catch (err) {
        if (!cancelled) {
          setCloudError(
            err instanceof Error ? err.message : 'Unable to sync with Firebase Firestore.'
          );
        }
      } finally {
        if (!cancelled) setCloudSyncing(false);
      }
    };

    void initCloud();

    return () => {
      cancelled = true;
      unsubMine?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, isCloudAuthenticated, firebaseUser?.uid]);

  // Global public sync (runs for ALL users — signed-in AND guests/fresh installs):
  // 1) Live Firestore Others' Quizzes (50+ Q public quizzes)
  // 2) Server shared community quizzes fallback/mirror
  // 3) Built-in public/subjects-seed.json hydration so fresh installs already have generated chapters
  useEffect(() => {
    let cancelled = false;
    void localOfflineStore.ensureSeedHydrated();

    const unsubShared = subscribeCloudSharedQuizzes(
      isCloudAuthenticated ? firebaseUser : null,
      (items) => {
        if (!cancelled) setCloudSharedQuizzes(items);
      },
      () => {
        // Non-blocking: serverSharedQuizzes and local cache remain active
      }
    );

    const refreshServerShared = async () => {
      const items = await api.listServerSharedQuizzes();
      if (!cancelled) {
        setServerSharedQuizzes(items);
      }
    };
    void refreshServerShared();
    const intervalId = window.setInterval(() => {
      void refreshServerShared();
    }, 60_000);

    return () => {
      cancelled = true;
      unsubShared();
      window.clearInterval(intervalId);
    };
  }, [firebaseUser, isCloudAuthenticated]);

  // Keep built-in offline chapter seed hydrated locally without bulk-uploading static seed
  // libraries to Firestore (individual newly generated sections sync on creation to stay well
  // within Firestore's daily free-tier write quota).
  useEffect(() => {
    void localOfflineStore.ensureSeedHydrated().catch(() => {
      // Non-blocking local seed hydration
    });
  }, []);

  // Reset community notification baseline whenever account changes
  useEffect(() => {
    communityNotifReadyRef.current = false;
    seenCommunityQuizIdsRef.current = new Set();
  }, [firebaseUser?.uid]);

  // Real notification ONLY when another student publishes a brand-new 50+ Q quiz after initial load
  useEffect(() => {
    if (!isCloudAuthenticated || cloudSharedQuizzes.length === 0) return;

    if (!communityNotifReadyRef.current) {
      for (const q of cloudSharedQuizzes) {
        seenCommunityQuizIdsRef.current.add(q.id);
      }
      communityNotifReadyRef.current = true;
      return;
    }

    for (const q of cloudSharedQuizzes) {
      if (seenCommunityQuizIdsRef.current.has(q.id)) continue;
      seenCommunityQuizIdsRef.current.add(q.id);
      if (q.questions.length < MIN_SHARED_QUIZ_QUESTIONS) continue;
      if (q.authorName?.includes('(You)')) continue;

      pushNotification(
        `New Community Quiz · ${q.questions.length} Qs`,
        `"${q.title}" shared by ${q.authorName} in Others' Quizzes.`,
        {
          quizId: q.id,
          category: 'community',
          sendSystemAlert: true,
          dedupKey: `community-${q.id}`,
        }
      );
    }
  }, [cloudSharedQuizzes, isCloudAuthenticated, pushNotification]);

  // One-time migration: push existing local AI-generated quizzes up to Firestore on verified sign-in
  useEffect(() => {
    if (!authReady || !isCloudAuthenticated || !firebaseUser || loading) return;
    if (isFirestoreQuotaPaused()) return;
    if (cloudMigratedUidRef.current === firebaseUser.uid) return;
    cloudMigratedUidRef.current = firebaseUser.uid;

    const localOwnQuizzes = quizzes.filter(
      (q) =>
        !q.isCommunity &&
        !q.isWeakPractice &&
        q.sourceSummary !== 'Weak Bank Generator' &&
        q.questions.length > 0
    );
    if (localOwnQuizzes.length === 0 || isFirestoreQuotaPaused()) return;

    void (async () => {
      try {
        await ensureCloudUserProfile(firebaseUser, {
          userName: stats?.userName || firebaseUser.displayName,
          studentClass: stats?.studentClass || 'All Classes',
          streakDays: stats?.streakDays ?? 1,
          theme: settings.theme,
          autoShareQuizzes: settings.autoShareQuizzes,
          readOnlyIfExists: true,
        });
        for (const q of localOwnQuizzes) {
          await syncMyQuizToCloud(firebaseUser, q, {
            userName: stats?.userName,
            studentClass: stats?.studentClass,
          });
          if (q.isShared && q.questions.length >= MIN_SHARED_QUIZ_QUESTIONS) {
            await publishSharedQuizOnceToCloud(
              firebaseUser,
              q,
              stats?.studentClass || 'All Classes',
              stats?.userName
            );
          }
        }
      } catch (err) {
        console.warn('Initial cloud quiz migration warning:', err);
      }
    })();
  }, [authReady, isCloudAuthenticated, firebaseUser, loading, quizzes, settings.autoShareQuizzes, settings.theme, stats?.streakDays, stats?.studentClass, stats?.userName]);

  // Merge cloud, server, & local quizzes cleanly so My Quizzes and multi-user Others' Quizzes stay in sync on ALL devices
  const mergedQuizzes = useMemo<QuizFile[]>(() => {
    const myMap = new Map<string, QuizFile>();
    if (isCloudAuthenticated) {
      for (const q of cloudMyQuizzes) {
        myMap.set(q.id, q);
      }
    }
    for (const q of quizzes) {
      if (q.isCommunity || q.isWeakPractice || q.sourceSummary === 'Weak Bank Generator') continue;
      const existing = myMap.get(q.id);
      if (
        !existing ||
        new Date(q.updatedAt).getTime() > new Date(existing.updatedAt).getTime()
      ) {
        myMap.set(q.id, q);
      }
    }

    const myList = Array.from(myMap.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );

    const sharedSeen = new Set<string>();
    const communityList: QuizFile[] = [];
    for (const q of [...cloudSharedQuizzes, ...serverSharedQuizzes]) {
      if (q.questions.length < MIN_SHARED_QUIZ_QUESTIONS) continue;
      const key = q.contentFingerprint || q.id;
      if (sharedSeen.has(key)) continue;
      sharedSeen.add(key);
      communityList.push({ ...q, isCommunity: true, isShared: true });
    }
    for (const q of quizzes) {
      if (!q.isCommunity || q.questions.length < MIN_SHARED_QUIZ_QUESTIONS) continue;
      const key = q.contentFingerprint || q.id;
      if (sharedSeen.has(key)) continue;
      sharedSeen.add(key);
      communityList.push(q);
    }

    return [...myList, ...communityList];
  }, [cloudMyQuizzes, cloudSharedQuizzes, isCloudAuthenticated, quizzes, serverSharedQuizzes]);

  // Reactive 50+ Q Auto-Publish Reconciliation:
  // Whenever ANY personal quiz has >= 50 questions and sharing enabled (either created directly or grown across captures),
  // ensure it is reliably published to BOTH Firestore /sharedQuizzes and backend /api/shared-quizzes for all other devices.
  useEffect(() => {
    if (loading) return;
    const eligibleOwn = mergedQuizzes.filter(
      (q) =>
        !q.isCommunity &&
        !q.isWeakPractice &&
        q.sourceSummary !== 'Weak Bank Generator' &&
        q.isShared &&
        q.questions.length >= MIN_SHARED_QUIZ_QUESTIONS
    );
    if (eligibleOwn.length === 0) return;

    const toPublish: QuizFile[] = [];
    for (const q of eligibleOwn) {
      const sig = `${q.id}:${q.questions.length}:${q.title}:${Boolean(isCloudAuthenticated && firebaseUser)}`;
      if (publishedSharedSignatureRef.current.has(sig)) continue;
      publishedSharedSignatureRef.current.add(sig);
      toPublish.push(q);
    }
    if (toPublish.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const q of toPublish) {
        if (cancelled) break;
        const enriched: QuizFile = {
          ...q,
          authorName:
            q.authorName && q.authorName !== 'You'
              ? q.authorName
              : stats?.userName || firebaseUser?.displayName || 'StudyQuiz Student',
        };
        const publishedServer = await api.publishServerSharedQuiz(enriched);
        if (publishedServer && !cancelled) {
          setServerSharedQuizzes((prev) => {
            const existsIdx = prev.findIndex(
              (item) =>
                item.id === publishedServer.id ||
                (publishedServer.contentFingerprint &&
                  item.contentFingerprint === publishedServer.contentFingerprint)
            );
            if (existsIdx >= 0) {
              const next = [...prev];
              next[existsIdx] = { ...publishedServer, isCommunity: true, isShared: true };
              return next;
            }
            return [{ ...publishedServer, isCommunity: true, isShared: true }, ...prev];
          });
        }
        if (isCloudAuthenticated && firebaseUser && !cancelled && !isFirestoreQuotaPaused()) {
          try {
            await ensureCloudUserProfile(firebaseUser, {
              userName: stats?.userName || firebaseUser.displayName,
              studentClass: stats?.studentClass || 'All Classes',
              streakDays: stats?.streakDays ?? 1,
              theme: settings.theme,
              autoShareQuizzes: settings.autoShareQuizzes,
              readOnlyIfExists: true,
            });
            await publishSharedQuizOnceToCloud(
              firebaseUser,
              enriched,
              stats?.studentClass || 'All Classes',
              stats?.userName
            );
          } catch {
            // Keep server share active even if cloud publish encounters transient issue
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    firebaseUser,
    isCloudAuthenticated,
    loading,
    mergedQuizzes,
    settings.autoShareQuizzes,
    settings.theme,
    stats?.streakDays,
    stats?.studentClass,
    stats?.userName,
  ]);

  // Recompute live dashboard/Weak Bank stats across merged cloud + local personal quizzes
  const effectiveStats = useMemo<StudyProfileStats | null>(() => {
    if (!stats) return null;
    if (!isCloudAuthenticated) return stats;
    const nowMs = Date.now();
    const own = mergedQuizzes.filter((q) => !q.isCommunity && !q.isWeakPractice);
    let totalQuestions = 0;
    let weakQuestionsCount = 0;
    let bookmarkedCount = 0;
    let masteredCount = 0;
    let dueFlashcardsCount = 0;
    let totalAttempts = 0;

    for (const quiz of own) {
      totalAttempts += Array.isArray(quiz.attemptHistory) ? quiz.attemptHistory.length : 0;
      const safeQuestions = Array.isArray(quiz.questions) ? quiz.questions : [];
      for (const q of safeQuestions) {
        if (!q) continue;
        totalQuestions += 1;
        if (q.bookmarked) bookmarkedCount += 1;
        const isWeak =
          q.lastAnsweredCorrect === false ||
          ((q.skippedCount ?? 0) > 0 && q.lastAnsweredCorrect !== true);
        if (isWeak) weakQuestionsCount += 1;
        if (q.lastAnsweredCorrect === true && (q.attempts ?? 0) > 0) masteredCount += 1;
        const nextReviewAt = q.spacedRepetition?.nextReviewAt;
        if (!nextReviewAt || new Date(nextReviewAt).getTime() <= nowMs) {
          dueFlashcardsCount += 1;
        }
      }
    }

    return {
      ...stats,
      userName: stats.userName || firebaseUser?.displayName || null,
      totalQuizzes: own.length,
      totalQuestions,
      weakQuestionsCount,
      dueForReviewCount: dueFlashcardsCount,
      bookmarkedCount,
      masteredCount,
      dueFlashcardsCount,
      totalAttempts,
    };
  }, [firebaseUser?.displayName, isCloudAuthenticated, mergedQuizzes, stats]);

  // Real Daily Revision Reminder: fires at most ONCE per calendar day & ONLY if real due flashcards or weak questions exist
  useEffect(() => {
    if (loading || !effectiveStats || !settings.notificationsEnabled) return;
    const dueCards = effectiveStats.dueForReviewCount ?? 0;
    const weakCount = effectiveStats.weakQuestionsCount ?? 0;
    if (dueCards <= 0 && weakCount < 5) return;

    const todayKey = new Date().toISOString().slice(0, 10);
    if (window.localStorage.getItem(DAILY_REVISION_NOTIF_KEY) === todayKey) return;
    window.localStorage.setItem(DAILY_REVISION_NOTIF_KEY, todayKey);

    if (dueCards > 0) {
      pushNotification(
        `${dueCards} Flashcard${dueCards === 1 ? '' : 's'} Ready for Revision`,
        weakCount > 0
          ? `You also have ${weakCount} Weak Bank questions waiting. Tap to revise now.`
          : 'Tap to review your due flashcards and keep your streak active.',
        {
          actionTab: 'flashcards',
          category: 'revision',
          sendSystemAlert: true,
          dedupKey: `revision-${todayKey}`,
        }
      );
    } else {
      pushNotification(
        `${weakCount} Weak Questions Need Practice`,
        'Tap to clear your Weak Bank questions and strengthen your exam accuracy.',
        {
          actionTab: 'weak',
          category: 'revision',
          sendSystemAlert: true,
          dedupKey: `revision-${todayKey}`,
        }
      );
    }
  }, [effectiveStats, loading, pushNotification, settings.notificationsEnabled]);

  const pushQuizToCloud = useCallback(
    async (rawQuiz: QuizFile, publishIfShared = true) => {
      if (rawQuiz.isCommunity || rawQuiz.isWeakPractice) return;
      const quiz = attachCurriculumScopeToQuiz(rawQuiz, null, stats?.studentClass);
      if (
        publishIfShared &&
        quiz.isShared &&
        quiz.questions.length >= MIN_SHARED_QUIZ_QUESTIONS
      ) {
        const published = await api.publishServerSharedQuiz({
          ...quiz,
          authorName:
            quiz.authorName && quiz.authorName !== 'You'
              ? quiz.authorName
              : stats?.userName || firebaseUser?.displayName || 'StudyQuiz Student',
        });
        if (published) {
          setServerSharedQuizzes((prev) => {
            const idx = prev.findIndex(
              (item) =>
                item.id === published.id ||
                (published.contentFingerprint &&
                  item.contentFingerprint === published.contentFingerprint)
            );
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = { ...published, isCommunity: true, isShared: true };
              return next;
            }
            return [{ ...published, isCommunity: true, isShared: true }, ...prev];
          });
        }
      }
      if (!isCloudAuthenticated || !firebaseUser || isFirestoreQuotaPaused()) return;
      try {
        await ensureCloudUserProfile(firebaseUser, {
          userName: stats?.userName || firebaseUser.displayName,
          studentClass: stats?.studentClass || 'All Classes',
          streakDays: stats?.streakDays ?? 1,
          theme: settings.theme,
          autoShareQuizzes: settings.autoShareQuizzes,
          readOnlyIfExists: true,
        });
        await syncMyQuizToCloud(firebaseUser, quiz, {
          userName: stats?.userName,
          studentClass: stats?.studentClass,
        });
        if (
          publishIfShared &&
          quiz.isShared &&
          quiz.questions.length >= MIN_SHARED_QUIZ_QUESTIONS
        ) {
          await publishSharedQuizOnceToCloud(
            firebaseUser,
            quiz,
            stats?.studentClass || 'All Classes',
            stats?.userName
          );
        }
      } catch (err) {
        setCloudError(
          err instanceof Error ? err.message : 'Cloud sync failed for this quiz.'
        );
      }
    },
    [firebaseUser, isCloudAuthenticated, settings.autoShareQuizzes, settings.theme, stats?.streakDays, stats?.studentClass, stats?.userName]
  );

  const handleAuthComplete = useCallback(
    (user: FirebaseUser) => {
      explicitSignOutRef.current = false;
      const saved = saveCachedAuthSession(user);
      setCachedSession(saved);
      setActiveStorageUser(user.uid);
      setFirebaseUser(user);
      setAuthReady(true);
      setSkippedAuthThisSession(false);
      if (user.emailVerified) {
        pushNotification(
          'Cloud Sync Connected',
          `Signed in as ${user.displayName || user.email}. My Quizzes & Others' Quizzes are saved in the cloud.`
        );
      }
      const alreadyOnboarded =
        window.localStorage.getItem(`${PROFILE_ONBOARDED_PREFIX}${user.uid}`) === '1';
      const userDb = localOfflineStore.listQuizzes();
      if (!alreadyOnboarded && !userDb.stats.userName) {
        setShowNameModal(true);
      }
    },
    [pushNotification]
  );

  const handleSkipForNow = useCallback(() => {
    // Always open a 100% clean, fresh blank app with zero persisted data on every "Skip for now"
    lastLoadedWorkspaceUidRef.current = null;
    loadIsolatedWorkspaceForUser(null);
    setActiveTab('home');
    setSkippedAuthThisSession(true);
  }, [loadIsolatedWorkspaceForUser]);

  const handleSignOutGoogle = useCallback(async () => {
    setCloudSyncing(true);
    setCloudError(null);
    explicitSignOutRef.current = true;
    // Immediately clear persisted local auth session so the user stays logged out across launches
    clearCachedAuthSession();
    setCachedSession(null);
    setFirebaseUser(null);
    try {
      await signOutFirebase();
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Could not sign out.');
    } finally {
      lastLoadedWorkspaceUidRef.current = null;
      loadIsolatedWorkspaceForUser(null);
      setSkippedAuthThisSession(false);
      setAuthReady(true);
      setActiveTab('home');
      setCloudSyncing(false);
    }
  }, [loadIsolatedWorkspaceForUser]);

  const [verifyBannerDismissed, setVerifyBannerDismissed] = useState(false);
  const [verifyBannerBusy, setVerifyBannerBusy] = useState<'check' | 'resend' | null>(null);
  const [verifyBannerMsg, setVerifyBannerMsg] = useState<string | null>(null);

  const handleCheckEmailVerified = useCallback(async (): Promise<boolean> => {
    const refreshed = await reloadCurrentUser();
    if (refreshed) {
      setFirebaseUser({ ...refreshed } as FirebaseUser);
      if (refreshed.emailVerified) {
        setVerifyBannerMsg(null);
        pushNotification('Email Verified', 'Firebase Cloud Sync is now active!');
        return true;
      }
    }
    return false;
  }, [pushNotification]);

  const handleResendVerificationEmail = useCallback(async () => {
    await resendVerificationEmail();
  }, []);

  const activeQuiz = useMemo(
    () => mergedQuizzes.find((q) => q.id === activeQuizId) ?? null,
    [mergedQuizzes, activeQuizId]
  );

  const upsertQuizInState = useCallback((rawUpdated: QuizFile) => {
    const scoped = attachCurriculumScopeToQuiz(rawUpdated, null, stats?.studentClass);
    const updated = normalizeQuizFile(scoped);
    // Synchronously update quizzesRef first so sequential screen frames immediately see new questions
    const currentList = quizzesRef.current;
    const nextList = currentList.some((q) => q.id === updated.id)
      ? currentList
          .map((q) => (q.id === updated.id ? updated : q))
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      : [updated, ...currentList];
    quizzesRef.current = nextList;

    setQuizzes((prev) => {
      const exists = prev.some((q) => q.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev
        .map((q) => (q.id === updated.id ? updated : q))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    });
  }, [stats?.studentClass]);

  // Absorb background jobs that finished on the server while the user had closed the app or turned off internet
  useEffect(() => {
    return onBackgroundJobCompleted((job: TrackedBackgroundJob) => {
      const res = job.result as Record<string, unknown> | undefined;
      if (!res) {
        markBackgroundJobApplied(job.id);
        return;
      }

      if (job.kind === 'chat') {
        const rawQuiz = res.createdQuiz as QuizFile | null | undefined;
        const normalizedQuiz = rawQuiz ? normalizeQuizFile(rawQuiz) : null;
        if (normalizedQuiz) {
          syncServerSnapshotToLocal({ quizzes: [normalizedQuiz] });
          upsertQuizInState(normalizedQuiz);
          void pushQuizToCloud(normalizedQuiz, true);
        }
        const replyText = typeof res.reply === 'string' ? res.reply : '';
        if (replyText) {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === `bg-${job.id}`)) return prev;
            const aiMsg: AiChatMessage = {
              id: `bg-${job.id}`,
              role: 'assistant',
              text: replyText,
              chatTitle: typeof res.chatTitle === 'string' ? res.chatTitle : undefined,
              createdQuiz: normalizedQuiz,
              modelUsed: typeof res.modelUsed === 'string' ? res.modelUsed : undefined,
              modelLabel: typeof res.modelLabel === 'string' ? res.modelLabel : undefined,
              timestamp: job.completedAt || new Date().toISOString(),
            };
            return [...prev, aiMsg];
          });
        }
        markBackgroundJobApplied(job.id, normalizedQuiz?.id);
        pushNotification(
          normalizedQuiz ? `AI Chat Quiz Ready · ${normalizedQuiz.questions.length} Qs` : 'AI Chat Reply Ready',
          normalizedQuiz
            ? `"${normalizedQuiz.title}" finished in background and saved to My Quizzes.`
            : 'Your StudyQuiz AI Chat reply finished in background — tap to view.',
          {
            quizId: normalizedQuiz?.id,
            actionTab: normalizedQuiz ? undefined : 'chat',
            category: 'quiz',
            sendSystemAlert: true,
          }
        );
        return;
      }

      if (job.kind === 'generate_quiz' || job.kind === 'extract_preview') {
        const rawQuestions = Array.isArray(res.questions) ? res.questions : [];
        if (rawQuestions.length > 0) {
          const normalizedQuestions = rawQuestions.map((q, idx) => normalizeQuizQuestion(q, idx));
          const title =
            typeof res.suggestedTitle === 'string' && res.suggestedTitle.trim()
              ? res.suggestedTitle.trim()
              : job.label;
          const subject =
            typeof res.detectedSubject === 'string' && res.detectedSubject.trim()
              ? res.detectedSubject.trim()
              : 'General';
          const language =
            typeof res.detectedLanguage === 'string' && res.detectedLanguage.trim()
              ? res.detectedLanguage.trim()
              : 'auto';

          const { quiz, stats: nextStats } = api.saveNewQuizWithQuestions({
            title,
            subject,
            language,
            sourceSummary: `Completed in background · ${job.label}`,
            questions: normalizedQuestions,
          });
          upsertQuizInState(quiz);
          setStats(nextStats);
          void pushQuizToCloud(quiz, true);
          markBackgroundJobApplied(job.id, quiz.id);
          pushNotification(
            `Background Quiz Ready · ${quiz.questions.length} Qs`,
            `"${quiz.title}" finished in background and saved to My Quizzes.`,
            {
              quizId: quiz.id,
              category: 'quiz',
              sendSystemAlert: true,
            }
          );
          return;
        }
        markBackgroundJobApplied(job.id);
        return;
      }

      if (job.kind === 'video_analyze') {
        const videoRes = res as unknown as import('./types').VideoStudyAnalysisResult;
        const normalizedQuestions = Array.isArray(videoRes.questions)
          ? videoRes.questions.map((q, idx) => normalizeQuizQuestion(q, idx))
          : undefined;
        const normalizedParts = Array.isArray(videoRes.quizParts)
          ? videoRes.quizParts.map((part, pIdx) => ({
              ...part,
              partNumber: Number(part.partNumber) || pIdx + 1,
              totalParts: Number(part.totalParts) || videoRes.quizParts!.length,
              questions: Array.isArray(part.questions)
                ? part.questions.map((q, qIdx) => normalizeQuizQuestion(q, qIdx))
                : [],
            }))
          : undefined;
        const normalizedVideoRes: import('./types').VideoStudyAnalysisResult = {
          ...videoRes,
          questions: normalizedQuestions,
          quizParts: normalizedParts,
        };
        saveLastVideoStudyResult(normalizedVideoRes);

        let savedQuizId: string | undefined;
        let savedPartsCount = 0;
        let totalSavedQuestions = 0;

        if (normalizedParts && normalizedParts.length > 1) {
          for (const part of normalizedParts) {
            if (part.questions.length === 0) continue;
            const { quiz, stats: nextStats } = api.saveNewQuizWithQuestions({
              title:
                part.title ||
                `${videoRes.suggestedTitle || videoRes.videoTitle || 'Video Lecture Quiz'} · Part ${part.partNumber}`,
              subject: videoRes.detectedSubject || 'General',
              language: videoRes.detectedLanguage || 'auto',
              sourceSummary: `Video Link (Part ${part.partNumber}/${normalizedParts.length}, Background): ${videoRes.videoUrl}`,
              questions: part.questions,
            });
            if (!savedQuizId) savedQuizId = quiz.id;
            savedPartsCount += 1;
            totalSavedQuestions += part.questions.length;
            upsertQuizInState(quiz);
            setStats(nextStats);
            void pushQuizToCloud(quiz, true);
          }
        } else if (normalizedQuestions && normalizedQuestions.length > 0) {
          const { quiz, stats: nextStats } = api.saveNewQuizWithQuestions({
            title: videoRes.suggestedTitle || videoRes.videoTitle || 'Video Lecture Quiz',
            subject: videoRes.detectedSubject || 'General',
            language: videoRes.detectedLanguage || 'auto',
            sourceSummary: `Video Link (Background): ${videoRes.videoUrl}`,
            questions: normalizedQuestions,
          });
          savedQuizId = quiz.id;
          savedPartsCount = 1;
          totalSavedQuestions = normalizedQuestions.length;
          upsertQuizInState(quiz);
          setStats(nextStats);
          void pushQuizToCloud(quiz, true);
        }
        markBackgroundJobApplied(job.id, savedQuizId);
        pushNotification(
          savedPartsCount > 1
            ? `${savedPartsCount} Video Quizzes Ready · ${totalSavedQuestions} Qs`
            : savedQuizId
              ? `Video Quiz Ready · ${totalSavedQuestions} Qs`
              : 'Video Study Analysis Ready',
          savedPartsCount > 1
            ? `"${videoRes.suggestedTitle || videoRes.videoTitle}" auto-split into ${savedPartsCount} quizzes in My Quizzes.`
            : savedQuizId
              ? `"${videoRes.suggestedTitle || videoRes.videoTitle}" finished in background and saved to My Quizzes.`
              : `"${videoRes.videoTitle || 'Lecture Video'}" finished analyzing in background.`,
          {
            quizId: savedQuizId,
            actionTab: savedQuizId ? undefined : 'video',
            category: 'quiz',
            sendSystemAlert: true,
          }
        );
        return;
      }

      if (job.kind === 'explain_question') {
        const qId = typeof job.meta?.questionId === 'string' ? job.meta.questionId : '';
        if (qId && typeof res.explanation === 'string') {
          saveCachedFullExplain(qId, {
            explanation: res.explanation,
            modelUsed: String(res.modelUsed || ''),
            modelLabel: String(res.modelLabel || ''),
            poolUsed: String(res.poolUsed || ''),
          });
        }
        markBackgroundJobApplied(job.id);
        pushNotification(
          'Full Explanation Ready',
          `"${job.label}" finished in background — open the question to read it.`,
          {
            actionTab: 'quizzes',
            category: 'revision',
            sendSystemAlert: true,
          }
        );
        return;
      }

      if (job.kind === 'ask_tutor') {
        const qId = typeof job.meta?.questionId === 'string' ? job.meta.questionId : '';
        if (qId && typeof res.answer === 'string') {
          saveCachedTutorReply(qId, {
            answer: res.answer,
            modelUsed: typeof res.modelUsed === 'string' ? res.modelUsed : undefined,
            modelLabel: typeof res.modelLabel === 'string' ? res.modelLabel : undefined,
          });
        }
        markBackgroundJobApplied(job.id);
        pushNotification(
          'AI Doubt Answer Ready',
          `"${job.label}" finished in background — open the question to view the reply.`,
          {
            actionTab: 'quizzes',
            category: 'revision',
            sendSystemAlert: true,
          }
        );
        return;
      }

      if (job.kind === 'curate_flashcards') {
        const quizId = typeof job.meta?.quizId === 'string' ? job.meta.quizId : '';
        const importantIds = Array.isArray(res.importantIds)
          ? res.importantIds.map(String)
          : [];
        const reasonsById =
          res.reasonsById && typeof res.reasonsById === 'object'
            ? (res.reasonsById as Record<string, string>)
            : undefined;
        if (quizId && importantIds.length > 0) {
          const { quiz, stats: nextStats } = api.saveFlashcardImportanceFlags(
            quizId,
            importantIds,
            reasonsById
          );
          if (quiz) {
            upsertQuizInState(quiz);
            setStats(nextStats);
            void pushQuizToCloud(quiz, true);
          }
        }
        markBackgroundJobApplied(job.id);
        pushNotification(
          `Important Flashcards Ready · ${importantIds.length} Cards`,
          `"${job.label}" finished in background — tap to revise in Flashcards.`,
          {
            actionTab: 'flashcards',
            category: 'revision',
            sendSystemAlert: true,
          }
        );
        return;
      }

      markBackgroundJobApplied(job.id);
    });
  }, [pushNotification, pushQuizToCloud, upsertQuizInState]);

  const handleSaveProfile = async (name: string, studentClass: string) => {
    const normalizedName = name.trim();
    const normalizedClass = studentClass.trim() || 'All Classes';
    // Only persist profile metadata when signed in; Guest mode stays strictly RAM-only!
    if (firebaseUser) {
      window.localStorage.setItem(`${PROFILE_ONBOARDED_PREFIX}${firebaseUser.uid}`, '1');
    }
    const localRes = localOfflineStore.saveUserProfile({
      userName: normalizedName,
      studentClass: normalizedClass,
    });
    setStats(localRes.stats);
    setShowNameModal(false);

    if (isCloudAuthenticated && firebaseUser) {
      void ensureCloudUserProfile(firebaseUser, {
        userName: normalizedName,
        studentClass: normalizedClass,
        streakDays: localRes.stats.streakDays,
        theme: settings.theme,
        autoShareQuizzes: settings.autoShareQuizzes,
      }).catch((err) => setCloudError(err instanceof Error ? err.message : 'Cloud profile sync failed.'));
    }
  };

  const handleResetProfile = async () => {
    const res = await api.resetUserName();
    if (firebaseUser) {
      window.localStorage.removeItem(`${PROFILE_ONBOARDED_PREFIX}${firebaseUser.uid}`);
    }
    setStats(res.stats);
    setShowNameModal(true);
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const nextMerged = { ...settings, ...patch };
    setSettings(nextMerged);

    // Request real OS notification permission when user turns notifications ON
    if (patch.notificationsEnabled === true) {
      if (isNativeAndroidOverlayAvailable()) {
        void nativeFloatingOverlay.requestNotificationPermission().catch(() => {});
      } else if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'default'
      ) {
        void Notification.requestPermission().catch(() => {});
      }
    }

    try {
      const res = await api.updateSettings(patch);
      setSettings(res.settings);
    } catch {
      // keep optimistic state if transient failure
    }
    if (
      isCloudAuthenticated &&
      firebaseUser &&
      (patch.theme !== undefined || patch.autoShareQuizzes !== undefined)
    ) {
      void ensureCloudUserProfile(firebaseUser, {
        userName: stats?.userName || firebaseUser.displayName,
        studentClass: stats?.studentClass || 'All Classes',
        theme: nextMerged.theme,
        autoShareQuizzes: nextMerged.autoShareQuizzes,
      }).catch(() => {});
    }
  };

  const handleToggleTheme = () => {
    void handleUpdateSettings({ theme: isDark ? 'light' : 'dark' });
  };

  const handleEnqueueExtraction = useCallback(
    async (payload: {
      quizId: string;
      sourceType: SourceType;
      sourceLabel: string;
      studyText?: string;
      images?: CapturedImagePayload[];
      questionCount?: number;
      manual?: boolean;
    }) => {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setQueue((prev) => [
        {
          id: jobId,
          label: payload.sourceLabel,
          sourceType: payload.sourceType,
          status: 'analyzing',
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);

      try {
        const targetQuizSnapshot = quizzesRef.current.find((q) => q.id === payload.quizId);
        const res = await api.extractQuestions(payload.quizId, {
          sourceType: payload.sourceType,
          sourceLabel: payload.sourceLabel,
          studyText: payload.studyText,
          questionCount: payload.questionCount ?? settings.questionsPerCapture,
          manual: payload.manual,
          quizTitle: targetQuizSnapshot?.title,
          quizSubject: targetQuizSnapshot?.subject,
          existingQuestions: targetQuizSnapshot?.questions.map(
            (q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`
          ),
          images: payload.images?.map((img) => ({
            mimeType: img.mimeType,
            data: img.data,
            label: img.label,
          })),
        });

        upsertQuizInState(res.quiz);
        setStats(res.stats);
        void pushQuizToCloud(res.quiz, true);
        if (payload.sourceType === 'screen') {
          const activeCount = res.quiz.questions.length;
          finderExtractedCountRef.current = activeCount;
          setFinderExtractedCount(activeCount);
        }
        setQueue((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: 'done',
                  addedCount: res.addedQuestions.length,
                  modelUsed: res.modelUsed,
                  modelLabel: res.modelLabel,
                }
              : j
          )
        );
        const prevCount = targetQuizSnapshot?.questions.length ?? 0;
        const newCount = res.quiz.questions.length;
        if (res.addedQuestions.length > 0) {
          pushNotification(
            `+${res.addedQuestions.length} Questions Saved`,
            `Added to "${res.quiz.title}" (${newCount}/${MAX_SESSION_QUIZ_QUESTIONS} Qs)${
              res.modelLabel ? ` via ${res.modelLabel}` : ''
            }.`,
            {
              quizId: res.quiz.id,
              category: 'quiz',
              sendSystemAlert: payload.sourceType !== 'screen',
            }
          );
          if (
            prevCount < MIN_SHARED_QUIZ_QUESTIONS &&
            newCount >= MIN_SHARED_QUIZ_QUESTIONS &&
            res.quiz.isShared
          ) {
            pushNotification(
              `Shared to Others' Quizzes · ${newCount} Qs`,
              `"${res.quiz.title}" reached ${MIN_SHARED_QUIZ_QUESTIONS}+ questions and is now available for other students.`,
              {
                quizId: res.quiz.id,
                category: 'community',
                sendSystemAlert: true,
                dedupKey: `shared50-${res.quiz.id}`,
              }
            );
          }
          if (prevCount < MAX_SESSION_QUIZ_QUESTIONS && newCount >= MAX_SESSION_QUIZ_QUESTIONS) {
            pushNotification(
              `Quiz Full (${MAX_SESSION_QUIZ_QUESTIONS} Qs Saved)`,
              `"${res.quiz.title}" reached ${MAX_SESSION_QUIZ_QUESTIONS} questions. Upcoming slides will automatically start a fresh quiz.`,
              {
                quizId: res.quiz.id,
                category: 'quiz',
                sendSystemAlert: true,
                dedupKey: `full200-${res.quiz.id}`,
              }
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Extraction failed.';
        setQueue((prev) =>
          prev.map((j) => (j.id === jobId ? { ...j, status: 'error', errorMessage: msg } : j))
        );
        setCaptureError(msg);
      }
    },
    [pushNotification, pushQuizToCloud, settings.questionsPerCapture, upsertQuizInState]
  );

  useEffect(() => {
    isScreenScanPausedRef.current = isScreenScanPaused;
  }, [isScreenScanPaused]);

  useEffect(() => {
    captureTargetQuizIdRef.current = captureTargetQuizId;
  }, [captureTargetQuizId]);

  useEffect(() => {
    finderExtractedCountRef.current = finderExtractedCount;
  }, [finderExtractedCount]);

  const syncActiveQuizContextToNativeOverlay = useCallback(
    (quiz: QuizFile | null | undefined) => {
      if (!quiz || !isNativeAndroidOverlayAvailable()) return;
      const existingSummary = quiz.questions
        .slice(-200)
        .map((q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`);
      void nativeFloatingOverlay
        .updateStatus({
          apiBaseUrl: getActiveApiBaseUrl(),
          quizId: quiz.id,
          quizTitle: quiz.title,
          quizSubject: quiz.subject,
          questionsPerCapture: Math.min(4, settings.questionsPerCapture),
          extractedCount: quiz.questions.length,
          existingQuestionsJson: JSON.stringify(existingSummary),
        })
        .catch(() => {});
    },
    [settings.questionsPerCapture]
  );

  /**
   * Ensures ONE single active quiz receives all Floating Orb questions up to 200 (MAX_SESSION_QUIZ_QUESTIONS).
   * Only creates a new quiz when:
   *  - no active orb quiz exists yet, OR
   *  - the active quiz has reached 200 questions, OR
   *  - forceNew === true (user tapped "Next Quiz").
   * Protected by an in-flight promise mutex so parallel frames NEVER spawn duplicate quizzes.
   */
  const ensureScreenStudyQuiz = useCallback(
    async (quizIdOverride?: string, forceNew = false): Promise<string> => {
      if (!forceNew) {
        const candidateId = quizIdOverride ?? captureTargetQuizIdRef.current;
        if (candidateId) {
          const found = quizzesRef.current.find((q) => q.id === candidateId);
          const count = found?.questions.length ?? 0;
          if (!found || (!found.isCommunity && count < MAX_SESSION_QUIZ_QUESTIONS)) {
            captureTargetQuizIdRef.current = candidateId;
            setCaptureTargetQuizId(candidateId);
            if (found) {
              syncActiveQuizContextToNativeOverlay(found);
            }
            return candidateId;
          }
          // Reached 200 max questions -> save current quiz and automatically roll over to a fresh quiz!
          void pushQuizToCloud(found, true);
        }
      }

      if (creatingScreenQuizPromiseRef.current) {
        return creatingScreenQuizPromiseRef.current;
      }

      const createPromise = (async () => {
        const created = await api.createQuiz({
          title: `Live Screen Study · ${new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}`,
          subject: 'General',
          isShared: settings.autoShareQuizzes,
          sourceSummary: 'Screen Cast · AI Finder',
        });
        upsertQuizInState(created.quiz);
        setStats(created.stats);
        setActiveQuizId(created.quiz.id);
        captureTargetQuizIdRef.current = created.quiz.id;
        setCaptureTargetQuizId(created.quiz.id);
        finderExtractedCountRef.current = 0;
        setFinderExtractedCount(0);
        syncActiveQuizContextToNativeOverlay(created.quiz);
        void pushQuizToCloud(created.quiz, false);
        return created.quiz.id;
      })();

      creatingScreenQuizPromiseRef.current = createPromise;
      try {
        return await createPromise;
      } finally {
        if (creatingScreenQuizPromiseRef.current === createPromise) {
          creatingScreenQuizPromiseRef.current = null;
        }
      }
    },
    [
      pushQuizToCloud,
      settings.autoShareQuizzes,
      syncActiveQuizContextToNativeOverlay,
      upsertQuizInState,
    ]
  );

  // Save current active quiz (even if < 200 Qs) and immediately switch all future orb scans to a brand-new quiz
  const switchToNextSessionQuiz = useCallback(
    async (notifyNativeOverlay: boolean) => {
      const prevId = captureTargetQuizIdRef.current;
      const prevQuiz = prevId ? quizzesRef.current.find((q) => q.id === prevId) : null;
      if (prevQuiz && prevQuiz.questions.length > 0) {
        void pushQuizToCloud(prevQuiz, true);
      }

      lastScreenFingerprintRef.current = null;
      finderExtractedCountRef.current = 0;
      setFinderExtractedCount(0);

      try {
        const nextId = await ensureScreenStudyQuiz(undefined, true);
        const nextQuiz = quizzesRef.current.find((q) => q.id === nextId);
        if (notifyNativeOverlay && isNativeAndroidOverlayAvailable()) {
          if (nextQuiz) {
            syncActiveQuizContextToNativeOverlay(nextQuiz);
          } else {
            await nativeFloatingOverlay
              .updateStatus({
                apiBaseUrl: getActiveApiBaseUrl(),
                quizId: nextId,
                quizTitle: 'Live Screen Study',
                quizSubject: 'General',
                questionsPerCapture: Math.min(4, settings.questionsPerCapture),
                extractedCount: 0,
                existingQuestionsJson: '[]',
              })
              .catch(() => {});
          }
        }
        pushNotification(
          'Started Next Quiz',
          prevQuiz && prevQuiz.questions.length > 0
            ? `Saved "${prevQuiz.title}" (${prevQuiz.questions.length} Qs). New slides will go into your new quiz.`
            : 'Ready — upcoming slides will be saved into your new quiz.',
          {
            quizId: nextId,
            category: 'quiz',
            sendSystemAlert: true,
          }
        );
      } catch (err) {
        setCaptureError(
          err instanceof Error ? err.message : 'Could not start next quiz right now.'
        );
      }
    },
    [
      ensureScreenStudyQuiz,
      pushNotification,
      pushQuizToCloud,
      settings.questionsPerCapture,
      syncActiveQuizContextToNativeOverlay,
    ]
  );

  const stopScreenCapture = useCallback((keepOrbVisible = false) => {
    if (firstAutoStartTimerRef.current !== null) {
      window.clearTimeout(firstAutoStartTimerRef.current);
      firstAutoStartTimerRef.current = null;
    }
    hasEverStartedRecordingRef.current = false;
    if (screenTimerRef.current !== null) {
      window.clearInterval(screenTimerRef.current);
      screenTimerRef.current = null;
    }
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    if (isNativeAndroidOverlayAvailable()) {
      void nativeFloatingOverlay.stopOverlaySession().catch(() => {
        // ignore if already stopped
      });
    }
    lastScreenFingerprintRef.current = null;
    isAutoExtractingRef.current = false;
    isScreenScanPausedRef.current = false;
    setIsScreenScanPaused(false);
    setIsCapturingScreen(false);
    if (!keepOrbVisible) {
      setOrbVisible(false);
      captureTargetQuizIdRef.current = null;
      setCaptureTargetQuizId(null);
    }
  }, []);

  const snapCurrentScreenFrame = useCallback(
    async (explicitQuizId?: string, force = false) => {
      const video = screenVideoRef.current;
      if (!video) return;
      if (!force && isScreenScanPausedRef.current) return;
      if (isAutoExtractingRef.current) return;

      // Minimum 5-second cadence (4.5s guard prevents skipping due to minor timer jitter)
      const nowMs = Date.now();
      if (!force && nowMs - lastAutoScreenCaptureAtRef.current < 4500) {
        return;
      }

      const frame = captureFrameFromVideoElement(
        video,
        `Auto Screen Scan #${frameCounterRef.current + 1}`
      );
      if (!frame) return;

      // Lightweight client-side pixel-difference / visual hash check: silently skip unchanged frames
      if (!force && settings.autoDetectChangesOnly) {
        const changeScore = computeFrameChangeScore(
          lastScreenFingerprintRef.current,
          frame.fingerprint
        );
        if (changeScore < 0.045) {
          setFinderSkippedUnchanged((c) => c + 1);
          return;
        }
      }

      const targetId = await ensureScreenStudyQuiz(explicitQuizId);
      if (!targetId) return;

      frameCounterRef.current += 1;
      const nowTime = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const label = `Auto Screen Scan #${frameCounterRef.current} (${nowTime})`;

      lastAutoScreenCaptureAtRef.current = nowMs;
      lastScreenFingerprintRef.current = frame.fingerprint ?? null;
      setLastCapturedPreview(frame.previewUrl);

      isAutoExtractingRef.current = true;
      try {
        const currentSnapshot = quizzesRef.current.find((q) => q.id === targetId);
        const remainingCapacity = Math.max(
          1,
          MAX_SESSION_QUIZ_QUESTIONS - (currentSnapshot?.questions.length ?? 0)
        );
        await handleEnqueueExtraction({
          quizId: targetId,
          sourceType: 'screen',
          sourceLabel: label,
          images: [{ ...frame, label }],
          questionCount: Math.min(4, settings.questionsPerCapture, remainingCapacity),
          manual: false,
        });
      } finally {
        isAutoExtractingRef.current = false;
        // Release processed slide image from memory immediately to keep app light
        setLastCapturedPreview(null);
      }
    },
    [
      ensureScreenStudyQuiz,
      handleEnqueueExtraction,
      settings.autoDetectChangesOnly,
      settings.questionsPerCapture,
    ]
  );

  // Keep browser auto-scan interval cleanly synced with pause/resume & Settings cooldown (min 5s)
  useEffect(() => {
    if (!isCapturingScreen || isNativeAndroidOverlayAvailable()) return;
    if (!screenStreamRef.current || !screenVideoRef.current) return;

    if (screenTimerRef.current !== null) {
      window.clearInterval(screenTimerRef.current);
      screenTimerRef.current = null;
    }

    if (isScreenScanPaused) return;

    const intervalMs = Math.max(5, settings.captureIntervalSec) * 1000;
    screenTimerRef.current = window.setInterval(() => {
      void snapCurrentScreenFrame(undefined, false);
    }, intervalMs);

    return () => {
      if (screenTimerRef.current !== null) {
        window.clearInterval(screenTimerRef.current);
        screenTimerRef.current = null;
      }
    };
  }, [isCapturingScreen, isScreenScanPaused, settings.captureIntervalSec, snapCurrentScreenFrame]);

  // Process a single frame captured automatically by native Android MediaProjection overlay
  const processSingleNativeFrame = useCallback(
    async (frame: NativeCapturedFrame) => {
      if (!frame?.frameId || !frame?.base64) return;
      if (processingNativeFrameIdsRef.current.has(frame.frameId)) return;
      processingNativeFrameIdsRef.current.add(frame.frameId);

      try {
        const targetId = await ensureScreenStudyQuiz();
        const timeStr = new Date(frame.timestamp || Date.now()).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        const label = `YouTube Auto-Scan (${timeStr})`;
        setLastCapturedPreview(`data:image/jpeg;base64,${frame.base64}`);

        const targetQuizSnapshot = quizzesRef.current.find((q) => q.id === targetId);
        const remainingCapacity = Math.max(
          1,
          MAX_SESSION_QUIZ_QUESTIONS - (targetQuizSnapshot?.questions.length ?? 0)
        );
        const res = await api.extractQuestions(targetId, {
          sourceType: 'screen',
          sourceLabel: label,
          questionCount: Math.min(4, settings.questionsPerCapture, remainingCapacity),
          manual: false,
          quizTitle: targetQuizSnapshot?.title ?? 'Live Screen Study',
          quizSubject: targetQuizSnapshot?.subject ?? 'General',
          existingQuestions: targetQuizSnapshot?.questions.map(
            (q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`
          ),
          images: [{ mimeType: 'image/jpeg', data: frame.base64, label }],
        });

        upsertQuizInState(res.quiz);
        setStats(res.stats);
        setCaptureError(null);
        void pushQuizToCloud(res.quiz, true);

        const prevNativeCount = targetQuizSnapshot?.questions.length ?? 0;
        const activeQuizCount = res.quiz.questions.length;
        finderExtractedCountRef.current = activeQuizCount;
        setFinderExtractedCount(activeQuizCount);

        // Send real milestone OS notifications when a background Floating Orb quiz hits 50 Qs (shared) or 200 Qs (full)
        if (
          prevNativeCount < MIN_SHARED_QUIZ_QUESTIONS &&
          activeQuizCount >= MIN_SHARED_QUIZ_QUESTIONS &&
          res.quiz.isShared
        ) {
          pushNotification(
            `Shared to Others' Quizzes · ${activeQuizCount} Qs`,
            `"${res.quiz.title}" reached ${MIN_SHARED_QUIZ_QUESTIONS}+ questions and is now live in Others' Quizzes.`,
            {
              quizId: res.quiz.id,
              category: 'community',
              sendSystemAlert: true,
              dedupKey: `shared50-${res.quiz.id}`,
            }
          );
        }
        if (
          prevNativeCount < MAX_SESSION_QUIZ_QUESTIONS &&
          activeQuizCount >= MAX_SESSION_QUIZ_QUESTIONS
        ) {
          pushNotification(
            `Quiz Full (${MAX_SESSION_QUIZ_QUESTIONS} Qs Saved)`,
            `"${res.quiz.title}" reached ${MAX_SESSION_QUIZ_QUESTIONS} questions. Next slides will start a new quiz automatically.`,
            {
              quizId: res.quiz.id,
              category: 'quiz',
              sendSystemAlert: true,
              dedupKey: `full200-${res.quiz.id}`,
            }
          );
        }

        // Immediately delete the processed slide from disk & memory to keep device load low
        setPendingNativeFrames((prev) => prev.filter((f) => f.frameId !== frame.frameId));
        setLastCapturedPreview(null);

        if (isNativeAndroidOverlayAvailable()) {
          await nativeFloatingOverlay.ackFrame(frame.frameId).catch(() => {});
          syncActiveQuizContextToNativeOverlay(res.quiz);
        }
      } catch (err) {
        // Keep unextracted slide queued (capped to latest 8 slides on disk so storage never bloats)
        setPendingNativeFrames((prev) => {
          if (prev.some((f) => f.frameId === frame.frameId)) return prev;
          const next = [...prev, frame];
          return next.slice(-8);
        });
        const msg = err instanceof Error ? err.message : 'Could not extract slide yet.';
        setCaptureError(msg);
      } finally {
        processingNativeFrameIdsRef.current.delete(frame.frameId);
      }
    },
    [
      ensureScreenStudyQuiz,
      pushNotification,
      pushQuizToCloud,
      settings.questionsPerCapture,
      syncActiveQuizContextToNativeOverlay,
      upsertQuizInState,
    ]
  );

  // Strict sequential queue for native frames so Frame N+1 ALWAYS sees Frame N's newly saved questions (zero race duplicates!)
  const enqueueNativeCapturedFrame = useCallback(
    (frame: NativeCapturedFrame) => {
      if (!frame?.frameId || !frame?.base64) return;
      if (
        processingNativeFrameIdsRef.current.has(frame.frameId) ||
        nativeFrameQueueRef.current.some((f) => f.frameId === frame.frameId)
      ) {
        return;
      }
      nativeFrameQueueRef.current.push(frame);
      if (isDrainingNativeQueueRef.current) return;

      isDrainingNativeQueueRef.current = true;
      void (async () => {
        try {
          while (nativeFrameQueueRef.current.length > 0) {
            const next = nativeFrameQueueRef.current.shift();
            if (next) {
              await processSingleNativeFrame(next);
            }
          }
        } finally {
          isDrainingNativeQueueRef.current = false;
        }
      })();
    },
    [processSingleNativeFrame]
  );

  useEffect(() => {
    pendingNativeFramesRef.current = pendingNativeFrames;
    if (pendingNativeFrames.length === 0) {
      retryAttemptCountRef.current = 0;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    }
  }, [pendingNativeFrames]);

  const drainNativePendingFrames = useCallback(
    async (forceManual = false) => {
      if (forceManual) {
        retryAttemptCountRef.current = 0;
        if (retryTimerRef.current) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        setCaptureError(null);
      }

      const mergedMap = new Map<string, NativeCapturedFrame>();
      for (const f of pendingNativeFramesRef.current) {
        if (f?.frameId && f?.base64) mergedMap.set(f.frameId, f);
      }

      if (isNativeAndroidOverlayAvailable()) {
        try {
          const diskFrames = await nativeFloatingOverlay.getPendingFrames();
          for (const f of diskFrames) {
            if (f?.frameId && f?.base64) mergedMap.set(f.frameId, f);
          }
        } catch {
          // Fallback to in-memory frames
        }
      }

      const framesToProcess = Array.from(mergedMap.values());
      setPendingNativeFrames(framesToProcess);
      if (framesToProcess.length === 0) return;

      // On manual 1-tap retry, clear any stale stuck queue flag immediately
      if (forceManual && nativeFrameQueueRef.current.length === 0) {
        isDrainingNativeQueueRef.current = false;
        processingNativeFrameIdsRef.current.clear();
      }

      setIsRetryingPendingSlides(true);
      try {
        for (const frame of framesToProcess) {
          enqueueNativeCapturedFrame(frame);
        }
        const waitStart = Date.now();
        while (isDrainingNativeQueueRef.current && Date.now() - waitStart < 25_000) {
          await new Promise((r) => setTimeout(r, 250));
        }
      } finally {
        setIsRetryingPendingSlides(false);
      }
    },
    [enqueueNativeCapturedFrame]
  );

  // Automatic background exponential-backoff retry (3s -> 6s -> 12s -> 20s) + instant online recovery
  useEffect(() => {
    if (pendingNativeFrames.length === 0) return;

    const scheduleNextAutoRetry = () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const attempt = retryAttemptCountRef.current;
      const delayMs = Math.min(20_000, 3_000 * Math.pow(2, Math.min(attempt, 3)));
      retryTimerRef.current = window.setTimeout(() => {
        retryAttemptCountRef.current += 1;
        void drainNativePendingFrames(false);
      }, delayMs);
    };

    scheduleNextAutoRetry();

    const handleBackOnline = () => {
      retryAttemptCountRef.current = 0;
      void drainNativePendingFrames(true);
    };

    window.addEventListener('online', handleBackOnline);
    return () => {
      window.removeEventListener('online', handleBackOnline);
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [pendingNativeFrames.length, drainNativePendingFrames]);

  // 5-Minute Stale 0-Question Empty Quiz Auto-Delete Sweep
  useEffect(() => {
    const EMPTY_QUIZ_TTL_MS = 5 * 60 * 1000;
    const cleanupStaleEmptyQuizzes = () => {
      const now = Date.now();
      const hasPendingExtraction =
        isCapturingScreen ||
        pendingNativeFramesRef.current.length > 0 ||
        isDrainingNativeQueueRef.current;

      const staleIds = quizzesRef.current
        .filter((q) => {
          if (q.isCommunity || q.isWeakPractice) return false;
          if (Array.isArray(q.questions) && q.questions.length > 0) return false;
          if (hasPendingExtraction && q.id === captureTargetQuizIdRef.current) return false;
          const createdMs = Date.parse(q.createdAt || q.updatedAt || '');
          if (!Number.isFinite(createdMs)) return true;
          return now - createdMs >= EMPTY_QUIZ_TTL_MS;
        })
        .map((q) => q.id);

      if (staleIds.length === 0) return;

      const staleSet = new Set(staleIds);
      setQuizzes((prev) => prev.filter((q) => !staleSet.has(q.id)));
      for (const id of staleIds) {
        void api.deleteQuiz(id).catch(() => {});
      }
    };

    cleanupStaleEmptyQuizzes();
    const interval = window.setInterval(cleanupStaleEmptyQuizzes, 60_000);
    return () => window.clearInterval(interval);
  }, [isCapturingScreen]);

  // Apply quizzes that FloatingOverlayService already extracted LIVE in the background while YouTube was fullscreen
  const applyNativeSyncedQuiz = useCallback(
    (quizJson: string, _addedCount?: number, frameId?: string) => {
      if (!quizJson) return;
      try {
        const parsedQuiz = JSON.parse(quizJson) as QuizFile;
        if (
          !parsedQuiz ||
          typeof parsedQuiz.id !== 'string' ||
          !Array.isArray(parsedQuiz.questions)
        ) {
          return;
        }

        const prevQuiz = quizzesRef.current.find((q) => q.id === parsedQuiz.id);
        const prevCount = prevQuiz?.questions.length ?? 0;
        const activeQuizCount = parsedQuiz.questions.length;

        upsertQuizInState(parsedQuiz);
        syncServerSnapshotToLocal({ quizzes: [parsedQuiz] });
        setCaptureError(null);
        captureTargetQuizIdRef.current = parsedQuiz.id;
        setCaptureTargetQuizId(parsedQuiz.id);
        finderExtractedCountRef.current = activeQuizCount;
        setFinderExtractedCount(activeQuizCount);

        if (frameId) {
          setPendingNativeFrames((prev) => prev.filter((f) => f.frameId !== frameId));
        }

        void pushQuizToCloud(parsedQuiz, true);

        if (
          prevCount < MIN_SHARED_QUIZ_QUESTIONS &&
          activeQuizCount >= MIN_SHARED_QUIZ_QUESTIONS &&
          parsedQuiz.isShared
        ) {
          pushNotification(
            `Shared to Others' Quizzes · ${activeQuizCount} Qs`,
            `"${parsedQuiz.title}" reached ${MIN_SHARED_QUIZ_QUESTIONS}+ questions and is now live in Others' Quizzes.`,
            {
              quizId: parsedQuiz.id,
              category: 'community',
              sendSystemAlert: true,
              dedupKey: `shared50-${parsedQuiz.id}`,
            }
          );
        }
        if (
          prevCount < MAX_SESSION_QUIZ_QUESTIONS &&
          activeQuizCount >= MAX_SESSION_QUIZ_QUESTIONS
        ) {
          pushNotification(
            `Quiz Full (${MAX_SESSION_QUIZ_QUESTIONS} Qs Saved)`,
            `"${parsedQuiz.title}" reached ${MAX_SESSION_QUIZ_QUESTIONS} questions. Next slides will start a new quiz automatically.`,
            {
              quizId: parsedQuiz.id,
              category: 'quiz',
              sendSystemAlert: true,
              dedupKey: `full200-${parsedQuiz.id}`,
            }
          );
        }
      } catch {
        // ignore malformed JSON
      }
    },
    [pushNotification, pushQuizToCloud, upsertQuizInState]
  );

  // Subscribe to Native Android FloatingOverlay events, live-extracted quiz syncs, and resume auto-draining
  useEffect(() => {
    if (!isNativeAndroidOverlayAvailable()) return;
    let active = true;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const syncNativeBackgroundResults = async () => {
      if (!isMobileGoogleAuthInProgress()) {
        try {
          const pendingAuthUrl = await nativeFloatingOverlay.getPendingAuthRedirect();
          if (active && pendingAuthUrl) {
            void completeGoogleAuthCallbackUrl(pendingAuthUrl).catch(() => {});
          }
        } catch {
          // ignore if no pending auth redirect
        }
      }

      try {
        const syncedQuizzes = await nativeFloatingOverlay.consumeSyncedQuizzes();
        if (active && syncedQuizzes.length > 0) {
          for (const rawQuizJson of syncedQuizzes) {
            applyNativeSyncedQuiz(rawQuizJson);
          }
        }
      } catch {
        // ignore cleanly
      }

      try {
        const perm = await nativeFloatingOverlay.checkPermissions();
        if (!active) return;
        setNativeOverlayGranted(perm.overlayGranted);
        setIsCapturingScreen(perm.running);
        setIsScreenScanPaused(!perm.autoScanEnabled);
        setNativeCapturedSlidesCount(perm.capturedCount);
        setFinderSkippedUnchanged(perm.skippedCount);
        if (perm.pendingCount > 0) {
          void drainNativePendingFrames();
        } else {
          setPendingNativeFrames([]);
        }
      } catch {
        // ignore if plugin unavailable
      }
    };

    const initNativeOverlayBridge = async () => {
      await syncNativeBackgroundResults();

      try {
        const syncedSub = await nativeFloatingOverlay.onNativeQuizSynced((payload) => {
          if (!active) return;
          applyNativeSyncedQuiz(payload.quizJson, payload.addedCount, payload.frameId);
        });
        handles.push(syncedSub);

        const frameSub = await nativeFloatingOverlay.onFrameCaptured((frame) => {
          if (!active) return;
          if (typeof frame.capturedCount === 'number') {
            setNativeCapturedSlidesCount(frame.capturedCount);
          }
          if (typeof frame.skippedCount === 'number') {
            setFinderSkippedUnchanged(frame.skippedCount);
          }
          enqueueNativeCapturedFrame(frame);
        });
        handles.push(frameSub);

        const stateSub = await nativeFloatingOverlay.onStateChanged((st) => {
          if (!active) return;
          setIsCapturingScreen(st.running);
          setIsScreenScanPaused(!st.autoScanEnabled);
          setNativeCapturedSlidesCount(st.capturedCount);
          setFinderSkippedUnchanged(st.skippedCount);
          if (!st.running) {
            setOrbVisible(false);
          }
        });
        handles.push(stateSub);

        const nextQuizSub = await nativeFloatingOverlay.onNextQuizRequested(() => {
          if (!active) return;
          void switchToNextSessionQuiz(true);
        });
        handles.push(nextQuizSub);
      } catch {
        // ignore listener registration failure
      }
    };

    void initNativeOverlayBridge();

    const handleReturnToApp = () => {
      if (document.visibilityState === 'hidden') return;
      void syncNativeBackgroundResults();
    };

    window.addEventListener('focus', handleReturnToApp);
    document.addEventListener('visibilitychange', handleReturnToApp);

    return () => {
      active = false;
      window.removeEventListener('focus', handleReturnToApp);
      document.removeEventListener('visibilitychange', handleReturnToApp);
      handles.forEach((h) => void h.remove().catch(() => {}));
    };
  }, [
    applyNativeSyncedQuiz,
    drainNativePendingFrames,
    enqueueNativeCapturedFrame,
    switchToNextSessionQuiz,
  ]);

  const handleRequestNativeOverlayPermission = useCallback(async () => {
    if (!isNativeAndroidOverlayAvailable()) return;
    setCaptureError(null);
    try {
      const res = await nativeFloatingOverlay.requestOverlayPermission();
      setNativeOverlayGranted(res.overlayGranted);
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Could not open Android Overlay settings.'
      );
    }
  }, []);

  const startNativeOverlaySession = useCallback(async () => {
    if (!isNativeAndroidOverlayAvailable()) return;
    setCaptureError(null);
    try {
      const perm = await nativeFloatingOverlay.checkPermissions();
      setNativeOverlayGranted(perm.overlayGranted);
      if (!perm.overlayGranted) {
        setFinderPermissionOpen(true);
        return;
      }
      if (!perm.notificationGranted) {
        await nativeFloatingOverlay.requestNotificationPermission().catch(() => {});
      }

      const targetId = await ensureScreenStudyQuiz();
      const targetQuiz = quizzesRef.current.find((q) => q.id === targetId);
      const initialCount = targetQuiz?.questions.length ?? 0;
      const existingSummary = (targetQuiz?.questions ?? [])
        .slice(-200)
        .map((q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`);

      finderExtractedCountRef.current = initialCount;
      setFinderExtractedCount(initialCount);
      setFinderSkippedUnchanged(0);
      setNativeCapturedSlidesCount(0);

      // Start PAUSED on launch; user taps orb to start OR it auto-starts ONCE after 1 minute.
      // Pass backend API URL + active quiz metadata so native Java extracts slides LIVE in background
      // and deletes each processed slide automatically even while YouTube is fullscreen!
      await nativeFloatingOverlay.startOverlaySession({
        intervalSec: Math.max(5, settings.captureIntervalSec),
        idleTimeoutSec: settings.orbIdleTimeoutSec,
        idleOpacity: settings.orbIdleOpacity,
        autoDetectChangesOnly: settings.autoDetectChangesOnly,
        autoScanEnabled: false,
        orbSize: settings.orbSize,
        apiBaseUrl: getActiveApiBaseUrl(),
        quizId: targetId,
        quizTitle: targetQuiz?.title ?? 'Live Screen Study',
        quizSubject: targetQuiz?.subject ?? 'General',
        questionsPerCapture: Math.min(4, settings.questionsPerCapture),
        extractedCount: initialCount,
        existingQuestionsJson: JSON.stringify(existingSummary),
      });

      window.localStorage.setItem(FINDER_PERMISSION_GRANTED_KEY, '1');
      isScreenScanPausedRef.current = true;
      setIsCapturingScreen(true);
      setIsScreenScanPaused(true);
      setOrbVisible(false);
      setFinderPermissionOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not start Floating Ball.';
      if (!msg.toLowerCase().includes('cancel')) {
        setCaptureError(msg);
      }
      setFinderPermissionOpen(true);
    }
  }, [
    ensureScreenStudyQuiz,
    settings.autoDetectChangesOnly,
    settings.captureIntervalSec,
    settings.orbIdleOpacity,
    settings.orbIdleTimeoutSec,
    settings.orbSize,
    settings.questionsPerCapture,
  ]);

  const startScreenCapture = useCallback(
    async (_intervalSec: number, quizIdOverride?: string) => {
      setCaptureError(null);

      // On installed Android APK, launch real native MediaProjection + SYSTEM_ALERT_WINDOW auto-scan
      if (isNativeAndroidOverlayAvailable()) {
        await startNativeOverlaySession();
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        setCaptureError(null);
        setFinderPermissionOpen(true);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 5, max: 15 } },
          audio: false,
        });

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();

        const targetId = await ensureScreenStudyQuiz(quizIdOverride);
        const initialCount =
          quizzesRef.current.find((q) => q.id === targetId)?.questions.length ?? 0;

        screenStreamRef.current = stream;
        screenVideoRef.current = video;
        frameCounterRef.current = 0;
        lastScreenFingerprintRef.current = null;
        lastAutoScreenCaptureAtRef.current = 0;
        isAutoExtractingRef.current = false;
        // Start PAUSED on launch; user taps orb to start OR first-time-only 1-minute auto-start kicks in
        isScreenScanPausedRef.current = true;
        hasEverStartedRecordingRef.current = false;
        finderExtractedCountRef.current = initialCount;

        setFinderExtractedCount(initialCount);
        setFinderSkippedUnchanged(0);
        setIsScreenScanPaused(true);
        setIsCapturingScreen(true);
        setOrbVisible(true);
        setFinderPermissionOpen(false);
        window.localStorage.setItem(FINDER_PERMISSION_GRANTED_KEY, '1');

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            stopScreenCapture(false);
          };
        }

        // First-time-only 1-minute auto-start safety net (cancelled forever once recording starts once)
        if (firstAutoStartTimerRef.current !== null) {
          window.clearTimeout(firstAutoStartTimerRef.current);
        }
        firstAutoStartTimerRef.current = window.setTimeout(() => {
          firstAutoStartTimerRef.current = null;
          if (
            screenStreamRef.current &&
            !hasEverStartedRecordingRef.current &&
            isScreenScanPausedRef.current
          ) {
            hasEverStartedRecordingRef.current = true;
            isScreenScanPausedRef.current = false;
            setIsScreenScanPaused(false);
            void snapCurrentScreenFrame(undefined, false);
          }
        }, 60_000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('cancel') || msg.toLowerCase().includes('denied')) {
          setCaptureError(
            'Screen capture permission was cancelled. Grant permission once to enable automatic continuous scanning.'
          );
        } else {
          setCaptureError(
            'Could not start browser screen sharing here. You can still use Camera Auto-Scan or Add Photos.'
          );
        }
        setFinderPermissionOpen(true);
      }
    },
    [ensureScreenStudyQuiz, snapCurrentScreenFrame, startNativeOverlaySession, stopScreenCapture]
  );

  // Single tap on central + button: launches Floating Orb in PAUSED mode (tap orb to start or auto-starts once after 1m)
  const launchFinderWithoutRepeatPrompt = useCallback(() => {
    if (isNativeAndroidOverlayAvailable()) {
      void nativeFloatingOverlay
        .checkPermissions()
        .then((perm) => {
          setNativeOverlayGranted(perm.overlayGranted);
          if (perm.overlayGranted) {
            void startNativeOverlaySession();
          } else {
            setFinderPermissionOpen(true);
          }
        })
        .catch(() => setFinderPermissionOpen(true));
      return;
    }

    const canCaptureScreen =
      !isNativeCapacitorApp() && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

    if (!canCaptureScreen) {
      // Honest mobile browser boundary: show capability modal with Camera Auto-Scan & Add Photos
      setFinderPermissionOpen(true);
      return;
    }

    // Desktop browser: request screen-capture permission once and launch orb in paused state
    void startScreenCapture(settings.captureIntervalSec);
  }, [settings.captureIntervalSec, startNativeOverlaySession, startScreenCapture]);

  // Triggered by the central glowing Plus (+) button in BottomNav
  const handleCentralPlusButton = () => {
    setCaptureError(null);
    if (isCapturingScreen) {
      if (isNativeAndroidOverlayAvailable()) {
        setFinderPermissionOpen(true);
      } else {
        stopScreenCapture(false);
      }
      return;
    }
    launchFinderWithoutRepeatPrompt();
  };

  // Toggle Pause / Resume recording (first-time 1-min auto-start is cancelled forever once recording starts once)
  const handleToggleOrbActive = () => {
    if (!isCapturingScreen) {
      launchFinderWithoutRepeatPrompt();
      return;
    }
    const nextPaused = !isScreenScanPaused;
    isScreenScanPausedRef.current = nextPaused;
    setIsScreenScanPaused(nextPaused);

    if (!nextPaused) {
      hasEverStartedRecordingRef.current = true;
      if (firstAutoStartTimerRef.current !== null) {
        window.clearTimeout(firstAutoStartTimerRef.current);
        firstAutoStartTimerRef.current = null;
      }
      if (!isNativeAndroidOverlayAvailable() && screenStreamRef.current) {
        window.setTimeout(() => {
          if (screenStreamRef.current && !isScreenScanPausedRef.current) {
            void snapCurrentScreenFrame(undefined, false);
          }
        }, 1200);
      }
    }

    if (isNativeAndroidOverlayAvailable()) {
      void nativeFloatingOverlay.setAutoScan(!nextPaused).catch(() => {});
    }
  };

  const handleStartNextQuizFromUi = () => {
    if (isNativeAndroidOverlayAvailable() && isCapturingScreen) {
      void nativeFloatingOverlay.nextQuiz().catch(() => {
        void switchToNextSessionQuiz(false);
      });
      return;
    }
    void switchToNextSessionQuiz(false);
  };

  const handleMinimizeToStudyApp = useCallback(async () => {
    if (!isNativeAndroidOverlayAvailable()) return;
    try {
      await nativeFloatingOverlay.minimizeApp();
    } catch {
      // ignore
    }
  }, []);

  const handleClearPendingSlides = useCallback(async () => {
    setPendingNativeFrames([]);
    if (isNativeAndroidOverlayAvailable()) {
      await nativeFloatingOverlay.clearPendingFrames().catch(() => {});
    }
  }, []);

  const handleNewSession = () => {
    switchTab('capture', () => {
      setActiveChallenge(null);
      setEphemeralWeakQuiz(null);
      setActiveQuizId(null);
      setCaptureError(null);
    });
  };

  // Direct Quiz Launch: clicking any saved quiz file opens CBT / Exam Quiz directly
  const handleSelectQuiz = (quizId: string) => {
    const chosen = mergedQuizzes.find((q) => q.id === quizId);
    const nextTab: WorkspaceTab = chosen && chosen.questions.length > 0 ? 'quiz' : 'capture';
    switchTab(nextTab, () => {
      setActiveChallenge(null);
      setEphemeralWeakQuiz(null);
      setActiveQuizId(quizId);
    });
  };

  const handleOpenFriendChallenge = (challenge: FriendChallenge) => {
    switchTab('quiz', () => {
      setActiveChallenge(challenge);
      setEphemeralWeakQuiz(challenge.quiz);
    });
  };

  const handleCreateOrUpdateSession = async (input: {
    title: string;
    subject: string;
    sourceSummary?: string;
  }): Promise<QuizFile> => {
    if (activeQuiz && !activeQuiz.isCommunity) {
      const res = await api.updateQuiz(activeQuiz.id, {
        title: input.title,
        subject: input.subject,
      });
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      void pushQuizToCloud(res.quiz, false);
      return res.quiz;
    }
    const res = await api.createQuiz({
      title: input.title,
      subject: input.subject,
      isShared: settings.autoShareQuizzes,
      sourceSummary: input.sourceSummary ?? 'Study Session',
    });
    upsertQuizInState(res.quiz);
    setStats(res.stats);
    setActiveQuizId(res.quiz.id);
    void pushQuizToCloud(res.quiz, false);
    return res.quiz;
  };

  const handleRenameQuiz = async (quizId: string, newTitle: string) => {
    const existing = mergedQuizzes.find((q) => q.id === quizId);
    try {
      const res = await api.updateQuiz(quizId, { title: newTitle });
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      void pushQuizToCloud(res.quiz, false);
    } catch {
      if (existing && isCloudAuthenticated && firebaseUser) {
        const updated = { ...existing, title: newTitle, updatedAt: new Date().toISOString() };
        setCloudMyQuizzes((prev) => prev.map((q) => (q.id === quizId ? updated : q)));
        void pushQuizToCloud(updated, false);
      }
    }
  };

  const handleTogglePinQuiz = async (quizId: string, pinned: boolean) => {
    const existing = mergedQuizzes.find((q) => q.id === quizId);
    try {
      const res = await api.updateQuiz(quizId, { pinned });
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      void pushQuizToCloud(res.quiz, false);
    } catch {
      if (existing && isCloudAuthenticated && firebaseUser) {
        const updated = { ...existing, pinned, updatedAt: new Date().toISOString() };
        setCloudMyQuizzes((prev) => prev.map((q) => (q.id === quizId ? updated : q)));
        void pushQuizToCloud(updated, false);
      }
    }
  };

  const handleToggleShareQuiz = async (quizId: string, isShared: boolean) => {
    const existing = mergedQuizzes.find((q) => q.id === quizId);
    if (isShared && existing && existing.questions.length < MIN_SHARED_QUIZ_QUESTIONS) {
      pushNotification(
        `Minimum ${MIN_SHARED_QUIZ_QUESTIONS} Questions Required`,
        `"${existing.title}" has ${existing.questions.length} Qs. Quizzes with fewer than ${MIN_SHARED_QUIZ_QUESTIONS} questions are kept private and not sent to Others' Quizzes.`,
        existing.id
      );
      return;
    }
    let updatedQuiz: QuizFile | null = null;
    try {
      const res = await api.updateQuiz(quizId, { isShared });
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      updatedQuiz = res.quiz;
    } catch {
      if (existing) {
        updatedQuiz = {
          ...existing,
          isShared,
          sharedAt: isShared ? existing.sharedAt || new Date().toISOString() : null,
          updatedAt: new Date().toISOString(),
        };
        setCloudMyQuizzes((prev) => prev.map((q) => (q.id === quizId ? updatedQuiz! : q)));
      }
    }
    if (updatedQuiz) {
      if (isShared) {
        void pushQuizToCloud(updatedQuiz, true);
      } else {
        void api.unpublishServerSharedQuiz(updatedQuiz.contentFingerprint || updatedQuiz.id);
        setServerSharedQuizzes((prev) =>
          prev.filter(
            (q) =>
              q.id !== updatedQuiz!.id &&
              (!updatedQuiz!.contentFingerprint ||
                q.contentFingerprint !== updatedQuiz!.contentFingerprint)
          )
        );
        if (isCloudAuthenticated && firebaseUser) {
          void pushQuizToCloud(updatedQuiz, false);
          void unpublishSharedQuizFromCloud(firebaseUser, updatedQuiz).catch(() => {});
        }
      }
    }
  };

  const handleDeleteQuiz = async (quizId: string) => {
    const existing = mergedQuizzes.find((q) => q.id === quizId);
    try {
      const res = await api.deleteQuiz(quizId);
      setStats(res.stats);
    } catch {
      // Cloud-only quiz may not exist in local JSON
    }
    setQuizzes((prev) => {
      const next = prev.filter((q) => q.id !== quizId);
      if (activeQuizId === quizId) {
        setActiveQuizId(next[0]?.id ?? null);
      }
      return next;
    });
    if (existing && existing.isShared) {
      void api.unpublishServerSharedQuiz(existing.contentFingerprint || existing.id);
      setServerSharedQuizzes((prev) =>
        prev.filter(
          (q) =>
            q.id !== existing.id &&
            (!existing.contentFingerprint || q.contentFingerprint !== existing.contentFingerprint)
        )
      );
    }
    if (isCloudAuthenticated && firebaseUser) {
      setCloudMyQuizzes((prev) => prev.filter((q) => q.id !== quizId));
      void deleteMyQuizFromCloud(firebaseUser, quizId).catch(() => {});
      if (existing && existing.isShared) {
        void unpublishSharedQuizFromCloud(firebaseUser, existing).catch(() => {});
      }
    }
  };

  const handleCloneCommunityQuiz = async (quizId: string) => {
    const localMatch = quizzes.find((q) => q.id === quizId);
    if (localMatch) {
      const res = await api.cloneQuiz(quizId);
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      void pushQuizToCloud(res.quiz, false);
      pushNotification(
        'Quiz Saved to My Quizzes',
        `"${res.quiz.title}" has been copied into your personal library.`,
        res.quiz.id
      );
      return;
    }

    // Clone a cloud or server shared quiz directly into the student's private My Quizzes
    const communitySource =
      cloudSharedQuizzes.find((q) => q.id === quizId) ??
      serverSharedQuizzes.find((q) => q.id === quizId);
    if (!communitySource) return;

    const fp = computeQuizFingerprintId(communitySource);
    const alreadyOwned = mergedQuizzes.find(
      (q) => !q.isCommunity && computeQuizFingerprintId(q) === fp && fp.length > 0
    );
    if (alreadyOwned) {
      pushNotification(
        'Already in My Quizzes',
        `"${alreadyOwned.title}" is already saved in your personal library.`,
        alreadyOwned.id
      );
      return;
    }

    const now = new Date().toISOString();
    const cloned: QuizFile = {
      ...communitySource,
      id: `quiz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${communitySource.title} (My Copy)`,
      pinned: false,
      isCommunity: false,
      isShared: false,
      sharedAt: null,
      contentFingerprint: fp,
      sourceSummary: "Saved from Others' Quizzes",
      authorName: stats?.userName || firebaseUser?.displayName || 'You',
      attemptHistory: [],
      bestScorePercent: null,
      questions: communitySource.questions.map((q, idx) => ({
        ...q,
        id: `q-${Date.now().toString(36)}-${idx}`,
        attempts: 0,
        wrongCount: 0,
        skippedCount: 0,
        lastAnsweredCorrect: null,
        bookmarked: false,
        createdAt: now,
      })),
      createdAt: now,
      updatedAt: now,
    };
    upsertQuizInState(cloned);
    syncServerSnapshotToLocal({ quizzes: [cloned] });
    setStats(localOfflineStore.listQuizzes().stats);
    if (isCloudAuthenticated && firebaseUser) {
      setCloudMyQuizzes((prev) => [cloned, ...prev]);
      void pushQuizToCloud(cloned, false);
    }
    pushNotification(
      'Quiz Saved to My Quizzes',
      `"${cloned.title}" has been saved privately to your library.`,
      cloned.id
    );
  };

  const handleGenerateWeakPracticeQuiz = async (questionIds: string[]) => {
    // Build transient Weak Practice CBT session from merged cloud + local personal quizzes
    const wanted = new Set(questionIds);
    const picked: QuizFile['questions'] = [];
    const seenIds = new Set<string>();
    const subjects = new Set<string>();

    for (const quiz of mergedQuizzes) {
      if (quiz.isCommunity || quiz.isWeakPractice) continue;
      for (const q of quiz.questions) {
        if (wanted.has(q.id) && !seenIds.has(q.id)) {
          seenIds.add(q.id);
          picked.push(q);
          subjects.add(quiz.subject);
        }
      }
    }

    if (picked.length === 0) return;

    const now = new Date().toISOString();
    const transientQuiz: QuizFile = {
      id: `weak-session-${Date.now().toString(36)}`,
      title: `Weak Bank Practice (${picked.length} Qs)`,
      subject: subjects.size === 1 ? Array.from(subjects)[0] : 'Mixed Revision',
      language: 'auto',
      pinned: false,
      captureCount: 0,
      authorName: stats?.userName || 'You',
      isCommunity: false,
      isShared: false,
      sharedAt: null,
      isWeakPractice: true,
      sourceSummary: 'Weak Bank Practice Session',
      questions: picked,
      attemptHistory: [],
      bestScorePercent: null,
      createdAt: now,
      updatedAt: now,
    };

    // Keep Weak Practice transient so it NEVER pollutes My Quizzes or duplicates Weak Bank questions
    switchTab('quiz', () => {
      setEphemeralWeakQuiz(transientQuiz);
    });
    pushNotification(
      'Weak Bank Practice Ready',
      `Practicing ${transientQuiz.questions.length} weak questions — solved ones will clear automatically.`
    );
  };

  const syncQuestionChangeToCloud = useCallback(
    (
      questionId: string,
      updater: (q: QuizFile['questions'][number]) => QuizFile['questions'][number]
    ) => {
      if (!isCloudAuthenticated || !firebaseUser) return;
      const target = mergedQuizzes.find(
        (qz) => !qz.isCommunity && qz.questions.some((q) => q.id === questionId)
      );
      if (!target) return;
      const updatedQuiz: QuizFile = {
        ...target,
        questions: target.questions.map((q) => (q.id === questionId ? updater(q) : q)),
        updatedAt: new Date().toISOString(),
      };
      setCloudMyQuizzes((prev) => prev.map((qz) => (qz.id === updatedQuiz.id ? updatedQuiz : qz)));
      void pushQuizToCloud(updatedQuiz, false);
    },
    [firebaseUser, isCloudAuthenticated, mergedQuizzes, pushQuizToCloud]
  );

  const handleToggleBookmark = async (questionId: string, bookmarked: boolean) => {
    try {
      const res = await api.updateQuestion(questionId, { bookmarked });
      setQuizzes((prev) =>
        prev.map((quiz) =>
          quiz.id === res.quizId
            ? {
                ...quiz,
                questions: quiz.questions.map((q) => (q.id === questionId ? res.question : q)),
              }
            : quiz
        )
      );
      setStats(res.stats);
    } catch {
      // Cloud-only quiz question
    }
    syncQuestionChangeToCloud(questionId, (q) => ({ ...q, bookmarked }));
  };

  const handleRateFlashcard = async (questionId: string, rating: ReviewRating) => {
    try {
      const res = await api.updateQuestion(questionId, { reviewRating: rating });
      setQuizzes((prev) =>
        prev.map((quiz) =>
          quiz.id === res.quizId
            ? {
                ...quiz,
                questions: quiz.questions.map((q) => (q.id === questionId ? res.question : q)),
              }
            : quiz
        )
      );
      setStats(res.stats);
    } catch {
      // Cloud-only quiz question
    }
    syncQuestionChangeToCloud(questionId, (q) => ({
      ...q,
      spacedRepetition: computeSpacedRepetition(q.spacedRepetition, rating),
    }));
  };

  const handleMarkPracticeAnswer = async (questionId: string, answeredCorrect: boolean) => {
    try {
      const res = await api.updateQuestion(questionId, { answeredCorrect });
      setQuizzes((prev) =>
        prev.map((quiz) =>
          quiz.id === res.quizId
            ? {
                ...quiz,
                questions: quiz.questions.map((q) => (q.id === questionId ? res.question : q)),
              }
            : quiz
        )
      );
      setStats(res.stats);
    } catch {
      // Cloud-only quiz question
    }
    syncQuestionChangeToCloud(questionId, (q) => ({
      ...q,
      attempts: q.attempts + 1,
      lastAnsweredCorrect: answeredCorrect,
      skippedCount: answeredCorrect ? 0 : q.skippedCount,
      wrongCount: answeredCorrect ? q.wrongCount : q.wrongCount + 1,
    }));
  };

  const handleDeleteQuestion = async (questionId: string) => {
    const parentQuiz = mergedQuizzes.find(
      (qz) => !qz.isCommunity && qz.questions.some((q) => q.id === questionId)
    );
    try {
      const res = await api.deleteQuestion(questionId);
      setQuizzes((prev) =>
        prev.map((quiz) => ({
          ...quiz,
          questions: quiz.questions.filter((q) => q.id !== questionId),
        }))
      );
      setStats(res.stats);
    } catch {
      // Cloud-only quiz question
    }
    if (parentQuiz && isCloudAuthenticated && firebaseUser) {
      const updatedQuiz: QuizFile = {
        ...parentQuiz,
        questions: parentQuiz.questions.filter((q) => q.id !== questionId),
        updatedAt: new Date().toISOString(),
      };
      setCloudMyQuizzes((prev) => prev.map((qz) => (qz.id === updatedQuiz.id ? updatedQuiz : qz)));
      void pushQuizToCloud(updatedQuiz, false);
    }
  };

  const handlePersistImportantFlags = (
    quizId: string,
    importantIds: string[],
    reasonsById?: Record<string, string>
  ) => {
    const res = api.saveFlashcardImportanceFlags(quizId, importantIds, reasonsById);
    if (res.quiz) {
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      void pushQuizToCloud(res.quiz, false);
      return;
    }
    // Also support cloud-only quizzes in memory
    const target = mergedQuizzes.find((q) => q.id === quizId);
    if (target) {
      const importantSet = new Set(importantIds);
      const updatedQuiz: QuizFile = {
        ...target,
        questions: target.questions.map((q) => ({
          ...q,
          isImportantFlashcard: importantSet.has(q.id),
          ...(reasonsById && reasonsById[q.id] ? { importanceReason: reasonsById[q.id] } : {}),
        })),
        updatedAt: new Date().toISOString(),
      };
      setCloudMyQuizzes((prev) => prev.map((qz) => (qz.id === updatedQuiz.id ? updatedQuiz : qz)));
      void pushQuizToCloud(updatedQuiz, false);
    }
  };

  const handleRecordAttempt = async (payload: {
    mode: 'practice' | 'exam';
    durationSeconds: number;
    answers: Array<{ questionId: string; selectedIndex: number }>;
  }) => {
    if (ephemeralWeakQuiz) {
      const selectedMap: Record<string, number> = {};
      for (const a of payload.answers) selectedMap[a.questionId] = a.selectedIndex;

      if (ephemeralWeakQuiz.isTransientSolve) {
        const evalRes = evaluateCbtQuiz(
          ephemeralWeakQuiz.questions,
          selectedMap,
          ephemeralWeakQuiz.subject
        );
        return {
          id: `att-${Date.now().toString(36)}`,
          mode: payload.mode,
          correctCount: evalRes.correctCount,
          wrongCount: evalRes.wrongCount,
          skippedCount: evalRes.skippedCount,
          totalCount: evalRes.totalCount,
          scorePercent: evalRes.scorePercent,
          accuracyPercent: evalRes.accuracyPercent,
          durationSeconds: Math.max(1, Math.round(payload.durationSeconds)),
          completedAt: new Date().toISOString(),
          topicBreakdown: evalRes.topicBreakdown,
        };
      }

      const wanted = new Set(ephemeralWeakQuiz.questions.map((q) => q.id));

      let backendAttempt: QuizAttemptSummary | null = null;
      let masteredCount = 0;

      try {
        const res = await api.submitWeakPracticeAttempt({
          questionIds: ephemeralWeakQuiz.questions.map((q) => q.id),
          durationSeconds: payload.durationSeconds,
          answers: payload.answers,
        });
        setQuizzes(res.quizzes);
        setStats(res.stats);
        backendAttempt = res.attempt;
        masteredCount = res.masteredCount;
      } catch {
        // Weak questions may come solely from cloud quizzes
      }

      // Also update & sync every touched personal quiz in Firebase Cloud so mastery clears everywhere
      if (isCloudAuthenticated && firebaseUser) {
        const now = new Date().toISOString();
        let cloudMastered = 0;
        const touchedCloud: QuizFile[] = [];
        const updatedAll = mergedQuizzes.map((qz) => {
          if (qz.isCommunity || qz.isWeakPractice) return qz;
          let touched = false;
          const nextQuestions = qz.questions.map((q) => {
            if (!wanted.has(q.id)) return q;
            touched = true;
            const sel = selectedMap[q.id];
            if (sel === undefined) {
              return { ...q, skippedCount: (q.skippedCount ?? 0) + 1 };
            }
            const isCorrect = sel === q.correctIndex;
            if (isCorrect) cloudMastered += 1;
            return {
              ...q,
              attempts: q.attempts + 1,
              lastAnsweredCorrect: isCorrect,
              skippedCount: isCorrect ? 0 : q.skippedCount,
              wrongCount: isCorrect ? q.wrongCount : q.wrongCount + 1,
            };
          });
          if (!touched) return qz;
          const nextQuiz: QuizFile = { ...qz, questions: nextQuestions, updatedAt: now };
          touchedCloud.push(nextQuiz);
          return nextQuiz;
        });

        if (touchedCloud.length > 0) {
          setCloudMyQuizzes(updatedAll.filter((qz) => !qz.isCommunity && !qz.isWeakPractice));
          for (const qz of touchedCloud) {
            void pushQuizToCloud(qz, false);
          }
        }
        if (masteredCount === 0) masteredCount = cloudMastered;
      }

      const evalRes = evaluateCbtQuiz(
        ephemeralWeakQuiz.questions,
        selectedMap,
        ephemeralWeakQuiz.subject
      );
      const finalAttempt: QuizAttemptSummary = backendAttempt ?? {
        id: `att-${Date.now().toString(36)}`,
        mode: 'practice',
        correctCount: evalRes.correctCount,
        wrongCount: evalRes.wrongCount,
        skippedCount: evalRes.skippedCount,
        totalCount: evalRes.totalCount,
        scorePercent: evalRes.scorePercent,
        accuracyPercent: evalRes.accuracyPercent,
        durationSeconds: Math.max(1, Math.round(payload.durationSeconds)),
        completedAt: new Date().toISOString(),
        topicBreakdown: evalRes.topicBreakdown,
      };

      pushNotification(
        `Weak Practice Completed · ${masteredCount} Cleared`,
        masteredCount > 0
          ? `Solved ${masteredCount}/${finalAttempt.totalCount} correctly — removed from Weak Bank!`
          : `Scored ${finalAttempt.correctCount}/${finalAttempt.totalCount} in Weak Bank practice.`,
        {
          actionTab: 'weak',
          category: 'revision',
          sendSystemAlert: true,
        }
      );
      return finalAttempt;
    }

    if (!activeQuiz) return null;

    // Try local backend first; if cloud-only quiz (or community quiz), evaluate & sync cleanly!
    const existsLocally = quizzes.some((q) => q.id === activeQuiz.id);
    if (existsLocally) {
      const res = await api.recordAttempt(activeQuiz.id, payload);
      upsertQuizInState(res.quiz);
      setStats(res.stats);
      // Sync updated attempt history & Weak Bank flags back to cloud (without re-sharing duplicates!)
      void pushQuizToCloud(res.quiz, false);
      pushNotification(
        `Quiz Completed · ${res.attempt.scorePercent}%`,
        `Scored ${res.attempt.correctCount}/${res.attempt.totalCount} in "${res.quiz.title}".`,
        {
          quizId: res.quiz.id,
          category: 'quiz',
          sendSystemAlert: true,
        }
      );
      return res.attempt;
    }

    // Cloud-only quiz attempt evaluation & persistence
    const selectedMap: Record<string, number> = {};
    for (const a of payload.answers) selectedMap[a.questionId] = a.selectedIndex;
    const evaluation = evaluateCbtQuiz(activeQuiz.questions, selectedMap, activeQuiz.subject);
    const now = new Date().toISOString();
    const attempt: QuizAttemptSummary = {
      id: `att-${Date.now().toString(36)}`,
      mode: payload.mode,
      correctCount: evaluation.correctCount,
      wrongCount: evaluation.wrongCount,
      skippedCount: evaluation.skippedCount,
      totalCount: evaluation.totalCount,
      scorePercent: evaluation.scorePercent,
      accuracyPercent: evaluation.accuracyPercent,
      durationSeconds: Math.max(1, Math.round(payload.durationSeconds)),
      completedAt: now,
      topicBreakdown: evaluation.topicBreakdown,
    };

    if (!activeQuiz.isCommunity && isCloudAuthenticated && firebaseUser) {
      const nextQuestions = activeQuiz.questions.map((q) => {
        const sel = selectedMap[q.id];
        if (sel === undefined) {
          return { ...q, skippedCount: (q.skippedCount ?? 0) + 1 };
        }
        const isCorrect = sel === q.correctIndex;
        return {
          ...q,
          attempts: q.attempts + 1,
          lastAnsweredCorrect: isCorrect,
          skippedCount: isCorrect ? 0 : q.skippedCount,
          wrongCount: isCorrect ? q.wrongCount : q.wrongCount + 1,
        };
      });
      const updatedQuiz: QuizFile = {
        ...activeQuiz,
        questions: nextQuestions,
        attemptHistory: [attempt, ...activeQuiz.attemptHistory].slice(0, 50),
        bestScorePercent:
          activeQuiz.bestScorePercent === null
            ? evaluation.scorePercent
            : Math.max(activeQuiz.bestScorePercent, evaluation.scorePercent),
        updatedAt: now,
      };
      setCloudMyQuizzes((prev) => prev.map((q) => (q.id === updatedQuiz.id ? updatedQuiz : q)));
      void pushQuizToCloud(updatedQuiz, false);
    }

    pushNotification(
      `Quiz Completed · ${attempt.scorePercent}%`,
      `Scored ${attempt.correctCount}/${attempt.totalCount} in "${activeQuiz.title}".`,
      {
        quizId: activeQuiz.id,
        category: 'quiz',
        sendSystemAlert: true,
      }
    );
    return attempt;
  };

  const handleDownloadBackup = async () => {
    const data = await api.downloadBackup();
    const jsonText = JSON.stringify(data, null, 2);
    const fileName = `studyquiz-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
    await exportFileCrossPlatform({
      filename: fileName,
      mimeType: 'application/json;charset=utf-8',
      data: jsonText,
      shareTitle: 'StudyQuiz AI Backup',
      shareText: 'StudyQuiz AI study backup JSON',
      saveToDownloads: true,
    });
  };

  // Register Android hardware/gesture Back button bridge (called from MainActivity.java OnBackPressedCallback)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (): 'handled' | 'exit' => {
      if (updateModalOpen) {
        setUpdateModalOpen(false);
        return 'handled';
      }
      if (adminModalOpen) {
        setAdminModalOpen(false);
        return 'handled';
      }
      if (performanceQuizId) {
        setPerformanceQuizId(null);
        return 'handled';
      }
      if (notificationsOpen) {
        setNotificationsOpen(false);
        return 'handled';
      }
      if (mobileSidebarOpen) {
        setMobileSidebarOpen(false);
        return 'handled';
      }
      if (activeTab !== 'home') {
        if (activeTab === 'quiz') {
          setActiveChallenge(null);
          setEphemeralWeakQuiz(null);
          setActiveTab('quizzes');
          return 'handled';
        }
        setActiveTab('home');
        return 'handled';
      }
      if (hinataAssistantOpen) {
        setHinataAssistantOpen(false);
        setHinataAssistantMinimized(true);
        return 'handled';
      }
      return 'exit';
    };
    (window as unknown as { __studyquizHandleAndroidBack?: () => 'handled' | 'exit' }).__studyquizHandleAndroidBack = handler;
    return () => {
      delete (window as unknown as { __studyquizHandleAndroidBack?: () => 'handled' | 'exit' }).__studyquizHandleAndroidBack;
    };
  }, [
    hinataAssistantOpen,
    updateModalOpen,
    adminModalOpen,
    performanceQuizId,
    notificationsOpen,
    mobileSidebarOpen,
    activeTab,
  ]);

  const handleRestoreBackupFile = async (file: File) => {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const res = await api.restoreBackup(parsed);
    setQuizzes(res.quizzes);
    setStats(res.stats);
    if (res.settings) setSettings(res.settings);
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const activeJobsCount = queue.filter(
    (j) => j.status === 'queued' || j.status === 'analyzing'
  ).length;
  const profileDisplayName =
    effectiveStats?.userName?.trim() ||
    firebaseUser?.displayName?.trim() ||
    cachedSession?.displayName?.trim() ||
    'Student';
  const captureQuizObj =
    mergedQuizzes.find((q) => q.id === captureTargetQuizId) ?? activeQuiz ?? null;
  const captureQuizTitle = captureQuizObj?.title ?? null;
  const activeOrbQuestionCount = Math.max(
    finderExtractedCount,
    captureQuizObj?.questions.length ?? 0
  );

  const hasOptimisticOrLiveSession = Boolean(firebaseUser || cachedSession);
  const isChallengeFlowActive = Boolean(
    initialChallengeBootPending ||
      loadingChallengeCode ||
      challengeLoadError ||
      pendingBrowserChallenge ||
      activeChallenge
  );
  const waitingForLocalAuthCheck = !authReady && !cachedSession && !isChallengeFlowActive;

  // Single-mount Studio Intro v2 overlay rendered ONCE at root outside auth/main switches (skipped on direct challenge links)
  const bootSplashOverlay =
    !bootSplashGone && !isChallengeFlowActive ? (
      <StudyQuizLoadingScreen
        fullscreen
        message="Loading StudyQuiz AI..."
        readyToFinish={hasOptimisticOrLiveSession || authReady}
        onFinish={handleBootSplashFinish}
      />
    ) : null;

  // NEVER show Login screen while checking local/Firebase auth state, during a shared Friend Challenge,
  // or inside the Android Device Assistant Smartboard overlay WebView
  const showAuthScreen =
    !shouldBypassAuthForEmbeddedSmartboard() &&
    !isDeviceAssistantPopup() &&
    !isChallengeFlowActive &&
    authReady &&
    !hasOptimisticOrLiveSession &&
    !skippedAuthThisSession;

  const isOverlayAssistant = isDeviceAssistantPopup() || shouldBypassAuthForEmbeddedSmartboard();
  useEffect(() => {
    if (!hasOptimisticOrLiveSession || isOverlayAssistant || isChallengeFlowActive) {
      return;
    }
    let active = true;
    void hydratePersonalGeminiKeyFromDevice().then((key) => {
      if (!active) return;
      if (!key && !isByokSkippedThisSession()) {
        setShowApiKeyGate(true);
      }
    });
    return () => {
      active = false;
    };
  }, [hasOptimisticOrLiveSession, isOverlayAssistant, isChallengeFlowActive]);

  return (
    <>
      {bootSplashOverlay}
      <NeonWaveTouchOverlay
        disabled={activeTab === 'quiz'}
        routeKey={activeTab}
        settings={neonWaveSettings}
      />
      <QuantumTransitionOverlay
        key={quantumRunId}
        active={quantumActive}
        theme={quantumTheme}
        phase={quantumPhase}
        durationMs={QUANTUM_DURATION_MS}
      />
      {firstLaunchPermsOpen && !isChallengeFlowActive && (
        <Suspense fallback={null}>
          <FirstLaunchPermissionsModal
            open={firstLaunchPermsOpen}
            onComplete={() => setFirstLaunchPermsOpen(false)}
          />
        </Suspense>
      )}
      {showApiKeyGate &&
        hasOptimisticOrLiveSession &&
        !showAuthScreen &&
        !firstLaunchPermsOpen &&
        !isChallengeFlowActive &&
        !isOverlayAssistant && (
          <Suspense fallback={null}>
            <ApiKeySetupGateModal
              isOpen={showApiKeyGate}
              onClose={() => setShowApiKeyGate(false)}
              allowSkip
            />
          </Suspense>
        )}
      <Suspense fallback={null}>
        {updateModalOpen && !isChallengeFlowActive && (
          <AppUpdateModal
            open={updateModalOpen}
            currentVersionName={installedVersionName}
            release={availableUpdate}
            onClose={() => setUpdateModalOpen(false)}
          />
        )}
      </Suspense>

      {/* Non-blocking OTA Instant Update Toast (never interrupts active quizzes or Smartboard/chat sessions) */}
      {otaReadyVersion && activeTab !== 'quiz' && activeTab !== 'chat' && !isChallengeFlowActive && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-[120] flex w-[min(92vw,420px)] -translate-x-1/2 items-center justify-between gap-2.5 rounded-2xl border border-indigo-400/35 bg-[#12172E]/95 px-3.5 py-2.5 text-xs text-slate-100 shadow-2xl backdrop-blur-md sm:bottom-5 sm:left-auto sm:right-5 sm:translate-x-0"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-white">
              New instant update ready — applied on next open
            </p>
            <p className="truncate text-[11px] text-indigo-300/90">
              Web bundle v{otaReadyVersion} downloaded silently
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void reloadAppliedOtaBundleNow();
              }}
              className="rounded-lg bg-indigo-500 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-indigo-400"
            >
              Reload Now
            </button>
            <button
              type="button"
              aria-label="Dismiss update notification"
              onClick={() => setOtaReadyVersion(null)}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Friend Challenge Loading Overlay */}
      {loadingChallengeCode && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-[140] flex flex-col items-center justify-center bg-[#080B16]/95 px-6 text-center text-slate-100 backdrop-blur-md"
        >
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-400/30">
            <Loader2 className="h-7 w-7 animate-spin" />
          </div>
          <h2 className="text-lg font-extrabold text-white">
            Loading Challenge {loadingChallengeCode}...
          </h2>
          <p className="mt-1.5 max-w-xs text-xs text-slate-400">
            Connecting to StudyQuiz AI servers and fetching the live leaderboard.
          </p>
        </div>
      )}

      {/* Friend Challenge Error / Retry Overlay (never silently swallows link errors) */}
      {challengeLoadError && !loadingChallengeCode && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-[140] flex items-center justify-center bg-[#080B16]/95 p-4 text-slate-100 backdrop-blur-md"
        >
          <div className="w-full max-w-md rounded-3xl border border-rose-400/25 bg-[#12162A] p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-300">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-extrabold text-white">Challenge Link Unavailable</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {challengeLoadError.message}
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => void loadChallengeByCode(challengeLoadError.code)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-xs font-bold text-white transition hover:bg-indigo-500"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Try Again</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setChallengeLoadError(null);
                  clearChallengeUrlFromAddressBar();
                  setActiveTab('home');
                }}
                className="flex flex-1 items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
              >
                Go to StudyQuiz Home
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Browser-Only Friend Challenge Entry Gate */}
      {pendingBrowserChallenge && !Capacitor.isNativePlatform() && (
        <ChallengeEntryGate
          challenge={pendingBrowserChallenge}
          latestRelease={latestReleaseInfo}
          onContinueInBrowser={(playerName) => {
            setBrowserChallengePlayerName(playerName);
            setActiveChallenge(pendingBrowserChallenge);
            setEphemeralWeakQuiz(pendingBrowserChallenge.quiz);
            setAutoStartChallengeQuiz(true);
            setSkippedAuthThisSession(true);
            setPendingBrowserChallenge(null);
            setActiveTab('quiz');
          }}
          onDismiss={() => {
            setPendingBrowserChallenge(null);
            clearChallengeUrlFromAddressBar();
            setActiveTab('home');
          }}
        />
      )}

      {/* Browser-Only Post-Quiz Latest App Download Modal (10s Mandatory Close Countdown) */}
      {showBrowserDownloadPopup && !Capacitor.isNativePlatform() && (
        <BrowserDownloadAppModal
          isOpen={showBrowserDownloadPopup}
          latestRelease={latestReleaseInfo}
          playerScorePercent={lastChallengeScorePercent}
          onClose={() => setShowBrowserDownloadPopup(false)}
        />
      )}
      {waitingForLocalAuthCheck ? (
        <div
          role="status"
          aria-live="polite"
          aria-label="Checking saved session..."
          className="flex h-[100dvh] w-screen flex-col items-center justify-center gap-4 bg-[#02020b] text-white"
        >
          <StudyQuizLogoMark className="h-16 w-16 animate-pulse" />
          <div className="flex items-center gap-2 text-xs font-medium text-indigo-200/80">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-400" aria-hidden="true" />
            <span>Loading StudyQuiz AI...</span>
          </div>
        </div>
      ) : showAuthScreen ? (
        <AuthWelcomeScreen
          onAuthenticated={handleAuthComplete}
          onSkipForNow={handleSkipForNow}
        />
      ) : (
        <div className="cosmic-canvas flex h-[100dvh] w-screen overflow-hidden text-slate-900 dark:text-slate-100">
      {/* Left ChatGPT / Gemini-style Slide-Out History Sidebar */}
      <Sidebar
        quizzes={mergedQuizzes}
        activeQuizId={activeQuizId}
        activeTab={activeTab}
        stats={effectiveStats}
        isDark={isDark}
        isOpenMobile={mobileSidebarOpen}
        isCapturingLive={isCapturingScreen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onGoHome={() => switchTab('home')}
        onNewSession={handleNewSession}
        onSelectQuiz={handleSelectQuiz}
        onViewPerformance={(id) => setPerformanceQuizId(id)}
        onOpenMyQuizzes={() => switchTab('quizzes')}
        onOpenSubjects={() => switchTab('subjects')}
        onOpenAnalytics={() => switchTab('analytics')}
        onOpenWeakBank={() => switchTab('weak')}
        onOpenFlashcards={() => switchTab('flashcards')}
        onOpenSettings={() => switchTab('settings')}
        onRenameQuiz={handleRenameQuiz}
        onTogglePinQuiz={handleTogglePinQuiz}
        onDeleteQuiz={handleDeleteQuiz}
        onToggleTheme={handleToggleTheme}
        onOpenAdminVault={() => setAdminModalOpen(true)}
      />

      {/* Right Main Workspace */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* TOP HEADER (Hidden on redesigned Start Studying screen which renders its own native crimson header) */}
        {activeTab !== 'capture' && (
        <header className="sticky top-0 z-30 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:gap-3 sm:px-6 dark:border-purple-500/20 dark:bg-[#09071d]/85">
          {/* Left: Hamburger + StudyQuiz AI Branding + Compact Neon SUBJECTS Button */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open quiz history sidebar"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 lg:hidden dark:text-white dark:hover:bg-purple-900/40"
            >
              <Menu className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => switchTab('home')}
              className="flex min-w-0 items-center gap-2 text-left"
            >
              <StudyQuizLogoMark className="h-8 w-8 shrink-0 lg:hidden" />
              <div className="min-w-0 leading-tight">
                <p className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white sm:text-lg">
                  StudyQuiz{' '}
                  <span className="bg-gradient-to-r from-fuchsia-400 to-cyan-400 bg-clip-text text-transparent">
                    AI
                  </span>
                </p>
                <p className="hidden truncate text-[10px] leading-snug font-medium text-slate-500 min-[390px]:block dark:text-indigo-200/75">
                  Study Smart · Score High
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => switchTab('subjects')}
              aria-label="Open Subjects learning library"
              className={`subjects-header-btn ml-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold tracking-wider text-white uppercase sm:ml-1 sm:px-3.5 sm:py-2 sm:text-xs ${
                activeTab === 'subjects' ? 'subjects-header-btn-active' : ''
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-fuchsia-200 sm:h-4 sm:w-4" aria-hidden="true" />
              <span>SUBJECTS</span>
            </button>
          </div>

          {/* Right: Quiet Synced badge (when signed in only — zero login prompts) + Notification Bell + User Profile Avatar */}
          <div className="relative flex shrink-0 items-center gap-2">
            {isCloudAuthenticated && firebaseUser && (
              <button
                type="button"
                onClick={() => switchTab('settings')}
                title={`Cloud Synced · ${firebaseUser.email || firebaseUser.displayName}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200"
              >
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Synced</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setNotificationsOpen((o) => !o)}
              aria-label="Open notifications"
              className="relative flex h-10 w-10 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 dark:text-indigo-100 dark:hover:bg-purple-900/40"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {unreadCount > 0 && (
                <span
                  aria-label={`${unreadCount} unread notifications`}
                  className="absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#09071d]"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => switchTab('settings')}
              aria-label={`Profile settings for ${profileDisplayName}`}
              title={
                effectiveStats?.userName ? `${effectiveStats.userName} · Settings` : 'Profile & Settings'
              }
              className="flex h-11 w-11 items-center justify-center rounded-xl transition-transform hover:scale-105 focus:outline-none"
            >
              <ProfileAvatar name={profileDisplayName} size={44} />
            </button>

            {/* Real Interactive Notifications Popover */}
            {notificationsOpen && (
              <div
                role="dialog"
                aria-label="Notifications"
                className="glass-card absolute top-12 right-0 z-50 w-76 overflow-hidden rounded-2xl shadow-2xl sm:w-84"
              >
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-purple-500/20">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:bg-rose-500/25 dark:text-rose-200">
                        {unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-600 dark:text-cyan-300"
                      >
                        <Check className="h-3 w-3" />
                        <span>Read all</span>
                      </button>
                    )}
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setNotifications([])}
                        className="text-[11px] font-medium text-slate-500 hover:text-rose-500 dark:text-indigo-200/70 dark:hover:text-rose-300"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      aria-label="Close notifications"
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-indigo-200 dark:hover:bg-purple-900/40"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {notifications.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-5 py-8 text-center">
                    <Bell className="h-7 w-7 text-slate-300 dark:text-indigo-400/40" />
                    <p className="mt-2.5 text-xs font-semibold text-slate-700 dark:text-indigo-100">
                      No notifications yet
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-indigo-200/65">
                      Real alerts for new quizzes, CBT scores, daily revisions, and app updates will appear here.
                    </p>
                  </div>
                ) : (
                  <ul className="max-h-72 divide-y divide-slate-200/70 overflow-y-auto dark:divide-purple-500/15">
                    {notifications.map((n) => (
                      <li
                        key={n.id}
                        className={`px-4 py-3 text-xs transition-colors hover:bg-slate-50 dark:hover:bg-purple-900/20 ${
                          !n.read ? 'bg-purple-50/50 dark:bg-purple-500/10' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setNotifications((prev) =>
                              prev.map((item) =>
                                item.id === n.id ? { ...item, read: true } : item
                              )
                            );
                            setNotificationsOpen(false);
                            if (n.isUpdateAlert) {
                              if (availableUpdate) {
                                setUpdateModalOpen(true);
                              } else {
                                void handleManualCheckForUpdates();
                              }
                            } else if (n.quizId) {
                              handleSelectQuiz(n.quizId);
                            } else if (n.actionTab) {
                              switchTab(n.actionTab);
                            }
                          }}
                          className="w-full text-left"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                              {!n.read && (
                                <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-purple-500 dark:bg-cyan-400" />
                              )}
                              <span>{n.title}</span>
                            </p>
                            <span className="shrink-0 text-[10px] font-medium text-slate-400 dark:text-indigo-300/60">
                              {formatRelativeNotifTime(n.timestamp)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-indigo-200/75">
                            {n.message}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </header>
        )}

        {/* In-flow Foreground Auto-Scan & Queued Slides Bar (zero overlap over page content) */}
        <FloatingScanStatusBar
          isCapturing={isCapturingScreen}
          isPaused={isScreenScanPaused}
          isAnalyzing={activeJobsCount > 0}
          isRetryingPendingSlides={isRetryingPendingSlides}
          extractedCount={activeOrbQuestionCount}
          capturedSlidesCount={nativeCapturedSlidesCount}
          skippedUnchangedCount={finderSkippedUnchanged}
          pendingSlidesCount={pendingNativeFrames.length}
          activeQuizTitle={captureQuizTitle}
          captureIntervalSec={settings.captureIntervalSec}
          onMinimizeToStudyApp={handleMinimizeToStudyApp}
          onProcessPendingSlides={drainNativePendingFrames}
          onClearPendingSlides={handleClearPendingSlides}
          onToggleOrbActive={handleToggleOrbActive}
          onStartNextQuiz={handleStartNextQuizFromUi}
          onRemoveOrbAndStop={() => stopScreenCapture(false)}
          onOpenActiveQuiz={() => {
            if (captureTargetQuizId) {
              handleSelectQuiz(captureTargetQuizId);
            } else if (activeQuizId) {
              handleSelectQuiz(activeQuizId);
            }
          }}
          onOpenServerSettings={() => switchTab('settings')}
        />

        {/* Scrollable Workspace Viewport */}
        <main
          className={`relative z-10 flex-1 overflow-x-hidden ${
            quantumPhase !== 'idle'
              ? `quantum-stage ${quantumPhase === 'implode' ? 'quantum-implode' : 'quantum-materialize'}`
              : activeTab === 'chat'
                ? 'overflow-hidden'
                : 'overflow-y-auto'
          }`}
          style={
            quantumPhase !== 'idle'
              ? ({ '--q-dur': `${QUANTUM_DURATION_MS}ms` } as React.CSSProperties)
              : undefined
          }
        >
          {firebaseUser && !firebaseUser.emailVerified && !verifyBannerDismissed && activeTab !== 'quiz' && (
            <div className="mx-auto max-w-5xl px-4 pt-3 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-100">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                  <p className="leading-snug">
                    <span className="font-semibold">Cloud Sync paused:</span> Verify{' '}
                    <span className="font-mono text-[11px]">{firebaseUser.email || 'your email'}</span>{' '}
                    to sync quizzes &amp; flashcards across devices.
                    {verifyBannerMsg ? ` ${verifyBannerMsg}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={verifyBannerBusy !== null}
                    onClick={async () => {
                      setVerifyBannerBusy('check');
                      try {
                        const ok = await handleCheckEmailVerified();
                        if (!ok) setVerifyBannerMsg('Not verified yet — check inbox/spam.');
                      } finally {
                        setVerifyBannerBusy(null);
                      }
                    }}
                    className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
                  >
                    {verifyBannerBusy === 'check' ? 'Checking...' : 'I Verified'}
                  </button>
                  <button
                    type="button"
                    disabled={verifyBannerBusy !== null}
                    onClick={async () => {
                      setVerifyBannerBusy('resend');
                      try {
                        await handleResendVerificationEmail();
                        setVerifyBannerMsg('Verification link resent!');
                      } catch {
                        setVerifyBannerMsg('Wait a moment before resending.');
                      } finally {
                        setVerifyBannerBusy(null);
                      }
                    }}
                    className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold hover:bg-amber-500/15 disabled:opacity-60"
                  >
                    {verifyBannerBusy === 'resend' ? 'Sending...' : 'Resend'}
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss verification notice"
                    onClick={() => setVerifyBannerDismissed(true)}
                    className="rounded-lg p-1 opacity-70 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
          <Suspense
            fallback={
              <div
                className="flex min-h-[72vh] w-full flex-col items-center justify-center gap-3 text-indigo-100"
                role="status"
                aria-live="polite"
                aria-label="Opening workspace..."
              >
                <Loader2 className="h-7 w-7 animate-spin text-cyan-400" aria-hidden="true" />
                <p className="text-xs font-semibold tracking-wide text-indigo-200/85">
                  Opening section...
                </p>
              </div>
            }
          >
          {loading ? (
            <div
              className="flex min-h-[72vh] w-full flex-col items-center justify-center gap-3 text-indigo-100"
              role="status"
              aria-live="polite"
              aria-label="Loading your study workspace..."
            >
              <Loader2 className="h-7 w-7 animate-spin text-cyan-400" aria-hidden="true" />
              <p className="text-xs font-semibold tracking-wide text-indigo-200/85">
                Loading your study workspace...
              </p>
            </div>
          ) : loadError ? (
            <div className="mx-auto max-w-lg px-6 py-16 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
              <h2 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-white">
                Could not connect to backend
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-indigo-200/75">{loadError}</p>
              <button
                type="button"
                onClick={() =>
                  void loadIsolatedWorkspaceForUser(
                    isCloudAuthenticated && firebaseUser ? firebaseUser.uid : null
                  )
                }
                className="mt-4 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
              >
                Retry Connection
              </button>
            </div>
          ) : activeTab === 'home' ? (
            <HomeDashboard
              quizzes={mergedQuizzes}
              stats={effectiveStats}
              onStartStudying={() => {
                switchTab('capture', () => setCaptureInitialFocus(null));
              }}
              onOpenFlashcards={() => switchTab('flashcards')}
              onOpenVideoStudy={() => switchTab('video')}
              onOpenAnalytics={() => switchTab('analytics')}
              onOpenAllQuizzes={() => setActiveTab('quizzes')}
              onSelectQuiz={handleSelectQuiz}
              onViewPerformance={(id) => setPerformanceQuizId(id)}
              onOpenAiChat={() => {
                setActiveChapterContext(null);
                handleNewChatSession();
                switchTab('chat');
              }}
            />
          ) : activeTab === 'subjects' ? (
            <SubjectsWorkspace
              studentClassFromProfile={effectiveStats?.studentClass ?? null}
              userName={effectiveStats?.userName ?? null}
              firebaseUser={firebaseUser}
              quizzes={mergedQuizzes}
              onPlayQuiz={handleSelectQuiz}
              onSaveProfileClass={(formattedClass) => {
                void api
                  .saveUserProfile({ studentClass: formattedClass })
                  .then((res) => setStats(res.stats))
                  .catch(() => {});
              }}
              onBackHome={() => switchTab('home')}
              onAskFromAi={(chapterCtx) => {
                setActiveChapterContext(chapterCtx);
                handleNewChatSession();
                switchTab('chat');
              }}
              onQuizGenerated={(createdQuiz, options) => {
                upsertQuizInState(createdQuiz);
                setStats(localOfflineStore.listQuizzes().stats);
                void pushQuizToCloud(createdQuiz, true);
                pushNotification(
                  `Chapter Quiz Created · ${createdQuiz.questions.length} Qs`,
                  `"${createdQuiz.title}" saved to My Quizzes.`,
                  {
                    quizId: createdQuiz.id,
                    category: 'quiz',
                    sendSystemAlert: true,
                  }
                );
                if (options?.openImmediately) {
                  switchTab('quiz', () => {
                    setActiveChallenge(null);
                    setEphemeralWeakQuiz(null);
                    setActiveQuizId(createdQuiz.id);
                  });
                }
              }}
            />
          ) : activeTab === 'video' ? (
            <VideoLinkStudyView
              onBackHome={() => switchTab('home')}
              onOpenSettings={() => switchTab('settings')}
              onSolveVideoQuiz={(transientQuiz) => {
                switchTab('quiz', () => {
                  setActiveChallenge(null);
                  setEphemeralWeakQuiz(transientQuiz);
                });
              }}
              onOpenSavedQuiz={handleSelectQuiz}
              onQuizCreatedAndSaved={(createdQuiz, nextStats, options) => {
                upsertQuizInState(createdQuiz);
                setStats(nextStats);
                void pushQuizToCloud(createdQuiz, true);
                pushNotification(
                  `Video Quiz Saved · ${createdQuiz.questions.length} Qs`,
                  `"${createdQuiz.title}" saved as a separate quiz file in My Quizzes.`,
                  {
                    quizId: createdQuiz.id,
                    category: 'quiz',
                    sendSystemAlert: true,
                  }
                );
                if (options?.openImmediately) {
                  switchTab('quiz', () => {
                    setActiveChallenge(null);
                    setEphemeralWeakQuiz(null);
                    setActiveQuizId(createdQuiz.id);
                  });
                }
              }}
            />
          ) : activeTab === 'chat' ? (
            <AiStudyChatView
              userName={effectiveStats?.userName ?? null}
              messages={chatMessages}
              onSetMessages={setChatMessages}
              chatSessions={chatSessions}
              activeSessionId={activeChatSessionId}
              onSelectSession={handleSelectChatSession}
              onDeleteSession={handleDeleteChatSession}
              onNewChatSession={handleNewChatSession}
              chapterContext={activeChapterContext}
              onClearChapterContext={() => setActiveChapterContext(null)}
              pendingHandoff={pendingAiChatHandoff}
              onConsumePendingHandoff={() => setPendingAiChatHandoff(null)}
              onQuizCreated={(createdQuiz, nextStats) => {
                upsertQuizInState(createdQuiz);
                if (nextStats) setStats(nextStats);
                void pushQuizToCloud(createdQuiz, true);
                pushNotification(
                  `AI Chat Quiz Created · ${createdQuiz.questions.length} Qs`,
                  `"${createdQuiz.title}" saved to My Quizzes${
                    createdQuiz.isShared && createdQuiz.questions.length >= MIN_SHARED_QUIZ_QUESTIONS
                      ? " & Others' Quizzes"
                      : ''
                  }.`,
                  {
                    quizId: createdQuiz.id,
                    category: 'quiz',
                    sendSystemAlert: true,
                  }
                );
              }}
              onOpenQuiz={handleSelectQuiz}
              onBackHome={() => switchTab('home')}
              onOpenServerSettings={() => switchTab('settings')}
            />
          ) : activeTab === 'quizzes' ? (
            <MyQuizzesView
              quizzes={mergedQuizzes}
              userName={effectiveStats?.userName ?? null}
              autoShareEnabled={settings.autoShareQuizzes}
              onSelectQuiz={handleSelectQuiz}
              onViewPerformance={(id) => setPerformanceQuizId(id)}
              onNewSession={handleNewSession}
              onOpenFriendChallenge={handleOpenFriendChallenge}
              onRenameQuiz={handleRenameQuiz}
              onTogglePinQuiz={handleTogglePinQuiz}
              onToggleShareQuiz={handleToggleShareQuiz}
              onDeleteQuiz={handleDeleteQuiz}
              onCloneCommunityQuiz={handleCloneCommunityQuiz}
            />
          ) : activeTab === 'analytics' ? (
            <AnalyticsDashboard
              quizzes={mergedQuizzes}
              stats={effectiveStats}
              onPracticeWeakTopics={() => switchTab('weak')}
              onOpenQuiz={handleSelectQuiz}
            />
          ) : activeTab === 'weak' ? (
            <WeakBankView
              quizzes={mergedQuizzes}
              onToggleBookmark={handleToggleBookmark}
              onMarkPracticeAnswer={handleMarkPracticeAnswer}
              onOpenQuiz={handleSelectQuiz}
              onGenerateWeakPracticeQuiz={handleGenerateWeakPracticeQuiz}
            />
          ) : activeTab === 'settings' ? (
            <SettingsView
              settings={settings}
              stats={effectiveStats}
              cloudUser={effectiveCloudUser}
              cloudSyncing={cloudSyncing}
              cloudError={cloudError}
              onSignOutGoogle={handleSignOutGoogle}
              onResendVerification={handleResendVerificationEmail}
              onCheckEmailVerified={handleCheckEmailVerified}
              onUpdateSettings={handleUpdateSettings}
              onUpdateUserProfile={handleSaveProfile}
              onResetProfile={handleResetProfile}
              onDownloadBackup={handleDownloadBackup}
              onRestoreBackupFile={handleRestoreBackupFile}
              onOpenAdminVault={() => setAdminModalOpen(true)}
              adminToken={adminToken}
              onTestFloatingOrb={() => {
                setOrbVisible(true);
              }}
              onOpenHinataAssistant={() => {
                setHinataAssistantMinimized(false);
                setHinataAssistantOpen(true);
              }}
              appVersionName={installedVersionName}
              checkingForUpdate={checkingForUpdate}
              updateStatusMessage={updateStatusMessage}
              onCheckForUpdates={handleManualCheckForUpdates}
              currentOtaVersion={getActiveLocalWebBundleVersion()}
              onManualCheckUpdates={handleManualCheckUpdatesAll}
              neonWaveSettings={neonWaveSettings}
              onUpdateNeonWaveSettings={updateNeonWaveSettings}
            />
          ) : activeTab === 'quiz' && (ephemeralWeakQuiz || activeQuiz) ? (
            <QuizRunner
              quiz={(ephemeralWeakQuiz ?? activeQuiz)!}
              userName={effectiveStats?.userName ?? null}
              activeChallenge={activeChallenge}
              autoStartChallenge={autoStartChallengeQuiz}
              challengePlayerName={browserChallengePlayerName}
              onChallengeUpdated={(updated) => setActiveChallenge(updated)}
              onChallengeSubmitted={({ challenge, scorePercent }) => {
                setActiveChallenge(challenge);
                setLastChallengeScorePercent(scorePercent);
                if (!Capacitor.isNativePlatform()) {
                  setShowBrowserDownloadPopup(true);
                }
              }}
              onToggleBookmark={handleToggleBookmark}
              onRecordAttempt={handleRecordAttempt}
              onBackToCapture={() => {
                clearChallengeUrlFromAddressBar();
                switchTab('capture', () => {
                  setActiveChallenge(null);
                  setEphemeralWeakQuiz(null);
                  setBrowserChallengePlayerName(null);
                  setAutoStartChallengeQuiz(false);
                  setShowBrowserDownloadPopup(false);
                });
              }}
              onBackToQuizzes={() => {
                const wasChallenge = Boolean(activeChallenge);
                const wasTransient = Boolean(ephemeralWeakQuiz?.isTransientSolve);
                const wasWeak = Boolean(ephemeralWeakQuiz) && !wasTransient && !wasChallenge;
                const nextTab: WorkspaceTab = wasChallenge
                  ? 'quizzes'
                  : wasTransient
                    ? 'capture'
                    : wasWeak
                      ? 'weak'
                      : 'quizzes';
                clearChallengeUrlFromAddressBar();
                switchTab(nextTab, () => {
                  setActiveChallenge(null);
                  setEphemeralWeakQuiz(null);
                  setBrowserChallengePlayerName(null);
                  setAutoStartChallengeQuiz(false);
                  setShowBrowserDownloadPopup(false);
                });
              }}
              onGoHome={() => {
                clearChallengeUrlFromAddressBar();
                setActiveChallenge(null);
                setEphemeralWeakQuiz(null);
                setBrowserChallengePlayerName(null);
                setAutoStartChallengeQuiz(false);
                setShowBrowserDownloadPopup(false);
                setActiveTab('home');
              }}
            />
          ) : activeTab === 'flashcards' ? (
            <FlashcardsView
              quizzes={mergedQuizzes}
              activeQuizId={activeQuizId}
              onRateFlashcard={handleRateFlashcard}
              onPersistImportantFlags={handlePersistImportantFlags}
              onBackToCapture={() => switchTab('capture')}
            />
          ) : (
            <StudyCaptureWorkspace
              initialFocusMode={captureInitialFocus}
              onConsumeInitialFocusMode={() => setCaptureInitialFocus(null)}
              onBackHome={() => setActiveTab('home')}
              onOpenSettings={() => switchTab('settings')}
              onSolveExtractedQuiz={(transientQuiz) => {
                switchTab('quiz', () => {
                  setActiveChallenge(null);
                  setEphemeralWeakQuiz(transientQuiz);
                });
              }}
              onQuizCreatedAndSaved={(createdQuiz, nextStats, options) => {
                upsertQuizInState(createdQuiz);
                setStats(nextStats);
                void pushQuizToCloud(createdQuiz, true);
                pushNotification(
                  `Quiz Saved · ${createdQuiz.questions.length} Qs`,
                  `"${createdQuiz.title}" saved as a separate quiz file in My Quizzes.`,
                  {
                    quizId: createdQuiz.id,
                    category: 'quiz',
                    sendSystemAlert: true,
                  }
                );
                if (options?.openImmediately) {
                  switchTab('quiz', () => {
                    setActiveChallenge(null);
                    setEphemeralWeakQuiz(null);
                    setActiveQuizId(createdQuiz.id);
                  });
                }
              }}
            />
          )}
          </Suspense>
        </main>

        {/* FIXED BOTTOM NAVIGATION BAR (Hidden during active CBT exam or full-screen AI Chat) */}
        {activeTab !== 'quiz' && activeTab !== 'chat' && (
          <BottomNav
            activeTab={activeTab}
            weakCount={effectiveStats?.weakQuestionsCount ?? 0}
            isFinderActive={isCapturingScreen}
            showTooltip={showFinderTooltip}
            onDismissTooltip={() => {
              setShowFinderTooltip(false);
              window.localStorage.setItem(TOOLTIP_DISMISSED_KEY, '1');
            }}
            onSelectHome={() => switchTab('home')}
            onSelectQuizzes={() => switchTab('quizzes')}
            onTriggerQuestionFinder={handleCentralPlusButton}
            onSelectWeakBank={() => switchTab('weak')}
            onSelectSettings={() => switchTab('settings')}
          />
        )}
      </div>

      {/* FLOATING AI QUESTION FINDER ORB + PERSISTENT CAPTURE BANNER + PERMISSION SHEET */}
      <FloatingQuestionFinder
        orbVisible={orbVisible}
        isCapturing={isCapturingScreen}
        isPaused={isScreenScanPaused}
        isAnalyzing={activeJobsCount > 0}
        isRetryingPendingSlides={isRetryingPendingSlides}
        extractedCount={activeOrbQuestionCount}
        capturedSlidesCount={nativeCapturedSlidesCount}
        skippedUnchangedCount={finderSkippedUnchanged}
        pendingSlidesCount={pendingNativeFrames.length}
        nativeOverlayGranted={nativeOverlayGranted}
        activeQuizTitle={captureQuizTitle}
        settings={settings}
        permissionSheetOpen={finderPermissionOpen}
        captureError={captureError}
        onClosePermissionSheet={() => setFinderPermissionOpen(false)}
        onRequestBrowserScreenCapture={() => startScreenCapture(settings.captureIntervalSec)}
        onRequestNativeOverlayPermission={handleRequestNativeOverlayPermission}
        onStartNativeOverlaySession={startNativeOverlaySession}
        onMinimizeToStudyApp={handleMinimizeToStudyApp}
        onProcessPendingSlides={drainNativePendingFrames}
        onClearPendingSlides={handleClearPendingSlides}
        onSwitchToCameraAutoScan={() => {
          window.localStorage.setItem(FINDER_PERMISSION_GRANTED_KEY, '1');
          switchTab('capture', () => setCaptureInitialFocus('camera'));
        }}
        onSwitchToPhotoUpload={() => {
          window.localStorage.setItem(FINDER_PERMISSION_GRANTED_KEY, '1');
          switchTab('capture', () => setCaptureInitialFocus('photos'));
        }}
        onToggleOrbActive={handleToggleOrbActive}
        onStartNextQuiz={handleStartNextQuizFromUi}
        onRemoveOrbAndStop={() => stopScreenCapture(false)}
        onOpenActiveQuiz={() => {
          if (captureTargetQuizId) {
            handleSelectQuiz(captureTargetQuizId);
          } else if (activeQuizId) {
            handleSelectQuiz(activeQuizId);
          }
        }}
      />

      {/* One-Time Post-Login Name & Optional Class Onboarding Modal */}
      <FirstRunNameModal
        open={showNameModal && !firstLaunchPermsOpen && !isChallengeFlowActive}
        initialName={stats?.userName || firebaseUser?.displayName || ''}
        initialClass={stats?.studentClass === 'All Classes' ? '' : (stats?.studentClass ?? '')}
        onSubmitProfile={handleSaveProfile}
      />

      {/* Past Performance Viewer Modal (Triggered by clicking attempted quiz tick mark) */}
      <Suspense fallback={null}>
        {performanceQuizId && (
          <QuizPerformanceModal
            quiz={mergedQuizzes.find((q) => q.id === performanceQuizId) ?? null}
            onClose={() => setPerformanceQuizId(null)}
            onRetakeQuiz={(id) => {
              setPerformanceQuizId(null);
              handleSelectQuiz(id);
            }}
          />
        )}

        {/* Backend Vault & Admin Modal */}
        {adminModalOpen && (
          <AdminVaultModal
            open={adminModalOpen}
            adminToken={adminToken}
            onClose={() => setAdminModalOpen(false)}
            onSetAdminToken={setAdminToken}
            onDatabaseChanged={(nextQuizzes, nextStats) => {
              setQuizzes(nextQuizzes);
              setStats(nextStats);
              setActiveQuizId(nextQuizzes[0]?.id ?? null);
            }}
          />
        )}

        {/* Independent Hinata Live Assistant (Gemini-Style Overlay + Unframed Chubby Hinata Sticker) */}
        {(hinataAssistantOpen || hinataAssistantMinimized) && (
          <HinataLiveAssistant
            open={hinataAssistantOpen}
            minimized={hinataAssistantMinimized}
            userName={
              effectiveStats?.userName ??
              firebaseUser?.displayName ??
              cachedSession?.displayName ??
              null
            }
            studentClass={effectiveStats?.studentClass ?? null}
            pendingScreenImage={hinataPendingScreenImage}
            onClearPendingScreenImage={() => setHinataPendingScreenImage(null)}
            onAskInApp={({ prompt, images }) => {
              handleOpenAiChatWithHandoff(
                prompt,
                images.map((img) => ({ data: img.base64, mimeType: img.mimeType }))
              );
            }}
            onOpenSheet={() => {
              setHinataAssistantMinimized(false);
              setHinataAssistantOpen(true);
            }}
            onMinimize={() => {
              setHinataAssistantOpen(false);
              setHinataAssistantMinimized(true);
            }}
            onCloseCompletely={() => {
              setHinataAssistantOpen(false);
              setHinataAssistantMinimized(false);
            }}
          />
        )}
      </Suspense>
        </div>
      )}
    </>
  );
}

export default function App() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (shouldBypassAuthForEmbeddedSmartboard()) {
      return (
        <Suspense
          fallback={
            <div className="flex h-[100dvh] w-full items-center justify-center bg-[#09061d] text-xs font-bold text-indigo-100">
              Loading AI Smartboard...
            </div>
          }
        >
          <EmbeddedSmartboardOverlayHost />
        </Suspense>
      );
    }

    if (!isNativeCapacitorApp()) {
      const isBridgeQuery = params.get('mobileGoogleAuth') === '1';
      const isBridgePath = window.location.pathname === '/mobile-google-auth';
      const bridgeTs = Number(window.sessionStorage.getItem('sq_bridge_active_ts') || '0');
      const hasFreshBridgeSession =
        Boolean(window.sessionStorage.getItem('sq_bridge_pending_state')) &&
        bridgeTs > 0 &&
        Date.now() - bridgeTs < 10 * 60 * 1000;

      if (isBridgeQuery || isBridgePath || hasFreshBridgeSession) {
        return (
          <Suspense
            fallback={
              <div
                className="fixed inset-0 bg-[#020617]"
                role="status"
                aria-live="polite"
                aria-label="Opening Google Sign-In..."
              >
                <QuantumTransitionOverlay active theme="magenta" durationMs={QUANTUM_DURATION_MS} />
              </div>
            }
          >
            <MobileGoogleAuthBridge stateParam={params.get('state') || ''} />
          </Suspense>
        );
      }
    }
  }
  return <StudyQuizMainApp />;
}
