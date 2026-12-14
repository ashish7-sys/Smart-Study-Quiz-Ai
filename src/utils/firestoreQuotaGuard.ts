/**
 * Pure Firestore Quota Circuit Breaker & No-Op Write Diff Helpers.
 *
 * Prevents Firestore free-tier daily write quota exhaustion (40k write units/day) by:
 * 1. Detecting `resource-exhausted` / `Quota exceeded` errors and immediately pausing
 *    background cloud writes until reset (or manual retry), stopping SDK backoff spam.
 * 2. Comparing existing vs incoming documents before calling `updateDoc` so unchanged
 *    profiles, quizzes, and chapter sections consume ZERO write units.
 */

export const FIRESTORE_QUOTA_PAUSE_STORAGE_KEY = 'sq_firestore_quota_paused_until_v1';

export interface FirestoreQuotaStatus {
  paused: boolean;
  pausedUntilMs: number | null;
  reason: string;
}

type QuotaStatusListener = (status: FirestoreQuotaStatus) => void;

const listeners = new Set<QuotaStatusListener>();
let memoryPausedUntilMs: number | null = null;
let memoryReason = '';

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

/**
 * Returns true if the error is a Firestore daily quota / resource-exhausted failure.
 */
export function isFirestoreQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === 'string'
        ? error.toLowerCase()
        : JSON.stringify(error).toLowerCase();

  if (code === 'resource-exhausted' || code === 'firestore/resource-exhausted') {
    return true;
  }
  return (
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('free daily write units') ||
    msg.includes('free daily read units') ||
    msg.includes('free daily')
  );
}

/**
 * Computes the next midnight in America/Los_Angeles (Pacific Time), when Firestore's
 * Enterprise free-tier daily quota resets. Falls back safely to +6h if Intl is unavailable.
 */
export function computeNextPacificMidnightMs(nowMs: number = Date.now()): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(new Date(nowMs));
    const getNum = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value || '0');
    const hour = getNum('hour') % 24;
    const minute = getNum('minute');
    const second = getNum('second');
    const elapsedTodaySec = hour * 3600 + minute * 60 + second;
    const remainingSec = Math.max(60, 86_400 - elapsedTodaySec + 120); // +2 min safety buffer
    return nowMs + remainingSec * 1000;
  } catch {
    return nowMs + 6 * 3600 * 1000;
  }
}

function readPersistedPause(): { until: number; reason: string } | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(FIRESTORE_QUOTA_PAUSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { until?: unknown; reason?: unknown } | null;
    const until = typeof parsed?.until === 'number' ? parsed.until : 0;
    const reason = typeof parsed?.reason === 'string' ? parsed.reason : '';
    if (until > 0) {
      return { until, reason };
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

function emitStatus(status: FirestoreQuotaStatus): void {
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      // Never let a UI subscriber break quota handling
    }
  }
}

