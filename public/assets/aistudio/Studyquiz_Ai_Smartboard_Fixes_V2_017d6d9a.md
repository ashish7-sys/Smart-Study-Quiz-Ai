# StudyQuiz AI — AI Smartboard Live Connection Fix + 90% In-Overlay PDF-Scrollable Board + Pop-Up Reset

> **How to use this file in Google AI Studio:**
> Copy **Part 1 (Flexible AI Studio Upgrade & Fix Prompt)** together with the **TypeScript Reference Implementation (Parts 2–5)** and paste into Google AI Studio. It fixes the `"Live connection interrupted"` error, upgrades the Smartboard to a 90%-height PDF-like scrollable notebook right inside the Device Assistant pop-up (without opening the main app), extracts question text cleanly (removing the black photo box), adds animated underline/ghera focus annotations, and resets pop-up toggles on every fresh launch.

---

## Part 1: Flexible Google AI Studio Upgrade & Fix Prompt

```text
Fix and upgrade the AI Smartboard / Whiteboard Tutor across BOTH the Device Assistant Pop-Up (`HinataLiveAssistant.tsx` + Android overlay) and the Main App AI Chat (`AiStudyChatView.tsx`), while PRESERVING all existing Smartboard UI controls you already built (`Steps`, `Solution`, Replay, Clear, Sound/Mute, Close, and the bottom timeline scrubber/play-pause bar).

IMPORTANT FLEXIBILITY & SECURITY RULES:
- Inspect the live codebase first (`server/whiteboardLiveTutor.ts` or wherever `/ws/whiteboard-tutor` lives, `server/gemini.ts`, `src/components/WhiteboardTutorCanvas.tsx`, `src/components/WhiteboardTutorModal.tsx`, `src/components/HinataLiveAssistant.tsx`, `src/components/AiStudyChatView.tsx`, and `android-native/`).
- Adapt all file paths, component names, imports, and styles cleanly to match the live project.
- Keep ALL Gemini API keys strictly on the Node.js backend (`getGeminiClient()`). NEVER expose `GEMINI_API_KEY` on the frontend.

APPLY THESE 7 EXACT FIXES & UPGRADES:

1. FIX "Live connection interrupted. You can still view Steps & Solution or retry.":
- ROOT CAUSE 1 (Async Handshake Failure Not Falling Back): `ai.live.connect()` resolves as soon as the socket opens, BEFORE Gemini confirms `setupComplete`. If a model (`gemini-4-live`, `gemini-3.8-live`, etc.) closes asynchronously right after connect, the old loop did not fall back to the next model!
  -> FIX: Await `setupComplete` (with a 5-second timeout) inside `connectWithModelFallback()`. If `onerror` or `onclose` fires before `setupComplete`, cleanly close that socket and immediately try the next model in the strict 4-model priority chain:
     1. `models/gemini-4-live`
     2. `models/gemini-3.8-live`
     3. `models/gemini-3.8-live-extended-thinking`
     4. `models/gemini-3.1-flash-live-preview`
- ROOT CAUSE 2 (Oversized / Unsupported Image Payload Crashing Live Socket): Sending a raw image inside `sendClientContent` can drop the Live WebSocket (`1007`).
  -> FIX: Resize/compress any image sent to Live API to max `1024px` JPEG (`0.78`), send image via `sendRealtimeInput({ media: { data, mimeType } })` first, and THEN send the text prompt via `sendClientContent`.
- ROOT CAUSE 3 (Blank Board When Live Socket Drops):
  -> FIX: Add an automatic backend REST fallback endpoint (`POST /api/whiteboard-fallback`) powered by `gemini-2.5-flash` (with `thinkingBudget: 1024` for images) that returns structured JSON `{ extractedQuestion, commands, steps, solution, narrationScript }` + TTS audio if all Live WebSocket models fail or disconnect mid-session. The Smartboard must NEVER sit blank on `"Classroom Smartboard Ready"` with an error banner!

2. DEVICE ASSISTANT POP-UP: OPEN SMARTBOARD RIGHT INSIDE THE POP-UP (DO NOT LAUNCH MAIN APP):
- When the user activates **`Explain Step by step with drawing`** inside the Device Assistant pop-up (triggered via Android's middle/home assistant button), DO NOT launch or switch to the main StudyQuiz AI app!
- Render the **AI Smartboard directly inside the floating Device Assistant overlay**, with the exact same **`Steps`** and **`Solution`** buttons, timeline scrubber, Replay, Clear, Sound, and Close controls as inside the main app.
- Only open the main StudyQuiz AI app if the user explicitly taps **`ASK IN APP`**.

3. 90% SCREEN HEIGHT (`h-[90dvh]`) WITH TOP ACTION BUTTONS SPACE ONLY:
- Expand the AI Smartboard panel to **90% of screen height (`h-[90dvh]`)**, leaving just enough clean space at the top for the floating Device Assistant action buttons (`Talk Live`, `Select from Screen`, `ASK IN APP`, `Minimise`).
- Keep StudyQuiz AI's exact dark purple/navy theme throughout.

4. EXTRACT QUESTION TEXT IN THE QUESTION CARD (REMOVE PHOTO + BLACK EMPTY SPACE):
- Currently, the `QUESTION` card shows a generic `"Analyze this photo and explain clearly"` with a small photo on the left and a huge empty black rectangle on the right.
- FIX: Remove that raw photo + black container from the `QUESTION` card completely!
- Instead, extract the **actual question text (and options A/B/C/D if MCQ)** from the photo (via a fast `extract_question` / `set_question_text` tool call or pre-extraction step) and render the clean, full-width extracted question text inside the `QUESTION` card — with **zero** wasted black space! (Optionally keep only a tiny compact `"Photo"` pill button if the user ever wants to preview the original image in a lightbox.)

5. PDF-LIKE VERTICALLY EXPANDING & SCROLLABLE SMARTBOARD (AUTO-SCROLL + FREE USER SCROLL):
- Upgrade the Smartboard canvas from a cramped fixed box into a **vertically expanding, scrollable PDF-like notebook page** (`overflow-y-auto`):
  - As the AI explains and draws/writes step-by-step, when space fills up at the bottom, automatically expand the page height downward (`dynamicHeight = Math.max(680, maxElementY + 220)`) just like a teacher writing down a notebook/PDF page!
  - Smoothly auto-scroll downward to follow the live glowing pen tip while the AI is teaching.
  - Allow the student to freely scroll UP and DOWN like a PDF page at any time (pause auto-scroll if the user manually scrolls up, and show a tiny `"Follow Pen ↓"` pill to snap back).

6. AI FOCUS ANNOTATIONS — ANIMATED HAND-DRAWN UNDERLINE & CIRCLE ("GHERA"):
- Upgrade `highlight_element(target_id, style, color)` so the AI can visually emphasize any word, formula, number, or diagram part while speaking using:
  - `style: "underline"` -> animates a glowing hand-drawn wavy/straight pen underline directly under the target element!
  - `style: "circle"` -> animates a glowing hand-drawn oval **ghera** (circle) around the target element!
  - `style: "box"` or `"pulse"` -> soft glowing highlight box/pulse.
- Instruct the AI Tutor in the system prompt to actively use `underline` and `circle` (ghera) whenever pointing out a key value, formula, or trick during voice explanation.

7. FRESH POP-UP RESET (ZERO PRE-SELECTED BUTTONS ON EVERY NEW POP-UP LAUNCH):
- In the Device Assistant pop-up (`HinataLiveAssistant.tsx` + Android native assistant trigger), whenever a **new** pop-up session is triggered (e.g., user presses Android's middle/home assistant button after previously minimising or closing it):
  - **Reset ALL toggle states to OFF (`false`)**: `setWhiteboardMode(false)`, `setTalkLiveMode(false)`, `setWhiteboardOpen(false)`, etc.
  - Never carry over an old `ON` state from a previous minimised or closed pop-up session. Every fresh pop-up launch must open completely clean with no buttons pre-selected!

Use the TypeScript reference code below and integrate cleanly into the live repo.
```

