# StudyQuiz AI — Instant Gemini-Style Streaming, Fast Model & Resilient Error Handling (Prompt + TypeScript Code)

> **Language:** 100% TypeScript (`.ts` / `.tsx`) matching StudyQuiz AI's backend (`server/`) and frontend (`src/`).
> **Security:** Uses your existing backend-linked Gemini API key via `getGeminiClient()` — zero API keys in frontend/APK code.

---

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

Paste or attach this file in Google AI Studio:

```text
Upgrade StudyQuiz AI's Gemini API integration to deliver instant, Gemini-app-style streaming responses with ultra-low latency, client-side image compression, and resilient 429/timeout error handling (100% TypeScript).

Flexible Integration Rules:
- Automatically locate the matching files in this repo (`server/gemini.ts`, `server.ts`, `src/services/api.ts`, `src/components/AiStudyChatView.tsx`, `src/utils/mediaCapture.ts`) and adapt all imports, types, and state names to match the live codebase. Do NOT break existing features (Quiz Mode, chapter context, audio/copy actions, or offline fallback).
- Keep all Gemini API calls on the Node.js backend using the existing `getGeminiClient()` helper.

Apply these 4 exact upgrades:

1. Fast Model Selection (`gemini-2.5-flash` + `thinkingBudget: 0`):
- Use `gemini-2.5-flash` as the primary model for instant text and multimodal (image) chat responses, with `thinkingConfig: { thinkingBudget: 0 }` so it starts responding immediately with minimal latency.
- If a fallback model rejects `thinkingBudget` (400 invalid argument), automatically retry that model cleanly without `thinkingConfig`.

2. Real-Time Streaming (`generateContentStream` + SSE):
- Add a backend streaming generator using `ai.models.generateContentStream(...)` and expose a Server-Sent Events endpoint `POST /api/ai-chat/stream` with `X-Accel-Buffering: no` (critical for Render/proxy instant chunk flushing).
- In `src/services/api.ts`, add `streamAiChat(...)` using `fetch` + `ReadableStream` to emit text chunks in real time.
- In `AiStudyChatView.tsx`, immediately insert an empty assistant bubble when the user sends a normal chat message and append each incoming chunk live so the student sees the answer appear instantly. (Keep `forceQuiz: true` routed to the structured JSON quiz endpoint so Quiz Mode keeps working seamlessly.)

3. Client-Side Image Compression (`1024px`, JPEG `0.75`):
- Update `src/utils/mediaCapture.ts` (`MAX_DIMENSION = 1024`, JPEG quality `0.75`) so every uploaded photo is resized (preserving aspect ratio) and compressed before base64 encoding or upload.

4. Robust Error Handling, 429 Exponential Backoff & Stream Safety:
- Wrap all API calls and `for await` stream loops in `try/catch` with per-chunk inactivity timeouts and `AbortController` cleanup.
- Handle HTTP `429` (Rate Limit / Quota Exceeded) with short exponential backoff retry (`800ms -> 1600ms -> 3200ms`) on the backend and show a clean, user-friendly message in the UI ("Too many requests right now — please wait a few seconds and try again.") instead of raw technical errors or crashes.
- Run TypeScript typecheck after integrating and fix any import/type mismatches.
```

---

## 2. Module 1 — Backend Ultra-Fast Streaming Generator with 429 Backoff (`server/geminiStream.ts`)

*Suggested location: `server/geminiStream.ts` (uses your existing `getGeminiClient()` from `./gemini.ts`)*

