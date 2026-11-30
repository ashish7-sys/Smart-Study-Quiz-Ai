import {
  GoogleGenAI,
  InteractionStatus,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import type {
  AiModelRuntimeInfo,
  AiPoolRuntimeInfo,
  AiRouterSettings,
  ModelPoolId,
  SourceType,
} from '../src/types.ts';
import { getAppSettings, type IncomingQuestionDraft } from './store.ts';
import { deduplicateQuestions } from '../src/utils/quizLogic.ts';
import { formatMathAndChemistry } from '../src/utils/mathChemistryFormat.ts';

// ---------------------------------------------------------------------------
// 1. Extensible Multi-Model Registry (22 Free-Tier Models across 5 Pools)
// ---------------------------------------------------------------------------

interface RegisteredModelSpec {
  id: string;
  label: string;
  pool: ModelPoolId;
  quotaLabel: string;
  role: string;
  supportsJsonSchema?: boolean;
  thinkingLevel?: ThinkingLevel;
  liveTextCapable?: boolean;
  liveExtendedThinking?: boolean;
  maxPromptChars?: number;
  isCustom?: boolean;
}

const POOL_METADATA: Record<ModelPoolId, { name: string; description: string }> = {
  vision_quiz: {
    name: 'Pool A · Vision & Quiz Extraction',
    description: 'Photos, Camera, Screen Capture & Notes → Structured Hindi MCQs (highest free quota first)',
  },
  text_high_quota: {
    name: 'Pool B · High-Quota Text (Gemma 4)',
    description: '14.4K RPD compact text tasks, flashcards, weak-topic summaries & Full Explain fallback (<16K TPM)',
  },
  live_unlimited: {
    name: 'Pool C · Live API (Unlimited RPD)',
    description: 'Primary WebSocket Live engine for "Full Explain" Hindi doubt solver & optional live assist',
  },
  embeddings: {
    name: 'Pool D · Semantic Embeddings',
    description: '100 RPM duplicate MCQ detection & semantic quiz search with local similarity fallback',
  },
  tts_audio: {
    name: 'Pool E · Hindi Audio Read-Aloud (TTS)',
    description: 'Optional voice read-aloud for Hindi explanations (WAV audio playback)',
  },
};

// Strict blocklist ensuring zero 0/0 paid-only or deprecated models ever run in the router
const DISALLOWED_MODEL_PATTERNS = [
  /gemini-4-(neon|carbon|argon)/i,
  /genie-4/i,
  /gemini-3\.1-pro/i,
  /gemini-2\.5-pro/i,
  /gemini-2\.0-flash/i,
  /gemini-2\.0-pro/i,
  /gemini-1\./i,
  /^gemini-pro$/i,
  /nano-banana/i,
  /-image$/i,
  /deep-research/i,
  /lyria/i,
  /robotics/i,
];

export function isDisallowedModelId(modelId: string): boolean {
  const cleaned = modelId.trim();
  return DISALLOWED_MODEL_PATTERNS.some((rx) => rx.test(cleaned));
}

const DEFAULT_MODEL_REGISTRY: RegisteredModelSpec[] = [
  // POOL A: VISION & QUIZ EXTRACTION (Universally reliable GA & public preview models FIRST)
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    pool: 'vision_quiz',
    quotaLabel: '10 RPM · 250K TPM · GA',
    role: 'Primary fast & ultra-reliable vision/PDF/quiz model',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · High Quota',
    role: 'High-quota fast backup extractor',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash',
    pool: 'vision_quiz',
    quotaLabel: '10 RPM · 250K TPM · Preview',
    role: 'Balanced Gemini 3 backup',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.1-flash-lite-preview',
    label: 'Gemini 3.1 Flash Lite Preview',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · Preview',
    role: 'Fast Gemini 3.1 backup',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · 500 RPD',
    role: 'Extended fast extractor',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · 500 RPD',
    role: 'Secondary extended extractor',
    supportsJsonSchema: true,
    thinkingLevel: ThinkingLevel.MINIMAL,
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'High-accuracy / complex diagrams',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'Accurate backup',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'Deep reasoning backup',
    supportsJsonSchema: true,
    thinkingLevel: ThinkingLevel.LOW,
  },

  // POOL B: HIGH-QUOTA TEXT POOL (2 models, keep prompts compact <16K TPM)
  {
    id: 'gemma-4-31b-it',
    label: 'Gemma 4 31B',
    pool: 'text_high_quota',
    quotaLabel: '30 RPM · 16K TPM · 14.4K RPD',
    role: 'Primary high-volume text & Full Explain fallback',
    maxPromptChars: 36000,
  },
  {
    id: 'gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B',
    pool: 'text_high_quota',
    quotaLabel: '30 RPM · 16K TPM · 14.4K RPD',
    role: 'Secondary high-volume text & Full Explain fallback',
    maxPromptChars: 36000,
  },

  // POOL C: LIVE API POOL (6 models, Unlimited RPD)
  {
    id: 'gemini-3.8-live',
    label: 'Gemini 3.8 Live',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 65K TPM',
    role: 'Primary "Full Explain" Hindi doubt solver',
    liveTextCapable: true,
  },
  {
    id: 'gemini-3-flash-live',
    label: 'Gemini 3 Flash Live',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 65K TPM',
    role: 'Secondary "Full Explain" solver',
    liveTextCapable: true,
  },
  {
    id: 'gemini-3.8-live-extended-thinking',
    label: 'Gemini 3.8 Live Extended Thinking',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 65K TPM',
    role: 'Deep step-by-step solver for Science/Math doubts',
    liveTextCapable: true,
    liveExtendedThinking: true,
  },
  {
    id: 'gemini-2.5-flash-native-audio-dialog',
    label: 'Gemini 2.5 Flash Native Audio Dialog',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 1M TPM',
    role: 'Optional Hindi audio/voice explanation mode',
    liveTextCapable: false,
  },
  {
    id: 'gemini-3.5-transcribe-live',
    label: 'Gemini 3.5 Transcribe Live',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 20K TPM',
    role: 'Optional live speech-to-text for spoken lectures',
    liveTextCapable: false,
  },
  {
    id: 'gemini-3.5-live-translate-preview',
    label: 'Gemini 3.5 Translate Live',
    pool: 'live_unlimited',
    quotaLabel: 'Unlimited RPM/RPD · 20K TPM',
    role: 'Optional live English-to-Hindi concept translation',
    liveTextCapable: false,
  },

  // POOL D: SEMANTIC DUPLICATE DETECTION & SMART SEARCH (2 models)
  {
    id: 'gemini-embedding-2',
    label: 'Gemini Embedding 2',
    pool: 'embeddings',
    quotaLabel: '100 RPM · 30K TPM · 1K RPD',
    role: 'Primary duplicate MCQ detector & semantic search',
  },
  {
    id: 'gemini-embedding-001',
    label: 'Gemini Embedding 1',
    pool: 'embeddings',
    quotaLabel: '100 RPM · 30K TPM · 1K RPD',
    role: 'Backup embedding model',
  },

  // POOL E: OPTIONAL HINDI AUDIO READ-ALOUD (TTS, 4 models)
  {
    id: 'gemini-3.8-flash-lite-tts',
    label: 'Gemini 3.8 Flash Lite TTS',
    pool: 'tts_audio',
    quotaLabel: '3 RPM · 10K TPM · 10 RPD',
    role: 'Primary low-latency Hindi read-aloud',
  },
  {
    id: 'gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS',
    pool: 'tts_audio',
    quotaLabel: '3 RPM · 10K TPM · 10 RPD',
    role: 'Expressive Hindi explanation voice',
  },
  {
    id: 'gemini-3.1-flash-tts',
    label: 'Gemini 3.1 Flash TTS',
    pool: 'tts_audio',
    quotaLabel: '3 RPM · 10K TPM · 10 RPD',
    role: 'Backup Hindi TTS voice',
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    label: 'Gemini 2.5 Flash TTS',
    pool: 'tts_audio',
    quotaLabel: '3 RPM · 10K TPM · 10 RPD',
    role: 'Fallback Hindi TTS voice',
  },
];

// ---------------------------------------------------------------------------
// 2. Per-Model In-Memory Cooldown State (60s skip on 404/429/503/timeout)
// ---------------------------------------------------------------------------

const MODEL_COOLDOWN_MS = 60_000;
const MODEL_404_COOLDOWN_MS = 30 * 60_000;
const CHAT_TIMEOUT_MS = 22_000;
const GENERATE_TIMEOUT_MS = 35_000;
const BATCH_GENERATE_TIMEOUT_MS = 55_000;
const LIVE_SESSION_TIMEOUT_MS = 15_000;
const MAX_QUIZ_QUESTIONS_PER_REQUEST = 200;
const QUIZ_EXTRACTION_BATCH_SIZE = 20;

// Fast, rock-solid GA Gemini Flash models prioritized first for snappy AI Chat replies
const CHAT_PREFERRED_MODEL_IDS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
];

interface CooldownRecord {
  untilMs: number;
  lastError: string;
}

const modelCooldowns = new Map<string, CooldownRecord>();

function getCooldownRemainingSec(modelId: string): number {
  const rec = modelCooldowns.get(modelId);
  if (!rec) return 0;
  const remaining = Math.ceil((rec.untilMs - Date.now()) / 1000);
  if (remaining <= 0) {
    modelCooldowns.delete(modelId);
    return 0;
  }
  return remaining;
}

function markModelCooldown(modelId: string, reason: string): void {
  const isNotFound = /\b404\b|not found|is not supported/i.test(reason);
  modelCooldowns.set(modelId, {
    untilMs: Date.now() + (isNotFound ? MODEL_404_COOLDOWN_MS : MODEL_COOLDOWN_MS),
    lastError: reason.slice(0, 180),
  });
}

export function clearAllModelCooldowns(): void {
  modelCooldowns.clear();
}

function getRouterConfig(): AiRouterSettings {
  const settings = getAppSettings();
  return (
    settings.aiRouter ?? {
      disabledPools: [],
      disabledModelIds: [],
      customModels: [],
    }
  );
}

function getAllModelsForPool(pool: ModelPoolId): Array<RegisteredModelSpec & { enabled: boolean }> {
  const config = getRouterConfig();
  const poolDisabled = config.disabledPools.includes(pool);
  const disabledSet = new Set(config.disabledModelIds);

  const builtIn = DEFAULT_MODEL_REGISTRY.filter((m) => m.pool === pool).map((m) => ({
    ...m,
    isCustom: false,
    enabled: !poolDisabled && !disabledSet.has(m.id),
  }));

  const custom = (config.customModels ?? [])
    .filter((c) => c.pool === pool && !isDisallowedModelId(c.id))
    .map((c) => ({
      id: c.id,
      label: c.label || c.id,
      pool: c.pool,
      quotaLabel: c.quotaLabel || 'Custom Free-Tier Model',
      role: 'Custom user-configured model',
      supportsJsonSchema: pool === 'vision_quiz',
      liveTextCapable: pool === 'live_unlimited',
      isCustom: true,
      enabled: !poolDisabled && c.enabled && !disabledSet.has(c.id),
    }));

  // Deduplicate by ID (built-in order preserved, custom models appended)
  const seen = new Set<string>();
  const combined: Array<RegisteredModelSpec & { enabled: boolean }> = [];
  for (const item of [...builtIn, ...custom]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    combined.push(item);
  }
  return combined;
}

export function getAiRouterStatusSnapshot(): AiPoolRuntimeInfo[] {
  const config = getRouterConfig();
  const pools: ModelPoolId[] = [
    'vision_quiz',
    'text_high_quota',
    'live_unlimited',
    'embeddings',
    'tts_audio',
  ];

  return pools.map((poolId) => {
    const meta = POOL_METADATA[poolId];
    const models: AiModelRuntimeInfo[] = getAllModelsForPool(poolId).map((m) => ({
      id: m.id,
      label: m.label,
      pool: m.pool,
      quotaLabel: m.quotaLabel,
      role: m.role,
      enabled: m.enabled,
      isCustom: Boolean(m.isCustom),
      cooldownRemainingSec: getCooldownRemainingSec(m.id),
      lastError: modelCooldowns.get(m.id)?.lastError ?? null,
    }));

    return {
      id: poolId,
      name: meta.name,
      description: meta.description,
      enabled: !config.disabledPools.includes(poolId),
      models,
    };
  });
}

