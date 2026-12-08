# StudyQuiz AI — Two-Stage Live API Vision Pipeline (Up to 20 Images, 100% TypeScript)

> **Language:** Pure TypeScript (`.ts` / `.tsx`) matching StudyQuiz AI's frontend and backend stack.
> **Security:** Uses your existing backend-linked Gemini API key via `getGeminiClient()` on the Node/Express server — **zero API key is exposed in frontend/APK code**.

---

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

Paste or attach this file in Google AI Studio (works smoothly even with lightweight models):

```text
Upgrade StudyQuiz AI's AI Chat attachment and vision pipeline to a secure Two-Stage Multimodal Architecture (100% TypeScript) so students can upload up to 20 images per message without exhausting the main chat model's quota or leaking API keys on the frontend.

Flexible Integration Rules:
- Automatically locate the matching files in this repo (AI Chat component, frontend API client, Express server routes, and Gemini backend helper) and adapt all imports, types, and state names to match the live codebase. Do NOT blindly overwrite unrelated working code or force hardcoded paths if the repo differs.
- Keep ALL Gemini / Live API calls strictly on the Node.js backend using the existing backend Gemini client (`getGeminiClient()`). Never put `GEMINI_API_KEY` in frontend `src/` files.

Implement these 3 stages cleanly:

1. Frontend UI & Upload Limit (`AiStudyChatView.tsx` or matching chat view):
- Increase the maximum staged image attachment limit from 4 images to 20 images.
- Compress images client-side (max dimension 1024px, JPEG quality 0.75) to stay safely within the 65K TPM limit.
- Add a clean live progress indicator while processing (e.g., "Analyzing images 3/20...") and an optional "Translate Image Text" toggle (default off).
- Keep the user's visible chat bubble clean (show only their typed prompt + image thumbnails, NOT the huge raw extracted text block). If any image fails extraction, show a small non-blocking warning notice instead of failing silently.

2. Stage 1 — Backend Live API Vision Extractor (`server/liveVisionExtractor.ts` + `POST /api/ai-chat/extract-images`):
- Send compressed images from frontend to backend in small batches (3 images per batch) so progress updates smoothly and Render HTTP requests never time out.
- On the backend, use `getGeminiClient()` with the unlimited-RPM Live API models in this exact priority/fallback order:
  1) `gemini-4-live`
  2) `gemini-3.8-live-extended-thinking`
  3) `gemini-3.8-live`
  4) `gemini-3-flash-live`
- Do NOT use `gemini-4-live-translate`, `gemini-3.5-live-translate`, or `gemini-3.5-transcribe-live` for general image analysis. Only use `gemini-4-live-translate` -> `gemini-3.5-live-translate` when `isTranslateMode === true`.
- Enforce a strict per-image timeout (18s) and immediately close each WebSocket session once `turnComplete` arrives.
- Protocol safety: Try `Modality.TEXT` + `sendClientContent` first; if a Live model rejects text-only modality or `inlineData`, automatically retry that model using `Modality.AUDIO` + `outputAudioTranscription: {}` + `sendRealtimeInput({ video })` (matching the existing `server/liveAssistant.ts` pattern).

3. Stage 2 — Main Chat Model & Memory Integration (`api.sendAiChat` & `/api/ai-chat`):
- Combine the extracted text from all uploaded images into a structured text context block (`extractedImageContext`).
- Pass `extractedImageContext` alongside the user's text `messages` (and `images: []`) to the existing main chat model (`gemini-4-hydrogen` / `gemini-3.8-flash`) so full conversation memory is preserved without raw image token bloat.
- Run TypeScript typecheck after integrating and fix any type or import issues.
```

---

## 2. Backend Module — Live API Vision Extractor (`server/liveVisionExtractor.ts`)

*Suggested location: `server/liveVisionExtractor.ts` (uses your existing backend `getGeminiClient()` from `./gemini.ts`)*

```typescript
import { Modality, type LiveServerMessage } from '@google/genai';
import { getGeminiClient } from './gemini.ts';

// Unlimited RPM Live Models (Priority & Fallback Order)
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

function stripDataUrlPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/, '').trim();
}

function buildExtractorSystemPrompt(isTranslateMode: boolean): string {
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

/**
 * Extracts structured text from a single compressed image via Gemini Live API WebSocket.
 * Supports both `text_client_content` (Modality.TEXT) and `audio_realtime_video`
 * (Modality.AUDIO + outputAudioTranscription + sendRealtimeInput video frame, matching server/liveAssistant.ts).
 * Guaranteed to settle within SINGLE_IMAGE_TIMEOUT_MS and always closes the session.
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
              cleanupAndSettle(() => resolve(extractedText.trim()));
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
                reject(new Error(`Live model ${modelName} (${transportMode}) closed without output`));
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
  const modelsToTry = isTranslateMode ? LIVE_TRANSLATE_MODELS : LIVE_VISION_MODELS;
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
        console.warn(`[LiveVision] ${model} (${mode}) failed on ${label}: ${lastError}`);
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
 * for fast turnaround without hitting Render HTTP timeouts.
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
      const i = cursor++;
      results[i] = await extractSingleImageWithFallback(safeImages[i], isTranslateMode);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, safeImages.length) }, () => worker())
  );

  return results;
}
```

