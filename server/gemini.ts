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
  ChapterAiContext,
  ModelPoolId,
  SourceType,
} from '../src/types.ts';
import { getAppSettings, type IncomingQuestionDraft } from './store.ts';
import { deduplicateQuestions } from '../src/utils/quizLogic.ts';
import { formatMathAndChemistry } from '../src/utils/mathChemistryFormat.ts';
import {
  buildAntiRepetitionBlock,
  detectWebAndExamIntent,
  extractVerifiedWebSourcesFromResponse,
  pickPredictionVariationAngle,
  type QuizExamMode,
  type VerifiedWebSource,
} from '../src/utils/examIntelligence.ts';
import { fetchLegalLiveWebContext } from './webSearch.ts';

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
  // POOL A: VISION & QUIZ EXTRACTION (Active high-quota Gemini 3.5 / 3.1 / 3 / 4 models FIRST!)
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · 500 RPD',
    role: 'Primary ultra-fast & reliable vision/PDF/quiz model',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · 500 RPD',
    role: 'High-quota fast backup extractor',
    supportsJsonSchema: true,
    thinkingLevel: ThinkingLevel.MINIMAL,
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash',
    pool: 'vision_quiz',
    quotaLabel: '10 RPM · 250K TPM · Preview',
    role: 'Balanced high-accuracy vision & quiz model',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'High-accuracy reasoning & diagrams',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'Deep reasoning & complex exam predictor',
    supportsJsonSchema: true,
    thinkingLevel: ThinkingLevel.LOW,
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    pool: 'vision_quiz',
    quotaLabel: '5 RPM · 250K TPM · 20 RPD',
    role: 'High-accuracy / complex diagrams backup',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-3.1-flash-lite-preview',
    label: 'Gemini 3.1 Flash Lite Preview',
    pool: 'vision_quiz',
    quotaLabel: '15 RPM · 250K TPM · Preview',
    role: 'Fast Gemini 3.1 preview backup',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    pool: 'vision_quiz',
    quotaLabel: 'Legacy GA Backup',
    role: 'Legacy key fallback model',
    supportsJsonSchema: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash Lite',
    pool: 'vision_quiz',
    quotaLabel: 'Legacy High-Quota Backup',
    role: 'Legacy key fast fallback',
    supportsJsonSchema: true,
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
const CHAT_TIMEOUT_MS = 13_000;
const CHAT_HEDGE_DELAY_MS = 2_200;
const GENERATE_TIMEOUT_MS = 35_000;
const BATCH_GENERATE_TIMEOUT_MS = 55_000;
const LIVE_SESSION_TIMEOUT_MS = 15_000;
const MAX_QUIZ_QUESTIONS_PER_REQUEST = 200;
const QUIZ_EXTRACTION_BATCH_SIZE = 20;

// Fast sub-2s multi-model order for quick questions, definitions & everyday chat
const CHAT_FAST_MODEL_IDS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.8-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];

// High-accuracy multi-model order for screen images, diagrams, math/science & board exam MCQs
const CHAT_PREFERRED_MODEL_IDS = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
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