// ---------------------------------------------------------------------------
// 3. Gemini Client & Fallback Execution Engine
// ---------------------------------------------------------------------------

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your free Gemini API key in Settings > Secrets to enable AI features.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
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
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function orderEligibleModels(
  pool: ModelPoolId,
  filterFn?: (spec: RegisteredModelSpec) => boolean,
  priorityIds?: string[]
): RegisteredModelSpec[] {
  let enabled = getAllModelsForPool(pool).filter(
    (m) => m.enabled && !isDisallowedModelId(m.id) && (filterFn ? filterFn(m) : true)
  );

  if (priorityIds && priorityIds.length > 0) {
    const rankMap = new Map<string, number>();
    priorityIds.forEach((id, idx) => rankMap.set(id, idx));
    enabled = [...enabled].sort((a, b) => {
      const rankA = rankMap.has(a.id) ? rankMap.get(a.id)! : 9999;
      const rankB = rankMap.has(b.id) ? rankMap.get(b.id)! : 9999;
      return rankA - rankB;
    });
  }

  const ready = enabled.filter((m) => getCooldownRemainingSec(m.id) === 0);
  if (ready.length > 0) return ready;

  // If every model in this pool is currently on cooldown, sort by soonest cooldown expiry as last resort
  return [...enabled].sort(
    (a, b) => getCooldownRemainingSec(a.id) - getCooldownRemainingSec(b.id)
  );
}

interface RoutedExecutionResult<T> {
  result: T;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
  attemptedModels: string[];
}

async function runAcrossPools<T>(
  steps: Array<{
    pool: ModelPoolId;
    filter?: (spec: RegisteredModelSpec) => boolean;
    priorityIds?: string[];
    execute: (spec: RegisteredModelSpec) => Promise<T>;
  }>
): Promise<RoutedExecutionResult<T>> {
  const attemptedModels: string[] = [];
  let lastError: unknown = null;

  for (const step of steps) {
    const candidates = orderEligibleModels(step.pool, step.filter, step.priorityIds);
    for (const spec of candidates) {
      attemptedModels.push(spec.id);
      try {
        const result = await step.execute(spec);
        // Clear stale cooldown on success
        modelCooldowns.delete(spec.id);
        return {
          result,
          modelUsed: spec.id,
          modelLabel: spec.label,
          poolUsed: step.pool,
          attemptedModels,
        };
      } catch (err) {
        lastError = err;
        if (isFatalAuthError(err)) {
          throw err;
        }
        const reason = err instanceof Error ? err.message : String(err);
        markModelCooldown(spec.id, reason);
      }
    }
  }

  const lastMsg = lastError instanceof Error ? lastError.message : String(lastError ?? '');
  throw new Error(
    attemptedModels.length === 0
      ? 'No AI models are enabled in the active router pools. Enable at least one model in Settings -> AI Model Configuration.'
      : `All available free-tier AI models (${attemptedModels.length} tried) are temporarily busy or unavailable. ${
          lastMsg ? `Last response: ${lastMsg.slice(0, 160)}` : 'Please retry in a few seconds.'
        }`
  );
}

// ---------------------------------------------------------------------------
// 4. Pool A: Vision & Quiz Extraction (Photos, Camera, Screen, Notes -> Hindi MCQs)
// ---------------------------------------------------------------------------

export interface StudyImageInput {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  data: string;
  label?: string;
}

export interface ExtractionRequestPayload {
  subject: string;
  topicHint?: string;
  sourceType: SourceType;
  sourceLabel?: string;
  studyText?: string;
  images?: StudyImageInput[];
  existingQuestions?: string[];
  questionCount?: number;
  studentClass?: string | null;
}

export interface ExtractionResult {
  suggestedTitle: string;
  detectedSubject: string;
  detectedLanguage?: string;
  summary: string;
  questions: IncomingQuestionDraft[];
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
  semanticDuplicatesRemoved?: number;
}

function buildStudentAcademicContext(studentClass?: string | null): string {
  const cls = studentClass?.trim();
  const profileLine = cls
    ? `Student's primary Class / Target Exam: ${cls}.`
    : 'Student Class / Target Exam: Indian school / competitive exam student (NCERT, CBSE, State Boards like Bihar/UP Board, JEE, NEET).';

  return [
    profileLine,
    'SYLLABUS & ACCURACY RULES (CRITICAL):',
    '1. Use the student’s class/exam context to prioritize the right textbook syllabus (NCERT, Bihar Board Godhuli/Varnika, CBSE Kshitij/Kritika/Sparsh/Sanchayan, UP Board, JEE, NEET, etc.), depth, and curriculum terminology.',
    '2. NEVER refuse or ignore questions from a different class or exam level — e.g., if a JEE Advanced student asks a Class 10 Hindi literature question or a Class 10 student asks a Class 12/JEE question, answer accurately using the exact relevant textbook/syllabus for that question.',
    '3. FACT-CHECK TEXTBOOK QUOTES & LITERATURE: Never blindly treat a poem line, story excerpt, or chapter question as a generic proverb/idiom (muhavra) and never guess confidently. For example, lines from Hindi/English board poems and prose (such as Agyeya’s "Hiroshima" in Class 10 Godhuli: "धूप बरसी पर अंतरिक्ष से नहीं, फटी मिट्टी से") must be matched to their exact original text and factual answer.',
    '4. Double-check every factual answer, formula, sign, and literary reference before committing to an option.',
    '5. MATH & CHEMISTRY NOTATION (MANDATORY — NEVER WRITE RAW ^, _, OR $...$ LATEX): Always write powers/exponents, roots, units, ions, and chemical formulas using clean textbook Unicode characters directly. Examples: write x², x³, (a + b)² = a² + 2ab + b², 10⁻³, m/s², cm³, √2, π, θ, ×, ÷, ±, ≤, ≥, °C (NEVER x^2, 10^-3, m/s^2, or $x^2$). Write H₂O, CO₂, H₂SO₄, C₆H₁₂O₆, Ca(OH)₂, NaHCO₃, Fe³⁺, SO₄²⁻, 2H₂ + O₂ → 2H₂O (NEVER H2O, CO2, H2SO4, SO4^2-, or ->).',
  ].join('\n');
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    suggestedTitle: {
      type: Type.STRING,
      description: 'Concise 3 to 7 word English title for this quiz file.',
    },
    detectedSubject: {
      type: Type.STRING,
      description:
        'Single English subject name like Physics, Biology, Chemistry, Mathematics, Hindi, English, History.',
    },
    detectedLanguage: {
      type: Type.STRING,
      description:
        'Detected source content language name, e.g. English, Hindi, Sanskrit, Bengali, Marathi.',
    },
    summary: {
      type: Type.STRING,
      description: 'One concise English sentence summarizing what was extracted.',
    },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: {
            type: Type.STRING,
            description:
              'Question written in the EXACT same language as the source study material or user request.',
          },
          options: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exactly 4 distinct answer choices in the same language as the question.',
          },
          correctIndex: {
            type: Type.INTEGER,
            description: 'Zero-based index (0, 1, 2, or 3) of the objectively verified correct option.',
          },
          explanation: {
            type: Type.STRING,
            description: 'Clear 1-2 sentence explanation in the same language as the question.',
          },
          hint: {
            type: Type.STRING,
            description: 'Short clue in the same language as the question without revealing the answer directly.',
          },
          importance: {
            type: Type.STRING,
            description: 'Either "high" (very likely exam question) or "medium".',
          },
          isImportantFlashcard: {
            type: Type.BOOLEAN,
            description:
              'TRUE ONLY for genuinely high-yield, exam-critical concepts, key definitions, core formulas, or frequently tested facts (select roughly 25%-35% of questions; FALSE for ordinary, repetitive, or routine questions). Never mark every question true.',
          },
          importanceReason: {
            type: Type.STRING,
            description:
              'Short 2-5 word reason why this is an important flashcard (e.g. "Core Formula", "Key Definition", "Frequent Exam Fact") when isImportantFlashcard is true, else empty string.',
          },
          conceptTag: {
            type: Type.STRING,
            description: 'Short 1-3 word English topic/concept label for charts and badges.',
          },
          flashcardFront: {
            type: Type.STRING,
            description: 'Short active-recall prompt in the same language as the question.',
          },
          flashcardBack: {
            type: Type.STRING,
            description: 'Concise factual answer in the same language as the question.',
          },
        },
        required: [
          'question',
          'options',
          'correctIndex',
          'explanation',
          'hint',
          'importance',
          'isImportantFlashcard',
          'conceptTag',
          'flashcardFront',
          'flashcardBack',
        ],
      },
    },
  },
  required: ['suggestedTitle', 'detectedSubject', 'summary', 'questions'],
};

const BATCH_FOCUS_ANGLES = [
  'Early / introductory chapters, foundational definitions, prose authors, and core syllabus basics.',
  'Middle chapters, key characters, central themes, core principles, and textbook facts.',
  'Poetry / key literary excerpts, formulas, reactions, processes, and direct textbook quotes.',
  'Grammar / Vyakaran, vocabulary, supplementary chapters, numericals, and application-based traps.',
  'High-yield previous-year board exam questions, match/assertion concepts, dates, works, and comprehensive syllabus coverage.',
  'Remaining untouched chapters, subtle distinctions, special exceptions, and deep conceptual checks.',
];

/**
 * Strips trailing " [Ans: ...]" metadata tags when performing lexical question-text deduplication.
 */
export function stripAnswerTag(text: string): string {
  return text.replace(/\s*\[Ans:[\s\S]*?\]\s*$/i, '').trim();
}

/**
 * Safely parses JSON {"dropIndices":[...]} from the Same-Fact Paraphrase Judge.
 */
export function parseParaphraseJudgeDropIndices(
  rawText: string,
  candidateCount: number
): Set<number> {
  const drop = new Set<number>();
  if (candidateCount <= 0) return drop;
  try {
    const parsed = JSON.parse(extractJsonObject(rawText)) as { dropIndices?: unknown };
    if (Array.isArray(parsed.dropIndices)) {
      for (const item of parsed.dropIndices) {
        const idx = typeof item === 'number' ? item : Number(item);
        if (Number.isInteger(idx) && idx >= 0 && idx < candidateCount) {
          drop.add(idx);
        }
      }
    }
  } catch {
    // Fail-open: never drop valid questions if judge output is malformed
  }
  return drop;
}

const CONCEPT_ANTI_PARAPHRASE_GUIDANCE = [
  `UNIVERSAL CONCEPT-LEVEL NO-PARAPHRASE RULE (APPLIES TO EVERY SUBJECT, CHAPTER & LANGUAGE — NEVER LIMITED TO ONE EXAMPLE):`,
  `- For EVERY subject (Physics, Chemistry, Biology, Math, History, Geography, Polity, Hindi/English Literature, GK), extract the core underlying fact: (Entity/Context + Property/Action -> Exact Answer).`,
  `- NEVER ask the EXACT SAME SINGLE FACT twice in different wording, active/passive phrasing, polite phrasing ("आप किसे पसंद करेंगे", "लोग किसका उपयोग करते हैं"), or Hindi/English synonyms!`,
  `- CROSS-SUBJECT EXAMPLES OF FORBIDDEN PARAPHRASE DUPLICATES (ASK EACH FACT AT MOST ONCE):`,
  `  × Biology: "कोशिका का पावरहाउस किसे कहते हैं?" vs "कोशिका का ऊर्जा गृह कौन सा अंगक है?" (both ask the exact same single fact: Mitochondria).`,
  `  × Chemistry: "साधारण नमक का रासायनिक सूत्र क्या है?" vs "खाने के नमक (सोडियम क्लोराइड) का सूत्र लिखिए?" (both ask the exact same fact: NaCl).`,
  `  × History: "भारत को स्वतंत्रता कब मिली?" vs "हमारा देश किस वर्ष आज़ाद हुआ था?" (both ask the exact same fact: 15 Aug 1947).`,
  `  × Physics: "दाढ़ी बनाने में कौन सा दर्पण प्रयुक्त होता है?" vs "हजामती दर्पण कौन सा है?" vs "हजामत बनाने में लोग किस दर्पण का उपयोग करते हैं?" (synonyms asking the exact same fact: अवतल दर्पण).`,
  `- MUST-KEEP DISTINCT QUESTIONS (NEVER OVER-DELETE GENUINELY DIFFERENT FACTS IN THE SAME CHAPTER):`,
  `  ✓ Biology: "कोशिका का पावरहाउस किसे कहते हैं? (माइटोकॉन्ड्रिया)" AND "माइटोकॉन्ड्रिया में ऊर्जा किस रूप में संचित होती है? (ATP)" AND "कोशिका की आत्मघाती थैली किसे कहते हैं? (लाइसोसोम)" — 3 distinct facts, KEEP ALL!`,
  `  ✓ Physics: "दाढ़ी बनाने में कौन सा दर्पण? (अवतल)" AND "गाड़ी की हेडलाइट/सर्चलाइट में कौन सा दर्पण? (अवतल — different real-world application)" AND "साइड मिरर में कौन सा दर्पण? (उत्तल)" — KEEP ALL!`,
  `  ✓ Chemistry: "साधारण नमक का सूत्र? (NaCl)" AND "धोने के सोडा का सूत्र? (Na₂CO₃·10H₂O)" — KEEP BOTH!`,
].join('\n');

