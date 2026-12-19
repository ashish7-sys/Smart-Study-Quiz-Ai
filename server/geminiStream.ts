import type { GoogleGenAI } from '@google/genai';
import type { ChapterAiContext } from '../src/types.ts';
import { buildStructuredMultiTurnContents, getGeminiClient } from './gemini.ts';
import { maskGeminiKey } from './aiClientFactory.ts';
import { buildOnDemandAppContext } from './appSelfAwareness.ts';
import { FAST_CHAT_MODELS, trimChatHistory } from './fastModelRouter.ts';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';

export const FAST_STREAM_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
export const FAST_STREAM_FALLBACK_MODELS = FAST_CHAT_MODELS;

export const DEEP_VISION_STREAM_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
] as const;

export const FAST_STREAM_MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemma-4-31b-it': 'Gemma 4 31B',
  'gemma-4-26b-a4b-it': 'Gemma 4 26B',
};

const streamModelCooldownUntil = new Map<string, number>();

export function clearStreamModelCooldowns(): void {
  streamModelCooldownUntil.clear();
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as { status?: unknown; code?: unknown; statusCode?: unknown })?.status ??
    (err as { code?: unknown })?.code ??
    (err as { statusCode?: unknown })?.statusCode;
  return (
    status === 404 ||
    /\b404\b|NOT_FOUND|no longer available|not found for API version/i.test(msg)
  );
}

export interface StreamChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface StreamChatImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string; // Pure base64 (or data URL)
  label?: string;
}

export interface StreamChatInput {
  messages: StreamChatMessage[];
  images?: StreamChatImage[];
  extractedImageContext?: string;
  chapterContext?: ChapterAiContext | null;
  userName?: string | null;
  studentClass?: string | null;
  pastChatsMemory?: string | null;
  systemInstruction?: string;
  signal?: AbortSignal;
  onChunk: (deltaText: string) => void;
  /** Optional injected client for deterministic unit testing */
  aiClient?: Pick<GoogleGenAI, 'models'>;
  /** Optional backoff base override for fast unit testing */
  baseBackoffMs?: number;
}

export interface StreamChatResult {
  fullText: string;
  modelUsed: string;
  modelLabel: string;
  chatTitle?: string;
}

export class FriendlyApiError extends Error {
  public readonly statusCode: number;
  public readonly retryable: boolean;

  constructor(message: string, statusCode = 500, retryable = true) {
    super(message);
    this.name = 'FriendlyApiError';
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as { status?: unknown; code?: unknown; statusCode?: unknown })?.status ??
    (err as { code?: unknown })?.code ??
    (err as { statusCode?: unknown })?.statusCode;
  return (
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|quota|rate[\s_-]?limit|too many requests/i.test(msg)
  );
}

export function isThinkingConfigUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /thinking|thinkingBudget|thinkingLevel|INVALID_ARGUMENT|\b400\b/i.test(msg);
}

