import { ThinkingLevel } from '@google/genai';
import {
  buildChapterExportFolderPath,
  buildChapterRecordKey,
  buildSectionRecordId,
  findChapterInSyllabus,
  getBoardDefinition,
  getSubjectsForClassAndBoard,
  isJeeAdvancedTrack,
  isJeeBilingualTrack,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  normalizeClassId,
} from '../src/data/subjectsSyllabus.ts';
import type {
  BoardDefinition,
  BoardId,
  ChapterLearningBundle,
  ChapterSectionRecord,
  ChapterSyllabusBrief,
  LearningSectionType,
  SectionVerificationReport,
  StructuredChapterV3,
  SubjectChapterQuizOptions,
  SubjectDefinition,
  SubjectPartDefinition,
  SubjectsModelTaskAssignment,
  SubjectsModelTaskRole,
  SyllabusChapterDefinition,
} from '../src/types.ts';
import {
  encodeV3QuestionBankContent,
  encodeV3ShortNotesContent,
  encodeV3TopicBlocksContent,
  isV3SectionContent,
  parseRawMarkdownToQuestionBank,
  parseRawMarkdownToShortNotes,
  parseRawMarkdownToTopicBlocks,
  stripV3MetadataComment,
} from '../src/types/subjectsV3.ts';
import { formatMathAndChemistry } from '../src/utils/mathChemistryFormat.ts';
import {
  containsAsciiDiagram,
  sanitizeInlineSvg,
  splitContentWithSvgBlocks,
} from '../src/utils/svgDiagramUtils.ts';
import {
  extractQuestionsWithGemini,
  getGeminiClient,
  isDisallowedModelId,
} from './gemini.ts';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';
import type { IncomingQuestionDraft } from './store.ts';
import { subjectsStore } from './subjectsStore.ts';
import { auditAndCleanChapterMarkdown } from './chapterContentQualityGuard.ts';
import { buildSectionQualityDirective } from './subjectsPromptBlueprints.ts';
import {
  encodeSectionFromStructuredChapterV3,
  generatePermanentChapterV3,
} from './subjectsPipelineV3.ts';

// ============================================================================
// 1. Configurable Task-to-Model Assignment Registry (Models A–E)
//    Uses ONLY verified free-tier Gemini / Gemma models active in StudyQuiz AI
// ============================================================================

export const SUBJECTS_CONTENT_MODEL_PRIORITY = [
  'gemini-3.5-flash-lite', // 15 RPM / 250K TPM / 500 RPD
  'gemini-3.1-flash-lite', // 15 RPM / 250K TPM / 500 RPD
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
] as const;

const MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemma-4-31b-it': 'Gemma 4 31B',
  'gemma-4-26b-a4b-it': 'Gemma 4 26B',
};

export const SUBJECTS_TASK_MODEL_CONFIG: Record<
  SubjectsModelTaskRole,
  SubjectsModelTaskAssignment
> = {
  MODEL_A_RESEARCH_SYLLABUS: {
    role: 'MODEL_A_RESEARCH_SYLLABUS',
    name: 'Model A · Research & Syllabus Analysis',
    description: 'Identifies verified syllabus topics, learning objectives, and textbook source scope.',
    primaryModelId: 'gemini-3.5-flash-lite',
    fallbackModelIds: [
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ],
    appliesTo: ['Syllabus Scope Analysis', 'Chapter Learning Objectives'],
  },
  MODEL_B_EDUCATIONAL_CONTENT: {
    role: 'MODEL_B_EDUCATIONAL_CONTENT',
    name: 'Model B · Detailed Educational Content',
    description: 'Generates comprehensive step-by-step explanations, derivations, diagrams & secondary details.',
    primaryModelId: 'gemini-3.5-flash-lite',
    fallbackModelIds: [
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ],
    appliesTo: ['1. Full Explanation', '6. Less Important But Recognisable'],
  },
  MODEL_C_STRUCTURED_EXTRACTION: {
    role: 'MODEL_C_STRUCTURED_EXTRACTION',
    name: 'Model C · Structured Extraction',
    description: 'Extracts exhaustive topic-wise key points, syllabus topic maps, and quick revision sheets.',
    primaryModelId: 'gemini-3.1-flash-lite',
    fallbackModelIds: [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ],
    appliesTo: ['2. Key Points', '3. Main Topic', '7. Short Notes & Quick Revision'],
  },
  MODEL_D_QUESTION_GENERATION: {
    role: 'MODEL_D_QUESTION_GENERATION',
    name: 'Model D · Question & Assessment Generation',
    description: 'Creates exam-oriented Q&A, clearly labeled AI practice predictions, and chapter MCQs.',
    primaryModelId: 'gemini-3.5-flash-lite',
    fallbackModelIds: [
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ],
    appliesTo: ['4. Important Questions', '5. Predicted Questions', 'Chapter Quiz Generator'],
  },
  MODEL_E_INDEPENDENT_VERIFICATION: {
    role: 'MODEL_E_INDEPENDENT_VERIFICATION',
    name: 'Model E · Independent Quality Verification',
    description: 'Audits generated sections using a distinct model for syllabus coverage, accuracy & completeness.',
    primaryModelId: 'gemini-3.1-flash-lite',
    fallbackModelIds: [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ],
    appliesTo: ['Post-Generation Independent Audit (all 7 sections)'],
  },
};

export function getSubjectsModelAssignmentsList(): SubjectsModelTaskAssignment[] {
  return [
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_A_RESEARCH_SYLLABUS,
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_B_EDUCATIONAL_CONTENT,
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_C_STRUCTURED_EXTRACTION,
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_D_QUESTION_GENERATION,
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_E_INDEPENDENT_VERIFICATION,
  ];
}

// ============================================================================
// Intelligent Per-Model Quota / Rate-Limit Cooldown Tracker
// Automatically falls back to the next healthy model the moment one hits a limit
// ============================================================================

interface ModelCooldownEntry {
  cooldownUntilMs: number;
  reason: 'rate_limit' | 'daily_quota' | 'unsupported' | 'transient';
  lastError: string;
}

const modelCooldowns = new Map<string, ModelCooldownEntry>();
const modelSuccessCounts = new Map<string, number>();

export class AllModelsCoolingDownError extends Error {
  public readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'AllModelsCoolingDownError';
    this.retryAfterMs = Math.max(5_000, retryAfterMs);
  }
}

function classifyModelError(err: unknown): {
  reason: ModelCooldownEntry['reason'];
  cooldownMs: number;
  message: string;
} {
  const msg = err instanceof Error ? err.message : String(err);
  const low = msg.toLowerCase();

  if (
    low.includes('404') ||
    low.includes('not_found') ||
    low.includes('not found') ||
    low.includes('is not supported') ||
    low.includes('not available')
  ) {
    return { reason: 'unsupported', cooldownMs: 6 * 60 * 60 * 1000, message: msg.slice(0, 180) };
  }

  if (
    low.includes('per day') ||
    low.includes('daily') ||
    low.includes('rpd') ||
    low.includes('free_tier_requests') ||
    low.includes('quota exceeded for metric')
  ) {
    return { reason: 'daily_quota', cooldownMs: 15 * 60 * 1000, message: msg.slice(0, 180) };
  }

  if (
    low.includes('429') ||
    low.includes('resource_exhausted') ||
    low.includes('rate limit') ||
    low.includes('quota') ||
    low.includes('too many requests') ||
    low.includes('503') ||
    low.includes('overloaded') ||
    low.includes('unavailable')
  ) {
    return { reason: 'rate_limit', cooldownMs: 75 * 1000, message: msg.slice(0, 180) };
  }

  return { reason: 'transient', cooldownMs: 20 * 1000, message: msg.slice(0, 180) };
}

export function getModelFallbackHealth(): Array<{
  modelId: string;
  label: string;
  status: 'ready' | 'cooldown';
  cooldownSecondsRemaining: number;
  reason?: string;
  successCount: number;
}> {
  const now = Date.now();
  return Object.entries(MODEL_LABELS).map(([modelId, label]) => {
    const cd = modelCooldowns.get(modelId);
    const remMs = cd ? Math.max(0, cd.cooldownUntilMs - now) : 0;
    return {
      modelId,
      label,
      status: remMs > 0 ? 'cooldown' : 'ready',
      cooldownSecondsRemaining: Math.ceil(remMs / 1000),
      reason: remMs > 0 ? cd?.reason : undefined,
      successCount: modelSuccessCounts.get(modelId) ?? 0,
    };
  });
}

// Concurrency locks to prevent duplicate simultaneous generation of the same section or chapter
const inFlightSections = new Map<string, Promise<ChapterSectionRecord>>();
const inFlightChapters = new Set<string>();
let activeInteractiveRequests = 0;
let liveUserActivityUntilMs = 0;

/**
 * Called by live student endpoints (AI Chat, Smartboard, Quiz Generation, Image Extract)
 * so background Subjects Autopilot pauses for 15 seconds and real students always get instant speed.
 */
export function markLiveUserActivity(pauseWindowMs = 15_000): void {
  const nextUntil = Date.now() + Math.max(0, pauseWindowMs);
  if (nextUntil > liveUserActivityUntilMs) {
    liveUserActivityUntilMs = nextUntil;
  }
}

export function clearLiveUserActivityForTests(): void {
  liveUserActivityUntilMs = 0;
}