---

## 3. Backend Express Route & Main Chat Hook (`server.ts` & `server/gemini.ts`)

*Add this endpoint in `server.ts` (alongside `/api/ai-chat`) and pass `extractedImageContext` as text to your existing main chat model.*

```typescript
import {
  extractImagesBatchWithLiveAPI,
  type ExtractImageInput,
} from './server/liveVisionExtractor.ts';

// POST /api/ai-chat/extract-images
// Receives a small batch (1–4 compressed JPEG images) from frontend and returns extracted text
app.post('/api/ai-chat/extract-images', async (req, res) => {
  try {
    const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
    const isTranslateMode = Boolean(req.body?.isTranslateMode);

    if (rawImages.length === 0) {
      return res.status(400).json({ error: 'No images provided for extraction.' });
    }

    const sanitized: ExtractImageInput[] = rawImages.slice(0, 6).map((item: any, idx: number) => ({
      index: typeof item?.index === 'number' ? item.index : idx,
      label: typeof item?.label === 'string' ? item.label.slice(0, 120) : `Image ${idx + 1}`,
      mimeType:
        item?.mimeType === 'image/png' || item?.mimeType === 'image/webp'
          ? item.mimeType
          : 'image/jpeg',
      data: typeof item?.data === 'string' ? item.data : '',
    }));

    const results = await extractImagesBatchWithLiveAPI(sanitized, {
      isTranslateMode,
      concurrency: 3,
    });

    return res.json({ results });
  } catch (err) {
    console.error('[POST /api/ai-chat/extract-images] error:', err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to extract image details.',
    });
  }
});
```

And in your existing `/api/ai-chat` handler (or `runAiStudyChat` in `server/gemini.ts`), accept an optional `extractedImageContext?: string` field and inject it into the latest user turn sent to the main chat model (`gemini-4-hydrogen` / `gemini-3.8-flash`) so conversation memory stays intact without raw image token bloat:

```typescript
const extractedImageContext =
  typeof req.body?.extractedImageContext === 'string'
    ? req.body.extractedImageContext.trim().slice(0, 60_000)
    : '';

// If extractedImageContext is provided, attach it to the latest user message
// sent to the main text chat model (while keeping images: [] to avoid vision token bloat)
if (extractedImageContext && Array.isArray(messages) && messages.length > 0) {
  const lastIdx = messages.length - 1;
  messages[lastIdx] = {
    ...messages[lastIdx],
    text: `${messages[lastIdx].text}\n\n${extractedImageContext}`,
  };
}
```

---

## 4. Frontend Client Pipeline & API Method (`src/services/liveVisionClient.ts` & `src/services/api.ts`)

*Suggested location: `src/services/liveVisionClient.ts` — compresses images client-side (1024px, JPEG 0.75) and sends them to the backend in chunks of 3 for real-time progress updates.*

```typescript
export interface CompressedChatImage {
  mimeType: 'image/jpeg';
  data: string; // Pure base64
  previewUrl: string;
  label: string;
}

export interface LiveVisionExtractResponseItem {
  index: number;
  label: string;
  text: string;
  modelUsed: string | null;
  success: boolean;
  error?: string;
}

export interface ExtractedImagesSummary {
  contextBlock: string;
  totalCount: number;
  failedCount: number;
}

export const MAX_CHAT_IMAGES = 20;
const BATCH_SIZE = 3;

/**
 * Compresses an uploaded image file client-side (max 1024px, JPEG quality 0.75)
 * so up to 20 images stay well under the 65K TPM limit.
 */
export async function compressChatImageFile(
  file: File,
  maxDim = 1024,
  quality = 0.75
): Promise<CompressedChatImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context failed while compressing image.'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.split(',')[1] || '';

      resolve({
        mimeType: 'image/jpeg',
        data: base64,
        previewUrl: dataUrl,
        label: file.name || 'image.jpg',
      });
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not decode image: ${file.name}`));
    };

    img.src = objectUrl;
  });
}

/**
 * Sends up to 20 compressed images to the backend Live Vision endpoint in batches of 3,
 * reporting live progress and returning a structured text context block + failure count for Stage 2.
 */
