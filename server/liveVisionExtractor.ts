import { ThinkingLevel } from '@google/genai';
import { getGeminiClient } from './gemini.ts';
import {
  extractQuestionsViaLiveVision,
  LIVE_ONE_SHOT_MODELS,
} from './liveOneShotHelper.ts';

// Unlimited RPM Live Models (1M TPM native-audio-preview-12-2025 first, then 65K TPM Live models)
export const LIVE_VISION_MODELS = LIVE_ONE_SHOT_MODELS;

// Strictly reserved for explicit "Translate Image Text" mode
export const LIVE_TRANSLATE_MODELS = [
  'gemini-4-live-translate',
  'gemini-3.5-live-translate',
] as const;

// High-limit REST Vision fallback models (500 RPD each) if all Live sockets fail
export const REST_VISION_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
] as const;

export interface ExtractImageInput {
  index: number;
  label?: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string; // Pure base64 (or data URL; stripped automatically)
}

export interface ExtractedImageResult {
  index: number;
  label: string;
  text: string;
  modelUsed: string | null;
  success: boolean;
  error?: string;
}

const MAX_SINGLE_IMAGE_BASE64_CHARS = 6_000_000;

export function getCandidateLiveModels(isTranslateMode = false): readonly string[] {
  return isTranslateMode
    ? [...LIVE_TRANSLATE_MODELS, ...LIVE_VISION_MODELS]
    : [...LIVE_VISION_MODELS];
}

function stripDataUrlPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/, '').trim();
}

export function buildExtractorSystemPrompt(isTranslateMode: boolean): string {
  if (isTranslateMode) {
    return [
      'Extract all visible text from this image and translate it accurately into clear Hindi/English as appropriate.',
      'Preserve question numbers, options (A/B/C/D), formulas, and headings.',
      'Output ONLY the translated text without extra commentary.',
    ].join(' ');
  }

  return [
    'Analyze this study image thoroughly.',
    'Extract every written question, MCQ option, formula, equation, table, and label accurately in structured text.',
    'If there is a diagram, ray diagram, circuit, chart, or figure, describe its labels, values, and geometry clearly so another AI model can answer the student accurately without seeing the image.',
    'Keep the exact language/script of the content (Hindi Devanagari or English).',
  ].join(' ');
}

function isFatalAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('gemini_api_key is not configured')
  );
}

/**
 * Fallback REST vision extraction using active 500-RPD Gemini 3.5/3.1 Flash Lite models
 * when all Live one-shot sockets are unavailable.
 */
async function extractSingleImageViaRestFallback(
  cleanBase64: string,
  mimeType: string,
  isTranslateMode: boolean
): Promise<{ text: string; modelUsed: string }> {
  const ai = getGeminiClient();
  const prompt = buildExtractorSystemPrompt(isTranslateMode);
  let lastErr: unknown = null;

  for (const model of REST_VISION_FALLBACK_MODELS) {
    try {
      const config: Record<string, unknown> = {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      };
      const resp = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
        ],
        config,
      });
      const text = (resp.text || '').trim();
      if (text.length > 0) {
        return { text, modelUsed: model };
      }
    } catch (err) {
      lastErr = err;
      if (isFatalAuthError(err)) throw err;
      console.warn(`[LiveVision REST Fallback] ${model} failed:`, err);
    }
  }

  throw lastErr ?? new Error('All REST vision fallback models failed');
}

/**
 * Runs Unlimited-RPM Gemini Live One-Shot Vision (Modality.AUDIO + Function Calling) FIRST,
 * automatically falling back to 500-RPD Gemini 3.5/3.1 Flash Lite REST if all Live models fail.
 */
export async function extractSingleImageWithFallback(
  img: ExtractImageInput,
  isTranslateMode = false
): Promise<ExtractedImageResult> {
  const label = img.label?.trim() || `Image ${img.index + 1}`;
  const cleanBase64 = stripDataUrlPrefix(img.data || '');
  if (!cleanBase64 || cleanBase64.length < 20) {
    return {
      index: img.index,
      label,
      text: 'Could not extract readable details from this image.',
      modelUsed: null,
      success: false,
      error: 'Image payload is empty or invalid.',
    };
  }
  if (cleanBase64.length > MAX_SINGLE_IMAGE_BASE64_CHARS) {
    return {
      index: img.index,
      label,
      text: 'Could not extract readable details from this image.',
      modelUsed: null,
      success: false,
      error: 'Compressed image exceeds maximum allowed size.',
    };
  }

  let lastError = 'Extraction failed';

  // 1. Primary: Unlimited-RPM Live One-Shot Vision (1M TPM native-audio-preview-12-2025 -> 3.8-live -> 4-live -> 3.1-flash-live)
  try {
    const liveRes = await extractQuestionsViaLiveVision({
      imageBase64: cleanBase64,
      imageMimeType: img.mimeType || 'image/jpeg',
      isTranslateMode,
    });
    if (liveRes.extractedText.trim().length > 0) {
      return {
        index: img.index,
        label,
        text: liveRes.extractedText.trim(),
        modelUsed: liveRes.modelUsed,
        success: true,
      };
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    if (isFatalAuthError(err)) {
      throw err;
    }
    console.warn(`[LiveVision] One-shot Live chain failed on ${label}, trying REST fallback: ${lastError}`);
  }

  // 2. Fallback: High-quota 500-RPD Gemini 3.5/3.1 Flash Lite REST Vision
  try {
    const restRes = await extractSingleImageViaRestFallback(
      cleanBase64,
      img.mimeType || 'image/jpeg',
      isTranslateMode
    );
    return {
      index: img.index,
      label,
      text: restRes.text,
      modelUsed: restRes.modelUsed,
      success: true,
    };
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    if (isFatalAuthError(err)) {
      throw err;
    }
  }

  return {
    index: img.index,
    label,
    text: 'Could not extract readable details from this image.',
    modelUsed: null,
    success: false,
    error: lastError,
  };
}

/**
 * Processes a batch of compressed images concurrently (default concurrency = 3)
 * for fast turnaround without hitting HTTP timeouts.
 */
export async function extractImagesBatchWithLiveAPI(
  images: ExtractImageInput[],
  options?: { isTranslateMode?: boolean; concurrency?: number }
): Promise<ExtractedImageResult[]> {
  const safeImages = images.slice(0, 20);
  const isTranslateMode = Boolean(options?.isTranslateMode);
  const concurrency = Math.max(1, Math.min(4, options?.concurrency ?? 3));

  const results: ExtractedImageResult[] = new Array(safeImages.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < safeImages.length) {
      const i = cursor;
      cursor += 1;
      results[i] = await extractSingleImageWithFallback(safeImages[i], isTranslateMode);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, safeImages.length) }, () => worker())
  );

  return results;
}