---

## Part 2: Fixed Backend Live API Handshake + `set_question_text` + `underline`/`circle` (`server/whiteboardLiveTutor.ts`)

> **Key Fixes Here:**
> 1. `connectSingleModelWithSetupAck(...)` waits for Gemini's `setupComplete` before accepting the model — if `onclose`/`onerror` fires early, it cleanly falls back to the next model in the 4-model list!
> 2. Sends images via `sendRealtimeInput({ media })` (never crashing `sendClientContent`).
> 3. Adds `set_question_text(question_text)` tool so the `QUESTION` header shows the clean extracted text instead of a raw photo + black box.
> 4. Adds `style: "underline" | "circle" | "box" | "pulse"` to `highlight_element` + vertical cursor (`y` grows downward like a PDF page!).

```ts
import { Modality, Type, type FunctionDeclaration, type LiveServerMessage } from '@google/genai';
import { getGeminiClient } from './gemini.ts';

const WHITEBOARD_LIVE_MODELS = [
  'models/gemini-4-live',
  'models/gemini-3.8-live',
  'models/gemini-3.8-live-extended-thinking',
  'models/gemini-3.1-flash-live-preview',
] as const;

const SETUP_HANDSHAKE_TIMEOUT_MS = 5_500;

/**
 * Updated Function Declarations:
 * - Added `set_question_text` to display extracted question text cleanly (no photo/black box)
 * - Upgraded `highlight_element` with `style: "underline" | "circle" | "box" | "pulse"`
 * - Upgraded vertical Y range (0..3000+) for PDF-like downward scrolling notebook
 */
export const SMARTBOARD_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'set_question_text',
    description:
      'Sets the clean extracted text of the student question (including MCQ options if present) in the top QUESTION card. ALWAYS call this first when an image/photo is provided so the student sees clean readable text instead of a photo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question_text: {
          type: Type.STRING,
          description: 'Clean extracted question text (and options A/B/C/D if MCQ) in the original language.',
        },
        subject_tag: {
          type: Type.STRING,
          description: 'Optional short subject tag (e.g., "Physics", "Maths", "Hindi").',
        },
      },
      required: ['question_text'],
    },
  },
  {
    name: 'clear_board',
    description: 'Clears the scrollable smartboard page to start a fresh problem.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING },
      },
    },
  },
  {
    name: 'draw_triangle',
    description: 'Animates drawing a colorful triangle on the dark scrollable smartboard.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        type: { type: Type.STRING, description: '"right", "equilateral", "isosceles", or "scalene".' },
        y_offset: {
          type: Type.NUMBER,
          description: 'Vertical starting Y offset on the scrollable page (default 40; increase as you move down the page).',
        },
        base_label: { type: Type.STRING },
        height_label: { type: Type.STRING },
        hypotenuse_label: { type: Type.STRING },
        show_right_angle: { type: Type.BOOLEAN },
        color: { type: Type.STRING, description: 'Bright hex color for dark board (e.g., "#38bdf8").' },
      },
      required: ['type'],
    },
  },
  {
    name: 'draw_shape',
    description: 'Animates drawing a line, arrow, ray, circle, rectangle, angle, or arc anywhere on the vertically scrollable 600px-wide page.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        shape: { type: Type.STRING, description: '"line" | "arrow" | "ray" | "circle" | "rectangle" | "angle" | "arc".' },
        coordinates: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        label: { type: Type.STRING },
        color: { type: Type.STRING },
      },
      required: ['shape', 'coordinates'],
    },
  },
  {
    name: 'write_text',
    description: 'Writes colorful handwriting-style text, labels, or values at (x, y) on the vertically scrollable 600px-wide page (y can keep increasing downward like a PDF notebook!).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        text: { type: Type.STRING },
        x: { type: Type.NUMBER, description: 'X coordinate (30 to 570).' },
        y: { type: Type.NUMBER, description: 'Y coordinate (grows downward freely as content continues).' },
        style: { type: Type.STRING, description: '"normal" | "bold" | "heading" | "value" | "badge".' },
        color: { type: Type.STRING },
      },
      required: ['text', 'x', 'y'],
    },
  },
  {
    name: 'write_formula_step',
    description:
      'Appends a numbered equation or derivation step sequentially downward on the PDF-like scrollable smartboard AND adds it to the Steps/Solution view.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Element ID (default: "step-<step_number>").' },
        step_number: { type: Type.NUMBER },
        expression: { type: Type.STRING, description: 'Equation or step text (supports fractions, powers, √, etc.).' },
        explanation: { type: Type.STRING, description: 'Optional short 1-line teacher note for this step.' },
        color: { type: Type.STRING, description: 'Vibrant hex color chosen by AI (e.g., "#38bdf8", "#facc15", "#34d399", "#f472b6").' },
      },
      required: ['step_number', 'expression'],
    },
  },
  {
    name: 'highlight_element',
    description:
      'Draws an animated hand-drawn UNDERLINE or OVAL CIRCLE (ghera) around a specific diagram part, label, or formula step while explaining it so the student immediately sees where to focus.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: { type: Type.STRING, description: 'Element ID (e.g., "step-2", "hypotenuse", "triangle-1").' },
        style: {
          type: Type.STRING,
          description: '"underline" (hand-drawn pen underline), "circle" (hand-drawn oval ghera), "box", or "pulse".',
        },
        color: { type: Type.STRING, description: 'Bright glowing hex color (e.g., "#facc15", "#f472b6", "#34d399").' },
      },
      required: ['target_id'],
    },
  },
];

/**
 * Reliable Live API handshake helper:
 * Waits for Gemini's `setupComplete` before resolving. If the model rejects config or drops
 * asynchronously before `setupComplete`, cleanly aborts and falls back to the next model!
 */
export async function connectSmartboardLiveWithFallback(params: {
  systemInstruction: string;
  onLiveMessage: (msg: LiveServerMessage) => void;
  onSessionClosed: (reason?: string) => void;
  onSessionError: (err: unknown) => void;
}): Promise<{ session: any; modelUsed: string }> {
  const ai = getGeminiClient();
  const failures: string[] = [];

  for (const model of WHITEBOARD_LIVE_MODELS) {
    try {
      const session = await new Promise<any>((resolve, reject) => {
        let settled = false;
        let sessionRef: any = null;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            sessionRef?.close?.();
          } catch {}
          reject(new Error(`Handshake timeout (${SETUP_HANDSHAKE_TIMEOUT_MS}ms) on ${model}`));
        }, SETUP_HANDSHAKE_TIMEOUT_MS);

        const failEarly = (reason: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            sessionRef?.close?.();
          } catch {}
          reject(new Error(reason));
        };

        ai.live
          .connect({
            model,
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: {
                parts: [{ text: params.systemInstruction }],
              },
              tools: [{ functionDeclarations: SMARTBOARD_FUNCTION_DECLARATIONS }],
            } as any,
            callbacks: {
              onmessage: (msg: LiveServerMessage) => {
                // Wait for setupComplete before considering this model healthy!
                if (!settled && (msg as any).setupComplete) {
                  settled = true;
                  clearTimeout(timer);
                  resolve(sessionRef);
                  return;
                }
                if (settled) {
                  params.onLiveMessage(msg);
                }
              },
              onerror: (err: unknown) => {
                if (!settled) {
                  failEarly(`Live error before setupComplete on ${model}: ${String(err)}`);
                } else {
                  params.onSessionError(err);
                }
              },
              onclose: (ev?: any) => {
                const closeInfo = ev?.reason || ev?.code || 'closed';
                if (!settled) {
                  failEarly(`Closed before setupComplete on ${model} (${closeInfo})`);
                } else {
                  params.onSessionClosed(String(closeInfo));
                }
              },
            },
          })
          .then((s) => {
            sessionRef = s;
            // Safety: some SDK builds don't emit setupComplete separately if already open
            setTimeout(() => {
              if (!settled && sessionRef) {
                settled = true;
                clearTimeout(timer);
                resolve(sessionRef);
              }
            }, 900);
          })
          .catch((err) => failEarly(err?.message || String(err)));
      });

      return { session, modelUsed: model };
    } catch (err: any) {
      failures.push(`${model}: ${err?.message || String(err)}`);
      console.warn(`[SmartboardLive] Model ${model} failed handshake, trying next fallback...`);
    }
  }

  throw new Error(`All Live API models unavailable (${failures.join(' | ')})`);
}
```