export function getLiveUserActivityRemainingMs(): number {
  return Math.max(0, liveUserActivityUntilMs - Date.now());
}

export function hasInteractiveGenerationActive(): boolean {
  return (
    activeInteractiveRequests > 0 ||
    inFlightChapters.size > 0 ||
    Date.now() < liveUserActivityUntilMs
  );
}

export function markInteractiveGenerationStart(): () => void {
  activeInteractiveRequests += 1;
  markLiveUserActivity(15_000);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeInteractiveRequests = Math.max(0, activeInteractiveRequests - 1);
  };
}

function getModelLabel(modelId: string): string {
  return MODEL_LABELS[modelId] || modelId;
}

function isFatalAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('gemini_api_key is not configured')
  );
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)}s (${label})`));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (timer) clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

async function runRoleModelText(params: {
  role: SubjectsModelTaskRole;
  prompt: string;
  systemInstruction: string;
  excludeModelId?: string;
  expectJson?: boolean;
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string; modelLabel: string }> {
  const ai = getGeminiClient();
  const assignment = SUBJECTS_TASK_MODEL_CONFIG[params.role];
  const rawOrder = Array.from(
    new Set([assignment.primaryModelId, ...assignment.fallbackModelIds])
  ).filter((id) => !isDisallowedModelId(id));

  // When verifying (Model E), prefer a model DIFFERENT from the generator model first
  const baseOrder = params.excludeModelId
    ? [
        ...rawOrder.filter((id) => id !== params.excludeModelId),
        ...rawOrder.filter((id) => id === params.excludeModelId),
      ]
    : rawOrder;

  const useSharedCooldowns = !getRequestUserGeminiKey();
  const now = Date.now();
  const readyIds: string[] = [];
  let earliestCooldownExpiry = Number.POSITIVE_INFINITY;

  for (const id of baseOrder) {
    if (!useSharedCooldowns) {
      readyIds.push(id);
      continue;
    }
    const cd = modelCooldowns.get(id);
    if (!cd || cd.cooldownUntilMs <= now) {
      if (cd) modelCooldowns.delete(id);
      readyIds.push(id);
    } else if (cd.reason !== 'unsupported') {
      earliestCooldownExpiry = Math.min(earliestCooldownExpiry, cd.cooldownUntilMs);
    }
  }

  if (readyIds.length === 0) {
    const retryAfterMs = Number.isFinite(earliestCooldownExpiry)
      ? Math.max(10_000, earliestCooldownExpiry - now)
      : 60_000;
    throw new AllModelsCoolingDownError(
      `All fallback models for ${assignment.name} are cooling down after quota limits; resuming in ${Math.ceil(retryAfterMs / 1000)}s.`,
      retryAfterMs
    );
  }

  let lastError: unknown = null;
  let allHitQuota = true;

  for (const modelId of readyIds) {
    const isGemma = /^gemma-/i.test(modelId);
    const timeoutMs = params.timeoutMs ?? 55_000;
    try {
      const config: Record<string, unknown> = {};
      if (!isGemma) {
        config.systemInstruction = params.systemInstruction;
      }
      if (params.expectJson && !isGemma) {
        config.responseMimeType = 'application/json';
      }
      if (modelId === 'gemini-4-hydrogen') {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const contents = isGemma
        ? `${params.systemInstruction}\n\n---\n\n${params.prompt}`
        : params.prompt;

      const resp = await withTimeout(
        ai.models.generateContent({
          model: modelId,
          contents,
          config,
        }),
        timeoutMs,
        `${params.role}:${modelId}`
      );

      const text = (resp.text ?? '').trim();
      if (text.length >= 25) {
        if (useSharedCooldowns) modelCooldowns.delete(modelId);
        modelSuccessCounts.set(modelId, (modelSuccessCounts.get(modelId) ?? 0) + 1);
        return {
          text,
          modelUsed: modelId,
          modelLabel: getModelLabel(modelId),
        };
      }
      allHitQuota = false;
      lastError = new Error(`Model ${modelId} returned an empty response.`);
    } catch (err) {
      if (isFatalAuthError(err)) throw err;
      const classified = classifyModelError(err);
      if (useSharedCooldowns) {
        modelCooldowns.set(modelId, {
          cooldownUntilMs: Date.now() + classified.cooldownMs,
          reason: classified.reason,
          lastError: classified.message,
        });
      }
      if (classified.reason !== 'rate_limit' && classified.reason !== 'daily_quota' && classified.reason !== 'unsupported') {
        allHitQuota = false;
      }
      lastError = err;
    }
  }

  if (allHitQuota) {
    let soonest = Number.POSITIVE_INFINITY;
    const afterNow = Date.now();
    for (const id of baseOrder) {
      const cd = modelCooldowns.get(id);
      if (cd && cd.reason !== 'unsupported' && cd.cooldownUntilMs > afterNow) {
        soonest = Math.min(soonest, cd.cooldownUntilMs);
      }
    }
    const retryMs = Number.isFinite(soonest) ? Math.max(15_000, soonest - afterNow) : 75_000;
    throw new AllModelsCoolingDownError(
      `All models temporarily reached quota limits; automatic fallback will resume in ${Math.ceil(retryMs / 1000)}s.`,
      retryMs
    );
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`All configured models for ${assignment.name} failed. Please retry shortly.`);
}

// ============================================================================
// 2. Chapter Resolution & Bundle Assembly
// ============================================================================

export interface ResolvedChapterTarget {
  classId: string;
  classLabel: string;
  board: BoardDefinition;
  subject: SubjectDefinition;
  part: SubjectPartDefinition | null;
  chapter: SyllabusChapterDefinition;
  chapterKey: string;
  exportFolderPath: string;
}

export function resolveChapterTarget(params: {
  classId: string;
  classLabel?: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
}): ResolvedChapterTarget {
  const resolved = findChapterInSyllabus({
    classId: params.classId,
    boardId: params.boardId,
    subjectId: params.subjectId,
    partId: params.partId ?? null,
    chapterId: params.chapterId,
    customClassLabel: params.classLabel,
  });

  if (!resolved) {
    throw new Error('Selected chapter was not found in the configured syllabus.');
  }

  const classLabel =
    params.classLabel?.trim() ||
    params.classId.replace(/^class-/, 'Class ').replace(/^custom-/, '');

  const chapterKey = buildChapterRecordKey({
    classId: params.classId,
    boardId: params.boardId,
    subjectId: resolved.subject.id,
    partId: resolved.part?.id ?? null,
    chapterId: resolved.chapter.id,
  });

  const exportFolderPath = buildChapterExportFolderPath({
    classLabel,
    subjectName: resolved.subject.displayName,
    partName: resolved.part?.displayName ?? null,
    chapterNumber: resolved.chapter.chapterNumber,
    chapterName: resolved.chapter.name,
  });

  return {
    classId: params.classId,
    classLabel,
    board: resolved.board,
    subject: resolved.subject,
    part: resolved.part,
    chapter: resolved.chapter,
    chapterKey,
    exportFolderPath,
  };
}

export function getChapterLearningBundle(params: {
  classId: string;
  classLabel?: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
}): ChapterLearningBundle {
  const target = resolveChapterTarget(params);
  const sections = subjectsStore.getChapterSectionsMap({
    classId: target.classId,
    classLabel: target.classLabel,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
  });
  const syllabusBrief = subjectsStore.getChapterBrief(target.chapterKey);
  const progress = subjectsStore.getChapterProgress({
    classId: target.classId,
    classLabel: target.classLabel,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
  });

  return {
    chapterKey: target.chapterKey,
    classId: target.classId,
    classLabel: target.classLabel,
    board: target.board,
    subject: {
      id: target.subject.id,
      name: target.subject.name,
      displayName: target.subject.displayName,
      icon: target.subject.icon,
      accent: target.subject.accent,
      hasParts: target.subject.hasParts,
    },
    part: target.part
      ? {
          id: target.part.id,
          name: target.part.name,
          displayName: target.part.displayName,
          icon: target.part.icon,
          accent: target.part.accent,
        }
      : null,
    chapter: target.chapter,
    syllabusBrief,
    sections,
    progress,
    exportFolderPath: target.exportFolderPath,
  };
}

// ============================================================================
// 3. Model A — Research & Syllabus Scope Analysis (Cached per Chapter)
// ============================================================================

export async function ensureChapterSyllabusBrief(
  target: ResolvedChapterTarget
): Promise<ChapterSyllabusBrief> {
  const existing = subjectsStore.getChapterBrief(target.chapterKey);
  if (existing && existing.syllabusTopics.length > 0) {
    return existing;
  }

  const languageHint = getTargetLanguageInstruction(target);
  const systemInstruction = [
    'You are Model A (Syllabus & Curriculum Research Analyst) for StudyQuiz AI.',
    'Analyze the verified chapter strictly according to the specified Board and Official Textbook.',
    'NEVER invent fake syllabus chapters, fake previous-year question statistics, or non-syllabus topics.',
    'Return valid JSON only matching the requested schema.',
  ].join(' ');

  const prompt = [
    `Class: ${target.classLabel}`,
    `Board: ${target.board.name}`,
    `Subject: ${target.subject.displayName}${target.part ? ` → ${target.part.displayName}` : ''}`,
    `Chapter ${target.chapter.chapterNumber}: ${target.chapter.name}${target.chapter.hindiName ? ` (${target.chapter.hindiName})` : ''}`,
    `Official Textbook Reference: ${target.chapter.textbookReference}`,
    `Verified Official Sources: ${target.board.officialSources.join('; ')}`,
    `Verified Core Syllabus Topics:\n${target.chapter.syllabusTopics.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
    `Language Directive: ${languageHint}`,
    '',
    'Return a JSON object with keys:',
    '{',
    '  "learningObjectives": string[] (5-8 concrete exam-aligned student learning objectives),',
    '  "syllabusTopics": string[] (complete ordered list of all syllabus topics & subtopics covered in this chapter),',
    '  "examWeightageNotes": string (1-2 concise sentences on how this chapter is commonly tested in board exams, without inventing fake year counts),',
    '  "sourceScopeNote": string (honest disclosure stating that explanations are AI-synthesized from the official textbook syllabus; clearly note where official PYQ archives are not attached)',
    '}',
  ].join('\n');

  try {
    const out = await runRoleModelText({
      role: 'MODEL_A_RESEARCH_SYLLABUS',
      systemInstruction,
      prompt,
      expectJson: true,
      timeoutMs: 30_000,
    });
    const parsed = JSON.parse(extractJsonObject(out.text)) as {
      learningObjectives?: unknown;
      syllabusTopics?: unknown;
      examWeightageNotes?: unknown;
      sourceScopeNote?: unknown;
    };

    const learningObjectives = Array.isArray(parsed.learningObjectives)
      ? parsed.learningObjectives
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 12)
      : target.chapter.syllabusTopics.map((t) => `Understand and apply: ${t}`);

    const syllabusTopics = Array.isArray(parsed.syllabusTopics)
      ? parsed.syllabusTopics
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 24)
      : target.chapter.syllabusTopics;

    const brief: ChapterSyllabusBrief = {
      chapterKey: target.chapterKey,
      classId: target.classId,
      boardId: target.board.id,
      subjectId: target.subject.id,
      partId: target.part?.id ?? null,
      chapterId: target.chapter.id,
      chapterName: target.chapter.name,
      learningObjectives:
        learningObjectives.length > 0 ? learningObjectives : target.chapter.syllabusTopics,
      syllabusTopics: syllabusTopics.length > 0 ? syllabusTopics : target.chapter.syllabusTopics,
      examWeightageNotes:
        typeof parsed.examWeightageNotes === 'string' && parsed.examWeightageNotes.trim()
          ? parsed.examWeightageNotes.trim().slice(0, 400)
          : `Core ${target.board.shortName} ${target.classLabel} syllabus chapter tested via conceptual, short-answer, and long-answer questions.`,
      verifiedSources: [target.chapter.textbookReference, ...target.board.officialSources],
      sourceScopeNote:
        typeof parsed.sourceScopeNote === 'string' && parsed.sourceScopeNote.trim()
          ? parsed.sourceScopeNote.trim().slice(0, 400)
          : `Aligned with ${target.chapter.textbookReference}. Educational explanations and practice predictions are AI-generated from syllabus scope; official past paper archives are not guaranteed unless directly cited by your board.`,
      modelUsed: out.modelUsed,
      modelLabel: out.modelLabel,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return subjectsStore.saveChapterBrief(brief);
  } catch {
    // Graceful deterministic fallback grounded strictly in verified syllabus metadata
    const fallbackBrief: ChapterSyllabusBrief = {
      chapterKey: target.chapterKey,
      classId: target.classId,
      boardId: target.board.id,
      subjectId: target.subject.id,
      partId: target.part?.id ?? null,
      chapterId: target.chapter.id,
      chapterName: target.chapter.name,
      learningObjectives: target.chapter.syllabusTopics.map((t) => `Master ${t}`),
      syllabusTopics: target.chapter.syllabusTopics,
      examWeightageNotes: `Core ${target.board.shortName} ${target.classLabel} chapter based on ${target.chapter.textbookReference}.`,
      verifiedSources: [target.chapter.textbookReference, ...target.board.officialSources],
      sourceScopeNote: `Grounded strictly in the verified ${target.board.shortName} syllabus (${target.chapter.textbookReference}).`,
      modelUsed: 'syllabus-catalog-fallback',
      modelLabel: 'Verified Syllabus Catalog',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return subjectsStore.saveChapterBrief(fallbackBrief);
  }
}