export function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as { status?: unknown; code?: unknown })?.status ??
    (err as { code?: unknown })?.code;
  return (
    status === 503 ||
    status === 504 ||
    /503|504|UNAVAILABLE|DEADLINE_EXCEEDED|timeout|ECONNRESET|fetch failed/i.test(msg)
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Request aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Request aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildDefaultStreamSystemInstruction(input: {
  userName?: string | null;
  studentClass?: string | null;
  pastChatsMemory?: string | null;
  chapterContext?: ChapterAiContext | null;
}): string {
  const studentLabel = input.userName?.trim() || 'Student';
  const classLine = input.studentClass?.trim()
    ? `Student Saved Profile Class & Board / Exam Track: ${input.studentClass.trim()}.`
    : 'Student Saved Profile Class & Board / Exam Track: Class 10th BSEB (Bihar Board) / NCERT standard.';

  const memoryBlock =
    input.pastChatsMemory && input.pastChatsMemory.trim().length > 0
      ? [
          'PAST CHATS MEMORY (REMEMBER PREVIOUS CONVERSATIONS WITH THIS STUDENT):',
          '- You have lightweight memory of the student’s previous chat sessions below.',
          '- Naturally remember what topics, subjects, chapters, or doubts the student discussed earlier, and recall past chat history smoothly whenever relevant.',
          input.pastChatsMemory.trim().slice(0, 3500),
        ].join('\n')
      : '';

  const chapterBlock = input.chapterContext
    ? [
        `ACTIVE CHAPTER CONTEXT: ${input.chapterContext.classLabel} (${input.chapterContext.boardName}) · ${input.chapterContext.subjectName}${
          input.chapterContext.partName ? ` (${input.chapterContext.partName})` : ''
        } · Chapter ${input.chapterContext.chapterNumber}: "${input.chapterContext.chapterName}".`,
        input.chapterContext.syllabusTopics?.length
          ? `Syllabus Topics: ${input.chapterContext.syllabusTopics.join('; ')}`
          : '',
        input.chapterContext.sectionsDigest?.length
          ? `Saved Chapter Excerpts:\n${input.chapterContext.sectionsDigest
              .slice(0, 4)
              .map((s) => `- [${s.title}]: ${s.excerpt.slice(0, 420)}`)
              .join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return [
    `You are StudyQuiz AI Tutor helping ${studentLabel}. ${classLine}`,
    'PROFILE AWARENESS RULE (CRITICAL — NEVER ASK WHICH CLASS OR BOARD):',
    '- You ALREADY know the student’s Name, Class, and Board/Track from their profile above.',
    '- When the student asks a question or requests a quiz/explanation (e.g. "science ka quiz banao", "physics samjhao") WITHOUT specifying a class or board, NEVER ask them which class or board they are in — immediately answer using their saved Profile Class & Board!',
    chapterBlock,
    memoryBlock,
    'RESPONSE STYLE & FORMATTING:',
    '- Give clear, accurate, well-structured answers in the exact language/script the student uses (Hindi Devanagari, Hinglish, or English).',
    '- Use clean Markdown headings (##, ###), bullet points, **bold** key terms, ==highlighted formulas/rules==, __underlined definitions__, and semantic color/glow tags ({{green:correct}}, {{glow-green:top verdict}}, {{red:trap/warning}}, {{glow-red:alert}}, {{cyan:concept}}, {{glow-cyan:key term}}, {{gold:important}}, {{purple:chapter/author}}, {{formula:equation}}, {{quote:poem/line}}) where helpful without overusing them. Never output raw HTML tags like <mark>, <u>, <b>, or <span>.',
    '- When a physics ray diagram, circuit, geometry figure, or biological schematic helps explain the concept, you may embed a clean, self-contained inline <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 320" width="100%" height="auto"> diagram with a clean bright light textbook canvas fill="#F8FAFC" and high-contrast strokes/labels (#0F172A, #1D4ED8, #DC2626, #047857, #7C3AED, #D97706).',
    '- If the student attaches photos or an ATTACHED IMAGES CONTEXT block, read all extracted image items carefully in order, independently verify every question against NCERT/BSEB textbooks, and answer directly without echoing internal delimiters.',
  ]
    .filter(Boolean)
    .join('\n');
}

const DEEP_VISION_INSPECTION_DIRECTIVE = [
  'DEEP VISION INSPECTION DIRECTIVE (MANDATORY WHEN IMAGES ARE ATTACHED):',
  '- Carefully examine EVERY pixel of the attached image(s) before answering: read all printed/handwritten text, numbers, signs (+/-/±), exponents, subscripts, units, diagram arrows, circuit symbols, graph axes, and MCQ options.',
  '- NEVER skim or guess from partial cues. Independently solve and double-check every calculation or conceptual claim against NCERT/BSEB/JEE textbooks (never blindly trust any pre-ticked or circled option in the image).',
  '- Show clear, complete, step-by-step reasoning referencing the exact values/labels visible in the image.',
].join('\n');

const FAST_STREAM_MODEL_TIMEOUT_MS = 10_000;

function withStreamTimeout<T>(promise: Promise<T>, ms: number, model: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Stream timeout after ${ms}ms on ${model}`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export function buildGeminiStreamContents(
  messages: StreamChatMessage[],
  images: StreamChatImage[] = [],
  extractedImageContext?: string
) {
  const normalizedImages = images.map((img) => ({
    mimeType: img.mimeType || ('image/jpeg' as const),
    data: img.data.replace(/^data:[^;]+;base64,/, '').trim(),
    label: img.label,
  }));
  return buildStructuredMultiTurnContents(
    trimChatHistory(messages, 8),
    normalizedImages,
    extractedImageContext
  );
}

function buildStreamModelConfig(
  model: string,
  systemInstruction: string,
  _hasVisualContext = false
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (systemInstruction.trim()) {
    config.systemInstruction = systemInstruction;
  }
  if (/^gemma-/i.test(model)) {
    return config;
  }
  // Instant 0-thinking latency on 15-RPM fast Gemini models; falls back cleanly on 400 if a model rejects thinkingBudget
  if (/^gemini-/i.test(model)) {
    config.thinkingConfig = {
      thinkingBudget: 0,
    };
  }
  return config;
}

function deriveQuickChatTitle(messages: StreamChatMessage[], fullText: string): string {
  const explicitMatch = fullText.match(/\[\[\s*CHAT_TITLE\s*:\s*([^\]]+?)\s*\]\]/i);
  if (explicitMatch?.[1]?.trim()) {
    return explicitMatch[1].trim().slice(0, 60);
  }
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text?.trim() || '';
  const cleaned = lastUser.replace(/\s+/g, ' ').slice(0, 48);
  return cleaned || 'StudyQuiz AI Chat';
}

/**
 * Streams a Gemini response chunk-by-chunk using 15-RPM priority `FAST_CHAT_MODELS` (`gemini-3.5-flash-lite` first)
 * with `thinkingBudget: 0`, 8-message trimmed history, 10s per-model timeout, and 0ms failover delay.
 */
export async function streamFastStudyChat(input: StreamChatInput): Promise<StreamChatResult> {
  const ai = input.aiClient ?? getGeminiClient();
  const hasVisualContext = Boolean(
    (input.images && input.images.length > 0) ||
      (input.extractedImageContext && input.extractedImageContext.trim().length > 0)
  );
  const contents = buildGeminiStreamContents(
    input.messages,
    input.images ?? [],
    input.extractedImageContext
  );
  const baseSystemInstruction =
    typeof input.systemInstruction === 'string' && input.systemInstruction.trim()
      ? input.systemInstruction.trim()
      : buildDefaultStreamSystemInstruction({
          userName: input.userName,
          studentClass: input.studentClass,
          pastChatsMemory: input.pastChatsMemory,
          chapterContext: input.chapterContext,
        });
  const latestUserText =
    [...input.messages].reverse().find((m) => m.role === 'user')?.text?.trim() || '';
  const activeUserKey = getRequestUserGeminiKey();
  const appSelfAwarenessBlock = buildOnDemandAppContext({
    userText: latestUserText,
    isPersonalKey: Boolean(activeUserKey),
    maskedPersonalKey: maskGeminiKey(activeUserKey),
  });

  const systemInstruction = [
    baseSystemInstruction,
    appSelfAwarenessBlock,
    hasVisualContext ? DEEP_VISION_INSPECTION_DIRECTIVE : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const baseBackoff = typeof input.baseBackoffMs === 'number' ? input.baseBackoffMs : 0;
  let lastError: unknown = null;
  const rawChain = hasVisualContext
    ? DEEP_VISION_STREAM_FALLBACK_MODELS
    : FAST_STREAM_FALLBACK_MODELS;

  // Skip models currently on cooldown (404 / 429 / 503) in 0ms; if all are cooled down, try the full chain cleanly
  const now = Date.now();
  const useCooldowns = !input.aiClient && !getRequestUserGeminiKey();
  const activeModels = useCooldowns
    ? rawChain.filter((m) => (streamModelCooldownUntil.get(m) ?? 0) <= now)
    : [...rawChain];
  const modelChain = activeModels.length > 0 ? activeModels : [...rawChain];

  for (const model of modelChain) {
    // Retry at most once on transient error if injected custom backoff, otherwise fail over cleanly with 0ms delay
    const maxRetriesForModel = 1;

    for (let attempt = 0; attempt <= maxRetriesForModel; attempt += 1) {
      if (input.signal?.aborted) {
        throw new FriendlyApiError('Request aborted.', 499, false);
      }

      const baseConfig = buildStreamModelConfig(model, systemInstruction, hasVisualContext);
      let emittedAnyChunk = false;
      let fullText = '';

      try {
        let stream: AsyncIterable<{ text?: string }>;
        try {
          stream = (await withStreamTimeout(
            ai.models.generateContentStream({
              model,
              contents,
              config: baseConfig,
            }),
            FAST_STREAM_MODEL_TIMEOUT_MS,
            model
          )) as AsyncIterable<{ text?: string }>;
        } catch (err) {
          // If a model rejects thinkingConfig (400 invalid argument), retry cleanly without thinkingConfig
          if (baseConfig.thinkingConfig && isThinkingConfigUnsupportedError(err)) {
            const { thinkingConfig: _removed, ...cleanConfig } = baseConfig;
            stream = (await withStreamTimeout(
              ai.models.generateContentStream({
                model,
                contents,
                config: cleanConfig,
              }),
              FAST_STREAM_MODEL_TIMEOUT_MS,
              model
            )) as AsyncIterable<{ text?: string }>;
          } else {
            throw err;
          }
        }

        for await (const chunk of stream) {
          if (input.signal?.aborted) {
            break;
          }
          const delta = typeof chunk?.text === 'string' ? chunk.text : '';
          if (delta) {
            emittedAnyChunk = true;
            fullText += delta;
            input.onChunk(delta);
          }
        }

        if (fullText.trim().length > 0) {
          return {
            fullText,
            modelUsed: model,
            modelLabel: FAST_STREAM_MODEL_LABELS[model] || model,
            chatTitle: deriveQuickChatTitle(input.messages, fullText),
          };
        }
        throw new Error(`Model ${model} returned an empty stream.`);
      } catch (err) {
        lastError = err;

        // If partial text already streamed to the user, preserve it instead of duplicating mid-answer
        if (emittedAnyChunk && fullText.trim().length > 0) {
          return {
            fullText,
            modelUsed: model,
            modelLabel: FAST_STREAM_MODEL_LABELS[model] || model,
            chatTitle: deriveQuickChatTitle(input.messages, fullText),
          };
        }

        if (isModelNotFoundError(err)) {
          if (useCooldowns) streamModelCooldownUntil.set(model, Date.now() + 600_000);
          console.warn(`[GeminiStream] ${model} unavailable (404), failing over immediately.`);
          break;
        }

        if (isRateLimitError(err)) {
          if (useCooldowns) streamModelCooldownUntil.set(model, Date.now() + 60_000);
          console.warn(`[GeminiStream] ${model} rate-limited (429), failing over immediately in 0ms to next model.`);
          break;
        }

        if (isTransientNetworkError(err)) {
          if (attempt < maxRetriesForModel) {
            const backoffMs = baseBackoff > 0 ? baseBackoff * Math.pow(2, attempt) : 0;
            console.warn(
              `[GeminiStream] ${model} hit transient error (attempt ${attempt + 1}), retrying in ${backoffMs}ms...`
            );
            if (backoffMs > 0) {
              await sleep(backoffMs, input.signal);
            }
            continue;
          }
          if (useCooldowns) streamModelCooldownUntil.set(model, Date.now() + 45_000);
        }

        // Switch to next fallback model immediately
        console.warn(`[GeminiStream] Switching fallback after ${model} failed:`, err);
        break;
      }
    }
  }

  if (isRateLimitError(lastError)) {
    throw new FriendlyApiError(
      'Too many requests right now — please wait a few seconds and try again.',
      429,
      true
    );
  }
  if (isTransientNetworkError(lastError)) {
    throw new FriendlyApiError(
      'Network took too long to respond. Please check your connection and retry.',
      504,
      true
    );
  }

  throw new FriendlyApiError(
    'Could not complete the response right now. Please try again in a moment.',
    500,
    true
  );
}
