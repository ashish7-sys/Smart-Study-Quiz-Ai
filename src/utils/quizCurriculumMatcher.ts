import {
  getSubjectsForClassAndBoard,
  normalizeBoardId,
  normalizeClassId,
} from '../data/subjectsSyllabus';
import type { BoardId, QuizFile, SubjectDefinition } from '../types';

export type QuizCurriculumLevel = 'subject' | 'part' | 'chapter';

export interface QuizCurriculumScope {
  level: QuizCurriculumLevel;
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId: string | null;
  chapterId: string | null;
}

const SQ_SCOPE_REGEX =
  /\[SQ_SCOPE:(subject|part|chapter):([a-z0-9_-]+):([a-z0-9_-]+):([a-z0-9_-]+):([a-z0-9_-]+):([a-z0-9_-]+)\]/i;

export function formatCurriculumScopeTag(scope: QuizCurriculumScope): string {
  const safeClass = (scope.classId || 'class-10').trim().toLowerCase();
  const safeBoard = (scope.boardId || 'bseb').trim().toLowerCase();
  const safeSubject = scope.subjectId.trim().toLowerCase();
  const safePart = (scope.partId || '-').trim().toLowerCase();
  const safeChapter = (scope.chapterId || '-').trim().toLowerCase();
  return `[SQ_SCOPE:${scope.level}:${safeClass}:${safeBoard}:${safeSubject}:${safePart}:${safeChapter}]`;
}

export function parseCurriculumScopeTag(text?: string | null): QuizCurriculumScope | null {
  if (!text) return null;
  const match = text.match(SQ_SCOPE_REGEX);
  if (!match) return null;
  const level = match[1].toLowerCase() as QuizCurriculumLevel;
  const classId = match[2].toLowerCase();
  const boardId = normalizeBoardId(match[3].toLowerCase());
  const subjectId = match[4].toLowerCase();
  const partId = match[5] === '-' ? null : match[5].toLowerCase();
  const chapterId = match[6] === '-' ? null : match[6].toLowerCase();
  return {
    level,
    classId,
    boardId,
    subjectId,
    partId,
    chapterId,
  };
}

export function stripCurriculumScopeTag(text?: string | null): string {
  if (!text) return '';
  return text.replace(SQ_SCOPE_REGEX, '').replace(/\s{2,}/g, ' ').trim();
}

function normalizeMatchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PART_KEYWORDS: Record<string, { subjectId: string; partId: string; aliases: string[] }> = {
  physics: {
    subjectId: 'science',
    partId: 'physics',
    aliases: ['physics', 'भौतिकी', 'भौतिक विज्ञान', 'bhaautiki', 'bhautiki'],
  },
  chemistry: {
    subjectId: 'science',
    partId: 'chemistry',
    aliases: ['chemistry', 'रसायन', 'रसायनशास्त्र', 'रसायन विज्ञान', 'rasayan'],
  },
  biology: {
    subjectId: 'science',
    partId: 'biology',
    aliases: ['biology', 'जीव विज्ञान', 'जीवविज्ञान', 'jeev vigyan', 'bio'],
  },
  history: {
    subjectId: 'social_science',
    partId: 'history',
    aliases: ['history', 'इतिहास', 'itihas'],
  },
  geography: {
    subjectId: 'social_science',
    partId: 'geography',
    aliases: ['geography', 'भूगोल', 'bhugol'],
  },
  political_science: {
    subjectId: 'social_science',
    partId: 'political_science',
    aliases: ['political science', 'civics', 'लोकतांत्रिक राजनीति', 'नागरिक शास्त्र', 'राजनीति विज्ञान', 'pol science'],
  },
  economics: {
    subjectId: 'social_science',
    partId: 'economics',
    aliases: ['economics', 'अर्थशास्त्र', 'arthashastra'],
  },
  disaster_management: {
    subjectId: 'social_science',
    partId: 'disaster_management',
    aliases: ['disaster management', 'आपदा प्रबंधन', 'aapda prabandhan'],
  },
};

