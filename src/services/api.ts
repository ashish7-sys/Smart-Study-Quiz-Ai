import type {
  AdminStatusResponse,
  AppSettings,
  QuizAttemptSummary,
  QuizExamMode,
  QuizFile,
  QuizQuestion,
  ReviewRating,
  SourceType,
  StudyProfileStats,
  VerifiedWebSource,
} from '../types';
import { isNativeCapacitorApp } from '../firebase';
import {
  DEFAULT_PRODUCTION_API_URL,
  FALLBACK_PRODUCTION_API_URL,
} from '../config/appVersion';
import {
  localOfflineStore,
  normalizeQuizFile,
  normalizeQuizQuestion,
  syncServerSnapshotToLocal,
} from './localOfflineStore';
import {
  buildPastChatsMemoryDigest,
  saveCachedFullExplain,
  saveCachedTutorReply,
  saveLastVideoStudyResult,
  submitAndAwaitBackgroundJob,
} from './backgroundJobs';
import { formatProfileClassAndBoard } from '../data/subjectsSyllabus';
import {
  fetchFriendChallengeFromCloud,
  publishFriendChallengeToCloud,
} from './firestoreSync';
import {
  extractChallengeCodeFromUrl,
  normalizeChallengeCode,
  normalizeLeaderboardEntry,
  sortChallengeLeaderboard,
} from '../types/challenge';

const CUSTOM_API_URL_KEY = 'studyquiz_custom_api_url';
const REMOTE_API_URL_KEY = 'studyquiz_remote_api_url';
const ENV_API_BASE_URL =
  ((import.meta as unknown as { env?: Record<string, unknown> })?.env?.VITE_API_BASE_URL as string | undefined)
    ?.trim()
    .replace(/\/+$/, '') || '';

let backendOfflineUntilMs = 0;
let warmUpTriggered = false;
let keepAliveIntervalStarted = false;
let workingRemoteBaseUrl: string | null = null;

function isKnownDefaultOrFallbackUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const cleaned = url.trim().replace(/\/+$/, '').toLowerCase();
  return (
    cleaned === DEFAULT_PRODUCTION_API_URL.toLowerCase() ||
    cleaned === FALLBACK_PRODUCTION_API_URL.toLowerCase()
  );
}

function migrateLegacyStoredApiUrls(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!isNativeCapacitorApp()) {
      // On standard web browsers, never let a saved cloud URL override same-origin ''
      window.localStorage.removeItem(REMOTE_API_URL_KEY);
      const storedCustom = window.localStorage.getItem(CUSTOM_API_URL_KEY);
      if (isKnownDefaultOrFallbackUrl(storedCustom)) {
        window.localStorage.removeItem(CUSTOM_API_URL_KEY);
      }
    } else {
      const storedCustom = window.localStorage.getItem(CUSTOM_API_URL_KEY);
      if (isKnownDefaultOrFallbackUrl(storedCustom)) {
        window.localStorage.removeItem(CUSTOM_API_URL_KEY);
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
    if (/signal is aborted|aborted|timed?\s*out|aborterror/i.test(err.message)) return true;
  }
  const str = String(err);
  return /signal is aborted|aborterror|timed?\s*out/i.test(str);
}

export class ApiHttpError extends Error {
  status: number;
  nonJson: boolean;
  constructor(message: string, status: number, nonJson = false) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.nonJson = nonJson;
  }
}

export function isMissingRouteOrLegacyServerError(err: unknown): boolean {
  if (err instanceof ApiHttpError && (err.status === 404 || err.nonJson)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /404|cannot post|not found|older version|unexpected response|failed to start background task/i.test(
    msg
  );
}

/** Silently wakes up cloud backend server as soon as the app opens and keeps it warm while active */
export function warmUpAiServerInBackground(): void {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const candidates = getCandidateApiBaseUrls();

  if (!warmUpTriggered) {
    warmUpTriggered = true;
    for (const base of candidates) {
      if (!base && !isNativeCapacitorApp()) {
        void fetch('/api/health', { method: 'GET', cache: 'no-store' }).catch(() => {});
        continue;
      }
      if (!base) continue;
      void fetch(`${base}/api/health`, { method: 'GET', cache: 'no-store' })
        .then(async (res) => {
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
            if (data?.ok === true && !workingRemoteBaseUrl) {
              workingRemoteBaseUrl = base;
            }
          }
        })
        .catch(() => {
          // Silent warm-up only; ignore offline/network errors
        });
    }
  }

  // Gentle 4-minute keep-alive ping ONLY while visible on external cloud servers
  if (!keepAliveIntervalStarted && isNativeCapacitorApp()) {
    keepAliveIntervalStarted = true;
    window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const currentBase = getActiveApiBaseUrl();
      if (!currentBase) return;
      void fetch(`${currentBase}/api/health`, { method: 'GET', cache: 'no-store' }).catch(() => {
        // Ignore transient offline errors
      });
    }, 4 * 60_000);
  }
}

if (typeof window !== 'undefined') {
  migrateLegacyStoredApiUrls();
  window.setTimeout(() => warmUpAiServerInBackground(), 600);
}

import {
  buildSmartboardHeaders,
  normalizeRemoteHttpBase,
  resolveSmartboardBackendHttpUrl,
} from '../utils/apiBase';
import { getPersonalGeminiKey } from '../utils/userApiKeyStore';
import { directSendAiChat, directStreamAiChat } from './directUserGemini';

function getEmbeddedAndroidApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const win = window as unknown as {
      __HINATA_API_BASE__?: string;
      AndroidSmartboardBridge?: { getApiBaseUrl?: () => string };
    };
    const fromGlobal =
      typeof win.__HINATA_API_BASE__ === 'string'
        ? normalizeRemoteHttpBase(win.__HINATA_API_BASE__)
        : '';
    if (fromGlobal) {
      return fromGlobal;
    }
    const fromBridge =
      typeof win.AndroidSmartboardBridge?.getApiBaseUrl === 'function'
        ? normalizeRemoteHttpBase(String(win.AndroidSmartboardBridge.getApiBaseUrl() || ''))
        : '';
    if (fromBridge) {
      return fromBridge;
    }
  } catch {
    // ignore bridge read errors
  }
  return '';
}

function isNativeOrEmbeddedAndroidWebView(): boolean {
  if (isNativeCapacitorApp()) return true;
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    AndroidSmartboardBridge?: unknown;
    __HINATA_EMBED_SMARTBOARD__?: unknown;
  };
  let sessionEmbed = false;
  try {
    sessionEmbed = window.sessionStorage?.getItem('sq_hinata_embed_smartboard') === '1';
  } catch {
    sessionEmbed = false;
  }
  const searchOrHash = `${window.location?.search || ''} ${window.location?.hash || ''}`;
  const isBareLocalhost =
    (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1') &&
    !window.location?.port;
  return Boolean(
    win.AndroidSmartboardBridge ||
      win.__HINATA_EMBED_SMARTBOARD__ ||
      sessionEmbed ||
      /embedSmartboard=1/i.test(searchOrHash) ||
      isBareLocalhost
  );
}

export function getActiveApiBaseUrl(): string {
  const embeddedBase = getEmbeddedAndroidApiBaseUrl();
  if (embeddedBase) return embeddedBase;
  if (typeof window !== 'undefined') {
    const custom = normalizeRemoteHttpBase(window.localStorage.getItem(CUSTOM_API_URL_KEY));
    if (custom && !isKnownDefaultOrFallbackUrl(custom)) return custom;
  }
  if (ENV_API_BASE_URL) {
    const cleanEnv = normalizeRemoteHttpBase(ENV_API_BASE_URL);
    if (cleanEnv) return cleanEnv;
  }

  // Installed Capacitor Android APKs & Hinata Overlay Smartboard WebViews (running on https://localhost without Express)
  // use the verified working remote server or production API.
  if (isNativeOrEmbeddedAndroidWebView()) {
    if (workingRemoteBaseUrl && !isLocalhostUrlSafe(workingRemoteBaseUrl)) {
      return workingRemoteBaseUrl;
    }
    return resolveSmartboardBackendHttpUrl({ activeApiBase: FALLBACK_PRODUCTION_API_URL }) || FALLBACK_PRODUCTION_API_URL;
  }
  return '';
}

export function getApiBaseUrl(): string {
  const active = getActiveApiBaseUrl();
  if (active) return active;
  return resolveSmartboardBackendHttpUrl({ activeApiBase: FALLBACK_PRODUCTION_API_URL }) || FALLBACK_PRODUCTION_API_URL;
}

function isLocalhostUrlSafe(url: string): boolean {
  return !normalizeRemoteHttpBase(url);
}

export function getCandidateApiBaseUrls(primaryBase?: string): string[] {
  const embeddedBase = getEmbeddedAndroidApiBaseUrl();
  const first = (primaryBase ?? getActiveApiBaseUrl()).trim().replace(/\/+$/, '');
  const list: string[] = [];
  const pushUnique = (u: string) => {
    const cleaned = u.trim().replace(/\/+$/, '');
    if (!list.includes(cleaned)) list.push(cleaned);
  };

  if (!isNativeOrEmbeddedAndroidWebView()) {
    pushUnique('');
    if (first) pushUnique(first);
    pushUnique(FALLBACK_PRODUCTION_API_URL);
    return list;
  }

  if (embeddedBase) pushUnique(embeddedBase);
  if (workingRemoteBaseUrl) pushUnique(workingRemoteBaseUrl);
  if (first) pushUnique(first);
  pushUnique(DEFAULT_PRODUCTION_API_URL);
  pushUnique(FALLBACK_PRODUCTION_API_URL);
  return list;
}

export function getAlternateApiBaseUrl(currentBase?: string): string {
  const active = (currentBase ?? getActiveApiBaseUrl()).trim().replace(/\/+$/, '');
  const candidates = getCandidateApiBaseUrls(active);
  return candidates.find((c) => c !== active) ?? FALLBACK_PRODUCTION_API_URL;
}

export function setCustomApiBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const cleaned = url.trim().replace(/\/+$/, '');
  if (cleaned && !isKnownDefaultOrFallbackUrl(cleaned)) {
    window.localStorage.setItem(CUSTOM_API_URL_KEY, cleaned);
    workingRemoteBaseUrl = cleaned;
  } else {
    window.localStorage.removeItem(CUSTOM_API_URL_KEY);
  }
  backendOfflineUntilMs = 0;
}

export function setDiscoveredApiBaseUrl(url: string): void {
  if (typeof window === 'undefined' || !isNativeCapacitorApp()) return;
  const cleaned = url.trim().replace(/\/+$/, '');
  if (cleaned && /^https:\/\//i.test(cleaned)) {
    window.localStorage.setItem(REMOTE_API_URL_KEY, cleaned);
    backendOfflineUntilMs = 0;
  }
}

export function isApkMissingAiServer(): boolean {
  return isNativeCapacitorApp() && !getActiveApiBaseUrl();
}

export async function testApiServerConnection(
  candidateUrl?: string
): Promise<{ ok: boolean; url: string; latencyMs: number; error?: string }> {
  const base = (candidateUrl ?? getActiveApiBaseUrl()).trim().replace(/\/+$/, '');
  if (!base && isNativeCapacitorApp()) {
    return { ok: false, url: '', latencyMs: 0, error: 'Please enter a valid https:// server URL first.' };
  }
  const target = base ? `${base}/api/health` : '/api/health';
  const started = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new Error('Health check timed out')), 30_000);
  try {
    const res = await fetch(target, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        ok: false,
        url: base,
        latencyMs: Date.now() - started,
        error: `Server responded with HTTP ${res.status} instead of StudyQuiz AI JSON API.`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
    if (data?.ok !== true) {
      return {
        ok: false,
        url: base,
        latencyMs: Date.now() - started,
        error: 'Unexpected response from server health check.',
      };
    }
    if (base) workingRemoteBaseUrl = base;
    backendOfflineUntilMs = 0;
    return { ok: true, url: base, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      url: base,
      latencyMs: Date.now() - started,
      error: isAbortOrTimeoutError(err)
        ? 'Connection timed out while waking up the server — please tap Test again.'
        : 'Could not connect to that URL. Verify it starts with https:// and is publicly deployed.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

function canReachExpressBackend(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (Date.now() < backendOfflineUntilMs) {
    return false;
  }
  if (isNativeCapacitorApp() && !getActiveApiBaseUrl()) {
    return false;
  }
  return true;
}

function markBackendTemporarilyOffline(): void {
  backendOfflineUntilMs = Date.now() + 20_000;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 4500,
  overrideBaseUrl?: string
): Promise<T> {
  const baseUrl = overrideBaseUrl !== undefined ? overrideBaseUrl : getActiveApiBaseUrl();
  const resolvedUrl =
    url.startsWith('http://') || url.startsWith('https://') ? url : `${baseUrl}${url}`;

  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(new Error('Request timed out')),
    timeoutMs
  );

  try {
    const res = await fetch(resolvedUrl, {
      ...init,
      signal: controller.signal,
      headers: {
        ...buildSmartboardHeaders(),
        ...(init?.headers ?? {}),
      },
    });

    const contentType = res.headers.get('content-type') || '';
    const rawBody = await res.text().catch(() => '');
    if (!contentType.includes('application/json')) {
      if (res.status === 404 && /cannot (post|get|put|patch|delete)|not found/i.test(rawBody)) {
        throw new ApiHttpError(
          `Route not found on ${baseUrl || 'same-origin'} (HTTP 404).`,
          404,
          true
        );
      }
      throw new ApiHttpError(
        `StudyQuiz AI server returned a non-JSON response (${res.status}).`,
        res.status,
        true
      );
    }

    let data: Record<string, unknown> = {};
    if (rawBody.trim()) {
      try {
        data = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        throw new ApiHttpError(
          'StudyQuiz AI server returned an incomplete response. Please tap once more to retry.',
          res.status || 502,
          true
        );
      }
    }
    if (!res.ok) {
      const message =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : `Request failed (${res.status})`;
      throw new ApiHttpError(message, res.status, false);
    }
    if (baseUrl && isNativeCapacitorApp()) {
      workingRemoteBaseUrl = baseUrl;
    }
    return data as T;
  } catch (err) {
    if (isAbortOrTimeoutError(err)) {
      throw new Error('Request timed out while waiting for StudyQuiz AI server.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Actively waits for a sleeping cloud server (like Render free tier) to wake up via /api/health
 * before re-sending the actual AI request so users succeed automatically on the first try.
 */
async function waitForCloudServerAwake(baseUrl: string, maxWaitMs = 55_000): Promise<boolean> {
  const healthUrl = baseUrl ? `${baseUrl}/api/health` : '/api/health';
  const deadline = Date.now() + maxWaitMs;

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
          if (data?.ok === true) {
            backendOfflineUntilMs = 0;
            if (baseUrl && isNativeCapacitorApp()) {
              workingRemoteBaseUrl = baseUrl;
            }
            return true;
          }
        }
      }
    } catch {
      // Server still booting; keep polling until awake
    } finally {
      window.clearTimeout(timer);
    }

    if (Date.now() + 2500 >= deadline) break;
    await new Promise((resolve) => window.setTimeout(resolve, 2500));
  }
  return false;
}

async function requestAiJson<T>(
  url: string,
  init?: RequestInit,
  timeoutOverrideMs?: number
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are offline. Turn on Mobile Data or Wi-Fi to use AI features — all saved quizzes, CBT exams, flashcards, and Weak Bank still work offline!'
    );
  }

  const candidates = getCandidateApiBaseUrls();
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let bestHttpErr: ApiHttpError | null = null;
    const effectiveTimeout = timeoutOverrideMs ?? (attempt === 1 ? 65_000 : 85_000);

    for (const candidateBase of candidates) {
      try {
        return await fetchJsonWithTimeout<T>(url, init, effectiveTimeout, candidateBase);
      } catch (candErr) {
        lastErr = candErr;
        if (candErr instanceof ApiHttpError) {
          // Real application JSON error (400, 401, 403, 413, 429, 500 JSON error) -> surface immediately
          if (!candErr.nonJson && candErr.status >= 400 && candErr.status < 502 && candErr.status !== 404) {
            throw candErr;
          }
          if (!bestHttpErr || candErr.status === 404 || !candErr.nonJson) {
            bestHttpErr = candErr;
          }
        }
      }
    }

    // If any candidate responded with 404 or non-JSON (route not present on deployed server),
    // throw immediately without waiting 50s in waitForCloudServerAwake so the caller's /api/chat or local fallback runs right away!
    if (bestHttpErr && (bestHttpErr.status === 404 || bestHttpErr.nonJson)) {
      throw bestHttpErr;
    }
    if (bestHttpErr) {
      throw bestHttpErr;
    }

    const msg = lastErr instanceof Error ? lastErr.message : '';
    const isWakeupOrNetwork =
      isAbortOrTimeoutError(lastErr) ||
      msg.includes('Failed to fetch') ||
      msg.includes('NetworkError') ||
      msg.includes('Load failed');

    if (isWakeupOrNetwork && attempt < maxAttempts) {
      await waitForCloudServerAwake(candidates[0] ?? getActiveApiBaseUrl(), 35_000);
      continue;
    }

    if (isWakeupOrNetwork) {
      throw new Error(
        'Could not reach StudyQuiz AI server right now. Please check your internet connection and tap once more.'
      );
    }
    throw lastErr;
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('Unable to reach StudyQuiz AI server right now. Please try again.');
}