async function extractSingleQuestionBatch(
  input: ExtractionRequestPayload,
  batchCount: number,
  avoidQuestions: string[],
  batchDirective?: string
): Promise<ExtractionResult> {
  const ai = getGeminiClient();
  const isLiveScreenScan = input.sourceType === 'screen';
  const existingSnippet =
    avoidQuestions.length > 0
      ? `\nALREADY-CREATED QUESTIONS IN THIS QUIZ (DO NOT REPEAT OR REPHRASE ANY FACT ALREADY ASKED BELOW — EVEN WITH SYNONYMS):\n- ${avoidQuestions
          .slice(-80)
          .map((q) => q.slice(0, 165))
          .join('\n- ')}`
      : '';

  const compactRule =
    batchCount >= 12
      ? 'Keep each explanation concise (1 crisp factual sentence), each hint under 10 words, and flashcards ultra-short so all requested questions fit completely without truncation.'
      : '';

  const quantityInstruction = isLiveScreenScan
    ? `Generate UP TO ${batchCount} genuinely NEW, factually verified, exam-important multiple-choice questions (4 realistic options each, exactly 1 objectively correct answer) ONLY for facts/concepts visible on this slide that are NOT already covered in the already-created list below. If this slide only repeats facts already asked (or has no clear educational question), you MUST return "questions": [] (empty array). NEVER invent reworded or synonym-swapped versions of an existing question just to reach ${batchCount}!`
    : `Generate EXACTLY ${batchCount} distinct, factually verified, exam-important multiple-choice questions (4 realistic options each, exactly 1 objectively correct answer). Every single question MUST test a genuinely different fact, concept, formula, or application — never rephrase the same fact twice.`;

  const promptText = [
    `You are an expert Indian Board, NCERT, State Board & Competitive Exam question creator.`,
    buildStudentAcademicContext(input.studentClass),
    `Subject context: ${input.subject || 'Auto-detect from content'}.`,
    input.topicHint ? `Session topic: ${input.topicHint}.` : '',
    `LANGUAGE MATCHING RULE (VERY IMPORTANT — DO NOT FORCE A DIFFERENT LANGUAGE):`,
    `1. Detect the EXACT language of the provided study image(s), slide, textbook page, notes, or user request (e.g., English, Hindi Devanagari, Hinglish, Sanskrit, Urdu, Bengali, Marathi, Tamil, Telugu, etc.). If the student asks for a Hindi subject / Hindi Board exam quiz, write all questions, options, explanations, hints, and flashcards in clean Hindi (Devanagari).`,
    `2. Write ALL question texts, all 4 options (A, B, C, D), explanations, hints, flashcardFront, and flashcardBack strictly in THAT EXACT SAME SOURCE/REQUESTED LANGUAGE. Do NOT translate English study material into Hindi, and do NOT translate Hindi material into English!`,
    `3. Write suggestedTitle, detectedSubject, conceptTag, and summary concisely in English for clean UI indexing.`,
    `Analyze the provided study images (lecture slides, whiteboard photos, video frames, textbook diagrams) and/or study notes/topic request.`,
    quantityInstruction,
    CONCEPT_ANTI_PARAPHRASE_GUIDANCE,
    batchDirective ? `BATCH COVERAGE FOCUS: ${batchDirective}` : '',
    compactRule,
    `Prioritize exact textbook facts, poem/prose attributions, definitions, formulas, cause-effect relationships, and commonly tested exam traps.`,
    `FLASHCARD IMPORTANCE SELECTION RULE (STRICT): Mark isImportantFlashcard=true ONLY for the top ~25%-35% genuinely high-yield, exam-critical questions (key formulas, core definitions, major laws/dates/reactions, frequently tested concepts). Set isImportantFlashcard=false for routine or ordinary questions. Never mark all questions true.`,
    existingSnippet,
    input.studyText ? `\nStudent Study Notes / Request:\n"""\n${input.studyText.slice(0, 12000)}\n"""` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (input.images && input.images.length > 0) {
    for (const img of input.images.slice(0, 6)) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      });
    }
  }
  parts.push({ text: promptText });

  const hasImages = Boolean(input.images && input.images.length > 0);
  const timeoutMs = batchCount >= 12 ? BATCH_GENERATE_TIMEOUT_MS : GENERATE_TIMEOUT_MS;
  const schemaConfig = {
    responseMimeType: 'application/json',
    responseSchema: EXTRACTION_RESPONSE_SCHEMA,
  };

  const routingSteps: Array<{
    pool: ModelPoolId;
    filter?: (spec: RegisteredModelSpec) => boolean;
    execute: (spec: RegisteredModelSpec) => Promise<string>;
  }> = [
    {
      pool: 'vision_quiz',
      execute: async (spec) => {
        const config: Record<string, unknown> = { ...schemaConfig };
        if (spec.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
        }
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model: spec.id,
              contents: { parts },
              config,
            }),
            timeoutMs,
            spec.id
          );
          const rawText = (response.text ?? '').trim();
          if (!rawText) throw new Error(`${spec.id} returned an empty extraction response.`);
          return rawText;
        } catch (primaryErr) {
          const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          // If model rejected thinkingConfig or strict schema (400), retry cleanly with basic JSON mode
          if (/thinking|schema|invalid_argument|400/i.test(msg)) {
            const fallbackResponse = await withTimeout(
              ai.models.generateContent({
                model: spec.id,
                contents: { parts },
                config: { responseMimeType: 'application/json' },
              }),
              timeoutMs,
              spec.id
            );
            const fallbackText = (fallbackResponse.text ?? '').trim();
            if (!fallbackText) throw primaryErr;
            return fallbackText;
          }
          throw primaryErr;
        }
      },
    },
  ];

  if (!hasImages && promptText.length < 32000) {
    routingSteps.push({
      pool: 'text_high_quota',
      execute: async (spec) => {
        const jsonPrompt = `${promptText}\n\nReturn ONLY a valid JSON object matching: {"suggestedTitle":"...","detectedSubject":"...","detectedLanguage":"...","summary":"...","questions":[{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"...","hint":"...","importance":"high","conceptTag":"...","flashcardFront":"...","flashcardBack":"..."}]}`;
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: jsonPrompt,
          }),
          timeoutMs,
          spec.id
        );
        const rawText = (response.text ?? '').trim();
        if (!rawText) throw new Error(`${spec.id} returned an empty JSON response.`);
        return rawText;
      },
    });
  }

  const routed = await runAcrossPools(routingSteps);

  let parsed: {
    suggestedTitle?: string;
    detectedSubject?: string;
    detectedLanguage?: string;
    summary?: string;
    questions?: Array<{
      question?: string;
      options?: string[];
      correctIndex?: number;
      explanation?: string;
      hint?: string;
      importance?: string;
      isImportantFlashcard?: boolean;
      importanceReason?: string;
      conceptTag?: string;
      flashcardFront?: string;
      flashcardBack?: string;
    }>;
  };

  try {
    parsed = JSON.parse(extractJsonObject(routed.result));
  } catch {
    throw new Error('Failed to parse structured questions from AI response. Please try again.');
  }

  const labelFallback =
    input.sourceLabel ||
    input.images?.[0]?.label ||
    (input.sourceType === 'notes' ? 'Study Notes' : 'Captured Frame');

  const validQuestions: IncomingQuestionDraft[] = (parsed.questions ?? [])
    .filter((q) => typeof q.question === 'string' && Array.isArray(q.options) && q.options.length >= 4)
    .map((q) => {
      const formattedOptions: [string, string, string, string] = [
        formatMathAndChemistry(String(q.options![0] ?? '').trim()),
        formatMathAndChemistry(String(q.options![1] ?? '').trim()),
        formatMathAndChemistry(String(q.options![2] ?? '').trim()),
        formatMathAndChemistry(String(q.options![3] ?? '').trim()),
      ];
      const safeCorrectIdx = Math.min(3, Math.max(0, Number(q.correctIndex ?? 0)));
      const formattedQuestion = formatMathAndChemistry(String(q.question).trim());
      return {
        question: formattedQuestion,
        options: formattedOptions,
        correctIndex: safeCorrectIdx,
        explanation: formatMathAndChemistry(
          String(q.explanation ?? '').trim() ||
            'Review the core textbook concept to verify the correct option.'
        ),
        hint: formatMathAndChemistry(
          String(q.hint ?? '').trim() || 'Eliminate the clearly inconsistent options first.'
        ),
        importance: q.importance === 'high' ? 'high' : 'medium',
        isImportantFlashcard: typeof q.isImportantFlashcard === 'boolean' ? q.isImportantFlashcard : undefined,
        importanceReason:
          typeof q.importanceReason === 'string' && q.importanceReason.trim()
            ? q.importanceReason.trim().slice(0, 60)
            : undefined,
        conceptTag: String(q.conceptTag ?? input.subject ?? 'Core Concept').trim(),
        sourceLabel: labelFallback,
        sourceType: input.sourceType,
        flashcardFront: formatMathAndChemistry(
          String(q.flashcardFront ?? formattedQuestion).trim()
        ),
        flashcardBack: formatMathAndChemistry(
          String(q.flashcardBack ?? formattedOptions[safeCorrectIdx]).trim()
        ),
      };
    });

  enforceSelectiveFlashcardsOnDrafts(validQuestions);

  return {
    suggestedTitle: String(parsed.suggestedTitle ?? input.topicHint ?? 'Study Session Quiz').trim(),
    detectedSubject: String(parsed.detectedSubject ?? input.subject ?? 'General').trim(),
    detectedLanguage: String(parsed.detectedLanguage ?? 'auto').trim(),
    summary: String(parsed.summary ?? `Extracted ${validQuestions.length} study questions.`).trim(),
    questions: validQuestions,
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
    poolUsed: routed.poolUsed,
    semanticDuplicatesRemoved: 0,
  };
}