const SUBJECT_KEYWORDS: Array<{ subjectId: string; aliases: string[] }> = [
  {
    subjectId: 'mathematics',
    aliases: ['mathematics', 'maths', 'math', 'गणित', 'ganit'],
  },
  {
    subjectId: 'science',
    aliases: ['science', 'विज्ञान', 'vigyan', 'general science'],
  },
  {
    subjectId: 'social_science',
    aliases: ['social science', 'social studies', 'sst', 'सामाजिक विज्ञान', 'samajik vigyan'],
  },
  {
    subjectId: 'hindi',
    aliases: ['hindi', 'हिन्दी', 'हिंदी', 'गोधूलि', 'वर्णिका', 'godhuli'],
  },
  {
    subjectId: 'sanskrit',
    aliases: ['sanskrit', 'संस्कृत', 'पीयूषम्', 'piyusham'],
  },
  {
    subjectId: 'english',
    aliases: ['english', 'अंग्रेजी', 'panorama'],
  },
  {
    subjectId: 'physics',
    aliases: ['physics', 'भौतिकी', 'भौतिक विज्ञान'],
  },
  {
    subjectId: 'chemistry',
    aliases: ['chemistry', 'रसायन', 'रसायनशास्त्र', 'रसायन विज्ञान'],
  },
];

/**
 * Infers the curriculum scope (Subject / Sub-Subject Part / Specific Chapter)
 * for any quiz created anywhere in the app (Subjects, Home Quiz Generator, Capture, AI Chat, Video).
 */
