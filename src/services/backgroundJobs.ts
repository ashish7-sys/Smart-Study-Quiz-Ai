import type {
  AiChatMessage,
  AiChatSession,
  QuizFile,
  VideoStudyAnalysisResult,
} from '../types';
import { getActiveApiBaseUrl } from './api';
import { isNativeCapacitorApp } from '../firebase';
import { isNativeAndroidOverlayAvailable, nativeFloatingOverlay } from './nativeFloatingOverlay';

export type ClientBgJobKind =
  | 'chat'
  | 'video_analyze'
  | 'generate_quiz'
  | 'extract_preview'
  | 'explain_question'
  | 'ask_tutor'
  | 'curate_flashcards';

export type ClientBgJobStatus = 'running' | 'completed' | 'failed';

export interface TrackedBackgroundJob {
  id: string;
  kind: ClientBgJobKind;
  label: string;
  status: ClientBgJobStatus;
  progressMessage?: string;
  meta?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  applied?: boolean;
  savedQuizId?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

const DEVICE_KEY_STORAGE = 'sq_bg_device_client_key_v1';
const JOBS_STORAGE_PREFIX = 'sq_bg_jobs_v1_';
const LAST_VIDEO_RESULT_KEY = 'sq_video_last_result_v1';
const FULL_EXPLAIN_CACHE_KEY = 'sq_full_explain_cache_v1';
const TUTOR_REPLY_CACHE_KEY = 'sq_tutor_reply_cache_v1';
const CHAT_HISTORY_PREFIX = 'sq_chat_history_v1_';
const CHAT_SESSIONS_PREFIX = 'sq_chat_sessions_v2_';

let activeUidScope: string | null = null;
let promptedBgNotificationPermissionThisSession = false;

function ensureBgNotificationPermissionBestEffort(): void {
  if (promptedBgNotificationPermissionThisSession || !isNativeAndroidOverlayAvailable()) return;
  promptedBgNotificationPermissionThisSession = true;
  void nativeFloatingOverlay
    .checkPermissions()
    .then((status) => {
      if (!status.notificationGranted) {
        return nativeFloatingOverlay.requestNotificationPermission();
      }
      return undefined;
    })
    .catch(() => {
      // Non-fatal: background job still runs even if notification prompt is declined
    });
}
const listeners = new Set<() => void>();
const jobCompletedListeners = new Set<(job: TrackedBackgroundJob) => void>();

function generateDeviceClientKey(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `dev_${hex}`;
}

export function getBackgroundClientKey(): string {
  if (activeUidScope) {
    const cleanUid = activeUidScope.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (cleanUid.length >= 8) return `u_${cleanUid}`;
  }
  if (typeof window === 'undefined') return 'dev_ssr_fallback_key';
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY_STORAGE);
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const created = generateDeviceClientKey();
    window.localStorage.setItem(DEVICE_KEY_STORAGE, created);
    return created;
  } catch {
    return 'dev_local_fallback_key';
  }
}

export function setBackgroundJobUserScope(uid: string | null): void {
  activeUidScope = uid && uid.trim() ? uid.trim() : null;
  notifyListeners();
}

function getJobsStorageKey(): string {
  return `${JOBS_STORAGE_PREFIX}${getBackgroundClientKey()}`;
}

export function getTrackedBackgroundJobs(): TrackedBackgroundJob[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getJobsStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as TrackedBackgroundJob[];
  } catch {
    return [];
  }
}

function writeTrackedBackgroundJobs(jobs: TrackedBackgroundJob[]): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = [...jobs]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 30);
    window.localStorage.setItem(getJobsStorageKey(), JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
  notifyListeners();
}

function upsertTrackedJob(next: TrackedBackgroundJob): void {
  const list = getTrackedBackgroundJobs();
  const idx = list.findIndex((j) => j.id === next.id);
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] = {
      ...prev,
      ...next,
      applied: prev.applied || next.applied,
      savedQuizId: next.savedQuizId ?? prev.savedQuizId,
    };
  } else {
    list.unshift(next);
  }
  writeTrackedBackgroundJobs(list);
}