export async function extractQuestionsWithGemini(
  input: ExtractionRequestPayload
): Promise<ExtractionResult> {
  const targetCount = Math.min(
    MAX_QUIZ_QUESTIONS_PER_REQUEST,
    Math.max(1, Math.round(input.questionCount ?? 4))
  );
  const existingQuestions = input.existingQuestions ?? [];

  // Fast single-batch path for <= 20 questions
  if (targetCount <= QUIZ_EXTRACTION_BATCH_SIZE) {
    const useLiveSideHelper =
      input.sourceType === 'screen' && Array.isArray(input.images) && input.images.length > 0;

    let primaryMeta: ExtractionResult;
    let mainQuestions: IncomingQuestionDraft[] = [];
    let liveSideQuestions: IncomingQuestionDraft[] = [];
    let liveModelLabel: string | null = null;

    if (useLiveSideHelper) {
      const [mainOutcome, liveOutcome] = await Promise.allSettled([
        extractSingleQuestionBatch(input, targetCount, existingQuestions),
        runLiveApiSlideSideHelper(input, existingQuestions),
      ]);

      if (mainOutcome.status === 'fulfilled') {
        primaryMeta = mainOutcome.value;
        mainQuestions = mainOutcome.value.questions;
        if (liveOutcome.status === 'fulfilled' && liveOutcome.value.questions.length > 0) {
          liveSideQuestions = liveOutcome.value.questions;
          liveModelLabel = liveOutcome.value.modelLabel;
        }
      } else if (liveOutcome.status === 'fulfilled' && liveOutcome.value.questions.length > 0) {
        // Main pool temporarily failed/rate-limited; Unlimited Live API side helper rescues the slide!
        primaryMeta = liveOutcome.value;
        mainQuestions = liveOutcome.value.questions;
      } else {
        throw mainOutcome.reason instanceof Error
          ? mainOutcome.reason
          : new Error('Failed to extract questions from screen slide.');
      }
    } else {
      primaryMeta = await extractSingleQuestionBatch(input, targetCount, existingQuestions);
      mainQuestions = primaryMeta.questions;
    }

    // Step 1: Lexical deduplication across existing quiz questions, Main Pool A, and Live API Side-Helper
    const existingLexicalList = existingQuestions.map((q) => ({ question: stripAnswerTag(q) }));
    const dedupedMain = deduplicateQuestions(existingLexicalList, mainQuestions);
    let dedupedLiveExtras =
      liveSideQuestions.length > 0
        ? deduplicateQuestions(
            [
              ...existingLexicalList,
              ...dedupedMain.map((q) => ({ question: q.question })),
            ],
            liveSideQuestions
          )
        : [];

    let semanticDuplicatesRemoved =
      mainQuestions.length + liveSideQuestions.length - (dedupedMain.length + dedupedLiveExtras.length);

    // Step 2: Pool D semantic embedding deduplication (between Main & Live side-helper, and vs existing quiz)
    if (dedupedLiveExtras.length > 0 && dedupedMain.length > 0) {
      try {
        const crossDedup = await filterSemanticDuplicatesWithEmbeddings(
          dedupedMain.map((q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`),
          dedupedLiveExtras
        );
        semanticDuplicatesRemoved += dedupedLiveExtras.length - crossDedup.filtered.length;
        dedupedLiveExtras = crossDedup.filtered;
      } catch {
        // Keep lexical dedup result cleanly
      }
    }

    let validQuestions = [...dedupedMain, ...dedupedLiveExtras];
    if (existingQuestions.length > 0 && validQuestions.length > 0 && validQuestions.length <= 20) {
      try {
        const dedup = await filterSemanticDuplicatesWithEmbeddings(
          existingQuestions,
          validQuestions
        );
        semanticDuplicatesRemoved += validQuestions.length - dedup.filtered.length;
        validQuestions = dedup.filtered;
      } catch {
        // Fall back silently to lexical deduplication
      }
    }

    // Step 3: Universal Same-Fact AI Paraphrase Judge
    // Run when appending into an existing quiz (to prevent cross-slide duplicates) or large batches;
    // skip on small fresh single-shot extractions so photo/quiz generation replies 2x faster!
    if (
      validQuestions.length > 0 &&
      (existingQuestions.length > 0 || validQuestions.length > 15)
    ) {
      try {
        const judged = await filterConceptParaphrasesWithAi(existingQuestions, validQuestions);
        semanticDuplicatesRemoved += validQuestions.length - judged.filtered.length;
        validQuestions = judged.filtered;
      } catch {
        // Fail-open cleanly if judge is temporarily unavailable
      }
    }

    const usedLiveAssist = dedupedLiveExtras.length > 0 && Boolean(liveModelLabel);

    return {
      ...primaryMeta,
      questions: validQuestions,
      modelLabel: usedLiveAssist
        ? `${primaryMeta.modelLabel} + ${liveModelLabel}`
        : primaryMeta.modelLabel,
      summary: primaryMeta.summary || `Extracted ${validQuestions.length} study questions.`,
      semanticDuplicatesRemoved: Math.max(0, semanticDuplicatesRemoved),
    };
  }

  // Multi-batch chunked generation for large quizzes (e.g., 25, 50, 100, up to 200 questions!)
  const numBatches = Math.ceil(targetCount / QUIZ_EXTRACTION_BATCH_SIZE);
  const batchPlan: Array<{ index: number; count: number; directive: string }> = [];
  let remaining = targetCount;

  for (let i = 0; i < numBatches; i += 1) {
    const count = Math.min(QUIZ_EXTRACTION_BATCH_SIZE, remaining);
    remaining -= count;
    const focusAngle = BATCH_FOCUS_ANGLES[i % BATCH_FOCUS_ANGLES.length];
    batchPlan.push({
      index: i + 1,
      count,
      directive: `Batch ${i + 1} of ${numBatches}: Focus strictly on ${focusAngle} Ensure every question is unique and does not overlap with other sections of the syllabus.`,
    });
  }

  // Execute in controlled parallel waves of 3 batches to stay fast (~15-25s for 100 Qs) without overwhelming RPM
  const CONCURRENCY = 3;
  const batchResults: ExtractionResult[] = [];
  let firstError: unknown = null;

  for (let start = 0; start < batchPlan.length; start += CONCURRENCY) {
    const wave = batchPlan.slice(start, start + CONCURRENCY);
    const waveSettled = await Promise.allSettled(
      wave.map((job) =>
        extractSingleQuestionBatch(input, job.count, existingQuestions, job.directive)
      )
    );
    for (const outcome of waveSettled) {
      if (outcome.status === 'fulfilled') {
        batchResults.push(outcome.value);
      } else if (!firstError) {
        firstError = outcome.reason;
      }
    }
  }

  if (batchResults.length === 0) {
    throw firstError instanceof Error
      ? firstError
      : new Error('Failed to generate questions across all batches. Please try again.');
  }

  const primaryMeta = batchResults[0];
  const allRawQuestions = batchResults.flatMap((r) => r.questions);
  let mergedUnique = deduplicateQuestions(
    existingQuestions.map((q) => ({ question: stripAnswerTag(q) })),
    allRawQuestions
  );

  // Up to 2 top-up batches if deduplication or short batch responses left us below targetCount
  let topUpAttempts = 0;
  while (mergedUnique.length < targetCount && topUpAttempts < 2) {
    topUpAttempts += 1;
    const shortfall = Math.min(QUIZ_EXTRACTION_BATCH_SIZE, targetCount - mergedUnique.length);
    if (shortfall <= 0) break;
    try {
      const avoidList = [
        ...existingQuestions,
        ...mergedUnique.map((q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`),
      ];
      const refill = await extractSingleQuestionBatch(
        input,
        shortfall,
        avoidList,
        `Refill batch ${topUpAttempts}: Generate ${shortfall} brand-new questions covering untouched chapters, subtopics, and exam facts NOT listed in the avoid list.`
      );
      const fresh = deduplicateQuestions(
        avoidList.map((q) => ({ question: stripAnswerTag(q) })),
        refill.questions
      );
      if (fresh.length === 0) break;
      mergedUnique = [...mergedUnique, ...fresh];
    } catch {
      break;
    }
  }

  const finalQuestions = mergedUnique.slice(0, targetCount);

  return {
    suggestedTitle: primaryMeta.suggestedTitle,
    detectedSubject: primaryMeta.detectedSubject,
    detectedLanguage: primaryMeta.detectedLanguage,
    summary: `Generated ${finalQuestions.length} distinct exam-ready questions across ${batchResults.length} syllabus batches.`,
    questions: finalQuestions,
    modelUsed: primaryMeta.modelUsed,
    modelLabel: primaryMeta.modelLabel,
    poolUsed: primaryMeta.poolUsed,
    semanticDuplicatesRemoved: Math.max(0, allRawQuestions.length - mergedUnique.length),
  };
}

// ---------------------------------------------------------------------------
// 5. Pool C (Live API Unlimited RPD) -> Pool B (Gemma 4) -> Pool A ("Full Explain")
// ---------------------------------------------------------------------------

async function runLiveApiTextQuery(
  ai: GoogleGenAI,
  spec: RegisteredModelSpec,
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let sessionRef: { close?: () => void } | null = null;
    const textChunks: string[] = [];
    const transcriptChunks: string[] = [];

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      try {
        sessionRef?.close?.();
      } catch {
        // Ignore close errors
      }
      if (err) {
        reject(err);
        return;
      }
      const combined = (textChunks.join('') || transcriptChunks.join('')).trim();
      if (!combined) {
        reject(new Error(`${spec.id} Live session completed without text output.`));
        return;
      }
      resolve(combined);
    };

    const timeoutTimer = setTimeout(() => {
      const partial = (textChunks.join('') || transcriptChunks.join('')).trim();
      if (partial.length >= 40) {
        finish();
      } else {
        finish(new Error(`${spec.id} Live API timed out after 15s`));
      }
    }, LIVE_SESSION_TIMEOUT_MS);

    const liveConfig: Record<string, unknown> = {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      systemInstruction,
    };
    if (spec.liveExtendedThinking) {
      liveConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MEDIUM };
    }

    ai.live
      .connect({
        model: spec.id,
        config: liveConfig,
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const sc = message.serverContent;
            if (sc?.outputTranscription?.text) {
              transcriptChunks.push(sc.outputTranscription.text);
            }
            for (const part of sc?.modelTurn?.parts ?? []) {
              if (typeof part.text === 'string' && part.text) {
                textChunks.push(part.text);
              }
            }
            if (spec.liveExtendedThinking) {
              if (
                sc?.interactionStatus === InteractionStatus.IDLE &&
                (textChunks.length > 0 || transcriptChunks.length > 0)
              ) {
                finish();
              }
            } else if (sc?.turnComplete) {
              finish();
            }
          },
          onerror: (evt: unknown) => {
            const msg =
              evt && typeof evt === 'object' && 'message' in evt
                ? String((evt as { message?: unknown }).message)
                : 'Live WebSocket error';
            finish(new Error(`${spec.id}: ${msg}`));
          },
          onclose: () => {
            if (!settled) {
              const partial = (textChunks.join('') || transcriptChunks.join('')).trim();
              if (partial.length >= 20) {
                finish();
              } else {
                finish(new Error(`${spec.id} Live session closed before turnComplete.`));
              }
            }
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return;
        }
        sessionRef = session;
        try {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: userPrompt }] }],
            turnComplete: true,
          });
        } catch (sendErr) {
          finish(sendErr instanceof Error ? sendErr : new Error(String(sendErr)));
        }
      })
      .catch((connErr) => {
        finish(connErr instanceof Error ? connErr : new Error(String(connErr)));
      });
  });
}

const LIVE_SLIDE_SIDE_TIMEOUT_MS = 12_000;

/**
 * Sends a single 5-second captured study slide to an Unlimited-RPD Live API model (Pool C)
 * using the canonical sendRealtimeInput({ video }) + sendRealtimeInput({ text }) pattern.
 * Acts purely as a side helper alongside Main Pool A so extra missed MCQs are caught & deduplicated.
 */