export function inferCurriculumScopeFromQuiz(
  quiz: Pick<QuizFile, 'title' | 'subject' | 'sourceSummary'> & { authorClass?: string | null },
  fallbackClassId = 'class-10',
  fallbackBoardId: BoardId = 'bseb',
  fallbackClassLabel?: string
): QuizCurriculumScope | null {
  const existingTag = parseCurriculumScopeTag(quiz.sourceSummary);
  if (existingTag) {
    return existingTag;
  }

  // Resolve classId and boardId from quiz.authorClass or sourceSummary or fallback
  const parsedClass =
    normalizeClassId(quiz.authorClass) ??
    normalizeClassId(quiz.sourceSummary) ??
    normalizeClassId(fallbackClassLabel || fallbackClassId);

  const classId = parsedClass?.classId || fallbackClassId || 'class-10';
  const boardId: BoardId = parsedClass?.extractedBoardId || fallbackBoardId || 'bseb';
  const classLabel = parsedClass?.classLabel || fallbackClassLabel || 'Class 10';

  const catalogSubjects = getSubjectsForClassAndBoard(classId, boardId, classLabel);
  const combinedHaystack = normalizeMatchText(
    `${quiz.title || ''} ${quiz.subject || ''} ${quiz.sourceSummary || ''}`
  );
  const titleAndSummaryHaystack = normalizeMatchText(
    `${quiz.title || ''} ${quiz.sourceSummary || ''}`
  );
  const subjectFieldHaystack = normalizeMatchText(quiz.subject || '');

  // Helper to list all chapters across a subject
  const getChaptersWithMeta = (subj: SubjectDefinition) => {
    if (subj.hasParts && subj.parts) {
      return subj.parts.flatMap((p) =>
        p.chapters.map((ch) => ({
          subjectId: subj.id,
          partId: p.id,
          chapter: ch,
        }))
      );
    }
    return (subj.chapters ?? []).map((ch) => ({
      subjectId: subj.id,
      partId: null as string | null,
      chapter: ch,
    }));
  };

  const allCatalogChapters = catalogSubjects.flatMap(getChaptersWithMeta);

  // 1. Check for a specific chapter name or Hindi name match first
  let bestChapterMatch: {
    subjectId: string;
    partId: string | null;
    chapterId: string;
    score: number;
  } | null = null;

  for (const item of allCatalogChapters) {
    const engName = normalizeMatchText(item.chapter.name);
    const hinName = item.chapter.hindiName ? normalizeMatchText(item.chapter.hindiName) : '';

    let score = 0;
    if (engName.length >= 4 && titleAndSummaryHaystack.includes(engName)) {
      score += 100 + engName.length;
    }
    if (hinName.length >= 4 && titleAndSummaryHaystack.includes(hinName)) {
      score += 110 + hinName.length;
    }

    // Also check if all significant words (>= 4 chars) of engName or hinName appear in title
    if (score === 0 && engName.length >= 6) {
      const words = engName
        .split(' ')
        .filter((w) => w.length >= 4 && !['chapter', 'class', 'part', 'and', 'the', 'with'].includes(w));
      if (words.length >= 2 && words.every((w) => titleAndSummaryHaystack.includes(w))) {
        score += 75 + words.length * 5;
      }
    }
    if (score === 0 && hinName.length >= 5) {
      const hinWords = hinName
        .split(' ')
        .filter((w) => w.length >= 3 && !['एवं', 'तथा', 'और', 'का', 'के', 'की', 'में'].includes(w));
      if (hinWords.length >= 2 && hinWords.every((w) => titleAndSummaryHaystack.includes(w))) {
        score += 80 + hinWords.length * 5;
      }
    }

    if (score > 0 && (!bestChapterMatch || score > bestChapterMatch.score)) {
      bestChapterMatch = {
        subjectId: item.subjectId,
        partId: item.partId,
        chapterId: item.chapter.id,
        score,
      };
    }
  }

  if (bestChapterMatch) {
    return {
      level: 'chapter',
      classId,
      boardId,
      subjectId: bestChapterMatch.subjectId,
      partId: bestChapterMatch.partId,
      chapterId: bestChapterMatch.chapterId,
    };
  }

  // 2. Check if it matches a Sub-Subject / Part (e.g., Physics, Chemistry, Biology, History, Geography...)
  // Note: For JEE classes where Physics/Chemistry are top-level subjects (`subject.id === 'physics'`),
  // we check if the current catalog has `science` with parts or top-level `physics`.
  for (const partEntry of Object.values(PART_KEYWORDS)) {
    const matchedAlias = partEntry.aliases.some(
      (alias) =>
        subjectFieldHaystack.includes(alias) ||
        titleAndSummaryHaystack.includes(alias)
    );
    if (!matchedAlias) continue;

    // Does this class have a top-level subject with id === partEntry.partId (like JEE Physics)?
    const topLevelSubj = catalogSubjects.find((s) => s.id === partEntry.partId);
    if (topLevelSubj && !topLevelSubj.hasParts) {
      return {
        level: 'subject',
        classId,
        boardId,
        subjectId: topLevelSubj.id,
        partId: null,
        chapterId: null,
      };
    }

    // Otherwise check if parent subject (e.g. 'science' or 'social_science') has this part
    const parentSubj = catalogSubjects.find((s) => s.id === partEntry.subjectId);
    const matchingPart = parentSubj?.parts?.find((p) => p.id === partEntry.partId);
    if (parentSubj && matchingPart) {
      return {
        level: 'part',
        classId,
        boardId,
        subjectId: parentSubj.id,
        partId: matchingPart.id,
        chapterId: null,
      };
    }
  }

  // 3. Check if it matches a Whole Subject (e.g., Science, Mathematics, Social Science, Hindi, Sanskrit, English)
  for (const subjEntry of SUBJECT_KEYWORDS) {
    const matchedAlias = subjEntry.aliases.some(
      (alias) =>
        subjectFieldHaystack.includes(alias) ||
        combinedHaystack.includes(alias)
    );
    if (!matchedAlias) continue;

    const catalogSubj = catalogSubjects.find((s) => s.id === subjEntry.subjectId);
    if (catalogSubj) {
      return {
        level: 'subject',
        classId,
        boardId,
        subjectId: catalogSubj.id,
        partId: null,
        chapterId: null,
      };
    }
  }

  return null;
}

