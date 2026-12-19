import { sanitizeGeminiKeyInput } from '../utils/userApiKeyStore';
import type { ChapterAiContext } from '../types';
import type { SmartboardSolveResponse, SmartboardAnimateResponse } from './smartboardApi';

const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const USER_FAST_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
] as const;

const USER_MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
};

function sanitizeSecret(text: string, apiKey: string): string {
  if (!apiKey) return text;
  return text.split(apiKey).join('[REDACTED]');
}

function getStrictGeminiHeaders(apiKey: string): Record<string, string> {
  // Google's new AQ. keys reject ?key= query params and Authorization headers;
  // ALWAYS send ONLY Content-Type + x-goog-api-key.
  return {
    'Content-Type': 'application/json',
    'x-goog-api-key': apiKey,
  };
}

interface GeminiRestResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

function parseJsonSafe<T>(raw: string): T | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Strip markdown fences if model wrapped JSON
    const stripped = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      return JSON.parse(stripped) as T;
    } catch {
      const start = stripped.indexOf('{');
      const end = stripped.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(stripped.slice(start, end + 1)) as T;
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}

function extractTextFromCandidates(parsed: GeminiRestResponse | null): string {
  const parts = parsed?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function formatGoogleError(
  status: number,
  rawBody: string,
  parsed: GeminiRestResponse | null,
  apiKey: string
): string {
  const gStatus = parsed?.error?.status ? sanitizeSecret(String(parsed.error.status), apiKey) : '';
  const gMsg = parsed?.error?.message
    ? sanitizeSecret(String(parsed.error.message), apiKey)
    : sanitizeSecret(rawBody.slice(0, 320) || 'Request failed', apiKey);
  return gStatus ? `${gStatus} (${status}): ${gMsg}` : `HTTP ${status}: ${gMsg}`;
}

function isFatalKeyError(status: number, msg: string): boolean {
  if (status === 401 || status === 403) return true;
  return /API_KEY_INVALID|API key not valid|ACCESS_TOKEN_TYPE_UNSUPPORTED|PERMISSION_DENIED|UNAUTHENTICATED/i.test(
    msg
  );
}

/**
 * Directly verifies a user's personal Gemini API key (AQ. or AIza) against Google's REST API
 * from the browser or Android WebView using ONLY Content-Type and x-goog-api-key headers.
 * Bypasses Render/backend cold starts, 404s, and CORS gaps completely.
 */
export async function verifyGeminiKeyDirectly(
  rawApiKey: string,
  signal?: AbortSignal
): Promise<{ valid: boolean; error?: string; networkError?: boolean }> {
  const apiKey = sanitizeGeminiKeyInput(rawApiKey);
  if (!apiKey) {
    return { valid: false, error: 'API key is not working: Key is empty.' };
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(`${GEMINI_REST_BASE}/gemini-3.5-flash-lite:generateContent`, {
      method: 'POST',
      headers: getStrictGeminiHeaders(apiKey),
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'OK' }] }],
        generationConfig: { maxOutputTokens: 4 },
      }),
      signal: controller.signal,
    });

    const rawBody = await res.text();
    const parsed = parseJsonSafe<GeminiRestResponse>(rawBody);

    if (!res.ok) {
      const detail = formatGoogleError(res.status, rawBody, parsed, apiKey);
      return { valid: false, error: `API key is not working: ${detail}` };
    }

    if (Array.isArray(parsed?.candidates) && parsed.candidates.length > 0) {
      return { valid: true };
    }

    return {
      valid: false,
      error: 'API key is not working: Empty response from Gemini API.',
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const safeMsg = sanitizeSecret(rawMsg, apiKey);
    const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      valid: false,
      networkError: true,
      error: isAbort
        ? 'API key is not working: Verification request timed out. Please try again.'
        : `API key is not working: ${safeMsg || 'Network error reaching Google AI.'}`,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

interface DirectRestCallOptions {
  apiKey: string;
  contents: unknown[];
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

async function callUserGeminiRest(
  options: DirectRestCallOptions
): Promise<{ text: string; modelUsed: string; modelLabel: string }> {
  const apiKey = sanitizeGeminiKeyInput(options.apiKey);
  if (!apiKey) {
    throw new Error('Personal Gemini API key is missing.');
  }

  let lastError = 'Could not complete request with your Gemini API key.';

  for (const model of USER_FAST_MODELS) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25_000);

    try {
      const generationConfig: Record<string, unknown> = {};
      if (typeof options.temperature === 'number') {
        generationConfig.temperature = options.temperature;
      }
      if (typeof options.maxOutputTokens === 'number') {
        generationConfig.maxOutputTokens = options.maxOutputTokens;
      }
      if (options.responseMimeType) {
        generationConfig.responseMimeType = options.responseMimeType;
      }

      const body: Record<string, unknown> = {
        contents: options.contents,
      };
      if (options.systemInstruction?.trim()) {
        body.systemInstruction = { parts: [{ text: options.systemInstruction.trim() }] };
      }
      if (Object.keys(generationConfig).length > 0) {
        body.generationConfig = generationConfig;
      }

      const res = await fetch(`${GEMINI_REST_BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: getStrictGeminiHeaders(apiKey),
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawBody = await res.text();
      const parsed = parseJsonSafe<GeminiRestResponse>(rawBody);

      if (!res.ok) {
        const detail = formatGoogleError(res.status, rawBody, parsed, apiKey);
        lastError = detail;
        if (isFatalKeyError(res.status, detail)) {
          throw new Error(`Your personal Gemini API key failed: ${detail}`);
        }
        continue;
      }

      const text = extractTextFromCandidates(parsed);
      if (text) {
        return {
          text,
          modelUsed: model,
          modelLabel: USER_MODEL_LABELS[model] || model,
        };
      }
      lastError = `Empty response from ${model}`;
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const msg = sanitizeSecret(err instanceof Error ? err.message : String(err || ''), apiKey);
      lastError = msg;
      if (msg.startsWith('Your personal Gemini API key failed:')) {
        throw err;
      }
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw new Error(lastError);
}

function buildChatContents(
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  images?: Array<{ mimeType?: string; data: string; label?: string }>,
  extractedImageContext?: string
): Array<{ role: string; parts: Array<Record<string, unknown>> }> {
  const trimmed = messages.slice(-10);
  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

  for (let i = 0; i < trimmed.length; i += 1) {
    const m = trimmed[i];
    const isLast = i === trimmed.length - 1;
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts: Array<Record<string, unknown>> = [];

    if (isLast && role === 'user' && images && images.length > 0) {
      for (const img of images.slice(0, 4)) {
        const cleanData = String(img.data || '').replace(/^data:[^;]+;base64,/, '').trim();
        if (cleanData.length >= 20) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: cleanData,
            },
          });
        }
      }
    }

    let text = String(m.text || '').trim();
    if (isLast && role === 'user' && extractedImageContext?.trim()) {
      text = `${text}\n\nATTACHED IMAGES CONTEXT:\n${extractedImageContext.trim()}`.trim();
    }
    if (text || parts.length === 0) {
      parts.push({ text: text || 'Hello' });
    }
    contents.push({ role, parts });
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  }
  return contents;
}

function buildChatSystemInstruction(chapterContext?: ChapterAiContext | null): string {
  const chapterNote = chapterContext?.chapterName
    ? `Active chapter context: ${chapterContext.subjectName || ''} - ${chapterContext.chapterName}.`
    : '';
  return [
    'You are StudyQuiz AI Tutor helping a student prepare for Indian exams (CBSE/BSEB/ICSE/JEE/NEET).',
    chapterNote,
    'Answer clearly in the exact language/script the student uses (Hindi Devanagari, Hinglish, or English).',
    'Use clean Markdown headings, bullet points, bold key terms, and clear step-by-step explanations.',
    'If images are attached, inspect every detail carefully and double-check all calculations independently.',
  ]
    .filter(Boolean)
    .join('\n');
}

function deriveQuickTitle(messages: Array<{ role: 'user' | 'assistant'; text: string }>): string {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text?.trim() || '';
  return lastUser.replace(/\s+/g, ' ').slice(0, 48) || 'StudyQuiz AI Chat';
}

export async function directSendAiChat(
  apiKey: string,
  payload: {
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
    images?: Array<{ mimeType?: string; data: string; label?: string }>;
    extractedImageContext?: string;
    chapterContext?: ChapterAiContext | null;
  },
  signal?: AbortSignal
): Promise<{ reply: string; modelUsed: string; modelLabel: string; chatTitle: string }> {
  const res = await callUserGeminiRest({
    apiKey,
    contents: buildChatContents(payload.messages, payload.images, payload.extractedImageContext),
    systemInstruction: buildChatSystemInstruction(payload.chapterContext),
    temperature: 0.4,
    signal,
    timeoutMs: 30_000,
  });

  return {
    reply: res.text,
    modelUsed: res.modelUsed,
    modelLabel: res.modelLabel,
    chatTitle: deriveQuickTitle(payload.messages),
  };
}

/**
 * Streams directly from Google Gemini SSE endpoint using the user's OWN key.
 * Falls back cleanly to non-streaming generateContent on the SAME user key if streaming is interrupted.
 */
export async function directStreamAiChat(
  apiKey: string,
  payload: {
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
    images?: Array<{ mimeType?: string; data: string; label?: string }>;
    extractedImageContext?: string;
    chapterContext?: ChapterAiContext | null;
  },
  callbacks: {
    onChunk: (deltaText: string) => void;
    onDone?: (meta: { modelUsed: string; modelLabel: string; chatTitle?: string }) => void;
  },
  options?: { signal?: AbortSignal }
): Promise<{ fullText: string; modelUsed: string; modelLabel: string; chatTitle?: string }> {
  const cleanKey = sanitizeGeminiKeyInput(apiKey);
  if (!cleanKey) {
    throw new Error('Personal Gemini API key is missing.');
  }

  const contents = buildChatContents(payload.messages, payload.images, payload.extractedImageContext);
  const systemInstruction = buildChatSystemInstruction(payload.chapterContext);
  let lastError = 'Streaming failed with your Gemini API key.';

  for (const model of USER_FAST_MODELS) {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let fullText = '';
    try {
      const res = await fetch(`${GEMINI_REST_BASE}/${model}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: getStrictGeminiHeaders(cleanKey),
        body: JSON.stringify({
          contents,
          systemInstruction: { parts: [{ text: systemInstruction }] },
          generationConfig: { temperature: 0.4 },
        }),
        signal: options?.signal,
      });

      if (!res.ok || !res.body) {
        const rawErr = await res.text().catch(() => '');
        const parsedErr = parseJsonSafe<GeminiRestResponse>(rawErr);
        const detail = formatGoogleError(res.status, rawErr, parsedErr, cleanKey);
        lastError = detail;
        if (isFatalKeyError(res.status, detail)) {
          throw new Error(`Your personal Gemini API key failed: ${detail}`);
        }
        continue;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || '';

        for (const ev of events) {
          for (const line of ev.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') continue;
            const parsed = parseJsonSafe<GeminiRestResponse>(jsonStr);
            const parts = parsed?.candidates?.[0]?.content?.parts;
            if (!Array.isArray(parts)) continue;
            for (const p of parts) {
              if (typeof p?.text === 'string' && p.text) {
                fullText += p.text;
                callbacks.onChunk(p.text);
              }
            }
          }
        }
      }

      if (fullText.trim()) {
        const modelLabel = USER_MODEL_LABELS[model] || model;
        const chatTitle = deriveQuickTitle(payload.messages);
        callbacks.onDone?.({ modelUsed: model, modelLabel, chatTitle });
        return { fullText, modelUsed: model, modelLabel, chatTitle };
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      if (fullText.trim()) {
        const modelLabel = USER_MODEL_LABELS[model] || model;
        const chatTitle = deriveQuickTitle(payload.messages);
        callbacks.onDone?.({ modelUsed: model, modelLabel, chatTitle });
        return { fullText, modelUsed: model, modelLabel, chatTitle };
      }
      const msg = sanitizeSecret(err instanceof Error ? err.message : String(err || ''), cleanKey);
      lastError = msg;
      if (msg.startsWith('Your personal Gemini API key failed:')) {
        throw err;
      }
    }
  }

  // Same-key non-streaming REST fallback (never touches server owner's API key)
  try {
    const jsonRes = await directSendAiChat(cleanKey, payload, options?.signal);
    if (jsonRes.reply) {
      callbacks.onChunk(jsonRes.reply);
    }
    callbacks.onDone?.({
      modelUsed: jsonRes.modelUsed,
      modelLabel: jsonRes.modelLabel,
      chatTitle: jsonRes.chatTitle,
    });
    return {
      fullText: jsonRes.reply,
      modelUsed: jsonRes.modelUsed,
      modelLabel: jsonRes.modelLabel,
      chatTitle: jsonRes.chatTitle,
    };
  } catch (err) {
    throw err instanceof Error ? err : new Error(lastError);
  }
}