export function markBackgroundJobApplied(jobId: string, savedQuizId?: string): void {
  const list = getTrackedBackgroundJobs();
  const idx = list.findIndex((j) => j.id === jobId);
  if (idx < 0) return;
  list[idx] = {
    ...list[idx],
    applied: true,
    ...(savedQuizId ? { savedQuizId } : {}),
  };
  writeTrackedBackgroundJobs(list);
}

export function dismissTrackedBackgroundJob(jobId: string): void {
  const list = getTrackedBackgroundJobs().filter((j) => j.id !== jobId);
  writeTrackedBackgroundJobs(list);
  // Best-effort cleanup on server
  const base = getActiveApiBaseUrl();
  const target = base ? `${base}/api/jobs/${encodeURIComponent(jobId)}` : `/api/jobs/${encodeURIComponent(jobId)}`;
  void fetch(target, {
    method: 'DELETE',
    headers: { 'X-StudyQuiz-Client-Id': getBackgroundClientKey() },
  }).catch(() => {
    // Ignore offline delete failure
  });
}

function notifyListeners(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeBackgroundJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function onBackgroundJobCompleted(
  listener: (job: TrackedBackgroundJob) => void
): () => void {
  jobCompletedListeners.add(listener);
  return () => {
    jobCompletedListeners.delete(listener);
  };
}

function emitJobCompleted(job: TrackedBackgroundJob): void {
  for (const fn of jobCompletedListeners) {
    try {
      fn(job);
    } catch {
      // ignore
    }
  }
}

async function fetchJobEndpoint<T>(
  pathUrl: string,
  init: RequestInit = {},
  timeoutMs = 20_000
): Promise<{ ok: boolean; status: number; nonJson: boolean; data: T | null; error?: string }> {
  const base = getActiveApiBaseUrl();
  const resolved =
    pathUrl.startsWith('http://') || pathUrl.startsWith('https://')
      ? pathUrl
      : `${base}${pathUrl}`;

  const runFetch = async (url: string) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-StudyQuiz-Client-Id': getBackgroundClientKey(),
          ...(init.headers ?? {}),
        },
      });
      const ct = res.headers.get('content-type') || '';
      const isJson = ct.includes('application/json');
      let json: unknown = null;
      if (isJson) {
        const text = await res.text().catch(() => '');
        if (text.trim()) {
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
        }
      }
      return {
        ok: res.ok && isJson && json !== null,
        status: res.status,
        nonJson: !isJson || json === null,
        data: json as T | null,
        error:
          json && typeof (json as { error?: unknown }).error === 'string'
            ? (json as { error: string }).error
            : undefined,
      };
    } finally {
      window.clearTimeout(timer);
    }
  };

  try {
    const res = await runFetch(resolved);
    if (!isNativeCapacitorApp() && base && (res.status === 404 || res.status >= 500 || res.nonJson)) {
      return await runFetch(pathUrl);
    }
    return res;
  } catch {
    if (!isNativeCapacitorApp() && base) {
      return await runFetch(pathUrl);
    }
    throw new Error('Network unavailable');
  }
}

async function wakeCloudServerBrief(maxWaitMs = 28_000): Promise<boolean> {
  const base = getActiveApiBaseUrl();
  const healthUrl = base ? `${base}/api/health` : '/api/health';
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(healthUrl, { method: 'GET', cache: 'no-store', signal: controller.signal });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          return true;
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      // Keep polling while waking
    }
    await new Promise((r) => window.setTimeout(r, 2200));
  }
  return false;
}

function waitForOnlineOrDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      setTimeout(resolve, ms);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const onOnline = () => {
        window.removeEventListener('online', onOnline);
        resolve();
      };
      window.addEventListener('online', onOnline, { once: true });
      // Also wake periodically in case navigator.onLine is stale on WebView
      window.setTimeout(() => {
        window.removeEventListener('online', onOnline);
        resolve();
      }, 6000);
      return;
    }
    window.setTimeout(resolve, ms);
  });
}