async function runLiveApiSlideVisionQuery(
  ai: GoogleGenAI,
  spec: RegisteredModelSpec,
  systemInstruction: string,
  userPrompt: string,
  slideImage: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let sessionRef: { close?: () => void } | null = null;
    const textChunks: string[] = [];
    const transcriptChunks: string[] = [];

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      try {
        sessionRef?.close?.();
      } catch {
        // Ignore close errors
      }
      if (err) {
        reject(err);
        return;
      }
      const combined = (textChunks.join('') || transcriptChunks.join('')).trim();
      if (!combined) {
        reject(new Error(`${spec.id} Live side helper completed without text output.`));
        return;
      }
      resolve(combined);
    };

    const timeoutTimer = setTimeout(() => {
      const partial = (textChunks.join('') || transcriptChunks.join('')).trim();
      if (partial.includes('{') && partial.includes('}')) {
        finish();
      } else {
        finish(new Error(`${spec.id} Live side helper timed out after 12s`));
      }
    }, LIVE_SLIDE_SIDE_TIMEOUT_MS);

    const liveConfig: Record<string, unknown> = {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      systemInstruction,
    };

    ai.live
      .connect({
        model: spec.id,
        config: liveConfig,
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const sc = message.serverContent;
            if (sc?.outputTranscription?.text) {
              transcriptChunks.push(sc.outputTranscription.text);
            }
            for (const part of sc?.modelTurn?.parts ?? []) {
              if (typeof part.text === 'string' && part.text) {
                textChunks.push(part.text);
              }
            }
            if (sc?.turnComplete) {
              finish();
            }
          },
          onerror: (evt: unknown) => {
            const msg =
              evt && typeof evt === 'object' && 'message' in evt
                ? String((evt as { message?: unknown }).message)
                : 'Live WebSocket error';
            finish(new Error(`${spec.id}: ${msg}`));
          },
          onclose: () => {
            if (!settled) {
              const partial = (textChunks.join('') || transcriptChunks.join('')).trim();
              if (partial.includes('{') && partial.includes('}')) {
                finish();
              } else {
                finish(new Error(`${spec.id} Live side helper closed early.`));
              }
            }
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return;
        }
        sessionRef = session;
        try {
          session.sendRealtimeInput({
            video: {
              data: slideImage.data,
              mimeType: slideImage.mimeType || 'image/jpeg',
            },
          });
          session.sendRealtimeInput({ text: userPrompt });
        } catch (sendErr) {
          finish(sendErr instanceof Error ? sendErr : new Error(String(sendErr)));
        }
      })
      .catch((connErr) => {
        finish(connErr instanceof Error ? connErr : new Error(String(connErr)));
      });
  });
}

async function runLiveApiSlideSideHelper(
  input: ExtractionRequestPayload,
  avoidQuestions: string[]
): Promise<ExtractionResult> {
  const rawSlideImage = input.images?.[0];
  if (!rawSlideImage?.data || rawSlideImage.mimeType === 'application/pdf') {
    throw new Error('No raster slide image provided for Live API side helper.');
  }
  const slideImage: {
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    data: string;
    label?: string;
  } = {
    mimeType: rawSlideImage.mimeType,
    data: rawSlideImage.data,
    label: rawSlideImage.label,
  };

  const ai = getGeminiClient();
  const avoidSnippet =
    avoidQuestions.length > 0
      ? `\nALREADY-COVERED QUESTIONS (UNIVERSAL RULE FOR EVERY SUBJECT: NEVER repeat or reword any fact already asked below, even with different phrasing or Hindi/English synonyms):\n${avoidQuestions
          .slice(-40)
          .map((q, i) => `${i + 1}. ${q.slice(0, 150)}`)
          .join('\n')}`
      : '';

  const systemInstruction =
    'You are StudyQuiz AI Side-Helper. Inspect the study slide image and output ONLY a compact valid JSON object with UP TO 2 genuinely NEW exam-ready MCQs visible on the slide that are NOT already covered in the existing list (universal across ALL subjects — never reword or swap synonyms for an already-asked fact). Match the slide language (Hindi Devanagari for Hindi slides, English for English slides). If the slide repeats already-covered concepts or has no new educational fact, return {"questions":[]}.';

  const userPrompt = [
    `Subject hint: ${input.subject || 'General'}`,
    input.studentClass ? `Student class: ${input.studentClass}` : '',
    avoidSnippet,
    'Return ONLY raw JSON: {"suggestedTitle":"...","detectedSubject":"...","questions":[{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"...","hint":"...","importance":"high","conceptTag":"..."}]}',
  ]
    .filter(Boolean)
    .join('\n');

  const routed = await runAcrossPools<string>([
    {
      pool: 'live_unlimited',
      execute: async (spec) =>
        runLiveApiSlideVisionQuery(ai, spec, systemInstruction, userPrompt, slideImage),
    },
  ]);

  let parsed: {
    suggestedTitle?: string;
    detectedSubject?: string;
    questions?: Array<{
      question?: string;
      options?: string[];
      correctIndex?: number;
      explanation?: string;
      hint?: string;
      importance?: string;
      conceptTag?: string;
    }>;
  } = {};

  try {
    parsed = JSON.parse(extractJsonObject(routed.result));
  } catch {
    return {
      suggestedTitle: input.topicHint || 'Live Screen Study',
      detectedSubject: input.subject || 'General',
      detectedLanguage: 'auto',
      summary: 'Live API side helper returned no structured JSON.',
      questions: [],
      modelUsed: routed.modelUsed,
      modelLabel: routed.modelLabel,
      poolUsed: routed.poolUsed,
      semanticDuplicatesRemoved: 0,
    };
  }

  const labelFallback = input.sourceLabel || slideImage.label || 'Live Side-Helper Scan';
  const questions: IncomingQuestionDraft[] = (parsed.questions ?? [])
    .filter(
      (q) =>
        typeof q.question === 'string' &&
        q.question.trim().length >= 8 &&
        Array.isArray(q.options) &&
        q.options.length >= 4
    )
    .slice(0, 3)
    .map((q) => {
      const formattedOptions: [string, string, string, string] = [
        formatMathAndChemistry(String(q.options![0] ?? '').trim()),
        formatMathAndChemistry(String(q.options![1] ?? '').trim()),
        formatMathAndChemistry(String(q.options![2] ?? '').trim()),
        formatMathAndChemistry(String(q.options![3] ?? '').trim()),
      ];
      const safeCorrectIdx = Math.min(3, Math.max(0, Number(q.correctIndex ?? 0)));
      const formattedQuestion = formatMathAndChemistry(String(q.question).trim());
      return {
        question: formattedQuestion,
        options: formattedOptions,
        correctIndex: safeCorrectIdx,
        explanation: formatMathAndChemistry(
          String(q.explanation ?? '').trim() ||
            'Review the highlighted concept from your study slide.'
        ),
        hint: formatMathAndChemistry(
          String(q.hint ?? '').trim() || 'Eliminate the clearly inconsistent options first.'
        ),
        importance: q.importance === 'high' ? 'high' : 'medium',
        conceptTag: String(q.conceptTag ?? input.subject ?? 'Core Concept').trim(),
        sourceLabel: `${labelFallback} · Live Assist`,
        sourceType: input.sourceType,
        flashcardFront: formattedQuestion,
        flashcardBack: formattedOptions[safeCorrectIdx],
      };
    });

  return {
    suggestedTitle: String(parsed.suggestedTitle ?? input.topicHint ?? 'Live Screen Study').trim(),
    detectedSubject: String(parsed.detectedSubject ?? input.subject ?? 'General').trim(),
    detectedLanguage: 'auto',
    summary: `Live API side helper extracted ${questions.length} study question${questions.length === 1 ? '' : 's'}.`,
    questions,
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
    poolUsed: routed.poolUsed,
    semanticDuplicatesRemoved: 0,
  };
}

export interface FullExplainRequestPayload {
  question: string;
  options: string[];
  selectedOptionIndex?: number | null;
  selectedOptionText?: string;
  correctIndex?: number;
  correctOptionText: string;
  subject?: string;
  conceptTag?: string;
  existingExplanation?: string;
  customDoubt?: string;
  studentClass?: string | null;
}

export interface FullExplainResult {
  explanation: string;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
  attemptedModels: string[];
}

export async function explainQuestionFullWithRouter(
  input: FullExplainRequestPayload
): Promise<FullExplainResult> {
  const ai = getGeminiClient();
  const letters = ['A', 'B', 'C', 'D'];
  const formattedOptions = input.options
    .slice(0, 4)
    .map((opt, idx) => `${letters[idx]}. ${opt}`)
    .join('\n');

  const userChoiceLine =
    typeof input.selectedOptionIndex === 'number' &&
    input.selectedOptionIndex >= 0 &&
    input.selectedOptionIndex < input.options.length
      ? `${letters[input.selectedOptionIndex]}. ${input.options[input.selectedOptionIndex]}`
      : input.selectedOptionText?.trim() || 'Skipped (Not Attempted)';

  const correctChoiceLine =
    typeof input.correctIndex === 'number' &&
    input.correctIndex >= 0 &&
    input.correctIndex < input.options.length
      ? `${letters[input.correctIndex]}. ${input.options[input.correctIndex]}`
      : input.correctOptionText;

  const isQuestionHindi = /[\u0900-\u097F]/.test(input.question);
  const systemInstruction = [
    'You are an expert, friendly Indian Board, NCERT & Competitive Exam teacher.',
    buildStudentAcademicContext(input.studentClass),
    'LANGUAGE RULE: Always respond in the EXACT SAME language as the question (or the student’s custom doubt). If the question is in Hindi (Devanagari), explain in clean Hindi (Devanagari). If the question is in English, explain in clear English. If in another language, match that language.',
  ].join('\n');

  const userPrompt = input.customDoubt
    ? [
        'Answer the student’s doubt clearly in the same language as their doubt / question:',
        `Question: ${input.question}`,
        `Options:\n${formattedOptions}`,
        `Marked Correct Answer: ${correctChoiceLine}`,
        input.existingExplanation ? `Brief Explanation: ${input.existingExplanation}` : '',
        `Student Doubt: ${input.customDoubt}`,
        'Give an accurate, verified, step-by-step explanation (including exact textbook/poem/chapter reference if literary).',
      ]
        .filter(Boolean)
        .join('\n')
    : isQuestionHindi
      ? [
          'इस परीक्षा प्रश्न की सटीक, सरल और चरण-दर-चरण व्याख्या शुद्ध हिंदी (देवनागरी लिपि) में लिखें:',
          input.subject ? `विषय: ${input.subject}${input.conceptTag ? ` · टॉपिक: ${input.conceptTag}` : ''}` : '',
          `प्रश्न: ${input.question}`,
          `विकल्प:\n${formattedOptions}`,
          `छात्र का चुना हुआ विकल्प: ${userChoiceLine}`,
          `सही उत्तर: ${correctChoiceLine}`,
          '',
          'कृपया उत्तर को इन 3 स्पष्ट भागों में समझाएँ (और यदि यह किसी पाठ्यपुस्तक की कविता/कहानी की पंक्ति है तो पाठ और लेखक का नाम अवश्य बताएँ):',
          '1. सही उत्तर क्यों सही है (सटीक तथ्य / पाठ संदर्भ व सरल अवधारणा)',
          '2. अन्य विकल्प क्यों गलत हैं (संक्षेप में प्रत्येक गलत विकल्प का कारण)',
          '3. मुख्य सूत्र / अवधारणा / याद रखने की ट्रिक (परीक्षा के लिए उपयोगी)',
        ]
          .filter(Boolean)
          .join('\n')
      : [
          'Write a clear, factually verified, step-by-step explanation in the exact same language as this question:',
          input.subject ? `Subject: ${input.subject}${input.conceptTag ? ` · Topic: ${input.conceptTag}` : ''}` : '',
          `Question: ${input.question}`,
          `Options:\n${formattedOptions}`,
          `Student Selected: ${userChoiceLine}`,
          `Correct Answer: ${correctChoiceLine}`,
          '',
          'Structure the explanation into 3 clear parts (and cite exact textbook chapter/poem/author if it is a literature question):',
          '1. Why the correct answer is right (clear step-by-step concept / textbook fact)',
          '2. Why the other options are incorrect (briefly explain each wrong option)',
          '3. Key formula, rule, or quick memory trick for exams',
        ]
          .filter(Boolean)
          .join('\n');

  const promptFitsGemma = userPrompt.length < 32000;

  const routed = await runAcrossPools<string>([
    // 1. Primary: Pool C (Live API — Unlimited RPD: Gemini 3.8 Live -> 3 Flash Live -> 3.8 Live Extended Thinking)
    {
      pool: 'live_unlimited',
      filter: (spec) => spec.liveTextCapable !== false,
      execute: (spec) => runLiveApiTextQuery(ai, spec, systemInstruction, userPrompt),
    },
    // 2. Fallback 1: Pool B (High-Quota Gemma 4 31B -> Gemma 4 26B — 14.4K RPD)
    ...(promptFitsGemma
      ? [
          {
            pool: 'text_high_quota' as ModelPoolId,
            execute: async (spec: RegisteredModelSpec) => {
              const response = await withTimeout(
                ai.models.generateContent({
                  model: spec.id,
                  contents: `${systemInstruction}\n\n${userPrompt}`,
                }),
                GENERATE_TIMEOUT_MS,
                spec.id
              );
              const text = (response.text ?? '').trim();
              if (!text) throw new Error(`${spec.id} returned empty explanation.`);
              return text;
            },
          },
        ]
      : []),
    // 3. Fallback 2: Pool A (Gemini 3.5 Flash Lite -> 3.1 Flash Lite -> ... -> 4 Hydrogen)
    {
      pool: 'vision_quiz',
      execute: async (spec) => {
        const config: Record<string, unknown> = { systemInstruction };
        if (spec.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
        }
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: userPrompt,
            config,
          }),
          GENERATE_TIMEOUT_MS,
          spec.id
        );
        const text = (response.text ?? '').trim();
        if (!text) throw new Error(`${spec.id} returned empty explanation.`);
        return text;
      },
    },
  ]);

  return {
    explanation: formatMathAndChemistry(routed.result),
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
    poolUsed: routed.poolUsed,
    attemptedModels: routed.attemptedModels,
  };
}