export async function directScreenAsk(
  apiKey: string,
  payload: {
    question?: string;
    imageBase64?: string;
    imageMimeType?: string;
  },
  signal?: AbortSignal
): Promise<{ reply: string; answer: string; modelUsed: string }> {
  const parts: Array<Record<string, unknown>> = [];
  if (payload.imageBase64) {
    const cleanData = payload.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (cleanData.length >= 20) {
      parts.push({
        inlineData: {
          mimeType: payload.imageMimeType || 'image/jpeg',
          data: cleanData,
        },
      });
    }
  }
  parts.push({
    text: payload.question?.trim() || 'Explain and solve what is shown in this screen image clearly.',
  });

  const res = await callUserGeminiRest({
    apiKey,
    contents: [{ role: 'user', parts }],
    systemInstruction:
      'You are Hinata, a sharp Indian exam study assistant. Give clear, accurate, concise answers in Hinglish/Hindi or English matching the user.',
    temperature: 0.3,
    signal,
    timeoutMs: 25_000,
  });

  return { reply: res.text, answer: res.text, modelUsed: res.modelUsed };
}

export async function directSmartboardSolve(
  apiKey: string,
  payload: {
    question: string;
    language: 'hi' | 'hinglish' | 'en';
    userInstruction?: string;
    images?: Array<{ data: string; mimeType?: string }>;
  },
  signal?: AbortSignal
): Promise<SmartboardSolveResponse> {
  const parts: Array<Record<string, unknown>> = [];
  for (const img of (payload.images || []).slice(0, 4)) {
    const cleanData = String(img.data || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (cleanData.length >= 20) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/jpeg',
          data: cleanData,
        },
      });
    }
  }
  parts.push({
    text: [
      `Question: ${payload.question || 'Read from attached image'}`,
      payload.userInstruction ? `Instruction: ${payload.userInstruction}` : '',
      `Language: ${payload.language}`,
      'Return ONLY valid JSON with keys: questionClean (string), subject (string), boardLines (array of {id,type,text,spokenNote} where type is given|formula|calculation|highlight|answer), steps (array of {stepNumber,title,explanation,mathExpression}), solution (markdown string), finalAnswer (string), narrationScript (string).',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const res = await callUserGeminiRest({
    apiKey,
    contents: [{ role: 'user', parts }],
    systemInstruction:
      'You are an expert CBSE/Bihar Board digital Smartboard teacher. Output strict JSON only with verified math and science steps.',
    temperature: 0.25,
    responseMimeType: 'application/json',
    signal,
    timeoutMs: 30_000,
  });

  const parsed = parseJsonSafe<Partial<SmartboardSolveResponse>>(res.text);
  if (!parsed || (!parsed.boardLines && !parsed.steps && !parsed.solution)) {
    return {
      questionClean: payload.question || 'Smartboard Solution',
      subject: 'Study',
      boardLines: [
        { id: 1, type: 'highlight', text: res.text.slice(0, 260), spokenNote: res.text.slice(0, 120) },
      ],
      steps: [{ stepNumber: 1, title: 'Solution', explanation: res.text }],
      solution: res.text,
      finalAnswer: '',
      narrationScript: res.text,
      modelUsed: res.modelUsed,
    };
  }

  return {
    questionClean: parsed.questionClean || payload.question || 'Smartboard Solution',
    subject: parsed.subject || 'General',
    boardLines: Array.isArray(parsed.boardLines) ? parsed.boardLines : [],
    steps: Array.isArray(parsed.steps) ? parsed.steps : [],
    solution: parsed.solution || '',
    finalAnswer: parsed.finalAnswer || '',
    narrationScript: parsed.narrationScript || '',
    modelUsed: res.modelUsed,
  };
}

export async function directSmartboardAnimate(
  apiKey: string,
  payload: { question: string; stepsSummary?: string },
  signal?: AbortSignal
): Promise<SmartboardAnimateResponse> {
  const res = await callUserGeminiRest({
    apiKey,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              `Create a clean, self-contained HTML5 visual step animation for: ${payload.question}`,
              payload.stepsSummary ? `Steps summary:\n${payload.stepsSummary}` : '',
              'Return ONLY valid JSON: { "title": string, "stepCount": number, "html": string } where html is a dark-themed responsive animated explanation card using inline CSS/SVG (no external CDNs).',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      },
    ],
    systemInstruction: 'Return strict valid JSON only for an educational visual animation.',
    temperature: 0.4,
    responseMimeType: 'application/json',
    signal,
    timeoutMs: 30_000,
  });

  const parsed = parseJsonSafe<Partial<SmartboardAnimateResponse>>(res.text);
  if (!parsed?.html) {
    throw new Error('Could not generate animation JSON.');
  }
  return {
    title: parsed.title || payload.question.slice(0, 60),
    stepCount: typeof parsed.stepCount === 'number' ? parsed.stepCount : 3,
    html: parsed.html,
    modelUsed: res.modelUsed,
  };
}