/**
 * Submits ANY AI task to the persistent server-side background job runner and awaits its completion.
 * - Even if the user closes the app OR turns off the internet 100ms after submit succeeds,
 *   the server finishes the AI job and stores the result for up to 24h!
 * - If the user stays in the app, polling automatically pauses when offline and resumes when online.
 * - If an older Render server returns 404 or non-JSON cold-start HTML for /api/jobs/submit,
 *   automatically wakes up the server, retries, or transparently falls back to fallbackDirect().
 */
export async function submitAndAwaitBackgroundJob<T>(options: {
  kind: ClientBgJobKind;
  label: string;
  payload: Record<string, unknown>;
  meta?: Record<string, unknown>;
  maxWaitMs?: number;
  onProgress?: (progressMessage: string) => void;
  fallbackDirect: () => Promise<T>;
}): Promise<{ data: T; jobId: string | null }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'You are offline right now. Connect to Mobile Data or Wi-Fi to submit this AI task — once submitted, it keeps finishing in the background even if you close the app or turn off internet!'
    );
  }

  // If user skipped Notifications on first launch, ask once right when starting a background AI task
  ensureBgNotificationPermissionBestEffort();

  let submittedJob: TrackedBackgroundJob | null = null;
  try {
    const submitInit: RequestInit = {
      method: 'POST',
      body: JSON.stringify({
        kind: options.kind,
        label: options.label,
        payload: options.payload,
        meta: options.meta,
      }),
    };
    let submitRes = await fetchJobEndpoint<{ job?: TrackedBackgroundJob }>(
      '/api/jobs/submit',
      submitInit,
      30_000
    );

    // If Render cloud server is waking up (502/503/504/HTML non-JSON), wait for /api/health and retry once
    if (
      !submitRes.ok &&
      (submitRes.status === 502 ||
        submitRes.status === 503 ||
        submitRes.status === 504 ||
        (submitRes.nonJson && submitRes.status !== 404))
    ) {
      options.onProgress?.('Waking up StudyQuiz AI cloud server...');
      await wakeCloudServerBrief(28_000);
      submitRes = await fetchJobEndpoint<{ job?: TrackedBackgroundJob }>(
        '/api/jobs/submit',
        submitInit,
        35_000
      );
    }

    if (submitRes.status === 404 || (submitRes.nonJson && submitRes.status >= 500)) {
      // Backward compatibility if pointing to an older Render server without /api/jobs/submit
      const directData = await options.fallbackDirect();
      return { data: directData, jobId: null };
    }

    if (!submitRes.ok || !submitRes.data?.job) {
      throw new Error(submitRes.error || `Failed to start background task (${submitRes.status}).`);
    }

    submittedJob = submitRes.data.job;
    upsertTrackedJob(submittedJob);
    if (submittedJob.progressMessage && options.onProgress) {
      options.onProgress(submittedJob.progressMessage);
    }
  } catch (err) {
    // If submit itself failed due to network error before server accepted it, fall back or surface cleanly
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'Network unavailable') {
      const directData = await options.fallbackDirect();
      return { data: directData, jobId: null };
    }
    throw err;
  }

  // Poll until complete (resilient to temporary offline blips — pauses and resumes automatically!)
  const deadline = Date.now() + (options.maxWaitMs ?? 180_000);
  while (Date.now() < deadline) {
    await waitForOnlineOrDelay(1800);
    try {
      const pollRes = await fetchJobEndpoint<{ job?: TrackedBackgroundJob }>(
        `/api/jobs/${encodeURIComponent(submittedJob.id)}`,
        { method: 'GET' },
        15_000
      );

      if (pollRes.ok && pollRes.data?.job) {
        const latest = pollRes.data.job;
        upsertTrackedJob(latest);
        if (latest.progressMessage && options.onProgress) {
          options.onProgress(latest.progressMessage);
        }

        if (latest.status === 'completed') {
          // Caller is still mounted and receiving the result directly, so mark applied!
          markBackgroundJobApplied(latest.id);
          return { data: latest.result as T, jobId: latest.id };
        }
        if (latest.status === 'failed') {
          throw new Error(latest.error || 'AI task failed. Please try again.');
        }
      } else if (pollRes.status === 404) {
        const lostJob: TrackedBackgroundJob = {
          ...submittedJob,
          status: 'failed',
          error: 'Server restarted before finishing this task. Please tap Retry.',
          updatedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        };
        upsertTrackedJob(lostJob);
        throw new Error(lostJob.error);
      }
    } catch (pollErr) {
      const msg = pollErr instanceof Error ? pollErr.message : '';
      if (msg === 'Network unavailable') {
        // User toggled internet off — keep waiting patiently without failing!
        continue;
      }
      throw pollErr;
    }
  }

  throw new Error(
    'This AI task is still finishing in the background on the server. You will get a notification in the Notification Panel as soon as it completes!'
  );
}