export function getGeminiClient(): GoogleGenAI {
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

/**
 * Staggered Multi-Model Hedged Race:
 * Starts the top model immediately; if it finishes fast (<2.2s), zero extra calls are made.
 * If it is slow or congested, automatically launches backup models in parallel every 2.2s
 * (up to 3 concurrent racers) and returns the FIRST valid high-quality answer immediately.
 * If a model errors quickly (404/429/503), the next model in the multi-model queue starts instantly.
 */
async function runHedgedAcrossPools<T>(
  steps: Array<{
    pool: ModelPoolId;
    filter?: (spec: RegisteredModelSpec) => boolean;
    priorityIds?: string[];
    execute: (spec: RegisteredModelSpec) => Promise<T>;
  }>,
  hedgeDelayMs = CHAT_HEDGE_DELAY_MS,
  maxConcurrent = 3
): Promise<RoutedExecutionResult<T>> {
  const queue: Array<{
    pool: ModelPoolId;
    spec: RegisteredModelSpec;
    execute: (spec: RegisteredModelSpec) => Promise<T>;
  }> = [];

  for (const step of steps) {
    const candidates = orderEligibleModels(step.pool, step.filter, step.priorityIds);
    for (const spec of candidates) {
      queue.push({ pool: step.pool, spec, execute: step.execute });
    }
  }

  if (queue.length === 0) {
    throw new Error(
      'No AI models are enabled in the active router pools. Enable at least one model in Settings -> AI Model Configuration.'
    );
  }

  return new Promise<RoutedExecutionResult<T>>((resolve, reject) => {
    const attemptedModels: string[] = [];
    let nextIndex = 0;
    let inFlight = 0;
    let settled = false;
    let lastError: unknown = null;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

    const clearHedgeTimer = () => {
      if (hedgeTimer !== null) {
        clearTimeout(hedgeTimer);
        hedgeTimer = null;
      }
    };

    const scheduleNextHedge = () => {
      clearHedgeTimer();
      if (settled || nextIndex >= queue.length || inFlight >= maxConcurrent) return;
      hedgeTimer = setTimeout(() => {
        hedgeTimer = null;
        if (!settled && inFlight < maxConcurrent && nextIndex < queue.length) {
          launchNext();
        }
      }, hedgeDelayMs);
    };

    const launchNext = () => {
      if (settled || nextIndex >= queue.length) return;
      const item = queue[nextIndex++];
      inFlight += 1;
      attemptedModels.push(item.spec.id);
      scheduleNextHedge();

      item
        .execute(item.spec)
        .then((result) => {
          inFlight -= 1;
          modelCooldowns.delete(item.spec.id);
          if (settled) return;
          settled = true;
          clearHedgeTimer();
          resolve({
            result,
            modelUsed: item.spec.id,
            modelLabel: item.spec.label,
            poolUsed: item.pool,
            attemptedModels: [...attemptedModels],
          });
        })
        .catch((err) => {
          inFlight -= 1;
          lastError = err;
          if (settled) return;

          if (isFatalAuthError(err)) {
            settled = true;
            clearHedgeTimer();
            reject(err);
            return;
          }

          const reason = err instanceof Error ? err.message : String(err);
          markModelCooldown(item.spec.id, reason);

          if (nextIndex < queue.length && inFlight < maxConcurrent) {
            // Immediate failover to the next model without waiting for the hedge timer
            launchNext();
          } else if (inFlight === 0 && nextIndex >= queue.length) {
            settled = true;
            clearHedgeTimer();
            const lastMsg = lastError instanceof Error ? lastError.message : String(lastError ?? '');
            reject(
              new Error(
                `All available free-tier AI models (${attemptedModels.length} tried) are temporarily busy or unavailable. ${
                  lastMsg ? `Last response: ${lastMsg.slice(0, 160)}` : 'Please retry in a few seconds.'
                }`
              )
            );
          }
        });
    };

    launchNext();
  });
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
  sources?: VerifiedWebSource[];
  webGrounded?: boolean;
}

function buildStudentAcademicContext(
  studentClass?: string | null,
  userName?: string | null,
  pastChatsMemory?: string | null
): string {
  const cls = studentClass?.trim();
  const cleanName = userName?.trim();
  const namePrefix = cleanName ? `Student Name: ${cleanName}. ` : '';
  const profileLine = cls
    ? `${namePrefix}Student's saved Profile Class & Board / Target Exam: ${cls}.`
    : `${namePrefix}Student's saved Profile Class & Board / Target Exam: Class 10th BSEB (Bihar Board) / NCERT Indian Board student.`;

  const memoryBlock =
    pastChatsMemory && pastChatsMemory.trim().length > 0
      ? [
          'PAST CHATS MEMORY (REMEMBER PREVIOUS CONVERSATIONS WITH THIS STUDENT):',
          '- You have lightweight memory of the student’s previous chat sessions below.',
          '- Naturally remember what topics, subjects, chapters, doubts, or preferences the student discussed earlier, and if they ask about a previous conversation or continue a topic, recall it smoothly like a personal AI tutor.',
          pastChatsMemory.trim().slice(0, 3500),
        ].join('\n')
      : '';

  return [
    profileLine,
    'PROFILE AWARENESS RULE (CRITICAL — NEVER ASK WHICH CLASS OR BOARD):',
    '- You ALREADY know the student’s Name, Class, and Board/Track from their profile above.',
    '- When the student says "science ka quiz banao", "make a quiz on physics", "ask me questions", or asks any subject doubt WITHOUT explicitly naming a class or board, NEVER ask them "Which class or board are you in?". Immediately use their saved Profile Class & Board above!',
    'SYLLABUS & ACCURACY RULES (CRITICAL):',
    '1. Use the student’s class/exam context to prioritize the right textbook syllabus (NCERT, Bihar Board Godhuli/Varnika, CBSE Kshitij/Kritika/Sparsh/Sanchayan, UP Board, JEE, NEET, etc.), depth, and curriculum terminology.',
    '2. NEVER refuse or ignore questions from a different class or exam level — e.g., if a JEE Advanced student asks a Class 10 Hindi literature question or a Class 10 student asks a Class 12/JEE question, answer accurately using the exact relevant textbook/syllabus for that question.',
    '3. FACT-CHECK TEXTBOOK QUOTES & LITERATURE: Never blindly treat a poem line, story excerpt, or chapter question as a generic proverb/idiom (muhavra) and never guess confidently. For example, lines from Hindi/English board poems and prose (such as Agyeya’s "Hiroshima" in Class 10 Godhuli: "धूप बरसी पर अंतरिक्ष से नहीं, फटी मिट्टी से") must be matched to their exact original text and factual answer.',
    '4. Double-check every factual answer, formula, sign, and literary reference before committing to an option.',
    '5. MATH & CHEMISTRY NOTATION (MANDATORY — NEVER WRITE RAW ^, _, OR $...$ LATEX): Always write powers/exponents, roots, units, ions, and chemical formulas using clean textbook Unicode characters directly. Examples: write x², x³, (a + b)² = a² + 2ab + b², 10⁻³, m/s², cm³, √2, π, θ, ×, ÷, ±, ≤, ≥, °C (NEVER x^2, 10^-3, m/s^2, or $x^2$). Write H₂O, CO₂, H₂SO₄, C₆H₁₂O₆, Ca(OH)₂, NaHCO₃, Fe³⁺, SO₄²⁻, 2H₂ + O₂ → 2H₂O (NEVER H2O, CO2, H2SO4, SO4^2-, or ->).',
    memoryBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

const RICH_FORMATTING_DIRECTIVE = [
  'VISUAL RICH FORMATTING (USE INTELLIGENTLY & AUTOMATICALLY ON KEY POINTS — NEVER OVERUSE ON EVERY WORD):',
  'You have special textbook-style formatting markers that render in bold, distinct colors, glowing neon colors, distinct fonts, highlights, and underlines. Decide smartly yourself which main points, formulas, rules, answers, or warnings deserve emphasis:',
  '- **text** → Bold emphasis for important terms.',
  '- ==text== → Highlight marker (glowing textbook highlight) for the single most crucial takeaway, final rule, or exam-winning fact.',
  '- __text__ → Underline for key definitions, core principles, or crucial phrases students must remember.',
  '- {{green:text}} / {{glow-green:text}} → Final verified correct answer or right conclusion (use glow-green for top final verdict).',
  '- {{red:text}} / {{glow-red:text}} → Wrong option warnings, exam traps, or answer-key error alerts.',
  '- {{blue:text}} / {{cyan:text}} / {{glow-cyan:text}} → Key scientific/technical concepts, definitions, or formulas.',
  '- {{orange:text}} / {{gold:text}} / {{glow-gold:text}} → Important names, dates, rules, section keywords, or marks boosters.',
  '- {{purple:text}} / {{glow-purple:text}} → Textbook chapter/book/author names or memory mnemonics.',
  '- {{neon:text}} / {{glow-neon:text}} → Ultra-high-priority exam takeaways.',
  '- {{formula:text}} → Distinct Monospace Formula Font pill (best for equations, chemical reactions, SI units, math laws).',
  '- {{quote:text}} → Distinct Serif Italic Font (best for poem lines, literature quotes, or famous historical statements).',
  '- Use ## Headings, bullet points (- ), numbered steps (1. ), and > Callout lines for quick exam tips.',
  'RULE: Keep answers clean, scannable, and balanced — style only the genuinely important words/phrases so the answer looks like a topper’s color-coded study notes. NEVER output raw HTML tags like <mark>, <u>, <b>, <span>, or <font>.',
].join('\n');

export const DEVICE_ASSISTANT_ANSWER_FIRST_RULE = [
  'FREE & INDEPENDENT DEVICE ASSISTANT BEHAVIOR (CRITICAL):',
  '1. NEVER force a rigid structured breakdown, headings, or textbook template when it is NOT needed!',
  '2. Adapt naturally to whatever the user is looking at or asking:',
  '   - If it is a study/exam question, MCQ, math/science numerical, or the user asks to solve/explain: state the verified correct answer cleanly at the top (e.g. =={{glow-green:...}}==), flag any wrong pre-marked tick on screen with {{glow-red:...}}, and give a clear step-by-step explanation.',
  '   - If it is a short video / YouTube Short / Instagram Reel / meme / chat / social post / product / general screen / casual question: reply DIRECTLY, naturally, and conversationally to what the user asked or what is shown — NO unsolicited breakdown, NO unnecessary "Exam Tip", NO rigid sections unless the user specifically asks for a breakdown!',
  '3. Match the user\'s exact language & vibe (Hindi, Hinglish, or English). Keep replies crisp, accurate, and natural.',
  '4. NEVER output raw HTML tags like <mark>, <u>, <b>, or <span>. Use allowed {{color:text}} / {{glow-color:text}} / ==highlight== / __underline__ / **bold** tokens lightly and naturally only where helpful.',
].join('\n');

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
  verifiedCorrectIndex: number | null;
  keyDisagreesWithApp: boolean;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
  attemptedModels: string[];
}

export function parseVerifiedOptionTag(rawText: string): {
  cleanedText: string;
  verifiedCorrectIndex: number | null;
} {
  const letters = ['A', 'B', 'C', 'D'];
  const match = rawText.match(/^\s*\[\[VERIFIED_OPTION:\s*([ABCD])\]\]\s*/i);
  if (!match) return { cleanedText: rawText.trim(), verifiedCorrectIndex: null };
  const idx = letters.indexOf(match[1].toUpperCase());
  return {
    cleanedText: rawText.slice(match[0].length).trim(),
    verifiedCorrectIndex: idx >= 0 ? idx : null,
  };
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
    'You are an honest, expert Indian Board (BSEB / NCERT / CBSE) & Competitive Exam teacher.',
    buildStudentAcademicContext(input.studentClass),
    RICH_FORMATTING_DIRECTIVE,
    'CRITICAL ANTI-BIAS & INDEPENDENT FACT-CHECKING RULE:',
    '1. NEVER blindly trust or forcefully defend any pre-marked answer key. Independently verify the TRUE factually correct option from official NCERT / Bihar Board (BSEB) textbooks.',
    '2. If the app’s unverified stored answer key is WRONG, openly state at the top: =={{glow-red:⚠️ Answer Key सुधार: ऐप की उत्तर कुंजी गलत है। वास्तविक सही उत्तर विकल्प [X] है।}}== (or in English if the question is in English) — NEVER make excuses to defend a wrong option!',
    '3. Put ONLY `[[VERIFIED_OPTION:X]]` (X = A, B, C, or D) on line 1, then write the explanation starting on line 2.',
    '4. Always respond in the exact same language as the question / student doubt.',
  ].join('\n');

  const userPrompt = input.customDoubt
    ? [
        'Independently fact-check the question first (output [[VERIFIED_OPTION:X]] on line 1), then answer the student’s doubt clearly in the same language as their doubt / question:',
        `Question: ${input.question}`,
        `Options:\n${formattedOptions}`,
        `Unverified App Stored Key (DO NOT assume right — verify independently from NCERT/BSEB textbooks and correct openly if wrong): ${correctChoiceLine}`,
        input.existingExplanation ? `Brief Unverified Explanation: ${input.existingExplanation}` : '',
        `Student Doubt: ${input.customDoubt}`,
        'Give an accurate, independently verified, step-by-step explanation (including exact textbook/poem/chapter reference if literary).',
      ]
        .filter(Boolean)
        .join('\n')
    : isQuestionHindi
      ? [
          'इस परीक्षा प्रश्न की स्वतंत्र जांच करें (पंक्ति 1 पर केवल [[VERIFIED_OPTION:X]] लिखें) और सटीक, सरल व चरण-दर-चरण व्याख्या शुद्ध हिंदी (देवनागरी लिपि) में लिखें:',
          input.subject ? `विषय: ${input.subject}${input.conceptTag ? ` · टॉपिक: ${input.conceptTag}` : ''}` : '',
          `प्रश्न: ${input.question}`,
          `विकल्प:\n${formattedOptions}`,
          `छात्र का चुना हुआ विकल्प: ${userChoiceLine}`,
          `ऐप में संग्रहीत कुंजी (असत्यापित संकेत — इसे आंख मूंदकर सही न मानें, NCERT/BSEB पाठ्यपुस्तक से स्वयं जांचें और गलत होने पर स्पष्ट सुधार करें): ${correctChoiceLine}`,
          '',
          'कृपया उत्तर को इन 3 स्पष्ट भागों में समझाएँ (और यदि यह किसी पाठ्यपुस्तक की कविता/कहानी की पंक्ति है तो पाठ और लेखक का नाम अवश्य बताएँ):',
          '1. वास्तविक सही उत्तर कौन-सा है और क्यों सही है (सटीक तथ्य / पाठ संदर्भ व सरल अवधारणा)',
          '2. अन्य विकल्प क्यों गलत हैं (संक्षेप में प्रत्येक गलत विकल्प का कारण)',
          '3. मुख्य सूत्र / अवधारणा / याद रखने की ट्रिक (परीक्षा के लिए उपयोगी)',
        ]
          .filter(Boolean)
          .join('\n')
      : [
          'Independently verify this question (put ONLY [[VERIFIED_OPTION:X]] on line 1) and write a clear, factually verified, step-by-step explanation in the exact same language as this question:',
          input.subject ? `Subject: ${input.subject}${input.conceptTag ? ` · Topic: ${input.conceptTag}` : ''}` : '',
          `Question: ${input.question}`,
          `Options:\n${formattedOptions}`,
          `Student Selected: ${userChoiceLine}`,
          `Unverified App Stored Key (DO NOT assume right — verify independently from NCERT/BSEB textbooks and correct openly if wrong): ${correctChoiceLine}`,
          '',
          'Structure the explanation into 3 clear parts (and cite exact textbook chapter/poem/author if it is a literature question):',
          '1. Which option is truly correct and why (clear step-by-step concept / textbook fact)',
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

  const { cleanedText, verifiedCorrectIndex } = parseVerifiedOptionTag(routed.result);
  const keyDisagreesWithApp =
    verifiedCorrectIndex !== null &&
    typeof input.correctIndex === 'number' &&
    input.correctIndex >= 0 &&
    verifiedCorrectIndex !== input.correctIndex;

  return {
    explanation: formatMathAndChemistry(cleanedText),
    verifiedCorrectIndex,
    keyDisagreesWithApp,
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
  extractedImageContext?: string;
  forceQuiz?: boolean;
  questionCount?: number;
  userName?: string | null;
  studentClass?: string | null;
  pastChatsMemory?: string | null;
  fastAssistantMode?: boolean;
  avoidQuestions?: string[];
  chapterContext?: ChapterAiContext | null;
}

function buildChapterStudyContextDirective(ctx?: ChapterAiContext | null): string {
  if (!ctx || !ctx.chapterName?.trim()) return '';
  const digestText = Array.isArray(ctx.sectionsDigest) && ctx.sectionsDigest.length > 0
    ? ctx.sectionsDigest
        .map((item) => `### ${item.title}\n${item.excerpt}`)
        .join('\n\n')
        .slice(0, 11_000)
    : '';
  const lines: string[] = [
    'ACTIVE SUBJECTS CHAPTER CONTEXT (PRIORITIZE THIS EXACT CHAPTER):',
    `- Class: ${ctx.classLabel}`,
    `- Education Board: ${ctx.boardName}`,
    `- Subject: ${ctx.subjectName}${ctx.partName ? ` · ${ctx.partName}` : ''}`,
    `- Chapter ${ctx.chapterNumber}: ${ctx.chapterName}`,
    ctx.textbookReference ? `- Textbook / Syllabus Reference: ${ctx.textbookReference}` : '',
    ctx.syllabusTopics && ctx.syllabusTopics.length > 0
      ? `- Official Syllabus Topics: ${ctx.syllabusTopics.join('; ')}`
      : '',
    digestText
      ? `- Generated & Saved Chapter Learning Sections Digest:\n${digestText}`
      : '',
    '- CHAPTER TUTOR INSTRUCTIONS: Ground your answers specifically in this chapter and board syllabus. Explain tough concepts step by step, give relatable examples, derivations, or formulas where appropriate, and reply in the exact language/script the student uses (Hindi Devanagari, Hinglish, or English).',
  ];
  return lines.filter(Boolean).join('\n');
}

export interface StudyAiChatResult {
  mode: 'chat' | 'quiz';
  reply: string;
  chatTitle?: string;
  extracted?: ExtractionResult;
  sources?: VerifiedWebSource[];
  webGrounded?: boolean;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
}

const WEB_GROUNDING_MODEL_IDS = [
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-2.5-flash',
];

// Tracks temporary 429 quota block specifically for Gemini's paid googleSearch tool
// so free-tier keys skip native search tool retries and use our legal live public web engine cleanly!
let nativeGoogleSearchBlockedUntilMs = 0;

function isNativeGoogleSearchToolAvailable(): boolean {
  return Date.now() >= nativeGoogleSearchBlockedUntilMs;
}

function mergeVerifiedSources(
  primary: VerifiedWebSource[],
  secondary: VerifiedWebSource[]
): VerifiedWebSource[] {
  const seen = new Set<string>();
  const merged: VerifiedWebSource[] = [];
  for (const s of [...primary, ...secondary]) {
    if (!s?.url) continue;
    const key = s.url.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({ title: s.title, url: key });
    if (merged.length >= 6) break;
  }
  return merged;
}

/**
 * Stage 1 of our 2-Stage Legal Web-Grounded Board Exam Predictor:
 * Combines our zero-cost legal live public web engine (Official Indian Board Portals +
 * Google News India Education RSS + Wikipedia OpenSearch) AND Gemini's native Google Search
 * grounding (when available on the active API key). Never fails the caller on search 429!
 */
async function researchBoardExamTrendsWithGoogleSearch(params: {
  queryContext: string;
  boardName?: string | null;
  studentClass?: string | null;
  subject?: string | null;
  chapter?: string | null;
  examMode: QuizExamMode;
  hasDirectUrl?: boolean;
}): Promise<{ researchBrief: string; sources: VerifiedWebSource[]; webGrounded: boolean }> {
  // Always gather fast, legal, zero-quota live web context & verified official portals first
  const publicWeb = await fetchLegalLiveWebContext({
    query: params.queryContext,
    boardName: params.boardName,
    studentClass: params.studentClass,
    subject: params.subject,
  });

  if (isNativeGoogleSearchToolAvailable()) {
    try {
      const ai = getGeminiClient();
      const boardLabel = params.boardName?.trim() || 'Indian Board / NCERT';
      const modeObjective =
        params.examMode === 'pyq_official'
          ? 'Search official previous year question papers (last 5 years PYQs), official sample papers, and official board model sets.'
          : 'Search official board model papers, latest exam blueprint/chapter weightage, and highest-frequency 5-year repeated VVI question trends to predict the most probable upcoming board exam questions.';

      const researchPrompt = [
        `You are an official Indian Board & Competitive Exam trend researcher with live Google Search access.`,
        `Board / Exam: ${boardLabel}`,
        params.studentClass ? `Class / Level: ${params.studentClass}` : '',
        params.subject ? `Subject: ${params.subject}` : '',
        params.chapter ? `Chapter / Scope: ${params.chapter}` : '',
        `Student Request: ${params.queryContext.slice(0, 600)}`,
        modeObjective,
        `Output a compact, strictly factual bullet brief (max 220 words) listing:`,
        `1. Exact official exam pattern & highest-weightage subtopics/chapters for this board/subject.`,
        `2. Specific high-frequency PYQ / official model paper concepts, formulas, authors, reactions, or laws repeatedly asked in recent official papers.`,
        `3. Official board portal name (only verified real facts — NEVER fabricate fake news or unverified dates).`,
      ]
        .filter(Boolean)
        .join('\n');

      const tools = params.hasDirectUrl
        ? [{ googleSearch: {} }, { urlContext: {} }]
        : [{ googleSearch: {} }];

      const candidates = orderEligibleModels('vision_quiz', undefined, WEB_GROUNDING_MODEL_IDS).slice(
        0,
        2
      );

      for (const spec of candidates) {
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model: spec.id,
              contents: researchPrompt,
              config: { tools },
            }),
            10_000,
            `${spec.id}-web-research`
          );
          const brief = (response.text ?? '').trim();
          const geminiSources = extractVerifiedWebSourcesFromResponse(response);
          if (brief.length > 40 || geminiSources.length > 0) {
            return {
              researchBrief: [brief, publicWeb.brief].filter(Boolean).join('\n\n').slice(0, 2600),
              sources: mergeVerifiedSources(geminiSources, publicWeb.sources),
              webGrounded: true,
            };
          }
        } catch (err) {
          if (isFatalAuthError(err)) throw err;
          const msg = err instanceof Error ? err.message : String(err);
          if (/429|resource_exhausted|quota/i.test(msg)) {
            nativeGoogleSearchBlockedUntilMs = Date.now() + 10 * 60_000;
            break;
          }
        }
      }
    } catch (err) {
      if (isFatalAuthError(err)) throw err;
    }
  }

  return {
    researchBrief: publicWeb.brief,
    sources: publicWeb.sources,
    webGrounded: publicWeb.webGrounded,
  };
}

function sanitizeAiChatTitle(raw: string | undefined | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/^["'“”‘’*#\-:\s]+|["'“”‘’*#\-:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return undefined;
  return cleaned.length > 52 ? `${cleaned.slice(0, 49).trimEnd()}…` : cleaned;
}

function extractAiChatTitleTag(rawText: string): { chatTitle?: string; cleanReply: string } {
  const tagRegex = /^\s*\[\[\s*CHAT_TITLE\s*:\s*([^\]]+?)\s*\]\]\s*\r?\n?/i;
  const match = rawText.match(tagRegex);
  if (!match) {
    return { cleanReply: rawText.trim() };
  }
  const chatTitle = sanitizeAiChatTitle(match[1]);
  const cleanReply = rawText.replace(tagRegex, '').trim();
  return { chatTitle, cleanReply: cleanReply || rawText.trim() };
}

async function generateFallbackChatTitle(
  ai: GoogleGenAI,
  userMessage: string,
  assistantReply: string
): Promise<string | undefined> {
  try {
    const prompt = [
      'Generate a crisp, specific 2 to 5 word topic title for this student chat conversation.',
      'Do NOT copy the user prompt verbatim. Pick a clean subject/concept title (like Gemini or ChatGPT sidebar titles), in the same script/language as the conversation.',
      'Return ONLY the title text with no quotes, no markdown, and no punctuation at the end.',
      `Student: ${userMessage.slice(0, 260)}`,
      `Assistant: ${assistantReply.slice(0, 320)}`,
    ].join('\n');
    const resp = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6_000,
      'gemini-4-hydrogen-title'
    );
    return sanitizeAiChatTitle(resp.text);
  } catch {
    return undefined;
  }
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