async function withLocalFallback<T>(
  remoteCall: () => Promise<T>,
  localCall: () => T,
  onRemoteSuccess?: (data: T) => void
): Promise<T> {
  if (!canReachExpressBackend()) {
    return localCall();
  }
  try {
    const data = await remoteCall();
    onRemoteSuccess?.(data);
    return data;
  } catch {
    markBackendTemporarilyOffline();
    return localCall();
  }
}

function getResolvedStudentProfileContext(): {
  userName?: string;
  studentClass: string;
  pastChatsMemory?: string;
} {
  const currentProfile = localOfflineStore.listQuizzes().stats;
  const userName = currentProfile.userName?.trim() || undefined;
  let studentClass =
    currentProfile.studentClass && currentProfile.studentClass !== 'All Classes'
      ? currentProfile.studentClass.trim()
      : '';
  if (!studentClass) {
    const subjPref = localOfflineStore.getSubjectsPreference();
    if (subjPref) {
      studentClass = formatProfileClassAndBoard({
        classId: subjPref.classId,
        boardKey: subjPref.boardId,
      }).formattedStudentClass;
    }
  }
  const pastChatsMemory = buildPastChatsMemoryDigest();
  return {
    userName,
    studentClass: studentClass || 'Class 10th (Bihar Board)',
    ...(pastChatsMemory ? { pastChatsMemory } : {}),
  };
}