let syncInFlight = false;

/**
 * Called on App boot, on `online` reconnect, and on `visibilitychange` (reopening the app).
 * Pulls every job that finished on the server while the user had closed the app or turned off internet,
 * and triggers completion handlers so quizzes, AI chat answers, video notes, and explanations appear automatically!
 */
export async function syncBackgroundJobsNow(): Promise<TrackedBackgroundJob[]> {
  if (typeof window === 'undefined') return [];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return getTrackedBackgroundJobs();
  }
  if (syncInFlight) return getTrackedBackgroundJobs();
  syncInFlight = true;

  try {
    const res = await fetchJobEndpoint<{ jobs?: TrackedBackgroundJob[] }>(
      '/api/jobs',
      { method: 'GET' },
      12_000
    );
    if (!res.ok || !Array.isArray(res.data?.jobs)) {
      return getTrackedBackgroundJobs();
    }

    const existingList = getTrackedBackgroundJobs();
    const existingById = new Map(existingList.map((j) => [j.id, j]));
    const serverJobs = res.data.jobs;

    const serverIds = new Set(serverJobs.map((j) => j.id));
    for (const sJob of serverJobs) {
      const prev = existingById.get(sJob.id);
      const merged: TrackedBackgroundJob = {
        ...prev,
        ...sJob,
        applied: prev?.applied ?? false,
        savedQuizId: prev?.savedQuizId,
      };
      upsertTrackedJob(merged);

      // If the job completed on the server and hasn't been applied to the UI yet, emit!
      if (merged.status === 'completed' && !merged.applied) {
        emitJobCompleted(merged);
      }
    }

    // Reconcile orphaned local 'running' jobs if the server restarted with ephemeral storage (AUD-011)
    const nowMs = Date.now();
    for (const localJob of existingList) {
      if (localJob.status === 'running' && !serverIds.has(localJob.id)) {
        const ageMs = nowMs - new Date(localJob.updatedAt || localJob.createdAt).getTime();
        if (!Number.isFinite(ageMs) || ageMs > 90_000) {
          upsertTrackedJob({
            ...localJob,
            status: 'failed',
            error: 'Server restarted before finishing this task. Please tap Retry.',
            updatedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
          });
        }
      }
    }

    return getTrackedBackgroundJobs();
  } catch {
    return getTrackedBackgroundJobs();
  } finally {
    syncInFlight = false;
  }
}

// ---------------------------------------------------------------------------
// Cross-Restart Result Persistence Helpers (Video, Full Explain, Tutor, Chat)
// ---------------------------------------------------------------------------

export function saveLastVideoStudyResult(res: VideoStudyAnalysisResult): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_VIDEO_RESULT_KEY, JSON.stringify(res));
  } catch {
    // ignore quota
  }
}

export function loadLastVideoStudyResult(): VideoStudyAnalysisResult | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_VIDEO_RESULT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as VideoStudyAnalysisResult;
  } catch {
    return null;
  }
}

export interface PersistedExplainEntry {
  explanation: string;
  verifiedCorrectIndex?: number | null;
  keyDisagreesWithApp?: boolean;
  modelUsed: string;
  modelLabel: string;
  poolUsed: string;
}

export interface PersistedTutorEntry {
  answer: string;
  modelUsed?: string;
  modelLabel?: string;
}

export function loadCachedFullExplainMap(): Record<string, PersistedExplainEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FULL_EXPLAIN_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PersistedExplainEntry>) : {};
  } catch {
    return {};
  }
}