export function buildStructuredMultiTurnContents(
  messages: AiChatHistoryTurn[],
  images?: StudyImageInput[],
  extractedImageContext?: string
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

  const cleanExtractedContext =
    typeof extractedImageContext === 'string' ? extractedImageContext.trim().slice(0, 60_000) : '';

  if (turns.length === 0 || turns[turns.length - 1].role !== 'user') {
    const basePrompt = cleanExtractedContext
      ? `Please analyze the attached image(s) and explain clearly.\n\n${cleanExtractedContext}`
      : 'Please analyze the attached image(s) and explain clearly.';
    turns.push({
      role: 'user',
      parts: [...imageParts, { text: basePrompt }],
    });
  } else {
    if (imageParts.length > 0) {
      turns[turns.length - 1].parts = [...imageParts, ...turns[turns.length - 1].parts];
    }
    if (cleanExtractedContext) {
      const lastTurn = turns[turns.length - 1];
      const lastPart = lastTurn.parts[lastTurn.parts.length - 1];
      if (lastPart && 'text' in lastPart) {
        lastPart.text = `${lastPart.text}\n\n${cleanExtractedContext}`;
      } else {
        lastTurn.parts.push({ text: cleanExtractedContext });
      }
    }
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
  const cleanExtractedImageContext =
    typeof input.extractedImageContext === 'string'
      ? input.extractedImageContext.trim().slice(0, 60_000)
      : '';
  const hasExtractedImageContext = cleanExtractedImageContext.length > 0;

  if (!latestText && !hasImages && !hasExtractedImageContext) {
    throw new Error('Please type a message or attach a photo to chat with StudyQuiz AI.');
  }

  const { wantsQuiz, requestedCount } = detectQuizCreationIntent(latestText, input.forceQuiz);
  const webIntent = detectWebAndExamIntent(latestText);
  const effectiveCount =
    typeof input.questionCount === 'number' && Number.isFinite(input.questionCount)
      ? Math.min(MAX_QUIZ_QUESTIONS_PER_REQUEST, Math.max(1, Math.round(input.questionCount)))
      : requestedCount;

  // Path 1: Student asked AI to create a quiz (supports Normal Syllabus, Official PYQ, and Web-Grounded Board VVI Predictor up to 200 Qs!)
  if (wantsQuiz) {
    const contextSummary = cleanMessages
      .slice(-4)
      .map((m) => `${m.role === 'user' ? 'Student' : 'AI'}: ${m.text}`)
      .join('\n');
    const avoidList = Array.isArray(input.avoidQuestions)
      ? input.avoidQuestions.filter((q) => typeof q === 'string' && q.trim().length > 0).slice(0, 60)
      : [];

    let researchBrief = '';
    let webSources: VerifiedWebSource[] = [];
    let webGrounded = false;

    // Stage 1: If Board Model / Prediction / Official PYQ / Web URL requested, run live Google Search research first!
    if (webIntent.examMode !== 'normal' || webIntent.hasDirectUrl) {
      const research = await researchBoardExamTrendsWithGoogleSearch({
        queryContext: latestText,
        boardName: webIntent.detectedBoard,
        studentClass: input.studentClass,
        examMode: webIntent.examMode === 'normal' ? 'board_prediction' : webIntent.examMode,
        hasDirectUrl: webIntent.hasDirectUrl,
      });
      researchBrief = research.researchBrief;
      webSources = research.sources;
      webGrounded = research.webGrounded;
    }

    const predictionDirective =
      webIntent.examMode === 'board_prediction'
        ? [
            `ADVANCED BOARD EXAM QUESTION PREDICTION MODE (${webIntent.detectedBoard || 'Board Exam'}):`,
            `- Analyze official board blueprint, chapter weightage, official model sets, and 5-year PYQ repeat patterns to generate ONLY the highest-probability VVI predicted exam questions.`,
            `- Prioritize questions with maximum real-exam match probability (exact textbook formulas, recurring MCQs, named authors/laws/reactions, official model-paper traps).`,
            `- Mark genuinely high-probability predicted questions with importance: "high".`,
            `- ${pickPredictionVariationAngle(avoidList.length)}`,
          ].join('\n')
        : webIntent.examMode === 'pyq_official'
          ? [
              `OFFICIAL PREVIOUS YEAR QUESTIONS (PYQ) & SAMPLE PAPER MODE (${webIntent.detectedBoard || 'Board Exam'}):`,
              `- Generate authentic exam-level MCQs modeled closely on real official Previous Year Questions and Official Board Sample/Model Papers for this exact board & class.`,
              `- Focus strictly on real syllabus-verified board exam questions (never invent fake facts or out-of-syllabus trivia).`,
              `- ${pickPredictionVariationAngle(avoidList.length)}`,
            ].join('\n')
          : 'NORMAL SYLLABUS QUIZ MODE: Generate a well-balanced, clear, factually verified quiz across the requested topic/chapter.';

    const antiRepetitionBlock = buildAntiRepetitionBlock(avoidList);

    const chapterDirective = buildChapterStudyContextDirective(input.chapterContext);

    const extracted = await extractQuestionsWithGemini({
      subject: input.chapterContext?.subjectName
        ? input.chapterContext.partName
          ? `${input.chapterContext.subjectName} · ${input.chapterContext.partName}`
          : input.chapterContext.subjectName
        : 'General',
      topicHint: input.chapterContext?.chapterName
        ? `Ch ${input.chapterContext.chapterNumber}: ${input.chapterContext.chapterName} (${input.chapterContext.classLabel} ${input.chapterContext.boardName})`
        : latestText.slice(0, 100) || 'AI Chat Study Quiz',
      sourceType: hasImages || hasExtractedImageContext ? 'photo' : 'notes',
      sourceLabel: input.chapterContext?.chapterName
        ? `Subjects AI Chat · Ch ${input.chapterContext.chapterNumber}`
        : webIntent.examMode === 'board_prediction'
          ? `${webIntent.detectedBoard || 'Board'} VVI Predictor`
          : webIntent.examMode === 'pyq_official'
            ? `${webIntent.detectedBoard || 'Board'} Official PYQ`
            : hasImages || hasExtractedImageContext
              ? 'AI Chat Photo'
              : 'StudyQuiz AI Chat',
      studentClass: input.chapterContext
        ? `${input.chapterContext.classLabel} (${input.chapterContext.boardName})`
        : input.studentClass || 'Class 10th BSEB (Bihar Board)',
      existingQuestions: avoidList,
      studyText: [
        `Student Profile — Name: ${input.userName || 'Student'}, Class & Board: ${
          input.chapterContext
            ? `${input.chapterContext.classLabel} (${input.chapterContext.boardName})`
            : input.studentClass || 'Class 10th BSEB (Bihar Board)'
        }`,
        `Student quiz request:\n${latestText || 'Create exam-focused MCQs from the attached study image(s) in the exact same language as the image.'}`,
        cleanExtractedImageContext,
        chapterDirective,
        predictionDirective,
        researchBrief ? `LIVE GOOGLE SEARCH BOARD/PYQ RESEARCH BRIEF:\n${researchBrief}` : '',
        antiRepetitionBlock,
        `Recent chat context:\n${contextSummary}`,
        input.pastChatsMemory ? `Past chats memory:\n${input.pastChatsMemory.slice(0, 1500)}` : '',
        `IMPORTANT: Generate ${effectiveCount} high-quality, factually accurate, 100% FRESH multiple-choice questions tailored automatically to the student's profile Class & Board (${
          input.chapterContext
            ? `${input.chapterContext.classLabel} (${input.chapterContext.boardName})`
            : input.studentClass || 'Class 10th BSEB (Bihar Board)'
        }) on the requested subject/topic in the EXACT language appropriate for the student and request (for example, write all questions and options in Hindi Devanagari when asked in Hindi or for Bihar Board Class 10!).`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      images: input.images,
      questionCount: effectiveCount,
    });

    const isHindiPrompt = /[\u0900-\u097F]/.test(latestText);
    const modeTagEn =
      webIntent.examMode === 'board_prediction'
        ? `high-probability VVI predicted (${webIntent.detectedBoard || 'Board Model'}) `
        : webIntent.examMode === 'pyq_official'
          ? `official PYQ & sample-paper style (${webIntent.detectedBoard || 'Board Exam'}) `
          : '';
    const modeTagHi =
      webIntent.examMode === 'board_prediction'
        ? `अति-संभावित VVI Predicted (${webIntent.detectedBoard || 'बोर्ड मॉडल'}) `
        : webIntent.examMode === 'pyq_official'
          ? `आधिकारिक PYQ एवं सैंपल पेपर आधारित (${webIntent.detectedBoard || 'बोर्ड परीक्षा'}) `
          : '';

    const reply = isHindiPrompt
      ? `मैंने "${extracted.suggestedTitle}" (${extracted.detectedSubject}) पर ${extracted.questions.length} ${modeTagHi}प्रश्नों का नया क्विज़ तैयार कर दिया है और इसे आपके My Quizzes में सेव कर दिया है।${webSources.length > 0 ? ' नीचे Verified Official Sources भी दिए गए हैं।' : ''} आप "Start CBT Quiz" दबाकर अभी अभ्यास शुरू कर सकते हैं!`
      : `I've created a fresh ${extracted.questions.length}-question ${modeTagEn}quiz on "${extracted.suggestedTitle}" (${extracted.detectedSubject}) and saved it to your My Quizzes library.${webSources.length > 0 ? ' Verified official web sources are attached below.' : ''} Tap "Start CBT Quiz" below to begin right away!`;

    return {
      mode: 'quiz',
      reply,
      chatTitle: sanitizeAiChatTitle(extracted.suggestedTitle) || `${extracted.detectedSubject} Quiz`,
      extracted,
      sources: webSources.length > 0 ? webSources : undefined,
      webGrounded: webGrounded || undefined,
      modelUsed: extracted.modelUsed,
      modelLabel: extracted.modelLabel,
      poolUsed: extracted.poolUsed,
    };
  }

  // Path 2: Fast Multi-Model Hedged AI Chat (with Dual-Tier Legal Live Web Grounding!)
  const studentLabel = input.userName?.trim() || 'Student';
  const fastAssistantMode = Boolean(input.fastAssistantMode);
  const useWebGrounding = webIntent.needsWebSearch;

  // Fetch legal live web context (Official Board Portals + Live Google News India RSS + Wikipedia + direct URL)
  // in parallel-friendly <1.5s whenever the student asks for PYQs, links, official sample papers, dates, or board predictions!
  const publicLiveWeb = useWebGrounding
    ? await fetchLegalLiveWebContext({
        query: latestText,
        boardName: webIntent.detectedBoard,
        studentClass: input.studentClass,
      })
    : { brief: '', sources: [], webGrounded: false };

  const tryNativeGoogleSearchTool = useWebGrounding && isNativeGoogleSearchToolAvailable();

  // Classify query complexity so simple prompts answer in ~1-2s while vision/STEM/web/exam doubts use strongest models
  const isComplexQuery =
    hasImages ||
    hasExtractedImageContext ||
    useWebGrounding ||
    latestText.length > 130 ||
    /\b(solve|prove|derive|calculate|equation|numerical|integral|differentiate|reaction|mechanism|mcq|option|explain in detail|step by step|diagram|physics|chemistry|biology|maths?|board|ncert|jee|neet|theorem|poem|chapter|author|summarize|summarise)\b|[=+\-*/^√∫∑πθ]|[\u0900-\u097F]{28,}/i.test(
      latestText
    );

  const webGroundingDirective = useWebGrounding
    ? [
        'LEGAL LIVE INTERNET ACCESS (WEB GROUNDING ENABLED):',
        '- You have real-time live internet verification for official Indian education board portals, official sample/model papers, PYQs, syllabus updates, and exam notices.',
        '- ZERO FAKE NEWS / ZERO FAKE LINKS RULE: NEVER guess, hallucinate, or invent any unverified URL, fake exam date, or fake news. Only cite real verified URLs provided in the live web context or Google Search results below. If a direct individual PDF URL is not verified, clearly share the verified official board portal URL and exact navigation steps.',
        publicLiveWeb.brief
          ? `LIVE VERIFIED WEB & OFFICIAL PORTAL CONTEXT (USE THESE EXACT VERIFIED LINKS & FACTS):\n${publicLiveWeb.brief}`
          : '',
        webIntent.examMode === 'board_prediction'
          ? '- ADVANCED EXAM PREDICTION ANALYSIS: Analyze 5-year board PYQ frequency, official model paper trends, and NCERT/State Board chapter weightage. Organize predicted questions cleanly into high-probability VVI tiers with short reasons why examiners repeatedly ask them.'
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const chapterContextDirective = buildChapterStudyContextDirective(input.chapterContext);
  const hasVisualPayload = hasImages || hasExtractedImageContext;
  const deepVisionDirective = hasVisualPayload
    ? [
        'DEEP VISION INSPECTION DIRECTIVE (MANDATORY FOR ATTACHED IMAGES):',
        '- Read EVERY visible word, equation, sign, exponent, subscript, unit, diagram label, arrow, graph axis, and MCQ option carefully from the pixels before answering.',
        '- Never give a shallow guess or skip intermediate steps. Independently solve and verify every question against NCERT/BSEB/JEE textbooks (never blindly trust a pre-marked tick or circle in the photo).',
      ].join('\n')
    : '';

  const systemInstruction = fastAssistantMode
    ? [
        `You are an independent, free-thinking, fast, ultra-accurate AI device assistant helping ${studentLabel} across any app on their phone.`,
        buildStudentAcademicContext(input.studentClass, input.userName, input.pastChatsMemory),
        chapterContextDirective,
        webGroundingDirective,
        deepVisionDirective,
        RICH_FORMATTING_DIRECTIVE,
        DEVICE_ASSISTANT_ANSWER_FIRST_RULE,
        'ANSWER STYLE: Reply directly and naturally in the exact same language/style as the user (English, Hindi Devanagari, or Hinglish). Never force an academic breakdown or extra sections for short videos, reels, memes, or casual prompts — only give step-by-step breakdowns when it is actually a question/problem or the user asks for one.',
        'If a screen capture or photo contains an exam/MCQ/study question, independently verify the true answer (never blindly trust a wrong pre-marked tick/highlight in the screenshot). Otherwise, just answer naturally and helpfully like a smart general AI assistant.',
      ]
        .filter(Boolean)
        .join('\n')
    : [
        `You are StudyQuiz AI, a smart, accurate, warm AI assistant inside the StudyQuiz AI app helping ${studentLabel}.`,
        buildStudentAcademicContext(input.studentClass, input.userName, input.pastChatsMemory),
        chapterContextDirective,
        webGroundingDirective,
        deepVisionDirective,
        RICH_FORMATTING_DIRECTIVE,
        'You behave like a full-featured AI assistant (similar to the Gemini mobile app): answer any study doubt, verify official board PYQs/sample papers/links via live web search when needed, predict high-yield board exam questions using PYQ trend analysis, solve math/physics/chemistry/biology problems from text or uploaded photos, write concise revision notes, or help with general questions.',
        'APP CAPABILITY FACTS (ANSWER TRUTHFULLY IF ASKED): You HAVE legal live internet grounding for verifying official PYQs, board sample papers, exam portals, and real-time study information. You CAN create quizzes of ANY size up to 200 questions (normal syllabus OR VVI Board Predictor / Official PYQ mode) and save them directly to My Quizzes.',
        'CONVERSATION RULE (CRITICAL): Always directly answer the user\'s LATEST question naturally in the SAME language/style they used (English, Hindi Devanagari, or Hinglish). NEVER simply repeat or translate your previous assistant message.',
        'If the student uploads photos (either directly or via an ATTACHED IMAGES CONTEXT block), read every extracted image item carefully in order and answer directly without echoing the raw context delimiters.',
        'CRITICAL ACCURACY CHECK: When given an MCQ or a poetic/literary line (like Hindi or English textbook poems/chapters), carefully check whether it comes from an NCERT or State Board textbook chapter (e.g. Bihar Board Godhuli, CBSE Kshitij/Kritika/Sparsh, UP Board, etc.) BEFORE answering. Never misclassify a textbook poem line as a generic proverb/idiom and never guess a wrong option with false confidence.',
        'CHAT TITLE REQUIREMENT (MANDATORY): On the VERY FIRST LINE of your response, output a smart, specific 2-5 word topic title for this entire conversation wrapped strictly as [[CHAT_TITLE: Your Specific Topic Title]] (same language/script as the chat, e.g. [[CHAT_TITLE: Newton\'s Laws of Motion]] or [[CHAT_TITLE: बिहार बोर्ड मॉडल पेपर]]). Do NOT simply copy the user\'s raw prompt words — summarize the actual topic concisely. Then put a blank line and write your normal helpful answer.',
      ]
        .filter(Boolean)
        .join('\n');

  const multiTurnContents = buildStructuredMultiTurnContents(
    cleanMessages,
    input.images,
    cleanExtractedImageContext
  );
  const preferredOrder = useWebGrounding
    ? WEB_GROUNDING_MODEL_IDS
    : isComplexQuery
      ? CHAT_PREFERRED_MODEL_IDS
      : CHAT_FAST_MODEL_IDS;

  const buildChatModelConfig = (
    spec: RegisteredModelSpec,
    includeNativeSearchTools: boolean
  ): Record<string, unknown> => {
    const config: Record<string, unknown> = { systemInstruction };
    if (includeNativeSearchTools) {
      config.tools = webIntent.hasDirectUrl
        ? [{ googleSearch: {} }, { urlContext: {} }]
        : [{ googleSearch: {} }];
    }
    if (/^gemini-4-/i.test(spec.id)) {
      // Gemini 4 models strictly require thinkingLevel (LOW/MEDIUM/HIGH/XHIGH), never MINIMAL or thinkingBudget
      config.thinkingConfig = {
        thinkingLevel: hasVisualPayload ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      };
    } else if (/^gemini-3\.1-flash-lite/i.test(spec.id)) {
      config.thinkingConfig = {
        thinkingLevel: isComplexQuery ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
      };
    } else if (/^gemini-3/i.test(spec.id)) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    } else if (/^gemini-2\.5-flash/i.test(spec.id)) {
      config.thinkingConfig = {
        thinkingBudget: hasVisualPayload ? 1536 : isComplexQuery && !useWebGrounding ? 384 : 0,
      };
    } else if (spec.thinkingLevel) {
      config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
    }
    return config;
  };

  interface ChatModelReplyPayload {
    text: string;
    sources: VerifiedWebSource[];
    webGrounded: boolean;
  }

  const chatTimeoutMs = useWebGrounding ? 20_000 : CHAT_TIMEOUT_MS;

  const routingSteps: Array<{
    pool: ModelPoolId;
    priorityIds?: string[];
    execute: (spec: RegisteredModelSpec) => Promise<ChatModelReplyPayload>;
  }> = [
    {
      pool: 'vision_quiz',
      priorityIds: preferredOrder,
      execute: async (spec) => {
        const useToolsNow = tryNativeGoogleSearchTool && isNativeGoogleSearchToolAvailable();
        const config = buildChatModelConfig(spec, useToolsNow);
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model: spec.id,
              contents: multiTurnContents,
              config,
            }),
            chatTimeoutMs,
            spec.id
          );
          const text = (response.text ?? '').trim();
          if (!text) throw new Error(`${spec.id} returned an empty chat reply.`);
          const geminiSources = useToolsNow ? extractVerifiedWebSourcesFromResponse(response) : [];
          const mergedSources = mergeVerifiedSources(geminiSources, publicLiveWeb.sources);
          return {
            text,
            sources: mergedSources,
            webGrounded: Boolean(useToolsNow || publicLiveWeb.webGrounded),
          };
        } catch (primaryErr) {
          const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          const isSearchQuotaOrToolErr =
            useToolsNow && /429|resource_exhausted|quota|url_context|tool|search|400/i.test(msg);

          if (isSearchQuotaOrToolErr) {
            // Do NOT blame/cooldown the Gemini model when only Google Search tool quota is 0!
            // Cache tool block for 10 min and immediately answer using our verified live public web context!
            if (/429|resource_exhausted|quota/i.test(msg)) {
              nativeGoogleSearchBlockedUntilMs = Date.now() + 10 * 60_000;
            }
            const cleanConfig = buildChatModelConfig(spec, false);
            const fallbackResp = await withTimeout(
              ai.models.generateContent({
                model: spec.id,
                contents: multiTurnContents,
                config: cleanConfig,
              }),
              chatTimeoutMs,
              `${spec.id}-liveweb-fallback`
            );
            const fallbackText = (fallbackResp.text ?? '').trim();
            if (!fallbackText) throw primaryErr;
            return {
              text: fallbackText,
              sources: publicLiveWeb.sources,
              webGrounded: publicLiveWeb.webGrounded,
            };
          }

          if (config.thinkingConfig && /thinking|invalid_argument|400/i.test(msg)) {
            const fallbackResp = await withTimeout(
              ai.models.generateContent({
                model: spec.id,
                contents: multiTurnContents,
                config: { systemInstruction },
              }),
              chatTimeoutMs,
              spec.id
            );
            const fallbackText = (fallbackResp.text ?? '').trim();
            if (!fallbackText) throw primaryErr;
            return {
              text: fallbackText,
              sources: publicLiveWeb.sources,
              webGrounded: publicLiveWeb.webGrounded,
            };
          }
          throw primaryErr;
        }
      },
    },
  ];

  // Pool B (Gemma 4 31B & 26B — 30 RPM, 14.4K RPD) joins the multi-model race for compact text queries
  // (Even on web-grounded queries when native search tool is unavailable, Gemma can ground on publicLiveWeb.brief!)
  const approxTextLength = cleanMessages.reduce((acc, m) => acc + m.text.length, 0);
  if (!hasImages && !tryNativeGoogleSearchTool && approxTextLength < 18000) {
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
        return {
          text,
          sources: publicLiveWeb.sources,
          webGrounded: publicLiveWeb.webGrounded,
        };
      },
    });
  }

  const routed = await runHedgedAcrossPools<ChatModelReplyPayload>(
    routingSteps,
    useWebGrounding ? 3_500 : fastAssistantMode ? 1_900 : CHAT_HEDGE_DELAY_MS,
    useWebGrounding ? 2 : 3
  );
  const { chatTitle: taggedTitle, cleanReply } = extractAiChatTitleTag(routed.result.text);
  let resolvedTitle = taggedTitle;
  if (!fastAssistantMode && !resolvedTitle && cleanMessages.length <= 4) {
    resolvedTitle = await generateFallbackChatTitle(ai, latestText, cleanReply);
  }

  let finalReply = formatMathAndChemistry(cleanReply);
  // On Hinata native Android popup (fastAssistantMode), append top verified sources inline so students see real links
  if (fastAssistantMode && routed.result.sources.length > 0) {
    const sourceLines = routed.result.sources
      .slice(0, 3)
      .map((s) => `- **${s.title}**: ${s.url}`)
      .join('\n');
    finalReply = `${finalReply}\n\n**Verified Sources:**\n${sourceLines}`;
  }

  return {
    mode: 'chat',
    reply: finalReply,
    chatTitle: resolvedTitle,
    sources: routed.result.sources.length > 0 ? routed.result.sources : undefined,
    webGrounded: routed.result.webGrounded || undefined,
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
  examMode?: QuizExamMode;
  boardName?: string;
  avoidQuestions?: string[];
}): Promise<ExtractionResult> {
  const cleanSubject = input.subject.trim() || 'General Knowledge';
  const cleanClass = input.studentClass.trim() || 'Class 10';
  const cleanChapter = input.chapter.trim() || 'All Chapters';
  const count = Math.min(100, Math.max(1, Math.round(input.questionCount || 10)));
  const isAllChapters = /^all\s+chapters?$/i.test(cleanChapter);
  const examMode: QuizExamMode =
    input.examMode === 'board_prediction' || input.examMode === 'pyq_official'
      ? input.examMode
      : 'normal';
  const cleanBoard = (input.boardName || '').trim();
  const effectiveBoard = cleanBoard && !/^auto/i.test(cleanBoard) ? cleanBoard : 'NCERT / Indian Board';
  const avoidList = Array.isArray(input.avoidQuestions)
    ? input.avoidQuestions.filter((q) => typeof q === 'string' && q.trim().length > 0).slice(0, 60)
    : [];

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

  let researchBrief = '';
  let webSources: VerifiedWebSource[] = [];
  let webGrounded = false;

  // Stage 1: For Board Model / VVI Predictor or Official PYQ mode, run live Google Search trend research first!
  if (examMode !== 'normal') {
    const research = await researchBoardExamTrendsWithGoogleSearch({
      queryContext: `${effectiveBoard} ${cleanClass} ${cleanSubject} ${cleanChapter} ${
        examMode === 'pyq_official'
          ? 'official previous year question paper PYQ sample paper'
          : 'official model paper blueprint high weightage VVI predicted questions'
      }`,
      boardName: effectiveBoard,
      studentClass: cleanClass,
      subject: cleanSubject,
      chapter: cleanChapter,
      examMode,
    });
    researchBrief = research.researchBrief;
    webSources = research.sources;
    webGrounded = research.webGrounded;
  }

  const modeDirective =
    examMode === 'board_prediction'
      ? [
          `MODE: ADVANCED BOARD MODEL & VVI QUESTION PREDICTOR (${effectiveBoard})`,
          `- Analyze official ${effectiveBoard} exam pattern, chapter weightage, official model papers, and 5-year PYQ repeat frequency.`,
          `- Select ONLY the highest-probability VVI predicted questions that have the strongest chance of matching the real upcoming board exam.`,
          `- Mark top predicted questions with importance: "high".`,
          `- ${pickPredictionVariationAngle(avoidList.length)}`,
        ].join('\n')
      : examMode === 'pyq_official'
        ? [
            `MODE: OFFICIAL PREVIOUS YEAR QUESTIONS (PYQ) & SAMPLE PAPER PRACTICE (${effectiveBoard})`,
            `- Generate authentic exam-grade MCQs aligned strictly with real ${effectiveBoard} previous year board papers and official sample/model papers.`,
            `- Match exact official exam phrasing, marking difficulty, and factual syllabus accuracy (zero fabricated out-of-syllabus questions).`,
            `- ${pickPredictionVariationAngle(avoidList.length)}`,
          ].join('\n')
        : `Difficulty & Style: Match the exact academic level of ${cleanClass}. Include conceptual, formula/application, and important exam questions. Zero duplicate or paraphrased questions.`;

  const antiRepetitionBlock = buildAntiRepetitionBlock(avoidList);

  const studyText = [
    `Generate a ${count}-question exam-ready multiple-choice quiz.`,
    `Subject: ${cleanSubject}`,
    `Class / Level: ${cleanClass}`,
    examMode !== 'normal' ? `Target Board / Exam: ${effectiveBoard}` : '',
    chapterScopeLine,
    languageDirective,
    modeDirective,
    researchBrief ? `LIVE GOOGLE SEARCH OFFICIAL TREND RESEARCH:\n${researchBrief}` : '',
    antiRepetitionBlock,
    `Provide objectively verified correct answers and crisp 1-2 sentence explanations for every question.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const result = await extractQuestionsWithGemini({
    subject: cleanSubject,
    topicHint: isAllChapters
      ? `${cleanSubject} · ${cleanClass} (All Chapters)`
      : `${cleanChapter} · ${cleanClass}`,
    sourceType: 'notes',
    sourceLabel:
      examMode === 'board_prediction'
        ? `${effectiveBoard} VVI Predictor · ${cleanSubject}`
        : examMode === 'pyq_official'
          ? `${effectiveBoard} Official PYQ · ${cleanSubject}`
          : `${cleanClass} · ${cleanSubject} · ${cleanChapter}`,
    studyText,
    existingQuestions: avoidList,
    questionCount: count,
    studentClass: cleanClass,
  });

  // Ensure selective flashcard tagging across the merged multi-batch quiz as well
  enforceSelectiveFlashcardsOnDrafts(result.questions);

  const modeTitlePrefix =
    examMode === 'board_prediction'
      ? `${effectiveBoard} VVI Predictor · `
      : examMode === 'pyq_official'
        ? `${effectiveBoard} Official PYQ · `
        : '';

  const fallbackTitle = isAllChapters
    ? `${modeTitlePrefix}${cleanSubject} (${cleanClass}) – Full Syllabus`
    : `${modeTitlePrefix}${cleanChapter} (${cleanClass})`;

  return {
    ...result,
    suggestedTitle: fallbackTitle.slice(0, 110),
    detectedSubject: cleanSubject,
    detectedLanguage: effectiveLanguage,
    sources: webSources.length > 0 ? webSources : undefined,
    webGrounded: webGrounded || undefined,
  };
}

// ---------------------------------------------------------------------------
// 11. Video Link Study Analyzer (YouTube Native Multimodal + Auto-Chunked Long Videos up to 12h)
// ---------------------------------------------------------------------------

export type VideoStudyActionType =
  | 'make_quiz'
  | 'explain'
  | 'important_questions'
  | 'important_quiz'
  | 'summarize';

export type VideoQuestionCountModeType =
  | '10'
  | '20'
  | '50'
  | '70'
  | '100'
  | 'max'
  | 'all_from_video'
  | 'other';

export const MAX_QUESTIONS_PER_VIDEO_QUIZ = 150;
const MAX_TOTAL_VIDEO_QUESTIONS = 500;
const LONG_VIDEO_SINGLE_PASS_LIMIT_SEC = 5400; // Up to 90 minutes analyzed in 1 fast pass (no timeout!)
const VIDEO_SEGMENT_DURATION_SEC = 3600; // 60-minute segments for multi-hour marathon lectures
const MAX_SUPPORTED_VIDEO_DURATION_SEC = 12 * 3600; // Up to 12 hours via segmented videoMetadata

export interface VideoImportantQuestionDraft {
  id: string;
  question: string;
  answer: string;
  reason: string;
  conceptTag: string;
  timestamp?: string;
}

export interface VideoQuizPartDraft {
  partNumber: number;
  totalParts: number;
  title: string;
  questions: IncomingQuestionDraft[];
}

export interface VideoCachedMaterialInput {
  videoTitle?: string;
  detectedSubject?: string;
  detectedLanguage?: string;
  durationSeconds?: number | null;
  summary?: string;
  topicsCovered?: string[];
  extractedMaterial: string;
}

export interface VideoStudyAnalysisOutput {
  action: VideoStudyActionType;
  videoUrl: string;
  videoId: string | null;
  sourceKind: 'youtube_native' | 'web_url_context';
  videoTitle: string;
  durationSeconds: number | null;
  segmentsProcessed: number;
  totalSegments: number;
  detectedSubject: string;
  detectedLanguage: string;
  suggestedTitle: string;
  summary: string;
  topicsCovered: string[];
  extractedMaterial?: string;
  fromCloudCache?: 'instant' | 'material_ai';
  markdownContent?: string;
  importantQuestions?: VideoImportantQuestionDraft[];
  questions?: IncomingQuestionDraft[];
  quizParts?: VideoQuizPartDraft[];
  modelUsed: string;
  modelLabel: string;
}

function extractUrlFromRawInput(raw: string): string {
  const cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!cleaned) return '';

  const httpMatch = cleaned.match(/https?:\/\/[^\s<>"'`]+/i);
  if (httpMatch && httpMatch[0]) {
    return httpMatch[0].replace(/[),.;\]}'"]+$/, '');
  }

  const bareMatch = cleaned.match(
    /(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"'`]+|www\.[^\s<>"'`]+\.[a-z]{2,}[^\s<>"'`]*/i
  );
  if (bareMatch && bareMatch[0]) {
    return `https://${bareMatch[0].replace(/[),.;\]}'"]+$/, '')}`;
  }

  return cleaned;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = extractUrlFromRawInput(rawUrl);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const vParam = parsed.searchParams.get('v')?.trim() ?? '';
      if (/^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        ['shorts', 'live', 'embed', 'v', 'e'].includes(segments[0].toLowerCase()) &&
        /^[a-zA-Z0-9_-]{11}$/.test(segments[1])
      ) {
        return segments[1];
      }
    }
  } catch {
    // Fallback regex below
  }

  const fallback = trimmed.match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|v\/))([a-zA-Z0-9_-]{11})/i
  );
  return fallback && fallback[1] ? fallback[1] : null;
}

function formatSecondsHhMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Fetches public YouTube video duration (lengthSeconds) & title strictly from YouTube's canonical watch URL
 * for a pre-validated 11-character video ID (SSRF-safe).
 */
async function fetchYouTubePublicMetadata(
  videoId: string
): Promise<{ durationSeconds: number | null; title: string | null }> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return { durationSeconds: null, title: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudyQuizAI/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) return { durationSeconds: null, title: null };
    const html = await res.text();
    const lenMatch =
      html.match(/"lengthSeconds":"(\d+)"/) ??
      html.match(/"approxDurationMs":"(\d+)"/);
    let durationSeconds: number | null = null;
    if (lenMatch && lenMatch[1]) {
      const rawNum = Number(lenMatch[1]);
      if (Number.isFinite(rawNum) && rawNum > 0) {
        durationSeconds = lenMatch[0].includes('approxDurationMs')
          ? Math.round(rawNum / 1000)
          : Math.round(rawNum);
      }
    }

    let title: string | null = null;
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      title = titleMatch[1]
        .replace(/\s*-\s*YouTube\s*$/i, '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
    }
    return { durationSeconds, title };
  } catch {
    return { durationSeconds: null, title: null };
  } finally {
    clearTimeout(timer);
  }
}

function splitQuestionsIntoQuizParts(
  questions: IncomingQuestionDraft[],
  baseTitle: string,
  maxPerQuiz = MAX_QUESTIONS_PER_VIDEO_QUIZ
): VideoQuizPartDraft[] {
  if (questions.length === 0) return [];
  const totalParts = Math.ceil(questions.length / maxPerQuiz);
  const parts: VideoQuizPartDraft[] = [];
  for (let i = 0; i < totalParts; i += 1) {
    const slice = questions.slice(i * maxPerQuiz, (i + 1) * maxPerQuiz);
    parts.push({
      partNumber: i + 1,
      totalParts,
      title: totalParts > 1 ? `${baseTitle} · Part ${i + 1}` : baseTitle,
      questions: slice,
    });
  }
  return parts;
}