/**
 * Attaches a curriculum scope tag to a QuizFile's `sourceSummary` so it is preserved
 * across local storage, Express server, and Firestore `/sharedQuizzes`.
 * Also ensures any 50+ question quiz is marked `isShared: true` for global sharing.
 */
export function attachCurriculumScopeToQuiz(
  quiz: QuizFile,
  explicitScope?: QuizCurriculumScope | null,
  fallbackClassStr?: string | null
): QuizFile {
  const parsedFallback = normalizeClassId(fallbackClassStr);
  const scope =
    explicitScope ??
    inferCurriculumScopeFromQuiz(
      quiz,
      parsedFallback?.classId || 'class-10',
      parsedFallback?.extractedBoardId || 'bseb',
      parsedFallback?.classLabel || undefined
    );

  const cleanSummary = stripCurriculumScopeTag(quiz.sourceSummary || '');
  const nextSummary = scope
    ? `${cleanSummary ? `${cleanSummary} ` : ''}${formatCurriculumScopeTag(scope)}`.slice(0, 580)
    : quiz.sourceSummary;

  const shouldAutoShareGlobal =
    Array.isArray(quiz.questions) && quiz.questions.length >= 50 ? true : quiz.isShared;

  return {
    ...quiz,
    sourceSummary: nextSummary,
    isShared: shouldAutoShareGlobal,
  };
}

/**
 * Filters the global + personal quiz list for the exact hierarchy level:
 * - `level === 'subject'`: quizzes for the whole subject (e.g., whole Science or whole Mathematics)
 * - `level === 'part'`: quizzes for a sub-subject/branch (e.g., whole Physics inside Science)
 * - `level === 'chapter'`: quizzes for a specific chapter (e.g., Reflection of Light)
 */
export function filterQuizzesForCurriculumLevel(
  quizzes: QuizFile[],
  target: {
    level: QuizCurriculumLevel;
    classId: string;
    boardId: BoardId;
    classLabel?: string;
    subjectId: string;
    partId?: string | null;
    chapterId?: string | null;
  }
): QuizFile[] {
  const targetSubjectId = target.subjectId.toLowerCase();
  const targetPartId = target.partId ? target.partId.toLowerCase() : null;
  const targetChapterId = target.chapterId ? target.chapterId.toLowerCase() : null;

  const matched = quizzes.filter((q) => {
    if (!q || !Array.isArray(q.questions) || q.questions.length === 0) return false;
    const scope = inferCurriculumScopeFromQuiz(
      q,
      target.classId,
      target.boardId,
      target.classLabel
    );
    if (!scope) return false;

    if (target.level === 'chapter') {
      return (
        scope.level === 'chapter' &&
        scope.subjectId === targetSubjectId &&
        scope.chapterId === targetChapterId
      );
    }

    if (target.level === 'part') {
      return (
        scope.level === 'part' &&
        scope.subjectId === targetSubjectId &&
        scope.partId === targetPartId
      );
    }

    // target.level === 'subject'
    return (
      scope.level === 'subject' &&
      scope.subjectId === targetSubjectId &&
      !scope.partId &&
      !scope.chapterId
    );
  });

  // Deduplicate by id or contentFingerprint and sort 50+ shared quizzes & newest first
  const seen = new Set<string>();
  const deduped: QuizFile[] = [];
  for (const quiz of matched) {
    const key = quiz.contentFingerprint || quiz.id;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(quiz);
  }

  return deduped.sort((a, b) => {
    const a50 = a.questions.length >= 50 ? 1 : 0;
    const b50 = b.questions.length >= 50 ? 1 : 0;
    if (a50 !== b50) return b50 - a50;
    return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime();
  });
}
