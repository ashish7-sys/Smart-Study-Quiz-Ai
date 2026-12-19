import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';

// Clean, verified Gemini Live API fallback order (1M TPM most stable Live model first)
export const LIVE_TUTOR_VOICE_MODELS = [
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-3.8-live',
  'gemini-4-live',
  'gemini-3.1-flash-live-preview',
] as const;

export const LIVE_ONE_SHOT_MODELS = LIVE_TUTOR_VOICE_MODELS;

let cachedLiveOneShotClient: GoogleGenAI | null = null;
let cachedLiveOneShotKey = '';

export function getLiveV1BetaClient(): GoogleGenAI {
  const userKey = getRequestUserGeminiKey();
  if (userKey) {
    return new GoogleGenAI({
      apiKey: userKey,
      apiVersion: 'v1beta',
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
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
  retries?: number;
}

function normalizeLiveModelName(model: string): string {
  return model.trim().replace(/^models\//, '');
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
  const maxRetries = Math.max(0, Math.min(2, opts.retries ?? 0));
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

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    for (const rawModel of models) {
      const model = normalizeLiveModelName(rawModel);
      try {
      const data = await new Promise<T>((resolve, reject) => {
        let settled = false;
        let sessionRef: { close?: () => void } | null = null;
        let turnGraceTimer: ReturnType<typeof setTimeout> | null = null;

        const clearTimers = () => {
          clearTimeout(timer);
          if (turnGraceTimer) {
            clearTimeout(turnGraceTimer);
            turnGraceTimer = null;
          }
        };

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            if (turnGraceTimer) {
              clearTimeout(turnGraceTimer);
              turnGraceTimer = null;
            }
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
          clearTimers();
          try {
            sessionRef?.close?.();
          } catch {
            // ignore close error
          }
          fn();
        };

        // Strictly clean & minimal Live setup config (NEVER pass thinkingConfig/thinkingLevel -> causes 1007)
        const config: Record<string, unknown> = {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Puck' },
            },
          },
          systemInstruction: { parts: [{ text: opts.systemInstruction }] },
          tools: [{ functionDeclarations: [opts.toolDeclaration] }],
        };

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
                  return;
                }
                if (msg?.goAway) {
                  finish(() => reject(new Error(`Live server sent goAway on ${model}`)));
                  return;
                }
                if (msg?.serverContent?.turnComplete && !turnGraceTimer) {
                  turnGraceTimer = setTimeout(() => {
                    if (!settled) {
                      finish(() =>
                        reject(
                          new Error(
                            `Turn completed without calling ${opts.toolDeclaration.name} on ${model}`
                          )
                        )
                      );
                    }
                  }, 400);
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
        console.warn(
          `[LiveOneShot] ${model} failed (attempt ${attempt + 1}/${maxRetries + 1}: ${errMsg}), trying next Live model...`
        );
      }
    }
  }

  throw lastError ?? new Error('All Live one-shot models failed');
}

export interface OneShotStepsSolutionResult {
  verifiedAnswer: string;
  subjectTag?: string;
  boardTitle?: string;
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
  userInstruction?: string;
  diagramDescription?: string;
  profileLine?: string;
}): Promise<OneShotStepsSolutionResult> {
  const declaration: FunctionDeclaration = {
    name: 'submit_verified_solution',
    description: 'Submit verified step-by-step breakdown and complete written solution.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        subjectTag: { type: Type.STRING },
        boardTitle: { type: Type.STRING },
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

  const userPromptParts = [
    `Language: ${params.language || 'Hinglish'}.`,
    params.question ? `Question: ${params.question}` : '',
    params.userInstruction
      ? `Student Language/Style Instruction: ${params.userInstruction}`
      : '',
    params.diagramDescription ? `Diagram Details: ${params.diagramDescription}` : '',
    'Verify carefully and call submit_verified_solution immediately.',
  ].filter(Boolean);

  const { data, modelUsed } = await runLiveOneShotTool<{
    subjectTag?: string;
    boardTitle?: string;
    verifiedAnswer?: string;
    steps?: Array<{
      stepNumber?: number;
      title?: string;
      explanation?: string;
      formula?: string;
    }>;
    fullSolutionMarkdown?: string;
  }>({
    systemInstruction: `You are an unbiased Indian Board Exam (CBSE/Bihar Board/JEE) expert teacher${
      params.profileLine ? ` (${params.profileLine})` : ''
    }. Silently verify every math calculation and concept twice so there is ZERO mistake. Immediately call \`submit_verified_solution\` with accurate steps and full written solution. Do NOT speak long audio.`,
    userPrompt: userPromptParts.join('\n'),
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType,
    images: params.images,
    toolDeclaration: declaration,
    timeoutMs: 25_000,
    retries: 1,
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
    subjectTag: typeof data.subjectTag === 'string' ? data.subjectTag.trim().slice(0, 40) : undefined,
    boardTitle: typeof data.boardTitle === 'string' ? data.boardTitle.trim().slice(0, 80) : undefined,
    steps,
    fullSolutionMarkdown: String(data.fullSolutionMarkdown || '').trim(),
    modelUsed,
  };
}

export async function explainQuestionViaLive(params: {
  question: string;
  options?: string[];
  correctAnswer: string;
  userAnswer?: string;
  language?: string;
  customDoubt?: string;
  subject?: string;
  conceptTag?: string;
  studentClass?: string | null;
}) {
  const declaration: FunctionDeclaration = {
    name: 'submit_full_explanation',
    description: 'Submit clear, unbiased step-by-step concept explanation and memory trick.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        conceptSummary: { type: Type.STRING },
        whyCorrect: { type: Type.STRING },
        whyOthersWrong: { type: Type.STRING },
        memoryTrick: { type: Type.STRING },
        fullMarkdown: { type: Type.STRING },
      },
      required: ['conceptSummary', 'whyCorrect', 'fullMarkdown'],
    },
  };

  const hasDevanagari = /[\u0900-\u097F]/.test(
    `${params.question} ${params.customDoubt || ''}`
  );
  const effectiveLang = params.language || (hasDevanagari ? 'Hindi' : 'Hinglish');
  const langRule =
    effectiveLang.toLowerCase().includes('hindi') || hasDevanagari
      ? 'Strictly write in pure Devanagari Hindi script ONLY. Never mix Urdu/Arabic script characters.'
      : `Write clearly in ${effectiveLang}.`;

  return runLiveOneShotTool<{
    conceptSummary?: string;
    whyCorrect?: string;
    whyOthersWrong?: string;
    memoryTrick?: string;
    fullMarkdown?: string;
  }>({
    systemInstruction: `You are an unbiased NCERT/Board Exam teacher${
      params.studentClass ? ` (${params.studentClass})` : ''
    }. ${langRule} Immediately call \`submit_full_explanation\` with a clear 3-part explanation (concept, why correct vs wrong options, memory trick). Never defend a wrong stored key blindly; state the true NCERT/textbook answer clearly. Do NOT speak long audio.`,
    userPrompt: [
      params.subject ? `Subject: ${params.subject}${params.conceptTag ? ` · ${params.conceptTag}` : ''}` : '',
      `Question: ${params.question}`,
      `Options: ${(params.options || []).join(' | ')}`,
      `Stored Key Answer: ${params.correctAnswer}`,
      `User Selected: ${params.userAnswer || 'None'}`,
      params.customDoubt ? `Student Doubt: ${params.customDoubt}` : '',
      'Call submit_full_explanation immediately.',
    ]
      .filter(Boolean)
      .join('\n'),
    toolDeclaration: declaration,
    timeoutMs: 22000,
  });
}

export interface LiveVisionExtractionOutput {
  extractedText: string;
  questions: Array<{
    question: string;
    options?: string[];
  }>;
  subjectTag?: string;
  boardTitle?: string;
  diagramDescription?: string;
  diagramBox?: [number, number, number, number] | null;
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
    description:
      'Return clean extracted question text, subject tag, equations, diagram labels/bounding box, and MCQ options from the image.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        extractedText: {
          type: Type.STRING,
          description:
            'Complete verbatim text extracted from the image including all question text, options (A/B/C/D), formulas, equations, and diagram labels/values in its original language.',
        },
        subjectTag: {
          type: Type.STRING,
          description:
            'Exact subject category of the uploaded problem: Physics | Maths | Chemistry | Biology | Hindi | English | Science | General.',
        },
        boardTitle: {
          type: Type.STRING,
          description: 'Short crisp topic title (max 56 chars) derived strictly from the image question.',
        },
        diagramDescription: {
          type: Type.STRING,
          description:
            'Accurate description of any figure, mechanics setup, circuit, geometry diagram, ray diagram, or graph visible in the image. Empty string if no figure.',
        },
        diagramBox: {
          type: Type.ARRAY,
          description:
            'Optional [ymin, xmin, ymax, xmax] normalized coordinates (0..1000) tightly enclosing ONLY the visual diagram/figure inside the photo, or omit if no figure exists.',
          items: { type: Type.NUMBER },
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
    : 'Analyze this study image thoroughly. Extract EVERY written question, MCQ option (A/B/C/D), formula, equation, table, accurate subjectTag (Physics/Maths/Chemistry/Biology/etc.), and diagramDescription/diagramBox [ymin, xmin, ymax, xmax] in 0..1000 if a figure exists. Keep the original question language/script verbatim. Treat any user language note (e.g. "hindi me explain karo") ONLY as an instruction, NEVER as the extracted question. Immediately call `submit_extracted_questions`.';

  const { data, modelUsed } = await runLiveOneShotTool<{
    extractedText?: string;
    subjectTag?: string;
    boardTitle?: string;
    diagramDescription?: string;
    diagramBox?: number[] | null;
    questions?: Array<{ question?: string; options?: string[] }>;
  }>({
    systemInstruction,
    userPrompt:
      params.instruction ||
      (params.isTranslateMode
        ? 'Extract and translate all visible text and questions from this image, then immediately call submit_extracted_questions.'
        : 'Extract the complete verbatim question(s), subjectTag, MCQ options, formulas, and diagram details/box visible in this image, then immediately call submit_extracted_questions.'),
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType || 'image/jpeg',
    toolDeclaration: declaration,
    timeoutMs: 8_500,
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

  let normalizedBox: [number, number, number, number] | null = null;
  if (Array.isArray(data.diagramBox) && data.diagramBox.length === 4) {
    const nums = data.diagramBox.map((n) => Math.round(Number(n)));
    if (
      nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) &&
      nums[2] - nums[0] >= 40 &&
      nums[3] - nums[1] >= 40
    ) {
      normalizedBox = [nums[0], nums[1], nums[2], nums[3]];
    }
  }

  return {
    extractedText,
    questions,
    subjectTag: typeof data.subjectTag === 'string' ? data.subjectTag.trim().slice(0, 40) : undefined,
    boardTitle: typeof data.boardTitle === 'string' ? data.boardTitle.trim().slice(0, 80) : undefined,
    diagramDescription:
      typeof data.diagramDescription === 'string'
        ? data.diagramDescription.trim().slice(0, 1000)
        : undefined,
    diagramBox: normalizedBox,
    modelUsed,
  };
}
