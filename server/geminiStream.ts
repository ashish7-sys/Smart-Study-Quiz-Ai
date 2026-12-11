import { ThinkingLevel, type GoogleGenAI } from '@google/genai';
import type { ChapterAiContext } from '../src/types.ts';
import { buildStructuredMultiTurnContents, getGeminiClient } from './gemini.ts';

export const FAST_STREAM_PRIMARY_MODEL = 'gemini-2.5-flash';
export const FAST_STREAM_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

export const FAST_STREAM_MODEL_LABELS: Record<string, string> = {
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-flash-lite': 'Gemini 2.5 Flash Lite',
  'gemini-3-flash-preview': 'Gemini 3 Flash',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
};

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
    messages.slice(-14),
    normalizedImages,
    extractedImageContext
  );
}

function buildStreamModelConfig(
  model: string,
  systemInstruction: string
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (systemInstruction.trim()) {
    config.systemInstruction = systemInstruction;
  }
  if (/^gemini-2\.5-/i.test(model)) {
    config.thinkingConfig = { thinkingBudget: 0 };
  } else if (/^gemini-3\.1-flash-lite/i.test(model)) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
  } else if (/^gemini-4-/i.test(model)) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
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
 * Streams a Gemini response chunk-by-chunk using `gemini-2.5-flash` with `thinkingBudget: 0`
 * (lowest latency), automatic 429 exponential backoff, and graceful model fallback.
 */
export async function streamFastStudyChat(input: StreamChatInput): Promise<StreamChatResult> {
  const ai = input.aiClient ?? getGeminiClient();
  const contents = buildGeminiStreamContents(
    input.messages,
    input.images ?? [],
    input.extractedImageContext
  );
  const systemInstruction =
    typeof input.systemInstruction === 'string' && input.systemInstruction.trim()
      ? input.systemInstruction.trim()
      : buildDefaultStreamSystemInstruction({
          userName: input.userName,
          studentClass: input.studentClass,
          pastChatsMemory: input.pastChatsMemory,
          chapterContext: input.chapterContext,
        });

  const baseBackoff = typeof input.baseBackoffMs === 'number' ? input.baseBackoffMs : 800;
  let lastError: unknown = null;

  for (const model of FAST_STREAM_FALLBACK_MODELS) {
    const maxRetriesForModel = 2; // Up to 3 attempts total with exponential backoff (800ms -> 1600ms -> 3200ms)

    for (let attempt = 0; attempt <= maxRetriesForModel; attempt += 1) {
      if (input.signal?.aborted) {
        throw new FriendlyApiError('Request cancelled.', 499, false);
      }

      const baseConfig = buildStreamModelConfig(model, systemInstruction);
      let emittedAnyChunk = false;
      let fullText = '';

      try {
        let stream: AsyncIterable<{ text?: string }>;
        try {
          stream = (await ai.models.generateContentStream({
            model,
            contents,
            config: baseConfig,
          })) as AsyncIterable<{ text?: string }>;
        } catch (err) {
          // If a model rejects thinkingConfig (400 invalid argument), retry cleanly without thinkingConfig
          if (baseConfig.thinkingConfig && isThinkingConfigUnsupportedError(err)) {
            const { thinkingConfig: _removed, ...cleanConfig } = baseConfig;
            stream = (await ai.models.generateContentStream({
              model,
              contents,
              config: cleanConfig,
            })) as AsyncIterable<{ text?: string }>;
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

        const shouldBackoff = isRateLimitError(err) || isTransientNetworkError(err);
        if (shouldBackoff && attempt < maxRetriesForModel) {
          const backoffMs = baseBackoff * Math.pow(2, attempt); // 800ms -> 1600ms -> 3200ms
          console.warn(
            `[GeminiStream] ${model} hit rate limit/transient error (attempt ${attempt + 1}), retrying in ${backoffMs}ms...`
          );
          await sleep(backoffMs, input.signal);
          continue;
        }

        // Switch to next fallback model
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
