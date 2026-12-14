import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';

// Ordered by TPM capacity (1M TPM first for heavy images/JSON, then fast 65K TPM Live models).
// All verified active on v1beta Live API with Unlimited RPM & Unlimited RPD.
export const LIVE_ONE_SHOT_MODELS = [
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
  'models/gemini-3.8-live',
  'models/gemini-4-live',
  'models/gemini-3.1-flash-live-preview',
  'models/gemini-2.5-flash-native-audio-latest',
] as const;

// Voice + Interactive Smartboard Tutor Live API priority chain
export const LIVE_TUTOR_VOICE_MODELS = [
  'models/gemini-4-live',
  'models/gemini-3.8-live',
  'models/gemini-3.8-live-extended-thinking',
  'models/gemini-3.1-flash-live-preview',
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
  'models/gemini-2.5-flash-native-audio-latest',
] as const;

let cachedLiveOneShotClient: GoogleGenAI | null = null;
let cachedLiveOneShotKey = '';

export function getLiveV1BetaClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedLiveOneShotClient || cachedLiveOneShotKey !== apiKey) {
    cachedLiveOneShotKey = apiKey;
    cachedLiveOneShotClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveOneShotClient;
}

export interface LiveOneShotImagePart {
  data: string;
  mimeType?: string;
}

export interface LiveToolCallOptions {
  systemInstruction: string;
  userPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  images?: LiveOneShotImagePart[];
  toolDeclaration: FunctionDeclaration;
  models?: readonly string[];
  timeoutMs?: number;
}

function normalizeLiveModelName(model: string): string {
  const clean = model.trim();
  return clean.startsWith('models/') ? clean : `models/${clean}`;
}

function stripBase64Prefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/, '').trim();
}

/**
 * Runs a single verified Gemini Live API tool call over v1beta WebSocket:
 * - Always uses `responseModalities: [Modality.AUDIO]` (never TEXT, avoiding 1007 disconnects)
 * - Captures structured verified JSON from the model's function call
 * - Immediately calls `session.close()` as soon as the tool call payload arrives
 */
export async function runLiveOneShotTool<T = Record<string, unknown>>(
  opts: LiveToolCallOptions
): Promise<{ data: T; modelUsed: string }> {
  const ai = getLiveV1BetaClient();
  const models = opts.models ?? LIVE_ONE_SHOT_MODELS;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  let lastError: unknown = null;

  const imageList: Array<{ data: string; mimeType: string }> = [];
  if (opts.imageBase64 && opts.imageBase64.trim()) {
    imageList.push({
      data: stripBase64Prefix(opts.imageBase64),
      mimeType: opts.imageMimeType || 'image/jpeg',
    });
  }
  if (Array.isArray(opts.images)) {
    for (const img of opts.images.slice(0, 4)) {
      const cleaned = stripBase64Prefix(img?.data || '');
      if (cleaned.length >= 20) {
        imageList.push({
          data: cleaned,
          mimeType: img.mimeType || 'image/jpeg',
        });
      }
    }
  }

  for (const rawModel of models) {
    const model = normalizeLiveModelName(rawModel);
    try {
      const data = await new Promise<T>((resolve, reject) => {
        let settled = false;
        let sessionRef: { close?: () => void } | null = null;

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              sessionRef?.close?.();
            } catch {
              // ignore close error
            }
            reject(new Error(`Timeout after ${timeoutMs}ms on ${model}`));
          }
        }, timeoutMs);

        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            sessionRef?.close?.();
          } catch {
            // ignore close error
          }
          fn();
        };

        const config: Record<string, unknown> = {
          // CRITICAL: Never pass Modality.TEXT here or Gemini Live API drops with WebSocket 1007
          responseModalities: [Modality.AUDIO],
          systemInstruction: { parts: [{ text: opts.systemInstruction }] },
          tools: [{ functionDeclarations: [opts.toolDeclaration] }],
        };
        if (model.includes('extended-thinking')) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        } else if (model.includes('gemini-4-live') || model.includes('gemini-3.1-flash-live')) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        } else if (model.includes('gemini-2.5-flash-native-audio')) {
          config.thinkingConfig = { thinkingBudget: 0 };
        }

        void ai.live
          .connect({
            model,
            config,
            callbacks: {
              onopen: () => {},
              onmessage: (msg: LiveServerMessage) => {
                if (settled) return;
                const calls = msg?.toolCall?.functionCalls;
                if (Array.isArray(calls) && calls.length > 0) {
                  const matched =
                    calls.find((c) => c?.name === opts.toolDeclaration.name) ?? calls[0];
                  const args = (matched?.args ?? {}) as T;
                  finish(() => resolve(args));
                }
              },
              onerror: (err: unknown) => {
                finish(() =>
                  reject(err instanceof Error ? err : new Error(String(err || 'Live error')))
                );
              },
              onclose: (ev: { code?: number; reason?: string }) => {
                if (!settled) {
                  finish(() =>
                    reject(
                      new Error(
                        `Socket closed (${ev?.code ?? 'unknown'}${ev?.reason ? `: ${ev.reason}` : ''}) on ${model}`
                      )
                    )
                  );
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
            const parts: Array<
              { text: string } | { inlineData: { mimeType: string; data: string } }
            > = [{ text: opts.userPrompt }];
            for (const img of imageList) {
              parts.push({
                inlineData: {
                  mimeType: img.mimeType,
                  data: img.data,
                },
              });
            }
            session.sendClientContent({
              turns: [{ role: 'user', parts }],
              turnComplete: true,
            });
          })
          .catch((err) => finish(() => reject(err)));
      });

      return { data, modelUsed: model };
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (/api_key_invalid|permission_denied|gemini_api_key/i.test(errMsg)) {
        throw err;
      }
      console.warn(`[LiveOneShot] ${model} failed (${errMsg}), trying next Live model...`);
    }
  }

  throw lastError ?? new Error('All Live one-shot models failed');
}