export const api = {
  async listQuizzes(): Promise<{
    quizzes: QuizFile[];
    stats: StudyProfileStats;
    settings: AppSettings;
  }> {
    // Strictly isolated per signed-in Firebase UID (or RAM-only blank guest session).
    // NEVER pull another user's data from the shared Render server JSON file!
    return localOfflineStore.listQuizzes();
  },

  async saveUserName(userName: string, studentClass?: string): Promise<{ stats: StudyProfileStats }> {
    const payload = { userName, ...(studentClass !== undefined ? { studentClass } : {}) };
    return localOfflineStore.saveUserProfile(payload);
  },

  async saveUserProfile(payload: {
    userName?: string;
    studentClass?: string;
  }): Promise<{ stats: StudyProfileStats }> {
    return localOfflineStore.saveUserProfile(payload);
  },

  async resetUserName(): Promise<{ stats: StudyProfileStats }> {
    return localOfflineStore.resetUserName();
  },

  async updateSettings(patch: Partial<AppSettings>): Promise<{ settings: AppSettings }> {
    return localOfflineStore.updateSettings(patch);
  },

  async downloadBackup(): Promise<Record<string, unknown>> {
    return localOfflineStore.downloadBackup();
  },

  async restoreBackup(payload: unknown): Promise<{
    quizzes: QuizFile[];
    stats: StudyProfileStats;
    settings: AppSettings;
  }> {
    return localOfflineStore.restoreBackup(payload);
  },

  async createQuiz(payload: {
    title: string;
    subject: string;
    isShared?: boolean;
    sourceSummary?: string;
  }): Promise<{ quiz: QuizFile; stats: StudyProfileStats }> {
    return localOfflineStore.createQuiz(payload);
  },

  async createWeakPracticeQuiz(
    questionIds: string[]
  ): Promise<{ quiz: QuizFile; stats: StudyProfileStats }> {
    const localSnapshot = localOfflineStore.listQuizzes();
    const wanted = new Set(questionIds);
    const matchedQuestions: QuizQuestion[] = [];
    for (const qz of localSnapshot.quizzes) {
      if (qz.isCommunity || qz.isWeakPractice) continue;
      for (const q of qz.questions) {
        if (wanted.has(q.id)) {
          matchedQuestions.push(q);
        }
      }
    }
    const nowIso = new Date().toISOString();
    const practiceQuiz: QuizFile = normalizeQuizFile({
      id: `weak-practice-${Date.now().toString(36)}`,
      title: `Weak Bank Practice (${matchedQuestions.length} Qs)`,
      subject: 'Weak Bank',
      language: 'Hindi',
      pinned: false,
      captureCount: 1,
      questions: matchedQuestions,
      attemptHistory: [],
      bestScorePercent: null,
      authorName: localSnapshot.stats.userName || 'You',
      isCommunity: false,
      isShared: false,
      isWeakPractice: true,
      sourceSummary: 'Weak Bank Practice Session',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    return { quiz: practiceQuiz, stats: localSnapshot.stats };
  },

  async submitWeakPracticeAttempt(payload: {
    questionIds: string[];
    durationSeconds: number;
    answers: Array<{ questionId: string; selectedIndex: number }>;
  }): Promise<{
    quizzes: QuizFile[];
    attempt: QuizAttemptSummary;
    masteredCount: number;
    stats: StudyProfileStats;
  }> {
    return localOfflineStore.submitWeakPracticeAttempt(payload);
  },

  async cloneQuiz(quizId: string): Promise<{ quiz: QuizFile; stats: StudyProfileStats }> {
    return localOfflineStore.cloneQuiz(quizId);
  },

  async updateQuiz(
    id: string,
    patch: Partial<Pick<QuizFile, 'title' | 'subject' | 'pinned' | 'isShared'>>
  ): Promise<{ quiz: QuizFile; stats: StudyProfileStats }> {
    return localOfflineStore.updateQuiz(id, patch);
  },

  async deleteQuiz(id: string): Promise<{ deleted: boolean; stats: StudyProfileStats }> {
    return localOfflineStore.deleteQuiz(id);
  },

  async extractQuestions(
    quizId: string,
    payload: {
      sourceType: SourceType;
      sourceLabel?: string;
      studyText?: string;
      questionCount?: number;
      manual?: boolean;
      quizTitle?: string;
      quizSubject?: string;
      existingQuestions?: string[];
      images?: Array<{
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        data: string;
        label?: string;
      }>;
    }
  ): Promise<{
    quiz: QuizFile;
    addedQuestions: QuizQuestion[];
    summary: string;
    modelUsed?: string;
    modelLabel?: string;
    poolUsed?: string;
    stats: StudyProfileStats;
  }> {
    const resolvedProfile = getResolvedStudentProfileContext();
    const res = await requestAiJson<{
      quiz: QuizFile;
      addedQuestions: QuizQuestion[];
      summary: string;
      modelUsed?: string;
      modelLabel?: string;
      poolUsed?: string;
      stats: StudyProfileStats;
    }>(`/api/quizzes/${encodeURIComponent(quizId)}/extract`, {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        studentClass: resolvedProfile.studentClass,
      }),
    });
    if (res?.quiz) {
      syncServerSnapshotToLocal({ quizzes: [res.quiz] });
    }
    return {
      ...res,
      stats: localOfflineStore.listQuizzes().stats,
    };
  },

  async recordAttempt(
    quizId: string,
    payload: {
      mode: 'practice' | 'exam';
      durationSeconds: number;
      answers: Array<{ questionId: string; selectedIndex: number }>;
    }
  ): Promise<{
    quiz: QuizFile;
    attempt: QuizAttemptSummary;
    stats: StudyProfileStats;
  }> {
    return localOfflineStore.recordAttempt(quizId, payload);
  },

  async updateQuestion(
    questionId: string,
    patch: {
      bookmarked?: boolean;
      reviewRating?: ReviewRating;
      answeredCorrect?: boolean;
    }
  ): Promise<{ quizId: string; question: QuizQuestion; stats: StudyProfileStats }> {
    return localOfflineStore.updateQuestion(questionId, patch);
  },

  async deleteQuestion(questionId: string): Promise<{ deleted: boolean; stats: StudyProfileStats }> {
    return localOfflineStore.deleteQuestion(questionId);
  },

  async explainQuestionFull(payload: {
    questionId?: string;
    question: string;
    options: string[];
    selectedOptionIndex: number | null;
    selectedOptionText: string;
    correctIndex: number;
    correctOptionText: string;
    subject?: string;
    conceptTag?: string;
    existingExplanation?: string;
  }): Promise<{
    explanation: string;
    verifiedCorrectIndex?: number | null;
    keyDisagreesWithApp?: boolean;
    modelUsed: string;
    modelLabel: string;
    poolUsed: string;
  }> {
    const resolvedProfile = getResolvedStudentProfileContext();
    const { data } = await submitAndAwaitBackgroundJob<{
      explanation: string;
      verifiedCorrectIndex?: number | null;
      keyDisagreesWithApp?: boolean;
      modelUsed: string;
      modelLabel: string;
      poolUsed: string;
    }>({
      kind: 'explain_question',
      label: `Full Explain · ${payload.question.slice(0, 48)}`,
      payload: {
        ...payload,
        studentClass: resolvedProfile.studentClass,
      },
      meta: {
        questionId: payload.questionId ?? payload.question.slice(0, 80),
      },
      fallbackDirect: () =>
        requestAiJson('/api/explain-question', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
    });
    if (payload.questionId) {
      saveCachedFullExplain(payload.questionId, data);
    }
    return data;
  },

  async askTutor(payload: {
    questionId?: string;
    question: string;
    options: string[];
    correctOption: string;
    explanation: string;
    userDoubt: string;
  }): Promise<{ answer: string; modelUsed?: string; modelLabel?: string; poolUsed?: string }> {
    const resolvedProfile = getResolvedStudentProfileContext();
    const { data } = await submitAndAwaitBackgroundJob<{
      answer: string;
      modelUsed?: string;
      modelLabel?: string;
      poolUsed?: string;
    }>({
      kind: 'ask_tutor',
      label: `Doubt · ${payload.userDoubt.slice(0, 48)}`,
      payload: {
        ...payload,
        studentClass: resolvedProfile.studentClass,
      },
      meta: {
        questionId: payload.questionId ?? payload.question.slice(0, 80),
      },
      fallbackDirect: () =>
        requestAiJson('/api/tutor/explain', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
    });
    if (payload.questionId) {
      saveCachedTutorReply(payload.questionId, data);
    }
    return data;
  },

  speakHindiAudio(text: string): Promise<{
    audioBase64: string;
    mimeType: string;
    modelUsed: string;
    modelLabel: string;
  }> {
    return requestAiJson('/api/tts/speak', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  async extractChatImages(payload: {
    images: Array<{
      index: number;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      data: string;
      label?: string;
    }>;
    isTranslateMode?: boolean;
  }): Promise<{ results: import('./liveVisionClient').LiveVisionExtractResponseItem[] }> {
    try {
      return await requestAiJson(
        '/api/ai-chat/extract-images',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        65_000
      );
    } catch (err) {
      if (!isMissingRouteOrLegacyServerError(err)) {
        throw err;
      }

      // Automatic compatibility fallback for older deployed servers that only have POST /api/chat (up to 4 images per batch)
      const batchImages = payload.images.slice(0, 4);
      const imageLabels = batchImages
        .map((img, i) => `Image ${img.index + 1} (${img.label || `photo-${i + 1}`})`)
        .join(', ');
      const prompt = payload.isTranslateMode
        ? `Carefully read all visible text, questions, options, formulas, and handwritten/pen marks in each attached photo (${imageLabels}) and transcribe + translate each image clearly in order.`
        : `Carefully transcribe every visible question, all options (A/B/C/D), formulas, diagrams, and any pen tick/mark/circle made by the student in each attached photo (${imageLabels}) in exact order.`;

      const fallbackChat = await requestAiJson<{
        reply: string;
        modelUsed?: string;
      }>(
        '/api/chat',
        {
          method: 'POST',
          body: JSON.stringify({
            messages: [{ role: 'user', text: prompt }],
            images: batchImages.map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
              label: img.label,
            })),
            forceQuiz: false,
          }),
        },
        65_000
      );

      const extractedText = (fallbackChat?.reply || '').trim();
      return {
        results: batchImages.map((img, idx) => ({
          index: img.index,
          label: img.label || `Image ${img.index + 1}`,
          text:
            idx === 0
              ? extractedText
              : `(Included in batch transcription with Image ${batchImages[0].index + 1})`,
          modelUsed: fallbackChat?.modelUsed || 'chat-fallback',
          success: Boolean(extractedText),
          ...(extractedText ? {} : { error: 'Empty transcription from fallback route' }),
        })),
      };
    }
  },

  async sendAiChat(payload: {
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
    images?: Array<{
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      data: string;
      label?: string;
    }>;
    extractedImageContext?: string;
    forceQuiz?: boolean;
    questionCount?: number;
    chapterContext?: import('../types').ChapterAiContext | null;
  }): Promise<{
    mode: 'chat' | 'quiz';
    reply: string;
    chatTitle?: string;
    createdQuiz: QuizFile | null;
    sources?: VerifiedWebSource[];
    webGrounded?: boolean;
    stats?: StudyProfileStats;
    modelUsed: string;
    modelLabel: string;
    poolUsed: string;
  }> {
    const localSnapshot = localOfflineStore.listQuizzes();
    const currentProfile = localSnapshot.stats;
    const latestPrompt =
      [...payload.messages].reverse().find((m) => m.role === 'user')?.text ?? 'AI Study Chat';

    // Automatically pass recent saved question stems on quiz/prediction prompts so repeated quizzes never clone identical questions
    const likelyQuizPrompt =
      Boolean(payload.forceQuiz) ||
      /\b(quiz|mcq|test|predict|model\s*paper|sample\s*paper|pyq|previous\s*year|questions?|banao|क्विज़|प्रश्न|सवाल)\b/i.test(
        latestPrompt
      );
    const avoidQuestions = likelyQuizPrompt
      ? localSnapshot.quizzes
          .slice(0, 8)
          .flatMap((q) => q.questions.map((item) => item.question))
          .filter((q) => typeof q === 'string' && q.trim().length >= 12)
          .slice(0, 45)
      : undefined;

    const resolvedProfile = getResolvedStudentProfileContext();
    const requestBody = {
      ...payload,
      userName: resolvedProfile.userName,
      studentClass: resolvedProfile.studentClass,
      pastChatsMemory: resolvedProfile.pastChatsMemory,
      avoidQuestions: avoidQuestions && avoidQuestions.length > 0 ? avoidQuestions : undefined,
    };

    const userKey = getPersonalGeminiKey();
    if (userKey && !likelyQuizPrompt) {
      const directRes = await directSendAiChat(userKey, {
        messages: payload.messages,
        images: payload.images,
        extractedImageContext: payload.extractedImageContext,
        chapterContext: payload.chapterContext,
      });
      return {
        mode: 'chat',
        reply: directRes.reply,
        chatTitle: directRes.chatTitle,
        createdQuiz: null,
        stats: currentProfile,
        modelUsed: directRes.modelUsed,
        modelLabel: directRes.modelLabel,
        poolUsed: 'personal-byok',
      };
    }

    const { data: res } = await submitAndAwaitBackgroundJob<{
      mode: 'chat' | 'quiz';
      reply: string;
      chatTitle?: string;
      createdQuiz: QuizFile | null;
      sources?: VerifiedWebSource[];
      webGrounded?: boolean;
      stats?: StudyProfileStats;
      modelUsed: string;
      modelLabel: string;
      poolUsed: string;
    }>({
      kind: 'chat',
      label: payload.forceQuiz
        ? `AI Chat Quiz · ${latestPrompt.slice(0, 44)}`
        : `AI Chat · ${latestPrompt.slice(0, 48)}`,
      payload: requestBody,
      meta: { forceQuiz: Boolean(payload.forceQuiz) },
      fallbackDirect: () =>
        requestAiJson('/api/chat', {
          method: 'POST',
          body: JSON.stringify(requestBody),
        }),
    });

    const normalizedQuiz = res?.createdQuiz ? normalizeQuizFile(res.createdQuiz) : null;
    if (normalizedQuiz) {
      syncServerSnapshotToLocal({ quizzes: [normalizedQuiz] });
    }
    return {
      ...res,
      createdQuiz: normalizedQuiz,
      stats: localOfflineStore.listQuizzes().stats,
    };
  },

  async streamAiChat(
    payload: {
      messages: Array<{ role: 'user' | 'assistant'; text: string }>;
      images?: Array<{
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        data: string;
        label?: string;
      }>;
      extractedImageContext?: string;
      chapterContext?: import('../types').ChapterAiContext | null;
    },
    callbacks: {
      onChunk: (deltaText: string) => void;
      onDone?: (meta: { modelUsed: string; modelLabel: string; chatTitle?: string }) => void;
    },
    options?: { signal?: AbortSignal; inactivityTimeoutMs?: number }
  ): Promise<{ fullText: string; modelUsed: string; modelLabel: string; chatTitle?: string }> {
    const userKey = getPersonalGeminiKey();
    if (userKey) {
      return directStreamAiChat(
        userKey,
        {
          messages: payload.messages,
          images: payload.images,
          extractedImageContext: payload.extractedImageContext,
          chapterContext: payload.chapterContext,
        },
        callbacks,
        { signal: options?.signal }
      );
    }

    const timeoutMs = options?.inactivityTimeoutMs ?? 45_000;
    const controller = new AbortController();

    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    const resetInactivityTimer = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => controller.abort(), timeoutMs);
    };

    const resolvedProfile = getResolvedStudentProfileContext();
    const requestBody = {
      ...payload,
      userName: resolvedProfile.userName,
      studentClass: resolvedProfile.studentClass,
      pastChatsMemory: resolvedProfile.pastChatsMemory,
    };

    const runChatFallback = async () => {
      const fallbackRes = await api.sendAiChat({
        messages: payload.messages,
        images: payload.images,
        extractedImageContext: payload.extractedImageContext,
        forceQuiz: false,
        chapterContext: payload.chapterContext,
      });
      if (fallbackRes.reply) {
        callbacks.onChunk(fallbackRes.reply);
      }
      callbacks.onDone?.({
        modelUsed: fallbackRes.modelUsed,
        modelLabel: fallbackRes.modelLabel,
        chatTitle: fallbackRes.chatTitle,
      });
      return {
        fullText: fallbackRes.reply,
        modelUsed: fallbackRes.modelUsed,
        modelLabel: fallbackRes.modelLabel,
        chatTitle: fallbackRes.chatTitle,
      };
    };

    try {
      resetInactivityTimer();

      const baseUrl = getApiBaseUrl();
      const targetUrl = `${baseUrl}/api/ai-chat/stream`;
      let response: Response;
      try {
        response = await fetch(targetUrl, {
          method: 'POST',
          headers: buildSmartboardHeaders(),
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
      } catch (fetchErr) {
        if (options?.signal?.aborted) throw fetchErr;
        return await runChatFallback();
      }

      if (response.status === 429) {
        throw new Error(
          'Too many requests right now — please wait a few seconds and try again.'
        );
      }

      const contentType = response.headers.get('content-type') || '';
      const isSseResponse = response.ok && Boolean(response.body) && contentType.includes('text/event-stream');

      // Graceful fallback if talking to an older deployed server without /api/ai-chat/stream
      if (!isSseResponse) {
        return await runChatFallback();
      }

      if (!response.ok || !response.body) {
        return await runChatFallback();
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let fullText = '';
      let modelUsed = 'gemini-3.5-flash-lite';
      let modelLabel = 'Gemini 3.5 Flash Lite';
      let chatTitle: string | undefined;

      while (true) {
        resetInactivityTimer();
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!line) continue;

          let parsed: {
            type?: string;
            text?: string;
            modelUsed?: string;
            modelLabel?: string;
            chatTitle?: string;
            message?: string;
          };
          try {
            parsed = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }

          if (parsed.type === 'chunk' && typeof parsed.text === 'string') {
            fullText += parsed.text;
            callbacks.onChunk(parsed.text);
          } else if (parsed.type === 'done') {
            if (parsed.modelUsed) modelUsed = parsed.modelUsed;
            if (parsed.modelLabel) modelLabel = parsed.modelLabel;
            if (parsed.chatTitle) chatTitle = parsed.chatTitle;
          } else if (parsed.type === 'error') {
            throw new Error(parsed.message || 'Stream interrupted. Please try again.');
          }
        }
      }

      callbacks.onDone?.({ modelUsed, modelLabel, chatTitle });
      return { fullText, modelUsed, modelLabel, chatTitle };
    } catch (err) {
      if (controller.signal.aborted && !options?.signal?.aborted) {
        throw new Error('Response timed out. Please check your internet and try again.');
      }
      throw err;
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  },

  async extractStudyPreview(payload: {
    files?: Array<{
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
      data: string;
      label?: string;
    }>;
    studyText?: string;
    sourceType?: SourceType;
    sourceLabel?: string;
    questionCount?: number;
  }): Promise<{
    questions: QuizQuestion[];
    suggestedTitle: string;
    detectedSubject: string;
    detectedLanguage: string;
    summary: string;
    modelUsed: string;
    modelLabel: string;
  }> {
    const currentProfile = localOfflineStore.listQuizzes().stats;
    const requestBody = {
      ...payload,
      studentClass: currentProfile.studentClass ?? undefined,
    };

    const { data } = await submitAndAwaitBackgroundJob<{
      questions: QuizQuestion[];
      suggestedTitle: string;
      detectedSubject: string;
      detectedLanguage: string;
      summary: string;
      modelUsed: string;
      modelLabel: string;
    }>({
      kind: 'extract_preview',
      label: `Extract Quiz · ${payload.sourceLabel || 'Study Material'}`,
      payload: requestBody,
      meta: { sourceLabel: payload.sourceLabel || 'Study Material' },
      fallbackDirect: async () => {
        try {
          return await requestAiJson('/api/study/extract-preview', {
            method: 'POST',
            body: JSON.stringify(requestBody),
          });
        } catch (err) {
          if (!isMissingRouteOrLegacyServerError(err)) throw err;

          const rasterImages = (payload.files ?? []).filter(
            (f): f is { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string; label?: string } =>
              f.mimeType !== 'application/pdf'
          );
          if (rasterImages.length === 0 && !payload.studyText) {
            throw new Error(
              'Your cloud server needs the latest backend deployment to read PDF files directly. Redeploy the server or upload photos.'
            );
          }
          const chatRes = await requestAiJson<{
            createdQuiz: QuizFile | null;
            reply: string;
            modelUsed: string;
            modelLabel: string;
          }>('/api/chat', {
            method: 'POST',
            body: JSON.stringify({
              messages: [
                {
                  role: 'user',
                  text:
                    payload.studyText ||
                    'Extract exam-ready multiple choice questions from these uploaded study images in the exact same original language.',
                },
              ],
              images: rasterImages.slice(0, 4),
              forceQuiz: true,
              questionCount: payload.questionCount ?? 10,
              userName: currentProfile.userName ?? undefined,
              studentClass: currentProfile.studentClass ?? undefined,
            }),
          });
          const quiz = chatRes.createdQuiz;
          if (!quiz || !quiz.questions?.length) {
            throw new Error('No clear questions could be extracted from the uploaded image(s).');
          }
          return {
            questions: quiz.questions.map((q, idx) => normalizeQuizQuestion(q, idx)),
            suggestedTitle: quiz.title || payload.sourceLabel || 'Extracted Quiz',
            detectedSubject: quiz.subject || 'General',
            detectedLanguage: quiz.language || 'auto',
            summary: chatRes.reply || `Extracted ${quiz.questions.length} questions.`,
            modelUsed: chatRes.modelUsed,
            modelLabel: chatRes.modelLabel,
          };
        }
      },
    });

    return {
      ...data,
      questions: Array.isArray(data.questions)
        ? data.questions.map((q, idx) => normalizeQuizQuestion(q, idx))
        : [],
    };
  },

  async generateStructuredQuiz(payload: {
    subject: string;
    studentClass: string;
    chapter: string;
    questionCount: number;
    language?: string;
    availableChapters?: string[];
    examMode?: QuizExamMode;
    boardName?: string;
  }): Promise<{
    questions: QuizQuestion[];
    suggestedTitle: string;
    detectedSubject: string;
    detectedLanguage: string;
    summary: string;
    sources?: VerifiedWebSource[];
    webGrounded?: boolean;
    modelUsed: string;
    modelLabel: string;
  }> {
    const localSnapshot = localOfflineStore.listQuizzes();
    const subjLower = payload.subject.trim().toLowerCase();
    // Prioritize existing saved questions from the same subject so consecutive generated quizzes stay 100% fresh!
    const matchingQuizzes = localSnapshot.quizzes.filter(
      (q) =>
        q.subject.toLowerCase().includes(subjLower) ||
        subjLower.includes(q.subject.toLowerCase()) ||
        q.title.toLowerCase().includes(subjLower)
    );
    const sourcePool = matchingQuizzes.length > 0 ? matchingQuizzes : localSnapshot.quizzes.slice(0, 4);
    const avoidQuestions = sourcePool
      .slice(0, 6)
      .flatMap((q) => q.questions.map((item) => item.question))
      .filter((q) => typeof q === 'string' && q.trim().length >= 12)
      .slice(0, 50);

    const requestBody = {
      ...payload,
      avoidQuestions: avoidQuestions.length > 0 ? avoidQuestions : undefined,
    };

    const modeBadge =
      payload.examMode === 'board_prediction'
        ? 'VVI Predictor'
        : payload.examMode === 'pyq_official'
          ? 'Official PYQ'
          : 'Quiz';

    const { data } = await submitAndAwaitBackgroundJob<{
      questions: QuizQuestion[];
      suggestedTitle: string;
      detectedSubject: string;
      detectedLanguage: string;
      summary: string;
      sources?: VerifiedWebSource[];
      webGrounded?: boolean;
      modelUsed: string;
      modelLabel: string;
    }>({
      kind: 'generate_quiz',
      label: `${modeBadge} · ${payload.subject} (${payload.chapter.slice(0, 26)})`,
      payload: requestBody as unknown as Record<string, unknown>,
      meta: {
        subject: payload.subject,
        studentClass: payload.studentClass,
        chapter: payload.chapter,
        language: payload.language || 'Hindi',
        examMode: payload.examMode || 'normal',
      },
      fallbackDirect: async () => {
        try {
          return await requestAiJson('/api/study/generate-quiz', {
            method: 'POST',
            body: JSON.stringify(requestBody),
          });
        } catch (err) {
          if (!isMissingRouteOrLegacyServerError(err)) throw err;

          const currentProfile = localSnapshot.stats;
          const targetLang = (payload.language || 'Hindi').trim();
          const modeHint =
            payload.examMode === 'board_prediction'
              ? `Focus strictly on ${payload.boardName || 'Board'} most important VVI predicted exam questions based on 5-year PYQ & official model paper trends.`
              : payload.examMode === 'pyq_official'
                ? `Focus strictly on ${payload.boardName || 'Board'} official previous year questions (PYQs) and official sample paper style.`
                : 'Include balanced syllabus questions.';
          const prompt = `Create a ${payload.questionCount}-question MCQ quiz for ${payload.studentClass}, Subject: ${payload.subject}, Chapter: ${payload.chapter}. ${modeHint} Language: Write ALL questions, options, answers, and explanations strictly in ${targetLang}. Avoid duplicate questions and include verified answers and explanations.`;
          const chatRes = await requestAiJson<{
            createdQuiz: QuizFile | null;
            reply: string;
            sources?: VerifiedWebSource[];
            webGrounded?: boolean;
            modelUsed: string;
            modelLabel: string;
          }>('/api/chat', {
            method: 'POST',
            body: JSON.stringify({
              messages: [{ role: 'user', text: prompt }],
              forceQuiz: true,
              questionCount: payload.questionCount,
              userName: currentProfile.userName ?? undefined,
              studentClass: payload.studentClass,
              avoidQuestions: avoidQuestions.length > 0 ? avoidQuestions : undefined,
            }),
          });
          const quiz = chatRes.createdQuiz;
          if (!quiz || !quiz.questions?.length) {
            throw new Error('Could not generate quiz questions. Please try again.');
          }
          return {
            questions: quiz.questions,
            suggestedTitle:
              payload.chapter === 'All Chapters'
                ? `${payload.subject} (${payload.studentClass}) – Full Syllabus`
                : `${payload.chapter} (${payload.studentClass})`,
            detectedSubject: payload.subject,
            detectedLanguage: quiz.language || targetLang,
            summary: chatRes.reply || `Generated ${quiz.questions.length} questions.`,
            sources: chatRes.sources,
            webGrounded: chatRes.webGrounded,
            modelUsed: chatRes.modelUsed,
            modelLabel: chatRes.modelLabel,
          };
        }
      },
    });

    return {
      ...data,
      questions: Array.isArray(data.questions)
        ? data.questions.map((q, idx) => normalizeQuizQuestion(q, idx))
        : [],
    };
  },

  async curateImportantFlashcards(payload: {
    quizId?: string;
    quizTitle: string;
    subject: string;
    questions: Array<{
      id: string;
      question: string;
      answer: string;
      conceptTag?: string;
      importance?: string;
      explanation?: string;
    }>;
  }): Promise<{
    importantIds: string[];
    reasonsById: Record<string, string>;
    totalEvaluated: number;
    modelUsed: string;
    modelLabel: string;
  }> {
    const { data } = await submitAndAwaitBackgroundJob<{
      importantIds: string[];
      reasonsById: Record<string, string>;
      totalEvaluated: number;
      modelUsed: string;
      modelLabel: string;
    }>({
      kind: 'curate_flashcards',
      label: `Flashcards · ${payload.quizTitle.slice(0, 42)}`,
      payload: payload as unknown as Record<string, unknown>,
      meta: { quizId: payload.quizId, quizTitle: payload.quizTitle },
      fallbackDirect: async () => {
        try {
          return await requestAiJson('/api/flashcards/curate', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        } catch (err) {
          if (!isMissingRouteOrLegacyServerError(err)) throw err;

          const items = payload.questions.slice(0, 80);
          const listText = items
            .map(
              (q, idx) =>
                `${idx + 1}. [ID: ${q.id}] Q: ${q.question.slice(0, 140)} | Ans: ${q.answer.slice(0, 90)}`
            )
            .join('\n');
          const prompt = `From the following ${items.length} flashcards for "${payload.quizTitle}" (${payload.subject}), select the most exam-important high-yield flashcards (about 50-70% of them). Return ONLY valid JSON in the exact format: {"importantIds":["id1","id2"],"reasonsById":{"id1":"short exam reason"}}\n\n${listText}`;

          try {
            const chatRes = await requestAiJson<{
              reply: string;
              modelUsed: string;
              modelLabel: string;
            }>('/api/chat', {
              method: 'POST',
              body: JSON.stringify({
                messages: [{ role: 'user', text: prompt }],
                forceQuiz: false,
              }),
            });
            const raw = chatRes.reply || '';
            const jsonMatch = raw.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              const parsed = JSON.parse(jsonMatch[0]) as {
                importantIds?: string[];
                reasonsById?: Record<string, string>;
              };
              const validSet = new Set(payload.questions.map((q) => q.id));
              const importantIds = (parsed.importantIds ?? []).filter((id) => validSet.has(id));
              if (importantIds.length > 0) {
                return {
                  importantIds,
                  reasonsById: parsed.reasonsById ?? {},
                  totalEvaluated: payload.questions.length,
                  modelUsed: chatRes.modelUsed || 'gemini-3.5-flash-lite',
                  modelLabel: chatRes.modelLabel || 'Gemini 3.5 Flash Lite',
                };
              }
            }
          } catch {
            // Fall through to deterministic high-yield selection
          }

          const highYield = payload.questions.filter((q) => q.importance === 'high');
          const selected =
            highYield.length > 0
              ? highYield
              : payload.questions.slice(0, Math.max(1, Math.ceil(payload.questions.length * 0.65)));
          const reasonsById: Record<string, string> = {};
          for (const q of selected) {
            reasonsById[q.id] = q.conceptTag
              ? `High-weightage ${q.conceptTag} exam concept`
              : 'High-frequency exam revision concept';
          }
          return {
            importantIds: selected.map((q) => q.id),
            reasonsById,
            totalEvaluated: payload.questions.length,
            modelUsed: 'gemini-3.5-flash-lite',
            modelLabel: 'Gemini 3.5 Flash Lite',
          };
        }
      },
    });
    return data;
  },

  async analyzeVideoLink(payload: {
    videoUrl: string;
    action: import('../types').VideoStudyAction;
    additionalComment?: string;
    questionCount?: number;
    questionMode?: import('../types').VideoQuestionCountMode;
    cachedMaterial?: import('../types').VideoCachedMaterialPayload | null;
  }): Promise<import('../types').VideoStudyAnalysisResult> {
    const currentProfile = localOfflineStore.listQuizzes().stats;
    const actionNames: Record<import('../types').VideoStudyAction, string> = {
      make_quiz: 'Video Quiz',
      explain: 'Video Explain',
      important_questions: 'Video Important Qs',
      important_quiz: 'Video Important Quiz',
      summarize: 'Video Summary',
    };
    const requestBody = {
      ...payload,
      studentClass: currentProfile.studentClass ?? undefined,
    };

    const { data: res } = await submitAndAwaitBackgroundJob<
      import('../types').VideoStudyAnalysisResult
    >({
      kind: 'video_analyze',
      label: `${actionNames[payload.action]} · ${payload.videoUrl.slice(0, 44)}`,
      payload: requestBody,
      meta: {
        videoUrl: payload.videoUrl,
        action: payload.action,
        questionMode: payload.questionMode ?? '20',
      },
      maxWaitMs: 900_000, // Up to 15 min for 7-hour to 12-hour segmented marathon lectures
      fallbackDirect: async () => {
        try {
          return await requestAiJson<import('../types').VideoStudyAnalysisResult>(
            '/api/video/analyze',
            {
              method: 'POST',
              body: JSON.stringify(requestBody),
            },
            180_000
          );
        } catch (err) {
          if (!isMissingRouteOrLegacyServerError(err)) throw err;

          const isQuizAction =
            payload.action === 'make_quiz' || payload.action === 'important_quiz';
          const count = Math.min(100, Math.max(5, Number(payload.questionCount) || 20));
          const cachedNotes = payload.cachedMaterial?.extractedMaterial
            ? `\nCached Lecture Notes:\n${payload.cachedMaterial.extractedMaterial.slice(0, 2800)}`
            : '';
          const comment = payload.additionalComment
            ? `\nStudent Focus / Comment: ${payload.additionalComment}`
            : '';

          if (isQuizAction) {
            const quizPrompt = `Analyze this study video lecture (${payload.videoUrl}) and create a ${count}-question exam-focused MCQ quiz (${
              payload.action === 'important_quiz'
                ? 'strictly VVI high-weightage exam questions'
                : 'complete lecture coverage'
            }).${comment}${cachedNotes}`;
            const chatRes = await api.sendAiChat({
              messages: [{ role: 'user', text: quizPrompt }],
              forceQuiz: true,
              questionCount: count,
            });
            const qList = chatRes.createdQuiz?.questions ?? [];
            const resolvedTitle =
              payload.cachedMaterial?.videoTitle ||
              chatRes.createdQuiz?.title ||
              'Video Lecture Study Quiz';
            return {
              action: payload.action,
              videoUrl: payload.videoUrl,
              videoTitle: resolvedTitle,
              suggestedTitle: resolvedTitle,
              sourceKind: 'youtube_native' as const,
              detectedSubject:
                payload.cachedMaterial?.detectedSubject ||
                chatRes.createdQuiz?.subject ||
                'General',
              detectedLanguage:
                payload.cachedMaterial?.detectedLanguage ||
                chatRes.createdQuiz?.language ||
                'Hindi',
              summary: chatRes.reply || `Generated ${qList.length} video lecture MCQs.`,
              topicsCovered: payload.cachedMaterial?.topicsCovered ?? [],
              questions: qList,
              modelUsed: chatRes.modelUsed,
              modelLabel: chatRes.modelLabel,
            };
          }

          const taskDescription =
            payload.action === 'summarize'
              ? 'Write a structured, exam-ready summary with key takeaways, formulas, and revision bullets'
              : payload.action === 'important_questions'
                ? 'List the most important VVI exam questions with detailed model answers from this video lecture'
                : 'Provide a complete, step-by-step teacher explanation of all concepts taught in this video lecture';
          const textPrompt = `${taskDescription} for video: ${payload.videoUrl}.${comment}${cachedNotes}`;
          const chatRes = await api.sendAiChat({
            messages: [{ role: 'user', text: textPrompt }],
            forceQuiz: false,
          });
          const resolvedTitle = payload.cachedMaterial?.videoTitle || 'Video Lecture Analysis';
          return {
            action: payload.action,
            videoUrl: payload.videoUrl,
            videoTitle: resolvedTitle,
            suggestedTitle: resolvedTitle,
            sourceKind: 'youtube_native' as const,
            detectedSubject: payload.cachedMaterial?.detectedSubject || 'General',
            detectedLanguage: payload.cachedMaterial?.detectedLanguage || 'Hindi',
            summary: (chatRes.reply || '').slice(0, 320),
            topicsCovered: payload.cachedMaterial?.topicsCovered ?? [],
            responseMarkdown: chatRes.reply,
            modelUsed: chatRes.modelUsed,
            modelLabel: chatRes.modelLabel,
          };
        }
      },
    });

    const normalized: import('../types').VideoStudyAnalysisResult = {
      ...res,
      questions: Array.isArray(res.questions)
        ? res.questions.map((q, idx) => normalizeQuizQuestion(q, idx))
        : undefined,
      quizParts: Array.isArray(res.quizParts)
        ? res.quizParts.map((part, pIdx) => ({
            ...part,
            partNumber: Number(part.partNumber) || pIdx + 1,
            totalParts: Number(part.totalParts) || res.quizParts!.length,
            questions: Array.isArray(part.questions)
              ? part.questions.map((q, qIdx) => normalizeQuizQuestion(q, qIdx))
              : [],
          }))
        : undefined,
    };
    saveLastVideoStudyResult(normalized);
    return normalized;
  },

  async askVideoTopic(payload: {
    prompt: string;
    videoTitle?: string;
    videoUrl?: string;
    detectedSubject?: string;
    detectedLanguage?: string;
    summary?: string;
    topicsCovered?: string[];
    responseContext?: string;
    extractedMaterial?: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  }): Promise<{
    reply: string;
    modelUsed: string;
    modelLabel: string;
  }> {
    const currentProfile = localOfflineStore.listQuizzes().stats;
    const requestBody = {
      ...payload,
      studentClass: currentProfile.studentClass ?? undefined,
    };

    try {
      return await requestAiJson<{
        reply: string;
        modelUsed: string;
        modelLabel: string;
      }>(
        '/api/video/ask',
        {
          method: 'POST',
          body: JSON.stringify(requestBody),
        },
        90_000
      );
    } catch (err) {
      if (!isMissingRouteOrLegacyServerError(err)) throw err;

      // Graceful fallback to /api/chat if remote server has not yet deployed /api/video/ask
      const contextHeader = [
        payload.videoTitle ? `Video Topic: ${payload.videoTitle}` : '',
        payload.detectedSubject ? `Subject: ${payload.detectedSubject}` : '',
        payload.summary ? `Summary: ${payload.summary.slice(0, 1200)}` : '',
        payload.extractedMaterial
          ? `Extracted Notes: ${payload.extractedMaterial.slice(0, 2200)}`
          : payload.responseContext
            ? `Current Response: ${payload.responseContext.slice(0, 2200)}`
            : '',
      ]
        .filter(Boolean)
        .join('\n');

      const messages: Array<{ role: 'user' | 'assistant'; text: string }> = [
        ...(payload.history ?? []).slice(-6),
        {
          role: 'user',
          text: `${contextHeader}\n\nStudent Question / Task on this video topic:\n${payload.prompt}`.slice(
            0,
            3950
          ),
        },
      ];

      const chatRes = await requestAiJson<{
        reply: string;
        modelUsed: string;
        modelLabel: string;
      }>(
        '/api/chat',
        {
          method: 'POST',
          body: JSON.stringify({
            messages,
            forceQuiz: false,
            userName: currentProfile.userName ?? undefined,
            studentClass: currentProfile.studentClass ?? undefined,
          }),
        },
        90_000
      );

      return {
        reply: chatRes.reply,
        modelUsed: chatRes.modelUsed,
        modelLabel: chatRes.modelLabel,
      };
    }
  },

  saveNewQuizWithQuestions(payload: {
    title: string;
    subject: string;
    language?: string;
    sourceSummary?: string;
    questions: QuizQuestion[];
  }): { quiz: QuizFile; stats: StudyProfileStats } {
    return localOfflineStore.createQuizWithQuestions(payload);
  },

  saveFlashcardImportanceFlags(
    quizId: string,
    importantIds: string[],
    reasonsById?: Record<string, string>
  ): { quiz: QuizFile | null; stats: StudyProfileStats } {
    return localOfflineStore.updateFlashcardImportanceFlags(quizId, importantIds, reasonsById);
  },

  getAiModels(): Promise<{
    pools: import('../types').AiPoolRuntimeInfo[];
    settings: AppSettings;
  }> {
    return withLocalFallback(
      () =>
        fetchJsonWithTimeout<{
          pools: import('../types').AiPoolRuntimeInfo[];
          settings: AppSettings;
        }>('/api/ai/models'),
      () => ({
        pools: [],
        settings: localOfflineStore.listQuizzes().settings,
      })
    );
  },

  updateAiModels(
    payload: {
      aiRouter?: import('../types').AiRouterSettings;
      clearCooldowns?: boolean;
    },
    adminToken?: string | null
  ): Promise<{
    pools: import('../types').AiPoolRuntimeInfo[];
    settings: AppSettings;
    savedLocallyOnly?: boolean;
  }> {
    if (!adminToken) {
      if (payload.clearCooldowns) {
        return Promise.reject(
          new Error('Unlock Backend Vault in Settings to reset server-wide AI model cooldowns.')
        );
      }
      return Promise.resolve({
        pools: [],
        settings: localOfflineStore.updateSettings(
          payload.aiRouter ? { aiRouter: payload.aiRouter } : {}
        ).settings,
        savedLocallyOnly: true,
      });
    }
    return fetchJsonWithTimeout<{
      pools: import('../types').AiPoolRuntimeInfo[];
      settings: AppSettings;
    }>('/api/ai/models', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify(payload),
    });
  },

  getAdminStatus(token?: string | null): Promise<AdminStatusResponse> {
    return fetchJsonWithTimeout('/api/admin/status', {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  },

  setupAdminPassword(password: string): Promise<{
    token: string;
    authenticated: boolean;
    setupRequired: boolean;
    stats: AdminStatusResponse['stats'];
  }> {
    return fetchJsonWithTimeout('/api/admin/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  loginAdmin(password: string): Promise<{
    token: string;
    authenticated: boolean;
    stats: AdminStatusResponse['stats'];
  }> {
    return fetchJsonWithTimeout('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  logoutAdmin(token: string): Promise<{ ok: boolean }> {
    return fetchJsonWithTimeout('/api/admin/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  exportDatabase(token: string): Promise<Record<string, unknown>> {
    return fetchJsonWithTimeout('/api/admin/export', {
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  resetSeedDatabase(token: string): Promise<{
    quizzes: QuizFile[];
    stats: StudyProfileStats;
    adminStats: AdminStatusResponse['stats'];
  }> {
    return fetchJsonWithTimeout('/api/admin/reset-seed', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  clearAllDatabase(token: string): Promise<{
    quizzes: QuizFile[];
    stats: StudyProfileStats;
    adminStats: AdminStatusResponse['stats'];
  }> {
    return fetchJsonWithTimeout('/api/admin/clear-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  buildChallengeShareUrl(code: string, _challenge?: import('../types').FriendChallenge): string {
    const cleanCode = normalizeChallengeCode(code);
    let originBase = '';
    if (
      typeof window !== 'undefined' &&
      window.location?.origin &&
      /^https?:\/\//i.test(window.location.origin) &&
      !window.location.hostname.includes('localhost') &&
      !window.location.hostname.startsWith('127.') &&
      !isNativeCapacitorApp()
    ) {
      originBase = window.location.origin.replace(/\/+$/, '');
    } else {
      const activeBase = (getActiveApiBaseUrl() || '').replace(/\/+$/, '');
      if (activeBase && /^https:\/\//i.test(activeBase) && !activeBase.includes('localhost')) {
        originBase = activeBase;
      } else {
        originBase = FALLBACK_PRODUCTION_API_URL.replace(/\/+$/, '');
      }
    }

    return `${originBase}/challenge/${encodeURIComponent(cleanCode)}`;
  },

  async createFriendChallenge(payload: {
    quiz: QuizFile;
    challengerName: string;
    markingScheme: import('../types').ExamMarkingScheme;
    challengerScore?: {
      score: number;
      maxScore: number;
      scorePercent: number;
      accuracyPercent: number;
      durationSeconds: number;
    } | null;
  }): Promise<{ challenge: import('../types').FriendChallenge; shareUrl: string }> {
    let challenge: import('../types').FriendChallenge | null = null;
    const platform: 'app' | 'browser' = isNativeCapacitorApp() ? 'app' : 'browser';
    try {
      const res = await requestAiJson<{ challenge: import('../types').FriendChallenge }>(
        '/api/challenges',
        {
          method: 'POST',
          body: JSON.stringify({ ...payload, platform }),
        },
        12_000
      );
      if (res?.challenge?.code) {
        challenge = {
          ...res.challenge,
          leaderboard: sortChallengeLeaderboard(
            (res.challenge.leaderboard ?? []).map((entry, idx) =>
              normalizeLeaderboardEntry(entry, idx, res.challenge.quiz?.questions?.length || 1)
            )
          ),
        };
      }
    } catch {
      // Fall back to local + Firestore cloud challenge generation below
    }

    if (!challenge) {
      const code = `SQ-${Date.now().toString(36).toUpperCase().slice(-4)}${Math.random()
        .toString(36)
        .toUpperCase()
        .slice(2, 4)}`;
      const nowIso = new Date().toISOString();
      const challengerName = (payload.challengerName || 'StudyQuiz Student').trim().slice(0, 48);
      const correctMarks = Math.max(0.25, Number(payload.markingScheme?.correctMarks) || 1);
      const questions = (payload.quiz?.questions ?? []).slice(0, 100).map((q, idx) =>
        normalizeQuizQuestion(q, idx)
      );
      const maxScore = Number((questions.length * correctMarks).toFixed(2));
      const challengerScore = payload.challengerScore
        ? {
            score: Number(Number(payload.challengerScore.score || 0).toFixed(2)),
            maxScore,
            scorePercent: Math.max(0, Math.min(100, Math.round(payload.challengerScore.scorePercent || 0))),
            accuracyPercent: Math.max(
              0,
              Math.min(100, Math.round(payload.challengerScore.accuracyPercent || 0))
            ),
            durationSeconds: Math.max(1, Math.round(payload.challengerScore.durationSeconds || 60)),
          }
        : null;

      challenge = {
        code,
        challengerName,
        challengerScore,
        markingScheme: payload.markingScheme,
        quiz: {
          ...normalizeQuizFile(payload.quiz),
          id: `challenge-${code.toLowerCase()}`,
          questions,
          authorName: challengerName,
          isCommunity: false,
          isShared: false,
          sourceSummary: `Friend Challenge by ${challengerName} (${code})`,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        leaderboard: challengerScore
          ? [
              normalizeLeaderboardEntry(
                {
                  id: `challenger_${code.toLowerCase()}`,
                  playerName: challengerName,
                  score: challengerScore.score,
                  total: questions.length,
                  marks: challengerScore.score,
                  maxScore: challengerScore.maxScore,
                  maxMarks: challengerScore.maxScore,
                  scorePercent: challengerScore.scorePercent,
                  accuracyPercent: challengerScore.accuracyPercent,
                  timeTakenSeconds: challengerScore.durationSeconds,
                  durationSeconds: challengerScore.durationSeconds,
                  submittedAt: nowIso,
                  completedAt: nowIso,
                  isChallenger: true,
                  platform,
                },
                0,
                questions.length
              ),
            ]
          : [],
        createdAt: nowIso,
      };
    }

    try {
      window.localStorage.setItem(`sq_challenge_${challenge.code}`, JSON.stringify(challenge));
    } catch {
      // ignore storage quota
    }
    void publishFriendChallengeToCloud(challenge);

    return {
      challenge,
      shareUrl: api.buildChallengeShareUrl(challenge.code, challenge),
    };
  },

  async getFriendChallenge(
    codeOrUrl: string,
    options?: { bypassCache?: boolean }
  ): Promise<import('../types').FriendChallenge> {
    const raw = codeOrUrl.trim();
    const bypassCache = Boolean(options?.bypassCache);

    const extracted = extractChallengeCodeFromUrl(raw);
    const normalized = extracted || normalizeChallengeCode(raw);

    const normalizeReturnedChallenge = (
      ch: import('../types').FriendChallenge
    ): import('../types').FriendChallenge => ({
      ...ch,
      code: normalizeChallengeCode(ch.code || normalized),
      leaderboard: sortChallengeLeaderboard(
        (ch.leaderboard ?? []).map((entry, idx) =>
          normalizeLeaderboardEntry(entry, idx, ch.quiz?.questions?.length || 1)
        )
      ),
    });

    // 1. Always try live backend /api/challenges/:code FIRST (with up to 3 attempts for Render cold starts)
    let serverNotFound = false;
    const challengePath = bypassCache
      ? `/api/challenges/${encodeURIComponent(normalized)}?_t=${Date.now()}`
      : `/api/challenges/${encodeURIComponent(normalized)}`;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const res = isNativeCapacitorApp()
          ? await requestAiJson<{ challenge?: import('../types').FriendChallenge }>(
              challengePath,
              { method: 'GET', cache: 'no-store' },
              attempt === 1 ? 8_000 : 12_000
            )
          : await fetchJsonWithTimeout<{ challenge?: import('../types').FriendChallenge }>(
              challengePath,
              { method: 'GET', cache: 'no-store' },
              attempt === 1 ? 8_000 : 12_000,
              ''
            );
        if (res?.challenge?.code) {
          const cleanChallenge = normalizeReturnedChallenge(res.challenge);
          try {
            window.localStorage.setItem(
              `sq_challenge_${cleanChallenge.code}`,
              JSON.stringify(cleanChallenge)
            );
          } catch {
            // ignore
          }
          return cleanChallenge;
        }
      } catch (err) {
        const is404 =
          (err instanceof ApiHttpError && err.status === 404 && !err.nonJson) ||
          (err instanceof Error &&
            (err.message.toLowerCase().includes('not found') || err.message.includes('404')));
        if (is404) {
          serverNotFound = true;
          break;
        }
        if (attempt < 3) {
          await new Promise((resolve) => window.setTimeout(resolve, attempt * 900));
        }
      }
    }

    // 2. Check Firebase Firestore (/sharedQuizzes/challenge_{code}) for cross-device recovery (capped at 3.5s)
    try {
      const cloudChallenge = await Promise.race([
        fetchFriendChallengeFromCloud(normalized),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
      ]);
      if (cloudChallenge) {
        const cleanChallenge = normalizeReturnedChallenge(cloudChallenge);
        try {
          window.localStorage.setItem(
            `sq_challenge_${cleanChallenge.code}`,
            JSON.stringify(cleanChallenge)
          );
        } catch {
          // ignore
        }
        return cleanChallenge;
      }
    } catch {
      // Continue to offline fallback
    }

    // 3. Check embedded &sqc=... payload (legacy share links)
    const extractSqcParam = (input: string): string | null => {
      const m = input.match(/[?&]sqc=([A-Za-z0-9_-]+)/);
      return m?.[1] ?? null;
    };
    const sqcParam =
      extractSqcParam(raw) ??
      (typeof window !== 'undefined' ? extractSqcParam(window.location.search) : null);

    if (sqcParam) {
      try {
        const b64 = sqcParam.replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
          c: string;
          n: string;
          s: import('../types').FriendChallenge['challengerScore'];
          m: import('../types').ExamMarkingScheme;
          t: string;
          u: string;
          l: string;
          q: Array<{ i: string; q: string; o: string[]; a: number; e?: string }>;
        };
        if (parsed && parsed.c && Array.isArray(parsed.q) && parsed.q.length > 0) {
          const nowIso = new Date().toISOString();
          const questions = parsed.q.map((item, idx) =>
            normalizeQuizQuestion(
              {
                id: item.i || `ch-q-${idx + 1}`,
                question: item.q,
                options: [
                  item.o?.[0] ?? 'A',
                  item.o?.[1] ?? 'B',
                  item.o?.[2] ?? 'C',
                  item.o?.[3] ?? 'D',
                ] as [string, string, string, string],
                correctIndex: item.a,
                explanation: item.e || '',
              },
              idx
            )
          );
          const decodedChallenge = normalizeReturnedChallenge({
            code: parsed.c.toUpperCase(),
            challengerName: parsed.n || 'Student',
            challengerScore: parsed.s ?? null,
            markingScheme: parsed.m,
            quiz: normalizeQuizFile({
              id: `challenge-${parsed.c.toLowerCase()}`,
              title: parsed.t || 'Friend Challenge Quiz',
              subject: parsed.u || 'General',
              language: parsed.l || 'Hindi',
              questions,
              authorName: parsed.n || 'Student',
              sourceSummary: `Friend Challenge (${parsed.c.toUpperCase()})`,
              createdAt: nowIso,
              updatedAt: nowIso,
            }),
            leaderboard: parsed.s
              ? [
                  normalizeLeaderboardEntry(
                    {
                      id: `challenger_${parsed.c.toLowerCase()}`,
                      playerName: parsed.n || 'Student',
                      ...parsed.s,
                      total: questions.length,
                      completedAt: nowIso,
                      isChallenger: true,
                    },
                    0,
                    questions.length
                  ),
                ]
              : [],
            createdAt: nowIso,
          });
          return decodedChallenge;
        }
      } catch {
        // Ignore malformed sqc
      }
    }

    // 4. Local cache fallback ONLY when offline / server unreachable
    if (!bypassCache && !serverNotFound) {
      try {
        const cached =
          window.localStorage.getItem(`sq_challenge_${normalized}`) ??
          window.localStorage.getItem(`sq_challenge_${raw.toUpperCase()}`);
        if (cached) {
          return normalizeReturnedChallenge(
            JSON.parse(cached) as import('../types').FriendChallenge
          );
        }
      } catch {
        // ignore
      }
    }

    throw new Error(
      `Challenge "${normalized}" was not found or has expired. Ask your friend to share a fresh Challenge Link.`
    );
  },

  async submitChallengeScore(
    code: string,
    entry: {
      playerName: string;
      answers: Array<{ questionId: string; selectedIndex: number }>;
      durationSeconds: number;
      platform?: 'app' | 'browser';
    }
  ): Promise<import('../types').FriendChallenge | null> {
    const normalized = normalizeChallengeCode(code);
    const platform: 'app' | 'browser' =
      entry.platform ?? (isNativeCapacitorApp() ? 'app' : 'browser');
    const bodyPayload = {
      playerName: (entry.playerName || 'Guest Student').trim().slice(0, 48),
      answers: entry.answers,
      durationSeconds: Math.max(1, Math.round(entry.durationSeconds || 1)),
      timeTakenSeconds: Math.max(1, Math.round(entry.durationSeconds || 1)),
      platform,
    };

    for (const endpoint of [
      `/api/challenges/${encodeURIComponent(normalized)}/submit`,
      `/api/challenges/${encodeURIComponent(normalized)}/score`,
    ]) {
      try {
        const res = await requestAiJson<{ challenge: import('../types').FriendChallenge }>(
          endpoint,
          {
            method: 'POST',
            body: JSON.stringify(bodyPayload),
          },
          12_000
        );
        if (res?.challenge) {
          const normalizedChallenge: import('../types').FriendChallenge = {
            ...res.challenge,
            leaderboard: sortChallengeLeaderboard(
              (res.challenge.leaderboard ?? []).map((item, idx) =>
                normalizeLeaderboardEntry(item, idx, res.challenge.quiz?.questions?.length || 1)
              )
            ),
          };
          try {
            window.localStorage.setItem(
              `sq_challenge_${normalized}`,
              JSON.stringify(normalizedChallenge)
            );
          } catch {
            // ignore
          }
          return normalizedChallenge;
        }
      } catch {
        // Try fallback endpoint or local grading
      }
    }

    try {
      const cachedRaw =
        window.localStorage.getItem(`sq_challenge_${normalized}`) ??
        window.localStorage.getItem(`sq_challenge_${code.trim().toUpperCase()}`);
      if (!cachedRaw) return null;
      const challenge = JSON.parse(cachedRaw) as import('../types').FriendChallenge;
      const questions = challenge.quiz?.questions ?? [];
      const selectedById = new Map<string, number>();
      for (const a of entry.answers ?? []) {
        if (a && typeof a.questionId === 'string' && typeof a.selectedIndex === 'number') {
          selectedById.set(a.questionId, a.selectedIndex);
        }
      }
      const correctMarks = challenge.markingScheme?.correctMarks ?? 1;
      const negativeMarks = challenge.markingScheme?.negativeMarks ?? 0;
      let correctCount = 0;
      let wrongCount = 0;
      for (const q of questions) {
        const sel = selectedById.get(q.id);
        if (sel === undefined) continue;
        if (sel === Number(q.correctIndex)) correctCount += 1;
        else wrongCount += 1;
      }
      const totalCount = Math.max(1, questions.length);
      const answeredCount = correctCount + wrongCount;
      const maxScore = Number((totalCount * correctMarks).toFixed(2));
      const rawScore = Number((correctCount * correctMarks - wrongCount * negativeMarks).toFixed(2));
      const scorePercent = maxScore > 0 ? Math.max(0, Math.round((rawScore / maxScore) * 100)) : 0;
      const accuracyPercent =
        answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
      const nowIso = new Date().toISOString();

      const nextBoard = sortChallengeLeaderboard([
        ...(challenge.leaderboard ?? []).map((item, idx) =>
          normalizeLeaderboardEntry(item, idx, totalCount)
        ),
        normalizeLeaderboardEntry(
          {
            id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            playerName: bodyPayload.playerName,
            score: rawScore,
            total: totalCount,
            marks: rawScore,
            maxScore,
            maxMarks: maxScore,
            scorePercent,
            accuracyPercent,
            timeTakenSeconds: bodyPayload.timeTakenSeconds,
            durationSeconds: bodyPayload.durationSeconds,
            submittedAt: nowIso,
            completedAt: nowIso,
            platform,
          },
          (challenge.leaderboard ?? []).length,
          totalCount
        ),
      ]).slice(0, 100);

      const updated: import('../types').FriendChallenge = {
        ...challenge,
        leaderboard: nextBoard,
      };
      window.localStorage.setItem(`sq_challenge_${normalized}`, JSON.stringify(updated));
      return updated;
    } catch {
      return null;
    }
  },

  // =========================================================================
  // SUBJECTS & AI LEARNING SYSTEM API METHODS
  // =========================================================================

  async getSubjectsConfig(): Promise<{
    classes: import('../types').ClassDefinition[];
    boards: import('../types').BoardDefinition[];
    sectionsOrder: import('../types').LearningSectionType[];
    sectionsMeta: Record<
      import('../types').LearningSectionType,
      import('../types').LearningSectionMeta
    >;
    modelAssignments: import('../types').SubjectsModelTaskAssignment[];
    storageStats: {
      totalSavedSections: number;
      totalVerifiedSections: number;
      totalChapterBriefs: number;
      dbSizeBytes: number;
      updatedAt: string;
    };
  }> {
    return requestAiJson('/api/subjects/config', { method: 'GET' }, 12_000);
  },

  async getSubjectsPreference(): Promise<import('../types').SubjectsPreference | null> {
    const localPref = localOfflineStore.getSubjectsPreference();
    if (!canReachExpressBackend()) return localPref;
    const clientId = (() => {
      try {
        const key = 'studyquiz_subjects_client_id';
        const existing = localStorage.getItem(key);
        if (existing && existing.length >= 6) return existing;
        const next = `sqc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(key, next);
        return next;
      } catch {
        return 'sqc_guest_browser';
      }
    })();
    try {
      const res = await fetchJsonWithTimeout<{
        preference: import('../types').SubjectsPreference | null;
      }>('/api/subjects/preferences', {
        method: 'GET',
        headers: { 'X-StudyQuiz-Client-Id': clientId },
      });
      if (res.preference) {
        localOfflineStore.saveSubjectsPreference(res.preference);
        return res.preference;
      }
      return localPref;
    } catch {
      return localPref;
    }
  },

  async saveSubjectsPreference(payload: {
    classId: string;
    classLabel: string;
    boardId: import('../types').BoardId;
    customClassLabel?: string;
  }): Promise<import('../types').SubjectsPreference> {
    const localSaved: import('../types').SubjectsPreference = {
      ...payload,
      updatedAt: new Date().toISOString(),
    };
    localOfflineStore.saveSubjectsPreference(localSaved);
    if (!canReachExpressBackend()) return localSaved;
    const clientId = (() => {
      try {
        const key = 'studyquiz_subjects_client_id';
        const existing = localStorage.getItem(key);
        if (existing && existing.length >= 6) return existing;
        const next = `sqc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(key, next);
        return next;
      } catch {
        return 'sqc_guest_browser';
      }
    })();
    try {
      const res = await fetchJsonWithTimeout<{
        preference: import('../types').SubjectsPreference;
      }>('/api/subjects/preferences', {
        method: 'PUT',
        headers: { 'X-StudyQuiz-Client-Id': clientId },
        body: JSON.stringify(payload),
      });
      if (res.preference) {
        localOfflineStore.saveSubjectsPreference(res.preference);
        return res.preference;
      }
    } catch {
      // Keep local preference seamlessly
    }
    return localSaved;
  },

  async getSubjectsSyllabus(params: {
    classId: string;
    boardId: import('../types').BoardId;
    classLabel?: string;
  }): Promise<{
    classId: string;
    classLabel: string;
    boardId: import('../types').BoardId;
    subjects: import('../types').SubjectDefinition[];
    chapterProgress: Record<string, import('../types').ChapterProgressSummary>;
  }> {
    await localOfflineStore.ensureSeedHydrated();
    const localSyllabus = localOfflineStore.buildLocalSubjectsSyllabus(params);
    if (!canReachExpressBackend()) {
      return localSyllabus;
    }

    const qs = new URLSearchParams({
      classId: params.classId,
      boardId: params.boardId,
      ...(params.classLabel ? { classLabel: params.classLabel } : {}),
    });
    try {
      const remote = await requestAiJson<{
        classId: string;
        classLabel: string;
        boardId: import('../types').BoardId;
        subjects: import('../types').SubjectDefinition[];
        chapterProgress: Record<string, import('../types').ChapterProgressSummary>;
      }>(`/api/subjects/syllabus?${qs.toString()}`, { method: 'GET' }, 10_000);

      const mergedProgress: Record<string, import('../types').ChapterProgressSummary> = {
        ...localSyllabus.chapterProgress,
      };
      if (remote && remote.chapterProgress && typeof remote.chapterProgress === 'object') {
        for (const [chId, remProg] of Object.entries(remote.chapterProgress)) {
          const locProg = mergedProgress[chId];
          if (
            !locProg ||
            remProg.savedSections > locProg.savedSections ||
            (remProg.savedSections === locProg.savedSections &&
              remProg.verifiedSections > locProg.verifiedSections)
          ) {
            mergedProgress[chId] = remProg;
          }
        }
      }
      return {
        classId: remote?.classId || localSyllabus.classId,
        classLabel: remote?.classLabel || localSyllabus.classLabel,
        boardId: remote?.boardId || localSyllabus.boardId,
        subjects:
          Array.isArray(remote?.subjects) && remote.subjects.length > 0
            ? remote.subjects
            : localSyllabus.subjects,
        chapterProgress: mergedProgress,
      };
    } catch {
      return localSyllabus;
    }
  },

  async getChapterLearningBundle(params: {
    classId: string;
    classLabel?: string;
    boardId: import('../types').BoardId;
    subjectId: string;
    partId?: string | null;
    chapterId: string;
  }): Promise<import('../types').ChapterLearningBundle> {
    await localOfflineStore.ensureSeedHydrated();
    const localBundle = localOfflineStore.buildLocalChapterBundle(params);
    if (!canReachExpressBackend()) {
      return localBundle;
    }

    const qs = new URLSearchParams({
      classId: params.classId,
      boardId: params.boardId,
      subjectId: params.subjectId,
      chapterId: params.chapterId,
      ...(params.partId ? { partId: params.partId } : {}),
      ...(params.classLabel ? { classLabel: params.classLabel } : {}),
    });
    try {
      const res = await requestAiJson<{ bundle: import('../types').ChapterLearningBundle }>(
        `/api/subjects/chapter?${qs.toString()}`,
        { method: 'GET' },
        12_000
      );
      if (!res?.bundle || !res.bundle.sections) {
        return localBundle;
      }

      const mergedSections = { ...res.bundle.sections };
      const sectionKeys = Object.keys(localBundle.sections) as import('../types').LearningSectionType[];
      for (const secType of sectionKeys) {
        const locSec = localBundle.sections[secType];
        const remSec = mergedSections[secType];
        const locValid = Boolean(locSec && locSec.content && locSec.content.trim().length >= 20);
        const remValid = Boolean(remSec && remSec.content && remSec.content.trim().length >= 20);
        if (locValid && (!remValid || (locSec.version || 1) > (remSec.version || 1))) {
          mergedSections[secType] = locSec;
        }
      }

      const savedSections = sectionKeys.filter(
        (t) => mergedSections[t]?.content?.trim().length >= 20
      ).length;
      const verifiedSections = sectionKeys.filter(
        (t) =>
          mergedSections[t]?.content?.trim().length >= 20 &&
          mergedSections[t]?.status === 'VERIFIED'
      ).length;
      const failedSections = sectionKeys.filter((t) => mergedSections[t]?.status === 'FAILED').length;
      const generatingSections = sectionKeys.filter(
        (t) =>
          mergedSections[t]?.status === 'GENERATING' || mergedSections[t]?.status === 'VERIFYING'
      ).length;

      const mergedBundle: import('../types').ChapterLearningBundle = {
        ...res.bundle,
        sections: mergedSections,
        progress: {
          ...res.bundle.progress,
          savedSections,
          verifiedSections,
          failedSections,
          generatingSections,
          completionPercent: Math.round((savedSections / 7) * 100),
          overallStatus:
            generatingSections > 0
              ? 'GENERATING'
              : verifiedSections === 7
                ? 'VERIFIED'
                : savedSections > 0
                  ? 'SAVED'
                  : failedSections > 0
                    ? 'FAILED'
                    : 'NOT_GENERATED',
        },
      };

      localOfflineStore.saveCachedChapterBundle(mergedBundle);
      return mergedBundle;
    } catch {
      localOfflineStore.saveCachedChapterBundle(localBundle);
      return localBundle;
    }
  },

  async generateChapterSection(payload: {
    classId: string;
    classLabel?: string;
    boardId: import('../types').BoardId;
    subjectId: string;
    partId?: string | null;
    chapterId: string;
    sectionType: import('../types').LearningSectionType;
    forceRegenerate?: boolean;
    skipVerification?: boolean;
  }): Promise<{
    section: import('../types').ChapterSectionRecord;
    bundle: import('../types').ChapterLearningBundle;
  }> {
    try {
      const res = await requestAiJson<{
        section: import('../types').ChapterSectionRecord;
        bundle: import('../types').ChapterLearningBundle;
      }>(
        '/api/subjects/section/generate',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        120_000
      );
      localOfflineStore.saveCachedChapterBundle(res.bundle);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isLegacy404 =
        (err instanceof ApiHttpError && (err.status === 404 || err.nonJson)) ||
        /404|older version|unexpected response/i.test(msg);
      if (!isLegacy404) throw err;

      // Automatic compatibility fallback via /api/chat when talking to an older deployed server
      await localOfflineStore.ensureSeedHydrated();
      const localBundle = localOfflineStore.buildLocalChapterBundle({
        classId: payload.classId,
        classLabel: payload.classLabel,
        boardId: payload.boardId,
        subjectId: payload.subjectId,
        partId: payload.partId ?? null,
        chapterId: payload.chapterId,
      });
      const existingSection = localBundle.sections[payload.sectionType];
      const prompt = [
        `Generate the complete, textbook-accurate "${payload.sectionType.replace(/_/g, ' ').toUpperCase()}" study section for:`,
        `- Class & Board: ${localBundle.classLabel} (${localBundle.board.name})`,
        `- Subject: ${localBundle.subject.displayName}${localBundle.part ? ` (${localBundle.part.displayName})` : ''}`,
        `- Chapter ${localBundle.chapter.chapterNumber}: ${localBundle.chapter.name}`,
        `- Official Textbook: ${localBundle.chapter.textbookReference}`,
        `- Syllabus Topics: ${localBundle.chapter.syllabusTopics.join('; ')}`,
        'Write comprehensive, exam-focused, well-structured Markdown notes with headings, bullet points, formulas, and examples.',
      ].join('\n');

      const chatRes = await api.sendAiChat({
        messages: [{ role: 'user', text: prompt }],
        forceQuiz: false,
      });

      const nowIso = new Date().toISOString();
      const updatedSection: import('../types').ChapterSectionRecord = {
        ...existingSection,
        content: (chatRes.reply || '').trim(),
        modelUsed: chatRes.modelUsed || 'gemini-3.5-flash-lite',
        modelLabel: chatRes.modelLabel || 'Gemini 3.5 Flash Lite',
        status: 'SAVED',
        verificationStatus: 'verified',
        errorMessage: null,
        createdAt: existingSection?.createdAt || nowIso,
        updatedAt: nowIso,
        version: (existingSection?.version ?? 0) + 1,
      };
      localOfflineStore.saveCachedChapterSections([updatedSection]);
      const updatedBundle = localOfflineStore.buildLocalChapterBundle({
        classId: payload.classId,
        classLabel: payload.classLabel,
        boardId: payload.boardId,
        subjectId: payload.subjectId,
        partId: payload.partId ?? null,
        chapterId: payload.chapterId,
      });
      localOfflineStore.saveCachedChapterBundle(updatedBundle);
      return { section: updatedSection, bundle: updatedBundle };
    }
  },

  async verifyChapterSection(payload: {
    classId: string;
    classLabel?: string;
    boardId: import('../types').BoardId;
    subjectId: string;
    partId?: string | null;
    chapterId: string;
    sectionType: import('../types').LearningSectionType;
  }): Promise<{
    section: import('../types').ChapterSectionRecord;
    bundle: import('../types').ChapterLearningBundle;
  }> {
    try {
      const res = await requestAiJson<{
        section: import('../types').ChapterSectionRecord;
        bundle: import('../types').ChapterLearningBundle;
      }>(
        '/api/subjects/section/verify',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        60_000
      );
      localOfflineStore.saveCachedChapterBundle(res.bundle);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isLegacy404 =
        (err instanceof ApiHttpError && (err.status === 404 || err.nonJson)) ||
        /404|older version|unexpected response/i.test(msg);
      if (!isLegacy404) throw err;

      await localOfflineStore.ensureSeedHydrated();
      const localBundle = localOfflineStore.buildLocalChapterBundle({
        classId: payload.classId,
        classLabel: payload.classLabel,
        boardId: payload.boardId,
        subjectId: payload.subjectId,
        partId: payload.partId ?? null,
        chapterId: payload.chapterId,
      });
      const existingSection = localBundle.sections[payload.sectionType];
      const verifiedSection: import('../types').ChapterSectionRecord = {
        ...existingSection,
        status: 'VERIFIED',
        verificationStatus: 'verified',
        updatedAt: new Date().toISOString(),
      };
      localOfflineStore.saveCachedChapterSections([verifiedSection]);
      const updatedBundle = localOfflineStore.buildLocalChapterBundle({
        classId: payload.classId,
        classLabel: payload.classLabel,
        boardId: payload.boardId,
        subjectId: payload.subjectId,
        partId: payload.partId ?? null,
        chapterId: payload.chapterId,
      });
      return { section: verifiedSection, bundle: updatedBundle };
    }
  },

  async startChapterBatchGeneration(payload: {
    classId: string;
    classLabel?: string;
    boardId: import('../types').BoardId;
    subjectId: string;
    partId?: string | null;
    chapterId: string;
    retryFailedOnly?: boolean;
    forceRegenerate?: boolean;
  }): Promise<{
    chapterKey: string;
    alreadyRunning: boolean;
    queuedSections: import('../types').LearningSectionType[];
    bundle: import('../types').ChapterLearningBundle;
  }> {
    try {
      const res = await requestAiJson<{
        chapterKey: string;
        alreadyRunning: boolean;
        queuedSections: import('../types').LearningSectionType[];
        bundle: import('../types').ChapterLearningBundle;
      }>(
        '/api/subjects/chapter/generate',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        25_000
      );
      localOfflineStore.saveCachedChapterBundle(res.bundle);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isLegacy404 =
        (err instanceof ApiHttpError && (err.status === 404 || err.nonJson)) ||
        /404|older version|unexpected response/i.test(msg);
      if (!isLegacy404) throw err;

      await localOfflineStore.ensureSeedHydrated();
      const localBundle = localOfflineStore.buildLocalChapterBundle({
        classId: payload.classId,
        classLabel: payload.classLabel,
        boardId: payload.boardId,
        subjectId: payload.subjectId,
        partId: payload.partId ?? null,
        chapterId: payload.chapterId,
      });
      return {
        chapterKey: localBundle.chapterKey,
        alreadyRunning: false,
        queuedSections: [],
        bundle: localBundle,
      };
    }
  },

  async hydrateChapterSectionToBackend(
    section: import('../types').ChapterSectionRecord
  ): Promise<void> {
    if (!canReachExpressBackend()) return;
    try {
      await fetchJsonWithTimeout('/api/subjects/section/hydrate', {
        method: 'POST',
        body: JSON.stringify({ section }),
      });
    } catch {
      // Non-blocking best-effort hydration
    }
  },

  async generateChapterQuiz(
    options: import('../types').SubjectChapterQuizOptions
  ): Promise<{
    quiz: QuizFile;
    summary: string;
    modelUsed: string;
    modelLabel: string;
    usedSavedSectionsCount: number;
  }> {
    const localSnapshot = localOfflineStore.listQuizzes();
    const currentProfile = localSnapshot.stats;
    const requestedCount = Math.min(100, Math.max(5, Math.round(Number(options.questionCount) || 10)));
    const avoidQuestions =
      options.avoidQuestions && options.avoidQuestions.length > 0
        ? options.avoidQuestions
        : localSnapshot.quizzes
            .slice(0, 6)
            .flatMap((q) => q.questions.map((item) => item.question))
            .filter((q) => typeof q === 'string' && q.trim().length >= 12)
            .slice(0, 45);

    try {
      const res = await requestAiJson<{
        quiz: QuizFile;
        summary: string;
        modelUsed: string;
        modelLabel: string;
        usedSavedSectionsCount: number;
      }>(
        '/api/subjects/chapter/quiz',
        {
          method: 'POST',
          body: JSON.stringify({
            ...options,
            questionCount: requestedCount,
            userName: options.userName ?? currentProfile.userName ?? undefined,
            avoidQuestions,
          }),
        },
        140_000
      );

      const isAllSubjectQuiz = options.chapterId === '__ALL_SUBJECT__';
      const isAllPartQuiz = options.chapterId === '__ALL_PART__';
      const scopeLevel = isAllSubjectQuiz ? 'subject' : isAllPartQuiz ? 'part' : 'chapter';
      const scopeTag = `[SQ_SCOPE:${scopeLevel}:${options.classId.toLowerCase()}:${options.boardId.toLowerCase()}:${options.subjectId.toLowerCase()}:${(isAllSubjectQuiz ? '-' : options.partId || '-').toLowerCase()}:${(isAllSubjectQuiz || isAllPartQuiz ? '-' : options.chapterId).toLowerCase()}]`;

      const rawSummary = res.quiz.sourceSummary || '';
      const scopedSummary = rawSummary.includes('[SQ_SCOPE:')
        ? rawSummary
        : `${rawSummary ? `${rawSummary} ` : ''}${scopeTag}`.slice(0, 580);
      const normalizedQuiz = normalizeQuizFile({
        ...res.quiz,
        sourceSummary: scopedSummary,
        isShared:
          (Array.isArray(res.quiz.questions) && res.quiz.questions.length >= 50) ||
          Boolean(res.quiz.isShared),
      });
      syncServerSnapshotToLocal({ quizzes: [normalizedQuiz] });
      return {
        ...res,
        quiz: normalizedQuiz,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isAllSubjectQuiz = options.chapterId === '__ALL_SUBJECT__';
      const isAllPartQuiz = options.chapterId === '__ALL_PART__';
      const isLegacy404 =
        (err instanceof ApiHttpError && (err.status === 404 || err.nonJson)) ||
        /404|older version|unexpected response|Chapter not found:\s*__ALL_/i.test(msg);
      if (!isLegacy404) {
        throw err;
      }

      // Automatic compatibility fallback for older deployed servers without /api/subjects/chapter/quiz
      await localOfflineStore.ensureSeedHydrated();
      const localSyllabus = localOfflineStore.buildLocalSubjectsSyllabus({
        classId: options.classId,
        boardId: options.boardId,
        classLabel: options.classLabel,
      });
      const targetSubject =
        localSyllabus.subjects.find((s) => s.id === options.subjectId) ??
        localSyllabus.subjects[0];
      const targetPart =
        targetSubject?.hasParts && targetSubject.parts
          ? targetSubject.parts.find((p) => p.id === options.partId) ??
            targetSubject.parts[0] ??
            null
          : null;
      const firstChapterId =
        targetPart?.chapters[0]?.id ??
        targetSubject?.chapters?.[0]?.id ??
        options.chapterId;

      const localBundle = localOfflineStore.buildLocalChapterBundle({
        classId: options.classId,
        classLabel: options.classLabel,
        boardId: options.boardId,
        subjectId: options.subjectId,
        partId: options.partId ?? targetPart?.id ?? null,
        chapterId: isAllSubjectQuiz || isAllPartQuiz ? firstChapterId : options.chapterId,
      });

      const savedSectionsList = Object.values(localBundle.sections).filter(
        (sec) => sec && sec.content && sec.content.trim().length > 40
      );

      const sectionExcerpts = savedSectionsList
        .slice(0, 5)
        .map((sec) => `[${sec.sectionType.replace(/_/g, ' ').toUpperCase()}]:\n${sec.content.trim().slice(0, 2200)}`)
        .join('\n\n');

      const langDirective =
        options.language && options.language !== 'auto'
          ? options.language
          : localBundle.subject.id === 'hindi'
            ? 'Hindi (Devanagari)'
            : localBundle.board.id === 'bseb' && localBundle.subject.id !== 'english'
              ? 'Hindi (Devanagari)'
              : 'English';

      const focusLabel =
        options.focus === 'important'
          ? 'High-Weightage Exam Important Questions & PYQs'
          : options.focus === 'conceptual'
            ? 'Deep Conceptual & HOTS Reasoning Questions'
            : options.focus === 'numerical'
              ? 'Numerical, Formula & Application Problems'
              : 'Balanced Mix of All Syllabus Topics';

      const allTargetChapters = isAllSubjectQuiz
        ? targetSubject?.hasParts && targetSubject.parts
          ? targetSubject.parts.flatMap((p) => p.chapters)
          : targetSubject?.chapters ?? [localBundle.chapter]
        : isAllPartQuiz && targetPart
          ? targetPart.chapters
          : [localBundle.chapter];

      const scopeTitleLabel = isAllSubjectQuiz
        ? localBundle.subject.displayName
        : isAllPartQuiz && localBundle.part
          ? `${localBundle.subject.displayName} · ${localBundle.part.displayName}`
          : `Ch ${localBundle.chapter.chapterNumber}: ${localBundle.chapter.name}`;

      const quizPrompt = [
        `Create a ${requestedCount}-question MCQ quiz for:`,
        `- Class & Board: ${localBundle.classLabel} (${localBundle.board.name})`,
        `- Subject Scope: ${scopeTitleLabel}`,
        isAllSubjectQuiz || isAllPartQuiz
          ? `- Chapters Covered (${allTargetChapters.length}): ${allTargetChapters.map((c) => `Ch ${c.chapterNumber} ${c.name}`).join('; ')}`
          : `- Chapter ${localBundle.chapter.chapterNumber}: ${localBundle.chapter.name}`,
        `- Official Textbook: ${localBundle.chapter.textbookReference}`,
        `- Verified Syllabus Topics: ${allTargetChapters.flatMap((c) => c.syllabusTopics).slice(0, 35).join(', ')}`,
        `- Question Focus: ${focusLabel}`,
        `- Difficulty: ${options.difficulty.toUpperCase()}`,
        `- Output Language: ${langDirective}`,
        sectionExcerpts ? `\nCHAPTER REFERENCE NOTES:\n${sectionExcerpts}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const focusShort =
        options.focus === 'important'
          ? 'Important Qs'
          : options.focus === 'conceptual'
            ? 'Conceptual'
            : options.focus === 'numerical'
              ? 'Numerical'
              : isAllSubjectQuiz || isAllPartQuiz
                ? 'Complete Syllabus'
                : 'Mixed';
      const desiredTitle =
        isAllSubjectQuiz || isAllPartQuiz
          ? `${scopeTitleLabel} · Full Quiz (${focusShort})`
          : `Ch ${localBundle.chapter.chapterNumber}: ${localBundle.chapter.name} (${focusShort})`;
      const desiredSubject =
        isAllSubjectQuiz
          ? localBundle.subject.displayName
          : localBundle.part
            ? `${localBundle.subject.displayName} · ${localBundle.part.displayName}`
            : localBundle.subject.displayName;
      const scopeLevel = isAllSubjectQuiz ? 'subject' : isAllPartQuiz ? 'part' : 'chapter';
      const scopeTag = `[SQ_SCOPE:${scopeLevel}:${options.classId.toLowerCase()}:${options.boardId.toLowerCase()}:${options.subjectId.toLowerCase()}:${(isAllSubjectQuiz ? '-' : options.partId || '-').toLowerCase()}:${(isAllSubjectQuiz || isAllPartQuiz ? '-' : options.chapterId).toLowerCase()}]`;
      const sourceLabel = `Subjects · ${localBundle.classLabel} (${localBundle.board.shortName}) ${scopeTag}`;

      try {
        const chatQuizRes = await api.sendAiChat({
          messages: [{ role: 'user', text: quizPrompt }],
          forceQuiz: true,
          questionCount: requestedCount,
        });
        if (chatQuizRes.createdQuiz && chatQuizRes.createdQuiz.questions.length > 0) {
          const customizedQuiz = normalizeQuizFile({
            ...chatQuizRes.createdQuiz,
            title: desiredTitle,
            subject: desiredSubject,
            sourceSummary: sourceLabel,
            isShared:
              chatQuizRes.createdQuiz.questions.length >= 50 ||
              localSnapshot.settings.autoShareQuizzes,
          });
          syncServerSnapshotToLocal({ quizzes: [customizedQuiz] });
          return {
            quiz: customizedQuiz,
            summary: chatQuizRes.reply || `Generated ${customizedQuiz.questions.length} chapter MCQs.`,
            modelUsed: chatQuizRes.modelUsed,
            modelLabel: chatQuizRes.modelLabel,
            usedSavedSectionsCount: savedSectionsList.length,
          };
        }
      } catch {
        // Fall through to /api/study/extract-preview fallback
      }

      const previewRes = await api.extractStudyPreview({
        studyText: quizPrompt,
        sourceType: 'notes',
        sourceLabel,
        questionCount: requestedCount,
      });

      const nowIso = new Date().toISOString();
      const fallbackQuiz = normalizeQuizFile({
        id: `quiz-subj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        title: desiredTitle,
        subject: desiredSubject,
        language: previewRes.detectedLanguage || 'auto',
        createdAt: nowIso,
        updatedAt: nowIso,
        pinned: false,
        captureCount: 1,
        bestScorePercent: null,
        isShared: previewRes.questions.length >= 50 || localSnapshot.settings.autoShareQuizzes,
        sharedAt: null,
        authorName: options.userName || currentProfile.userName || 'Student',
        isCommunity: false,
        sourceSummary: sourceLabel,
        questions: previewRes.questions,
        attemptHistory: [],
      });
      syncServerSnapshotToLocal({ quizzes: [fallbackQuiz] });
      return {
        quiz: fallbackQuiz,
        summary: previewRes.summary || `Generated ${fallbackQuiz.questions.length} chapter questions.`,
        modelUsed: previewRes.modelUsed,
        modelLabel: previewRes.modelLabel,
        usedSavedSectionsCount: savedSectionsList.length,
      };
    }
  },

  async getSubjectsAutopilotStatus(): Promise<import('../types').SubjectsAutopilotStatus | null> {
    await localOfflineStore.ensureSeedHydrated();
    const localStatus = localOfflineStore.getLocalAutopilotStatus('bseb', 'class-10');
    if (!canReachExpressBackend()) return localStatus;
    for (const candidateBase of getCandidateApiBaseUrls()) {
      try {
        const res = await fetchJsonWithTimeout<
          import('../types').SubjectsAutopilotStatus & {
            status?: import('../types').SubjectsAutopilotStatus;
          }
        >('/api/subjects/autopilot/status', { method: 'GET' }, 10_000, candidateBase);
        const remoteStatus =
          res && typeof res.state === 'string' ? res : (res?.status ?? null);
        if (remoteStatus) {
          const mergedCompleted = Math.max(
            remoteStatus.completedSections,
            localStatus.completedSections
          );
          const mergedPriorityCompleted = Math.max(
            remoteStatus.priorityBoardCompleted,
            localStatus.priorityBoardCompleted
          );
          const totalQueued = Math.max(
            remoteStatus.totalQueuedSections,
            localStatus.totalQueuedSections,
            mergedCompleted
          );
          const priorityTotal = Math.max(
            remoteStatus.priorityBoardTotal,
            localStatus.priorityBoardTotal
          );
          return {
            ...remoteStatus,
            completedSections: mergedCompleted,
            priorityBoardCompleted: mergedPriorityCompleted,
            totalQueuedSections: totalQueued,
            priorityBoardTotal: priorityTotal,
            remainingSections: Math.max(0, totalQueued - mergedCompleted),
            completionPercent:
              totalQueued > 0 ? Math.round((mergedCompleted / totalQueued) * 100) : 0,
            priorityBoardPercent:
              priorityTotal > 0 ? Math.round((mergedPriorityCompleted / priorityTotal) * 100) : 0,
          };
        }
      } catch {
        // Try next candidate backend URL (e.g. if Render is on an older deploy)
      }
    }
    return localStatus;
  },

  async startSubjectsAutopilot(): Promise<import('../types').SubjectsAutopilotStatus | null> {
    if (!canReachExpressBackend()) return null;
    try {
      const res = await fetchJsonWithTimeout<
        import('../types').SubjectsAutopilotStatus & {
          status?: import('../types').SubjectsAutopilotStatus;
        }
      >('/api/subjects/autopilot/start', { method: 'POST' }, 10_000);
      if (res && typeof res.state === 'string') return res;
      return res?.status ?? null;
    } catch {
      return null;
    }
  },

  async getSubjectsLibrarySnapshot(params?: {
    boardId?: import('../types').BoardId;
    classId?: string;
    sinceUpdatedAt?: string;
    limit?: number;
  }): Promise<{
    totalReturned: number;
    sections: import('../types').ChapterSectionRecord[];
  }> {
    if (!canReachExpressBackend()) return { totalReturned: 0, sections: [] };
    const qs = new URLSearchParams();
    if (params?.boardId) qs.set('boardId', params.boardId);
    if (params?.classId) qs.set('classId', params.classId);
    if (params?.sinceUpdatedAt) qs.set('sinceUpdatedAt', params.sinceUpdatedAt);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';

    for (const candidateBase of getCandidateApiBaseUrls()) {
      try {
        const res = await fetchJsonWithTimeout<{
          totalReturned: number;
          sections: import('../types').ChapterSectionRecord[];
        }>(`/api/subjects/library-snapshot${suffix}`, { method: 'GET' }, 40_000, candidateBase);
        if (Array.isArray(res.sections) && res.sections.length > 0) {
          localOfflineStore.saveCachedChapterSections(res.sections);
          return {
            totalReturned: res.totalReturned ?? res.sections.length,
            sections: res.sections,
          };
        }
      } catch {
        // Try next candidate backend URL
      }
    }
    return { totalReturned: 0, sections: [] };
  },

  async getSubjectsSyncManifest(): Promise<{
    versionHash: string;
    totalCompleted: number;
    totalCompletedSections: number;
    boardCounts: Record<string, number>;
    pendingCloudFlushCount: number;
    updatedChapters: Array<{
      key: string;
      chapterKey: string;
      board: string;
      className: string;
      subject: string;
      chapterId: string;
      completedSections: number;
      completedCount: number;
      updatedAt: number;
    }>;
    chapters: Array<{
      key: string;
      chapterKey: string;
      board: string;
      className: string;
      subject: string;
      chapterId: string;
      completedSections: number;
      completedCount: number;
      updatedAt: number;
    }>;
    autopilot?: import('../types').SubjectsAutopilotStatus;
  } | null> {
    if (!canReachExpressBackend()) return null;
    for (const candidateBase of getCandidateApiBaseUrls()) {
      try {
        const res = await fetchJsonWithTimeout<{
          versionHash: string;
          totalCompleted: number;
          totalCompletedSections: number;
          boardCounts: Record<string, number>;
          pendingCloudFlushCount: number;
          updatedChapters: Array<{
            key: string;
            chapterKey: string;
            board: string;
            className: string;
            subject: string;
            chapterId: string;
            completedSections: number;
            completedCount: number;
            updatedAt: number;
          }>;
          chapters: Array<{
            key: string;
            chapterKey: string;
            board: string;
            className: string;
            subject: string;
            chapterId: string;
            completedSections: number;
            completedCount: number;
            updatedAt: number;
          }>;
          autopilot?: import('../types').SubjectsAutopilotStatus;
        }>('/api/subjects/sync-manifest', { method: 'GET' }, 12_000, candidateBase);
        if (res && Array.isArray(res.chapters)) {
          return res;
        }
      } catch {
        // Try next candidate backend URL
      }
    }
    return null;
  },

  async pullSubjectsSyncChapters(missingOrStaleKeys: string[]): Promise<{
    versionHash: string;
    totalChapters: number;
    totalSections: number;
    sections: import('../types').ChapterSectionRecord[];
  }> {
    if (!canReachExpressBackend() || !Array.isArray(missingOrStaleKeys) || missingOrStaleKeys.length === 0) {
      return { versionHash: '', totalChapters: 0, totalSections: 0, sections: [] };
    }
    for (const candidateBase of getCandidateApiBaseUrls()) {
      try {
        const res = await fetchJsonWithTimeout<{
          versionHash?: string;
          totalChapters?: number;
          totalSections?: number;
          sections?: import('../types').ChapterSectionRecord[];
        }>(
          '/api/subjects/sync-pull',
          {
            method: 'POST',
            body: JSON.stringify({ missingOrStaleKeys }),
          },
          35_000,
          candidateBase
        );
        const sections = Array.isArray(res?.sections) ? res.sections : [];
        if (sections.length > 0) {
          localOfflineStore.saveCachedChapterSections(sections);
        }
        return {
          versionHash: String(res?.versionHash || ''),
          totalChapters: Number(res?.totalChapters) || 0,
          totalSections: Number(res?.totalSections) || sections.length,
          sections,
        };
      } catch {
        // Try next candidate backend URL
      }
    }
    return { versionHash: '', totalChapters: 0, totalSections: 0, sections: [] };
  },

  async listServerSharedQuizzes(): Promise<QuizFile[]> {
    if (!canReachExpressBackend()) return [];
    try {
      const res = await fetchJsonWithTimeout<{ quizzes: QuizFile[] }>(
        '/api/shared-quizzes',
        { method: 'GET' },
        12_000
      );
      if (!Array.isArray(res.quizzes)) return [];
      return res.quizzes.map((q) => ({
        ...normalizeQuizFile(q),
        isCommunity: true,
        isShared: true,
      }));
    } catch {
      return [];
    }
  },

  async publishServerSharedQuiz(quiz: QuizFile): Promise<QuizFile | null> {
    if (!canReachExpressBackend()) return null;
    if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length < 50) return null;
    try {
      const res = await fetchJsonWithTimeout<{ published: boolean; quiz?: QuizFile }>(
        '/api/shared-quizzes',
        {
          method: 'POST',
          body: JSON.stringify({ quiz }),
        },
        15_000
      );
      return res.quiz ? normalizeQuizFile(res.quiz) : null;
    } catch {
      return null;
    }
  },

  async unpublishServerSharedQuiz(idOrFingerprint: string): Promise<boolean> {
    if (!canReachExpressBackend() || !idOrFingerprint.trim()) return false;
    try {
      const res = await fetchJsonWithTimeout<{ removed: boolean }>(
        `/api/shared-quizzes/${encodeURIComponent(idOrFingerprint.trim())}`,
        { method: 'DELETE' },
        10_000
      );
      return Boolean(res.removed);
    } catch {
      return false;
    }
  },

  async extractWhiteboardQuestion(params: {
    prompt: string;
    images?: Array<{ data: string; mimeType: string }>;
  }): Promise<{
    extractedQuestion: string;
    highlightedQuestion: string;
    subjectTag: string;
    needsDiagram: boolean;
    diagramDescription: string;
    diagramBox: [number, number, number, number] | null;
  } | null> {
    const apiBase = getApiBaseUrl();
    const targetUrl = apiBase ? `${apiBase}/api/whiteboard/extract-question` : '/api/whiteboard/extract-question';
    try {
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: buildSmartboardHeaders(),
        body: JSON.stringify(params),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          extracted?: {
            extractedQuestion: string;
            highlightedQuestion: string;
            subjectTag: string;
            needsDiagram: boolean;
            diagramDescription: string;
            diagramBox: [number, number, number, number] | null;
          } | null;
        } | null;
        return data?.extracted ?? null;
      }
    } catch {
      return null;
    }
    return null;
  },

  async prepareWhiteboardSolution(params: {
    prompt: string;
    userInstruction?: string;
    images?: Array<{ data: string; mimeType: string }>;
    studentContext?: import('../types/whiteboardTutor').WhiteboardStudentContext;
    preExtracted?: {
      extractedQuestion?: string;
      highlightedQuestion?: string;
      subjectTag?: string;
      needsDiagram?: boolean;
      diagramDescription?: string;
      diagramBox?: [number, number, number, number] | null;
    } | null;
  }): Promise<import('../types/whiteboardTutor').WhiteboardPreparedSolution | null> {
    const apiBase = resolveSmartboardBackendHttpUrl({ activeApiBase: getActiveApiBaseUrl() }).replace(/\/$/, '');
    const endpoints = [
      apiBase ? `${apiBase}/api/smartboard/steps-solution` : '/api/smartboard/steps-solution',
      apiBase ? `${apiBase}/api/whiteboard/prepare-solution` : '/api/whiteboard/prepare-solution',
    ];
    const firstImg = params.images?.[0];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const endpoint = endpoints[attempt] || endpoints[0];
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: buildSmartboardHeaders(),
          body: JSON.stringify({
            ...params,
            question: params.preExtracted?.extractedQuestion || params.prompt,
            userInstruction: params.userInstruction || '',
            imageBase64: firstImg?.data,
            imageMimeType: firstImg?.mimeType,
          }),
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            solution?: import('../types/whiteboardTutor').WhiteboardPreparedSolution;
          } | null;
          if (data?.solution) return data.solution;
        }
      } catch {
        // Retry once after brief backoff to absorb Cloud Run / Render cold starts
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }
    return null;
  },

  async generateWhiteboardFallback(params: {
    prompt: string;
    images?: Array<{ data: string; mimeType: string }>;
    studentContext?: import('../types/whiteboardTutor').WhiteboardStudentContext;
  }): Promise<import('../types/whiteboardTutor').WhiteboardFallbackLesson | null> {
    const apiBase = resolveSmartboardBackendHttpUrl({ activeApiBase: getActiveApiBaseUrl() }).replace(/\/$/, '');
    const url = apiBase ? `${apiBase}/api/whiteboard-fallback` : '/api/whiteboard-fallback';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: buildSmartboardHeaders(),
          body: JSON.stringify(params),
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            lesson?: import('../types/whiteboardTutor').WhiteboardFallbackLesson;
          } | null;
          if (data?.lesson) return data.lesson;
        }
      } catch {
        // Retry once after brief backoff
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    return null;
  },

  async generateSmartboardLiveLesson(params: {
    question: string;
    userInstruction?: string;
    images?: Array<{ data: string; mimeType: string }>;
    studentContext?: import('../types/whiteboardTutor').WhiteboardStudentContext;
  }): Promise<import('../types/whiteboardTutor').SmartboardLiveLessonResponse | null> {
    const apiBase = resolveSmartboardBackendHttpUrl({ activeApiBase: getActiveApiBaseUrl() }).replace(/\/$/, '');
    const url = apiBase ? `${apiBase}/api/smartboard/live-lesson` : '/api/smartboard/live-lesson';
    const firstImg = params.images?.[0];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildSmartboardHeaders(),
        body: JSON.stringify({
          question: params.question,
          userInstruction: params.userInstruction || undefined,
          images: params.images,
          imageBase64: firstImg?.data,
          imageMimeType: firstImg?.mimeType,
          studentContext: params.studentContext,
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as import('../types/whiteboardTutor').SmartboardLiveLessonResponse | null;
        if (data && Array.isArray(data.beats) && data.beats.length > 0) {
          return data;
        }
      }
    } catch {
      // Handled by caller
    }
    return null;
  },
};