export async function explainQuestionDoubtWithGemini(input: {
  question: string;
  options: string[];
  correctOption: string;
  explanation: string;
  userDoubt: string;
  studentClass?: string | null;
}): Promise<{ answer: string; modelUsed: string; modelLabel: string; poolUsed: ModelPoolId }> {
  const res = await explainQuestionFullWithRouter({
    question: input.question,
    options: input.options,
    correctOptionText: input.correctOption,
    existingExplanation: input.explanation,
    customDoubt: input.userDoubt,
    studentClass: input.studentClass,
  });
  return {
    answer: res.explanation,
    modelUsed: res.modelUsed,
    modelLabel: res.modelLabel,
    poolUsed: res.poolUsed,
  };
}

// ---------------------------------------------------------------------------
// 6. Pool D: Semantic Duplicate Detection & Smart Search (Embeddings)
// ---------------------------------------------------------------------------

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export async function embedTextsWithRouter(
  texts: string[]
): Promise<{ vectors: number[][]; modelUsed: string; modelLabel: string }> {
  const ai = getGeminiClient();
  const cleanTexts = texts.map((t) => t.trim().slice(0, 1200)).filter(Boolean);
  if (cleanTexts.length === 0) {
    return { vectors: [], modelUsed: 'none', modelLabel: 'None' };
  }

  const routed = await runAcrossPools<number[][]>([
    {
      pool: 'embeddings',
      execute: async (spec) => {
        const res = await withTimeout(
          ai.models.embedContent({
            model: spec.id,
            contents: cleanTexts,
          }),
          15_000,
          spec.id
        );
        const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length !== cleanTexts.length || vectors.some((v) => v.length === 0)) {
          throw new Error(`${spec.id} returned incomplete embeddings.`);
        }
        return vectors;
      },
    },
  ]);

  return {
    vectors: routed.result,
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
  };
}