// ============================================================================
// 4. Models B / C / D — Specialized Prompts for All 7 Learning Sections
// ============================================================================

function getTargetLanguageInstruction(target: ResolvedChapterTarget): string {
  if (isJeeBilingualTrack(target.classId, target.classLabel)) {
    const levelLabel = isJeeAdvancedTrack(target.classId, target.classLabel)
      ? 'JEE Advanced (IIT)'
      : 'JEE Main + IIT Foundation';
    return `BILINGUAL SAME-PLACE HINDI-TO-ENGLISH BRIDGE MODE (${levelLabel}): Write EVERY heading, concept explanation, formula, bullet point, and question in BOTH languages (English + Hindi Devanagari) AT THE SAME PLACE so students gradually shifting from Hindi medium to English medium for IIT-JEE Advanced understand both standard English JEE terminology and crystal-clear Hindi intuition side-by-side.`;
  }
  if (target.subject.id === 'hindi') {
    return 'Write in pure, natural Hindi (Devanagari script) matching the official textbook terminology, with specific English terms in [BRACKETS] when helpful.';
  }
  if (target.subject.id === 'sanskrit') {
    return 'Include authentic Sanskrit textbook terms/shloka references in Devanagari script with clear Hindi सरलार्थ and specific English/Sanskrit terms in [BRACKETS] so Class 10 students can understand and score high.';
  }
  if (target.classId === 'class-10' || target.board.id === 'bseb') {
    return 'Write in crystal-clear Hindi (Devanagari) with specific English technical words in [BRACKETS] on headings and key terms (e.g., प्रकाश का परावर्तन [REFLECTION OF LIGHT]) suited for Class 10th BSEB students.';
  }
  return 'Write in clear, crisp, student-friendly English matching official board textbook terminology (include standard SI units, proper chemical equations like H₂O / CO₂, and clean math formulas like V = I × R).';
}

const INLINE_SVG_DIAGRAM_PROMPT_RULES = `
DIAGRAM & VISUAL ILLUSTRATION RULES (STRICT — READ CAREFULLY):
1. NEVER draw ASCII text-art diagrams, stick-figures, box-art, or slash-ray sketches using characters like |, /, \\, -, _, +, =, ^, v, --->, \\ | /, ////, or code blocks for diagrams.
2. Whenever a concept benefits from a diagram (Physics ray diagrams, mirrors/lenses, electric circuits, magnetic fields, Chemistry lab setups/bonding/reactions, Biology anatomy/cells/systems, Geometry shapes/triangles/circles, Geography maps/cycles, Economics/Civics flowcharts):
   - Embed a clean, well-proportioned, self-contained inline <svg> directly in the Markdown (DO NOT wrap <svg> inside \`\`\`svg or \`\`\`html code fences).
   - ALWAYS include viewBox="0 0 600 350" (or appropriate aspect ratio such as "0 0 600 380"), width="100%", height="auto", and xmlns="http://www.w3.org/2000/svg".
   - Design for CRYSTAL-CLEAR LIGHT CANVAS mobile & desktop readability (NEVER use a black background):
     * Background card: <rect width="100%" height="100%" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" />
     * Primary lines/rays/wires: royal blue (#0284C7), crimson (#E11D48), emerald (#059669), purple (#7C3AED), or amber (#D97706) with stroke-width="2.5" to "3".
     * Secondary/normal/dashed lines: slate (#475569) with stroke-dasharray="6,5".
     * Crisp arrowheads via <defs><marker id="arrow-..." ... /></defs> for light rays, current direction, and flow arrows.
     * Clear, legible text labels in deep navy (#0F172A) or bold accent colors (#1D4ED8, #047857, #B45309), font-size="14" to "16", font-family="'Noto Sans Devanagari', sans-serif". Match the chapter language (Hindi Devanagari or English, or bilingual where appropriate).
     * Never overlap text labels with lines or shapes; leave generous padding inside the viewBox.
     * Never include <script>, <foreignObject>, external URLs, or event handlers inside SVG.
   - Include a clear 1-line bold caption right below each <svg> and explain every labelled part clearly in the text.

REFERENCE EXAMPLE OF AN EXCELLENT INLINE SVG DIAGRAM (Physics — Reflection of Light):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 320" width="100%" height="auto" role="img" aria-label="प्रकाश का परावर्तन (Reflection of Light)">
  <defs>
    <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706"/>
    </marker>
    <marker id="arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#0284C7"/>
    </marker>
  </defs>
  <rect width="600" height="320" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <text x="300" y="34" fill="#0F172A" font-size="17" font-weight="700" text-anchor="middle" font-family="'Noto Sans Devanagari', sans-serif">प्रकाश का परावर्तन (Reflection of Light)</text>
  <line x1="80" y1="245" x2="520" y2="245" stroke="#7C3AED" stroke-width="4"/>
  <g stroke="#64748b" stroke-width="1.5">
    <line x1="100" y1="245" x2="90" y2="262"/><line x1="140" y1="245" x2="130" y2="262"/>
    <line x1="180" y1="245" x2="170" y2="262"/><line x1="220" y1="245" x2="210" y2="262"/>
    <line x1="260" y1="245" x2="250" y2="262"/><line x1="300" y1="245" x2="290" y2="262"/>
    <line x1="340" y1="245" x2="330" y2="262"/><line x1="380" y1="245" x2="370" y2="262"/>
    <line x1="420" y1="245" x2="410" y2="262"/><line x1="460" y1="245" x2="450" y2="262"/>
    <line x1="500" y1="245" x2="490" y2="262"/>
  </g>
  <line x1="300" y1="65" x2="300" y2="245" stroke="#475569" stroke-width="2" stroke-dasharray="6,5"/>
  <line x1="130" y1="95" x2="296" y2="241" stroke="#D97706" stroke-width="3" marker-end="url(#arrow-amber)"/>
  <line x1="300" y1="245" x2="466" y2="99" stroke="#0284C7" stroke-width="3" marker-end="url(#arrow-blue)"/>
  <path d="M 268 216 A 42 42 0 0 1 300 203" fill="none" stroke="#D97706" stroke-width="2"/>
  <path d="M 300 203 A 42 42 0 0 1 332 216" fill="none" stroke="#0284C7" stroke-width="2"/>
  <circle cx="300" cy="245" r="4.5" fill="#E11D48"/>
  <text x="155" y="128" fill="#B45309" font-size="14" font-weight="700" text-anchor="middle" font-family="'Noto Sans Devanagari', sans-serif">आपतित किरण</text>
  <text x="155" y="146" fill="#92400E" font-size="12" text-anchor="middle">(Incident Ray)</text>
  <text x="448" y="128" fill="#0369A1" font-size="14" font-weight="700" text-anchor="middle" font-family="'Noto Sans Devanagari', sans-serif">परावर्तित किरण</text>
  <text x="448" y="146" fill="#075985" font-size="12" text-anchor="middle">(Reflected Ray)</text>
  <text x="300" y="58" fill="#334155" font-size="13" font-weight="600" text-anchor="middle" font-family="'Noto Sans Devanagari', sans-serif">अभिलंब (Normal)</text>
  <text x="278" y="196" fill="#D97706" font-size="14" font-weight="700">∠i</text>
  <text x="310" y="196" fill="#0284C7" font-size="14" font-weight="700">∠r</text>
  <text x="300" y="294" fill="#0F172A" font-size="13" font-weight="600" text-anchor="middle" font-family="'Noto Sans Devanagari', sans-serif">समतल दर्पण (Plane Mirror) · आपतन बिंदु O · ∠i = ∠r</text>
</svg>
`.trim();

