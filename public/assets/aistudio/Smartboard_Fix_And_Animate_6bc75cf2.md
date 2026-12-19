# AI Smartboard Fix (REST Decoupling + Voice Timeout) & On-Demand 2D Animate Feature

## Part 1: Implementation Instructions

Update the existing **AI Smartboard** feature (both backend and frontend) in this repository to fix the stuck `Connecting` / silent `Live` / empty `Steps` & `Solution` bugs, fix the mobile header overlap, and add a non-blocking, on-demand **2D Neon Visual Animation** player (`✨ Animate` -> `⏳ Generating...` -> `▶ View`).

Locate the existing Smartboard frontend component, API client (`src/services/api.ts` or equivalent), Express server (`server.ts`), and Gemini client/router (`server/gemini.ts`) in the repo. Adapt all file paths, imports, types, and Tailwind/CSS classes to match the existing project cleanly without breaking any other pages, modals, or Android WebView behavior. Preserve all existing component props, dark purple/navy glassmorphic styling, and same-origin `/api` (`VITE_API_BASE_URL || ""`) networking.

### Required Changes

#### 1. Move `Live Solution` Board Lines, `Steps`, and `Solution` to a Single Fast REST Endpoint (`POST /api/smartboard/solve`)
- Remove Live API WebSocket dependency from `Steps`, `Solution`, and `Live Solution` text/board generation.
- Return `boardLines`, `steps`, `solution`, and `narrationScript` together in one structured JSON response from `POST /api/smartboard/solve`.
- Use the verified **6-model Free Tier REST waterfall** (match exact model ID strings already used in `server/gemini.ts`):
  1. `gemini-3.8-flash` (Primary — 5 RPM / 250K TPM)
  2. `gemini-4-hydrogen` (Fallback 1 — 5 RPM / 250K TPM)
  3. `gemini-3.6-flash` (Fallback 2 — 5 RPM / 250K TPM)
  4. `gemini-3.5-flash-lite` (Fallback 3 — 15 RPM / 250K TPM)
  5. `gemini-3.1-flash-lite` (Fallback 4 — 15 RPM / 250K TPM)
  6. `gemma-4-31b-it` (Last fallback — 30 RPM / 16K TPM; keep last because of 16K TPM)