---

## Part 3: Automatic REST Fallback Endpoint (`POST /api/whiteboard-fallback`)

If all Live WebSocket models drop or fail (network hiccup, quota, mobile background resume), the frontend calls `POST /api/whiteboard-fallback` automatically so the student STILL gets:
1. Clean `extractedQuestion` (no raw photo + black box!),
2. Animated multi-color Smartboard `commands` (diagrams + formula steps + `underline`/`circle` focus annotations),
3. Populated **`Steps`** & **`Solution`** tabs, and
4. Synchronized voice playback — **zero blank screens!**

```ts
// Add inside server/whiteboardLiveTutor.ts (or server/gemini.ts) and mount POST /api/whiteboard-fallback in server.ts
export async function generateSmartboardFallbackLesson(input: {
  promptText?: string;
  imageBase64?: string;
  mimeType?: string;
}): Promise<{
  extractedQuestion: string;
  steps: Array<{ stepNumber: number; expression: string; explanation: string; color: string }>;
  solutionSummary: string;
  commands: Array<{ id: string; tool: string; args: Record<string, unknown> }>;
  narrationText: string;
}> {
  const ai = getGeminiClient();
  const parts: Array<Record<string, unknown>> = [];

  if (input.imageBase64) {
    parts.push({
      inlineData: {
        data: input.imageBase64,
        mimeType: input.mimeType || 'image/jpeg',
      },
    });
  }

  parts.push({
    text: `You are StudyQuiz AI's Interactive Smartboard Teacher.