function escapeControlCharsInsideJsonStrings(raw: string): string {
  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inStr = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (ch.charCodeAt(0) < 0x20) {
        out += ' ';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inStr = true;
      }
      out += ch;
    }
  }
  return out;
}

function repairJsonText(raw: string): string {
  // Strip BOM/zero-width chars, fix trailing commas before } or ], escape invalid LaTeX backslashes,
  // and escape literal newlines/control characters inside JSON string values.
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
  return escapeControlCharsInsideJsonStrings(cleaned);
}

function salvageCompleteObjectsFromArrayField(
  raw: string,
  fieldNames: string[]
): Record<string, unknown>[] {
  for (const field of fieldNames) {
    const match = raw.match(new RegExp(`"${field}"\\s*:\\s*\\[`, 'i'));
    if (!match || match.index === undefined) continue;
    const startIdx = match.index + match[0].length;
    const items: Record<string, unknown>[] = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let objStart = -1;

    for (let i = startIdx; i < raw.length; i += 1) {
      const ch = raw[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0 && objStart >= 0) {
          const slice = raw.slice(objStart, i + 1);
          try {
            const parsed = JSON.parse(slice) as Record<string, unknown>;
            if (parsed && typeof parsed === 'object') items.push(parsed);
          } catch {
            try {
              const repaired = JSON.parse(repairJsonText(slice)) as Record<string, unknown>;
              if (repaired && typeof repaired === 'object') items.push(repaired);
            } catch {
              // skip malformed single item
            }
          }
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }
    if (items.length > 0) return items;
  }
  return [];
}

function parseVideoResponseJson(rawText: string): {
  ok: boolean;
  data: Record<string, unknown>;
} {
  const extracted = extractJsonObject(rawText);
  const candidates = [extracted, repairJsonText(extracted)];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) {
        return { ok: true, data: { questions: parsed } };
      }
      if (parsed && typeof parsed === 'object') {
        return { ok: true, data: parsed as Record<string, unknown> };
      }
    } catch {
      // Try next strategy
    }
  }

  const grabStr = (key: string): string | undefined => {
    const m = extracted.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
    if (!m || !m[1]) return undefined;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
  };

  // Truncated JSON salvage: recover top-level string fields + every complete MCQ / importantQuestion object!
  const salvagedQuestions = salvageCompleteObjectsFromArrayField(extracted, [
    'questions',
    'mcqs',
    'quiz',
    'items',
  ]);
  const salvagedImportant = salvageCompleteObjectsFromArrayField(extracted, [
    'importantQuestions',
    'important_questions',
  ]);

  // Also salvage truncated markdownContent if a long explain/summarize JSON got cut off before closing quote!
  let salvagedMarkdown = grabStr('markdownContent');
  if (!salvagedMarkdown) {
    const mdStart = extracted.match(/"markdownContent"\s*:\s*"([\s\S]+)$/);
    if (mdStart && mdStart[1]) {
      salvagedMarkdown = mdStart[1]
        .replace(/"\s*}?\s*$/, '')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .trim();
    }
  }

  if (salvagedQuestions.length > 0 || salvagedImportant.length > 0 || salvagedMarkdown) {
    return {
      ok: true,
      data: {
        videoTitle: grabStr('videoTitle'),
        detectedSubject: grabStr('detectedSubject'),
        detectedLanguage: grabStr('detectedLanguage'),
        suggestedTitle: grabStr('suggestedTitle'),
        summary: grabStr('summary'),
        markdownContent: salvagedMarkdown,
        questions: salvagedQuestions,
        importantQuestions: salvagedImportant,
      },
    };
  }

  return { ok: false, data: {} };
}

function normalizeFlexibleOptions(rawOptions: unknown): [string, string, string, string] | null {
  let list: string[] = [];
  if (Array.isArray(rawOptions)) {
    list = rawOptions.map((o) => formatMathAndChemistry(String(o ?? '').trim())).filter(Boolean);
  } else if (rawOptions && typeof rawOptions === 'object') {
    const rec = rawOptions as Record<string, unknown>;
    const orderedKeys = ['A', 'B', 'C', 'D', 'a', 'b', 'c', 'd', '0', '1', '2', '3'];
    const picked: string[] = [];
    for (const k of orderedKeys) {
      if (rec[k] !== undefined && rec[k] !== null && String(rec[k]).trim()) {
        picked.push(formatMathAndChemistry(String(rec[k]).trim()));
      }
      if (picked.length === 4) break;
    }
    list = picked;
  }
  if (list.length < 2) return null;
  while (list.length < 4) {
    list.push(`Option ${String.fromCharCode(65 + list.length)}`);
  }
  return [list[0], list[1], list[2], list[3]];
}

function resolveFlexibleCorrectIndex(
  q: Record<string, unknown>,
  opts: [string, string, string, string]
): number {
  const rawIdx = q.correctIndex ?? q.correct_index ?? q.answerIndex ?? q.correctOptionIndex;
  if (typeof rawIdx === 'number' && Number.isFinite(rawIdx)) {
    const rounded = Math.round(rawIdx);
    if (rounded >= 0 && rounded <= 3) return rounded;
    if (rounded >= 1 && rounded <= 4) return rounded - 1;
  }
  if (typeof rawIdx === 'string') {
    const trimmed = rawIdx.trim().toUpperCase();
    if (/^[0-3]$/.test(trimmed)) return Number(trimmed);
    const letterMatch = trimmed.match(/^(?:OPTION\s*)?([A-D])\b/);
    if (letterMatch) return letterMatch[1].charCodeAt(0) - 65;
  }
  const ansText = String(q.correctAnswer ?? q.correctOption ?? q.answer ?? '').trim();
  if (ansText) {
    const letterMatch = ansText.toUpperCase().match(/^(?:OPTION\s*)?([A-D])(?:[.)\s]|$)/);
    if (letterMatch) return letterMatch[1].charCodeAt(0) - 65;
    const lowerAns = ansText.toLowerCase();
    const matchedIdx = opts.findIndex((o) => o.toLowerCase() === lowerAns || o.toLowerCase().includes(lowerAns));
    if (matchedIdx >= 0) return matchedIdx;
  }
  return 0;
}