- **Exclude all `0/0` Free Tier models**: never call `gemini-4-argon`, `gemini-4-carbon`, `gemini-4-neon`, `gemini-3.1-pro`, `gemini-2.0-flash`, or `gemini-2.0-flash-lite`.
- Use defensive JSON extraction (strip markdown fences like ```` ```json ```` and recover JSON objects cleanly) and automatically fall back to the next model on `429`, `503`, timeout, or invalid JSON.
- On the frontend, never hang forever on `"Teacher is writing on the board..."` — if all models fail, display an inline error banner with a working **Retry** button.

#### 2. Decouple Live API Voice Narration (Never Block Text/Board)
- Render `boardLines`, `steps`, and `solution` immediately as soon as `/api/smartboard/solve` resolves, even if voice is still connecting, muted, or unavailable.
- Reserve Live API models (`gemini-2.5-flash-native-audio-preview-12-2025` with `1M TPM`, or `gemini-4-live` / `gemini-3.8-live`) **strictly for optional voice narration** of the already-returned `narrationScript`.
- Add a strict **12-second connection timeout** on the voice WebSocket. If the voice socket fails, disconnects, or times out, fall back gracefully to `window.speechSynthesis` (preferring `hi-IN` / `en-IN` voice) or Silent Board Mode — never clear or block `Live Solution`, `Steps`, or `Solution`.

#### 3. Fix Mobile Header Overlap
- In the AI Smartboard top header bar, ensure the title + status badge container uses `min-w-0 flex-1` and the right-side action buttons (Refresh, Eraser, Speaker, Close) use `shrink-0` with compact padding so the `Connecting` / `Live` status pill never overlaps the circular Refresh (`↻`) icon on narrow mobile screens.

#### 4. Add Non-Blocking 4-State `✨ Animate` Feature (`POST /api/smartboard/animate`)
- Place a compact 4-state pill button inside the **`QUESTION` card header** (right-aligned opposite the yellow `QUESTION` badge so the 3 top tabs `Live Solution | Steps | Solution` stay uncluttered on mobile):
  - **`idle`**: `✨ Animate`
  - **`generating`**: `⏳ Generating...` (runs asynchronously in the background while the student continues reading `Steps` / `Solution` or watching `Live Solution`)
  - **`ready`**: `▶ View` (glowing cyan/emerald pill)
  - **`error`**: `↻ Retry`
- **Quota safety & caching**: Only trigger `/api/smartboard/animate` when the user explicitly taps `✨ Animate` (never auto-run on every question). Cache the generated animation HTML per normalized question string in component state/ref so reopening `▶ View` is instant.
- **Auto-reset**: Whenever the user asks a new question, crops a new screen question, or clears the board, abort any in-flight animation request (`AbortController`) and reset the animation state back to `idle`.
- **Sandboxed Player (`SmartboardAnimationPlayer`)**:
  - Tapping `▶ View` renders the animation directly inside the Smartboard main board area using `<iframe sandbox="allow-scripts" srcDoc={...} />`.
  - Use the same 6-model REST waterfall on the backend to generate a self-contained, zero-CDN, pure vanilla **2D HTML5 Canvas / SVG** dark-neon animation (`#0b081a` background, cyan `#22d3ee`, gold `#facc15`, magenta `#e879f9`, emerald `#34d399`) with responsive scaling and built-in **Play/Pause**, **Step 1 / 2 / 3**, and **Replay** controls.
  - Include a `postMessage` runtime error listener in the player wrapper: if the generated script throws a runtime error, show a clean fallback card with a `Retry` button instead of a blank screen.
  - Include `← Back to Board`, `Replay`, and `Expand` controls above the animation viewport; switching to `Live Solution`, `Steps`, or `Solution` tabs exits the animation view without losing the cached animation.

---

## Part 2: Complete TypeScript Reference Code

Adapt imports, paths, and styling tokens to match the repository structure.

### 1. Backend: `server/smartboardAi.ts`

```ts
import type { Express, Request, Response } from "express";
// Adapt this import to your existing Gemini client helper in server/gemini.ts
import { getGeminiClient } from "./gemini";

/**
 * Verified Free Tier REST waterfall (excludes all 0/0 models).
 * Match exact model ID strings supported by your @google/genai SDK & server/gemini.ts.
 */
export const SMARTBOARD_MODEL_WATERFALL: readonly string[] = [
  "gemini-3.8-flash",       // Primary: 5 RPM / 250K TPM (best coding & geometry)
  "gemini-4-hydrogen",      // Fallback 1: 5 RPM / 250K TPM
  "gemini-3.6-flash",       // Fallback 2: 5 RPM / 250K TPM
  "gemini-3.5-flash-lite",  // Fallback 3: 15 RPM / 250K TPM
  "gemini-3.1-flash-lite",  // Fallback 4: 15 RPM / 250K TPM
  "gemma-4-31b-it",         // Last fallback: 30 RPM / 16K TPM (low TPM, keep last)
] as const;

export interface SmartboardBoardLine {
  id: number;
  type: "given" | "formula" | "calculation" | "highlight" | "answer";
  text: string;
  spokenNote: string;
}

export interface SmartboardStep {
  stepNumber: number;
  title: string;
  explanation: string;
  mathExpression?: string;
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
  const msg = String((err as any)?.message || err || "").toLowerCase();
  const status = (err as any)?.status || (err as any)?.code;
  if ([404, 408, 429, 500, 502, 503, 504].includes(Number(status))) return true;
  return (
    msg.includes("429") ||
    msg.includes("quota") ||
    msg.includes("rate limit") ||
    msg.includes("resource_exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable") ||
    msg.includes("timeout") ||
    msg.includes("not found")
  );
}

/**
 * Safely extracts a JSON object even if the model wraps it in markdown fences
 * or prepends/appends conversational text.
 */
export function extractJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(slice) as T;
    }
    throw new Error("Invalid JSON returned by model");
  }
}

async function generateWithWaterfall(
  systemInstruction: string,
  userPrompt: string,
  options: {
    expectJson?: boolean;
    temperature?: number;
    maxOutputTokens?: number;
    timeoutMs?: number;
  } = {}
): Promise<{ text: string; modelUsed: string }> {
  const ai = getGeminiClient();
  const {
    expectJson = false,
    temperature = 0.25,
    maxOutputTokens = 4096,
    timeoutMs = 28000,
  } = options;

  let lastError: unknown = new Error("All Smartboard models failed");

  for (const model of SMARTBOARD_MODEL_WATERFALL) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const isGemma = model.toLowerCase().includes("gemma");

      // Gemma models often work better when system instructions are merged into contents
      const contents = isGemma
        ? `${systemInstruction}\n\n---\n\n${userPrompt}`
        : userPrompt;

      const config: Record<string, unknown> = {
        temperature,
        maxOutputTokens,
      };

      if (!isGemma) {
        config.systemInstruction = systemInstruction;
        if (expectJson) {
          config.responseMimeType = "application/json";
        }
      }

      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });

      const text = (response?.text || "").trim();
      if (!text) {
        throw new Error(`Empty response from ${model}`);
      }

      clearTimeout(timer);
      return { text, modelUsed: model };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      console.warn(`[SmartboardAI] Model ${model} failed:`, (err as any)?.message || err);
      if (!isRetryableError(err)) {
        // Still try next model on parse/model-specific issues, only abort on auth errors
        const msg = String((err as any)?.message || "").toLowerCase();
        if (msg.includes("api key") || msg.includes("permission_denied")) {
          throw err;
        }
      }
    }
  }

  throw lastError;
}

export async function solveSmartboardQuestion(
  question: string,
  language: "hi" | "hinglish" | "en" = "hinglish"
): Promise<SmartboardSolveResult> {
  const systemInstruction = `You are an expert Bihar Board Class 10 & NCERT teacher teaching on an interactive AI Smartboard.
Solve the student's question accurately, step-by-step, in clear ${
    language === "en" ? "English" : "Hindi / Hinglish (easy Devanagari or Hinglish matching the question)"
  }.