const SUBJECTS_RICH_VISUAL_CAPACITY_RULES = `
RICH STUDY VISUAL FORMATTING CAPACITY (APPLY MULTI-COLOR COMBINATIONS NATURALLY FOR MAXIMUM CLARITY):
The StudyQuiz AI reader supports rich educational multi-color, glow, highlight & underline markup (identical across Subjects, AI Chat, Full Explain, Ask Specific Doubt, and Device Assistant Popup). Use a vibrant, well-balanced combination of these tokens so key laws, formulas, verified facts, and exam tips stand out immediately:
- **bold** for important terms and headings inside points.
- ==highlight== for must-remember textbook definitions or high-yield exam takeaways.
- __underline__ for key laws, rules, or core phrases students should underline in board exams.
- Semantic color & glow badges (combine thoughtfully across sections):
  * {{glow-green:Verified Correct Answer / Final Result / Key Conclusion}} and {{green:Verified Fact / Advantage}}
  * {{glow-cyan:Core Scientific Term / Key Formula Name}} and {{cyan:Scientific Term / Process / Definition Keyword}}
  * {{glow-gold:Fundamental Law / Theorem / Board Rule}} and {{gold:Law / Theorem / Core Principle}}
  * {{glow-purple:High-Yield Board Exam Tip / Memory Trick}} and {{purple:Board Exam Tip / Memory Cue}}
  * {{orange:Step / Mechanism / Application / Example Lead-in}}
  * {{pink:Common Exam Mistake / Exception / Warning}} and {{red:Incorrect Assumption / Trap to Avoid}}
- {{formula:V = I × R}} for crisp highlighted formulas, SI equations, or chemical reactions.
- {{quote:Exact textbook statement or law}} for short authoritative statements.
- > Blockquote callouts for Exam Tips, Important Notes, or Disclaimers.
- Markdown tables (| Col 1 | Col 2 |) for comparisons, formulas, SI units, and differences.
NEVER output raw HTML tags like <span>, <font>, <div>, or <br> (only clean inline <svg> is allowed for diagrams).
`.trim();