function buildExtractedMaterialDigest(params: {
  videoTitle: string;
  detectedSubject: string;
  detectedLanguage: string;
  summary: string;
  topicsCovered: string[];
  markdownContent?: string;
  importantQuestions?: VideoImportantQuestionDraft[];
  questions?: IncomingQuestionDraft[];
  existingMaterial?: string;
}): string {
  const sections: string[] = [];
  if (params.existingMaterial && params.existingMaterial.trim().length > 80) {
    sections.push(params.existingMaterial.trim().slice(0, 60_000));
  }
  const headerLines = [
    `Video Title: ${params.videoTitle}`,
    `Subject: ${params.detectedSubject} | Language: ${params.detectedLanguage}`,
    params.summary ? `Overview: ${params.summary}` : '',
    params.topicsCovered.length > 0 ? `Topics Covered: ${params.topicsCovered.join(', ')}` : '',
  ].filter(Boolean);
  sections.push(headerLines.join('\n'));

  if (params.markdownContent?.trim()) {
    sections.push(`## Extracted Lecture Notes\n${params.markdownContent.trim().slice(0, 65_000)}`);
  }
  if (params.importantQuestions && params.importantQuestions.length > 0) {
    const qaLines = params.importantQuestions
      .slice(0, 60)
      .map(
        (iq, idx) =>
          `${idx + 1}. Q: ${iq.question}\n   A: ${iq.answer}${iq.conceptTag ? ` [${iq.conceptTag}]` : ''}`
      )
      .join('\n');
    sections.push(`## Extracted Key Q&As\n${qaLines}`);
  }
  if (params.questions && params.questions.length > 0) {
    const mcqLines = params.questions
      .slice(0, 120)
      .map(
        (q, idx) =>
          `${idx + 1}. ${q.question} -> Answer: ${q.options[q.correctIndex] ?? ''} (${q.explanation})`
      )
      .join('\n');
    sections.push(`## Extracted Concepts & Practice Facts\n${mcqLines}`);
  }

  return sections.join('\n\n').slice(0, 140_000);
}