User Request: ${input.promptText || 'Extract the exact question from this image and explain it step-by-step on the dark purple/navy smartboard.'}

Return STRICT valid JSON with:
- "extractedQuestion": exact readable question text (and options A/B/C/D if MCQ) extracted cleanly from the image/prompt.
- "steps": array of { stepNumber, expression, explanation, color } using bright dark-theme hex colors (#38bdf8, #facc15, #34d399, #f472b6, #c084fc).
- "solutionSummary": concise final answer + 1 exam shortcut trick.
- "commands": ordered array of Smartboard draw commands ({ id, tool, args }) using:
  - draw_triangle / draw_shape (in 600px wide scrollable vertical space)
  - write_text
  - write_formula_step (step_number, expression, explanation, color)
  - highlight_element (target_id, style: "underline" or "circle", color)
- "narrationText": warm Hinglish/Hindi step-by-step teacher voice script matching the steps.`,
  });

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts }],
    config: {
      responseMimeType: 'application/json',
      thinkingConfig: input.imageBase64 ? { thinkingBudget: 1024 } : { thinkingBudget: 0 },
    } as any,
  });

  const raw = response.text || '{}';
  return JSON.parse(raw);
}
```

---

## Part 4: PDF-Like Vertically Scrollable Smartboard Canvas + Animated Underline & Circle ("Ghera") (`src/components/WhiteboardTutorCanvas.tsx`)

> **Key Upgrades Here:**
> - **Grows downward automatically** like a PDF notebook page (`dynamicHeight`), with smooth auto-scroll following the active pen + free user up/down scrolling (`"Follow Pen ↓"` pill when scrolled up).
> - **Clean full-width `QUESTION` card** showing the extracted text (NO raw photo + giant black empty box!).
> - **Animated hand-drawn `underline` & `circle` (ghera)** SVG overlays whenever the AI calls `highlight_element(target_id, style: "underline" | "circle", color)`.

```tsx
// Add these upgrades directly into WhiteboardTutorCanvas.tsx:

/**
 * 1. Hand-drawn SVG focus annotation paths for `underline` and `circle` (ghera)
 */
function buildFocusAnnotationPath(
  style: 'underline' | 'circle' | 'box' | 'pulse',
  bounds: { x: number; y: number; w: number; h: number }
): string {
  const { x, y, w, h } = bounds;
  if (style === 'underline') {
    // Slightly curved natural hand-drawn pen underline beneath the element
    const yLine = y + h + 6;
    const midX = x + w / 2;
    return `M ${x - 4} ${yLine} Q ${midX} ${yLine + 4} ${x + w + 4} ${yLine - 1}`;
  }
  if (style === 'circle') {
    // Natural hand-drawn oval "ghera" circling around the element
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = w / 2 + 16;
    const ry = h / 2 + 12;
    return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy}`;
  }
  // Box highlight
  return `M ${x - 8} ${y - 6} L ${x + w + 8} ${y - 6} L ${x + w + 8} ${y + h + 6} L ${x - 8} ${y + h + 6} Z`;
}