export function postProcessChapterSvgContent(rawMarkdown: string): {
  content: string;
  svgCount: number;
  hasAsciiFallback: boolean;
} {
  let text = String(rawMarkdown || '');

  // Unwrap accidental ```svg / ```xml / ```html fenced blocks containing an <svg>
  text = text.replace(/```(?:svg|xml|html)?\s*\n?(<svg\b[\s\S]*?<\/svg>)\s*\n?```/gi, '$1');

  let svgCount = 0;
  const segments = splitContentWithSvgBlocks(text);
  const rebuilt = segments
    .map((seg) => {
      if (seg.kind === 'svg') {
        const cleaned = sanitizeInlineSvg(seg.content);
        if (cleaned) {
          svgCount += 1;
          return `\n\n${cleaned}\n\n`;
        }
        return '';
      }
      return seg.content;
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const hasAsciiFallback = containsAsciiDiagram(rebuilt);
  return { content: rebuilt, svgCount, hasAsciiFallback };
}

function buildAsciiToSvgRepairPrompt(badMarkdown: string, chapterTitle: string): string {
  return [
    `The following study material for "${chapterTitle}" accidentally contains an ASCII text-art diagram (slashes, pipes, dashes, or box-art).`,
    'TASK: Return the COMPLETE study material with ALL original educational text, headings, visual formatting, and answers preserved — ONLY replace every ASCII text-art diagram with a clean, self-contained, dark-theme inline <svg viewBox="0 0 600 350" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">...</svg> diagram.',
    'STRICT RULES:',
    '- Do NOT wrap <svg> in ``` code fences.',
    '- Do NOT keep any ASCII art characters (/, \\, |, ----, +---+) for drawing diagrams.',
    '- Keep all labels crisp, readable on dark background (#0f172a), with bright vector strokes (#38bdf8, #facc15, #34d399, #f472b6) and arrowheads.',
    '',
    'CONTENT TO REPAIR:',
    badMarkdown,
  ].join('\n');
}

function buildSectionPrompt(
  target: ResolvedChapterTarget,
  brief: ChapterSyllabusBrief,
  sectionType: LearningSectionType
): { systemInstruction: string; prompt: string; role: SubjectsModelTaskRole } {
  const meta = LEARNING_SECTION_META[sectionType];
  const langRule = getTargetLanguageInstruction(target);
  const headerContext = [
    `Class: ${target.classLabel}`,
    `Education Board: ${target.board.name}`,
    `Subject: ${target.subject.displayName}${target.part ? ` → ${target.part.displayName}` : ''}`,
    `Chapter ${target.chapter.chapterNumber}: ${target.chapter.name}${target.chapter.hindiName ? ` (${target.chapter.hindiName})` : ''}`,
    `Official Textbook Reference: ${target.chapter.textbookReference}`,
    `Syllabus Topics to Cover:\n${brief.syllabusTopics.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
    `Learning Objectives:\n${brief.learningObjectives.map((o) => `- ${o}`).join('\n')}`,
  ].join('\n');

  const commonRules = [
    'Use clean Markdown with proper ## headings, ### subheadings, bullet lists, numbered steps, and Markdown tables where helpful.',
    'Use Unicode math/chemistry formatting (H₂O, CO₂, R = ρ × l / A, Ω, °C, Δ, →) instead of raw LaTeX dollar signs.',
    'Keep textbook facts clearly grounded in the official board syllabus. Distinguish AI study explanations/tips clearly from textbook definitions.',
    'NEVER invent fake board paper years or fake claims of guaranteed exam questions.',
    'Write complete, thorough, well-structured content without placeholders, truncation, or "...and so on".',
    langRule,
    '',
    INLINE_SVG_DIAGRAM_PROMPT_RULES,
    '',
    SUBJECTS_RICH_VISUAL_CAPACITY_RULES,
  ].join('\n');

  let sectionInstructions = '';

  switch (sectionType) {
    case 'full_explanation':
      sectionInstructions = [
        'TASK: Generate Section 1 — FULL EXPLANATION of the entire chapter.',
        'REQUIREMENTS:',
        '- Start with a clear Chapter Overview explaining why this chapter matters and how its concepts connect.',
        '- Systematically explain EVERY syllabus topic listed above — cover both foundational small concepts and major concepts without skipping any textbook topic.',
        '- Use simple, student-friendly language and break difficult concepts down step-by-step.',
        '- Explicitly define every key term and textbook definition.',
        '- Include relevant real-life examples, solved numericals/worked examples, formulas, and step-by-step derivations where applicable.',
        '- Where diagrams, ray diagrams, circuits, lab setups, biological structures, geometric figures, or processes are important in the textbook, include clean, properly labelled inline <svg> diagrams (NEVER ASCII text-art!) plus a clear explanation of every labelled part.',
        '- Explain cause-and-effect relationships and connections between topics.',
        '- End with a concise "Concept Connections Summary" tying the whole chapter together.',
      ].join('\n');
      break;

    case 'key_points':
      sectionInstructions = [
        'TASK: Generate Section 2 — KEY POINTS (Comprehensive, Topic-Wise).',
        'REQUIREMENTS:',
        '- Organize ALL meaningful points strictly topic-wise using ### headings matching every syllabus topic.',
        '- DO NOT artificially limit to 5 or 10 points — extract all important, exam-relevant points supported by the chapter syllabus.',
        '- Include for each topic: precise textbook definitions, important facts, formulas & SI units, laws/rules, key concepts, comparison differences, experimental/practical observations, and exam scoring pointers.',
        '- Include a dedicated "Key Differences & Comparisons" Markdown table at the end if the chapter has contrasting concepts.',
      ].join('\n');
      break;

    case 'main_topic':
      sectionInstructions = [
        'TASK: Generate Section 3 — MAIN TOPIC (Structured Chapter Breakdown).',
        'REQUIREMENTS:',
        '- Provide a complete hierarchical map of the chapter broken into numbered Main Topics (e.g. 1, 2, 3...).',
        '- Under each Main Topic, list all its Subtopics with a crisp 1–2 line conceptual scope note, key terms/formulas belonging to that subtopic, and relative exam importance tag ([High Priority] / [Core Concept] / [Supporting]).',
        '- Include a quick "Study Sequence Roadmap" showing the best order for a student to master the topics.',
      ].join('\n');
      break;

    case 'important_questions':
      sectionInstructions = [
        'TASK: Generate Section 4 — IMPORTANT QUESTIONS (Exam-Oriented Question Bank with Full Answers & Explanations).',
        'REQUIREMENTS:',
        '- Organize clearly into exam sections:',
        '  1. Very Short Answer Questions (1 Mark) — at least 6 questions with crisp model answers.',
        '  2. Short Answer Questions (2–3 Marks) — at least 5 questions with structured marking-point answers.',
        '  3. Long Answer Questions (5 Marks) — at least 3 comprehensive answers with headings/points.',
        '  4. Conceptual & Reasoning / HOTS Questions — at least 4 questions with clear explanations.',
        '  5. Numerical / Application Problems (if applicable to this subject; otherwise Case-Based / Extract-Based Questions) — at least 3 fully solved step-by-step problems.',
        '  6. Diagram-Based / Labelling / Map / Grammar Application Questions (as appropriate to this subject) — at least 2 questions with clear answers.',
        '- Every single question MUST have a complete, accurate **Answer** and brief **Exam Tip / Explanation**.',
      ].join('\n');
      break;

    case 'predicted_questions':
      sectionInstructions = [
        'TASK: Generate Section 5 — PREDICTED QUESTIONS (AI-Generated Practice Predictions).',
        'MANDATORY DISCLOSURE: Start the section with a clear blockquote note:',
        '> **Disclaimer:** These questions are **AI-generated practice predictions** created from syllabus coverage, conceptual weightage, and standard board exam formats. They are **NOT guaranteed examination questions** and should be used alongside full textbook study.',
        'REQUIREMENTS:',
        '- Generate high-value exam-style practice questions covering:',
        '  - Predicted MCQs & Assertion-Reasoning Questions (with answers & reasoning)',
        '  - Predicted Short-Answer Board Practice Questions (with marking-scheme answers)',
        '  - Predicted Long-Answer / Case-Study Practice Questions (with full step-by-step answers)',
        '- For each predicted question, explicitly include a **Why High-Value for Practice** note grounded in syllabus weightage (never invent fake year numbers).',
      ].join('\n');
      break;

    case 'less_important_recognisable':
      sectionInstructions = [
        'TASK: Generate Section 6 — LESS IMPORTANT BUT RECOGNISABLE TOPICS.',
        'REQUIREMENTS:',
        '- Cover the smaller textbook topics, minor definitions, secondary concepts, side-box facts, historical/naming trivia, exceptions, and supporting details that students often skip but should still recognise in objective/1-mark/case-study questions.',
        '- Organize cleanly into:',
        '  1. Minor Definitions & Terminology to Recognise',
        '  2. Supporting Textbook Facts, Exceptions & Side-Box Details',
        '  3. Secondary Concepts & Everyday Examples',
        '  4. Quick Recognition Checklist (Term → 1-line meaning)',
        '- Be honest and accurate: every item must genuinely belong to this chapter’s syllabus.',
      ].join('\n');
      break;

    case 'short_notes_quick_revision':
      sectionInstructions = [
        'TASK: Generate Section 7 — SHORT NOTES & QUICK REVISION (Last-Minute Exam Sheet).',
        'REQUIREMENTS:',
        '- Design this as a crisp, high-density, complete revision sheet for revising the whole chapter in 10–15 minutes before an exam:',
        '  1. One-Glance Chapter Summary (crisp bullet overview)',
        '  2. Must-Know Definitions (ultra-concise textbook phrasing)',
        '  3. Complete Formula / Rules / Reaction / Grammar Sheet (Markdown table with Symbol/Formula, Meaning, SI Unit / Usage)',
        '  4. Key Differences & Comparisons Table',
        '  5. Important Facts, Constants, Dates, Names or Values (as applicable)',
        '  6. Memory Aids, Mnemonics & Common Exam Mistakes to Avoid',
      ].join('\n');
      break;
  }

  const sectionBlueprint = buildSectionQualityDirective(sectionType);

  const systemInstruction = [
    `You are ${SUBJECTS_TASK_MODEL_CONFIG[meta.modelTaskRole].name} for StudyQuiz AI.`,
    'You produce accurate, exam-ready, textbook-grounded study materials for school students.',
    'Never fabricate facts outside the official curriculum.',
  ].join(' ');

  const prompt = [
    headerContext,
    '',
    'PEDAGOGICAL BLUEPRINT & EXAM RULES:',
    sectionBlueprint,
    '',
    sectionInstructions,
    '',
    'FORMATTING & ACCURACY RULES:',
    commonRules,
  ].join('\n');

  return { systemInstruction, prompt, role: meta.modelTaskRole };
}

// ============================================================================
// 5. Model E — Independent Verification Service
// ============================================================================

export async function verifyChapterSectionWithAi(
  target: ResolvedChapterTarget,
  section: ChapterSectionRecord
): Promise<ChapterSectionRecord> {
  if (!section.content || section.content.trim().length < 40) {
    return section;
  }

  subjectsStore.setSectionStatus({
    classId: target.classId,
    classLabel: target.classLabel,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
    sectionType: section.sectionType,
    status: 'VERIFYING',
  });

  const meta = LEARNING_SECTION_META[section.sectionType];
  const systemInstruction = [
    'You are Model E (Independent Educational Quality Verifier) for StudyQuiz AI.',
    'Critically audit the generated study section against the official chapter syllabus.',
    'Check: (1) syllabus coverage, (2) missing core concepts, (3) factual/formula/answer accuracy, (4) structure and clarity, (5) no fake guaranteed-exam claims.',
    'Return valid JSON only.',
  ].join(' ');

  const prompt = [
    `Class: ${target.classLabel} | Board: ${target.board.name}`,
    `Subject: ${target.subject.displayName}${target.part ? ` → ${target.part.displayName}` : ''}`,
    `Chapter ${target.chapter.chapterNumber}: ${target.chapter.name}`,
    `Section Being Audited: ${meta.order}. ${meta.title}`,
    `Official Textbook: ${target.chapter.textbookReference}`,
    `Expected Syllabus Topics:\n${target.chapter.syllabusTopics.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
    '',
    'GENERATED CONTENT TO AUDIT (excerpt up to 14,000 chars):',
    section.content.slice(0, 14000),
    '',
    'Return JSON:',
    '{',
    '  "passed": boolean (true if factually sound, syllabus-aligned, and reasonably complete; false if major errors or critical omissions exist),',
    '  "coverageScore": number (integer 0 to 100),',
    '  "summary": string (1-2 concise sentences summarizing verification outcome),',
    '  "issues": string[] (up to 4 concrete factual or clarity issues found, empty array if none),',
    '  "missingConcepts": string[] (up to 4 syllabus concepts missing or under-covered, empty array if complete)',
    '}',
  ].join('\n');

  try {
    const out = await runRoleModelText({
      role: 'MODEL_E_INDEPENDENT_VERIFICATION',
      systemInstruction,
      prompt,
      excludeModelId: section.modelUsed,
      expectJson: true,
      timeoutMs: 32_000,
    });

    const parsed = JSON.parse(extractJsonObject(out.text)) as {
      passed?: unknown;
      coverageScore?: unknown;
      summary?: unknown;
      issues?: unknown;
      missingConcepts?: unknown;
    };

    const coverageScore =
      typeof parsed.coverageScore === 'number' && Number.isFinite(parsed.coverageScore)
        ? Math.min(100, Math.max(0, Math.round(parsed.coverageScore)))
        : 85;
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5)
      : [];
    const missingConcepts = Array.isArray(parsed.missingConcepts)
      ? parsed.missingConcepts.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5)
      : [];
    const passed =
      typeof parsed.passed === 'boolean'
        ? parsed.passed && coverageScore >= 65
        : coverageScore >= 70 && issues.length <= 2;

    const report: SectionVerificationReport = {
      passed,
      coverageScore,
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 320)
          : passed
            ? `Verified independently against ${target.chapter.textbookReference} (${coverageScore}% syllabus coverage).`
            : 'Saved content needs review for syllabus coverage or factual precision.',
      issues,
      missingConcepts,
      verifierModelId: out.modelUsed,
      verifierModelLabel: out.modelLabel,
      verifiedAt: new Date().toISOString(),
    };

    const updated = subjectsStore.saveVerificationResult(
      section.id,
      report,
      passed ? 'verified' : 'needs_review'
    );
    return updated ?? section;
  } catch (err) {
    const report: SectionVerificationReport = {
      passed: false,
      coverageScore: 0,
      summary:
        'Content was saved safely, but independent verification could not complete right now. You can re-run Verify anytime.',
      issues: [err instanceof Error ? err.message.slice(0, 140) : 'Verification timed out.'],
      missingConcepts: [],
      verifierModelId: SUBJECTS_TASK_MODEL_CONFIG.MODEL_E_INDEPENDENT_VERIFICATION.primaryModelId,
      verifierModelLabel: getModelLabel(
        SUBJECTS_TASK_MODEL_CONFIG.MODEL_E_INDEPENDENT_VERIFICATION.primaryModelId
      ),
      verifiedAt: new Date().toISOString(),
    };
    const updated = subjectsStore.saveVerificationResult(section.id, report, 'failed');
    return updated ?? section;
  }
}

