import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { getGeminiClient } from './gemini.ts';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';
import { markLiveUserActivity } from './subjectsAi.ts';

function resolveSmartboardClient(userApiKey?: string): WaterfallClientLike {
  const cleaned =
    (typeof userApiKey === 'string' ? userApiKey.trim() : '') ||
    getRequestUserGeminiKey() ||
    '';
  if (cleaned) {
    return new GoogleGenAI({
      apiKey: cleaned,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    }) as unknown as WaterfallClientLike;
  }
  return getGeminiClient() as unknown as WaterfallClientLike;
}

/**
 * Verified Free Tier REST waterfall (excludes all 0/0 models:
 * never calls gemini-4-argon, gemini-4-carbon, gemini-4-neon,
 * gemini-3.1-pro, gemini-2.0-flash, or gemini-2.0-flash-lite).
 */
export const SMARTBOARD_MODEL_WATERFALL: readonly string[] = [
  'gemini-3.5-flash-lite', // Primary: 15 RPM / 250K TPM (fastest verified Free Tier JSON + Canvas)
  'gemini-3.1-flash-lite', // Fallback 1: 15 RPM / 250K TPM
  'gemini-3.8-flash',      // Fallback 2: 5 RPM / 250K TPM
  'gemini-4-hydrogen',     // Fallback 3: 5 RPM / 250K TPM
  'gemini-3.6-flash',      // Fallback 4: 5 RPM / 250K TPM
  'gemma-4-31b-it',        // Last fallback: 30 RPM / 16K TPM (low TPM, keep last)
] as const;

const liveModelCooldownUntil = new Map<string, number>();
const MODEL_COOLDOWN_MS = 60_000;

export interface SmartboardBoardLine {
  id: number;
  type: 'given' | 'formula' | 'calculation' | 'highlight' | 'answer';
  text: string;
  spokenNote: string;
}

export interface SmartboardStep {
  stepNumber: number;
  title: string;
  explanation: string;
  mathExpression?: string;
}

export interface SmartboardSolveImage {
  data: string;
  mimeType?: string;
}

export interface SmartboardSolveResult {
  questionClean: string;
  subject: string;
  boardLines: SmartboardBoardLine[];
  steps: SmartboardStep[];
  solution: string;
  finalAnswer: string;
  narrationScript: string;
  modelUsed: string;
}

export interface SmartboardAnimationResult {
  title: string;
  stepCount: number;
  html: string;
  modelUsed: string;
}

function isRetryableError(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message || err || '').toLowerCase();
  const status = (err as { status?: unknown; code?: unknown })?.status ||
    (err as { code?: unknown })?.code;
  if ([404, 408, 429, 500, 502, 503, 504].includes(Number(status))) return true;
  return (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('not found')
  );
}

/**
 * Safely extracts a JSON object even if the model wraps it in markdown fences
 * or prepends/appends conversational text.
 */
export function extractJsonObject<T>(rawText: string): T {
  const trimmed = String(rawText || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const cleaned = (fenceMatch && fenceMatch[1] ? fenceMatch[1] : trimmed)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(slice) as T;
    }
    throw new Error('Invalid JSON returned by model');
  }
}

export interface WaterfallClientLike {
  models: {
    generateContent: (params: {
      model: string;
      contents: unknown;
      config?: Record<string, unknown>;
    }) => Promise<{ text?: string }>;
  };
}

function withAbortAndTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  model: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Model ${model} request timeout after ${timeoutMs}ms`));
    }, timeoutMs);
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

export async function generateWithWaterfall<T = string>(
  systemInstruction: string,
  userPrompt: string,
  options: {
    expectJson?: boolean;
    temperature?: number;
    maxOutputTokens?: number;
    timeoutMs?: number;
    images?: SmartboardSolveImage[];
    aiClient?: WaterfallClientLike;
    userApiKey?: string;
    validate?: (text: string, modelUsed: string) => T;
  } = {}
): Promise<{ text: string; parsed: T; modelUsed: string }> {
  const ai = options.aiClient ?? resolveSmartboardClient(options.userApiKey);
  const {
    expectJson = false,
    temperature = 0.25,
    maxOutputTokens = 4096,
    timeoutMs = 28000,
    images = [],
    validate,
  } = options;

  const cleanImages = images
    .filter((img) => Boolean(img?.data?.trim()))
    .slice(0, 4)
    .map((img) => ({
      data: img.data.replace(/^data:[^;]+;base64,/, '').trim(),
      mimeType: img.mimeType || 'image/jpeg',
    }))
    .filter((img) => img.data.length >= 20);

  let lastError: unknown = new Error('All Smartboard models failed');

  const hasUserKey = Boolean(getRequestUserGeminiKey());
  const useCooldown = !options.aiClient && !hasUserKey;
  const now = Date.now();
  const activeModels = useCooldown
    ? SMARTBOARD_MODEL_WATERFALL.filter((m) => (liveModelCooldownUntil.get(m) ?? 0) <= now)
    : SMARTBOARD_MODEL_WATERFALL;
  const candidateModels = activeModels.length > 0 ? activeModels : SMARTBOARD_MODEL_WATERFALL;

  for (const model of candidateModels) {
    try {
      const isGemma = model.toLowerCase().includes('gemma');

      const contents: unknown =
        cleanImages.length > 0
          ? {
              parts: [
                ...cleanImages.map((img) => ({
                  inlineData: {
                    mimeType: img.mimeType,
                    data: img.data,
                  },
                })),
                {
                  text: isGemma
                    ? `${systemInstruction}\n\n---\n\n${userPrompt}`
                    : userPrompt,
                },
              ],
            }
          : isGemma
            ? `${systemInstruction}\n\n---\n\n${userPrompt}`
            : userPrompt;

      const config: Record<string, unknown> = {
        temperature,
        maxOutputTokens,
      };

      if (!isGemma) {
        config.systemInstruction = systemInstruction;
        if (expectJson) {
          config.responseMimeType = 'application/json';
        }
      }

      const response = await withAbortAndTimeout(
        ai.models.generateContent({
          model,
          contents,
          config,
        }),
        timeoutMs,
        model
      );

      const text = (response?.text || '').trim();
      if (!text) {
        throw new Error(`Empty response from ${model}`);
      }

      const parsed = validate ? validate(text, model) : (text as unknown as T);
      if (useCooldown) {
        liveModelCooldownUntil.delete(model);
      }
      return { text, parsed, modelUsed: model };
    } catch (err) {
      lastError = err;
      const msg = String((err as { message?: unknown })?.message || err || '');
      console.warn(`[SmartboardAI] Model ${model} failed:`, msg);
      if (useCooldown && isRetryableError(err)) {
        liveModelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
      }
      if (!isRetryableError(err)) {
        const lower = msg.toLowerCase();
        if (lower.includes('api key') || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
          throw err;
        }
      }
    }
  }

  throw lastError;
}

export async function solveSmartboardQuestion(
  question: string,
  language: 'hi' | 'hinglish' | 'en' = 'hinglish',
  options: {
    images?: SmartboardSolveImage[];
    userInstruction?: string;
    studentContext?: { studentName?: string; classLabel?: string; subject?: string };
    aiClient?: WaterfallClientLike;
    userApiKey?: string;
  } = {}
): Promise<SmartboardSolveResult> {
  const images = options.images ?? [];
  const hasImages = images.some((i) => Boolean(i?.data?.trim()));
  const classContext = options.studentContext?.classLabel
    ? `Student Class/Track: ${options.studentContext.classLabel}. `
    : '';
  const subjectHint = options.studentContext?.subject
    ? `Subject Hint: ${options.studentContext.subject}. `
    : '';

  const systemInstruction = `You are an expert Bihar Board Class 10 & NCERT teacher teaching on an interactive AI Smartboard.
${classContext}${subjectHint}Solve the student's question accurately, step-by-step, in clear ${
    language === 'en'
      ? 'English'
      : language === 'hi'
        ? 'Hindi (clear Devanagari matching Indian textbooks)'
        : 'Hindi / Hinglish (easy Devanagari or Hinglish matching the question)'
  }.
