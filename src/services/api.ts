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
let keepAliveIntervalStarted = false;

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

class ApiHttpError extends Error {
  status: number;
  nonJson: boolean;
  constructor(message: string, status: number, nonJson = false) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.nonJson = nonJson;
  }
}

/** Silently wakes up Render free-tier server as soon as the app opens and keeps it warm while active */
export function warmUpAiServerInBackground(): void {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const base = getActiveApiBaseUrl();
  if (!base) return;

  if (!warmUpTriggered) {
    warmUpTriggered = true;
    void fetch(`${base}/api/health`, { method: 'GET', cache: 'no-store' }).catch(() => {
      // Silent warm-up only; ignore offline/network errors
    });
  }

  // Gentle 4-minute keep-alive ping ONLY while visible on external cloud servers (e.g. Android APK -> Render)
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
  // On standard web browsers (not Capacitor APK), never allow stale APK remote URLs to hijack same-origin API calls
  if (!isNativeCapacitorApp()) {
    try {
      window.localStorage.removeItem(REMOTE_API_URL_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }
  window.setTimeout(() => warmUpAiServerInBackground(), 600);
}

export function getActiveApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const custom = window.localStorage.getItem(CUSTOM_API_URL_KEY)?.trim().replace(/\/+$/, '');
    if (custom) return custom;
  }
  if (ENV_API_BASE_URL) return ENV_API_BASE_URL;

  // Only installed Capacitor Android APKs (running on https://localhost without Express)
  // should use discovered/default remote cloud server URLs. Web browsers MUST talk to their own origin!
  if (isNativeCapacitorApp()) {
    if (typeof window !== 'undefined') {
      const discovered = window.localStorage.getItem(REMOTE_API_URL_KEY)?.trim().replace(/\/+$/, '');
      if (discovered) return discovered;
    }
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
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new ApiHttpError(`Non-JSON response (${res.status})`, res.status, true);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : `Request failed (${res.status})`;
      throw new ApiHttpError(message, res.status, false);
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

async function requestAiJson<T>(url: string, init?: RequestInit): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are offline. Turn on Mobile Data or Wi-Fi to use AI features — all saved quizzes, CBT exams, flashcards, and Weak Bank still work offline!'
    );
  }

  const activeBase = getActiveApiBaseUrl();
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fetchJsonWithTimeout<T>(url, init, attempt === 1 ? 65_000 : 85_000);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const status = err instanceof ApiHttpError ? err.status : 0;

      // On Web browser, if a stale custom URL failed with network/CORS/404, immediately fall back to same-origin backend!
      if (
        !isNativeCapacitorApp() &&
        activeBase &&
        (status === 404 ||
          status >= 500 ||
          status === 0 ||
          msg.includes('Failed to fetch') ||
          msg.includes('NetworkError') ||
          msg.includes('Load failed'))
      ) {
        try {
          return await fetchJsonWithTimeout<T>(url, init, 75_000, '');
        } catch (sameOriginErr) {
          lastErr = sameOriginErr;
        }
      }

      // Real application/HTTP errors (400, 401, 403, 404, 413, 429, 500 JSON error) should surface directly — NEVER misreport them as "waking up"!
      if (err instanceof ApiHttpError && !err.nonJson && status >= 400 && status < 502) {
        throw err;
      }
      if (err instanceof ApiHttpError && status === 404) {
        throw err;
      }

      const isWakeupOrNetwork =
        isAbortOrTimeoutError(err) ||
        msg.includes('Failed to fetch') ||
        msg.includes('NetworkError') ||
        msg.includes('Load failed') ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        (err instanceof ApiHttpError && err.nonJson && status >= 500);

      if (isWakeupOrNetwork && attempt < maxAttempts) {
        // Actively wake up sleeping cloud server via /api/health BEFORE retrying the real payload!
        await waitForCloudServerAwake(activeBase, 50_000);
        continue;
      }

      if (isWakeupOrNetwork) {
        throw new Error(
          'Could not reach StudyQuiz AI server right now. Please check your internet connection and tap once more.'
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
    try {
      return await requestAiJson('/api/study/extract-preview', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          studentClass: currentProfile.studentClass ?? undefined,
        }),
      });
    } catch (err) {
      // Backward-compatible fallback for older deployed Render servers that only expose /api/chat
      const is404 = err instanceof ApiHttpError && err.status === 404;
      if (!is404) throw err;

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
        questions: quiz.questions,
        suggestedTitle: quiz.title || payload.sourceLabel || 'Extracted Quiz',
        detectedSubject: quiz.subject || 'General',
        detectedLanguage: quiz.language || 'auto',
        summary: chatRes.reply || `Extracted ${quiz.questions.length} questions.`,
        modelUsed: chatRes.modelUsed,
        modelLabel: chatRes.modelLabel,
      };
    }
  },

  async generateStructuredQuiz(payload: {
    subject: string;
    studentClass: string;
    chapter: string;
    questionCount: number;
    language?: string;
    availableChapters?: string[];
  }): Promise<{
    questions: QuizQuestion[];
    suggestedTitle: string;
    detectedSubject: string;
    detectedLanguage: string;
    summary: string;
    modelUsed: string;
    modelLabel: string;
  }> {
    try {
      return await requestAiJson('/api/study/generate-quiz', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const is404 = err instanceof ApiHttpError && err.status === 404;
      if (!is404) throw err;

      const currentProfile = localOfflineStore.listQuizzes().stats;
      const targetLang = (payload.language || 'Hindi').trim();
      const prompt = `Create a ${payload.questionCount}-question MCQ quiz for ${payload.studentClass}, Subject: ${payload.subject}, Chapter: ${payload.chapter}. Language: Write ALL questions, options, answers, and explanations strictly in ${targetLang}. Avoid duplicate questions and include verified answers and explanations.`;
      const chatRes = await requestAiJson<{
        createdQuiz: QuizFile | null;
        reply: string;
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
        modelUsed: chatRes.modelUsed,
        modelLabel: chatRes.modelLabel,
      };
    }
  },

  async curateImportantFlashcards(payload: {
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
    return requestAiJson('/api/flashcards/curate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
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

  buildChallengeShareUrl(code: string): string {
    const cleanCode = code.trim().toUpperCase();
    if (
      typeof window !== 'undefined' &&
      window.location?.origin &&
      /^https?:\/\//i.test(window.location.origin) &&
      !window.location.hostname.includes('localhost')
    ) {
      return `${window.location.origin}/?challenge=${encodeURIComponent(cleanCode)}`;
    }
    const base = getActiveApiBaseUrl() || DEFAULT_PRODUCTION_API_URL;
    return `${base.replace(/\/+$/, '')}/?challenge=${encodeURIComponent(cleanCode)}`;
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
    const res = await requestAiJson<{ challenge: import('../types').FriendChallenge }>(
      '/api/challenges',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    try {
      window.localStorage.setItem(
        `sq_challenge_${res.challenge.code}`,
        JSON.stringify(res.challenge)
      );
    } catch {
      // ignore storage quota
    }
    return {
      challenge: res.challenge,
      shareUrl: api.buildChallengeShareUrl(res.challenge.code),
    };
  },

  async getFriendChallenge(code: string): Promise<import('../types').FriendChallenge> {
    const clean = code.trim().toUpperCase();
    const normalized = clean.startsWith('SQ-') ? clean : `SQ-${clean.replace(/^SQ-?/i, '')}`;
    try {
      const res = await requestAiJson<{ challenge: import('../types').FriendChallenge }>(
        `/api/challenges/${encodeURIComponent(normalized)}`,
        { method: 'GET' }
      );
      return res.challenge;
    } catch (err) {
      try {
        const cached =
          window.localStorage.getItem(`sq_challenge_${normalized}`) ??
          window.localStorage.getItem(`sq_challenge_${clean}`);
        if (cached) {
          return JSON.parse(cached) as import('../types').FriendChallenge;
        }
      } catch {
        // ignore
      }
      throw err;
    }
  },

  async submitChallengeScore(
    code: string,
    entry: {
      playerName: string;
      score: number;
      maxScore: number;
      scorePercent: number;
      accuracyPercent: number;
      durationSeconds: number;
    }
  ): Promise<import('../types').FriendChallenge | null> {
    try {
      const clean = code.trim().toUpperCase();
      const res = await requestAiJson<{ challenge: import('../types').FriendChallenge }>(
        `/api/challenges/${encodeURIComponent(clean)}/score`,
        {
          method: 'POST',
          body: JSON.stringify(entry),
        }
      );
      return res.challenge;
    } catch {
      return null;
    }
  },
};