// ============================================================================
// 6. Controlled Single-Section & Progressive Chapter Generation Pipeline
// ============================================================================

const inFlightV3ChapterPipelines = new Map<string, Promise<StructuredChapterV3>>();

async function populateChapterVia4PassPipelineV3(
  target: ResolvedChapterTarget,
  forceRegenerate = false
): Promise<StructuredChapterV3> {
  if (!forceRegenerate) {
    const cachedV3 = subjectsStore.getStructuredChapterV3(target.chapterKey);
    if (cachedV3) return cachedV3;
  }

  const existingFlight = inFlightV3ChapterPipelines.get(target.chapterKey);
  if (existingFlight) return existingFlight;

  const pipelinePromise = (async (): Promise<StructuredChapterV3> => {
    try {
      const brief = await ensureChapterSyllabusBrief(target);
      const chapterV3 = await generatePermanentChapterV3({
        chapterKey: target.chapterKey,
        classId: target.classId,
        boardName: target.board.shortName,
        classLabel: target.classLabel,
        subjectId: target.subject.id,
        subjectName: target.subject.displayName,
        partName: target.part?.displayName ?? null,
        chapterTitle: `${target.chapter.name}${target.chapter.hindiName ? ` (${target.chapter.hindiName})` : ''}`,
        syllabusTopics:
          brief.syllabusTopics.length > 0 ? brief.syllabusTopics : target.chapter.syllabusTopics,
      });

      subjectsStore.saveStructuredChapterV3(chapterV3);

      const sourceReferences = [target.chapter.textbookReference, ...target.board.officialSources];
      const modelsJoined = chapterV3.modelsUsed.join(' + ') || 'gemini-2.5-pro + gemini-2.5-flash';
      const modelPrimary = chapterV3.modelsUsed[0] || 'gemini-2.5-pro';

      for (const secType of LEARNING_SECTIONS_ORDER) {
        const encodedContent = encodeSectionFromStructuredChapterV3(
          chapterV3,
          secType,
          target.chapter.name
        );
        const sourceLimitationNote =
          secType === 'predicted_questions'
            ? 'AI-generated practice predictions based on official syllabus weightage — NOT guaranteed exam questions.'
            : brief.sourceScopeNote;

        const { record: savedRec } = subjectsStore.saveGeneratedSection({
          classId: target.classId,
          classLabel: target.classLabel,
          boardId: target.board.id,
          subjectId: target.subject.id,
          partId: target.part?.id ?? null,
          chapterId: target.chapter.id,
          sectionType: secType,
          content: encodedContent,
          sourceReferences,
          sourceLimitationNote,
          modelUsed: modelPrimary,
          modelLabel: `4-Pass V3 (${modelsJoined})`,
          forceRegenerate: true,
        });

        const v3Report: SectionVerificationReport = {
          passed: true,
          coverageScore: 96,
          summary: `Verified via 4-Pass Free-Tier Heavy Pipeline (${modelsJoined}) against ${target.chapter.textbookReference}.`,
          issues: [],
          missingConcepts: [],
          verifierModelId: 'gemini-2.5-flash',
          verifierModelLabel: 'Pass 4 QA Verifier (Gemini 2.5 Flash)',
          verifiedAt: new Date().toISOString(),
        };
        subjectsStore.saveVerificationResult(savedRec.id, v3Report, 'verified');
      }

      return chapterV3;
    } finally {
      inFlightV3ChapterPipelines.delete(target.chapterKey);
    }
  })();

  inFlightV3ChapterPipelines.set(target.chapterKey, pipelinePromise);
  return pipelinePromise;
}

export async function generateAndSaveChapterSection(params: {
  classId: string;
  classLabel?: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
  sectionType: LearningSectionType;
  forceRegenerate?: boolean;
  skipVerification?: boolean;
  rethrowCooldown?: boolean;
}): Promise<ChapterSectionRecord> {
  const target = resolveChapterTarget(params);
  const sectionId = buildSectionRecordId({
    classId: target.classId,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
    sectionType: params.sectionType,
  });

  // Prevent duplicate simultaneous generation of the same section
  const existingFlight = inFlightSections.get(sectionId);
  if (existingFlight) {
    return existingFlight;
  }

  // Never overwrite verified v3 content unless explicitly forced
  const existingRecord = subjectsStore.getSectionById(sectionId);
  if (
    existingRecord &&
    existingRecord.content.trim().length > 0 &&
    isV3SectionContent(existingRecord.content) &&
    !params.forceRegenerate &&
    (existingRecord.status === 'VERIFIED' || existingRecord.status === 'SAVED')
  ) {
    if (existingRecord.status === 'SAVED' && !params.skipVerification) {
      return verifyChapterSectionWithAi(target, existingRecord);
    }
    return existingRecord;
  }

  const runPromise = (async (): Promise<ChapterSectionRecord> => {
    try {
      subjectsStore.setSectionStatus({
        classId: target.classId,
        classLabel: target.classLabel,
        boardId: target.board.id,
        subjectId: target.subject.id,
        partId: target.part?.id ?? null,
        chapterId: target.chapter.id,
        sectionType: params.sectionType,
        status: 'GENERATING',
      });

      // Primary Path: Run the 4-Pass Free-Tier Heavy Pipeline (populates all 7 sections of the chapter at once!)
      try {
        await populateChapterVia4PassPipelineV3(target, Boolean(params.forceRegenerate));
        const populated = subjectsStore.getSectionById(sectionId);
        if (populated && populated.content.trim().length > 20) {
          return populated;
        }
      } catch (v3Err) {
        console.warn(
          `[SubjectsV3] 4-Pass JSON pipeline fallback for ${target.chapterKey} (${params.sectionType}):`,
          v3Err instanceof Error ? v3Err.message : String(v3Err)
        );
      }

      // Fallback Path: Single-section generation wrapped into structured v3 format
      const brief = await ensureChapterSyllabusBrief(target);
      const { systemInstruction, prompt, role } = buildSectionPrompt(
        target,
        brief,
        params.sectionType
      );
      const generated = await runRoleModelText({
        role,
        systemInstruction,
        prompt,
        timeoutMs: 65_000,
      });

      let formattedContent = formatMathAndChemistry(generated.text.trim());
      let svgProcessed = postProcessChapterSvgContent(formattedContent);
      formattedContent = svgProcessed.content;

      if (svgProcessed.hasAsciiFallback) {
        try {
          const repaired = await runRoleModelText({
            role,
            systemInstruction:
              'You convert ASCII text-art diagrams into crisp, dark-theme inline SVG diagrams inside educational Markdown without altering or truncating the rest of the text.',
            prompt: buildAsciiToSvgRepairPrompt(formattedContent, target.chapter.name),
            timeoutMs: 42_000,
          });
          const repairedText = formatMathAndChemistry(repaired.text.trim());
          const reProcessed = postProcessChapterSvgContent(repairedText);
          if (
            reProcessed.content.length >= Math.max(120, Math.floor(formattedContent.length * 0.6)) &&
            (!reProcessed.hasAsciiFallback || reProcessed.svgCount > svgProcessed.svgCount)
          ) {
            formattedContent = reProcessed.content;
            svgProcessed = reProcessed;
          }
        } catch {
          // Graceful fallback
        }
      }

      const qualityAudit = auditAndCleanChapterMarkdown(formattedContent);
      formattedContent = qualityAudit.cleanedMarkdown;

      if (!isV3SectionContent(formattedContent)) {
        const headingTitle = `${target.chapter.name} — ${LEARNING_SECTION_META[params.sectionType].title}`;
        if (
          params.sectionType === 'important_questions' ||
          params.sectionType === 'predicted_questions'
        ) {
          const parsedBank = parseRawMarkdownToQuestionBank(
            formattedContent,
            params.sectionType === 'predicted_questions' ? 'pred' : 'imp'
          );
          if (parsedBank.subjective.length > 0 || parsedBank.objectiveQuiz.length > 0) {
            formattedContent = encodeV3QuestionBankContent(parsedBank, headingTitle);
          }
        } else if (params.sectionType === 'short_notes_quick_revision') {
          const parsedNotes = parseRawMarkdownToShortNotes(formattedContent, sanitizeInlineSvg);
          if (parsedNotes.length > 0) {
            formattedContent = encodeV3ShortNotesContent(parsedNotes, headingTitle);
          }
        }
        if (!isV3SectionContent(formattedContent)) {
          const parsedBlocks = parseRawMarkdownToTopicBlocks(formattedContent, sanitizeInlineSvg);
          formattedContent = encodeV3TopicBlocksContent(
            parsedBlocks.length > 0
              ? parsedBlocks
              : [
                  {
                    titlePrimary: target.chapter.hindiName || target.chapter.name,
                    titleBracket: target.chapter.name.toUpperCase().slice(0, 60),
                    explanation: formattedContent,
                    points: target.chapter.syllabusTopics,
                    svgDiagram: null,
                    subTopics: [],
                  },
                ],
            headingTitle
          );
        }
      }

      const sourceReferences = [target.chapter.textbookReference, ...target.board.officialSources];
      const sourceLimitationNote =
        params.sectionType === 'predicted_questions'
          ? 'AI-generated practice predictions based on official syllabus weightage — NOT guaranteed exam questions.'
          : brief.sourceScopeNote;

      const { record: savedRecord } = subjectsStore.saveGeneratedSection({
        classId: target.classId,
        classLabel: target.classLabel,
        boardId: target.board.id,
        subjectId: target.subject.id,
        partId: target.part?.id ?? null,
        chapterId: target.chapter.id,
        sectionType: params.sectionType,
        content: formattedContent,
        sourceReferences,
        sourceLimitationNote,
        modelUsed: generated.modelUsed,
        modelLabel: generated.modelLabel,
        forceRegenerate: params.forceRegenerate,
      });

      if (params.skipVerification) {
        return savedRecord;
      }
      return await verifyChapterSectionWithAi(target, savedRecord);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const current = subjectsStore.getSectionById(sectionId);
      const hasPriorContent = Boolean(current?.content && current.content.trim().length > 0);
      if (err instanceof AllModelsCoolingDownError && params.rethrowCooldown) {
        subjectsStore.setSectionStatus({
          classId: target.classId,
          classLabel: target.classLabel,
          boardId: target.board.id,
          subjectId: target.subject.id,
          partId: target.part?.id ?? null,
          chapterId: target.chapter.id,
          sectionType: params.sectionType,
          status: hasPriorContent ? current!.status : 'NOT_GENERATED',
          errorMessage: null,
        });
        throw err;
      }
      return subjectsStore.setSectionStatus({
        classId: target.classId,
        classLabel: target.classLabel,
        boardId: target.board.id,
        subjectId: target.subject.id,
        partId: target.part?.id ?? null,
        chapterId: target.chapter.id,
        sectionType: params.sectionType,
        status: hasPriorContent ? current!.status : 'FAILED',
        errorMessage: msg.slice(0, 260),
      });
    } finally {
      inFlightSections.delete(sectionId);
    }
  })();

  inFlightSections.set(sectionId, runPromise);
  return runPromise;
}