export interface OneShotStepsSolutionResult {
  verifiedAnswer: string;
  steps: Array<{
    stepNumber: number;
    title: string;
    explanation: string;
    formula?: string;
  }>;
  fullSolutionMarkdown: string;
  modelUsed: string;
}

export async function generateSmartboardStepsAndSolution(params: {
  question: string;
  imageBase64?: string;
  imageMimeType?: string;
  images?: LiveOneShotImagePart[];
  language?: string;
}): Promise<OneShotStepsSolutionResult> {
  const declaration: FunctionDeclaration = {
    name: 'submit_verified_solution',
    description: 'Submit verified step-by-step breakdown and complete written solution.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        verifiedAnswer: { type: Type.STRING, description: 'Double-checked final answer' },
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              stepNumber: { type: Type.NUMBER },
              title: { type: Type.STRING },
              explanation: { type: Type.STRING },
              formula: { type: Type.STRING },
            },
            required: ['stepNumber', 'title', 'explanation'],
          },
        },
        fullSolutionMarkdown: {
          type: Type.STRING,
          description: 'Complete exam-ready written solution with clean headings and final answer.',
        },
      },
      required: ['verifiedAnswer', 'steps', 'fullSolutionMarkdown'],
    },
  };

  const { data, modelUsed } = await runLiveOneShotTool<{
    verifiedAnswer?: string;
    steps?: Array<{
      stepNumber?: number;
      title?: string;
      explanation?: string;
      formula?: string;
    }>;
    fullSolutionMarkdown?: string;
  }>({
    systemInstruction:
      'You are an unbiased Indian Board Exam (CBSE/Bihar Board/JEE) expert teacher. Silently verify every math calculation and concept twice so there is ZERO mistake. Immediately call `submit_verified_solution` with accurate steps and full written solution. Do NOT speak long audio.',
    userPrompt: `Language: ${params.language || 'Hinglish'}.\nQuestion: ${params.question}\nVerify carefully and call submit_verified_solution immediately.`,
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType,
    images: params.images,
    toolDeclaration: declaration,
    timeoutMs: 13_000,
  });

  const steps = Array.isArray(data.steps)
    ? data.steps
        .map((s, idx) => ({
          stepNumber: Number(s?.stepNumber) || idx + 1,
          title: String(s?.title || `Step ${idx + 1}`).trim(),
          explanation: String(s?.explanation || '').trim(),
          formula: s?.formula ? String(s.formula).trim() : undefined,
        }))
        .filter((s) => s.title || s.explanation || s.formula)
    : [];

  return {
    verifiedAnswer: String(data.verifiedAnswer || '').trim(),
    steps,
    fullSolutionMarkdown: String(data.fullSolutionMarkdown || '').trim(),
    modelUsed,
  };
}

export interface LiveVisionExtractionOutput {
  extractedText: string;
  questions: Array<{
    question: string;
    options?: string[];
  }>;
  modelUsed: string;
}

export async function extractQuestionsViaLiveVision(params: {
  imageBase64: string;
  imageMimeType?: string;
  instruction?: string;
  isTranslateMode?: boolean;
}): Promise<LiveVisionExtractionOutput> {
  const declaration: FunctionDeclaration = {
    name: 'submit_extracted_questions',
    description: 'Return clean extracted question text, equations, diagram labels, and MCQ options from the image.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        extractedText: {
          type: Type.STRING,
          description:
            'Complete structured text extracted from the image including all question text, options (A/B/C/D), formulas, equations, and diagram labels/values.',
        },
        questions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              question: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['question'],
          },
        },
      },
      required: ['extractedText'],
    },
  };

  const systemInstruction = params.isTranslateMode
    ? 'Extract all visible text, questions, options (A/B/C/D), and formulas from this image and translate cleanly into clear Hindi/English as appropriate. Immediately call `submit_extracted_questions`.'
    : 'Analyze this study image thoroughly. Extract EVERY written question, MCQ option (A/B/C/D), formula, equation, table, and diagram label/value accurately in the original language/script. Immediately call `submit_extracted_questions`.';

  const { data, modelUsed } = await runLiveOneShotTool<{
    extractedText?: string;
    questions?: Array<{ question?: string; options?: string[] }>;
  }>({
    systemInstruction,
    userPrompt:
      params.instruction ||
      (params.isTranslateMode
        ? 'Extract and translate all visible text and questions from this image, then immediately call submit_extracted_questions.'
        : 'Extract the complete question(s), MCQ options, formulas, and diagram details visible in this image, then immediately call submit_extracted_questions.'),
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType || 'image/jpeg',
    toolDeclaration: declaration,
    timeoutMs: 13_000,
  });

  const questions = Array.isArray(data.questions)
    ? data.questions
        .map((q) => ({
          question: String(q?.question || '').trim(),
          options: Array.isArray(q?.options)
            ? q.options.map((o) => String(o || '').trim()).filter(Boolean)
            : undefined,
        }))
        .filter((q) => q.question.length > 0)
    : [];

  let extractedText = String(data.extractedText || '').trim();
  if (!extractedText && questions.length > 0) {
    extractedText = questions
      .map((q, idx) => {
        const opts = q.options?.length ? `\n${q.options.join('\n')}` : '';
        return `${questions.length > 1 ? `Q${idx + 1}. ` : ''}${q.question}${opts}`;
      })
      .join('\n\n');
  }

  return {
    extractedText,
    questions,
    modelUsed,
  };
}