```typescript
import { getGeminiClient } from './gemini.ts';

export const FAST_STREAM_PRIMARY_MODEL = 'gemini-2.5-flash';
export const FAST_STREAM_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
] as const;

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
  systemInstruction?: string;
  signal?: AbortSignal;
  onChunk: (deltaText: string) => void;
}

export interface StreamChatResult {
  fullText: string;
  modelUsed: string;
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

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as any)?.status ?? (err as any)?.code ?? (err as any)?.statusCode;
  return (
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|quota|rate[\s_-]?limit|too many requests/i.test(msg)
  );
}

function isThinkingConfigUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /thinking|thinkingBudget|INVALID_ARGUMENT|\b400\b/i.test(msg);
}

function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as any)?.status ?? (err as any)?.code;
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

function buildGeminiContents(messages: StreamChatMessage[], images: StreamChatImage[] = []) {
  const trimmed = messages.slice(-14);
  return trimmed.map((msg, idx) => {
    const isLastUser = idx === trimmed.length - 1 && msg.role === 'user';
    const parts: Array<Record<string, unknown>> = [];

    if (isLastUser && images.length > 0) {
      for (const img of images) {
        const cleanData = img.data.replace(/^data:[^;]+;base64,/, '').trim();
        if (cleanData) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: cleanData,
            },
          });
        }
      }
    }

    parts.push({ text: msg.text || 'Please analyze the attached image(s).' });
    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

/**
 * Streams a Gemini response chunk-by-chunk using `gemini-2.5-flash` with `thinkingBudget: 0`
 * (lowest latency), automatic 429 exponential backoff, and graceful model fallback.
 */
export async function streamFastStudyChat(input: StreamChatInput): Promise<StreamChatResult> {
  const ai = getGeminiClient();
  const contents = buildGeminiContents(input.messages, input.images ?? []);
  let lastError: unknown = null;

  for (const model of FAST_STREAM_FALLBACK_MODELS) {
    const maxRetriesForModel = 2; // Up to 3 attempts total with exponential backoff on 429/503

    for (let attempt = 0; attempt <= maxRetriesForModel; attempt += 1) {
      if (input.signal?.aborted) {
        throw new FriendlyApiError('Request cancelled.', 499, false);
      }

      const supportsThinkingBudget = /^gemini-2\.5-/i.test(model);
      const baseConfig: Record<string, unknown> = {
        ...(input.systemInstruction ? { systemInstruction: input.systemInstruction } : {}),
        ...(supportsThinkingBudget ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      };

      let emittedAnyChunk = false;
      let fullText = '';

      try {
        let stream: AsyncIterable<any>;
        try {
          stream = await ai.models.generateContentStream({
            model,
            contents,
            config: baseConfig,
          });
        } catch (err) {
          // If model rejects thinkingConfig, retry cleanly without thinkingConfig
          if (baseConfig.thinkingConfig && isThinkingConfigUnsupportedError(err)) {
            const { thinkingConfig: _removed, ...cleanConfig } = baseConfig;
            stream = await ai.models.generateContentStream({
              model,
              contents,
              config: cleanConfig,
            });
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
          return { fullText, modelUsed: model };
        }
        throw new Error(`Model ${model} returned an empty stream.`);
      } catch (err) {
        lastError = err;

        // If partial text already streamed to the user, don't duplicate/restart mid-answer
        if (emittedAnyChunk && fullText.trim().length > 0) {
          return { fullText, modelUsed: model };
        }

        const shouldBackoff = isRateLimitError(err) || isTransientNetworkError(err);
        if (shouldBackoff && attempt < maxRetriesForModel) {
          const backoffMs = 800 * Math.pow(2, attempt); // 800ms -> 1600ms
          console.warn(
            `[GeminiStream] ${model} hit rate limit/transient error (attempt ${attempt + 1}), retrying in ${backoffMs}ms...`
          );
          await sleep(backoffMs, input.signal);
          continue;
        }

        // Move to next fallback model
        console.warn(`[GeminiStream] Switching fallback after ${model} failed:`, err);
        break;
      }
    }
  }

  if (isRateLimitError(lastError)) {
    throw new FriendlyApiError(
      'Too many requests right now. Please wait a few seconds and try again.',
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
```

---