export async function analyzeVideoLinkWithGemini(input: {
  videoUrl: string;
  action: VideoStudyActionType;
  additionalComment?: string;
  questionCount?: number;
  questionMode?: VideoQuestionCountModeType;
  studentClass?: string | null;
  cachedMaterial?: VideoCachedMaterialInput | null;
  onProgress?: (message: string) => void;
}): Promise<VideoStudyAnalysisOutput> {
  const rawUrl = extractUrlFromRawInput(input.videoUrl);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('Please paste a valid video URL starting with https:// (e.g., a YouTube link).');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Only http:// or https:// video links are supported.');
  }

  const videoId = extractYouTubeVideoId(rawUrl);
  const canonicalUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : rawUrl;
  const sourceKind: 'youtube_native' | 'web_url_context' = videoId
    ? 'youtube_native'
    : 'web_url_context';

  const action = input.action;
  const cleanComment = (input.additionalComment || '').trim().slice(0, 1000);
  const questionMode: VideoQuestionCountModeType = input.questionMode ?? '20';
  const isAllFromVideo = questionMode === 'all_from_video';
  const isMaxMode = questionMode === 'max';

  const targetTotalQuestions = isMaxMode
    ? MAX_QUESTIONS_PER_VIDEO_QUIZ
    : isAllFromVideo
      ? MAX_TOTAL_VIDEO_QUESTIONS
      : Math.min(
          MAX_TOTAL_VIDEO_QUESTIONS,
          Math.max(5, Math.round(input.questionCount || Number(questionMode) || 20))
        );

  const academicContext = buildStudentAcademicContext(input.studentClass);
  const isQuizAction = action === 'make_quiz' || action === 'important_quiz';

  const usableCachedMaterial =
    input.cachedMaterial &&
    typeof input.cachedMaterial.extractedMaterial === 'string' &&
    input.cachedMaterial.extractedMaterial.trim().length >= 160
      ? input.cachedMaterial
      : null;

  // Step 1: Detect real YouTube duration & title (skip network wait when answering directly from saved cloud material!)
  let durationSeconds: number | null = usableCachedMaterial?.durationSeconds ?? null;
  let ytMetaTitle: string | null = usableCachedMaterial?.videoTitle?.trim() || null;

  if (!usableCachedMaterial) {
    input.onProgress?.('Checking video duration & preparing AI analyzer...');
    const ytMeta = videoId
      ? await fetchYouTubePublicMetadata(videoId)
      : { durationSeconds: null, title: null };
    durationSeconds = ytMeta.durationSeconds;
    ytMetaTitle = ytMeta.title;
  } else {
    input.onProgress?.('Using saved Cloud Video Material for instant AI answer...');
  }

  const segments: Array<{ startSec: number; endSec: number; label: string } | null> = [];
  if (
    !usableCachedMaterial &&
    videoId &&
    durationSeconds &&
    durationSeconds > LONG_VIDEO_SINGLE_PASS_LIMIT_SEC
  ) {
    const cappedDuration = Math.min(durationSeconds, MAX_SUPPORTED_VIDEO_DURATION_SEC);
    for (let start = 0; start < cappedDuration; start += VIDEO_SEGMENT_DURATION_SEC) {
      const end = Math.min(cappedDuration, start + VIDEO_SEGMENT_DURATION_SEC);
      if (end - start < 90 && segments.length > 0) {
        const last = segments[segments.length - 1]!;
        last.endSec = end;
        last.label = `${formatSecondsHhMmSs(last.startSec)} – ${formatSecondsHhMmSs(end)}`;
      } else {
        segments.push({
          startSec: start,
          endSec: end,
          label: `${formatSecondsHhMmSs(start)} – ${formatSecondsHhMmSs(end)}`,
        });
      }
    }
  } else {
    segments.push(null);
  }

  const totalSegments = segments.length;

  const languageRule = cleanComment
    ? 'LANGUAGE RULE: Follow any language instruction specified in the Student Additional Comment below. If no language is mentioned in the comment, match the exact primary teaching language used in the video (e.g., Hindi in Devanagari if taught in Hindi, English if taught in English, Hinglish if mixed).'
    : 'LANGUAGE RULE: Match the exact primary teaching language used in the video (Hindi in natural Devanagari script if taught in Hindi, clear English if taught in English). Keep scientific symbols and chemical formulas standard (use plain Unicode like x², H₂O, √, θ, → — NEVER raw LaTeX backslashes like \\frac or \\theta inside JSON strings).';

  const commentSection = cleanComment
    ? `\nSTUDENT ADDITIONAL COMMENT / SPECIAL INSTRUCTIONS (MUST OBEY CAREFULLY):\n"""\n${cleanComment}\n"""\n`
    : '';

  const ai = getGeminiClient();
  const perCallTimeoutMs = 135_000;
  const videoPriorityModels = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3-flash-preview',
    'gemini-3.1-flash-lite-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
  ];

  // Helper to execute a single Gemini call (either from saved Cloud Material OR directly on YouTube/URL)
  const runVideoModelCall = async (
    promptText: string,
    seg: { startSec: number; endSec: number; label: string } | null
  ): Promise<{ rawText: string; modelUsed: string; modelLabel: string }> => {
    const routed = await runAcrossPools<string>([
      {
        pool: 'vision_quiz',
        priorityIds: videoPriorityModels,
        execute: async (spec) => {
          if (usableCachedMaterial) {
            const materialPrompt = [
              'SAVED CLOUD VIDEO MATERIAL (Previously extracted from this lecture video — ground your entire response strictly in this saved study material without asking to re-watch the video):',
              '"""',
              usableCachedMaterial.extractedMaterial.slice(0, 75_000),
              '"""',
              '',
              promptText,
            ].join('\n');

            const config: Record<string, unknown> = {
              responseMimeType: 'application/json',
              maxOutputTokens: 16384,
            };
            try {
              const response = await withTimeout(
                ai.models.generateContent({
                  model: spec.id,
                  contents: materialPrompt,
                  config,
                }),
                95_000,
                `${spec.id} (Cloud Material)`
              );
              const rawText = (response.text ?? '').trim();
              if (!rawText) throw new Error(`${spec.id} returned an empty response.`);
              return rawText;
            } catch (primaryErr) {
              const fallbackRes = await withTimeout(
                ai.models.generateContent({
                  model: spec.id,
                  contents: materialPrompt,
                  config: { maxOutputTokens: 16384 },
                }),
                95_000,
                `${spec.id} (Cloud Material fallback)`
              );
              const fallbackText = (fallbackRes.text ?? '').trim();
              if (!fallbackText) throw primaryErr;
              return fallbackText;
            }
          }

          if (videoId) {
            const videoPartPlain: Record<string, unknown> = {
              fileData: { fileUri: canonicalUrl },
            };
            const videoPartWithMeta: Record<string, unknown> = seg
              ? {
                  fileData: { fileUri: canonicalUrl },
                  videoMetadata: {
                    startOffset: `${seg.startSec}s`,
                    endOffset: `${seg.endSec}s`,
                  },
                }
              : videoPartPlain;

            const config: Record<string, unknown> = {
              responseMimeType: 'application/json',
              maxOutputTokens: 16384,
            };
            // Avoid burning output token budget on thinking during large JSON MCQ quiz generation
            if (!isQuizAction && spec.thinkingLevel && !/gemini-4/i.test(spec.id)) {
              config.thinkingConfig = { thinkingLevel: spec.thinkingLevel };
            }

            try {
              const response = await withTimeout(
                ai.models.generateContent({
                  model: spec.id,
                  contents: { parts: [videoPartWithMeta, { text: promptText }] } as Parameters<
                    typeof ai.models.generateContent
                  >[0]['contents'],
                  config,
                }),
                perCallTimeoutMs,
                `${spec.id} (YouTube${seg ? ` ${seg.label}` : ''})`
              );
              const rawText = (response.text ?? '').trim();
              if (!rawText) throw new Error(`${spec.id} returned an empty video analysis response.`);
              return rawText;
            } catch (primaryErr) {
              const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
              if (/json|mime|thinking|invalid_argument|400|token|metadata|payload|unsupported/i.test(msg)) {
                // Fallback 1: Plain YouTube fileData without videoMetadata or responseMimeType
                try {
                  const fallbackRes = await withTimeout(
                    ai.models.generateContent({
                      model: spec.id,
                      contents: { parts: [videoPartPlain, { text: promptText }] } as Parameters<
                        typeof ai.models.generateContent
                      >[0]['contents'],
                      config: { maxOutputTokens: 16384 },
                    }),
                    perCallTimeoutMs,
                    `${spec.id} (YouTube plain fallback)`
                  );
                  const fallbackText = (fallbackRes.text ?? '').trim();
                  if (fallbackText) return fallbackText;
                } catch {
                  // Continue to URL-context + search fallback below
                }

                // Fallback 2: URL Context + Google Search grounded in YouTube URL & detected title
                try {
                  const urlFallbackRes = await withTimeout(
                    ai.models.generateContent({
                      model: spec.id,
                      contents: `${promptText}\n\nYouTube Lecture URL: ${canonicalUrl}${
                        ytMetaTitle ? `\nVideo Title: ${ytMetaTitle}` : ''
                      }`,
                      config: {
                        tools: [{ urlContext: {} }, { googleSearch: {} }],
                        maxOutputTokens: 16384,
                      },
                    }),
                    perCallTimeoutMs,
                    `${spec.id} (YouTube search fallback)`
                  );
                  const urlFallbackText = (urlFallbackRes.text ?? '').trim();
                  if (urlFallbackText) return urlFallbackText;
                } catch {
                  // Throw original error so router advances cleanly to the next model
                }
              }
              throw primaryErr;
            }
          } else {
            const response = await withTimeout(
              ai.models.generateContent({
                model: spec.id,
                contents: `${promptText}\n\nTarget Public Lecture/Video URL: ${canonicalUrl}`,
                config: {
                  tools: [{ urlContext: {} }, { googleSearch: {} }],
                  maxOutputTokens: 16384,
                },
              }),
              perCallTimeoutMs,
              `${spec.id} (URL context)`
            );
            const rawText = (response.text ?? '').trim();
            if (!rawText) throw new Error(`${spec.id} could not read content from that URL.`);
            return rawText;
          }
        },
      },
    ]);
    return {
      rawText: routed.result,
      modelUsed: routed.modelUsed,
      modelLabel: routed.modelLabel,
    };
  };

  // Accumulators across all segments
  let detectedVideoTitle = ytMetaTitle || '';
  let detectedSubject = usableCachedMaterial?.detectedSubject?.trim() || 'General';
  let detectedLanguage = usableCachedMaterial?.detectedLanguage?.trim() || 'auto';
  let suggestedTitle = '';
  const allSummaries: string[] = [];
  const allTopics = new Set<string>(
    Array.isArray(usableCachedMaterial?.topicsCovered) ? usableCachedMaterial!.topicsCovered : []
  );
  const allMarkdownSections: string[] = [];
  const allImportantQuestions: VideoImportantQuestionDraft[] = [];
  const allQuizDrafts: IncomingQuestionDraft[] = [];
  let lastModelUsed = 'gemini-2.5-flash';
  let lastModelLabel = 'Gemini 2.5 Flash';
  let segmentsProcessed = 0;

  // Safe batch cap of 20 MCQs per single Gemini JSON call prevents mid-JSON truncation completely!
  const MAX_SAFE_VIDEO_BATCH = 20;
  const perSegmentQuota = isAllFromVideo
    ? Math.min(MAX_SAFE_VIDEO_BATCH, Math.max(12, Math.ceil(60 / Math.max(1, totalSegments))))
    : Math.min(MAX_SAFE_VIDEO_BATCH, Math.max(6, Math.ceil(targetTotalQuestions / Math.max(1, totalSegments))));

  const buildPromptForCall = (
    seg: { startSec: number; endSec: number; label: string } | null,
    segIdx: number,
    batchQuestionsNeeded: number,
    alreadyHaveCount: number,
    avoidList: string[]
  ): string => {
    const segScopeLine = usableCachedMaterial
      ? `SOURCE SCOPE: Use the SAVED CLOUD VIDEO MATERIAL provided above (extracted from "${detectedVideoTitle || canonicalUrl}") as your complete source of truth.`
      : seg
        ? `SEGMENT SCOPE (PART ${segIdx + 1} OF ${totalSegments}): Focus strictly on the video segment from ${seg.label}. Analyze BOTH visual board/slides/on-screen questions AND spoken audio in this time range.`
        : videoId
          ? 'Analyze BOTH the visual content (blackboard/whiteboard writing, slides, on-screen questions, diagrams, formulas) AND the spoken audio lecture throughout the ENTIRE YouTube video from start to finish.'
          : `Inspect the provided public lecture/video webpage URL (${canonicalUrl}) using URL context and search tools to identify every topic, concept, formula, and question taught in it.`;

    const avoidBlock =
      avoidList.length > 0
        ? `\nDO NOT REPEAT OR PARAPHRASE ANY OF THESE ALREADY-CREATED QUESTIONS:\n${avoidList
            .slice(-45)
            .map((q, i) => `${i + 1}. ${q.slice(0, 120)}`)
            .join('\n')}\n`
        : '';

    let actionDirective = '';
    let jsonShapeInstruction = '';

    if (action === 'make_quiz') {
      actionDirective = [
        `TASK: MAKE QUIZ (Comprehensive Video Quiz)`,
        isAllFromVideo
          ? `- Extract EVERY SINGLE question solved on screen/spoken by the teacher AND create MCQs for every core topic/formula taught in this ${seg ? 'segment' : 'video'} (aim for ${batchQuestionsNeeded} distinct, thorough MCQs here).`
          : `- Create ${batchQuestionsNeeded} high-quality, non-duplicate MCQs from this ${seg ? 'segment' : 'video'} (${alreadyHaveCount} created so far toward ${targetTotalQuestions} total).`,
        `- Prioritize actual questions solved on screen/spoken in the lecture first, then cover all key taught concepts, definitions, and formulas.`,
        `- Every question MUST have exactly 4 plausible options, 1 objectively verified integer correctIndex (0, 1, 2, or 3), crisp 1-2 sentence explanation, short hint, conceptTag, flashcardFront, and flashcardBack.`,
        `- Mark isImportantFlashcard: true ONLY for the top 30-40% most exam-critical questions.`,
        `- Keep JSON strictly valid: NEVER put raw unescaped LaTeX backslashes (use Unicode symbols like x², √, θ, π, →).`,
      ].join('\n');

      jsonShapeInstruction = `Return ONLY a valid JSON object (no markdown fences, no surrounding prose) matching:
{
  "videoTitle": "Exact or concise title of the lecture video",
  "detectedSubject": "Subject name e.g. Physics, Chemistry, Biology, Mathematics, Hindi, History, General",
  "detectedLanguage": "Hindi or English or Hinglish",
  "suggestedTitle": "Concise 4-8 word quiz title",
  "summary": "2 sentence overview of what this segment/video teaches",
  "topicsCovered": ["Topic 1", "Topic 2"],
  "questions": [
    {
      "question": "Clear exam-grade MCQ question",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Crisp 1-2 sentence explanation grounded in the video",
      "hint": "Short clue without giving away the answer",
      "importance": "high",
      "isImportantFlashcard": true,
      "importanceReason": "Short 2-5 word reason why it matters for exams",
      "conceptTag": "Specific sub-topic from the video",
      "flashcardFront": "Active recall prompt",
      "flashcardBack": "Concise direct answer"
    }
  ]
}`;
    } else if (action === 'important_quiz') {
      actionDirective = [
        `TASK: QUIZ OF IMPORTANT QUESTIONS (High-Yield Exam Only)`,
        `- Filter STRICTLY for ONLY the most important, high-yield, frequently asked board/competitive exam questions, formulas, exceptions, and numericals taught in this ${seg ? 'segment' : 'video'}.`,
        `- Create ${batchQuestionsNeeded} high-yield MCQs (${alreadyHaveCount} created so far).`,
        `- Set importance: "high" and isImportantFlashcard: true for EVERY question, with a crisp importanceReason.`,
        `- Keep JSON strictly valid: NEVER put raw unescaped LaTeX backslashes (use Unicode symbols like x², √, θ, π, →).`,
      ].join('\n');

      jsonShapeInstruction = `Return ONLY a valid JSON object (no markdown fences, no surrounding prose) matching:
{
  "videoTitle": "Exact or concise title of the lecture video",
  "detectedSubject": "Subject name",
  "detectedLanguage": "Hindi or English or Hinglish",
  "suggestedTitle": "Important Qs: <concise video topic>",
  "summary": "2 sentence summary of the highest-yield exam areas",
  "topicsCovered": ["High-yield topic 1", "High-yield topic 2"],
  "questions": [
    {
      "question": "High-yield exam MCQ from the video",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Clear verified explanation",
      "hint": "Short memory cue",
      "importance": "high",
      "isImportantFlashcard": true,
      "importanceReason": "Why this question is high-yield for exams",
      "conceptTag": "Specific concept name",
      "flashcardFront": "Short recall question",
      "flashcardBack": "Direct answer"
    }
  ]
}`;
    } else if (action === 'important_questions') {
      actionDirective = [
        `TASK: IMPORTANT QUESTIONS (Curated Exam Q&A Bank)`,
        `- Extract the most important, high-yield questions and problems taught in this ${seg ? 'segment' : 'video'} (${seg ? '6 to 10' : '10 to 18'} crisp Q&As).`,
        `- For each item, provide: clear question, complete accurate answer (with steps/formulas), why it is important (reason), conceptTag, and approximate timestamp.`,
      ].join('\n');

      jsonShapeInstruction = `Return ONLY a valid JSON object (no surrounding prose) matching:
{
  "videoTitle": "Exact or concise title of the lecture video",
  "detectedSubject": "Subject name",
  "detectedLanguage": "Hindi or English or Hinglish",
  "suggestedTitle": "Important Questions · <topic>",
  "summary": "2 sentence overview of key exam focus areas",
  "topicsCovered": ["Topic 1", "Topic 2"],
  "importantQuestions": [
    {
      "question": "Important exam question from the video",
      "answer": "Complete, clear, student-friendly answer with formulas/steps",
      "reason": "Why this is important",
      "conceptTag": "Sub-topic name",
      "timestamp": "Optional mm:ss or hh:mm:ss timestamp"
    }
  ]
}`;
    } else if (action === 'explain') {
      actionDirective = [
        `TASK: FULL EXPLANATION OF THE ${seg ? `SEGMENT (${seg.label})` : 'VIDEO'}`,
        `- Explain EVERY topic, concept, definition, formula, derivation, and question taught in this ${seg ? 'time segment' : 'video'} in a structured, crystal-clear, student-friendly way.`,
        `- Organize with ## Headings, bullet points, step-by-step solved examples, formulas in clean Unicode, and rich semantic emphasis on key points.`,
      ].join('\n');

      jsonShapeInstruction = `Return ONLY a valid JSON object (no surrounding prose) matching:
{
  "videoTitle": "Exact or concise title of the lecture video",
  "detectedSubject": "Subject name",
  "detectedLanguage": "Hindi or English or Hinglish",
  "suggestedTitle": "Full Explanation · <topic>",
  "summary": "2 sentence overview",
  "topicsCovered": ["Topic 1", "Topic 2"],
  "markdownContent": "## Topic Name\\nDetailed structured explanation..."
}`;
    } else {
      actionDirective = [
        `TASK: SUMMARIZE THE ${seg ? `SEGMENT (${seg.label})` : 'VIDEO'} (Crisp Revision Notes)`,
        `- Produce crisp, high-retention revision notes: key concepts, formulas/definitions, questions solved + answers, and exam takeaways.`,
      ].join('\n');

      jsonShapeInstruction = `Return ONLY a valid JSON object (no surrounding prose) matching:
{
  "videoTitle": "Exact or concise title of the lecture video",
  "detectedSubject": "Subject name",
  "detectedLanguage": "Hindi or English or Hinglish",
  "suggestedTitle": "Summary · <topic>",
  "summary": "2 sentence quick summary",
  "topicsCovered": ["Topic 1", "Topic 2"],
  "markdownContent": "## Key Takeaways\\n- ..."
}`;
    }

    return [
      'You are StudyQuiz AI — an expert Indian exam & school study mentor analyzing an educational video link.',
      segScopeLine,
      academicContext,
      !isQuizAction ? RICH_FORMATTING_DIRECTIVE : '',
      languageRule,
      commentSection,
      avoidBlock,
      actionDirective,
      jsonShapeInstruction,
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const ingestParsedSegment = (
    rawText: string,
    seg: { startSec: number; endSec: number; label: string } | null,
    segIdx: number
  ): number => {
    const { ok: parsedOk, data: parsed } = parseVideoResponseJson(rawText);

    if (!parsedOk && (action === 'explain' || action === 'summarize')) {
      const cleanText = formatMathAndChemistry(rawText.trim());
      if (cleanText) {
        const prefix = seg ? `## Part ${segIdx + 1} (${seg.label})\n\n` : '';
        allMarkdownSections.push(`${prefix}${cleanText}`);
        return 1;
      }
      return 0;
    }

    if (!parsedOk) return 0;

    if (!detectedVideoTitle && typeof parsed.videoTitle === 'string' && parsed.videoTitle.trim()) {
      detectedVideoTitle = formatMathAndChemistry(parsed.videoTitle.trim()).slice(0, 130);
    }
    if (
      detectedSubject === 'General' &&
      typeof parsed.detectedSubject === 'string' &&
      parsed.detectedSubject.trim()
    ) {
      detectedSubject = parsed.detectedSubject.trim().slice(0, 60);
    }
    if (
      detectedLanguage === 'auto' &&
      typeof parsed.detectedLanguage === 'string' &&
      parsed.detectedLanguage.trim()
    ) {
      detectedLanguage = parsed.detectedLanguage.trim().slice(0, 40);
    }
    if (!suggestedTitle && typeof parsed.suggestedTitle === 'string' && parsed.suggestedTitle.trim()) {
      suggestedTitle = formatMathAndChemistry(parsed.suggestedTitle.trim()).slice(0, 110);
    }
    if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
      allSummaries.push(formatMathAndChemistry(parsed.summary.trim()));
    }
    if (Array.isArray(parsed.topicsCovered)) {
      for (const t of parsed.topicsCovered) {
        const cleanT = formatMathAndChemistry(String(t ?? '').trim());
        if (cleanT) allTopics.add(cleanT);
      }
    }

    if (isQuizAction) {
      const candidateList =
        (Array.isArray(parsed.questions) && parsed.questions) ||
        (Array.isArray(parsed.mcqs) && parsed.mcqs) ||
        (Array.isArray(parsed.quiz) && parsed.quiz) ||
        (Array.isArray(parsed.items) && parsed.items) ||
        [];

      const mapped: IncomingQuestionDraft[] = [];
      for (const rawItem of candidateList) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const q = rawItem as Record<string, unknown>;
        const qTextRaw =
          typeof q.question === 'string'
            ? q.question
            : typeof q.prompt === 'string'
              ? q.prompt
              : typeof q.q === 'string'
                ? q.q
                : '';
        const cleanQ = formatMathAndChemistry(qTextRaw.trim());
        if (!cleanQ) continue;

        const opts = normalizeFlexibleOptions(q.options ?? q.choices);
        if (!opts) continue;

        const safeCorrect = resolveFlexibleCorrectIndex(q, opts);
        const isHigh = action === 'important_quiz' || q.importance === 'high';
        mapped.push({
          question: cleanQ,
          options: opts,
          correctIndex: safeCorrect,
          explanation: formatMathAndChemistry(
            (typeof q.explanation === 'string' && q.explanation.trim()
              ? q.explanation
              : 'Grounded in the lecture video.'
            ).trim()
          ),
          hint: formatMathAndChemistry(
            (typeof q.hint === 'string' && q.hint.trim()
              ? q.hint
              : 'Recall the key concept taught in the video.'
            ).trim()
          ),
          importance: isHigh ? 'high' : 'medium',
          isImportantFlashcard:
            action === 'important_quiz' ? true : Boolean(q.isImportantFlashcard),
          importanceReason: formatMathAndChemistry(
            (
              (typeof q.importanceReason === 'string' ? q.importanceReason : '') ||
              (action === 'important_quiz' ? 'High-Yield Video Question' : '')
            ).trim()
          ),
          conceptTag: formatMathAndChemistry(
            ((typeof q.conceptTag === 'string' && q.conceptTag.trim()) || detectedSubject).trim()
          ),
          sourceLabel: detectedVideoTitle || 'Lecture Video',
          sourceType: 'video',
          flashcardFront: formatMathAndChemistry(
            ((typeof q.flashcardFront === 'string' && q.flashcardFront.trim()) || cleanQ).trim()
          ),
          flashcardBack: formatMathAndChemistry(
            (
              (typeof q.flashcardBack === 'string' && q.flashcardBack.trim()) ||
              opts[safeCorrect]
            ).trim()
          ),
        });
      }

      const uniqueNew = deduplicateQuestions(allQuizDrafts, mapped);
      allQuizDrafts.push(...uniqueNew);
      return uniqueNew.length;
    }

    if (action === 'important_questions') {
      const rawImp =
        (Array.isArray(parsed.importantQuestions) && parsed.importantQuestions) ||
        (Array.isArray(parsed.important_questions) && parsed.important_questions) ||
        [];
      const items = rawImp
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).question === 'string' &&
            String((item as Record<string, unknown>).question).trim().length > 0
        )
        .map((item, idx) => ({
          id: `vid-imp-${segIdx + 1}-${idx + 1}-${Date.now().toString(36)}`,
          question: formatMathAndChemistry(String(item.question).trim()),
          answer: formatMathAndChemistry(
            String(item.answer || 'Refer to the core lecture explanation.').trim()
          ),
          reason: formatMathAndChemistry(String(item.reason || 'High-Yield Exam Topic').trim()),
          conceptTag: formatMathAndChemistry(String(item.conceptTag || detectedSubject).trim()),
          timestamp:
            typeof item.timestamp === 'string' && item.timestamp.trim()
              ? item.timestamp.trim()
              : seg
                ? seg.label
                : undefined,
        }));
      allImportantQuestions.push(...items);
      return items.length;
    }

    const md = formatMathAndChemistry(
      String(parsed.markdownContent || parsed.summary || '').trim()
    );
    if (md) {
      const prefix = seg ? `## Part ${segIdx + 1} (${seg.label})\n\n` : '';
      allMarkdownSections.push(`${prefix}${md}`);
      return 1;
    }
    return 0;
  };

  // Step 2: Process every video segment (or single fast pass when using saved Cloud Material)
  let lastSegmentError: unknown = null;
  for (let segIdx = 0; segIdx < totalSegments; segIdx += 1) {
    const seg = segments[segIdx];
    if (isQuizAction && !isAllFromVideo && allQuizDrafts.length >= targetTotalQuestions) {
      break;
    }

    const progressLabel = usableCachedMaterial
      ? 'Generating answer from saved Cloud Video Material...'
      : seg
        ? `Analyzing Part ${segIdx + 1} of ${totalSegments} (${seg.label})...`
        : `Analyzing lecture video with Gemini AI...`;
    input.onProgress?.(progressLabel);

    const remainingNeeded = isAllFromVideo
      ? perSegmentQuota
      : Math.max(5, Math.min(MAX_SAFE_VIDEO_BATCH, targetTotalQuestions - allQuizDrafts.length));

    const promptText = buildPromptForCall(
      seg,
      segIdx,
      totalSegments > 1
        ? Math.min(perSegmentQuota, remainingNeeded)
        : Math.min(MAX_SAFE_VIDEO_BATCH, remainingNeeded),
      allQuizDrafts.length,
      allQuizDrafts.map((q) => q.question)
    );

    try {
      const callRes = await runVideoModelCall(promptText, seg);
      lastModelUsed = callRes.modelUsed;
      lastModelLabel = callRes.modelLabel;
      let added = ingestParsedSegment(callRes.rawText, seg, segIdx);

      // Self-healing single retry if quiz JSON came back empty/unparseable on first try
      if (added === 0 && isQuizAction) {
        input.onProgress?.('Retrying structured quiz extraction for clean MCQs...');
        const compactRetryPrompt = buildPromptForCall(
          seg,
          segIdx,
          Math.min(12, remainingNeeded),
          allQuizDrafts.length,
          allQuizDrafts.map((q) => q.question)
        );
        const retryRes = await runVideoModelCall(compactRetryPrompt, seg);
        lastModelUsed = retryRes.modelUsed;
        lastModelLabel = retryRes.modelLabel;
        added = ingestParsedSegment(retryRes.rawText, seg, segIdx);
      }

      if (added > 0) {
        segmentsProcessed += 1;
      }
      if (segIdx + 1 < totalSegments) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (err) {
      lastSegmentError = err;
      if (segmentsProcessed > 0) {
        break;
      }
      throw err;
    }
  }

  // Step 3: For large requested quiz counts (e.g., 50, 70, 100, Max 150, Other 250+),
  // run clean follow-up non-duplicate batches until targetTotalQuestions is reached!
  if (
    isQuizAction &&
    !isAllFromVideo &&
    allQuizDrafts.length > 0 &&
    allQuizDrafts.length < targetTotalQuestions
  ) {
    let extraRound = 0;
    const maxExtraRounds = Math.min(
      14,
      Math.ceil((targetTotalQuestions - allQuizDrafts.length) / 16) + 2
    );
    while (allQuizDrafts.length < targetTotalQuestions && extraRound < maxExtraRounds) {
      extraRound += 1;
      const remaining = targetTotalQuestions - allQuizDrafts.length;
      const batchAsk = Math.min(MAX_SAFE_VIDEO_BATCH, remaining);
      const segForRound = segments[extraRound % totalSegments];
      input.onProgress?.(
        `Generating questions ${allQuizDrafts.length + 1}–${Math.min(
          targetTotalQuestions,
          allQuizDrafts.length + batchAsk
        )} of ${targetTotalQuestions}...`
      );
      const promptText = buildPromptForCall(
        segForRound,
        extraRound % totalSegments,
        batchAsk,
        allQuizDrafts.length,
        allQuizDrafts.map((q) => q.question)
      );
      try {
        const callRes = await runVideoModelCall(promptText, segForRound);
        lastModelUsed = callRes.modelUsed;
        lastModelLabel = callRes.modelLabel;
        const added = ingestParsedSegment(callRes.rawText, segForRound, extraRound % totalSegments);
        if (added === 0) break;
        await new Promise((r) => setTimeout(r, 1200));
      } catch {
        break;
      }
    }
  }

  const finalVideoTitle =
    detectedVideoTitle ||
    ytMetaTitle ||
    (videoId ? `YouTube Lecture (${videoId})` : parsedUrl.hostname);
  const finalSuggestedTitle = suggestedTitle || finalVideoTitle.slice(0, 110);
  const topicsList = [...allTopics].slice(0, 30);
  const mergedSummary =
    allSummaries.slice(0, 2).join(' ') ||
    usableCachedMaterial?.summary ||
    `Analyzed "${finalVideoTitle}"${totalSegments > 1 ? ` across ${segmentsProcessed}/${totalSegments} timed segments` : ''}.`;

  const fromCloudCache: 'material_ai' | undefined = usableCachedMaterial ? 'material_ai' : undefined;

  if (isQuizAction) {
    const trimmedQuestions = isAllFromVideo
      ? allQuizDrafts.slice(0, MAX_TOTAL_VIDEO_QUESTIONS)
      : allQuizDrafts.slice(0, targetTotalQuestions);

    if (trimmedQuestions.length === 0) {
      throw (
        lastSegmentError ??
        new Error(
          'No quiz questions could be extracted from this link. Make sure the video is a public educational YouTube video and try again.'
        )
      );
    }

    if (action === 'make_quiz') {
      enforceSelectiveFlashcardsOnDrafts(trimmedQuestions);
    }

    const quizParts = splitQuestionsIntoQuizParts(
      trimmedQuestions,
      finalSuggestedTitle,
      MAX_QUESTIONS_PER_VIDEO_QUIZ
    );

    const extractedMaterial = buildExtractedMaterialDigest({
      videoTitle: finalVideoTitle,
      detectedSubject,
      detectedLanguage,
      summary: mergedSummary,
      topicsCovered: topicsList,
      questions: trimmedQuestions,
      existingMaterial: usableCachedMaterial?.extractedMaterial,
    });

    return {
      action,
      videoUrl: canonicalUrl,
      videoId,
      sourceKind,
      videoTitle: finalVideoTitle,
      durationSeconds,
      segmentsProcessed: Math.max(1, segmentsProcessed),
      totalSegments,
      detectedSubject,
      detectedLanguage,
      suggestedTitle: finalSuggestedTitle,
      summary:
        quizParts.length > 1
          ? `Generated ${trimmedQuestions.length} questions split cleanly into ${quizParts.length} quizzes (max ${MAX_QUESTIONS_PER_VIDEO_QUIZ} Qs each).`
          : mergedSummary,
      topicsCovered: topicsList,
      extractedMaterial,
      fromCloudCache,
      questions: trimmedQuestions,
      quizParts,
      modelUsed: lastModelUsed,
      modelLabel: lastModelLabel,
    };
  }

  if (action === 'important_questions') {
    if (allImportantQuestions.length === 0) {
      throw (
        lastSegmentError ??
        new Error(
          'Could not extract important questions from this video link. Please verify the video is public and try again.'
        )
      );
    }
    const extractedMaterial = buildExtractedMaterialDigest({
      videoTitle: finalVideoTitle,
      detectedSubject,
      detectedLanguage,
      summary: mergedSummary,
      topicsCovered: topicsList,
      importantQuestions: allImportantQuestions,
      existingMaterial: usableCachedMaterial?.extractedMaterial,
    });
    return {
      action,
      videoUrl: canonicalUrl,
      videoId,
      sourceKind,
      videoTitle: finalVideoTitle,
      durationSeconds,
      segmentsProcessed: Math.max(1, segmentsProcessed),
      totalSegments,
      detectedSubject,
      detectedLanguage,
      suggestedTitle: finalSuggestedTitle,
      summary: mergedSummary,
      topicsCovered: topicsList,
      extractedMaterial,
      fromCloudCache,
      importantQuestions: allImportantQuestions,
      modelUsed: lastModelUsed,
      modelLabel: lastModelLabel,
    };
  }

  const combinedMarkdown = allMarkdownSections.join('\n\n---\n\n').trim();
  if (!combinedMarkdown) {
    throw (
      lastSegmentError ??
      new Error(
        'AI could not generate lecture notes for this link. Please check that the video is public and try again.'
      )
    );
  }

  const partialNotice =
    totalSegments > 1 && segmentsProcessed < totalSegments
      ? `\n\n> **Note:** Covered ${segmentsProcessed} of ${totalSegments} segments before reaching free-tier rate limits. You can ask for any remaining timestamp range in Additional Comment!`
      : '';

  const finalMarkdown = `${combinedMarkdown}${partialNotice}`;
  const extractedMaterial = buildExtractedMaterialDigest({
    videoTitle: finalVideoTitle,
    detectedSubject,
    detectedLanguage,
    summary: mergedSummary,
    topicsCovered: topicsList,
    markdownContent: finalMarkdown,
    existingMaterial: usableCachedMaterial?.extractedMaterial,
  });

  return {
    action,
    videoUrl: canonicalUrl,
    videoId,
    sourceKind,
    videoTitle: finalVideoTitle,
    durationSeconds,
    segmentsProcessed: Math.max(1, segmentsProcessed),
    totalSegments,
    detectedSubject,
    detectedLanguage,
    suggestedTitle: finalSuggestedTitle,
    summary: mergedSummary,
    topicsCovered: topicsList,
    extractedMaterial,
    fromCloudCache,
    markdownContent: finalMarkdown,
    modelUsed: lastModelUsed,
    modelLabel: lastModelLabel,
  };
}