export function getFirestoreQuotaStatus(nowMs: number = Date.now()): FirestoreQuotaStatus {
  let until = memoryPausedUntilMs;
  let reason = memoryReason;

  if (!until) {
    const persisted = readPersistedPause();
    if (persisted) {
      until = persisted.until;
      reason = persisted.reason;
      memoryPausedUntilMs = until;
      memoryReason = reason;
    }
  }

  if (until && until > nowMs) {
    return {
      paused: true,
      pausedUntilMs: until,
      reason: reason || 'Firestore daily free-tier write quota reached.',
    };
  }

  if (until && until <= nowMs) {
    memoryPausedUntilMs = null;
    memoryReason = '';
    try {
      getSafeLocalStorage()?.removeItem(FIRESTORE_QUOTA_PAUSE_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  return {
    paused: false,
    pausedUntilMs: null,
    reason: '',
  };
}

export function isFirestoreQuotaPaused(nowMs: number = Date.now()): boolean {
  return getFirestoreQuotaStatus(nowMs).paused;
}

export function markFirestoreQuotaExceeded(
  reason: string = 'Firestore free daily write quota exceeded. Local offline storage remains active.',
  nowMs: number = Date.now()
): FirestoreQuotaStatus {
  const nextResetMs = computeNextPacificMidnightMs(nowMs);
  // Pause until next Pacific midnight (capped to 24h)
  const pausedUntilMs = Math.min(nextResetMs, nowMs + 24 * 3600 * 1000);
  const alreadyPaused = memoryPausedUntilMs !== null && memoryPausedUntilMs > nowMs;

  memoryPausedUntilMs = pausedUntilMs;
  memoryReason = reason;

  try {
    getSafeLocalStorage()?.setItem(
      FIRESTORE_QUOTA_PAUSE_STORAGE_KEY,
      JSON.stringify({ until: pausedUntilMs, reason })
    );
  } catch {
    // Ignore storage errors
  }

  const status: FirestoreQuotaStatus = {
    paused: true,
    pausedUntilMs,
    reason,
  };

  if (!alreadyPaused) {
    emitStatus(status);
  }

  return status;
}

export function clearFirestoreQuotaPause(): FirestoreQuotaStatus {
  memoryPausedUntilMs = null;
  memoryReason = '';
  try {
    getSafeLocalStorage()?.removeItem(FIRESTORE_QUOTA_PAUSE_STORAGE_KEY);
  } catch {
    // Ignore
  }
  const status: FirestoreQuotaStatus = {
    paused: false,
    pausedUntilMs: null,
    reason: '',
  };
  emitStatus(status);
  return status;
}

export function subscribeFirestoreQuotaStatus(listener: QuotaStatusListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Pure diff check for /users/{uid} — prevents redundant updateDoc calls when nothing changed.
 */
export function didUserProfileChange(
  existing: Record<string, unknown>,
  next: {
    userName: string;
    studentClass: string;
    streakDays: number;
    lastStudyDate: string;
    theme: 'dark' | 'light';
    autoShareQuizzes: boolean;
  }
): boolean {
  return (
    String(existing.userName || '') !== next.userName ||
    String(existing.studentClass || '') !== next.studentClass ||
    Number(existing.streakDays ?? -1) !== next.streakDays ||
    String(existing.lastStudyDate || '') !== next.lastStudyDate ||
    (existing.theme === 'light' ? 'light' : 'dark') !== next.theme ||
    Boolean(existing.autoShareQuizzes) !== next.autoShareQuizzes
  );
}

/**
 * Pure diff check for /users/{uid}/quizzes/{quizId} — avoids rewriting 50-200 question docs
 * when local and cloud state are already identical.
 */
export function didQuizContentChange(
  existing: Record<string, unknown>,
  next: {
    title: string;
    subject: string;
    language: string;
    captureCount: number;
    isShared: boolean;
    sharedAt: string;
    contentFingerprint: string;
    bestScorePercent: number;
    questions: Record<string, unknown>[];
    attemptHistory: Record<string, unknown>[];
  }
): boolean {
  if (
    String(existing.title || '') !== next.title ||
    String(existing.subject || '') !== next.subject ||
    String(existing.language || '') !== next.language ||
    Number(existing.captureCount ?? 0) !== next.captureCount ||
    Boolean(existing.isShared) !== next.isShared ||
    String(existing.sharedAt || '') !== next.sharedAt ||
    String(existing.contentFingerprint || '') !== next.contentFingerprint ||
    Number(existing.bestScorePercent ?? -1) !== next.bestScorePercent
  ) {
    return true;
  }

  const existingQuestions = Array.isArray(existing.questions) ? existing.questions : [];
  if (existingQuestions.length !== next.questions.length) {
    return true;
  }

  const existingAttempts = Array.isArray(existing.attemptHistory) ? existing.attemptHistory : [];
  if (existingAttempts.length !== next.attemptHistory.length) {
    return true;
  }

  // Compare lightweight progress signature on questions & attempts (bookmarks, wrongCount, attempts, last attempt id)
  for (let i = 0; i < next.questions.length; i += 1) {
    const a = existingQuestions[i] as Record<string, unknown> | undefined;
    const b = next.questions[i];
    if (
      !a ||
      a.id !== b.id ||
      Boolean(a.bookmarked) !== Boolean(b.bookmarked) ||
      Number(a.attempts ?? 0) !== Number(b.attempts ?? 0) ||
      Number(a.wrongCount ?? 0) !== Number(b.wrongCount ?? 0) ||
      Number(a.skippedCount ?? 0) !== Number(b.skippedCount ?? 0) ||
      a.lastAnsweredCorrect !== b.lastAnsweredCorrect
    ) {
      return true;
    }
  }

  for (let i = 0; i < next.attemptHistory.length; i += 1) {
    const a = existingAttempts[i] as Record<string, unknown> | undefined;
    const b = next.attemptHistory[i];
    if (!a || a.id !== b.id || Number(a.scorePercent ?? 0) !== Number(b.scorePercent ?? 0)) {
      return true;
    }
  }

  return false;
}

/**
 * Pure diff check for /subjectChapterSections/{sectionId} — prevents re-writing 100 KB
 * chapter docs on every poll when cloud content and verification state already match.
 */
export function didChapterSectionChange(
  existing: Record<string, unknown>,
  next: {
    content: string;
    status: string;
    verificationStatus: string;
    version: number;
    isUpgrade: boolean;
  }
): boolean {
  if (next.isUpgrade) return true;
  const existingContent = typeof existing.content === 'string' ? existing.content : '';
  const existingStatus = typeof existing.status === 'string' ? existing.status : '';
  const existingVerStatus =
    typeof existing.verificationStatus === 'string' ? existing.verificationStatus : '';
  const existingVer = typeof existing.version === 'number' ? existing.version : 1;

  if (
    existingContent === next.content &&
    existingStatus === next.status &&
    existingVerStatus === next.verificationStatus &&
    existingVer >= next.version
  ) {
    return false;
  }
  return true;
}

/**
 * Returns the current Pacific calendar day key (YYYY-MM-DD in America/Los_Angeles),
 * matching Google Cloud / Firestore & Gemini daily free-tier quota resets.
 */
export function getPacificDayKey(nowMs: number = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(nowMs));
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

export const FIRESTORE_FREE_DAILY_WRITE_KIB = 40_000;
/** Background chapter cloud-sync stops at 50% (20,000 KiB/day) so the other 50% stays free for normal app use. */
export const BACKGROUND_SYNC_HALF_DAILY_WRITE_KIB = 20_000;
export const BACKGROUND_SYNC_BUDGET_STORAGE_KEY = 'sq_bg_firestore_write_kib_v1';

export interface BackgroundFirestoreSyncBudget {
  dayKey: string;
  usedKib: number;
  halfLimitKib: number;
  remainingKib: number;
  exhausted: boolean;
  nextRefreshMs: number;
}

let memoryBgWriteDayKey = '';
let memoryBgWriteUsedKib = 0;

function readBgWriteUsage(dayKey: string): number {
  if (memoryBgWriteDayKey === dayKey) {
    return memoryBgWriteUsedKib;
  }
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const raw = storage.getItem(BACKGROUND_SYNC_BUDGET_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { dayKey?: unknown; usedKib?: unknown } | null;
        if (parsed?.dayKey === dayKey && typeof parsed.usedKib === 'number' && parsed.usedKib >= 0) {
          memoryBgWriteDayKey = dayKey;
          memoryBgWriteUsedKib = parsed.usedKib;
          return memoryBgWriteUsedKib;
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }
  memoryBgWriteDayKey = dayKey;
  memoryBgWriteUsedKib = 0;
  return 0;
}

export function getBackgroundFirestoreSyncBudget(
  nowMs: number = Date.now(),
  halfLimitKib: number = BACKGROUND_SYNC_HALF_DAILY_WRITE_KIB
): BackgroundFirestoreSyncBudget {
  const dayKey = getPacificDayKey(nowMs);
  const usedKib = readBgWriteUsage(dayKey);
  const remainingKib = Math.max(0, halfLimitKib - usedKib);
  return {
    dayKey,
    usedKib,
    halfLimitKib,
    remainingKib,
    exhausted: usedKib >= halfLimitKib,
    nextRefreshMs: computeNextPacificMidnightMs(nowMs),
  };
}

export function recordBackgroundFirestoreWriteBytes(
  bytesWritten: number,
  nowMs: number = Date.now(),
  halfLimitKib: number = BACKGROUND_SYNC_HALF_DAILY_WRITE_KIB
): BackgroundFirestoreSyncBudget {
  const dayKey = getPacificDayKey(nowMs);
  const currentKib = readBgWriteUsage(dayKey);
  // Firestore bills 1 write unit per 1 KiB (rounded up, minimum 1 KiB + 1 KiB index overhead)
  const billedKib = Math.max(2, Math.ceil(Math.max(0, bytesWritten) / 1024) + 1);
  const nextUsedKib = currentKib + billedKib;
  memoryBgWriteDayKey = dayKey;
  memoryBgWriteUsedKib = nextUsedKib;
  try {
    getSafeLocalStorage()?.setItem(
      BACKGROUND_SYNC_BUDGET_STORAGE_KEY,
      JSON.stringify({ dayKey, usedKib: nextUsedKib })
    );
  } catch {
    // Ignore storage quota errors
  }
  return getBackgroundFirestoreSyncBudget(nowMs, halfLimitKib);
}

export function isBackgroundFirestoreSyncBudgetExhausted(
  nowMs: number = Date.now(),
  halfLimitKib: number = BACKGROUND_SYNC_HALF_DAILY_WRITE_KIB
): boolean {
  return isFirestoreQuotaPaused(nowMs) || getBackgroundFirestoreSyncBudget(nowMs, halfLimitKib).exhausted;
}

export function resetBackgroundFirestoreSyncBudget(): void {
  memoryBgWriteDayKey = '';
  memoryBgWriteUsedKib = 0;
  try {
    getSafeLocalStorage()?.removeItem(BACKGROUND_SYNC_BUDGET_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export type AutopilotBannerTone = 'emerald' | 'cyan' | 'amber' | 'rose' | 'slate';

export interface AutopilotStatusPresentation {
  label: string;
  tone: AutopilotBannerTone;
  pulse: boolean;
  subtitle: string;
}

/**
 * Pure honest status presentation for the Subjects autopilot banner:
 * - Shows "AI IS GENERATING" ONLY when state === 'running'
 * - Shows "WAITING FOR LIMIT TO REFRESH" when paused at 50% daily budget or cooling down
 * - Shows "ERROR WHEN GENERATING • PAUSED" when halted by an error or missing API key
 */
export function getAutopilotStatusPresentation(status: {
  state: string;
  currentTask?: {
    classLabel: string;
    subjectName: string;
    chapterNumber: number;
    chapterName: string;
  } | null;
  lastMessage?: string;
  dailyBudget?: {
    usedChapters: number;
    halfLimitChapters: number;
    usedRequests: number;
    halfLimitRequests: number;
    nextRefreshAt?: string | null;
  } | null;
}): AutopilotStatusPresentation {
  if (status.state === 'completed') {
    return {
      label: 'ALL CHAPTERS READY',
      tone: 'emerald',
      pulse: false,
      subtitle: status.lastMessage || 'All syllabus chapters are generated and synced across devices.',
    };
  }

  if (status.state === 'running') {
    return {
      label: 'AI IS GENERATING',
      tone: 'cyan',
      pulse: true,
      subtitle: status.currentTask
        ? `Now preparing: ${status.currentTask.classLabel} · ${status.currentTask.subjectName} · Ch ${status.currentTask.chapterNumber}: ${status.currentTask.chapterName}`
        : status.lastMessage || 'Generating chapter notes & diagrams live...',
    };
  }

  if (status.state === 'limit_reached' || status.state === 'cooling_down') {
    const budgetHint = status.dailyBudget
      ? `Half daily budget used (${status.dailyBudget.usedChapters}/${status.dailyBudget.halfLimitChapters} chapters · 50% reserved for normal app use). Auto-resumes on daily refresh.`
      : 'Half daily limit used (50% reserved for normal app use). Auto-resumes when daily limit refreshes.';
    return {
      label: 'WAITING FOR LIMIT TO REFRESH',
      tone: 'amber',
      pulse: false,
      subtitle: status.lastMessage || budgetHint,
    };
  }

  if (status.state === 'error_paused' || status.state === 'no_api_key') {
    return {
      label: 'ERROR WHEN GENERATING • PAUSED',
      tone: 'rose',
      pulse: false,
      subtitle:
        status.lastMessage || 'Background generation paused after an error. Will auto-retry once resolved.',
    };
  }

  if (status.state === 'paused') {
    return {
      label: 'GENERATION PAUSED',
      tone: 'slate',
      pulse: false,
      subtitle: status.lastMessage || 'Background generation is currently paused.',
    };
  }

  return {
    label: 'LIBRARY SYNCED • IDLE',
    tone: 'slate',
    pulse: false,
    subtitle: status.lastMessage || 'Synced chapters are ready to read offline & across devices.',
  };
}