Return ONLY a valid JSON object matching this exact schema (no markdown, no extra text):
{
  "questionClean": "Clean restated question",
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

  const { text, modelUsed } = await generateWithWaterfall(
    systemInstruction,
    `Question: ${question}`,
    { expectJson: true, temperature: 0.2, maxOutputTokens: 3200, timeoutMs: 25000 }
  );

  const parsed = extractJsonObject<Omit<SmartboardSolveResult, "modelUsed">>(text);

  if (!Array.isArray(parsed.steps) || parsed.steps.length === 0 || !parsed.solution) {
    throw new Error("Incomplete Smartboard solution payload");
  }

  return {
    questionClean: parsed.questionClean || question,
    subject: parsed.subject || "General",
    boardLines: Array.isArray(parsed.boardLines) ? parsed.boardLines : [],
    steps: parsed.steps,
    solution: parsed.solution,
    finalAnswer: parsed.finalAnswer || "",
    narrationScript: parsed.narrationScript || parsed.solution,
    modelUsed,
  };
}

/**
 * Extracts and validates a self-contained HTML5 Canvas/SVG animation document.
 * Injects an error reporter bridge so the React iframe wrapper can catch runtime crashes.
 */
function sanitizeAndWrapAnimationHtml(raw: string): { html: string; stepCount: number } {
  let code = raw.trim();

  // Strip outer markdown code fences if present
  const fenceMatch = code.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    code = fenceMatch[1].trim();
  }

  // Reject external script/stylesheet CDNs for offline/WebView safety
  if (/<script[^>]+src\s*=/i.test(code) || /<link[^>]+href\s*=\s*["']https?:/i.test(code)) {
    throw new Error("External CDN references are not allowed in Smartboard animations");
  }

  if (!/<canvas[\s>]/i.test(code) && !/<svg[\s>]/i.test(code)) {
    throw new Error("Generated animation does not contain a <canvas> or <svg> element");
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
  const stepCount = stepMatches ? Math.min(6, Math.max(3, new Set(stepMatches.map((s) => s.toLowerCase())).size)) : 3;

  return { html: code, stepCount };
}

export async function generateSmartboardAnimation(
  question: string,
  stepsSummary?: string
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

  const { text, modelUsed } = await generateWithWaterfall(systemInstruction, prompt, {
    expectJson: false,
    temperature: 0.35,
    maxOutputTokens: 6000,
    timeoutMs: 35000,
  });

  const { html, stepCount } = sanitizeAndWrapAnimationHtml(text);

  return {
    title: question.slice(0, 72),
    stepCount,
    html,
    modelUsed,
  };
}

/**
 * Mount these routes in server.ts:
 *   registerSmartboardRoutes(app);
 */
export function registerSmartboardRoutes(app: Express): void {
  app.post("/api/smartboard/solve", async (req: Request, res: Response) => {
    try {
      const question = String(req.body?.question || "").trim();
      const language = (req.body?.language as "hi" | "hinglish" | "en") || "hinglish";

      if (!question) {
        return res.status(400).json({ error: "Question is required" });
      }

      const result = await solveSmartboardQuestion(question, language);
      return res.json(result);
    } catch (err: any) {
      console.error("[POST /api/smartboard/solve] Error:", err);
      return res.status(500).json({
        error: "Solution generate karne me problem aayi. Kripya Retry karein.",
        detail: err?.message || "Unknown error",
      });
    }
  });

  app.post("/api/smartboard/animate", async (req: Request, res: Response) => {
    try {
      const question = String(req.body?.question || "").trim();
      const stepsSummary = req.body?.stepsSummary ? String(req.body.stepsSummary) : undefined;

      if (!question) {
        return res.status(400).json({ error: "Question is required" });
      }

      const result = await generateSmartboardAnimation(question, stepsSummary);
      return res.json(result);
    } catch (err: any) {
      console.error("[POST /api/smartboard/animate] Error:", err);
      return res.status(500).json({
        error: "Animation banane me error aaya. Dobara try karein.",
        detail: err?.message || "Unknown error",
      });
    }
  });
}
```

---

### 2. Frontend API Service: `src/services/smartboardApi.ts`

```ts
export interface SmartboardBoardLine {
  id: number;
  type: "given" | "formula" | "calculation" | "highlight" | "answer";
  text: string;
  spokenNote: string;
}

export interface SmartboardStep {
  stepNumber: number;
  title: string;
  explanation: string;
  mathExpression?: string;
}

export interface SmartboardSolveResponse {
  questionClean: string;
  subject: string;
  boardLines: SmartboardBoardLine[];
  steps: SmartboardStep[];
  solution: string;
  finalAnswer: string;
  narrationScript: string;
  modelUsed: string;
}

export interface SmartboardAnimateResponse {
  title: string;
  stepCount: number;
  html: string;
  modelUsed: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

export async function fetchSmartboardSolution(
  question: string,
  language: "hi" | "hinglish" | "en" = "hinglish",
  signal?: AbortSignal
): Promise<SmartboardSolveResponse> {
  const res = await fetch(`${API_BASE}/api/smartboard/solve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, language }),
    signal,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Solve failed (${res.status})`);
  }
  return data as SmartboardSolveResponse;
}

export async function fetchSmartboardAnimation(
  question: string,
  stepsSummary?: string,
  signal?: AbortSignal
): Promise<SmartboardAnimateResponse> {
  const res = await fetch(`${API_BASE}/api/smartboard/animate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, stepsSummary }),
    signal,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Animation failed (${res.status})`);
  }
  return data as SmartboardAnimateResponse;
}
```

---

### 3. Frontend Animation Player: `src/components/SmartboardAnimationPlayer.tsx`

```tsx
import React, { useEffect, useState } from "react";
import { ArrowLeft, Maximize2, Minimize2, RotateCcw, AlertTriangle } from "lucide-react";

