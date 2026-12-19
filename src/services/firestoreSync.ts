import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  pauseFirestoreNetworkForQuota,
} from '../firebase';
import {
  didChapterSectionChange,
  didQuizContentChange,
  didUserProfileChange,
  isBackgroundFirestoreSyncBudgetExhausted,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  markFirestoreQuotaExceeded,
  recordBackgroundFirestoreWriteBytes,
} from '../utils/firestoreQuotaGuard';
import type {
  BoardId,
  ChapterSectionRecord,
  LearningSectionType,
  QuizAttemptSummary,
  QuizFile,
  QuizQuestion,
  SubjectsModelTaskRole,
  VideoImportantQuestionItem,
  VideoStudyAction,
  VideoStudyAnalysisResult,
} from '../types';
import { buildSectionRecordId, LEARNING_SECTIONS_ORDER } from '../data/subjectsSyllabus';
import { normalizeQuizQuestion } from './localOfflineStore';
import {
  computeVideoCacheKey,
  extractYouTubeVideoId,
  normalizeCanonicalVideoUrl,
} from '../utils/videoUrl';
import { containsAsciiDiagram } from '../utils/svgDiagramUtils';
import { isMeaningfulV3SectionContent } from '../types/subjectsV3';

// Blueprint constants synchronized verbatim with firebase-blueprint.json & firestore.rules
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_QUESTIONS = 220;
const MAX_ATTEMPTS = 50;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (cleaned.length >= 1 && VALID_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

function clampString(raw: unknown, maxLen: number, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const safe = s.length > 0 ? s : fallback;
  return safe.slice(0, maxLen);
}

function clampOptionalString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

/**
 * Deterministic client-side fingerprint matching ^[a-zA-Z0-9_-]+$ so the exact same
 * quiz maps to the exact same document ID in /sharedQuizzes/{fingerprintId}.
 */
export function computeQuizFingerprintId(quiz: Pick<QuizFile, 'contentFingerprint' | 'questions'>): string {
  if (
    typeof quiz.contentFingerprint === 'string' &&
    quiz.contentFingerprint.length >= 8 &&
    VALID_ID_REGEX.test(quiz.contentFingerprint)
  ) {
    return quiz.contentFingerprint.startsWith('fp_')
      ? quiz.contentFingerprint.slice(0, 64)
      : `fp_${quiz.contentFingerprint}`.slice(0, 64);
  }
  const canonical = (quiz.questions ?? [])
    .map((q) =>
      String(q.question || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
    )
    .filter(Boolean)
    .sort()
    .join('|');
  if (!canonical) return '';

  // Dual 32-bit FNV-1a hash -> 16-char deterministic hex fingerprint
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  return `fp_${hex}`;
}

function sanitizeQuestionForCloud(q: QuizQuestion, stripPersonalStats: boolean): Record<string, unknown> {
  const opts = Array.isArray(q.options) ? q.options.slice(0, 4) : ['', '', '', ''];
  while (opts.length < 4) opts.push('');
  const safeOpts: [string, string, string, string] = [
    clampOptionalString(opts[0], 400),
    clampOptionalString(opts[1], 400),
    clampOptionalString(opts[2], 400),
    clampOptionalString(opts[3], 400),
  ];

  const base: Record<string, unknown> = {
    id: sanitizeId(q.id || `q-${Math.random().toString(36).slice(2, 8)}`, 'q'),
    question: clampString(q.question, 1200, 'Question'),
    options: safeOpts,
    correctIndex: clampNumber(q.correctIndex, 0, 3, 0),
    explanation: clampOptionalString(q.explanation, 2400),
    hint: clampOptionalString(q.hint, 500),
    importance: q.importance === 'high' ? 'high' : 'medium',
    conceptTag: clampString(q.conceptTag, 80, 'General'),
    sourceLabel: clampString(q.sourceLabel, 100, 'AI Quiz'),
    sourceType: q.sourceType || 'notes',
    flashcardFront: clampOptionalString(q.flashcardFront || q.question, 800),
    flashcardBack: clampOptionalString(q.flashcardBack || safeOpts[0], 1200),
    bookmarked: stripPersonalStats ? false : Boolean(q.bookmarked),
    attempts: stripPersonalStats ? 0 : clampNumber(q.attempts, 0, 10000, 0),
    wrongCount: stripPersonalStats ? 0 : clampNumber(q.wrongCount, 0, 10000, 0),
    skippedCount: stripPersonalStats ? 0 : clampNumber(q.skippedCount, 0, 10000, 0),
    lastAnsweredCorrect:
      stripPersonalStats
        ? null
        : typeof q.lastAnsweredCorrect === 'boolean'
        ? q.lastAnsweredCorrect
        : null,
    spacedRepetition: stripPersonalStats
      ? {
          intervalDays: 1,
          easeFactor: 2.5,
          repetitions: 0,
          nextReviewAt: new Date().toISOString(),
        }
      : {
          intervalDays: clampNumber(q.spacedRepetition?.intervalDays, 1, 3650, 1),
          easeFactor: clampNumber(q.spacedRepetition?.easeFactor, 1.3, 4.0, 2.5),
          repetitions: clampNumber(q.spacedRepetition?.repetitions, 0, 5000, 0),
          nextReviewAt: clampString(q.spacedRepetition?.nextReviewAt, 64, new Date().toISOString()),
        },
    createdAt: clampString(q.createdAt, 64, new Date().toISOString()),
  };

  if (typeof q.isImportantFlashcard === 'boolean') {
    base.isImportantFlashcard = q.isImportantFlashcard;
  }
  if (typeof q.importanceReason === 'string' && q.importanceReason.trim()) {
    base.importanceReason = clampOptionalString(q.importanceReason, 400);
  }

  return base;
}

function sanitizeAttemptForCloud(a: QuizAttemptSummary): Record<string, unknown> {
  return {
    id: sanitizeId(a.id || `att-${Date.now().toString(36)}`, 'att'),
    mode: a.mode === 'exam' ? 'exam' : 'practice',
    correctCount: clampNumber(a.correctCount, 0, 500, 0),
    wrongCount: clampNumber(a.wrongCount, 0, 500, 0),
    skippedCount: clampNumber(a.skippedCount, 0, 500, 0),
    totalCount: clampNumber(a.totalCount, 0, 500, 0),
    scorePercent: clampNumber(a.scorePercent, 0, 100, 0),
    accuracyPercent: clampNumber(a.accuracyPercent, 0, 100, 0),
    durationSeconds: clampNumber(a.durationSeconds, 0, 86400, 1),
    completedAt: clampString(a.completedAt, 64, new Date().toISOString()),
    topicBreakdown: Array.isArray(a.topicBreakdown) ? a.topicBreakdown.slice(0, 30) : [],
  };
}

export interface CloudUserProfileData {
  uid: string;
  userName: string;
  studentClass: string;
  streakDays: number;
  lastStudyDate: string;
  theme: 'dark' | 'light';
  autoShareQuizzes: boolean;
  isNewProfile?: boolean;
}

// Session-level cache of UIDs whose /users/{uid} document has already been confirmed to exist.
// Prevents helper writes (chapter sections, video cache) from re-reading or re-writing /users/{uid}.
const ensuredCloudProfileUids = new Set<string>();

async function ensureCloudUserProfileExistsFast(user: User): Promise<void> {
  const uid = sanitizeId(user.uid, 'user');
  if (ensuredCloudProfileUids.has(uid) || isFirestoreQuotaPaused()) return;
  await ensureCloudUserProfile(user, {});
}

/**
 * Ensures /users/{uid} exists (required by Master Gate before writing subcollection quizzes)
 * and syncs student profile/settings cleanly — skipping no-op writes to conserve Firestore quota.
 */
export async function ensureCloudUserProfile(
  user: User,
  input: {
    userName?: string | null;
    studentClass?: string | null;
    streakDays?: number;
    lastStudyDate?: string | null;
    theme?: 'dark' | 'light';
    autoShareQuizzes?: boolean;
    readOnlyIfExists?: boolean;
  }
): Promise<CloudUserProfileData> {
  const uid = sanitizeId(user.uid, 'user');
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const fallbackName = clampString(
    input.userName || user.displayName || user.email?.split('@')[0],
    60,
    'Student'
  );
  const fallbackClass = clampString(input.studentClass, 60, 'Class 10');
  const today = new Date().toISOString().slice(0, 10);

  if (isFirestoreQuotaPaused()) {
    return {
      uid,
      userName: fallbackName,
      studentClass: fallbackClass,
      streakDays: clampNumber(input.streakDays, 0, 10000, 1),
      lastStudyDate: clampOptionalString(input.lastStudyDate || today, 32),
      theme: input.theme === 'light' ? 'light' : 'dark',
      autoShareQuizzes: input.autoShareQuizzes !== false,
      isNewProfile: false,
    };
  }

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const resolvedTheme: 'dark' | 'light' = input.theme === 'light' ? 'light' : 'dark';
    const payload = {
      uid,
      userName: fallbackName,
      studentClass: fallbackClass,
      streakDays: clampNumber(input.streakDays, 0, 10000, 1),
      lastStudyDate: clampOptionalString(input.lastStudyDate || today, 32),
      theme: resolvedTheme,
      autoShareQuizzes: input.autoShareQuizzes !== false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, payload);
      ensuredCloudProfileUids.add(uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return {
      uid: payload.uid,
      userName: payload.userName,
      studentClass: payload.studentClass,
      streakDays: payload.streakDays,
      lastStudyDate: payload.lastStudyDate,
      theme: payload.theme,
      autoShareQuizzes: payload.autoShareQuizzes,
      isNewProfile: true,
    };
  }

  ensuredCloudProfileUids.add(uid);
  const existing = snap.data() as Record<string, unknown>;

  if (input.readOnlyIfExists) {
    return {
      uid,
      userName: clampString(existing.userName || fallbackName, 60, 'Student'),
      studentClass: clampString(existing.studentClass || fallbackClass, 60, 'Class 10'),
      streakDays: clampNumber(existing.streakDays, 0, 10000, 1),
      lastStudyDate: clampOptionalString(existing.lastStudyDate || today, 32),
      theme: existing.theme === 'light' ? 'light' : 'dark',
      autoShareQuizzes:
        typeof existing.autoShareQuizzes === 'boolean' ? existing.autoShareQuizzes : true,
      isNewProfile: false,
    };
  }

  const normalizedIncomingClass =
    input.studentClass && input.studentClass !== 'All Classes'
      ? input.studentClass
      : existing.studentClass || input.studentClass || fallbackClass;

  const nextProfile: CloudUserProfileData = {
    uid,
    userName: clampString(input.userName || existing.userName || fallbackName, 60, 'Student'),
    studentClass: clampString(normalizedIncomingClass, 60, 'Class 10'),
    streakDays: Math.max(
      clampNumber(existing.streakDays, 0, 10000, 1),
      clampNumber(input.streakDays, 0, 10000, 1)
    ),
    lastStudyDate: clampOptionalString(input.lastStudyDate || existing.lastStudyDate || today, 32),
    theme:
      input.theme === 'light' || input.theme === 'dark'
        ? input.theme
        : existing.theme === 'light'
        ? 'light'
        : 'dark',
    autoShareQuizzes:
      typeof input.autoShareQuizzes === 'boolean'
        ? input.autoShareQuizzes
        : Boolean(existing.autoShareQuizzes),
  };

  if (didUserProfileChange(existing, nextProfile)) {
    try {
      await updateDoc(ref, {
        userName: nextProfile.userName,
        studentClass: nextProfile.studentClass,
        streakDays: nextProfile.streakDays,
        lastStudyDate: nextProfile.lastStudyDate,
        theme: nextProfile.theme,
        autoShareQuizzes: nextProfile.autoShareQuizzes,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  return { ...nextProfile, isNewProfile: false };
}

/**
 * Syncs a personal AI-generated quiz to /users/{uid}/quizzes/{quizId}.
 * Never syncs transient Weak Bank practice sessions or community-owned quizzes.
 */
export async function syncMyQuizToCloud(
  user: User,
  quiz: QuizFile,
  profileFallback?: { userName?: string | null; studentClass?: string | null }
): Promise<void> {
  if (
    isFirestoreQuotaPaused() ||
    quiz.isCommunity ||
    quiz.isWeakPractice ||
    quiz.sourceSummary === 'Weak Bank Generator'
  ) {
    return;
  }

  const uid = sanitizeId(user.uid, 'user');
  const quizId = sanitizeId(quiz.id, 'quiz');
  const path = `users/${uid}/quizzes/${quizId}`;
  const ref = doc(db, 'users', uid, 'quizzes', quizId);

  const fp = computeQuizFingerprintId(quiz);
  const questions = (quiz.questions ?? [])
    .slice(0, MAX_QUESTIONS)
    .map((q) => sanitizeQuestionForCloud(q, false));
  const attempts = (quiz.attemptHistory ?? [])
    .slice(0, MAX_ATTEMPTS)
    .map((a) => sanitizeAttemptForCloud(a));

  const authorName = clampString(
    quiz.authorName && quiz.authorName !== 'You'
      ? quiz.authorName
      : profileFallback?.userName || user.displayName || 'Student',
    60,
    'Student'
  );

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const createPayload = {
      id: quizId,
      ownerId: uid,
      title: clampString(quiz.title, 140, 'Untitled Study Session'),
      subject: clampString(quiz.subject, 80, 'General'),
      language: clampString(quiz.language, 40, 'auto'),
      pinned: Boolean(quiz.pinned),
      captureCount: clampNumber(quiz.captureCount, 0, 5000, 0),
      authorName,
      isShared: Boolean(quiz.isShared),
      sharedAt: clampOptionalString(quiz.sharedAt ?? '', 64),
      contentFingerprint: fp.slice(0, 64),
      sourceSummary: clampString(quiz.sourceSummary, 120, 'AI Study Quiz'),
      bestScorePercent:
        typeof quiz.bestScorePercent === 'number'
          ? clampNumber(quiz.bestScorePercent, 0, 100, 0)
          : -1,
      questions,
      attemptHistory: attempts,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, createPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    const existingData = snap.data() as Record<string, unknown>;
    const nextContentFields = {
      title: clampString(quiz.title, 140, 'Untitled Study Session'),
      subject: clampString(quiz.subject, 80, 'General'),
      language: clampString(quiz.language, 40, 'auto'),
      captureCount: clampNumber(quiz.captureCount, 0, 5000, 0),
      isShared: Boolean(quiz.isShared),
      sharedAt: clampOptionalString(quiz.sharedAt ?? '', 64),
      contentFingerprint: fp.slice(0, 64),
      bestScorePercent:
        typeof quiz.bestScorePercent === 'number'
          ? clampNumber(quiz.bestScorePercent, 0, 100, 0)
          : -1,
      questions,
      attemptHistory: attempts,
    };
    if (didQuizContentChange(existingData, nextContentFields)) {
      try {
        await updateDoc(ref, {
          ...nextContentFields,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
    // If pinned changed, run Action 1 metadata update cleanly
    if (Boolean(existingData.pinned) !== Boolean(quiz.pinned)) {
      try {
        await updateDoc(ref, {
          pinned: Boolean(quiz.pinned),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
  }
}

export const MIN_SHARED_QUIZ_QUESTIONS = 50;
export const MAX_SESSION_QUIZ_QUESTIONS = 200;

/**
 * Deterministic, stable Firestore document ID for a user's shared quiz so that
 * growing a live quiz (e.g. 50 -> 54 -> 100 -> 200 Qs) updates the SAME document
 * in /sharedQuizzes instead of spamming duplicate snapshots for every 4 questions.
 */
export function computeStableSharedQuizId(uid: string, quizId: string): string {
  const safeUid = sanitizeId(uid, 'user').slice(0, 14);
  const safeQuiz = sanitizeId(quizId, 'quiz').slice(0, 42);
  const combined = `sq_${safeUid}_${safeQuiz}`;
  return combined.length >= 8 ? combined.slice(0, 64) : `${combined}_quiz0001`.slice(0, 64);
}

/**
 * Publishes an AI-generated quiz to multi-user Others' Quizzes (/sharedQuizzes/{sharedDocId})
 * ONLY when it has at least MIN_SHARED_QUIZ_QUESTIONS (50) questions, and updates the SAME
 * document in-place when additional questions are added (zero duplicate snapshot spam!).
 */
export async function publishSharedQuizOnceToCloud(
  user: User,
  quiz: QuizFile,
  studentClass: string,
  displayName?: string | null
): Promise<boolean> {
  if (
    isFirestoreQuotaPaused() ||
    quiz.isCommunity ||
    quiz.isWeakPractice ||
    !quiz.isShared ||
    !Array.isArray(quiz.questions) ||
    quiz.questions.length < MIN_SHARED_QUIZ_QUESTIONS
  ) {
    return false;
  }

  const uid = sanitizeId(user.uid, 'user');
  const safeSourceQuizId = sanitizeId(quiz.id, 'quiz');
  const sharedDocId = computeStableSharedQuizId(uid, quiz.id);
  const path = `sharedQuizzes/${sharedDocId}`;
  const ref = doc(db, 'sharedQuizzes', sharedDocId);

  const rawSanitized = quiz.questions
    .slice(0, MAX_QUESTIONS)
    .map((q) => sanitizeQuestionForCloud(q, true));

  // Protect against Firestore's 1 MiB document size hard limit (especially for 100-200 Q Hindi Devanagari quizzes)
  const estimateUtf8Bytes = (obj: unknown): number => {
    try {
      const json = JSON.stringify(obj);
      return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length * 2;
    } catch {
      return 0;
    }
  };
  let sanitizedQuestions = rawSanitized;
  if (estimateUtf8Bytes(sanitizedQuestions) > 840_000) {
    sanitizedQuestions = rawSanitized.map((q) => ({
      ...q,
      explanation: clampOptionalString(q.explanation, 420),
      hint: clampOptionalString(q.hint, 160),
      flashcardFront: clampOptionalString(q.flashcardFront, 220),
      flashcardBack: clampOptionalString(q.flashcardBack, 280),
    }));
  }
  if (estimateUtf8Bytes(sanitizedQuestions) > 860_000) {
    sanitizedQuestions = sanitizedQuestions.map((q) => ({
      ...q,
      explanation: clampOptionalString(q.explanation, 220),
      hint: '',
      flashcardFront: clampOptionalString(q.question, 160),
      flashcardBack: '',
    }));
  }

  if (sanitizedQuestions.length < MIN_SHARED_QUIZ_QUESTIONS) {
    return false;
  }

  const authorName = clampString(
    displayName || (quiz.authorName !== 'You' ? quiz.authorName : '') || user.displayName,
    60,
    'Student'
  );
  const safeStudentClass = clampString(studentClass, 60, 'Class 10');
  const safeTitle = clampString(quiz.title, 140, 'Shared Study Quiz');
  const safeSubject = clampString(quiz.subject, 80, 'General');

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    const existingData = existingSnap.data();
    // Only the original author may update their shared quiz in-place
    if (existingData.authorId !== uid) {
      return false;
    }
    const existingCount =
      typeof existingData.questionCount === 'number'
        ? existingData.questionCount
        : Array.isArray(existingData.questions)
          ? existingData.questions.length
          : 0;
    const needsUpdate =
      sanitizedQuestions.length !== existingCount ||
      existingData.title !== safeTitle ||
      existingData.subject !== safeSubject ||
      existingData.authorName !== authorName ||
      existingData.studentClass !== safeStudentClass;

    if (!needsUpdate) {
      return false;
    }

    try {
      await updateDoc(ref, {
        title: safeTitle,
        subject: safeSubject,
        authorName,
        studentClass: safeStudentClass,
        questionCount: sanitizedQuestions.length,
        questions: sanitizedQuestions,
        updatedAt: serverTimestamp(),
      });
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  const payload = {
    id: sharedDocId,
    sourceQuizId: safeSourceQuizId,
    authorId: uid,
    authorName,
    studentClass: safeStudentClass,
    title: safeTitle,
    subject: safeSubject,
    language: clampString(quiz.language, 40, 'auto'),
    contentFingerprint: sharedDocId,
    sourceSummary: clampString(quiz.sourceSummary, 120, 'AI Study Quiz'),
    visibility: 'public' as const,
    questionCount: sanitizedQuestions.length,
    questions: sanitizedQuestions,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unpublishSharedQuizFromCloud(user: User, quiz: QuizFile): Promise<void> {
  if (isFirestoreQuotaPaused()) return;
  const uid = sanitizeId(user.uid, 'user');
  const candidateIds = new Set<string>();
  candidateIds.add(computeStableSharedQuizId(uid, quiz.id));
  const legacyFp = computeQuizFingerprintId(quiz);
  if (legacyFp && legacyFp.length >= 8) {
    candidateIds.add(sanitizeId(legacyFp, 'fp'));
  }

  for (const docId of candidateIds) {
    const path = `sharedQuizzes/${docId}`;
    const ref = doc(db, 'sharedQuizzes', docId);
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
    if (!snap.exists()) continue;
    if (snap.data().authorId !== user.uid) continue;
    try {
      await deleteDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}

export async function deleteMyQuizFromCloud(user: User, quizId: string): Promise<void> {
  if (isFirestoreQuotaPaused()) return;
  const uid = sanitizeId(user.uid, 'user');
  const safeQuizId = sanitizeId(quizId, 'quiz');
  const path = `users/${uid}/quizzes/${safeQuizId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'quizzes', safeQuizId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeCloudMyQuizzes(
  user: User,
  onQuizzes: (quizzes: QuizFile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const uid = sanitizeId(user.uid, 'user');
  const path = `users/${uid}/quizzes`;
  const q = query(collection(db, 'users', uid, 'quizzes'), where('ownerId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: QuizFile[] = snapshot.docs.map((d) => {
        const data = d.data();
        const bestRaw = typeof data.bestScorePercent === 'number' ? data.bestScorePercent : -1;
        return {
          id: String(data.id || d.id),
          title: String(data.title || 'Untitled Study Session'),
          subject: String(data.subject || 'General'),
          language: String(data.language || 'auto'),
          pinned: Boolean(data.pinned),
          captureCount: typeof data.captureCount === 'number' ? data.captureCount : 0,
          questions: Array.isArray(data.questions)
            ? (data.questions as Partial<QuizQuestion>[]).map((item, idx) =>
                normalizeQuizQuestion(item, idx)
              )
            : [],
          attemptHistory: Array.isArray(data.attemptHistory)
            ? (data.attemptHistory as QuizAttemptSummary[])
            : [],
          bestScorePercent: bestRaw >= 0 ? bestRaw : null,
          authorName: String(data.authorName || user.displayName || 'You'),
          isCommunity: false,
          isShared: Boolean(data.isShared),
          sharedAt: typeof data.sharedAt === 'string' && data.sharedAt ? data.sharedAt : null,
          contentFingerprint:
            typeof data.contentFingerprint === 'string' ? data.contentFingerprint : undefined,
          sourceSummary: String(data.sourceSummary || 'AI Study Quiz'),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      onQuizzes(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function subscribeCloudSharedQuizzes(
  user: User | null,
  onQuizzes: (quizzes: QuizFile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (isFirestoreQuotaPaused()) {
    return () => {};
  }
  const path = 'sharedQuizzes';
  const q = query(
    collection(db, 'sharedQuizzes'),
    where('visibility', '==', 'public'),
    limit(120)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      // Only show quizzes with >= 50 questions and collapse any legacy duplicate snapshots of the same sourceQuizId
      const bestBySourceKey = new Map<string, QuizFile>();

      for (const d of snapshot.docs) {
        const data = d.data();
        if (
          String(d.id).startsWith('challenge_') ||
          String(data.studentClass || '').startsWith('SQC|')
        ) {
          continue;
        }
        const questions = Array.isArray(data.questions)
          ? (data.questions as Partial<QuizQuestion>[]).map((item, idx) =>
              normalizeQuizQuestion(item, idx)
            )
          : [];
        if (questions.length < MIN_SHARED_QUIZ_QUESTIONS) {
          continue;
        }
        const isOwn = Boolean(user && data.authorId === user.uid);
        const item: QuizFile = {
          id: String(data.id || d.id),
          title: String(data.title || 'Shared Quiz'),
          subject: String(data.subject || 'General'),
          language: String(data.language || 'auto'),
          pinned: false,
          captureCount: 1,
          questions,
          attemptHistory: [],
          bestScorePercent: null,
          authorName: isOwn
            ? `${String(data.authorName || user?.displayName || 'You')} (You)`
            : String(data.authorName || 'Student'),
          isCommunity: true,
          isShared: true,
          sharedAt: toIsoString(data.createdAt),
          contentFingerprint: String(data.contentFingerprint || d.id),
          sourceSummary: `${String(data.studentClass || 'All Classes')} · ${String(
            data.sourceSummary || 'Community Quiz'
          )}`,
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };

        const dedupKey = `${String(data.authorId || 'anon')}::${String(data.sourceQuizId || item.id)}`;
        const prev = bestBySourceKey.get(dedupKey);
        if (!prev || item.questions.length > prev.questions.length) {
          bestBySourceKey.set(dedupKey, item);
        }
      }

      const items = Array.from(bestBySourceKey.values());
      items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      onQuizzes(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function publishFriendChallengeToCloud(
  challenge: import('../types').FriendChallenge
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  if (!challenge?.quiz?.questions?.length) return false;

  const cleanCode = challenge.code
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  const docId = `challenge_${cleanCode}`.slice(0, 64);
  if (docId.length < 8) return false;

  const uid = sanitizeId(user.uid, 'user');
  const safeSourceQuizId = sanitizeId(challenge.quiz.id || docId, 'challenge');
  const sanitizedQuestions = challenge.quiz.questions
    .slice(0, MAX_QUESTIONS)
    .map((q) => sanitizeQuestionForCloud(q, true));
  if (sanitizedQuestions.length === 0) return false;

  const ms = challenge.markingScheme;
  const cs = challenge.challengerScore;
  const scorePart = cs
    ? `${cs.score}:${cs.maxScore}:${cs.scorePercent}:${cs.accuracyPercent}:${cs.durationSeconds}`
    : '';
  const encodedMeta = clampString(
    `SQC|${ms.correctMarks}|${ms.negativeMarks}|${ms.durationMinutes}|${ms.timerMode}|${
      ms.instantFeedback ? 1 : 0
    }|${ms.presetId}|${scorePart}`,
    60,
    'SQC|1|0|20|timed|0|board|'
  );

  const payload = {
    id: docId,
    sourceQuizId: safeSourceQuizId,
    authorId: uid,
    authorName: clampString(challenge.challengerName, 60, 'Student'),
    studentClass: encodedMeta,
    title: clampString(challenge.quiz.title, 140, 'Friend Challenge Quiz'),
    subject: clampString(challenge.quiz.subject, 80, 'General'),
    language: clampString(challenge.quiz.language, 40, 'Hindi'),
    contentFingerprint: docId,
    sourceSummary: clampString(
      `Friend Challenge by ${challenge.challengerName} (${challenge.code.toUpperCase()})`,
      120,
      'Friend Challenge'
    ),
    visibility: 'public' as const,
    questionCount: sanitizedQuestions.length,
    questions: sanitizedQuestions,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (isFirestoreQuotaPaused()) return false;
  try {
    await setDoc(doc(db, 'sharedQuizzes', docId), payload);
    return true;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
      void pauseFirestoreNetworkForQuota();
    }
    return false;
  }
}

export async function fetchFriendChallengeFromCloud(
  rawCode: string
): Promise<import('../types').FriendChallenge | null> {
  const clean = rawCode.trim().toUpperCase();
  const normalized = clean.startsWith('SQ-') ? clean : `SQ-${clean.replace(/^SQ-?/i, '')}`;
  const docId = `challenge_${normalized.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`.slice(0, 64);

  try {
    const snap = await getDoc(doc(db, 'sharedQuizzes', docId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const questions = Array.isArray(data.questions)
      ? (data.questions as Partial<QuizQuestion>[]).map((item, idx) =>
          normalizeQuizQuestion(item, idx)
        )
      : [];
    if (questions.length === 0) return null;

    const metaParts = String(data.studentClass || '').split('|');
    const isSqc = metaParts[0] === 'SQC';
    const correctMarks = isSqc ? Number(metaParts[1]) || 1 : 1;
    const negativeMarks = isSqc ? Number(metaParts[2]) || 0 : 0;
    const durationMinutes = isSqc
      ? Number(metaParts[3]) || Math.max(10, questions.length * 2)
      : Math.max(10, questions.length * 2);
    const timerMode: 'timed' | 'untimed' =
      isSqc && metaParts[4] === 'untimed' ? 'untimed' : 'timed';
    const instantFeedback = isSqc && metaParts[5] === '1';
    const presetId = (isSqc && metaParts[6] ? metaParts[6] : 'board') as import('../types').ExamMarkingScheme['presetId'];

    let challengerScore: import('../types').FriendChallenge['challengerScore'] = null;
    const leaderboard: import('../types').FriendChallenge['leaderboard'] = [];
    const challengerName = String(data.authorName || 'Student');
    const createdAtIso = toIsoString(data.createdAt);

    if (isSqc && metaParts[7]) {
      const sp = metaParts[7].split(':');
      if (sp.length >= 5) {
        challengerScore = {
          score: Number(sp[0]) || 0,
          maxScore: Number(sp[1]) || questions.length * correctMarks,
          scorePercent: Number(sp[2]) || 0,
          accuracyPercent: Number(sp[3]) || 0,
          durationSeconds: Number(sp[4]) || 60,
        };
        leaderboard.push({
          id: `challenger_${normalized.toLowerCase()}`,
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
          submittedAt: createdAtIso,
          completedAt: createdAtIso,
          isChallenger: true,
        });
      }
    }

    return {
      code: normalized,
      challengerName,
      challengerScore,
      markingScheme: {
        presetId,
        label: presetId === 'board' ? 'Board Exam' : 'Exam Mode',
        correctMarks,
        negativeMarks,
        timerMode,
        durationMinutes,
        instantFeedback,
      },
      quiz: {
        id: `challenge-${normalized.toLowerCase()}`,
        title: String(data.title || 'Friend Challenge Quiz'),
        subject: String(data.subject || 'General'),
        language: String(data.language || 'Hindi'),
        pinned: false,
        captureCount: 1,
        questions,
        attemptHistory: [],
        bestScorePercent: null,
        authorName: challengerName,
        isCommunity: false,
        isShared: false,
        sourceSummary: String(data.sourceSummary || `Friend Challenge (${normalized})`),
        createdAt: createdAtIso,
        updatedAt: toIsoString(data.updatedAt),
      },
      leaderboard,
      createdAt: createdAtIso,
    };
  } catch {
    return null;
  }
}


// ============================================================================
// Shared Cloud Video Material Cache (/videoStudyCache/{videoKey})
// Stores canonical video link -> extracted study material (ZERO video files!)
// so same or any other student gets instant answers from saved knowledge.
// ============================================================================

const LOCAL_VIDEO_CACHE_KEY = 'sq_video_material_cache_v1';
const MAX_LOCAL_VIDEO_CACHE_ENTRIES = 12;

export interface CloudVideoStudyRecord {
  videoKey: string;
  videoUrl: string;
  videoTitle: string;
  sourceKind: 'youtube_native' | 'web_url_context';
  detectedSubject: string;
  detectedLanguage: string;
  durationSeconds: number | null;
  summary: string;
  topicsCovered: string[];
  extractedMaterial: string;
  explainMarkdown: string;
  summaryMarkdown: string;
  importantQuestions: VideoImportantQuestionItem[];
  quizQuestions: QuizQuestion[];
  importantQuizQuestions: QuizQuestion[];
  contributorId: string;
  modelLabel: string;
  updatedAt: string;
}

function readLocalVideoCacheMap(): Record<string, CloudVideoStudyRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_VIDEO_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, CloudVideoStudyRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeLocalVideoCacheRecord(record: CloudVideoStudyRecord): void {
  if (typeof window === 'undefined' || !record.videoKey) return;
  try {
    const map = readLocalVideoCacheMap();
    map[record.videoKey] = record;
    const sortedEntries = Object.entries(map)
      .sort(
        ([, a], [, b]) =>
          new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      )
      .slice(0, MAX_LOCAL_VIDEO_CACHE_ENTRIES);
    window.localStorage.setItem(
      LOCAL_VIDEO_CACHE_KEY,
      JSON.stringify(Object.fromEntries(sortedEntries))
    );
  } catch {
    // Ignore localStorage quota limits gracefully
  }
}

function sanitizeImportantQuestionForCloud(
  item: VideoImportantQuestionItem,
  idx: number
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: sanitizeId(item.id || `imp-${idx + 1}`, 'imp'),
    question: clampString(item.question, 1000, 'Important Question'),
    answer: clampString(item.answer, 2500, 'Refer to lecture notes.'),
    reason: clampString(item.reason, 300, 'High-Yield Exam Topic'),
    conceptTag: clampString(item.conceptTag, 80, 'General'),
  };
  if (typeof item.timestamp === 'string' && item.timestamp.trim()) {
    out.timestamp = item.timestamp.trim().slice(0, 40);
  }
  return out;
}

function mergeUniqueTopics(existingTopics: string[], newTopics: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...existingTopics, ...newTopics]) {
    const clean = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 40) break;
  }
  return out;
}

function mergeExtractedMaterialStrings(existingMat: string, nextMat: string): string {
  const a = existingMat.trim();
  const b = nextMat.trim();
  if (!a) return b.slice(0, 155_000);
  if (!b) return a.slice(0, 155_000);
  if (a.includes(b.slice(0, Math.min(200, b.length)))) {
    return (b.length > a.length ? b : a).slice(0, 155_000);
  }
  if (b.includes(a.slice(0, Math.min(200, a.length)))) {
    return b.slice(0, 155_000);
  }
  return `${a}\n\n---\n\n${b}`.slice(0, 155_000);
}

function hydrateCloudVideoRecord(
  videoKey: string,
  data: Record<string, unknown>
): CloudVideoStudyRecord {
  const rawDuration = typeof data.durationSeconds === 'number' ? data.durationSeconds : -1;
  return {
    videoKey,
    videoUrl: String(data.videoUrl || ''),
    videoTitle: String(data.videoTitle || 'Lecture Video'),
    sourceKind: data.sourceKind === 'web_url_context' ? 'web_url_context' : 'youtube_native',
    detectedSubject: String(data.detectedSubject || 'General'),
    detectedLanguage: String(data.detectedLanguage || 'auto'),
    durationSeconds: rawDuration >= 0 ? rawDuration : null,
    summary: String(data.summary || ''),
    topicsCovered: Array.isArray(data.topicsCovered)
      ? data.topicsCovered.filter((t): t is string => typeof t === 'string').slice(0, 40)
      : [],
    extractedMaterial: String(data.extractedMaterial || ''),
    explainMarkdown: String(data.explainMarkdown || ''),
    summaryMarkdown: String(data.summaryMarkdown || ''),
    importantQuestions: Array.isArray(data.importantQuestions)
      ? (data.importantQuestions as VideoImportantQuestionItem[])
      : [],
    quizQuestions: Array.isArray(data.quizQuestions)
      ? (data.quizQuestions as Partial<QuizQuestion>[]).map((q, i) => normalizeQuizQuestion(q, i))
      : [],
    importantQuizQuestions: Array.isArray(data.importantQuizQuestions)
      ? (data.importantQuizQuestions as Partial<QuizQuestion>[]).map((q, i) =>
          normalizeQuizQuestion(q, i)
        )
      : [],
    contributorId: String(data.contributorId || ''),
    modelLabel: String(data.modelLabel || 'StudyQuiz Cloud AI'),
    updatedAt: toIsoString(data.updatedAt),
  };
}

/**
 * Looks up saved extracted video material by canonical link key in Firestore
 * (/videoStudyCache/{videoKey}), with automatic local cache fallback.
 */
export async function fetchCloudVideoStudyCache(
  rawUrl: string
): Promise<CloudVideoStudyRecord | null> {
  const videoKey = computeVideoCacheKey(rawUrl);
  if (!videoKey || !VALID_ID_REGEX.test(videoKey)) return null;

  const localHit = readLocalVideoCacheMap()[videoKey] ?? null;

  if (!auth.currentUser) {
    return localHit;
  }

  const path = `videoStudyCache/${videoKey}`;
  try {
    const snap = await getDoc(doc(db, 'videoStudyCache', videoKey));
    if (!snap.exists()) {
      return localHit;
    }
    const record = hydrateCloudVideoRecord(videoKey, snap.data() as Record<string, unknown>);
    writeLocalVideoCacheRecord(record);
    return record;
  } catch (err) {
    // Log structured Firestore error per SDK spec, while falling back cleanly to local cache
    try {
      handleFirestoreError(err, OperationType.GET, path);
    } catch {
      // Do not break Video Study UX if offline or rules temporarily deny
    }
    return localHit;
  }
}

/**
 * Saves or enriches the Cloud Firestore mapping (video link -> extracted study material)
 * so the same or any other student pasting this link gets instant answers.
 */
export async function saveCloudVideoStudyCache(
  result: VideoStudyAnalysisResult
): Promise<CloudVideoStudyRecord | null> {
  const videoKey = computeVideoCacheKey(result.videoUrl);
  const canonicalUrl = normalizeCanonicalVideoUrl(result.videoUrl) || result.videoUrl;
  if (!videoKey || !VALID_ID_REGEX.test(videoKey) || !canonicalUrl) return null;

  const prevLocal = readLocalVideoCacheMap()[videoKey] ?? null;

  const buildMaterialFromResult = (): string => {
    if (result.extractedMaterial && result.extractedMaterial.trim().length > 40) {
      return result.extractedMaterial.trim();
    }
    const lines: string[] = [
      `Video Title: ${result.videoTitle}`,
      `Subject: ${result.detectedSubject} | Language: ${result.detectedLanguage}`,
      result.summary ? `Summary: ${result.summary}` : '',
      result.topicsCovered?.length ? `Topics: ${result.topicsCovered.join(', ')}` : '',
      result.markdownContent ? result.markdownContent : '',
      result.importantQuestions?.length
        ? result.importantQuestions
            .slice(0, 50)
            .map((iq, idx) => `${idx + 1}. Q: ${iq.question} | A: ${iq.answer}`)
            .join('\n')
        : '',
      result.questions?.length
        ? result.questions
            .slice(0, 100)
            .map(
              (q, idx) =>
                `${idx + 1}. ${q.question} -> ${q.options[q.correctIndex] ?? ''} (${q.explanation})`
            )
            .join('\n')
        : '',
    ].filter(Boolean);
    return lines.join('\n\n');
  };

  const freshMaterial = buildMaterialFromResult();
  const nextExplain =
    result.action === 'explain' && result.markdownContent?.trim()
      ? result.markdownContent.trim().slice(0, 155_000)
      : prevLocal?.explainMarkdown || '';
  const nextSummaryMd =
    result.action === 'summarize' && result.markdownContent?.trim()
      ? result.markdownContent.trim().slice(0, 115_000)
      : prevLocal?.summaryMarkdown || '';
  const nextImpQs =
    result.action === 'important_questions' &&
    Array.isArray(result.importantQuestions) &&
    result.importantQuestions.length > 0
      ? result.importantQuestions.slice(0, 80)
      : prevLocal?.importantQuestions || [];
  const nextQuizQs =
    result.action === 'make_quiz' &&
    Array.isArray(result.questions) &&
    result.questions.length > 0 &&
    result.questions.length >= (prevLocal?.quizQuestions?.length ?? 0)
      ? result.questions.slice(0, 160)
      : prevLocal?.quizQuestions || [];
  const nextImpQuizQs =
    result.action === 'important_quiz' &&
    Array.isArray(result.questions) &&
    result.questions.length > 0 &&
    result.questions.length >= (prevLocal?.importantQuizQuestions?.length ?? 0)
      ? result.questions.slice(0, 120)
      : prevLocal?.importantQuizQuestions || [];

  const mergedLocalRecord: CloudVideoStudyRecord = {
    videoKey,
    videoUrl: canonicalUrl.slice(0, 1000),
    videoTitle: clampString(result.videoTitle, 200, 'Lecture Video'),
    sourceKind: result.sourceKind === 'web_url_context' ? 'web_url_context' : 'youtube_native',
    detectedSubject: clampString(result.detectedSubject, 80, 'General'),
    detectedLanguage: clampString(result.detectedLanguage, 40, 'auto'),
    durationSeconds:
      typeof result.durationSeconds === 'number' && Number.isFinite(result.durationSeconds)
        ? Math.min(86400, Math.max(0, Math.round(result.durationSeconds)))
        : prevLocal?.durationSeconds ?? null,
    summary: clampOptionalString(result.summary || prevLocal?.summary || '', 3000),
    topicsCovered: mergeUniqueTopics(prevLocal?.topicsCovered || [], result.topicsCovered || []),
    extractedMaterial: clampString(
      mergeExtractedMaterialStrings(prevLocal?.extractedMaterial || '', freshMaterial),
      155_000,
      result.videoTitle || 'Lecture Material'
    ),
    explainMarkdown: nextExplain,
    summaryMarkdown: nextSummaryMd,
    importantQuestions: nextImpQs,
    quizQuestions: nextQuizQs,
    importantQuizQuestions: nextImpQuizQs,
    contributorId: auth.currentUser?.uid || prevLocal?.contributorId || 'local',
    modelLabel: clampOptionalString(result.modelLabel || 'StudyQuiz AI', 100),
    updatedAt: new Date().toISOString(),
  };

  writeLocalVideoCacheRecord(mergedLocalRecord);

  const user = auth.currentUser;
  if (!user || !user.emailVerified || isFirestoreQuotaPaused()) {
    return mergedLocalRecord;
  }

  const uid = sanitizeId(user.uid, 'user');
  const path = `videoStudyCache/${videoKey}`;
  const ref = doc(db, 'videoStudyCache', videoKey);

  try {
    // Ensure /users/{uid} exists once per session to satisfy Firestore rules with zero redundant writes
    await ensureCloudUserProfileExistsFast(user);

    const existingSnap = await getDoc(ref);

    if (!existingSnap.exists()) {
      const createPayload = {
        videoKey,
        videoUrl: mergedLocalRecord.videoUrl,
        videoTitle: mergedLocalRecord.videoTitle,
        sourceKind: mergedLocalRecord.sourceKind,
        detectedSubject: mergedLocalRecord.detectedSubject,
        detectedLanguage: mergedLocalRecord.detectedLanguage,
        durationSeconds: mergedLocalRecord.durationSeconds ?? -1,
        summary: mergedLocalRecord.summary,
        topicsCovered: mergedLocalRecord.topicsCovered,
        extractedMaterial: mergedLocalRecord.extractedMaterial,
        explainMarkdown: mergedLocalRecord.explainMarkdown,
        summaryMarkdown: mergedLocalRecord.summaryMarkdown,
        importantQuestions: mergedLocalRecord.importantQuestions
          .slice(0, 80)
          .map((item, idx) => sanitizeImportantQuestionForCloud(item, idx)),
        quizQuestions: mergedLocalRecord.quizQuestions
          .slice(0, 160)
          .map((q) => sanitizeQuestionForCloud(q, true)),
        importantQuizQuestions: mergedLocalRecord.importantQuizQuestions
          .slice(0, 120)
          .map((q) => sanitizeQuestionForCloud(q, true)),
        contributorId: uid,
        modelLabel: mergedLocalRecord.modelLabel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, createPayload);
      return mergedLocalRecord;
    }

    const existingData = hydrateCloudVideoRecord(
      videoKey,
      existingSnap.data() as Record<string, unknown>
    );

    const combinedTopics = mergeUniqueTopics(
      existingData.topicsCovered,
      mergedLocalRecord.topicsCovered
    );
    const combinedMaterial = clampString(
      mergeExtractedMaterialStrings(
        existingData.extractedMaterial,
        mergedLocalRecord.extractedMaterial
      ),
      155_000,
      existingData.videoTitle || 'Lecture Material'
    );
    const combinedExplain = (
      result.action === 'explain' && result.markdownContent?.trim()
        ? result.markdownContent.trim()
        : existingData.explainMarkdown || mergedLocalRecord.explainMarkdown
    ).slice(0, 155_000);
    const combinedSummaryMd = (
      result.action === 'summarize' && result.markdownContent?.trim()
        ? result.markdownContent.trim()
        : existingData.summaryMarkdown || mergedLocalRecord.summaryMarkdown
    ).slice(0, 115_000);
    const combinedImpQs =
      result.action === 'important_questions' &&
      Array.isArray(result.importantQuestions) &&
      result.importantQuestions.length > 0
        ? result.importantQuestions.slice(0, 80)
        : existingData.importantQuestions.length > 0
          ? existingData.importantQuestions.slice(0, 80)
          : mergedLocalRecord.importantQuestions.slice(0, 80);
    const combinedQuizQs =
      result.action === 'make_quiz' &&
      Array.isArray(result.questions) &&
      result.questions.length >= existingData.quizQuestions.length
        ? result.questions.slice(0, 160)
        : existingData.quizQuestions.length > 0
          ? existingData.quizQuestions.slice(0, 160)
          : mergedLocalRecord.quizQuestions.slice(0, 160);
    const combinedImpQuizQs =
      result.action === 'important_quiz' &&
      Array.isArray(result.questions) &&
      result.questions.length >= existingData.importantQuizQuestions.length
        ? result.questions.slice(0, 120)
        : existingData.importantQuizQuestions.length > 0
          ? existingData.importantQuizQuestions.slice(0, 120)
          : mergedLocalRecord.importantQuizQuestions.slice(0, 120);

    const isOriginalContributor = existingData.contributorId === uid;
    const baseEnrichment: Record<string, unknown> = {
      topicsCovered: combinedTopics,
      extractedMaterial: combinedMaterial,
      explainMarkdown: combinedExplain,
      summaryMarkdown: combinedSummaryMd,
      importantQuestions: combinedImpQs.map((item, idx) =>
        sanitizeImportantQuestionForCloud(item, idx)
      ),
      quizQuestions: combinedQuizQs.map((q) => sanitizeQuestionForCloud(q, true)),
      importantQuizQuestions: combinedImpQuizQs.map((q) => sanitizeQuestionForCloud(q, true)),
      modelLabel: mergedLocalRecord.modelLabel,
      updatedAt: serverTimestamp(),
    };

    if (isOriginalContributor) {
      baseEnrichment.videoTitle = mergedLocalRecord.videoTitle;
      baseEnrichment.detectedSubject = mergedLocalRecord.detectedSubject;
      baseEnrichment.detectedLanguage = mergedLocalRecord.detectedLanguage;
      baseEnrichment.durationSeconds =
        mergedLocalRecord.durationSeconds ?? existingData.durationSeconds ?? -1;
      baseEnrichment.summary = mergedLocalRecord.summary || existingData.summary;
    }

    await updateDoc(ref, baseEnrichment);

    const updatedRecord: CloudVideoStudyRecord = {
      ...existingData,
      ...(isOriginalContributor
        ? {
            videoTitle: mergedLocalRecord.videoTitle,
            detectedSubject: mergedLocalRecord.detectedSubject,
            detectedLanguage: mergedLocalRecord.detectedLanguage,
            durationSeconds: mergedLocalRecord.durationSeconds ?? existingData.durationSeconds,
            summary: mergedLocalRecord.summary || existingData.summary,
          }
        : {}),
      topicsCovered: combinedTopics,
      extractedMaterial: combinedMaterial,
      explainMarkdown: combinedExplain,
      summaryMarkdown: combinedSummaryMd,
      importantQuestions: combinedImpQs,
      quizQuestions: combinedQuizQs,
      importantQuizQuestions: combinedImpQuizQs,
      modelLabel: mergedLocalRecord.modelLabel,
      updatedAt: new Date().toISOString(),
    };
    writeLocalVideoCacheRecord(updatedRecord);
    return updatedRecord;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Non-fatal: local cache already saved; do not disrupt the student's completed result
    }
    return mergedLocalRecord;
  }
}

/**
 * Checks if a CloudVideoStudyRecord already contains a direct instant answer
 * for the requested action (when no custom additionalComment overrides it).
 */
export function buildInstantResultFromCloudVideoCache(
  record: CloudVideoStudyRecord,
  action: VideoStudyAction,
  requestedQuestionCount: number
): VideoStudyAnalysisResult | null {
  const videoId = extractYouTubeVideoId(record.videoUrl);
  const base = {
    action,
    videoUrl: record.videoUrl,
    videoId,
    sourceKind: record.sourceKind,
    videoTitle: record.videoTitle,
    durationSeconds: record.durationSeconds,
    segmentsProcessed: 1,
    totalSegments: 1,
    detectedSubject: record.detectedSubject,
    detectedLanguage: record.detectedLanguage,
    summary: record.summary,
    topicsCovered: record.topicsCovered,
    extractedMaterial: record.extractedMaterial,
    fromCloudCache: 'instant' as const,
    modelUsed: 'cloud-memory-cache',
    modelLabel: `Cloud Memory · ${record.modelLabel || 'Saved Material'}`,
  };

  if (action === 'explain' && record.explainMarkdown.trim().length >= 80) {
    return {
      ...base,
      suggestedTitle: `Full Explanation · ${record.videoTitle}`.slice(0, 110),
      markdownContent: record.explainMarkdown,
    };
  }

  if (action === 'summarize' && record.summaryMarkdown.trim().length >= 80) {
    return {
      ...base,
      suggestedTitle: `Summary · ${record.videoTitle}`.slice(0, 110),
      markdownContent: record.summaryMarkdown,
    };
  }

  if (action === 'important_questions' && record.importantQuestions.length > 0) {
    return {
      ...base,
      suggestedTitle: `Important Questions · ${record.videoTitle}`.slice(0, 110),
      importantQuestions: record.importantQuestions,
    };
  }

  if (action === 'make_quiz' && record.quizQuestions.length > 0) {
    // Serve instantly if cached quiz satisfies the requested count (or all_from_video when we already have >= 15 Qs)
    if (requestedQuestionCount <= record.quizQuestions.length) {
      const sliced = record.quizQuestions.slice(0, requestedQuestionCount);
      return {
        ...base,
        suggestedTitle: record.videoTitle.slice(0, 110),
        questions: sliced,
      };
    }
  }

  if (action === 'important_quiz' && record.importantQuizQuestions.length > 0) {
    if (requestedQuestionCount <= record.importantQuizQuestions.length) {
      const sliced = record.importantQuizQuestions.slice(0, requestedQuestionCount);
      return {
        ...base,
        suggestedTitle: `Important Qs: ${record.videoTitle}`.slice(0, 110),
        questions: sliced,
      };
    }
  }

  return null;
}

// ============================================================================
// SUBJECTS CHAPTER LEARNING SECTIONS CLOUD SYNC (/subjectChapterSections)
// ============================================================================

const SQ_V3_START = '<!-- SQ_SCHEMA_V3_JSON:';
const SQ_V3_END = ':SQ_SCHEMA_V3_END -->';
// Store clean plain V3 JSON directly up to 740k chars / 850k UTF-8 bytes so BOTH old and new
// app versions (including older installed APKs without gunzip support) can read 100% of sections
// directly from Firestore while staying safely under Firestore's 1 MiB document size ceiling.
const FIRESTORE_PLAIN_MAX_CHARS = 740_000;
const FIRESTORE_PLAIN_MAX_UTF8_BYTES = 850_000;

function measureUtf8Bytes(input: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input).length;
  }
  return input.length * 3;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function gzipStringToBase64(input: string): Promise<string | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    const stream = new Blob([input]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return bytesToBase64(new Uint8Array(buf));
  } catch {
    return null;
  }
}

async function gunzipBase64ToString(b64: string): Promise<string | null> {
  try {
    if (typeof DecompressionStream === 'undefined') return null;
    const bytes = base64ToBytes(b64);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const stream = new Blob([ab]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  } catch {
    return null;
  }
}

/**
 * Prepares a V3 section's content cleanly for Firestore without breaking older app versions:
 * 1. Strips the redundant human-readable Markdown tail after `:SQ_SCHEMA_V3_END -->`.
 * 2. Stores plain V3 JSON directly whenever <= 740k chars / 850k UTF-8 bytes so BOTH older
 *    and newer builds decode it identically; falls back to `gzip_b64` only for oversized docs.
 */
export async function prepareV3ContentForFirestore(content: string): Promise<string | null> {
  if (!content || !content.includes(SQ_V3_START)) return null;
  const startIdx = content.indexOf(SQ_V3_START);
  const endIdx = content.indexOf(SQ_V3_END);
  if (startIdx < 0 || endIdx <= startIdx) return null;

  const compactV3 = content.slice(startIdx, endIdx + SQ_V3_END.length);
  if (!isMeaningfulV3SectionContent(compactV3)) {
    return null;
  }

  if (
    compactV3.length <= FIRESTORE_PLAIN_MAX_CHARS &&
    measureUtf8Bytes(compactV3) <= FIRESTORE_PLAIN_MAX_UTF8_BYTES
  ) {
    return compactV3;
  }

  const rawJson = content.slice(startIdx + SQ_V3_START.length, endIdx).trim();
  const gz = await gzipStringToBase64(rawJson);
  if (!gz) {
    return null;
  }
  const wrapped = `${SQ_V3_START}${JSON.stringify({ schemaVersion: 3, kind: 'gzip_b64', gz })}${SQ_V3_END}`;
  if (
    wrapped.length <= FIRESTORE_PLAIN_MAX_CHARS &&
    measureUtf8Bytes(wrapped) <= FIRESTORE_PLAIN_MAX_UTF8_BYTES
  ) {
    return wrapped;
  }
  return null;
}

/**
 * Restores a Firestore-stored V3 content string (including transparently gunzipping `kind: "gzip_b64"`).
 */
export async function restoreV3ContentFromFirestore(content: string): Promise<string | null> {
  if (!content || !content.includes(SQ_V3_START) || !content.includes(SQ_V3_END)) {
    return null;
  }
  if (!content.includes('"kind":"gzip_b64"')) {
    return content;
  }
  const startIdx = content.indexOf(SQ_V3_START);
  const endIdx = content.indexOf(SQ_V3_END);
  if (startIdx < 0 || endIdx <= startIdx) return null;
  try {
    const parsed = JSON.parse(content.slice(startIdx + SQ_V3_START.length, endIdx)) as {
      kind?: string;
      gz?: string;
    };
    if (parsed.kind === 'gzip_b64' && typeof parsed.gz === 'string') {
      const inflated = await gunzipBase64ToString(parsed.gz);
      if (!inflated) return null;
      return `${SQ_V3_START}${inflated}${SQ_V3_END}`;
    }
  } catch {
    return null;
  }
  return null;
}

async function hydrateChapterSectionDocAsync(
  sectionId: string,
  d: Record<string, unknown>,
  fallback?: {
    classId?: string;
    boardId?: BoardId;
    subjectId?: string;
    partId?: string | null;
    chapterId?: string;
    sectionType?: LearningSectionType;
  }
): Promise<ChapterSectionRecord | null> {
  if (!sectionId.startsWith('v3__')) return null;
  if (typeof d.content !== 'string' || d.content.trim().length < 20) return null;
  const restoredContent = await restoreV3ContentFromFirestore(d.content);
  if (!restoredContent) return null;
  const sectionType = (d.sectionType as LearningSectionType) || fallback?.sectionType;
  if (!sectionType || !LEARNING_SECTIONS_ORDER.includes(sectionType)) return null;

  const status =
    d.status === 'VERIFIED' || d.status === 'NEEDS_REVIEW' || d.status === 'SAVED'
      ? d.status
      : 'SAVED';
  const verificationStatus =
    d.verificationStatus === 'verified' ||
    d.verificationStatus === 'needs_review' ||
    d.verificationStatus === 'failed'
      ? d.verificationStatus
      : 'pending';

  return {
    id: sectionId,
    classId: String(d.classId || fallback?.classId || 'class-10'),
    classLabel: String(d.classLabel || 'Class 10th BSEB'),
    boardId: (d.boardId as BoardId) || fallback?.boardId || 'bseb',
    subjectId: String(d.subjectId || fallback?.subjectId || 'science'),
    partId: typeof d.partId === 'string' && d.partId ? d.partId : fallback?.partId ?? null,
    chapterId: String(d.chapterId || fallback?.chapterId || ''),
    sectionType,
    content: restoredContent,
    sourceReferences: Array.isArray(d.sourceReferences)
      ? d.sourceReferences.map(String).slice(0, 10)
      : [],
    sourceLimitationNote:
      typeof d.sourceLimitationNote === 'string' && d.sourceLimitationNote
        ? d.sourceLimitationNote
        : null,
    modelUsed: String(d.modelUsed || ''),
    modelLabel: String(d.modelLabel || ''),
    modelTaskRole: (d.modelTaskRole as SubjectsModelTaskRole) || 'MODEL_B_EDUCATIONAL_CONTENT',
    status,
    verificationStatus,
    verificationReport:
      typeof d.verificationSummary === 'string' && d.verificationSummary
        ? {
            passed: verificationStatus === 'verified',
            coverageScore: Number(d.verificationScore) || 0,
            summary: d.verificationSummary,
            issues: [],
            missingConcepts: [],
            verifierModelId: '',
            verifierModelLabel: String(d.verifierModelLabel || ''),
            verifiedAt: toIsoString(d.updatedAt),
          }
        : null,
    errorMessage: null,
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
    version: Math.max(1, Number(d.version) || 1),
    schemaVersion: 3,
  };
}

export async function fetchCloudChapterSections(params: {
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId: string | null;
  chapterId: string;
}): Promise<Partial<Record<LearningSectionType, ChapterSectionRecord>>> {
  const out: Partial<Record<LearningSectionType, ChapterSectionRecord>> = {};
  await Promise.all(
    LEARNING_SECTIONS_ORDER.map(async (sectionType) => {
      const sectionId = buildSectionRecordId({
        classId: params.classId,
        boardId: params.boardId,
        subjectId: params.subjectId,
        partId: params.partId,
        chapterId: params.chapterId,
        sectionType,
      });
      try {
        const snap = await getDoc(doc(db, 'subjectChapterSections', sectionId));
        if (!snap.exists()) return;
        const hydrated = await hydrateChapterSectionDocAsync(
          sectionId,
          snap.data() as Record<string, unknown>,
          {
            ...params,
            sectionType,
          }
        );
        if (hydrated) {
          out[sectionType] = hydrated;
        }
      } catch {
        // Non-blocking fallback to backend/local seed cache
      }
    })
  );
  return out;
}

/**
 * Fetches all saved/verified learning sections for a class & board from Firestore
 * (/subjectChapterSections). Works for ALL users (any Gmail account and even logged-out guests)
 * so every APK and browser displays real board-wide chapter progress even if the Express server
 * is offline or running an older deployment.
 */
export async function fetchCloudBoardSections(params: {
  classId: string;
  boardId: BoardId;
}): Promise<ChapterSectionRecord[]> {
  if (isFirestoreQuotaPaused()) return [];
  try {
    const allMatchingDocs: QueryDocumentSnapshot[] = [];
    let cursor: QueryDocumentSnapshot | null = null;
    const PAGE_SIZE = 400;
    const MAX_PAGES = 4; // Up to 1,600 sections so Social Science, Hindi, Maths, etc. are never cut off

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const q: Query = cursor
        ? query(
            collection(db, 'subjectChapterSections'),
            where('status', 'in', ['SAVED', 'VERIFIED', 'NEEDS_REVIEW']),
            orderBy(documentId()),
            startAfter(cursor),
            limit(PAGE_SIZE)
          )
        : query(
            collection(db, 'subjectChapterSections'),
            where('status', 'in', ['SAVED', 'VERIFIED', 'NEEDS_REVIEW']),
            orderBy(documentId()),
            limit(PAGE_SIZE)
          );
      const snap: QuerySnapshot = await getDocs(q);
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        if (data.classId === params.classId && data.boardId === params.boardId) {
          allMatchingDocs.push(d);
        }
      }
      if (snap.docs.length < PAGE_SIZE) {
        break;
      }
      cursor = snap.docs[snap.docs.length - 1] ?? null;
      if (!cursor) break;
    }

    const hydrated = await Promise.all(
      allMatchingDocs.map((d) =>
        hydrateChapterSectionDocAsync(d.id, d.data() as Record<string, unknown>, {
          classId: params.classId,
          boardId: params.boardId,
        })
      )
    );
    return hydrated.filter((r): r is ChapterSectionRecord => Boolean(r));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
      void pauseFirestoreNetworkForQuota();
    }
    return [];
  }
}

/**
 * Real-time global subscription for saved/verified learning sections of a class & board.
 * Bounded to 500 docs for quota efficiency and pauses gracefully if daily quota is reached.
 */
export function subscribeCloudBoardSections(
  params: {
    classId: string;
    boardId: BoardId;
  },
  onSections: (sections: ChapterSectionRecord[]) => void
): Unsubscribe {
  if (isFirestoreQuotaPaused()) {
    return () => {};
  }
  const q = query(
    collection(db, 'subjectChapterSections'),
    where('status', 'in', ['SAVED', 'VERIFIED', 'NEEDS_REVIEW']),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const matchingDocs = snap.docs.filter((d) => {
        const data = d.data() as Record<string, unknown>;
        return data.classId === params.classId && data.boardId === params.boardId;
      });
      if (matchingDocs.length === 0) return;
      void Promise.all(
        matchingDocs.map((d) =>
          hydrateChapterSectionDocAsync(d.id, d.data() as Record<string, unknown>, {
            classId: params.classId,
            boardId: params.boardId,
          })
        )
      ).then((hydrated) => {
        const valid = hydrated.filter((r): r is ChapterSectionRecord => Boolean(r));
        if (valid.length > 0) {
          onSections(valid);
        }
      });
    },
    (err) => {
      if (isFirestoreQuotaExceededError(err)) {
        markFirestoreQuotaExceeded();
        void pauseFirestoreNetworkForQuota();
      }
    }
  );
}

/**
 * Real-time global subscription for a chapter's 7 learning sections.
 * Subscribes directly to the 7 deterministic document IDs so zero composite Firestore indexes
 * are needed and updates arrive live across all open devices!
 */
export function subscribeCloudChapterSections(
  params: {
    classId: string;
    boardId: BoardId;
    subjectId: string;
    partId: string | null;
    chapterId: string;
  },
  onSections: (sections: Partial<Record<LearningSectionType, ChapterSectionRecord>>) => void
): Unsubscribe {
  const unsubscribers: Unsubscribe[] = [];

  for (const sectionType of LEARNING_SECTIONS_ORDER) {
    const sectionId = buildSectionRecordId({
      classId: params.classId,
      boardId: params.boardId,
      subjectId: params.subjectId,
      partId: params.partId,
      chapterId: params.chapterId,
      sectionType,
    });
    const ref = doc(db, 'subjectChapterSections', sectionId);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) return;
        void hydrateChapterSectionDocAsync(sectionId, snap.data() as Record<string, unknown>, {
          ...params,
          sectionType,
        }).then((hydrated) => {
          if (hydrated) {
            onSections({ [sectionType]: hydrated });
          }
        });
      },
      () => {
        // Non-fatal: backend API & built-in seed cache remain active
      }
    );
    unsubscribers.push(unsub);
  }

  return () => {
    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
}

export async function syncCloudChapterSection(
  user: User,
  section: ChapterSectionRecord,
  options?: { isBackgroundSync?: boolean }
): Promise<boolean> {
  if (isFirestoreQuotaPaused()) return false;
  if (options?.isBackgroundSync && isBackgroundFirestoreSyncBudgetExhausted()) {
    return false;
  }
  if (!user || !user.emailVerified || !isMeaningfulV3SectionContent(section?.content)) return false;
  if (!section.id?.startsWith('v3__') || !section.content.includes(SQ_V3_START)) {
    return false;
  }
  if (section.status !== 'SAVED' && section.status !== 'VERIFIED' && section.status !== 'NEEDS_REVIEW') {
    return false;
  }

  const safeContent = await prepareV3ContentForFirestore(section.content);
  if (!safeContent) {
    return false;
  }

  const sectionId = sanitizeId(section.id, 'sec');
  const ref = doc(db, 'subjectChapterSections', sectionId);
  const uid = sanitizeId(user.uid, 'user');

  const safeStatus: 'SAVED' | 'VERIFIED' | 'NEEDS_REVIEW' =
    section.status === 'VERIFIED'
      ? 'VERIFIED'
      : section.status === 'NEEDS_REVIEW'
        ? 'NEEDS_REVIEW'
        : 'SAVED';

  const safeVerStatus =
    section.verificationStatus === 'verified' ||
    section.verificationStatus === 'needs_review' ||
    section.verificationStatus === 'failed'
      ? section.verificationStatus
      : 'pending';

  const sharedFields = {
    content: safeContent,
    sourceReferences: (section.sourceReferences ?? [])
      .map((s) => String(s || '').trim().slice(0, 180))
      .filter(Boolean)
      .slice(0, 10),
    sourceLimitationNote: clampOptionalString(section.sourceLimitationNote || '', 500),
    modelUsed: clampOptionalString(section.modelUsed || '', 100),
    modelLabel: clampOptionalString(section.modelLabel || '', 100),
    modelTaskRole: clampString(section.modelTaskRole, 60, 'MODEL_B_EDUCATIONAL_CONTENT'),
    status: safeStatus,
    verificationStatus: safeVerStatus,
    verificationSummary: clampOptionalString(section.verificationReport?.summary || '', 500),
    verificationScore: clampNumber(section.verificationReport?.coverageScore, 0, 100, 0),
    verifierModelLabel: clampOptionalString(
      section.verificationReport?.verifierModelLabel || '',
      100
    ),
    version: clampNumber(section.version, 1, 1000, 1),
    updatedAt: serverTimestamp(),
  };

  try {
    // Ensure /users/{uid} exists once per session (0 redundant reads/writes on subsequent sections!)
    await ensureCloudUserProfileExistsFast(user);

    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: sectionId,
        classId: clampString(section.classId, 64, 'class-10'),
        classLabel: clampString(section.classLabel, 60, 'Class 10'),
        boardId:
          section.boardId === 'cbse' || section.boardId === 'icse' || section.boardId === 'other'
            ? section.boardId
            : 'bseb',
        subjectId: clampString(section.subjectId, 64, 'science'),
        partId: clampOptionalString(section.partId || '', 64),
        chapterId: clampString(section.chapterId, 80, 'chapter'),
        sectionType: section.sectionType,
        contributorId: uid,
        createdAt: serverTimestamp(),
        ...sharedFields,
      });
      recordBackgroundFirestoreWriteBytes(measureUtf8Bytes(safeContent) + 512);
      return true;
    }

    const existing = snap.data() as Record<string, unknown>;
    const existingVer = typeof existing.version === 'number' ? existing.version : 1;
    const isContributor = existing.contributorId === uid;
    const existingContent = typeof existing.content === 'string' ? existing.content : '';
    const existingWasCorrupted = !existingContent.includes(SQ_V3_END);
    const existingWasGzip = existingContent.includes('"kind":"gzip_b64"');
    const incomingIsPlain = !safeContent.includes('"kind":"gzip_b64"');
    const existingHasAscii = Boolean(existingContent && containsAsciiDiagram(existingContent));
    const incomingIsSvgClean = !containsAsciiDiagram(section.content);
    const isUpgrade =
      existingWasCorrupted ||
      (existingHasAscii && incomingIsSvgClean) ||
      (existingWasGzip && incomingIsPlain);

    // Never downgrade a clean SVG cloud section back to legacy ASCII art
    if (!existingWasCorrupted && !existingHasAscii && !incomingIsSvgClean) {
      return true;
    }

    if (existing.status === 'VERIFIED' && !isContributor && !isUpgrade) {
      return true;
    }

    // Skip no-op updateDoc when cloud section already matches content, status, and version!
    if (
      !didChapterSectionChange(existing, {
        content: safeContent,
        status: safeStatus,
        verificationStatus: safeVerStatus,
        version: sharedFields.version,
        isUpgrade,
      })
    ) {
      return true;
    }

    await updateDoc(ref, {
      ...sharedFields,
      version: isUpgrade
        ? Math.max(existingVer + 1, sharedFields.version)
        : Math.max(existingVer, sharedFields.version),
    });
    recordBackgroundFirestoreWriteBytes(measureUtf8Bytes(safeContent) + 512);
    return true;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markFirestoreQuotaExceeded();
      void pauseFirestoreNetworkForQuota();
    }
    return false;
  }
}