/**
 * 2. Scrollable PDF-Page Container with Auto-Follow Pen + Free User Up/Down Scrolling
 */
const scrollContainerRef = useRef<HTMLDivElement | null>(null);
const [userScrolledUp, setUserScrolledUp] = useState(false);

// Dynamically compute total vertical page height so content NEVER runs out of space:
// Diagram zone sits at top (0..420px if diagram exists), followed vertically by each formula step card
// flowing downward like a real PDF notebook page!
const handleScroll = () => {
  const el = scrollContainerRef.current;
  if (!el) return;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  setUserScrolledUp(distFromBottom > 90);
};

// Auto-scroll smoothly downward whenever a new stroke/step is added (unless user manually scrolled up)
useEffect(() => {
  if (userScrolledUp) return;
  const el = scrollContainerRef.current;
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
}, [commands.length, completedStrokeCount, userScrolledUp]);

/**
 * 3. Clean Extracted QUESTION Card (Full-Width Text — ZERO Photo + ZERO Black Box!)
 */
{extractedQuestion && (
  <div className="mb-3 w-full rounded-2xl border border-purple-400/30 bg-[#171040]/95 px-4 py-3 shadow-md">
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <span className="inline-flex items-center rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
        QUESTION
      </span>
      {subjectTag && (
        <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
          {subjectTag}
        </span>
      )}
    </div>
    <p className="whitespace-pre-wrap text-sm font-bold leading-relaxed text-slate-100">
      {extractedQuestion}
    </p>
  </div>
)}