interface SmartboardAnimationPlayerProps {
  html: string;
  title?: string;
  onBack: () => void;
  onRetry: () => void;
}

export const SmartboardAnimationPlayer: React.FC<SmartboardAnimationPlayerProps> = ({
  html,
  title,
  onBack,
  onRetry,
}) => {
  const [replayKey, setReplayKey] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  useEffect(() => {
    setRuntimeError(null);
  }, [html, replayKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "SMARTBOARD_ANIM_ERROR") {
        setRuntimeError(event.data.message || "Animation render error");
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  const containerClass = expanded
    ? "fixed inset-3 z-[9999] flex flex-col rounded-2xl border border-cyan-400/40 bg-[#0b081a] shadow-2xl overflow-hidden"
    : "relative flex flex-col w-full h-full min-h-[340px] rounded-2xl border border-cyan-400/30 bg-[#0b081a] overflow-hidden";

  return (
    <div className={containerClass}>
      {/* Compact Player Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#140e2e]/90 border-b border-purple-500/25 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-purple-900/60 text-purple-100 hover:bg-purple-800/80 border border-purple-400/30 transition shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>

        <span className="text-xs font-semibold text-cyan-300 truncate min-w-0 flex-1 text-center">
          {title ? `Visual Animation` : "2D Visual Animation"}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setReplayKey((k) => k + 1)}
            title="Replay animation"
            className="p-1.5 rounded-full bg-purple-900/50 text-cyan-300 hover:bg-purple-800/70 border border-cyan-400/25 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? "Exit fullscreen" : "Expand animation"}
            className="p-1.5 rounded-full bg-purple-900/50 text-purple-200 hover:bg-purple-800/70 border border-purple-400/25 transition"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Sandboxed Canvas/SVG Viewport */}
      {runtimeError ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p className="text-sm text-purple-100 font-medium">
            Animation play hone me chhota sa glitch aaya.
          </p>
          <p className="text-xs text-purple-300/70 max-w-xs">{runtimeError}</p>
          <div className="flex items-center gap-2 mt-1">
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 hover:bg-cyan-500/30 transition"
            >
              ↻ Regenerate
            </button>
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-purple-900/60 text-purple-200 border border-purple-400/30"
            >
              Back to Board
            </button>
          </div>
        </div>
      ) : (
        <iframe
          key={replayKey}
          title="AI Smartboard 2D Animation"
          sandbox="allow-scripts"
          srcDoc={html}
          className="w-full flex-1 border-0 bg-[#0b081a]"
        />
      )}
    </div>
  );
};
```

---

### 4. Frontend Integration Reference (Decoupled Solve + Voice Timeout + 4-State Animate Button + Header Fix)

Wire this logic into the existing AI Smartboard component while preserving its existing tabs, props, and styling.

```tsx
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles, Loader2, Play, RotateCcw } from "lucide-react";
import {
  fetchSmartboardSolution,
  fetchSmartboardAnimation,
  SmartboardSolveResponse,
  SmartboardAnimateResponse,
} from "../services/smartboardApi";
import { SmartboardAnimationPlayer } from "./SmartboardAnimationPlayer";