## 3. Module 2 — Backend SSE Streaming Route (`server.ts`)

*Add `POST /api/ai-chat/stream` alongside your existing `POST /api/ai-chat` route in `server.ts`.*

```typescript
import { FriendlyApiError, streamFastStudyChat } from './server/geminiStream.ts';

app.post('/api/ai-chat/stream', async (req, res) => {
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const images = Array.isArray(req.body?.images) ? req.body.images : [];
  const systemInstruction =
    typeof req.body?.systemInstruction === 'string'
      ? req.body.systemInstruction
      : 'You are StudyQuiz AI Tutor. Give clear, accurate, well-structured answers in the exact language the student uses (Hindi, Hinglish, or English).';

  if (messages.length === 0 && images.length === 0) {
    return res.status(400).json({ error: 'Message or image is required.' });
  }

  // Standard SSE headers + disable proxy buffering (essential on Render/Nginx)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const abortController = new AbortController();
  let closed = false;

  const sendEvent = (payload: Record<string, unknown>) => {
    if (closed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  req.on('close', () => {
    closed = true;
    abortController.abort();
  });

  try {
    const result = await streamFastStudyChat({
      messages,
      images,
      systemInstruction,
      signal: abortController.signal,
      onChunk: (deltaText) => {
        sendEvent({ type: 'chunk', text: deltaText });
      },
    });

    sendEvent({
      type: 'done',
      modelUsed: result.modelUsed,
      modelLabel: result.modelUsed,
    });
  } catch (err) {
    const friendly =
      err instanceof FriendlyApiError
        ? err
        : new FriendlyApiError(
            'Too many requests or temporary connection error. Please try again in a few seconds.',
            500,
            true
          );

    sendEvent({
      type: 'error',
      message: friendly.message,
      statusCode: friendly.statusCode,
      retryable: friendly.retryable,
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});
```

---

## 4. Module 3 — Frontend SSE Stream Reader (`src/services/api.ts`)

*Add `streamAiChat` inside `api` in `src/services/api.ts` (uses your existing backend base URL helper, e.g., `resolveApiUrl('/api/ai-chat/stream')`).*

```typescript
async streamAiChat(
  payload: {
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
    images?: Array<{
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      data: string;
      label?: string;
    }>;
    chapterContext?: import('../types').ChapterAiContext | null;
  },
  callbacks: {
    onChunk: (deltaText: string) => void;
    onDone?: (meta: { modelUsed: string; modelLabel: string }) => void;
  },
  options?: { signal?: AbortSignal; inactivityTimeoutMs?: number }
): Promise<{ fullText: string; modelUsed: string; modelLabel: string }> {
  const timeoutMs = options?.inactivityTimeoutMs ?? 45_000;
  const controller = new AbortController();

  // Forward external abort if provided
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  const resetInactivityTimer = () => {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => controller.abort(), timeoutMs);
  };

  try {
    resetInactivityTimer();

    // Adapt URL helper to your existing api.ts base URL resolver
    const response = await fetch(buildBackendUrl('/api/ai-chat/stream'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (response.status === 429) {
      throw new Error('Too many requests right now. Please wait a few seconds and try again.');
    }
    if (!response.ok || !response.body) {
      throw new Error(`Could not start AI stream (HTTP ${response.status}). Please retry.`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    let modelUsed = 'gemini-2.5-flash';
    let modelLabel = 'Gemini 2.5 Flash';

    while (true) {
      resetInactivityTimer();
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() ?? '';

      for (const rawEvent of events) {
        const line = rawEvent
          .split('\n')
          .find((l) => l.startsWith('data:'));
        if (!line) continue;

        let parsed: any;
        try {
          parsed = JSON.parse(line.slice(5).trim());
        } catch {
          continue;
        }

        if (parsed.type === 'chunk' && typeof parsed.text === 'string') {
          fullText += parsed.text;
          callbacks.onChunk(parsed.text);
        } else if (parsed.type === 'done') {
          if (parsed.modelUsed) modelUsed = parsed.modelUsed;
          if (parsed.modelLabel) modelLabel = parsed.modelLabel;
        } else if (parsed.type === 'error') {
          throw new Error(parsed.message || 'Stream interrupted. Please try again.');
        }
      }
    }

    callbacks.onDone?.({ modelUsed, modelLabel });
    return { fullText, modelUsed, modelLabel };
  } catch (err) {
    if (controller.signal.aborted && !options?.signal?.aborted) {
      throw new Error('Response timed out. Please check your internet and try again.');
    }
    throw err;
  } finally {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
},
```