export async function filterSemanticDuplicatesWithEmbeddings(
  existingQuestions: string[],
  incoming: IncomingQuestionDraft[]
): Promise<{ filtered: IncomingQuestionDraft[]; modelUsed: string }> {
  const recentExisting = existingQuestions.slice(-60);
  if (recentExisting.length === 0 || incoming.length === 0) {
    return { filtered: incoming, modelUsed: 'local-text' };
  }

  // Embed question + correct answer together so same-fact paraphrases score high while distinct facts with different answers/applications stay well separated
  const incomingFormatted = incoming.map(
    (q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`
  );
  const allTexts = [...recentExisting, ...incomingFormatted];
  const { vectors, modelUsed } = await embedTextsWithRouter(allTexts);

  const existingVecs = vectors.slice(0, recentExisting.length);
  const incomingVecs = vectors.slice(recentExisting.length);

  const kept: IncomingQuestionDraft[] = [];
  const acceptedVecs = [...existingVecs];

  for (let i = 0; i < incoming.length; i += 1) {
    const vec = incomingVecs[i];
    const isDuplicate = acceptedVecs.some((ev) => cosineSimilarity(ev, vec) >= 0.86);
    if (!isDuplicate) {
      kept.push(incoming[i]);
      acceptedVecs.push(vec);
    }
  }

  return { filtered: kept, modelUsed };
}

/**
 * High-precision Same-Fact Paraphrase Judge for live screen scans.
 * Catches subtle Hindi/English synonym paraphrases (e.g. दाढ़ी बनाने में कौन सा दर्पण vs हजामती दर्पण कौन सा है)
 * while strictly protecting genuinely different questions on the same topic/chapter.
 */
async function filterConceptParaphrasesWithAi(
  existingQuestions: string[],
  candidates: IncomingQuestionDraft[]
): Promise<{ filtered: IncomingQuestionDraft[]; droppedCount: number }> {
  if (candidates.length === 0) {
    return { filtered: [], droppedCount: 0 };
  }
  const ai = getGeminiClient();
  const recentExisting = existingQuestions.slice(-70);
  const existingBlock =
    recentExisting.length > 0
      ? recentExisting.map((q, i) => `E${i + 1}. ${q.slice(0, 170)}`).join('\n')
      : '(none yet — check only for duplicates among the candidates themselves)';
  const candidateBlock = candidates
    .map((q, i) => `C${i}: ${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`)
    .join('\n');

  const judgePrompt = [
    `You are a strict, universal, high-precision exam deduplication reviewer covering ALL subjects (Physics, Chemistry, Biology, Math, History, Geography, Polity, Hindi/English Literature, GK).`,
    `Compare each CANDIDATE (C0..C${candidates.length - 1}) against the EXISTING questions (E1..E${recentExisting.length}) and against earlier candidates (e.g. C1 vs C0).`,
    ``,
    `UNIVERSAL SAME-FACT RULE (APPLY EQUALLY TO EVERY SUBJECT & TOPIC):`,
    `DROP a candidate ONLY IF it tests the EXACT SAME SINGLE FACTUAL POINT as an existing question or an earlier candidate — even if reworded with synonyms, different sentence framing ("लोग किसका उपयोग करते हैं", "आप किसे पसंद करेंगे"), active/passive voice, or Hindi/English phrasing.`,
    `Cross-subject examples of TRUE DUPLICATES to DROP:`,
    `- Biology: "कोशिका का पावरहाउस किसे कहते हैं? [Ans: माइटोकॉन्ड्रिया]" vs "कोशिका का ऊर्जा गृह कौन सा अंगक है? [Ans: माइटोकॉन्ड्रिया]" -> DROP (exact same fact!).`,
    `- Chemistry: "साधारण नमक का रासायनिक सूत्र क्या है? [Ans: NaCl]" vs "खाने के नमक का सूत्र कौन सा है? [Ans: NaCl]" -> DROP (exact same fact!).`,
    `- History: "भारत कब स्वतंत्र हुआ था? [Ans: 15 अगस्त 1947]" vs "हमारे देश को आज़ादी किस तिथि को मिली? [Ans: 15 अगस्त 1947]" -> DROP (exact same fact!).`,
    `- Physics: "दाढ़ी बनाने में कौन सा दर्पण प्रयुक्त होता है? [Ans: अवतल दर्पण]" vs "हजामती दर्पण कौन सा है? [Ans: अवतल दर्पण]" -> DROP (exact same fact!).`,
    ``,
    `STRICT ANTI-OVER-DELETION GUARDRAIL (NEVER DROP GENUINELY DIFFERENT QUESTIONS!):`,
    `- NEVER drop a candidate if it tests a DIFFERENT real-world application, a DIFFERENT property/formula/definition, a DIFFERENT event/organ/compound/author, OR has a DIFFERENT correct answer!`,
    `- Cross-subject examples to KEEP (NOT duplicates):`,
    `  * Biology: "कोशिका का पावरहाउस? [Ans: माइटोकॉन्ड्रिया]" AND "माइटोकॉन्ड्रिया में ऊर्जा किस रूप में संचित होती है? [Ans: ATP]" AND "आत्मघाती थैली? [Ans: लाइसोसोम]" -> KEEP ALL!`,
    `  * Physics: "दाढ़ी बनाने में कौन सा दर्पण? [Ans: अवतल दर्पण]" AND "गाड़ी की हेडलाइट/सर्चलाइट में कौन सा दर्पण? [Ans: अवतल दर्पण]" AND "साइड मिरर में कौन सा दर्पण? [Ans: उत्तल दर्पण]" -> KEEP ALL!`,
    `  * Chemistry: "साधारण नमक का सूत्र? [Ans: NaCl]" AND "बेकिंग सोडा का सूत्र? [Ans: NaHCO₃]" -> KEEP BOTH!`,
    `  * History: "भारत कब आज़ाद हुआ? [Ans: 1947]" AND "भारत का संविधान कब लागू हुआ? [Ans: 1950]" -> KEEP BOTH!`,
    ``,
    `EXISTING QUESTIONS:`,
    existingBlock,
    ``,
    `CANDIDATES TO CHECK:`,
    candidateBlock,
    ``,
    `Return ONLY raw JSON with the zero-based candidate indices to drop: {"dropIndices": [0, 2]} (or {"dropIndices": []} if all candidates test distinct facts).`,
  ].join('\n');

  const routed = await runAcrossPools<string>([
    {
      pool: 'text_high_quota',
      execute: async (spec) => {
        const res = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: judgePrompt,
          }),
          10_000,
          spec.id
        );
        const raw = (res.text ?? '').trim();
        if (!raw) throw new Error(`${spec.id} returned empty paraphrase verdict.`);
        return raw;
      },
    },
    {
      pool: 'vision_quiz',
      execute: async (spec) => {
        const res = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: judgePrompt,
            config: { responseMimeType: 'application/json' },
          }),
          10_000,
          spec.id
        );
        const raw = (res.text ?? '').trim();
        if (!raw) throw new Error(`${spec.id} returned empty paraphrase verdict.`);
        return raw;
      },
    },
  ]);

  const dropIndices = parseParaphraseJudgeDropIndices(routed.result, candidates.length);
  const filtered = candidates.filter((_, idx) => !dropIndices.has(idx));
  return {
    filtered,
    droppedCount: candidates.length - filtered.length,
  };
}

// ---------------------------------------------------------------------------
// 7. Pool E: Optional Hindi Audio Read-Aloud (TTS)
// ---------------------------------------------------------------------------

export async function synthesizeHindiSpeechWithRouter(
  text: string
): Promise<{ audioBase64: string; mimeType: string; modelUsed: string; modelLabel: string }> {
  const ai = getGeminiClient();
  const compactText = text.trim().slice(0, 1400);
  if (!compactText) {
    throw new Error('Text is required for Hindi audio read-aloud.');
  }

  const routed = await runAcrossPools<{ audioBase64: string; mimeType: string }>([
    {
      pool: 'tts_audio',
      execute: async (spec) => {
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: [
              {
                role: 'user',
                parts: [{ text: `Read this Hindi exam explanation clearly and calmly:\n\n${compactText}` }],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
            },
          }),
          GENERATE_TIMEOUT_MS,
          spec.id
        );
        const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inlineData?.data) {
          throw new Error(`${spec.id} did not return audio data.`);
        }
        return {
          audioBase64: inlineData.data,
          mimeType: inlineData.mimeType || 'audio/wav',
        };
      },
    },
  ]);

  return {
    audioBase64: routed.result.audioBase64,
    mimeType: routed.result.mimeType,
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
  };
}

// ---------------------------------------------------------------------------
// 8. Full Gemini-Style AI Chatbot Router (Doubts, Photos & Quiz Generation)
// ---------------------------------------------------------------------------

export interface AiChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface StudyAiChatInput {
  messages: AiChatHistoryTurn[];
  images?: StudyImageInput[];
  forceQuiz?: boolean;
  questionCount?: number;
  userName?: string | null;
  studentClass?: string | null;
}

export interface StudyAiChatResult {
  mode: 'chat' | 'quiz';
  reply: string;
  extracted?: ExtractionResult;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
}

function detectQuizCreationIntent(latestText: string, forceQuiz?: boolean): {
  wantsQuiz: boolean;
  requestedCount: number;
} {
  const countBeforeLabel = latestText.match(
    /\b(\d{1,3})\s*[-]?\s*(?:questions?|qs|mcqs?|प्रश्न|प्रश्नों|सवाल|सवालों|sawal(?:on|o)?|prashn(?:o|on)?|ka\s+(?:ek\s+)?(?:quiz|test|mcq)|quiz|test)\b/i
  );
  const countAfterLabel = latestText.match(
    /\b(?:quiz|test|mcq|mcqs|questions?)\s*(?:of|with|me|mein|m|ke|ka|:)?\s*(\d{1,3})\b/i
  );
  const rawNumber = countBeforeLabel?.[1] ?? countAfterLabel?.[1];
  const parsedNumber = rawNumber ? Number(rawNumber) : null;
  const requestedCount =
    parsedNumber !== null && Number.isFinite(parsedNumber) && parsedNumber >= 1
      ? Math.min(MAX_QUIZ_QUESTIONS_PER_REQUEST, Math.max(1, Math.round(parsedNumber)))
      : 5;

  if (forceQuiz) {
    return { wantsQuiz: true, requestedCount };
  }

  const normalized = latestText.toLowerCase();

  // Never hijack meta-questions or capability questions into quiz generation
  const metaQuestionPatterns = [
    /\b(kya\s+tum|kya\s+aap|can\s+you|could\s+you|are\s+you\s+able|do\s+you\s+have)\b[\s\S]{0,60}\b(sakte|sakti|sakoge|limit|more\s+than|zyada|jyada|max|maximum|only|sirf)\b/i,
    /\b(nahi|nhi|nai|cannot|can't|cant|unable)\s+(bana|create|generate|make|de)\s*(sakte|sakti|pa|pate|rahe)?\b/i,
    /\b(why|kyu|kyon|kyunki|kaise|kitne|how\s+many)\b[\s\S]{0,50}\b(sirf|only|just|limit|diya|diye|banaya|banaye|sakte|questions?|quiz)\b/i,
    /(क्या\s+तुम|क्या\s+आप|क्यों|कितने)[\s\S]{0,40}(सकते|लिमिट|सिर्फ|दिया|बनाया|बनाए)/i,
  ];
  if (metaQuestionPatterns.some((rx) => rx.test(normalized) || rx.test(latestText))) {
    return { wantsQuiz: false, requestedCount };
  }

  const quizPatterns = [
    /\b(create|make|generate|build|prepare|give|ban[ao]|banao|banwa|taiyar)\b[\s\S]{0,50}\b(quiz|mcq|mcqs|test|mock test|practice test|questions?)\b/i,
    /\b(quiz|mcq|mcqs|test)\b[\s\S]{0,40}\b(ban[ao]|banao|banwa|create|generate|make|on|par|ke|ka|ki|for|from)\b/i,
    /(क्विज़|क्विज|टेस्ट|प्रश्न|प्रश्नों|सवाल|सवालों|एमसीक्यू)[\s\S]{0,30}(बनाओ|बनाइए|बनाना|बना\s*दो|तैयार\s*करो|दीजिए|दो)/i,
    /\bquiz\s+(?:on|about|for|from|of)\b/i,
  ];

  const wantsQuiz = quizPatterns.some((rx) => rx.test(normalized) || rx.test(latestText));
  return { wantsQuiz, requestedCount };
}

function buildStructuredMultiTurnContents(
  messages: AiChatHistoryTurn[],
  images?: StudyImageInput[]
): Array<{
  role: 'user' | 'model';
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
}> {
  const turns: Array<{
    role: 'user' | 'model';
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  }> = [];

  for (const m of messages) {
    const geminiRole: 'user' | 'model' = m.role === 'user' ? 'user' : 'model';
    const text = m.text.trim();
    if (!text) continue;

    // Gemini multi-turn conversations must begin with a user turn
    if (turns.length === 0 && geminiRole !== 'user') continue;

    const lastTurn = turns[turns.length - 1];
    if (lastTurn && lastTurn.role === geminiRole) {
      const lastPart = lastTurn.parts[lastTurn.parts.length - 1];
      if (lastPart && 'text' in lastPart) {
        lastPart.text = `${lastPart.text}\n\n${text}`;
      } else {
        lastTurn.parts.push({ text });
      }
    } else {
      turns.push({ role: geminiRole, parts: [{ text }] });
    }
  }

  const imageParts = (images ?? []).slice(0, 4).map((img) => ({
    inlineData: {
      mimeType: img.mimeType,
      data: img.data,
    },
  }));

  if (turns.length === 0 || turns[turns.length - 1].role !== 'user') {
    turns.push({
      role: 'user',
      parts: [
        ...imageParts,
        { text: 'Please analyze the attached image(s) and explain clearly.' },
      ],
    });
  } else if (imageParts.length > 0) {
    turns[turns.length - 1].parts = [...imageParts, ...turns[turns.length - 1].parts];
  }

  return turns;
}

export async function chatWithStudyAiRouter(input: StudyAiChatInput): Promise<StudyAiChatResult> {
  const ai = getGeminiClient();
  const cleanMessages = input.messages
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .slice(-14);
  const latestUserMessage = [...cleanMessages].reverse().find((m) => m.role === 'user');
  const latestText = latestUserMessage?.text.trim() ?? '';
  const hasImages = Boolean(input.images && input.images.length > 0);

  if (!latestText && !hasImages) {
    throw new Error('Please type a message or attach a photo to chat with StudyQuiz AI.');
  }

  const { wantsQuiz, requestedCount } = detectQuizCreationIntent(latestText, input.forceQuiz);
  const effectiveCount =
    typeof input.questionCount === 'number' && Number.isFinite(input.questionCount)
      ? Math.min(MAX_QUIZ_QUESTIONS_PER_REQUEST, Math.max(1, Math.round(input.questionCount)))
      : requestedCount;

  // Path 1: Student asked AI to create a quiz (supports any size from 1 up to 200 questions via chunked batching!)
  if (wantsQuiz) {
    const contextSummary = cleanMessages
      .slice(-4)
      .map((m) => `${m.role === 'user' ? 'Student' : 'AI'}: ${m.text}`)
      .join('\n');

    const extracted = await extractQuestionsWithGemini({
      subject: 'General',
      topicHint: latestText.slice(0, 100) || 'AI Chat Study Quiz',
      sourceType: hasImages ? 'photo' : 'notes',
      sourceLabel: hasImages ? 'AI Chat Photo' : 'StudyQuiz AI Chat',
      studentClass: input.studentClass,
      studyText: `Student quiz request:\n${latestText || 'Create exam-focused MCQs from the attached study image(s) in the exact same language as the image.'}\n\nRecent chat context:\n${contextSummary}\n\nIMPORTANT: Generate ${effectiveCount} high-quality, factually accurate multiple-choice questions on the requested subject/class/board/topic in the EXACT language of the source image/request (for example, write all questions and options in Hindi Devanagari when asked for Hindi subject or Bihar Board Hindi!).`,
      images: input.images,
      questionCount: effectiveCount,
    });

    const isHindiPrompt = /[\u0900-\u097F]/.test(latestText);
    const reply = isHindiPrompt
      ? `मैंने "${extracted.suggestedTitle}" (${extracted.detectedSubject}) विषय पर ${extracted.questions.length} प्रश्नों का क्विज़ तैयार कर दिया है और इसे आपके My Quizzes तथा Others' Quizzes में सेव कर दिया है। आप नीचे "Start CBT Quiz" बटन दबाकर अभी अभ्यास शुरू कर सकते हैं!`
      : `I've created a ${extracted.questions.length}-question quiz on "${extracted.suggestedTitle}" (${extracted.detectedSubject}) and saved it to your My Quizzes library (and shared it for Others' Quizzes). Tap "Start CBT Quiz" below to begin right away!`;

    return {
      mode: 'quiz',
      reply,
      extracted,
      modelUsed: extracted.modelUsed,
      modelLabel: extracted.modelLabel,
      poolUsed: extracted.poolUsed,
    };
  }

  // Path 2: Normal full-featured AI Chatbot (Strongest Gemini Flash models first + true multi-turn history!)
  const studentLabel = input.userName?.trim() || 'Student';
  const systemInstruction = [
    `You are StudyQuiz AI, a smart, accurate, warm AI assistant inside the StudyQuiz AI app helping ${studentLabel}.`,
    buildStudentAcademicContext(input.studentClass),
    'You behave like a full-featured AI assistant (similar to the Gemini mobile app): answer any study doubt, solve MCQs accurately with exact textbook/chapter/author citations when applicable, solve math/physics/chemistry/biology problems from text or uploaded photos, write concise revision notes, or help with general questions.',
    'APP CAPABILITY FACTS (ANSWER TRUTHFULLY IF ASKED): You CAN create quizzes of ANY size up to 200 questions (e.g., 5, 10, 25, 50, or 100 questions) in a single saved CBT quiz using automatic multi-batch generation, and save them directly to My Quizzes and Others\' Quizzes. Never claim you are limited to only 5 questions.',
    'CONVERSATION RULE (CRITICAL): Always directly answer the user\'s LATEST question naturally in the SAME language/style they used (English, Hindi Devanagari, or Hinglish). NEVER simply repeat or translate your previous assistant message.',
    'If the student uploads a photo of a textbook page, diagram, or handwritten question, read it carefully and answer directly.',
    'CRITICAL ACCURACY CHECK: When given an MCQ or a poetic/literary line (like Hindi or English textbook poems/chapters), carefully check whether it comes from an NCERT or State Board textbook chapter (e.g. Bihar Board Godhuli, CBSE Kshitij/Kritika/Sparsh, UP Board, etc.) BEFORE answering. Never misclassify a textbook poem line as a generic proverb/idiom and never guess a wrong option with false confidence.',
  ].join('\n');

  const multiTurnContents = buildStructuredMultiTurnContents(cleanMessages, input.images);

  const routingSteps: Array<{
    pool: ModelPoolId;
    priorityIds?: string[];
    execute: (spec: RegisteredModelSpec) => Promise<string>;
  }> = [
    // Priority 1: Smartest flagship free-tier Gemini Flash models first (Gemini 3.8 Flash -> 3.6 -> 3 -> 2.5 -> 4 Hydrogen -> Flash Lite)
    {
      pool: 'vision_quiz',
      priorityIds: CHAT_PREFERRED_MODEL_IDS,
      execute: async (spec) => {
        const config: Record<string, unknown> = { systemInstruction };
        if (spec.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
        }
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: multiTurnContents,
            config,
          }),
          CHAT_TIMEOUT_MS,
          spec.id
        );
        const text = (response.text ?? '').trim();
        if (!text) throw new Error(`${spec.id} returned an empty chat reply.`);
        return text;
      },
    },
  ];

  // Priority 2 (Last-Resort Fallback ONLY when all Gemini Flash models are cooling down & request is compact text-only)
  const approxTextLength = cleanMessages.reduce((acc, m) => acc + m.text.length, 0);
  if (!hasImages && approxTextLength < 20000) {
    routingSteps.push({
      pool: 'text_high_quota',
      execute: async (spec) => {
        const gemmaContents = multiTurnContents.map((turn, idx) =>
          idx === 0
            ? {
                role: turn.role,
                parts: [{ text: `${systemInstruction}\n\n${(turn.parts[0] as { text?: string })?.text ?? ''}` }],
              }
            : turn
        );
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: gemmaContents,
          }),
          CHAT_TIMEOUT_MS,
          spec.id
        );
        const text = (response.text ?? '').trim();
        if (!text) throw new Error(`${spec.id} returned an empty chat reply.`);
        return text;
      },
    });
  }

  const routed = await runAcrossPools<string>(routingSteps);

  return {
    mode: 'chat',
    reply: formatMathAndChemistry(routed.result),
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
    poolUsed: routed.poolUsed,
  };
}

// ---------------------------------------------------------------------------
// 7. AI-Based Important Flashcard Selection & Structured Quiz Generation
// ---------------------------------------------------------------------------

/**
 * Ensures flashcard importance selection stays genuinely selective (never dumps
 * all 50 questions of a quiz into Flashcards). For larger sets, caps selection
 * to ~35% (min 1 for tiny sets, ~14-18 max for a 50-question quiz) while
 * preferring formulas, key definitions, and high-importance distinct concepts.
 */