export async function askVideoTopicWithGemini(params: {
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
  studentClass?: string | null;
}): Promise<{
  reply: string;
  modelUsed: string;
  modelLabel: string;
}> {
  const cleanPrompt = params.prompt.trim().slice(0, 2000);
  if (!cleanPrompt) {
    throw new Error('Please type a question or task first.');
  }

  const contextParts: string[] = [];
  if (params.videoTitle) contextParts.push(`VIDEO TITLE: ${params.videoTitle}`);
  if (params.detectedSubject) contextParts.push(`SUBJECT: ${params.detectedSubject}`);
  if (params.detectedLanguage) contextParts.push(`VIDEO LANGUAGE: ${params.detectedLanguage}`);
  if (params.videoUrl) contextParts.push(`VIDEO LINK: ${params.videoUrl}`);
  if (params.topicsCovered && params.topicsCovered.length > 0) {
    contextParts.push(`TOPICS COVERED: ${params.topicsCovered.slice(0, 25).join(', ')}`);
  }
  if (params.summary) {
    contextParts.push(`VIDEO SUMMARY:\n${params.summary.slice(0, 3000)}`);
  }
  if (params.extractedMaterial) {
    contextParts.push(
      `EXTRACTED VIDEO STUDY MATERIAL:\n${params.extractedMaterial.slice(0, 40_000)}`
    );
  }
  if (params.responseContext) {
    contextParts.push(
      `CURRENT RESPONSE SHOWN TO STUDENT:\n${params.responseContext.slice(0, 18_000)}`
    );
  }

  const historyLines = (params.history ?? [])
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Student' : 'AI Tutor'}: ${m.text.slice(0, 2000)}`)
    .join('\n\n');

  const classNote =
    params.studentClass && params.studentClass !== 'All Classes'
      ? `Student Class / Exam Target: ${params.studentClass}.`
      : '';

  const fullPrompt = [
    'You are StudyQuiz AI Tutor helping a student right after they analyzed a lecture video link.',
    classNote,
    'The student is now asking a follow-up question OR giving you a study task based on this video topic (such as simpler explanation, Hindi/English translation, memory tricks, exam answers, numerical solving, extra practice questions, revision sheet, comparisons, etc.).',
    '',
    'RULES:',
    '1. Ground your answer accurately in the video context and extracted material provided below; if the student asks to expand slightly on the same topic for clarity or exam prep, give accurate textbook-verified help.',
    '2. Reply in the same language the student used in their question (if they write in Hindi/Hinglish, reply clearly in natural Hindi/Hinglish; if English, reply in clear English; otherwise match the video language).',
    '3. Format cleanly with headings, bullet points, bold key terms, and readable Unicode math/chemistry symbols (x², H₂O, √, θ, →).',
    '4. Be direct, thorough, student-friendly, and genuinely helpful.',
    '',
    '=== VIDEO CONTEXT ===',
    contextParts.join('\n\n'),
    historyLines ? `\n=== PREVIOUS FOLLOW-UP CONVERSATION ===\n${historyLines}` : '',
    `\n=== STUDENT'S NEW QUESTION / TASK ===\n${cleanPrompt}`,
  ]
    .filter(Boolean)
    .join('\n');

  const ai = getGeminiClient();
  const priorityIds = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3-flash-preview',
    'gemini-3.1-flash-lite-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
  ];

  const routed = await runAcrossPools<string>([
    {
      pool: 'vision_quiz',
      priorityIds,
      execute: async (spec) => {
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: fullPrompt,
            config: {
              maxOutputTokens: 8192,
            },
          }),
          75_000,
          `${spec.id} (Video Ask)`
        );
        const text = (response.text ?? '').trim();
        if (!text) {
          throw new Error(`${spec.id} returned an empty response.`);
        }
        return text;
      },
    },
    {
      pool: 'text_high_quota',
      execute: async (spec) => {
        const compactPrompt = fullPrompt.slice(0, 14_000);
        const response = await withTimeout(
          ai.models.generateContent({
            model: spec.id,
            contents: compactPrompt,
            config: {
              maxOutputTokens: 4096,
            },
          }),
          60_000,
          `${spec.id} (Video Ask Backup)`
        );
        const text = (response.text ?? '').trim();
        if (!text) {
          throw new Error(`${spec.id} returned an empty response.`);
        }
        return text;
      },
    },
  ]);

  return {
    reply: formatMathAndChemistry(routed.result),
    modelUsed: routed.modelUsed,
    modelLabel: routed.modelLabel,
  };
}