export async function directJeetLecture(
  apiKey: string,
  payload: {
    topic: string;
    classLevel?: string;
    language?: string;
    imageBase64?: string;
    imageMimeType?: string;
  },
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];
  if (payload.imageBase64) {
    const cleanData = payload.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (cleanData.length >= 20) {
      parts.push({
        inlineData: {
          mimeType: payload.imageMimeType || 'image/jpeg',
          data: cleanData,
        },
      });
    }
  }
  parts.push({
    text: [
      `Topic: ${payload.topic}`,
      payload.classLevel ? `Class/Level: ${payload.classLevel}` : '',
      `Language: ${payload.language || 'Hinglish'}`,
      'Return ONLY valid JSON matching: { "topicTitle": string, "subject": string, "level": string, "scenes": [{ "sceneNumber": number, "title": string, "speechText": string, "boardSteps": string[], "highlightTerms": string[], "simulationSvg": optional clean SVG string, "comprehensionCheck": optional { "question": string, "options": string[], "correctIndex": number, "explanation": string } }] } (4-6 scenes).',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const res = await callUserGeminiRest({
    apiKey,
    contents: [{ role: 'user', parts }],
    systemInstruction:
      'You are an engaging Indian Board/JEE teacher. Output strict JSON only with clear interactive teaching scenes.',
    temperature: 0.35,
    responseMimeType: 'application/json',
    signal,
    timeoutMs: 35_000,
  });

  const parsed = parseJsonSafe<Record<string, unknown>>(res.text);
  if (!parsed || !Array.isArray(parsed.scenes)) {
    throw new Error('Could not generate lecture scenes.');
  }
  return parsed;
}

export async function directJeetDoubt(
  apiKey: string,
  payload: {
    topicTitle: string;
    currentSceneTitle: string;
    currentBoardSteps: string[];
    doubtQuestion: string;
    language?: string;
  },
  signal?: AbortSignal
): Promise<{ speechReply: string; addedBoardNote?: string; highlightTerm?: string }> {
  const res = await callUserGeminiRest({
    apiKey,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              `Topic: ${payload.topicTitle} | Scene: ${payload.currentSceneTitle}`,
              `Board steps: ${payload.currentBoardSteps.join(' | ')}`,
              `Student doubt: ${payload.doubtQuestion}`,
              `Language: ${payload.language || 'Hinglish'}`,
              'Return ONLY valid JSON: { "speechReply": string, "addedBoardNote": string, "highlightTerm": string }.',
            ].join('\n'),
          },
        ],
      },
    ],
    systemInstruction:
      'You are a friendly Indian teacher answering a live student doubt concisely. Output strict JSON only.',
    temperature: 0.35,
    responseMimeType: 'application/json',
    signal,
    timeoutMs: 20_000,
  });

  const parsed = parseJsonSafe<{
    speechReply?: string;
    addedBoardNote?: string;
    highlightTerm?: string;
  }>(res.text);
  return {
    speechReply: parsed?.speechReply || res.text,
    addedBoardNote: parsed?.addedBoardNote,
    highlightTerm: parsed?.highlightTerm,
  };
}