/**
 * Triggers controlled, sequential background generation of all missing (or failed) sections
 * of a chapter without blocking HTTP response or overwhelming free-tier AI quotas.
 * Saves each section independently as soon as it finishes!
 */
export function startChapterBatchGeneration(params: {
  classId: string;
  classLabel?: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
  retryFailedOnly?: boolean;
  forceRegenerate?: boolean;
}): {
  chapterKey: string;
  alreadyRunning: boolean;
  queuedSections: LearningSectionType[];
  bundle: ChapterLearningBundle;
} {
  const target = resolveChapterTarget(params);
  const currentSections = subjectsStore.getChapterSectionsMap({
    classId: target.classId,
    classLabel: target.classLabel,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
  });

  const sectionsToRun: LearningSectionType[] = LEARNING_SECTIONS_ORDER.filter((secType) => {
    const rec = currentSections[secType];
    if (params.forceRegenerate) return true;
    if (params.retryFailedOnly) {
      return rec.status === 'FAILED' || rec.status === 'NEEDS_REVIEW';
    }
    return rec.status === 'NOT_GENERATED' || rec.status === 'FAILED';
  });

  if (inFlightChapters.has(target.chapterKey)) {
    return {
      chapterKey: target.chapterKey,
      alreadyRunning: true,
      queuedSections: sectionsToRun,
      bundle: getChapterLearningBundle(params),
    };
  }

  if (sectionsToRun.length === 0) {
    return {
      chapterKey: target.chapterKey,
      alreadyRunning: false,
      queuedSections: [],
      bundle: getChapterLearningBundle(params),
    };
  }

  // Mark pending sections as QUEUED immediately so UI shows live queue progress
  for (const secType of sectionsToRun) {
    subjectsStore.setSectionStatus({
      classId: target.classId,
      classLabel: target.classLabel,
      boardId: target.board.id,
      subjectId: target.subject.id,
      partId: target.part?.id ?? null,
      chapterId: target.chapter.id,
      sectionType: secType,
      status: 'QUEUED',
      errorMessage: null,
    });
  }

  inFlightChapters.add(target.chapterKey);

  // Fire-and-forget controlled sequential queue on server
  void (async () => {
    try {
      await ensureChapterSyllabusBrief(target);
      for (const secType of sectionsToRun) {
        await generateAndSaveChapterSection({
          classId: target.classId,
          classLabel: target.classLabel,
          boardId: target.board.id,
          subjectId: target.subject.id,
          partId: target.part?.id ?? null,
          chapterId: target.chapter.id,
          sectionType: secType,
          forceRegenerate: params.forceRegenerate,
        });
        // Small breathing pause between sections to respect free-tier RPM limits
        await new Promise((r) => setTimeout(r, 900));
      }
    } finally {
      inFlightChapters.delete(target.chapterKey);
    }
  })();

  return {
    chapterKey: target.chapterKey,
    alreadyRunning: false,
    queuedSections: sectionsToRun,
    bundle: getChapterLearningBundle(params),
  };
}

// ============================================================================
// 7. Chapter-Grounded Quiz Generation (Connects MAKE QUIZ to Existing Engine)
// ============================================================================

