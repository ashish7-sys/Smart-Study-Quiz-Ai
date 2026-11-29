import type {
  AdminStatusResponse,
  AppSettings,
  QuizAttemptSummary,
  QuizFile,
  QuizQuestion,
  ReviewRating,
  SourceType,
  StudyProfileStats,
} from '../types';
import { isNativeCapacitorApp } from '../firebase';
import { DEFAULT_PRODUCTION_API_URL } from '../config/appVersion';
import { localOfflineStore, syncServerSnapshotToLocal } from './localOfflineStore';

const CUSTOM_API_URL_KEY = 'studyquiz_custom_api_url';
const REMOTE_API_URL_KEY = 'studyquiz_remote_api_url';
const ENV_API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') || '';

let backendOfflineUntilMs = 0;
let warmUpTriggered = false;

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

/** Silently wakes up Render free-tier server as soon as the app opens so AI Chat & Scan reply fast */
export function warmUpAiServerInBackground(): void {
  if (warmUpTriggered || typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const base = getActiveApiBaseUrl();
  if (!base) return;
  warmUpTriggered = true;
  void fetch(`${base}/api/health`, { method: 'GET', cache: 'no-store' }).catch(() => {
    // Silent warm-up only; ignore offline/network errors
  });
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => warmUpAiServerInBackground(), 800);
}

export function getActiveApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const custom = window.localStorage.getItem(CUSTOM_API_URL_KEY)?.trim().replace(/\/+$/, '');
    if (custom) return custom;
  }
  if (ENV_API_BASE_URL) return ENV_API_BASE_URL;
  if (typeof window !== 'undefined') {
    const discovered = window.localStorage.getItem(REMOTE_API_URL_KEY)?.trim().replace(/\/+$/, '');
    if (discovered) return discovered;
  }
  // Pre-configured cloud backend for installed Android APKs so users never have to configure a URL
  if (isNativeCapacitorApp()) {
    return DEFAULT_PRODUCTION_API_URL;
  }
  return '';
}

export function setCustomApiBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const cleaned = url.trim().replace(/\/+$/, '');
  if (cleaned) {
    window.localStorage.setItem(CUSTOM_API_URL_KEY, cleaned);
  } else {
    window.localStorage.removeItem(CUSTOM_API_URL_KEY);
  }
  backendOfflineUntilMs = 0;
}

export function setDiscoveredApiBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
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
  const timer = window.setTimeout(() => controller.abort(new Error('Health check timed out')), 25_000);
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
    backendOfflineUntilMs = 0;
    return { ok: true, url: base, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      url: base,
      latencyMs: Date.now() - started,
      error: isAbortOrTimeoutError(err)
        ? 'Connection timed out (free servers can take ~30-50s to wake up — tap Test again).'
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
  // Inside installed Capacitor Android APK (https://localhost), there is NO local Express server
  // unless an explicit public backend URL is configured.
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
  timeoutMs = 4500
): Promise<T> {
  const baseUrl = getActiveApiBaseUrl();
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
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Non-JSON response (${res.status})`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : `Request failed (${res.status})`;
      throw new Error(message);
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

async function requestAiJson<T>(url: string, init?: RequestInit): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are offline. Turn on Mobile Data, Wi-Fi, or Bluetooth internet to use AI features — all saved quizzes, CBT exams, flashcards, and Weak Bank still work offline!'
    );
  }

  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      // Generous timeout so Render free-tier cold starts (35-55s) succeed smoothly without aborting
      return await fetchJsonWithTimeout<T>(url, init, attempt === 1 ? 65_000 : 75_000);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const isTransient =
        isAbortOrTimeoutError(err) ||
        msg.includes('Failed to fetch') ||
        msg.includes('NetworkError') ||
        msg.includes('Load failed') ||
        msg.includes('Non-JSON response') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504');

      // Retry once cleanly to handle Render free-tier cold start or brief mobile network handoff
      if (isTransient && attempt < maxAttempts) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        continue;
      }

      if (isTransient) {
        throw new Error(
          'StudyQuiz AI cloud server is waking up (free servers take ~30–50s on first message). Please send your message once more — it will reply fast now!'
        );
      }
      throw err;
    }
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

  createWeakPracticeQuiz(
    questionIds: string[]
  ): Promise<{ quiz: QuizFile; stats: StudyProfileStats }> {
    return fetchJsonWithTimeout('/api/quizzes/weak-practice', {
      method: 'POST',
      body: JSON.stringify({ questionIds }),
    });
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
    const currentProfile = localOfflineStore.listQuizzes().stats;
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
        studentClass: currentProfile.studentClass ?? undefined,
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

  explainQuestionFull(payload: {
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
    modelUsed: string;
    modelLabel: string;
    poolUsed: string;
  }> {
    return requestAiJson('/api/explain-question', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  askTutor(payload: {
    question: string;
    options: string[];
    correctOption: string;
    explanation: string;
    userDoubt: string;
  }): Promise<{ answer: string; modelUsed?: string; modelLabel?: string; poolUsed?: string }> {
    return requestAiJson('/api/tutor/explain', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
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

  async sendAiChat(payload: {
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
    images?: Array<{
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      data: string;
      label?: string;
    }>;
    forceQuiz?: boolean;
    questionCount?: number;
  }): Promise<{
    mode: 'chat' | 'quiz';
    reply: string;
    createdQuiz: QuizFile | null;
    stats?: StudyProfileStats;
    modelUsed: string;
    modelLabel: string;
    poolUsed: string;
  }> {
    const currentProfile = localOfflineStore.listQuizzes().stats;
    const res = await requestAiJson<{
      mode: 'chat' | 'quiz';
      reply: string;
      createdQuiz: QuizFile | null;
      stats?: StudyProfileStats;
      modelUsed: string;
      modelLabel: string;
      poolUsed: string;
    }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        userName: currentProfile.userName ?? undefined,
        studentClass: currentProfile.studentClass ?? undefined,
      }),
    });
    if (res?.createdQuiz) {
      syncServerSnapshotToLocal({ quizzes: [res.createdQuiz] });
    }
    return {
      ...res,
      stats: localOfflineStore.listQuizzes().stats,
    };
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

  updateAiModels(payload: {
    aiRouter?: import('../types').AiRouterSettings;
    clearCooldowns?: boolean;
  }): Promise<{
    pools: import('../types').AiPoolRuntimeInfo[];
    settings: AppSettings;
  }> {
    return withLocalFallback(
      () =>
        fetchJsonWithTimeout<{
          pools: import('../types').AiPoolRuntimeInfo[];
          settings: AppSettings;
        }>('/api/ai/models', {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }),
      () => ({
        pools: [],
        settings: localOfflineStore.updateSettings(
          payload.aiRouter ? { aiRouter: payload.aiRouter } : {}
        ).settings,
      })
    );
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
};
