import type {
  AppSettings,
  QuizAttemptSummary,
  QuizFile,
  QuizQuestion,
  ReviewRating,
  StudyProfileStats,
} from '../types';
import { computeSpacedRepetition, evaluateCbtQuiz } from '../utils/quizLogic';

const LEGACY_OFFLINE_DB_KEY = 'studyquiz_offline_db_v1';
const USER_OFFLINE_DB_PREFIX = 'studyquiz_offline_db_u_';

let activeStorageUid: string | null = null;
let memoryGuestDb: LocalOfflineDb | null = null;

function getStorageKeyForUid(uid: string): string {
  return `${USER_OFFLINE_DB_PREFIX}${uid}`;
}

export interface LocalOfflineDb {
  version: number;
  userName: string | null;
  studentClass: string | null;
  streakDays: number;
  lastStudyDate: string;
  settings: AppSettings;
  quizzes: QuizFile[];
  updatedAt: string;
}

export function getDefaultOfflineSettings(): AppSettings {
  return {
    theme: 'dark',
    aiModel: 'auto-multi-model-router',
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
    aiRouter: {
      disabledPools: [],
      disabledModelIds: [],
      customModels: [],
    },
  };
}

function createBlankFreshDb(): LocalOfflineDb {
  const today = new Date().toISOString().slice(0, 10);
  return {
    version: 1,
    userName: null,
    studentClass: null,
    streakDays: 0,
    lastStudyDate: today,
    settings: getDefaultOfflineSettings(),
    quizzes: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Switch storage scope:
 * - uid !== null: persists offline cache under that signed-in user's private localStorage key.
 * - uid === null (Guest / Skip for now): strictly RAM-only fresh session (never saved to disk).
 */
export function setActiveStorageUser(uid: string | null): void {
  const normalized = uid?.trim() || null;
  activeStorageUid = normalized;
  if (!normalized) {
    memoryGuestDb = createBlankFreshDb();
  } else {
    memoryGuestDb = null;
  }
}

/**
 * Completely wipes guest RAM state and removes any legacy unscoped keys so every
 * "Skip for now" launch starts as a brand-new, empty app on every device.
 */
export function resetGuestSessionStorage(): void {
  activeStorageUid = null;
  memoryGuestDb = createBlankFreshDb();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LEGACY_OFFLINE_DB_KEY);
      window.localStorage.removeItem('studyvault_user_name');
      window.localStorage.removeItem('studyvault_user_class');
    } catch {
      // ignore storage errors
    }
  }
}