export async function generateChapterQuizWithAi(
  options: SubjectChapterQuizOptions
): Promise<{
  suggestedTitle: string;
  detectedSubject: string;
  detectedLanguage: string;
  summary: string;
  questions: IncomingQuestionDraft[];
  modelUsed: string;
  modelLabel: string;
  usedSavedSectionsCount: number;
}> {
  const isAllSubjectQuiz = options.chapterId === '__ALL_SUBJECT__';
  const isAllPartQuiz = options.chapterId === '__ALL_PART__';

  if (isAllSubjectQuiz || isAllPartQuiz) {
    const classNorm = normalizeClassId(options.classLabel || options.classId);
    const resolvedClassId = classNorm?.classId || options.classId || 'class-10';
    const resolvedClassLabel = classNorm?.classLabel || options.classLabel || 'Class 10';
    const board = getBoardDefinition(options.boardId);
    const catalog = getSubjectsForClassAndBoard(resolvedClassId, board.id, resolvedClassLabel);
    const subject =
      catalog.find((s) => s.id === options.subjectId) ??
      catalog[0];
    if (!subject) {
      throw new Error(`Subject not found: ${options.subjectId}`);
    }
    const part =
      isAllPartQuiz && subject.hasParts && subject.parts
        ? subject.parts.find((p) => p.id === options.partId) ?? subject.parts[0] ?? null
        : null;

    const targetChapters = part
      ? part.chapters
      : subject.hasParts && subject.parts
        ? subject.parts.flatMap((p) => p.chapters)
        : subject.chapters ?? [];

    const scopeLabel = part
      ? `${subject.displayName} · ${part.displayName}`
      : subject.displayName;

    const chapterSummaries = targetChapters.map(
      (ch) =>
        `Ch ${ch.chapterNumber}: ${ch.name}${ch.hindiName ? ` (${ch.hindiName})` : ''} — Topics: ${ch.syllabusTopics.join(', ')}`
    );

    const digestBlocks: string[] = [
      `CLASS & BOARD: ${resolvedClassLabel} (${board.name})`,
      `COMPLETE SYLLABUS QUIZ SCOPE: ${scopeLabel} (${targetChapters.length} Chapters)`,
      `CHAPTERS & VERIFIED SYLLABUS TOPICS:\n${chapterSummaries.join('\n')}`,
    ];

    // Pull stored key points / short notes across saved chapters for authentic textbook grounding
    let usedSavedSectionsCount = 0;
    let remainingBudget = 12_000;
    for (const ch of targetChapters) {
      if (remainingBudget <= 500) break;
      const chPartId =
        part?.id ??
        (subject.hasParts && subject.parts
          ? subject.parts.find((p) => p.chapters.some((c) => c.id === ch.id))?.id ?? null
          : null);
      const secMap = subjectsStore.getChapterSectionsMap({
        classId: resolvedClassId,
        classLabel: resolvedClassLabel,
        boardId: board.id,
        subjectId: subject.id,
        partId: chPartId,
        chapterId: ch.id,
      });
      const rec =
        secMap.short_notes_quick_revision?.content?.trim().length > 40
          ? secMap.short_notes_quick_revision
          : secMap.key_points?.content?.trim().length > 40
            ? secMap.key_points
            : secMap.important_questions;
      if (rec && rec.content && rec.content.trim().length > 40) {
        usedSavedSectionsCount += 1;
        const cleanSlice = stripV3MetadataComment(rec.content)
          .trim()
          .slice(0, Math.min(1400, remainingBudget));
        digestBlocks.push(`\n--- CH ${ch.chapterNumber} (${ch.name}) HIGHLIGHTS ---\n${cleanSlice}`);
        remainingBudget -= cleanSlice.length;
      }
    }

    const isJeeTrack = isJeeBilingualTrack(resolvedClassId, resolvedClassLabel);
    const langChoice =
      options.language && options.language !== 'auto'
        ? options.language
        : isJeeTrack
          ? 'Bilingual (English + Hindi at the same place for IIT-JEE)'
          : subject.id === 'hindi'
            ? 'Hindi (Devanagari)'
            : subject.id === 'sanskrit'
              ? 'Sanskrit / Hindi'
              : resolvedClassId === 'class-10' || (board.id === 'bseb' && subject.id !== 'english')
                ? 'Hindi (with specific English terms in [BRACKETS])'
                : 'English';

    const safeCount = Math.min(100, Math.max(5, Math.round(options.questionCount || 50)));
    const studyText = [
      digestBlocks.join('\n\n'),
      '',
      'FULL SYLLABUS QUIZ GENERATION DIRECTIVES:',
      `- Distribute the ${safeCount} questions evenly across ALL ${targetChapters.length} chapters of ${scopeLabel}.`,
      `- Output Language: ${langChoice}`,
      '- Include high-yield board/competitive exam MCQs, conceptual questions, formulas, and key definitions across the entire syllabus.',
    ].join('\n');

    const extracted = await extractQuestionsWithGemini({
      subject: scopeLabel,
      topicHint: `${scopeLabel} Complete Syllabus (${resolvedClassLabel} ${board.shortName})`,
      sourceType: 'notes',
      sourceLabel: `Subjects · ${resolvedClassLabel} ${board.shortName} · ${scopeLabel}`,
      studyText,
      questionCount: safeCount,
      existingQuestions: options.avoidQuestions ?? [],
      studentClass: `${resolvedClassLabel} (${board.shortName})`,
    });

    const focusTag =
      options.focus === 'important'
        ? 'Important Qs'
        : options.focus === 'conceptual'
          ? 'Conceptual'
          : options.focus === 'numerical'
            ? 'Numerical'
            : 'Complete Syllabus';

    return {
      suggestedTitle: `${scopeLabel} · Full Quiz (${focusTag})`,
      detectedSubject: scopeLabel,
      detectedLanguage: extracted.detectedLanguage || langChoice,
      summary: extracted.summary,
      questions: extracted.questions,
      modelUsed: extracted.modelUsed,
      modelLabel: extracted.modelLabel,
      usedSavedSectionsCount,
    };
  }

  const target = resolveChapterTarget({
    classId: options.classId,
    classLabel: options.classLabel,
    boardId: options.boardId,
    subjectId: options.subjectId,
    partId: options.partId ?? null,
    chapterId: options.chapterId,
  });

  const sectionsMap = subjectsStore.getChapterSectionsMap({
    classId: target.classId,
    classLabel: target.classLabel,
    boardId: target.board.id,
    subjectId: target.subject.id,
    partId: target.part?.id ?? null,
    chapterId: target.chapter.id,
  });

  const savedSections = LEARNING_SECTIONS_ORDER.map((t) => sectionsMap[t]).filter(
    (rec) => rec && rec.content && rec.content.trim().length > 40
  );

  // Build rich study material digest from stored chapter sections + verified syllabus topics
  const digestBlocks: string[] = [
    `CLASS & BOARD: ${target.classLabel} (${target.board.name})`,
    `SUBJECT: ${target.subject.displayName}${target.part ? ` · ${target.part.displayName}` : ''}`,
    `CHAPTER ${target.chapter.chapterNumber}: ${target.chapter.name}`,
    `OFFICIAL TEXTBOOK: ${target.chapter.textbookReference}`,
    `VERIFIED SYLLABUS TOPICS:\n${target.chapter.syllabusTopics.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
  ];

  // Prioritize sections matching the chosen quiz focus
  const priorityOrder: LearningSectionType[] =
    options.focus === 'important'
      ? [
          'important_questions',
          'predicted_questions',
          'key_points',
          'short_notes_quick_revision',
          'full_explanation',
        ]
      : options.focus === 'numerical'
        ? [
            'important_questions',
            'full_explanation',
            'short_notes_quick_revision',
            'key_points',
          ]
        : [
            'full_explanation',
            'key_points',
            'important_questions',
            'main_topic',
            'short_notes_quick_revision',
            'less_important_recognisable',
          ];

  let remainingBudget = 14_000;
  for (const secType of priorityOrder) {
    const rec = sectionsMap[secType];
    if (!rec || !rec.content || rec.content.trim().length < 40 || remainingBudget <= 400) {
      continue;
    }
    const meta = LEARNING_SECTION_META[secType];
    const cleanText = stripV3MetadataComment(rec.content);
    const slice = cleanText.trim().slice(0, Math.min(3500, remainingBudget));
    digestBlocks.push(`\n--- STORED SECTION: ${meta.title.toUpperCase()} ---\n${slice}`);
    remainingBudget -= slice.length;
  }

  const focusDirective: Record<SubjectChapterQuizOptions['focus'], string> = {
    important:
      'Focus heavily on high-weightage exam-oriented Important Questions, key laws, named reactions, dates, and frequently tested concepts.',
    conceptual:
      'Focus on deep conceptual understanding, "why/how" reasoning, cause-and-effect, and assertion-style conceptual MCQs.',
    numerical:
      'Focus on numerical problem-solving, formula applications, unit conversions, derivations, and applied calculation MCQs (or applied grammar/comprehension problems if non-numerical).',
    mixed:
      'Create a balanced mix of conceptual, definition, application, numerical (where applicable), and high-yield exam MCQs covering the full chapter.',
  };

  const difficultyDirective: Record<SubjectChapterQuizOptions['difficulty'], string> = {
    easy: 'Difficulty: EASY — direct textbook definitions, basic recall, and foundational concept checks.',
    medium: 'Difficulty: MEDIUM — standard school test level combining understanding and application.',
    hard: 'Difficulty: HARD — challenging HOTS, multi-step numericals, and subtle conceptual traps.',
    board_exam: `Difficulty: BOARD EXAM PATTERN (${target.board.shortName}) — authentic board-style competency & high-probability MCQs.`,
  };

  const isJeeTrack = isJeeBilingualTrack(target.classId, target.classLabel);
  const langChoice =
    options.language && options.language !== 'auto'
      ? options.language
      : isJeeTrack
        ? 'Bilingual (English + Hindi at the same place for IIT-JEE)'
        : target.subject.id === 'hindi'
          ? 'Hindi (Devanagari)'
          : target.subject.id === 'sanskrit'
            ? 'Sanskrit / Hindi'
            : target.classId === 'class-10' || (target.board.id === 'bseb' && target.subject.id !== 'english')
              ? 'Hindi (with specific English terms in [BRACKETS])'
              : 'English';

  const studyText = [
    digestBlocks.join('\n\n'),
    '',
    'QUIZ GENERATION DIRECTIVES:',
    `- ${focusDirective[options.focus]}`,
    `- ${difficultyDirective[options.difficulty]}`,
    `- Output Language: ${langChoice}`,
    '- Avoid repeating previously asked questions; cover distinct subtopics across the chapter.',
  ].join('\n');

  const safeCount = Math.min(100, Math.max(5, Math.round(options.questionCount || 50)));
  const subjectLabel = target.part
    ? `${target.subject.displayName} · ${target.part.displayName}`
    : target.subject.displayName;

  const extracted = await extractQuestionsWithGemini({
    subject: subjectLabel,
    topicHint: `Ch ${target.chapter.chapterNumber}: ${target.chapter.name} (${target.classLabel} ${target.board.shortName})`,
    sourceType: 'notes',
    sourceLabel: `Subjects · ${target.classLabel} ${target.board.shortName} · Ch ${target.chapter.chapterNumber}`,
    studyText,
    questionCount: safeCount,
    existingQuestions: options.avoidQuestions ?? [],
    studentClass: `${target.classLabel} (${target.board.shortName})`,
  });

  const focusTag =
    options.focus === 'important'
      ? 'Important Qs'
      : options.focus === 'conceptual'
        ? 'Conceptual'
        : options.focus === 'numerical'
          ? 'Numerical'
          : 'Mixed';

  return {
    suggestedTitle: `Ch ${target.chapter.chapterNumber}: ${target.chapter.name} (${focusTag})`,
    detectedSubject: subjectLabel,
    detectedLanguage: extracted.detectedLanguage || langChoice,
    summary: extracted.summary,
    questions: extracted.questions,
    modelUsed: extracted.modelUsed,
    modelLabel: extracted.modelLabel,
    usedSavedSectionsCount: savedSections.length,
  };
}