function enforceSelectiveFlashcardsOnDrafts(drafts: IncomingQuestionDraft[]): void {
  const n = drafts.length;
  if (n === 0) return;

  const targetMax =
    n <= 2 ? 1 : n <= 5 ? 2 : Math.max(2, Math.min(20, Math.round(n * 0.35)));
  const targetMin = n <= 2 ? 1 : Math.max(1, Math.round(n * 0.2));

  const scoreDraft = (q: IncomingQuestionDraft): number => {
    let score = 0;
    if (q.isImportantFlashcard === true) score += 4;
    if (q.importance === 'high') score += 3;
    const text = `${q.question} ${q.flashcardFront} ${q.flashcardBack} ${q.explanation}`;
    if (/[=θ²³√μ·π→]|सूत्र|formula|law|theorem|principle|equation/i.test(text)) score += 2.5;
    if (/defin|परिभाषा|si unit|मात्रक|called|कहा जाता|discovered|invented/i.test(text)) score += 1.5;
    if (q.importanceReason && q.importanceReason.length > 2) score += 1;
    return score;
  };

  const currentlyTrue = drafts.filter((q) => q.isImportantFlashcard === true).length;

  // If AI already selected a reasonable selective subset within [targetMin, targetMax], keep it cleanly
  if (currentlyTrue >= targetMin && currentlyTrue <= targetMax) {
    for (const d of drafts) {
      if (d.isImportantFlashcard !== true) {
        d.isImportantFlashcard = false;
      }
    }
    return;
  }

  // Otherwise rank by importance score while diversifying across conceptTags
  const ranked = drafts
    .map((q, idx) => ({ idx, q, score: scoreDraft(q) }))
    .sort((a, b) => b.score - a.score);

  const selected = new Set<number>();
  const usedTags = new Set<string>();
  const desiredCount = Math.min(targetMax, Math.max(targetMin, Math.round(n * 0.3)));

  // First pass: pick highest-scoring questions with distinct concept tags
  for (const item of ranked) {
    if (selected.size >= desiredCount) break;
    const tagKey = item.q.conceptTag.toLowerCase().trim();
    if (!usedTags.has(tagKey) || selected.size < targetMin) {
      selected.add(item.idx);
      usedTags.add(tagKey);
    }
  }
  // Second pass: fill up to desiredCount if needed
  for (const item of ranked) {
    if (selected.size >= desiredCount) break;
    selected.add(item.idx);
  }

  for (let i = 0; i < drafts.length; i += 1) {
    drafts[i].isImportantFlashcard = selected.has(i);
    if (drafts[i].isImportantFlashcard && !drafts[i].importanceReason) {
      drafts[i].importanceReason =
        drafts[i].importance === 'high' ? 'High-Yield Exam Concept' : 'Core Concept';
    }
  }
}

export interface FlashcardCandidateInput {
  id: string;
  question: string;
  answer: string;
  conceptTag?: string;
  importance?: string;
  explanation?: string;
}

export interface FlashcardCurationResult {
  importantIds: string[];
  reasonsById: Record<string, string>;
  totalEvaluated: number;
  modelUsed: string;
  modelLabel: string;
}

/**
 * Evaluates a quiz's questions with Gemini AI and selects ONLY the genuinely
 * conceptually important, high-yield, non-duplicate questions for Flashcards.
 * Never returns all 50 questions from a 50-question quiz!
 */
export async function curateImportantFlashcardsWithGemini(input: {
  quizTitle?: string;
  subject?: string;
  questions: FlashcardCandidateInput[];
}): Promise<FlashcardCurationResult> {
  const cleanQuestions = input.questions
    .filter((q) => q && typeof q.id === 'string' && typeof q.question === 'string')
    .slice(0, 120);

  if (cleanQuestions.length === 0) {
    return {
      importantIds: [],
      reasonsById: {},
      totalEvaluated: 0,
      modelUsed: 'none',
      modelLabel: 'None',
    };
  }

  const n = cleanQuestions.length;
  const maxSelect =
    n <= 2 ? 1 : n <= 5 ? 2 : Math.max(2, Math.min(20, Math.round(n * 0.32)));
  const minSelect = n <= 2 ? 1 : Math.max(1, Math.min(maxSelect, Math.round(n * 0.2)));

  const ai = getGeminiClient();
  const compactList = cleanQuestions
    .map(
      (q, i) =>
        `${i}. [id=${q.id}] (${q.conceptTag || 'General'}, ${q.importance || 'medium'}) Q: ${q.question.slice(
          0,
          170
        )} | Ans: ${q.answer.slice(0, 90)}`
    )
    .join('\n');

  const prompt = [
    `You are an expert exam-prep editor curating a "High-Yield Important Flashcards" deck for Indian school & competitive exams.`,
    `Quiz: "${input.quizTitle || 'Study Quiz'}" · Subject: "${input.subject || 'General'}"`,
    `Total questions provided: ${n}.`,
    `STRICT SELECTION CRITERIA:`,
    `1. Select ONLY between ${minSelect} and ${maxSelect} genuinely most important questions (NEVER select all questions!).`,
    `2. Prioritize: frequently tested exam concepts, core definitions, key formulas/equations/SI units, critical laws/theorems/reactions, and high-value facts.`,
    `3. EXCLUDE ordinary, routine, overly trivial, or repetitive questions. Avoid picking two questions that test the same concept.`,
    `4. Return ONLY valid JSON matching: {"selected":[{"id":"exact-id-from-list","reason":"Short 2-4 word reason like Core Formula or Key Definition"}]}`,
    `\nQUESTIONS LIST:\n${compactList}`,
  ].join('\n');

  const schema = {
    type: Type.OBJECT,
    properties: {
      selected: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            reason: { type: Type.STRING },
          },
          required: ['id', 'reason'],
        },
      },
    },
    required: ['selected'],
  };

  const routed = await runAcrossPools<string>([
    {
      pool: 'vision_quiz',
      execute: async (spec) => {
        const config: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: schema,
        };
        if (spec.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
        }
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: prompt,
            config,
          }),
          GENERATE_TIMEOUT_MS,
          spec.id
        );
        const text = (response.text ?? '').trim();
        if (!text) throw new Error(`${spec.id} returned empty curation response.`);
        return text;
      },
    },
    {
      pool: 'text_high_quota',
      execute: async (spec) => {
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: prompt,
          }),
          GENERATE_TIMEOUT_MS,
          spec.id
        );
        const text = (response.text ?? '').trim();
        if (!text) throw new Error(`${spec.id} returned empty curation response.`);
        return text;
      },
    },
  ]);

  const validIdSet = new Set(cleanQuestions.map((q) => q.id));
  const importantIds: string[] = [];
  const reasonsById: Record<string, string> = {};

  try {
    const parsed = JSON.parse(extractJsonObject(routed.result)) as {
      selected?: Array<{ id?: string; reason?: string }>;
    };
    for (const item of parsed.selected ?? []) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || !validIdSet.has(id) || importantIds.includes(id)) continue;
      importantIds.push(id);
      reasonsById[id] =
        typeof item.reason === 'string' && item.reason.trim()
          ? item.reason.trim().slice(0, 60)
          : 'High-Yield Concept';
      if (importantIds.length >= maxSelect) break;
    }
  } catch {
    // Fallback below if malformed JSON
  }

  // Ensure at least minSelect cards are chosen if AI returned too few
  if (importantIds.length < minSelect) {
    const picked = new Set(importantIds);
    const rankedFallback = [...cleanQuestions].sort((a, b) => {
      const score = (x: FlashcardCandidateInput) =>
        (x.importance === 'high' ? 3 : 1) +
        (/[=θ²³√μ·π→]|formula|सूत्र|law|theorem|definition/i.test(`${x.question} ${x.answer}`)
          ? 2
          : 0);
      return score(b) - score(a);
    });
    for (const q of rankedFallback) {
      if (importantIds.length >= minSelect) break;
      if (!picked.has(q.id)) {
        picked.add(q.id);
        importantIds.push(q.id);
        reasonsById[q.id] = q.importance === 'high' ? 'Exam Important' : 'Core Concept';
      }
    }
  }

  return {
    importantIds,
    reasonsById,
    totalEvaluated: cleanQuestions.length,
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
  };
}

/**
 * Structured AI Quiz Generator for the redesigned "Start Studying -> Create a Quiz" flow.
 * Handles predefined & custom ("Other") subjects, classes, chapters (including "All Chapters"),
 * and custom question counts with deduplication and selective important flashcard curation.
 */
export async function generateStructuredQuizWithGemini(input: {
  subject: string;
  studentClass: string;
  chapter: string;
  questionCount: number;
  availableChapters?: string[];
  languageHint?: string;
}): Promise<ExtractionResult> {
  const cleanSubject = input.subject.trim() || 'General Knowledge';
  const cleanClass = input.studentClass.trim() || 'Class 10';
  const cleanChapter = input.chapter.trim() || 'All Chapters';
  const count = Math.min(100, Math.max(1, Math.round(input.questionCount || 10)));
  const isAllChapters = /^all\s+chapters?$/i.test(cleanChapter);

  const cleanLanguage = (input.languageHint || '').trim();
  const isHindiSubject =
    /^hindi$/i.test(cleanSubject) || /[\u0900-\u097F]/.test(`${cleanSubject} ${cleanChapter}`);
  const effectiveLanguage = cleanLanguage || (isHindiSubject ? 'Hindi' : 'English');

  const chapterScopeLine = isAllChapters
    ? `Scope: ALL CHAPTERS of ${cleanSubject} for ${cleanClass}.${
        input.availableChapters && input.availableChapters.length > 0
          ? ` Spread questions evenly across these syllabus chapters: ${input.availableChapters
              .filter((c) => c !== 'All Chapters' && c !== 'Other')
              .slice(0, 16)
              .join(', ')}.`
          : ' Spread questions evenly across all major chapters of the full syllabus.'
      }`
    : `Scope: Focus strictly on the chapter/topic "${cleanChapter}" of ${cleanSubject} (${cleanClass}).`;

  const languageDirective = /^hindi$/i.test(effectiveLanguage)
    ? 'Language (STRICT): Write ALL questions, all 4 options, explanations, hints, and flashcards strictly in natural, exam-grade Hindi (Devanagari script — हिन्दी). Keep scientific symbols/formulas standard (e.g. H₂O, F = ma).'
    : /^hinglish$/i.test(effectiveLanguage)
      ? 'Language (STRICT): Write ALL questions, all 4 options, explanations, hints, and flashcards in natural, easy-to-read Hinglish (Hindi written in Roman/English letters with standard English subject terms).'
      : /^english$/i.test(effectiveLanguage)
        ? 'Language (STRICT): Write ALL questions, all 4 options, explanations, hints, and flashcards strictly in clear, exam-grade English.'
        : `Language (STRICT): Write ALL questions, all 4 options, explanations, hints, and flashcards strictly in natural, accurate ${effectiveLanguage} (using its standard script and exam terminology).`;

  const studyText = [
    `Generate a ${count}-question exam-ready multiple-choice quiz.`,
    `Subject: ${cleanSubject}`,
    `Class / Level: ${cleanClass}`,
    chapterScopeLine,
    languageDirective,
    `Difficulty & Style: Match the exact academic level of ${cleanClass}. Include conceptual, formula/application, and important exam questions. Zero duplicate or paraphrased questions.`,
    `Provide objectively verified correct answers and crisp 1-2 sentence explanations for every question.`,
  ].join('\n');

  const result = await extractQuestionsWithGemini({
    subject: cleanSubject,
    topicHint: isAllChapters
      ? `${cleanSubject} · ${cleanClass} (All Chapters)`
      : `${cleanChapter} · ${cleanClass}`,
    sourceType: 'notes',
    sourceLabel: `${cleanClass} · ${cleanSubject} · ${cleanChapter}`,
    studyText,
    questionCount: count,
    studentClass: cleanClass,
  });

  // Ensure selective flashcard tagging across the merged multi-batch quiz as well
  enforceSelectiveFlashcardsOnDrafts(result.questions);

  const fallbackTitle = isAllChapters
    ? `${cleanSubject} (${cleanClass}) – Full Syllabus`
    : `${cleanChapter} (${cleanClass})`;

  return {
    ...result,
    suggestedTitle: fallbackTitle.slice(0, 110),
    detectedSubject: cleanSubject,
    detectedLanguage: effectiveLanguage,
  };
}