${hasImages ? 'IMPORTANT: If an image/photo is attached, carefully read the EXACT printed or handwritten question (including any MCQ options A/B/C/D and diagram values) from the photo and place it verbatim in "questionClean".\n' : ''}Return ONLY a valid JSON object matching this exact schema (no markdown, no extra text):
{
  "questionClean": "Clean restated or extracted question",
  "subject": "Maths | Physics | Chemistry | Biology | General",
  "boardLines": [
    {
      "id": 1,
      "type": "given | formula | calculation | highlight | answer",
      "text": "Short crisp line to write on the dark smartboard",
      "spokenNote": "Natural 1-sentence teacher explanation to speak aloud for this line"
    }
  ],
  "steps": [
    {
      "stepNumber": 1,
      "title": "Short step title",
      "explanation": "Clear explanation of what we are doing in this step",
      "mathExpression": "Optional equation or key relation"
    }
  ],
  "solution": "Complete, well-formatted final solution text with clear paragraphs and final result.",
  "finalAnswer": "Concise final answer (e.g., Area = 30 sq. units)",
  "narrationScript": "Smooth, friendly 4-6 sentence spoken teacher summary for voice playback."
}
Rules:
- Double-check all arithmetic and algebra before responding.
- Produce 4 to 8 boardLines and 3 to 6 steps.
- Never include raw LaTeX backslashes that break JSON; use clean Unicode math symbols (², √, π, θ, ×, ÷, °, →) so it renders cleanly everywhere.`;

  const promptParts: string[] = [];
  if (question.trim()) {
    promptParts.push(`Question: ${question.trim()}`);
  } else if (hasImages) {
    promptParts.push('Read the question from the attached image and solve it completely.');
  }
  if (options.userInstruction?.trim()) {
    promptParts.push(`Instruction/Preference: ${options.userInstruction.trim()}`);
  }

  const { parsed, modelUsed } = await generateWithWaterfall<Omit<SmartboardSolveResult, 'modelUsed'>>(
    systemInstruction,
    promptParts.join('\n'),
    {
      expectJson: true,
      temperature: 0.2,
      maxOutputTokens: 3200,
      timeoutMs: 14000,
      images,
      aiClient: options.aiClient,
      userApiKey: options.userApiKey,
      validate: (rawText) => {
        const obj = extractJsonObject<Omit<SmartboardSolveResult, 'modelUsed'>>(rawText);
        if (!Array.isArray(obj.steps) || obj.steps.length === 0 || !obj.solution) {
          throw new Error('Incomplete Smartboard solution payload');
        }
        return obj;
      },
    }
  );

  const normalizedBoardLines: SmartboardBoardLine[] = Array.isArray(parsed.boardLines)
    ? parsed.boardLines
        .filter((b) => Boolean(b && typeof b.text === 'string' && b.text.trim()))
        .map((b, idx) => ({
          id: typeof b.id === 'number' && Number.isFinite(b.id) ? b.id : idx + 1,
          type:
            b.type === 'given' ||
            b.type === 'formula' ||
            b.type === 'calculation' ||
            b.type === 'highlight' ||
            b.type === 'answer'
              ? b.type
              : 'calculation',
          text: String(b.text).trim(),
          spokenNote: typeof b.spokenNote === 'string' ? b.spokenNote.trim() : '',
        }))
    : [];

  return {
    questionClean: (parsed.questionClean || question || 'Image Question').trim(),
    subject: (parsed.subject || 'General').trim(),
    boardLines: normalizedBoardLines,
    steps: parsed.steps.map((s, idx) => ({
      stepNumber:
        typeof s.stepNumber === 'number' && Number.isFinite(s.stepNumber) ? s.stepNumber : idx + 1,
      title: String(s.title || `Step ${idx + 1}`).trim(),
      explanation: String(s.explanation || '').trim(),
      mathExpression: typeof s.mathExpression === 'string' ? s.mathExpression.trim() : undefined,
    })),
    solution: String(parsed.solution).trim(),
    finalAnswer: String(parsed.finalAnswer || '').trim(),
    narrationScript: String(parsed.narrationScript || parsed.solution).trim(),
    modelUsed,
  };
}

/**
 * Extracts and validates a self-contained HTML5 Canvas/SVG animation document.
 * Injects an error reporter bridge so the React iframe wrapper can catch runtime crashes.
 */
export function sanitizeAndWrapAnimationHtml(raw: string): { html: string; stepCount: number } {
  let code = String(raw || '').trim();

  // Strip outer markdown code fences if present
  const fenceMatch = code.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    code = fenceMatch[1].trim();
  }

  // Reject external script/stylesheet CDNs for offline/WebView safety
  if (/<script[^>]+src\s*=/i.test(code) || /<link[^>]+href\s*=\s*["']https?:/i.test(code)) {
    throw new Error('External CDN references are not allowed in Smartboard animations');
  }

  if (!/<canvas[\s>]/i.test(code) && !/<svg[\s>]/i.test(code)) {
    throw new Error('Generated animation does not contain a <canvas> or <svg> element');
  }

  const errorBridgeScript = `<script>