export function saveCachedFullExplain(questionKey: string, entry: PersistedExplainEntry): void {
  if (typeof window === 'undefined' || !questionKey) return;
  try {
    const current = loadCachedFullExplainMap();
    const keys = Object.keys(current);
    if (keys.length > 60) {
      delete current[keys[0]];
    }
    current[questionKey] = entry;
    window.localStorage.setItem(FULL_EXPLAIN_CACHE_KEY, JSON.stringify(current));
  } catch {
    // ignore quota
  }
}

export function loadCachedTutorReplyMap(): Record<string, PersistedTutorEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(TUTOR_REPLY_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PersistedTutorEntry>) : {};
  } catch {
    return {};
  }
}

export function saveCachedTutorReply(questionKey: string, entry: PersistedTutorEntry): void {
  if (typeof window === 'undefined' || !questionKey) return;
  try {
    const current = loadCachedTutorReplyMap();
    const keys = Object.keys(current);
    if (keys.length > 60) {
      delete current[keys[0]];
    }
    current[questionKey] = entry;
    window.localStorage.setItem(TUTOR_REPLY_CACHE_KEY, JSON.stringify(current));
  } catch {
    // ignore quota
  }
}

function compactChatMessagesForStorage(messages: AiChatMessage[]): AiChatMessage[] {
  return messages.slice(-40).map((m) => ({
    ...m,
    imagePreviews: undefined,
    createdQuiz: m.createdQuiz
      ? ({
          id: m.createdQuiz.id,
          title: m.createdQuiz.title,
          subject: m.createdQuiz.subject,
          isShared: m.createdQuiz.isShared,
          questions: m.createdQuiz.questions,
        } as unknown as QuizFile)
      : m.createdQuiz,
  }));
}

export function deriveChatSessionTitle(messages: AiChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim().length > 0);
  const raw = firstUser?.text.trim() || messages[0]?.text.trim() || 'New Study Chat';
  const cleaned = raw.replace(/\s+/g, ' ').replace(/[#*_`~]/g, '').trim();
  if (cleaned.length <= 48) return cleaned || 'New Study Chat';
  return `${cleaned.slice(0, 45).trimEnd()}…`;
}

export function loadPersistedChatMessages(scopeKey: string): AiChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CHAT_HISTORY_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AiChatMessage[]).slice(-40) : [];
  } catch {
    return [];
  }
}

export function savePersistedChatMessages(scopeKey: string, messages: AiChatMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = compactChatMessagesForStorage(messages);
    window.localStorage.setItem(`${CHAT_HISTORY_PREFIX}${scopeKey}`, JSON.stringify(compact));
  } catch {
    // ignore quota
  }
}

export function loadChatSessions(scopeKey: string): AiChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CHAT_SESSIONS_PREFIX}${scopeKey}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return (parsed as AiChatSession[])
          .filter(
            (s) =>
              s &&
              typeof s.id === 'string' &&
              Array.isArray(s.messages) &&
              s.messages.length > 0
          )
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
          .slice(0, 40);
      }
    }
    // Auto-migrate legacy single-thread chat history so past chats are preserved seamlessly
    const legacy = loadPersistedChatMessages(scopeKey);
    if (legacy.length > 0) {
      const firstTs = legacy[0]?.timestamp || new Date().toISOString();
      const lastTs = legacy[legacy.length - 1]?.timestamp || firstTs;
      const migrated: AiChatSession = {
        id: `chat-sess-legacy-${scopeKey.slice(0, 12)}`,
        title: deriveChatSessionTitle(legacy),
        messages: legacy,
        createdAt: firstTs,
        updatedAt: lastTs,
      };
      saveChatSessions(scopeKey, [migrated]);
      return [migrated];
    }
    return [];
  } catch {
    return [];
  }
}

export function saveChatSessions(scopeKey: string, sessions: AiChatSession[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = sessions
      .filter((s) => s && Array.isArray(s.messages) && s.messages.length > 0)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 40)
      .map((s) => ({
        ...s,
        messages: compactChatMessagesForStorage(s.messages),
      }));
    window.localStorage.setItem(`${CHAT_SESSIONS_PREFIX}${scopeKey}`, JSON.stringify(compact));
  } catch {
    // ignore quota
  }
}