export async function extractImagesContextViaBackend(
  images: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string; label?: string }>,
  callBackendBatch: (payload: {
    images: Array<{ index: number; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string; label?: string }>;
    isTranslateMode: boolean;
  }) => Promise<{ results: LiveVisionExtractResponseItem[] }>,
  options?: {
    isTranslateMode?: boolean;
    onProgress?: (completed: number, total: number) => void;
  }
): Promise<ExtractedImagesSummary> {
  const limited = images.slice(0, MAX_CHAT_IMAGES);
  if (limited.length === 0) {
    return { contextBlock: '', totalCount: 0, failedCount: 0 };
  }

  const isTranslateMode = Boolean(options?.isTranslateMode);
  const allResults: LiveVisionExtractResponseItem[] = [];
  let completed = 0;

  options?.onProgress?.(0, limited.length);

  for (let start = 0; start < limited.length; start += BATCH_SIZE) {
    const chunk = limited.slice(start, start + BATCH_SIZE).map((img, offset) => ({
      index: start + offset,
      mimeType: img.mimeType,
      data: img.data,
      label: img.label || `Image ${start + offset + 1}`,
    }));

    const res = await callBackendBatch({
      images: chunk,
      isTranslateMode,
    });

    allResults.push(...(res.results ?? []));
    completed = Math.min(limited.length, start + chunk.length);
    options?.onProgress?.(completed, limited.length);
  }

  allResults.sort((a, b) => a.index - b.index);

  const failedCount = allResults.filter((r) => !r.success).length;
  const formattedBlocks = allResults.map(
    (item, idx) => `[Image ${idx + 1} (${item.label})]:\n${item.text}`
  );

  return {
    contextBlock: [
      `--- ATTACHED IMAGES CONTEXT (${limited.length} IMAGE${limited.length > 1 ? 'S' : ''}) ---`,
      ...formattedBlocks,
      '--- END OF ATTACHED IMAGES CONTEXT ---',
    ].join('\n\n'),
    totalCount: limited.length,
    failedCount,
  };
}
```

### Add to `src/services/api.ts`:
```typescript
async extractChatImages(payload: {
  images: Array<{
    index: number;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    data: string;
    label?: string;
  }>;
  isTranslateMode?: boolean;
}): Promise<{ results: import('./liveVisionClient').LiveVisionExtractResponseItem[] }> {
  return requestAiJson(
    '/api/ai-chat/extract-images',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    65_000
  );
},
```
*(Also add optional `extractedImageContext?: string;` to `api.sendAiChat(payload)` and forward it in the POST body to `/api/ai-chat`.)*

---

## 5. Frontend Chat Integration (`src/components/AiStudyChatView.tsx`)

Update `handleAttachFiles` and `sendMessage` cleanly:

```typescript
import {
  compressChatImageFile,
  extractImagesContextViaBackend,
  MAX_CHAT_IMAGES,
} from '../services/liveVisionClient';

// Add UI state inside AiStudyChatView:
const [imageProgressText, setImageProgressText] = useState<string | null>(null);
const [translateImageMode, setTranslateImageMode] = useState<boolean>(false);

// 1. Raise attachment limit from 4 -> 20 with client-side compression (1024px, JPEG 0.75)
const handleAttachFiles = async (files: FileList | null) => {
  if (!files || files.length === 0) return;
  setLocalError(null);
  setIsPreparingImages(true);
  try {
    const remainingSlots = Math.max(0, MAX_CHAT_IMAGES - stagedImages.length);
    if (remainingSlots === 0) {
      setLocalError(`Maximum ${MAX_CHAT_IMAGES} images allowed per message.`);
      return;
    }
    const selected = Array.from(files).slice(0, remainingSlots);
    const compressed = await Promise.all(selected.map((f) => compressChatImageFile(f, 1024, 0.75)));
    setStagedImages((prev) => [...prev, ...compressed].slice(0, MAX_CHAT_IMAGES));
  } catch (err) {
    setLocalError(err instanceof Error ? err.message : 'Could not read image.');
  } finally {
    setIsPreparingImages(false);
  }
};

// 2. Inside sendMessage: Stage 1 (Live Vision Backend) -> Stage 2 (Main Chat Text Model)
let extractedImageContext: string | undefined;

if (imagesToSend.length > 0) {
  setImageProgressText(`Analyzing images 1/${imagesToSend.length}...`);
  try {
    const extracted = await extractImagesContextViaBackend(
      imagesToSend.map((img) => ({
        mimeType: img.mimeType,
        data: img.data,
        label: img.label,
      })),
      (batchPayload) => api.extractChatImages(batchPayload),
      {
        isTranslateMode: translateImageMode,
        onProgress: (done, total) => {
          setImageProgressText(
            done < total
              ? `Analyzing images ${Math.min(done + 1, total)}/${total}...`
              : `Analyzed all ${total}/${total} images · Thinking...`
          );
        },
      }
    );
    extractedImageContext = extracted.contextBlock || undefined;
    if (extracted.failedCount > 0) {
      setLocalError(
        `${extracted.failedCount} of ${extracted.totalCount} image(s) could not be read clearly; continuing with the rest.`
      );
    }
  } finally {
    setImageProgressText(null);
  }
}

// Pass ONLY text + extractedImageContext (images: []) to the main chat model
const res = await api.sendAiChat({
  messages: apiMessages,
  images: [],
  extractedImageContext,
  forceQuiz: shouldForceQuiz,
  questionCount: shouldForceQuiz ? quizCount : undefined,
  chapterContext: chapterContext ?? undefined,
});
```