(function(){
  window.addEventListener('error', function(e){
    try { parent.postMessage({ type: 'SMARTBOARD_ANIM_ERROR', message: e.message || 'Animation script error' }, '*'); } catch(_) {}
  });
  window.addEventListener('unhandledrejection', function(e){
    try { parent.postMessage({ type: 'SMARTBOARD_ANIM_ERROR', message: String(e.reason || 'Promise error') }, '*'); } catch(_) {}
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(code)) {
    code = code.replace(/<head[^>]*>/i, (m) => `${m}\n${errorBridgeScript}`);
  } else if (/<html[^>]*>/i.test(code)) {
    code = code.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${errorBridgeScript}</head>`);
  } else {
    code = `<!DOCTYPE html><html><head><meta charset="utf-8" />${errorBridgeScript}</head><body>${code}</body></html>`;
  }

  const stepMatches = code.match(/Step\s*[1-6]/gi);
  const stepCount = stepMatches
    ? Math.min(6, Math.max(3, new Set(stepMatches.map((s) => s.toLowerCase())).size))
    : 3;

  return { html: code, stepCount };
}

export async function generateSmartboardAnimation(
  question: string,
  stepsSummary?: string,
  options: { aiClient?: WaterfallClientLike; userApiKey?: string } = {}
): Promise<SmartboardAnimationResult> {
  const systemInstruction = `You are a specialist 2D educational physics, mathematics, and science visual animator.
Create ONE complete, self-contained HTML5 file (pure HTML + CSS + vanilla JS with <canvas> or animated <svg>) that visually animates the solution to the student's question in the style of clean dark-mode glowing vector animations (like 3Blue1Brown / Manim 2D).

STRICT DESIGN & CODE RULES:
1. ZERO external libraries, ZERO CDN links, ZERO fonts from URLs. Pure vanilla HTML/CSS/JS only.
2. Visual Theme (must match AI Smartboard):
   - Background: dark purple/navy #0b081a with subtle faint dot grid (#1f1942)
   - Neon Cyan: #22d3ee (primary geometry / motion / rays)
   - Solar Gold: #facc15 (highlights / formulas / angles / given values)
   - Plasma Magenta: #e879f9 (forces / vectors / active labels)
   - Emerald: #34d399 (final answer / shaded area / result)
   - Clean crisp sans-serif text (#f8fafc) with generous padding so labels NEVER overlap each other or clip outside the viewport.
3. Responsive Layout (Mobile & Desktop):
   - Full viewport container (100vw x 100vh, overflow: hidden, flex column).
   - Top 78%: Crisp high-DPI <canvas> (scaled using window.devicePixelRatio + ResizeObserver) or responsive viewBox <svg>.
   - Bottom 22%: Sleek dark control bar with:
     - Short 1-line Hindi/Hinglish caption explaining the current step
     - Interactive buttons: Play/Pause, Step 1, Step 2, Step 3 (and Step 4 if needed), Replay
4. Animation Choreography:
   - Smooth 60fps requestAnimationFrame animation that progresses step-by-step (Step 1: Draw setup & given values -> Step 2: Animate motion/forces/construction/substitution -> Step 3: Highlight formula & final answer).
   - Auto-play on load and loop gently or pause cleanly on final answer.
   - Use clean Unicode math symbols (², √, π, θ, °, ×, ÷) — never raw LaTeX.
5. Output ONLY the complete HTML document starting with <!DOCTYPE html>. No markdown prose before or after.`;

  const prompt = stepsSummary
    ? `Question: ${question}\n\nVerified Solution Context (match these exact numbers & final answer):\n${stepsSummary}`
    : `Question: ${question}`;

  const { parsed, modelUsed } = await generateWithWaterfall<{ html: string; stepCount: number }>(
    systemInstruction,
    prompt,
    {
      expectJson: false,
      temperature: 0.35,
      maxOutputTokens: 6000,
      timeoutMs: 22000,
      aiClient: options.aiClient,
      userApiKey: options.userApiKey,
      validate: (rawText) => sanitizeAndWrapAnimationHtml(rawText),
    }
  );

  return {
    title: question.slice(0, 72),
    stepCount: parsed.stepCount,
    html: parsed.html,
    modelUsed,
  };
}

/**
 * Mount these routes in server.ts:
 *   registerSmartboardRoutes(app);
 */
export function registerSmartboardRoutes(app: Express): void {
  app.post('/api/smartboard/solve', async (req: Request, res: Response) => {
    markLiveUserActivity(15_000);
    try {
      const question = String(req.body?.question || req.body?.prompt || '').trim();
      const rawLang = String(req.body?.language || 'hinglish').toLowerCase();
      const language: 'hi' | 'hinglish' | 'en' =
        rawLang === 'en' ? 'en' : rawLang === 'hi' ? 'hi' : 'hinglish';
      const userInstruction =
        typeof req.body?.userInstruction === 'string' ? req.body.userInstruction.trim() : undefined;
      const studentContext =
        req.body?.studentContext && typeof req.body.studentContext === 'object'
          ? (req.body.studentContext as {
              studentName?: string;
              classLabel?: string;
              subject?: string;
            })
          : undefined;

      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images: SmartboardSolveImage[] = rawImages
        .filter(
          (i: unknown): i is { data: string; mimeType?: string } =>
            Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
        )
        .slice(0, 4)
        .map((i: { data: string; mimeType?: string }) => ({
          data: i.data,
          mimeType: i.mimeType || 'image/jpeg',
        }));

      if (images.length === 0 && typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()) {
        images.push({
          data: req.body.imageBase64,
          mimeType: typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType : 'image/jpeg',
        });
      }

      if (!question && images.length === 0) {
        return res.status(400).json({ error: 'Question or image is required' });
      }

      const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;
      const result = await solveSmartboardQuestion(question, language, {
        images,
        userInstruction,
        studentContext,
        userApiKey,
      });
      return res.json(result);
    } catch (err: unknown) {
      console.error('[POST /api/smartboard/solve] Error:', err);
      const message = err instanceof Error ? err.message : 'Unknown error';
      return res.status(500).json({
        error: 'Solution generate karne me problem aayi. Kripya Retry karein.',
        detail: message,
      });
    }
  });

  app.post('/api/smartboard/animate', async (req: Request, res: Response) => {
    markLiveUserActivity(15_000);
    try {
      const question = String(req.body?.question || req.body?.prompt || '').trim();
      const stepsSummary = req.body?.stepsSummary ? String(req.body.stepsSummary) : undefined;

      if (!question) {
        return res.status(400).json({ error: 'Question is required' });
      }

      const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;
      const result = await generateSmartboardAnimation(question, stepsSummary, { userApiKey });
      return res.json(result);
    } catch (err: unknown) {
      console.error('[POST /api/smartboard/animate] Error:', err);
      const message = err instanceof Error ? err.message : 'Unknown error';
      return res.status(500).json({
        error: 'Animation banane me error aaya. Dobara try karein.',
        detail: message,
      });
    }
  });
}