export function normalizeQuizQuestion(
  raw: Partial<QuizQuestion> | null | undefined,
  index = 0
): QuizQuestion {
  const now = new Date().toISOString();
  const q = raw ?? {};
  const rawOptions = Array.isArray(q.options) ? q.options : [];
  const options: [string, string, string, string] = [
    String(rawOptions[0] ?? 'Option A'),
    String(rawOptions[1] ?? 'Option B'),
    String(rawOptions[2] ?? 'Option C'),
    String(rawOptions[3] ?? 'Option D'),
  ];
  const sr = q.spacedRepetition;
  const correctIndex =
    typeof q.correctIndex === 'number' && Number.isFinite(q.correctIndex)
      ? Math.min(3, Math.max(0, Math.floor(q.correctIndex)))
      : 0;

  return {
    id:
      typeof q.id === 'string' && q.id.trim()
        ? q.id.trim()
        : `q-norm-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 5)}`,
    question: typeof q.question === 'string' ? q.question : '',
    options,
    correctIndex,
    explanation: typeof q.explanation === 'string' ? q.explanation : '',
    hint: typeof q.hint === 'string' ? q.hint : '',
    importance: q.importance === 'high' ? 'high' : 'medium',
    conceptTag: typeof q.conceptTag === 'string' && q.conceptTag.trim() ? q.conceptTag : 'General',
    sourceLabel:
      typeof q.sourceLabel === 'string' && q.sourceLabel.trim() ? q.sourceLabel : 'StudyQuiz AI',
    sourceType: q.sourceType || 'notes',
    flashcardFront:
      typeof q.flashcardFront === 'string' && q.flashcardFront.trim()
        ? q.flashcardFront
        : typeof q.question === 'string'
          ? q.question
          : '',
    flashcardBack:
      typeof q.flashcardBack === 'string' && q.flashcardBack.trim()
        ? q.flashcardBack
        : options[correctIndex] || '',
    isImportantFlashcard:
      typeof q.isImportantFlashcard === 'boolean' ? q.isImportantFlashcard : undefined,
    bookmarked: Boolean(q.bookmarked),
    attempts: typeof q.attempts === 'number' && Number.isFinite(q.attempts) ? q.attempts : 0,
    wrongCount:
      typeof q.wrongCount === 'number' && Number.isFinite(q.wrongCount) ? q.wrongCount : 0,
    skippedCount:
      typeof q.skippedCount === 'number' && Number.isFinite(q.skippedCount) ? q.skippedCount : 0,
    lastAnsweredCorrect:
      typeof q.lastAnsweredCorrect === 'boolean' ? q.lastAnsweredCorrect : null,
    spacedRepetition: {
      intervalDays:
        typeof sr?.intervalDays === 'number' && Number.isFinite(sr.intervalDays)
          ? sr.intervalDays
          : 1,
      easeFactor:
        typeof sr?.easeFactor === 'number' && Number.isFinite(sr.easeFactor) ? sr.easeFactor : 2.5,
      repetitions:
        typeof sr?.repetitions === 'number' && Number.isFinite(sr.repetitions) ? sr.repetitions : 0,
      nextReviewAt:
        typeof sr?.nextReviewAt === 'string' && sr.nextReviewAt.trim() ? sr.nextReviewAt : now,
    },
    createdAt: typeof q.createdAt === 'string' && q.createdAt.trim() ? q.createdAt : now,
  };
}