type AnimateStatus = "idle" | "generating" | "ready" | "error";
type VoiceStatus = "idle" | "connecting" | "live" | "fallback-tts" | "muted";

/**
 * 1. Mobile-safe Header Layout Snippet (fixes `Connecting` overlapping Refresh button)
 *
 * Replace the existing header wrapper flex classes with:
 *   <div className="flex items-center justify-between gap-2 px-3 py-2.5">
 *     <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
 *       <SmartboardIcon className="shrink-0" />
 *       <h2 className="text-sm font-bold text-white truncate">AI Smartboard</h2>
 *       {statusBadge && (
 *         <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
 *           {statusBadge}
 *         </span>
 *       )}
 *     </div>
 *     <div className="flex items-center gap-1.5 shrink-0">
 *       {/* Refresh, Eraser, Speaker, Close buttons here */}
 *     </div>
 *   </div>
 */

/**
 * 2. Decoupled Hook for Smartboard Solve (REST) + Voice (12s timeout + TTS fallback) + Animate (4-state)
 */
export function useSmartboardController(
  connectLiveVoiceFn?: (narrationScript: string, signal: AbortSignal) => Promise<void>
) {
  const [activeQuestion, setActiveQuestion] = useState("");
  const [solveLoading, setSolveLoading] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [solveData, setSolveData] = useState<SmartboardSolveResponse | null>(null);

  // Decoupled Voice State (never blocks Steps, Solution, or Board)
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");

  // 4-State Non-Blocking Animate Feature
  const [animateStatus, setAnimateStatus] = useState<AnimateStatus>("idle");
  const [animateError, setAnimateError] = useState<string | null>(null);
  const [animationData, setAnimationData] = useState<SmartboardAnimateResponse | null>(null);
  const [showAnimationView, setShowAnimationView] = useState(false);

  const solveAbortRef = useRef<AbortController | null>(null);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const animAbortRef = useRef<AbortController | null>(null);
  const animationCacheRef = useRef<Map<string, SmartboardAnimateResponse>>(new Map());

  const stopBrowserTts = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  const speakWithBrowserFallback = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
      setVoiceStatus("muted");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "hi-IN";
      utter.rate = 0.98;
      utter.onstart = () => setVoiceStatus("fallback-tts");
      utter.onend = () => setVoiceStatus("idle");
      utter.onerror = () => setVoiceStatus("muted");
      window.speechSynthesis.speak(utter);
    } catch {
      setVoiceStatus("muted");
    }
  };

  const resetAllForNewQuestion = useCallback(() => {
    solveAbortRef.current?.abort();
    voiceAbortRef.current?.abort();
    animAbortRef.current?.abort();
    stopBrowserTts();

    setSolveError(null);
    setSolveData(null);
    setVoiceStatus("idle");
    setAnimateStatus("idle");
    setAnimateError(null);
    setAnimationData(null);
    setShowAnimationView(false);
  }, []);

  /**
   * Step A: Solve via fast REST waterfall -> immediately renders Board, Steps, Solution.
   * Step B: Optionally trigger Live Voice with strict 12s timeout + TTS fallback.
   */
  const runQuestion = useCallback(
    async (question: string, enableVoice = true) => {
      const trimmed = question.trim();
      if (!trimmed) return;

      resetAllForNewQuestion();
      setActiveQuestion(trimmed);
      setSolveLoading(true);

      // Restore cached animation if this exact question was animated earlier
      const cachedAnim = animationCacheRef.current.get(trimmed.toLowerCase());
      if (cachedAnim) {
        setAnimationData(cachedAnim);
        setAnimateStatus("ready");
      }

      const controller = new AbortController();
      solveAbortRef.current = controller;

      try {
        const result = await fetchSmartboardSolution(trimmed, "hinglish", controller.signal);
        setSolveData(result);
        setSolveLoading(false);

        // Decoupled Voice: never blocks Steps / Solution / Board
        if (enableVoice && result.narrationScript) {
          if (connectLiveVoiceFn) {
            const vController = new AbortController();
            voiceAbortRef.current = vController;
            setVoiceStatus("connecting");

            const voiceTimeout = setTimeout(() => {
              vController.abort();
            }, 12000);

            connectLiveVoiceFn(result.narrationScript, vController.signal)
              .then(() => {
                clearTimeout(voiceTimeout);
                if (!vController.signal.aborted) setVoiceStatus("live");
              })
              .catch(() => {
                clearTimeout(voiceTimeout);
                // Graceful fallback to browser TTS without showing blocking errors
                speakWithBrowserFallback(result.narrationScript);
              });
          } else {
            speakWithBrowserFallback(result.narrationScript);
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        setSolveLoading(false);
        setSolveError(err?.message || "Solution load nahi ho paya. Retry karein.");
      }
    },
    [connectLiveVoiceFn, resetAllForNewQuestion]
  );

  /**
   * Non-blocking background Animation generator (triggered only when user clicks Animate).
   */
  const handleAnimateButtonClick = useCallback(async () => {
    if (!activeQuestion) return;

    // If already generated -> open player immediately
    if (animateStatus === "ready" && animationData) {
      setShowAnimationView(true);
      return;
    }

    // Prevent duplicate clicks while generating
    if (animateStatus === "generating") return;

    animAbortRef.current?.abort();
    const controller = new AbortController();
    animAbortRef.current = controller;

    setAnimateStatus("generating");
    setAnimateError(null);

    try {
      const stepsSummary = solveData
        ? `${solveData.steps.map((s) => `${s.stepNumber}. ${s.title}: ${s.explanation}`).join("\n")}\nFinal Answer: ${solveData.finalAnswer}`
        : undefined;

      const anim = await fetchSmartboardAnimation(activeQuestion, stepsSummary, controller.signal);
      animationCacheRef.current.set(activeQuestion.toLowerCase(), anim);
      setAnimationData(anim);
      setAnimateStatus("ready");
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setAnimateStatus("error");
      setAnimateError(err?.message || "Animation generate nahi ho paya");
    }
  }, [activeQuestion, animateStatus, animationData, solveData]);

  useEffect(() => {
    return () => {
      solveAbortRef.current?.abort();
      voiceAbortRef.current?.abort();
      animAbortRef.current?.abort();
      stopBrowserTts();
    };
  }, []);

  return {
    activeQuestion,
    solveLoading,
    solveError,
    solveData,
    voiceStatus,
    animateStatus,
    animateError,
    animationData,
    showAnimationView,
    setShowAnimationView,
    runQuestion,
    resetAllForNewQuestion,
    handleAnimateButtonClick,
  };
}

/**
 * 3. Reusable 4-State Pill Button — place inside the QUESTION card header (right opposite the yellow QUESTION badge)
 */
export const AnimateActionButton: React.FC<{
  status: AnimateStatus;
  disabled?: boolean;
  onClick: () => void;
}> = ({ status, disabled, onClick }) => {
  if (status === "generating") {
    return (
      <button
        type="button"
        disabled
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/35 animate-pulse shrink-0"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Generating...
      </button>
    );
  }

  if (status === "ready") {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 text-cyan-200 border border-cyan-400/50 shadow-[0_0_12px_rgba(34,211,238,0.28)] hover:brightness-110 transition shrink-0"
      >
        <Play className="w-3.5 h-3.5 fill-cyan-300 text-cyan-300" />
        View
      </button>
    );
  }

  if (status === "error") {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-400/40 hover:bg-rose-500/25 transition shrink-0"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        Retry
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-400/40 hover:bg-fuchsia-500/30 disabled:opacity-40 transition shrink-0"
    >
      <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
      Animate
    </button>
  );
};

/**
 * 4. Usage inside QUESTION Card Header & Board Viewport:
 *
 * <div className="flex items-center justify-between gap-2 mb-2">
 *   <span className="px-2 py-0.5 rounded text-[11px] font-bold tracking-wide bg-amber-500/15 text-amber-300 border border-amber-400/30">
 *     QUESTION
 *   </span>
 *   <AnimateActionButton
 *     status={animateStatus}
 *     disabled={!activeQuestion}
 *     onClick={handleAnimateButtonClick}
 *   />
 * </div>
 *
 * Inside the main Smartboard canvas area:
 * {showAnimationView && animationData ? (
 *   <SmartboardAnimationPlayer
 *     html={animationData.html}
 *     title={animationData.title}
 *     onBack={() => setShowAnimationView(false)}
 *     onRetry={() => {
 *       setShowAnimationView(false);
 *       handleAnimateButtonClick();
 *     }}
 *   />
 * ) : (
 *   // Existing Live Solution / Steps / Solution board content
 * )}
 */
```