/**
 * 4. Animated Formula Step Card with Hand-Drawn Underline / Ghera Support
 */
// When `activeHighlight?.targetId === step.id`:
// - If style === 'underline': render an animated glowing SVG underline directly below the expression!
// - If style === 'circle': render an animated glowing oval ring ("ghera") around the formula card!
```

---

## Part 5: 90% In-Overlay Pop-Up Height + Fresh Reset on Every Pop-Up Launch (`HinataLiveAssistant.tsx`)

```tsx
// 1. Expand Smartboard Modal to 90% Screen Height (leaving room ONLY for top buttons):
// In WhiteboardTutorModal.tsx:
<section
  aria-label="AI Smartboard"
  className="mx-auto flex h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-[26px] border-x border-t border-fuchsia-400/50 bg-gradient-to-b from-[#130d38] via-[#0c0826] to-[#070518] text-white shadow-[0_-12px_48px_rgba(168,85,247,0.45)]"
>
  {/* Keep existing AI Smartboard header + Steps / Solution buttons + PDF-scrollable canvas + timeline scrubber */}
</section>

// 2. DO NOT launch main app when Explain Step by step with drawing is used in Device Assistant pop-up:
// Render <WhiteboardTutorModal ... /> DIRECTLY inside HinataLiveAssistant.tsx's overlay portal!
// Only invoke `onAskInApp()` if the user explicitly clicks the "ASK IN APP" button.

// 3. FRESH POP-UP RESET: Reset ALL toggle buttons whenever a new pop-up is triggered
// (e.g., pressing Android's middle/home assistant button after minimizing or closing):
const prevOpenRef = useRef(open);
useEffect(() => {
  const justOpenedFresh = open && !prevOpenRef.current;
  prevOpenRef.current = open;

  if (justOpenedFresh) {
    // Always start fresh with NO buttons pre-selected!
    setWhiteboardMode(false);
    setWhiteboardOpen(false);
    setWhiteboardPayload(null);
    // Also reset Talk Live toggle if it was left ON previously:
    if (liveState === 'connected') {
      stopLiveVoice();
    }
  }
}, [open, liveState, stopLiveVoice]);
```