---

## 5. Module 4 — Real-Time Chunk-by-Chunk UI Update (`src/components/AiStudyChatView.tsx`)

*Inside `sendMessage` in `src/components/AiStudyChatView.tsx`: keep `shouldForceQuiz` on `api.sendAiChat`, and use instant live streaming for regular chat messages.*

```typescript
if (!shouldForceQuiz) {
  const aiMsgId = `chat-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

  // 1. Insert live assistant placeholder immediately for zero perceived wait
  const placeholderMsg: AiChatMessage = {
    id: aiMsgId,
    role: 'assistant',
    text: '',
    modelUsed: 'gemini-2.5-flash',
    modelLabel: 'Gemini 2.5 Flash',
    timestamp: new Date().toISOString(),
  };
  onSetMessages((prev) => [...prev, placeholderMsg]);

  try {
    const streamRes = await api.streamAiChat(
      {
        messages: apiMessages,
        images: imagesToSend.map((img) => ({
          mimeType: img.mimeType,
          data: img.data,
          label: img.label,
        })),
        chapterContext: chapterContext ?? undefined,
      },
      {
        onChunk: (deltaText) => {
          onSetMessages((prev) =>
            prev.map((m) => (m.id === aiMsgId ? { ...m, text: m.text + deltaText } : m))
          );
        },
        onDone: ({ modelUsed, modelLabel }) => {
          onSetMessages((prev) =>
            prev.map((m) => (m.id === aiMsgId ? { ...m, modelUsed, modelLabel } : m))
          );
        },
      }
    );

    // Guard against completely empty streams
    if (!streamRes.fullText.trim()) {
      throw new Error('No response received. Please try again.');
    }
  } catch (err) {
    const friendlyMsg =
      err instanceof Error
        ? err.message
        : 'Too many requests or network error. Please wait a few seconds and try again.';

    // Preserve any partial text already streamed; otherwise show clean error bubble
    onSetMessages((prev) =>
      prev.map((m) =>
        m.id === aiMsgId
          ? m.text.trim()
            ? m
            : { ...m, text: friendlyMsg, isError: true }
          : m
      )
    );
    setLocalError(friendlyMsg);
  } finally {
    setIsSending(false);
  }
  return;
}
```

---

## 6. Module 5 — Client-Side Image Compression (`src/utils/mediaCapture.ts`)

*Update `MAX_DIMENSION` and JPEG quality in `src/utils/mediaCapture.ts` so every uploaded image is resized to max `1024px` (preserving aspect ratio) and compressed to `0.75` JPEG quality before base64 encoding:*

```typescript
const MAX_DIMENSION = 1024;
const DEFAULT_JPEG_QUALITY = 0.75;

function drawScaledCanvas(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension = MAX_DIMENSION,
  quality = DEFAULT_JPEG_QUALITY
): { base64: string; previewUrl: string; fingerprint: number[] } {
  let width = srcWidth || maxDimension;
  let height = srcHeight || Math.round(maxDimension * 0.75);

  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for image compression.');
  }

  ctx.drawImage(source, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1] ?? '';
  const fingerprint = computeGrayscaleFingerprint(canvas);
  return { base64, previewUrl: dataUrl, fingerprint };
}
```
