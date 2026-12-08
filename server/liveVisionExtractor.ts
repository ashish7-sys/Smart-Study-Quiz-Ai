import { Modality, type LiveServerMessage } from '@google/genai';
import { getGeminiClient } from './gemini.ts';

// Unlimited RPM Live Models (Priority & Fallback Order) — never includes translate/transcribe models
export const LIVE_VISION_MODELS = [
  'gemini-4-live',
  'gemini-3.8-live-extended-thinking',
  'gemini-3.8-live',
  'gemini-3-flash-live',
] as const;

// Strictly reserved for explicit "Translate Image Text" mode
export const LIVE_TRANSLATE_MODELS = [
  'gemini-4-live-translate',
  'gemini-3.5-live-translate',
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

type LiveTransportMode = 'text_client_content' | 'audio_realtime_video';

const SINGLE_IMAGE_TIMEOUT_MS = 18_000;
const MAX_SINGLE_IMAGE_BASE64_CHARS = 6_000_000;

export function getCandidateLiveModels(isTranslateMode: boolean): readonly string[] {
  // General image analysis strictly uses LIVE_VISION_MODELS only.
  // Explicit Translate mode tries LIVE_TRANSLATE_MODELS first, then falls back to LIVE_VISION_MODELS
  // with the translation prompt in case speech-native translate models reject image frames.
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
 * Extracts structured text from a single compressed image via Gemini Live API WebSocket.
 * Tries `text_client_content` (Modality.TEXT + sendClientContent inlineData) and supports
 * `audio_realtime_video` (Modality.AUDIO + outputAudioTranscription + sendRealtimeInput video frame,
 * matching server/liveAssistant.ts) when a model requires audio-native Live modality.
 * Guaranteed to settle within SINGLE_IMAGE_TIMEOUT_MS and always closes the WebSocket session.
 */
async function extractSingleImageWithMode(
  base64Image: string,
  mimeType: string,
  modelName: string,
  isTranslateMode: boolean,
  transportMode: LiveTransportMode
): Promise<string> {
  const ai = getGeminiClient();
  const cleanBase64 = stripDataUrlPrefix(base64Image);
  if (!cleanBase64 || cleanBase64.length < 20) {
    throw new Error('Image payload is empty or invalid.');
  }
  if (cleanBase64.length > MAX_SINGLE_IMAGE_BASE64_CHARS) {
    throw new Error('Compressed image exceeds maximum allowed size.');
  }

  const systemPrompt = buildExtractorSystemPrompt(isTranslateMode);
  const triggerText = isTranslateMode
    ? 'Extract and translate all text from this image now.'
    : 'Extract complete questions, formulas, and diagram details from this image now.';

  return new Promise<string>((resolve, reject) => {
    let extractedText = '';
    let settled = false;
    let activeSession:
      | Awaited<ReturnType<ReturnType<typeof getGeminiClient>['live']['connect']>>
      | null = null;

    const cleanupAndSettle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeSession) {
        try {
          activeSession.close();
        } catch {
          // Ignore close errors
        }
        activeSession = null;
      }
      fn();
    };

    const timer = setTimeout(() => {
      cleanupAndSettle(() =>
        reject(
          new Error(
            `Live model ${modelName} (${transportMode}) timed out after ${SINGLE_IMAGE_TIMEOUT_MS}ms`
          )
        )
      );
    }, SINGLE_IMAGE_TIMEOUT_MS);

    const liveConfig =
      transportMode === 'text_client_content'
        ? {
            responseModalities: [Modality.TEXT],
            systemInstruction: { parts: [{ text: systemPrompt }] },
          }
        : {
            responseModalities: [Modality.AUDIO],
            outputAudioTranscription: {},
            systemInstruction: systemPrompt,
          };

    void ai.live
      .connect({
        model: modelName,
        config: liveConfig,
        callbacks: {
          onmessage: (msg: LiveServerMessage) => {
            if (settled) return;
            const content = msg?.serverContent;
            if (content?.outputTranscription?.text) {
              extractedText += content.outputTranscription.text;
            }
            const parts = content?.modelTurn?.parts;
            if (parts) {
              for (const part of parts) {
                if (part.text) {
                  extractedText += part.text;
                }
              }
            }
            if (content?.turnComplete) {
              const finalOut = extractedText.trim();
              if (finalOut) {
                cleanupAndSettle(() => resolve(finalOut));
              } else {
                cleanupAndSettle(() =>
                  reject(new Error(`Live model ${modelName} (${transportMode}) returned empty turn`))
                );
              }
            }
          },
          onerror: (err: unknown) => {
            cleanupAndSettle(() =>
              reject(err instanceof Error ? err : new Error(String(err || 'Live API error')))
            );
          },
          onclose: () => {
            cleanupAndSettle(() => {
              if (extractedText.trim()) {
                resolve(extractedText.trim());
              } else {
                reject(
                  new Error(`Live model ${modelName} (${transportMode}) closed without output`)
                );
              }
            });
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }
        activeSession = session;

        if (transportMode === 'text_client_content') {
          session.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: mimeType || 'image/jpeg',
                      data: cleanBase64,
                    },
                  },
                  { text: triggerText },
                ],
              },
            ],
            turnComplete: true,
          });
        } else {
          // Realtime video frame + text trigger fallback for audio-native Live models
          session.sendRealtimeInput({
            video: {
              data: cleanBase64,
              mimeType: mimeType || 'image/jpeg',
            },
          });
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: triggerText }] }],
            turnComplete: true,
          });
        }
      })
      .catch((err) => {
        cleanupAndSettle(() =>
          reject(err instanceof Error ? err : new Error(String(err || 'Live connect failed')))
        );
      });
  });
}

/**
 * Runs the fallback chain for a single image across unlimited-RPM Live models,
 * trying text-mode first and falling back to audio-transcription realtime video mode if rejected.
 */
export async function extractSingleImageWithFallback(
  img: ExtractImageInput,
  isTranslateMode = false
): Promise<ExtractedImageResult> {
  const modelsToTry = getCandidateLiveModels(isTranslateMode);
  const label = img.label?.trim() || `Image ${img.index + 1}`;
  let lastError = 'Extraction failed';

  for (const model of modelsToTry) {
    for (const mode of ['text_client_content', 'audio_realtime_video'] as const) {
      try {
        const text = await extractSingleImageWithMode(
          img.data,
          img.mimeType || 'image/jpeg',
          model,
          isTranslateMode,
          mode
        );
        if (text.length > 0) {
          return {
            index: img.index,
            label,
            text,
            modelUsed: model,
            success: true,
          };
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (isFatalAuthError(err)) {
          throw err;
        }
        console.warn(`[LiveVision] ${model} (${mode}) failed on ${label}: ${lastError}`);
        if (lastError.toLowerCase().includes('timed out')) {
          break;
        }
      }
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