export function normalizeQuizFile(raw: Partial<QuizFile>): QuizFile {
  const now = new Date().toISOString();
  return {
    ...raw,
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id
        : `quiz-norm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Untitled Study Quiz',
    subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject : 'General',
    language: typeof raw.language === 'string' && raw.language.trim() ? raw.language : 'auto',
    pinned: Boolean(raw.pinned),
    captureCount:
      typeof raw.captureCount === 'number' && Number.isFinite(raw.captureCount)
        ? raw.captureCount
        : 1,
    bestScorePercent:
      typeof raw.bestScorePercent === 'number' && Number.isFinite(raw.bestScorePercent)
        ? raw.bestScorePercent
        : null,
    attemptHistory: Array.isArray(raw.attemptHistory) ? raw.attemptHistory : [],
    questions: Array.isArray(raw.questions)
      ? raw.questions.map((q, idx) => normalizeQuizQuestion(q, idx))
      : [],
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };
}

export function loadLocalDb(): LocalOfflineDb {
  if (typeof window === 'undefined') return createBlankFreshDb();

  // Guest / unauthenticated mode: 100% ephemeral RAM-only, never read or persisted to localStorage
  if (!activeStorageUid) {
    if (!memoryGuestDb) {
      memoryGuestDb = createBlankFreshDb();
    }
    return memoryGuestDb;
  }

  try {
    const key = getStorageKeyForUid(activeStorageUid);
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      const initial = createBlankFreshDb();
      saveLocalDb(initial);
      return initial;
    }
    const parsed = JSON.parse(raw) as Partial<LocalOfflineDb>;
    return {
      version: 1,
      userName:
        typeof parsed.userName === 'string' && parsed.userName.trim()
          ? parsed.userName.trim()
          : null,
      studentClass:
        typeof parsed.studentClass === 'string' && parsed.studentClass.trim()
          ? parsed.studentClass.trim()
          : null,
      streakDays: typeof parsed.streakDays === 'number' ? parsed.streakDays : 0,
      lastStudyDate:
        typeof parsed.lastStudyDate === 'string' && parsed.lastStudyDate
          ? parsed.lastStudyDate
          : new Date().toISOString().slice(0, 10),
      settings: {
        ...getDefaultOfflineSettings(),
        ...(parsed.settings ?? {}),
      },
      quizzes: Array.isArray(parsed.quizzes)
        ? parsed.quizzes.filter(Boolean).map((q) => normalizeQuizFile(q))
        : [],
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return createBlankFreshDb();
  }
}

export function saveLocalDb(db: LocalOfflineDb): void {
  db.updatedAt = new Date().toISOString();
  // Guest mode stays strictly in RAM so closing & reopening the app starts completely fresh
  if (!activeStorageUid) {
    memoryGuestDb = db;
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKeyForUid(activeStorageUid), JSON.stringify(db));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function syncServerSnapshotToLocal(payload: {
  quizzes?: QuizFile[];
  stats?: StudyProfileStats;
  settings?: AppSettings;
}): void {
  const db = loadLocalDb();
  if (payload.settings) {
    db.settings = { ...db.settings, ...payload.settings };
  }
  if (Array.isArray(payload.quizzes)) {
    const merged = new Map<string, QuizFile>();
    for (const q of db.quizzes) merged.set(q.id, q);
    for (const rawQ of payload.quizzes) {
      if (!rawQ) continue;
      const q = normalizeQuizFile(rawQ);
      const existing = merged.get(q.id);
      if (
        !existing ||
        new Date(q.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()
      ) {
        merged.set(q.id, q);
      }
    }
    db.quizzes = Array.from(merged.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }
  saveLocalDb(db);
}

function touchLocalStreak(db: LocalOfflineDb): void {
  const today = new Date().toISOString().slice(0, 10);
  if (db.streakDays <= 0) {
    db.streakDays = 1;
    db.lastStudyDate = today;
    return;
  }
  if (db.lastStudyDate === today) return;
  const prevMs = new Date(`${db.lastStudyDate}T00:00:00Z`).getTime();
  const todayMs = new Date(`${today}T00:00:00Z`).getTime();
  const diffDays = Math.round((todayMs - prevMs) / 86_400_000);
  db.streakDays = diffDays === 1 ? db.streakDays + 1 : 1;
  db.lastStudyDate = today;
}

export function computeLocalStats(db: LocalOfflineDb): StudyProfileStats {
  const nowMs = Date.now();
  const ownQuizzes = db.quizzes.filter(
    (q) =>
      !q.isCommunity &&
      !q.isWeakPractice &&
      q.sourceSummary !== 'Weak Bank Generator' &&
      q.sourceSummary !== 'Weak Bank Practice Session'
  );
  const othersQuizzes = db.quizzes.filter(
    (q) =>
      Boolean(q.isCommunity) &&
      !q.isWeakPractice &&
      q.sourceSummary !== 'Weak Bank Generator' &&
      q.sourceSummary !== 'Weak Bank Practice Session'
  );
  let totalQuestions = 0;
  let weakQuestionsCount = 0;
  let dueForReviewCount = 0;

  for (const quiz of ownQuizzes) {
    for (const q of quiz.questions) {
      totalQuestions += 1;
      const isWeak =
        q.lastAnsweredCorrect === false ||
        ((q.skippedCount ?? 0) > 0 && q.lastAnsweredCorrect !== true);
      if (isWeak) weakQuestionsCount += 1;
      const nextReviewAt = q.spacedRepetition?.nextReviewAt;
      if (!nextReviewAt || new Date(nextReviewAt).getTime() <= nowMs) {
        dueForReviewCount += 1;
      }
    }
  }

  return {
    userName: db.userName,
    studentClass: db.studentClass,
    streakDays: db.streakDays,
    totalQuizzes: ownQuizzes.length + othersQuizzes.length,
    myQuizzesCount: ownQuizzes.length,
    othersQuizzesCount: othersQuizzes.length,
    totalQuestions,
    weakQuestionsCount,
    dueForReviewCount,
    developerEmail: 'support@studyquiz.ai',
  };
}

export const localOfflineStore = {
  listQuizzes(): { quizzes: QuizFile[]; stats: StudyProfileStats; settings: AppSettings } {
    const db = loadLocalDb();
    return {
      quizzes: db.quizzes,
      stats: computeLocalStats(db),
      settings: db.settings,
    };
  },

  saveUserProfile(payload: { userName?: string; studentClass?: string }): {
    stats: StudyProfileStats;
  } {
    const db = loadLocalDb();
    if (typeof payload.userName === 'string' && payload.userName.trim()) {
      db.userName = payload.userName.trim().slice(0, 60);
    }
    if (typeof payload.studentClass === 'string') {
      db.studentClass = payload.studentClass.trim().slice(0, 60) || 'All Classes';
    }
    saveLocalDb(db);
    return { stats: computeLocalStats(db) };
  },

  resetUserName(): { stats: StudyProfileStats } {
    const db = loadLocalDb();
    db.userName = null;
    db.studentClass = null;
    saveLocalDb(db);
    return { stats: computeLocalStats(db) };
  },

  updateSettings(patch: Partial<AppSettings>): { settings: AppSettings } {
    const db = loadLocalDb();
    db.settings = { ...db.settings, ...patch };
    saveLocalDb(db);
    return { settings: db.settings };
  },

  createQuiz(payload: {
    title: string;
    subject: string;
    isShared?: boolean;
    sourceSummary?: string;
  }): { quiz: QuizFile; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const now = new Date().toISOString();
    const quiz: QuizFile = {
      id: `quiz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: payload.title.trim() || 'Untitled Study Session',
      subject: payload.subject.trim() || 'General',
      language: 'auto',
      pinned: false,
      captureCount: 0,
      authorName: db.userName || 'You',
      isCommunity: false,
      isShared: payload.isShared ?? db.settings.autoShareQuizzes,
      sharedAt: null,
      sourceSummary: payload.sourceSummary || 'Study Session',
      questions: [],
      attemptHistory: [],
      bestScorePercent: null,
      createdAt: now,
      updatedAt: now,
    };
    db.quizzes = [quiz, ...db.quizzes];
    saveLocalDb(db);
    return { quiz, stats: computeLocalStats(db) };
  },

  createQuizWithQuestions(payload: {
    title: string;
    subject: string;
    language?: string;
    isShared?: boolean;
    sourceSummary?: string;
    questions: QuizQuestion[];
  }): { quiz: QuizFile; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const now = new Date().toISOString();
    const uniqueId = `quiz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const normalizedQuestions: QuizQuestion[] = payload.questions.map((q, idx) => ({
      ...q,
      id: `q-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      attempts: 0,
      wrongCount: 0,
      skippedCount: 0,
      lastAnsweredCorrect: null,
      bookmarked: Boolean(q.bookmarked),
      spacedRepetition: q.spacedRepetition ?? {
        intervalDays: 1,
        easeFactor: 2.5,
        repetitions: 0,
        nextReviewAt: now,
      },
      createdAt: q.createdAt || now,
    }));

    const quiz: QuizFile = {
      id: uniqueId,
      title: payload.title.trim() || 'Study Session Quiz',
      subject: payload.subject.trim() || 'General',
      language: payload.language?.trim() || 'auto',
      pinned: false,
      captureCount: 1,
      authorName: db.userName || 'You',
      isCommunity: false,
      isShared: payload.isShared ?? db.settings.autoShareQuizzes,
      sharedAt: null,
      sourceSummary: payload.sourceSummary || 'AI Extracted Quiz',
      questions: normalizedQuestions,
      attemptHistory: [],
      bestScorePercent: null,
      createdAt: now,
      updatedAt: now,
    };

    db.quizzes = [quiz, ...db.quizzes];
    touchLocalStreak(db);
    saveLocalDb(db);
    return { quiz, stats: computeLocalStats(db) };
  },

  updateFlashcardImportanceFlags(
    quizId: string,
    importantIds: string[],
    reasonsById?: Record<string, string>
  ): { quiz: QuizFile | null; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const idx = db.quizzes.findIndex((q) => q.id === quizId);
    if (idx === -1) {
      return { quiz: null, stats: computeLocalStats(db) };
    }
    const importantSet = new Set(importantIds);
    const now = new Date().toISOString();
    const prevQuiz = db.quizzes[idx];
    const updatedQuiz: QuizFile = {
      ...prevQuiz,
      questions: prevQuiz.questions.map((q) => ({
        ...q,
        isImportantFlashcard: importantSet.has(q.id),
        ...(reasonsById && reasonsById[q.id]
          ? { importanceReason: reasonsById[q.id] }
          : {}),
      })),
      updatedAt: now,
    };
    db.quizzes[idx] = updatedQuiz;
    saveLocalDb(db);
    return { quiz: updatedQuiz, stats: computeLocalStats(db) };
  },

  updateQuiz(
    id: string,
    patch: Partial<Pick<QuizFile, 'title' | 'subject' | 'pinned' | 'isShared'>>
  ): { quiz: QuizFile; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const idx = db.quizzes.findIndex((q) => q.id === id);
    if (idx === -1) {
      throw new Error('Quiz not found in local storage.');
    }
    const existing = db.quizzes[idx];
    const updated: QuizFile = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || existing.title } : {}),
      ...(patch.subject !== undefined ? { subject: patch.subject.trim() || existing.subject } : {}),
      ...(patch.pinned !== undefined ? { pinned: Boolean(patch.pinned) } : {}),
      ...(patch.isShared !== undefined
        ? {
            isShared: Boolean(patch.isShared),
            sharedAt: patch.isShared ? existing.sharedAt || new Date().toISOString() : null,
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    db.quizzes[idx] = updated;
    saveLocalDb(db);
    return { quiz: updated, stats: computeLocalStats(db) };
  },

  deleteQuiz(id: string): { deleted: boolean; stats: StudyProfileStats } {
    const db = loadLocalDb();
    db.quizzes = db.quizzes.filter((q) => q.id !== id);
    saveLocalDb(db);
    return { deleted: true, stats: computeLocalStats(db) };
  },

  cloneQuiz(quizId: string): { quiz: QuizFile; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const src = db.quizzes.find((q) => q.id === quizId);
    if (!src) throw new Error('Quiz not found.');
    const now = new Date().toISOString();
    const cloned: QuizFile = {
      ...src,
      id: `quiz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${src.title} (My Copy)`,
      pinned: false,
      isCommunity: false,
      isShared: false,
      sharedAt: null,
      authorName: db.userName || 'You',
      attemptHistory: [],
      bestScorePercent: null,
      questions: src.questions.map((q, i) => ({
        ...q,
        id: `q-${Date.now().toString(36)}-${i}`,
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
    db.quizzes = [cloned, ...db.quizzes];
    saveLocalDb(db);
    return { quiz: cloned, stats: computeLocalStats(db) };
  },

  recordAttempt(
    quizId: string,
    payload: {
      mode: 'practice' | 'exam';
      durationSeconds: number;
      answers: Array<{ questionId: string; selectedIndex: number }>;
    }
  ): { quiz: QuizFile; attempt: QuizAttemptSummary; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const idx = db.quizzes.findIndex((q) => q.id === quizId);
    if (idx === -1) throw new Error('Quiz not found.');
    const quiz = db.quizzes[idx];
    const selectedMap: Record<string, number> = {};
    for (const a of payload.answers) selectedMap[a.questionId] = a.selectedIndex;

    const evalRes = evaluateCbtQuiz(quiz.questions, selectedMap, quiz.subject);
    const now = new Date().toISOString();
    const attempt: QuizAttemptSummary = {
      id: `att-${Date.now().toString(36)}`,
      mode: payload.mode,
      correctCount: evalRes.correctCount,
      wrongCount: evalRes.wrongCount,
      skippedCount: evalRes.skippedCount,
      totalCount: evalRes.totalCount,
      scorePercent: evalRes.scorePercent,
      accuracyPercent: evalRes.accuracyPercent,
      durationSeconds: Math.max(1, Math.round(payload.durationSeconds)),
      completedAt: now,
      topicBreakdown: evalRes.topicBreakdown,
    };

    const nextQuestions = quiz.questions.map((q) => {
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
      ...quiz,
      questions: nextQuestions,
      attemptHistory: [attempt, ...quiz.attemptHistory].slice(0, 50),
      bestScorePercent:
        quiz.bestScorePercent === null
          ? evalRes.scorePercent
          : Math.max(quiz.bestScorePercent, evalRes.scorePercent),
      updatedAt: now,
    };
    db.quizzes[idx] = updatedQuiz;
    touchLocalStreak(db);
    saveLocalDb(db);
    return { quiz: updatedQuiz, attempt, stats: computeLocalStats(db) };
  },

  submitWeakPracticeAttempt(payload: {
    questionIds: string[];
    durationSeconds: number;
    answers: Array<{ questionId: string; selectedIndex: number }>;
  }): {
    quizzes: QuizFile[];
    attempt: QuizAttemptSummary;
    masteredCount: number;
    stats: StudyProfileStats;
  } {
    const db = loadLocalDb();
    const wanted = new Set(payload.questionIds);
    const selectedMap: Record<string, number> = {};
    for (const a of payload.answers) selectedMap[a.questionId] = a.selectedIndex;

    const practiced: QuizQuestion[] = [];
    let masteredCount = 0;
    const now = new Date().toISOString();

    db.quizzes = db.quizzes.map((qz) => {
      if (qz.isCommunity || qz.isWeakPractice) return qz;
      let touched = false;
      const nextQuestions = qz.questions.map((q) => {
        if (!wanted.has(q.id)) return q;
        touched = true;
        practiced.push(q);
        const sel = selectedMap[q.id];
        if (sel === undefined) {
          return { ...q, skippedCount: (q.skippedCount ?? 0) + 1 };
        }
        const isCorrect = sel === q.correctIndex;
        if (isCorrect) masteredCount += 1;
        return {
          ...q,
          attempts: q.attempts + 1,
          lastAnsweredCorrect: isCorrect,
          skippedCount: isCorrect ? 0 : q.skippedCount,
          wrongCount: isCorrect ? q.wrongCount : q.wrongCount + 1,
        };
      });
      return touched ? { ...qz, questions: nextQuestions, updatedAt: now } : qz;
    });

    const evalRes = evaluateCbtQuiz(practiced, selectedMap, 'Weak Bank Practice');
    const attempt: QuizAttemptSummary = {
      id: `att-${Date.now().toString(36)}`,
      mode: 'practice',
      correctCount: evalRes.correctCount,
      wrongCount: evalRes.wrongCount,
      skippedCount: evalRes.skippedCount,
      totalCount: evalRes.totalCount,
      scorePercent: evalRes.scorePercent,
      accuracyPercent: evalRes.accuracyPercent,
      durationSeconds: Math.max(1, Math.round(payload.durationSeconds)),
      completedAt: now,
      topicBreakdown: evalRes.topicBreakdown,
    };

    touchLocalStreak(db);
    saveLocalDb(db);
    return {
      quizzes: db.quizzes,
      attempt,
      masteredCount,
      stats: computeLocalStats(db),
    };
  },

  updateQuestion(
    questionId: string,
    patch: {
      bookmarked?: boolean;
      reviewRating?: ReviewRating;
      answeredCorrect?: boolean;
    }
  ): { quizId: string; question: QuizQuestion; stats: StudyProfileStats } {
    const db = loadLocalDb();
    let matchedQuizId = '';
    let updatedQ: QuizQuestion | null = null;
    const now = new Date().toISOString();

    db.quizzes = db.quizzes.map((qz) => {
      const idx = qz.questions.findIndex((q) => q.id === questionId);
      if (idx === -1) return qz;
      matchedQuizId = qz.id;
      const prev = qz.questions[idx];
      const next: QuizQuestion = {
        ...prev,
        ...(patch.bookmarked !== undefined ? { bookmarked: patch.bookmarked } : {}),
        ...(patch.reviewRating !== undefined
          ? { spacedRepetition: computeSpacedRepetition(prev.spacedRepetition, patch.reviewRating) }
          : {}),
        ...(patch.answeredCorrect !== undefined
          ? {
              attempts: prev.attempts + 1,
              lastAnsweredCorrect: patch.answeredCorrect,
              skippedCount: patch.answeredCorrect ? 0 : prev.skippedCount,
              wrongCount: patch.answeredCorrect ? prev.wrongCount : prev.wrongCount + 1,
            }
          : {}),
      };
      updatedQ = next;
      const nextQuestions = [...qz.questions];
      nextQuestions[idx] = next;
      return { ...qz, questions: nextQuestions, updatedAt: now };
    });

    if (!updatedQ) throw new Error('Question not found.');
    saveLocalDb(db);
    return { quizId: matchedQuizId, question: updatedQ, stats: computeLocalStats(db) };
  },

  deleteQuestion(questionId: string): { deleted: boolean; stats: StudyProfileStats } {
    const db = loadLocalDb();
    const now = new Date().toISOString();
    db.quizzes = db.quizzes.map((qz) => {
      const filtered = qz.questions.filter((q) => q.id !== questionId);
      return filtered.length === qz.questions.length ? qz : { ...qz, questions: filtered, updatedAt: now };
    });
    saveLocalDb(db);
    return { deleted: true, stats: computeLocalStats(db) };
  },

  downloadBackup(): Record<string, unknown> {
    return loadLocalDb() as unknown as Record<string, unknown>;
  },

  restoreBackup(payload: unknown): {
    quizzes: QuizFile[];
    stats: StudyProfileStats;
    settings: AppSettings;
  } {
    const raw = (payload && typeof payload === 'object' ? payload : {}) as Partial<LocalOfflineDb>;
    const current = loadLocalDb();
    const normalizedQuizzes = Array.isArray(raw.quizzes)
      ? (raw.quizzes as unknown[])
          .filter((item): item is Partial<QuizFile> => Boolean(item) && typeof item === 'object')
          .slice(0, 250)
          .map((item) => normalizeQuizFile(item))
      : current.quizzes;
    const restored: LocalOfflineDb = {
      ...current,
      userName: typeof raw.userName === 'string' ? raw.userName : current.userName,
      studentClass: typeof raw.studentClass === 'string' ? raw.studentClass : current.studentClass,
      streakDays: typeof raw.streakDays === 'number' ? raw.streakDays : current.streakDays,
      settings: raw.settings ? { ...current.settings, ...raw.settings } : current.settings,
      quizzes: normalizedQuizzes,
      updatedAt: new Date().toISOString(),
    };
    saveLocalDb(restored);
    return {
      quizzes: restored.quizzes,
      stats: computeLocalStats(restored),
      settings: restored.settings,
    };
  },

  getSubjectsPreference(): import('../types').SubjectsPreference | null {
    try {
      const raw = window.localStorage.getItem('studyquiz_subjects_pref_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as import('../types').SubjectsPreference;
      if (parsed && typeof parsed.classId === 'string' && typeof parsed.boardId === 'string') {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  },

  saveSubjectsPreference(pref: import('../types').SubjectsPreference): void {
    try {
      window.localStorage.setItem('studyquiz_subjects_pref_v1', JSON.stringify(pref));
    } catch {
      // Ignore storage quota issues
    }
  },

  getCachedChapterBundle(chapterKey: string): import('../types').ChapterLearningBundle | null {
    try {
      const raw = window.localStorage.getItem(`studyquiz_subj_ch_${chapterKey}`);
      if (!raw) return null;
      return JSON.parse(raw) as import('../types').ChapterLearningBundle;
    } catch {
      return null;
    }
  },

  saveCachedChapterBundle(bundle: import('../types').ChapterLearningBundle): void {
    try {
      window.localStorage.setItem(`studyquiz_subj_ch_${bundle.chapterKey}`, JSON.stringify(bundle));
      const validSections = Object.values(bundle.sections ?? {}).filter(
        (s) => s && typeof s.content === 'string' && s.content.trim().length >= 20
      );
      if (validSections.length > 0) {
        this.saveCachedChapterSections(validSections);
      }
    } catch {
      // Ignore storage quota issues
    }
  },

  getCachedChapterSection(
    sectionId: string
  ): import('../types').ChapterSectionRecord | null {
    try {
      const raw = window.localStorage.getItem(`studyquiz_subj_sec_${sectionId}`);
      if (!raw) return null;
      return JSON.parse(raw) as import('../types').ChapterSectionRecord;
    } catch {
      return null;
    }
  },

  saveCachedChapterSections(
    sections: import('../types').ChapterSectionRecord[]
  ): number {
    let saved = 0;
    for (const sec of sections) {
      if (!sec || !sec.id || !sec.content || sec.content.trim().length < 20) continue;
      try {
        const existing = this.getCachedChapterSection(sec.id);
        if (
          existing &&
          existing.content.trim().length >= 20 &&
          (existing.status === 'VERIFIED' || existing.version > sec.version)
        ) {
          continue;
        }
        window.localStorage.setItem(
          `studyquiz_subj_sec_${sec.id}`,
          JSON.stringify({ ...sec, versionHistory: [] })
        );
        saved += 1;
      } catch {
        // Stop cleanly if localStorage quota is full
        break;
      }
    }
    return saved;
  },

  getCachedChapterSectionsMap(params: {
    classId: string;
    boardId: import('../types').BoardId;
    subjectId: string;
    partId?: string | null;
    chapterId: string;
  }): Partial<Record<import('../types').LearningSectionType, import('../types').ChapterSectionRecord>> {
    const out: Partial<
      Record<import('../types').LearningSectionType, import('../types').ChapterSectionRecord>
    > = {};
    const sectionTypes: import('../types').LearningSectionType[] = [
      'full_explanation',
      'key_points',
      'main_topic',
      'important_questions',
      'predicted_questions',
      'less_important_recognisable',
      'short_notes_quick_revision',
    ];
    const partPart = params.partId ? params.partId : 'core';
    for (const secType of sectionTypes) {
      const secId = `${params.classId}__${params.boardId}__${params.subjectId}__${partPart}__${params.chapterId}__${secType}`
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .slice(0, 124);
      const hit = this.getCachedChapterSection(secId);
      if (hit && hit.content.trim().length >= 20) {
        out[secType] = hit;
      }
    }
    return out;
  },

  async hydrateSubjectsSeedFromPublicJson(): Promise<number> {
    try {
      const resp = await fetch('/subjects-seed.json', { cache: 'no-cache' });
      if (!resp.ok) return 0;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('json')) return 0;
      const parsed = (await resp.json()) as {
        exportedAt?: string;
        sections?: import('../types').ChapterSectionRecord[];
      };
      if (!Array.isArray(parsed.sections) || parsed.sections.length === 0) return 0;
      const lastStamp = window.localStorage.getItem('studyquiz_subj_seed_stamp_v1');
      if (parsed.exportedAt && lastStamp === parsed.exportedAt) {
        return 0;
      }
      const count = this.saveCachedChapterSections(parsed.sections);
      if (parsed.exportedAt) {
        try {
          window.localStorage.setItem('studyquiz_subj_seed_stamp_v1', parsed.exportedAt);
        } catch {
          // Ignore
        }
      }
      return count;
    } catch {
      return 0;
    }
  },
};


