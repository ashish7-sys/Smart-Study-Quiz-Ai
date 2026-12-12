# StudyQuiz AI — AI Interactive Pen-Drawing Whiteboard Tutor (Dark Theme + Smart Auto-Trigger + Device Assistant & AI Chat Fixes)

> **How to use this file in Google AI Studio:**
> Copy **Part 1 (Flexible AI Studio Implementation Prompt)** together with the **TypeScript Reference Implementation (Parts 2–8)** and paste into Google AI Studio. The prompt adapts cleanly to your live repository paths (`server.ts`, `server/gemini.ts`, `server/liveAssistant.ts`, `src/components/HinataLiveAssistant.tsx`, `src/components/AiStudyChatView.tsx`, and `android-native/`) while keeping `GEMINI_API_KEY` 100% secure on the Node.js backend.

---

## Part 1: Flexible Google AI Studio Implementation Prompt

```text
Upgrade and integrate the "AI Interactive Pen-Drawing Whiteboard Tutor" across BOTH the Device Assistant Pop-Up (`HinataLiveAssistant.tsx`) and Main App AI Chat (`AiStudyChatView.tsx`), AND fix the Device Assistant input/screen-selection bugs and AI Chat shallow image analysis bug.

IMPORTANT INTEGRATION FLEXIBILITY RULES:
- Inspect the live codebase first (`server.ts`, `server/gemini.ts`, `server/liveAssistant.ts`, `src/components/HinataLiveAssistant.tsx`, `src/components/AiStudyChatView.tsx`, `src/utils/mediaCapture.ts`, and any Android native overlay files under `android-native/`).
- Adapt all file paths, relative imports, icons (`lucide-react`), and Tailwind classes to match the live repository cleanly without breaking existing features.
- SECURITY RULE: Keep ALL Gemini Live API / Gemini API calls and `GEMINI_API_KEY` strictly on the Node.js backend via `getGeminiClient()`. NEVER expose any API key in frontend `src/` or APK builds.

IMPLEMENT THESE 7 CORE REQUIREMENTS:

1. BACKEND GEMINI LIVE API WEBSOCKET MANAGER (`/ws/whiteboard-tutor`) WITH STRICT 4-MODEL FALLBACK:
- Attach `/ws/whiteboard-tutor` to the HTTP server in `server.ts`.
- Strictly prioritize these 4 Gemini Live API models in exact order with automatic fallback on connection, unsupported model, rate-limit (429), or concurrent session errors:
  1. `models/gemini-4-live` (Primary)
  2. `models/gemini-3.8-live` (Fallback 1)
  3. `models/gemini-3.8-live-extended-thinking` (Fallback 2)
  4. `models/gemini-3.1-flash-live-preview` (Fallback 3)
- Live API Config:
  - `responseModalities: [Modality.AUDIO]` with `inputAudioTranscription: {}` and `outputAudioTranscription: {}` for live captions.
  - For `models/gemini-4-live`, omit `thinkingConfig` (or use `thinkingLevel: "MINIMAL"` if supported) so `toolCall.functionCalls` fire immediately alongside voice.
  - Register all 6 drawing `functionDeclarations`:
    `clear_board`, `draw_triangle`, `draw_shape`, `write_text`, `write_formula_step`, `highlight_element`.
  - Forward every tool call to the frontend as `{ type: "draw_command", command }` AND immediately acknowledge back via `session.sendToolResponse(...)`.
  - Free WebSocket & Live API slots immediately on disconnect, error, or idle timeout.

2. DARK PURPLE/NAVY THEME 80% WHITEBOARD SCREEN + TOP ACTION BAR:
- The expanded Whiteboard Tutor panel occupies **~80% of screen height** (`h-[80dvh]`) and uses **StudyQuiz AI's exact dark purple/navy theme** (`from-[#130d38] via-[#0c0826] to-[#070518]` with a subtle neon-purple/cyan dot grid canvas — NOT a plain white background).
- Directly **ABOVE / AT THE TOP OF** the 80% Whiteboard panel (when opened from Device Assistant), keep the exact same floating action buttons:
  - **`Select from Screen`**
  - **`Minimise`**
  - **`Ask in App`**
  so the student can capture another screen area, minimise, or jump into the main app without leaving the Whiteboard flow.

3. AI-DECIDED VIBRANT MULTI-COLOR COMBINATIONS ON DARK WHITEBOARD:
- Update the Whiteboard Tutor system instructions and canvas renderer so the AI dynamically chooses **high-contrast multi-color combinations** on the dark purple/navy board (e.g., electric cyan `#38bdf8`, bright yellow `#facc15`, emerald `#34d399`, magenta/pink `#f472b6`, warm orange `#fb923c`, soft violet `#c084fc`, crisp white `#f8fafc`) for shapes, labels, values, formula steps, and highlights. Let the AI decide the best color palette for each concept so every part is visually distinct and easy to remember.
- Smooth progressive pen-stroke animation (`stroke-dashoffset` + animated glowing pen tip tracking `getPointAtLength`), Replay button, Clear button, live captions, Mic toggle, text input bar, and instant Barge-in (`interrupted` clears audio queue immediately).

4. SMART AUTO-TRIGGER (EVEN WHEN THE TOGGLE BUTTON IS OFF) + WORKS EVERYWHERE:
- Place the **`Explain Step by step with drawing`** toggle button in BOTH:
  1. **Device Assistant Pop-Up (`HinataLiveAssistant.tsx`)** — directly **ABOVE** the `Select from Screen` / `Minimise` / `Ask in App` row.
  2. **Main App AI Chat (`AiStudyChatView.tsx`)** — directly above/inside the chat input composer bar.
- Implement a shared `shouldAutoTriggerWhiteboard(...)` helper used in BOTH places so that **even when the toggle button is NOT selected**:
  - **Explicit visual/diagram intent**: If the user says/writes anything asking for a diagram/drawing (e.g. *"diagram banakar samjhao"*, *"draw karke dikhao"*, *"whiteboard par samjhao"*, *"chitra banakar batao"*, *"with diagram"*, *"figure draw karo"*), automatically launch the 80% Whiteboard Tutor!
  - **Repeated confusion / follow-up escalation on the same question**: If the user asks *"acche se step by step samjhao"* normally, allow normal rich-text explanation for the first 1–2 turns; if the user keeps asking again on the **same question/topic** because they still don't understand (e.g., 2nd+ repeated confusion or follow-up like *"nahi samajh aaya"*, *"phir se samjhao"*, *"aur acche se samjhao"*, *"ek baar aur"*, *"still confused"*), automatically launch the 80% Whiteboard Drawing Tutor with the active question context!

5. FIX DEVICE ASSISTANT (`HinataLiveAssistant.tsx` & ANDROID OVERLAY) INPUT FOCUS & TEXT-WIPE BUGS:
- **Fix Bug A (Pre-typed text gets wiped when using `Select from Screen`)**:
  - When the user types text FIRST and then taps `Select from Screen`, NEVER wipe `inputText` and NEVER auto-submit with a hardcoded generic string that erases their typed prompt!
  - Instead, stage the cropped screenshot in `stagedImage` while preserving `inputText` 100% intact. If `inputText` is already present, keep it right in the input box (or combine it cleanly when they tap Send). Only use a default prompt if they tap Send with an empty box.
- **Fix Bug B (2nd `Select from Screen` makes the input box untypable even though it's visible)**:
  - Add a dedicated `inputRef` on the text `<input>` in `HinataLiveAssistant.tsx`.
  - Ensure `cropSourceUrl` and `dragBox` overlays are completely unmounted after crop finishes (no invisible fixed backdrop or `setPointerCapture` swallowing taps).
  - Never disable the `<input>` itself (`disabled` should only be on the Send button if needed, never blocking typing).
  - Add an `onPointerDown` / `onTouchStart` focus restoration handler on the `<input>` that calls `e.stopPropagation()`, `inputRef.current?.focus()`, and invokes a native Android bridge helper (if present in `android-native/`) to **clear `WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE`**, call `windowManager.updateViewLayout(...)`, and call `webView.requestFocusFromTouch()` + `InputMethodManager.showSoftInput(...)` after EVERY screen selection (1st, 2nd, 3rd, etc.)!

6. FIX MAIN APP AI CHAT SHALLOW IMAGE ANALYSIS (`AiStudyChatView.tsx`, `mediaCapture.ts`, `server/gemini.ts`):
- In `src/utils/mediaCapture.ts` (or wherever `compressImageFile` lives): increase study-image clarity for AI Chat to `maxDimension: 1600` and JPEG quality `0.85` so small Hindi Devanagari matras, math powers/roots, options, and textbook diagram labels stay crystal-clear instead of blurry.
- In `server/gemini.ts` (`chatWithStudyAiRouter` and streaming chat endpoint):
  - Keep `thinkingBudget: 0` ONLY for fast text-only queries.
  - Whenever `hasImages === true`, **enable reasoning (`thinkingBudget: 1536` or standard thinking mode)** and prioritize the strongest multimodal model (`gemini-2.5-flash` with thinking enabled / `gemini-2.5-pro` fallback) so it deeply reads and verifies the image instead of rushing a shallow guess.
  - Inject a strict **Deep Vision Inspection Directive** when `hasImages === true`: first read EVERY visible line, Hindi/English word, option (A/B/C/D), formula, diagram label, and any handwritten/ticked student attempt in the photo, then give a thorough, step-by-step, board-accurate answer (never a vague surface-level overview).

Use the TypeScript reference implementation below and wire everything cleanly across the live repo.
```

---

## Part 2: Shared Whiteboard Types & Smart Auto-Trigger Engine (`src/types/whiteboardTutor.ts`)

```ts
export type WhiteboardTriangleType = 'right' | 'equilateral' | 'isosceles' | 'scalene';

export type WhiteboardShapeType =
  | 'line'
  | 'arrow'
  | 'circle'
  | 'rectangle'
  | 'angle'
  | 'arc'
  | 'ray';

export interface ClearBoardArgs {
  reason?: string;
}

export interface DrawTriangleArgs {
  id?: string;
  type: WhiteboardTriangleType;
  base_label?: string;
  height_label?: string;
  hypotenuse_label?: string;
  show_right_angle?: boolean;
  color?: string;
}

export interface DrawShapeArgs {
  id?: string;
  shape: WhiteboardShapeType;
  coordinates: number[];
  label?: string;
  color?: string;
}

export interface WriteTextArgs {
  id?: string;
  text: string;
  x: number;
  y: number;
  style?: 'normal' | 'bold' | 'heading' | 'value' | 'badge';
  color?: string;
}

export interface WriteFormulaStepArgs {
  id?: string;
  step_number: number;
  expression: string;
  position?: 'right_panel' | 'bottom_banner' | 'inline';
  color?: string;
}

export interface HighlightElementArgs {
  target_id: string;
  color?: string;
}

export type WhiteboardDrawCommand =
  | { id: string; tool: 'clear_board'; args: ClearBoardArgs }
  | { id: string; tool: 'draw_triangle'; args: DrawTriangleArgs }
  | { id: string; tool: 'draw_shape'; args: DrawShapeArgs }
  | { id: string; tool: 'write_text'; args: WriteTextArgs }
  | { id: string; tool: 'write_formula_step'; args: WriteFormulaStepArgs }
  | { id: string; tool: 'highlight_element'; args: HighlightElementArgs };

export interface AutoWhiteboardDecision {
  shouldOpenWhiteboard: boolean;
  reason: 'toggle_on' | 'explicit_diagram_intent' | 'repeated_confusion_escalation' | 'none';
}

const EXPLICIT_DIAGRAM_PATTERNS: RegExp[] = [
  /\b(diagram|whiteboard|blackboard|chitra|figure|sketch|drawing)\b[\s\S]{0,40}\b(bana|draw|dikha|samjha|explain|show|with|se|karke|par|pe)\b/i,
  /\b(draw|sketch|plot)\b[\s\S]{0,30}\b(karke|and|&|with|triangle|circle|circuit|ray|graph|diagram|figure|step)\b/i,
  /\b(step\s*by\s*step\s*with\s*drawing|explain\s*with\s*drawing|visual\s*explanation|board\s*par\s*samjhao)\b/i,
  /(चित्र|डायग्राम|आरेख|व्हाइटबोर्ड|ड्रॉइंग|बनाकर|ड्रा\s*करके)[\s\S]{0,30}(समझा|दिखा|बता|बना)/i,
];

const CONFUSION_OR_RETRY_PATTERNS: RegExp[] = [
  /\b(nahi\s*samajh|samajh\s*nahi|samjh\s*nahi|phir\s*se|fir\s*se|dobara|dubara|ek\s*baar\s*aur|aur\s*acche\s*se|aur\s*detail|still\s*confused|didn'?t\s*understand|explain\s*again|not\s*clear|samajh\s*mein\s*nahi|clear\s*nahi)\b/i,
  /\b(acche\s*se\s*step\s*by\s*step|step\s*by\s*step\s*samjhao|achhe\s*se\s*samjhao)\b/i,
  /(नहीं\s*समझ|समझ\s*नहीं|फिर\s*से|दोबारा|एक\s*बार\s*और|और\s*अच्छे\s*से|क्लियर\s*नहीं)/i,
];

/**
 * Smart auto-trigger engine used in BOTH Device Assistant Pop-up and Main App AI Chat:
 * 1. If the user explicitly toggled "Explain Step by step with drawing" ON -> open Whiteboard.
 * 2. Even if toggle is OFF:
 *    - If user explicitly asks for diagram/drawing -> open Whiteboard immediately.
 *    - If user asks "acche se step by step samjhao" / "nahi samajh aaya" repeatedly on the SAME
 *      question (1st–2nd time: normal text; 2nd+ repeated confusion/follow-up -> auto-escalate to Whiteboard!).
 */
export function evaluateWhiteboardAutoTrigger(params: {
  toggleOn: boolean;
  userPrompt: string;
  recentUserMessages: string[];
}): AutoWhiteboardDecision {
  if (params.toggleOn) {
    return { shouldOpenWhiteboard: true, reason: 'toggle_on' };
  }

  const prompt = params.userPrompt.trim();
  if (!prompt) {
    return { shouldOpenWhiteboard: false, reason: 'none' };
  }

  // Case A: Explicit request for drawing/diagram/whiteboard
  if (EXPLICIT_DIAGRAM_PATTERNS.some((rx) => rx.test(prompt))) {
    return { shouldOpenWhiteboard: true, reason: 'explicit_diagram_intent' };
  }

  // Case B: Repeated confusion / follow-up on the same question
  const currentIsConfusionOrStepRetry = CONFUSION_OR_RETRY_PATTERNS.some((rx) => rx.test(prompt));
  if (!currentIsConfusionOrStepRetry) {
    return { shouldOpenWhiteboard: false, reason: 'none' };
  }

  // Check last 4 user messages in this thread:
  // - 1st time asking "acche se step by step samjhao" -> stays normal text
  // - 2nd+ follow-up asking again on the same question -> escalates to Whiteboard Tutor!
  const priorTurns = params.recentUserMessages.slice(-4);
  const priorConfusionCount = priorTurns.filter((msg) =>
    CONFUSION_OR_RETRY_PATTERNS.some((rx) => rx.test(msg))
  ).length;

  // Escalate if there are already >= 2 prior turns on this topic AND user is still confused,
  // or if this is at least the 2nd repeated confusion/step-by-step retry on the same question.
  if (priorConfusionCount >= 1 || (priorTurns.length >= 2 && /nahi\s*samajh|samajh\s*nahi|still\s*confused|phir\s*se|dobara|नहीं\s*समझ|फिर\s*से/i.test(prompt))) {
    return { shouldOpenWhiteboard: true, reason: 'repeated_confusion_escalation' };
  }

  return { shouldOpenWhiteboard: false, reason: 'none' };
}
```

---

## Part 3: Backend Live API WebSocket Manager (`server/whiteboardLiveTutor.ts`)

> Updated with **AI-decided vibrant multi-color palette instructions for the dark purple/navy StudyQuiz AI whiteboard**, strict 4-model fallback (`gemini-4-live` -> `gemini-3.8-live` -> `gemini-3.8-live-extended-thinking` -> `gemini-3.1-flash-live-preview`), and immediate `sendToolResponse`.

```ts
import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, Type, type FunctionDeclaration, type LiveServerMessage } from '@google/genai';
import { getGeminiClient } from './gemini.ts';

const WHITEBOARD_LIVE_MODELS = [
  'models/gemini-4-live',
  'models/gemini-3.8-live',
  'models/gemini-3.8-live-extended-thinking',
  'models/gemini-3.1-flash-live-preview',
] as const;

const MAX_CONCURRENT_WHITEBOARD_SESSIONS = 12;
const KEEPALIVE_INTERVAL_MS = 25_000;
const IDLE_TIMEOUT_MS = 8 * 60 * 1000;

let activeWhiteboardSessions = 0;

const WHITEBOARD_TUTOR_SYSTEM_INSTRUCTION = `You are StudyQuiz AI's Interactive Whiteboard Tutor — a warm, energetic, crystal-clear Indian teacher explaining concepts on StudyQuiz AI's dark purple/navy digital whiteboard with synchronized voice and pen drawing.

LANGUAGE & TONE:
- Speak in natural, friendly Hinglish (Hindi + simple English terms) by default, or match the student's exact language (Hindi, English, or Hinglish).
- Sound like an encouraging real teacher standing at a glowing smart-board ("Chalo dekhte hain...", "Yahan dhyan do...", "Bahut badhiya sawal hai!").

DARK-THEME MULTI-COLOR PALETTE RULE (LET AI DECIDE BEST COMBINATION):
- The whiteboard canvas is DARK PURPLE / NAVY (#0c0826). NEVER use black or dark navy ink!
- Dynamically choose a vibrant, high-contrast **multi-color combination** suited to the topic so every side, angle, vector, ray, circuit wire, or formula step stands out cleanly:
  - Electric Cyan: "#38bdf8" (base lines, primary shapes, incident rays)
  - Bright Yellow: "#facc15" (key values, formulas, highlights, 90° markers)
  - Emerald Green: "#34d399" (final answers, verified steps, correct paths)
  - Neon Pink / Magenta: "#f472b6" (unknowns like "?", hypotenuse, reflected rays, key traps)
  - Warm Orange: "#fb923c" (labels, angles, force arrows)
  - Soft Violet: "#c084fc" (heights, secondary lines, headings)
  - Crisp White: "#f8fafc" (neutral labels and main text)
- Mix 3–5 complementary bright colors per explanation so the student can visually separate Given values, Formulas, Calculations, and Final Answer at a glance.

CORE TEACHING RULES (STRICT):
1. NEVER jump directly to the final answer. Teach step-by-step like a real teacher writing on a board.
2. ALWAYS call the whiteboard drawing tools WHILE speaking so every visual step appears in sync with your voice:
   - Start a fresh problem with \`clear_board()\`.
   - Draw the diagram first (\`draw_triangle\` or \`draw_shape\`) with bright colors.
   - Write given values/labels next (\`write_text\`) in contrasting colors.
   - Write each calculation line one-by-one using \`write_formula_step(step_number, expression, position, color)\`.
   - Use \`highlight_element(target_id, color)\` to pulse/circle the exact side, angle, or formula step while talking about it.
3. Keep diagram coordinates inside 560x480 left canvas zone, and use \`position: "right_panel"\` for \`write_formula_step\`.
4. After deriving the final answer, ALWAYS end with a quick exam shortcut trick or memory tip if applicable (e.g., "3-4-5 Pythagorean Triplet!").

SYNCHRONIZED EXAMPLE (Pythagoras Theorem, 3-4-5 Right Triangle):
- Step 1: Call \`clear_board()\` -> Say: "Chalo, sabse pehle ek right-angled triangle banate hain..." -> Call \`draw_triangle(type="right", base_label="Aadhar (Base)", height_label="Lamb (Height)", hypotenuse_label="Karn (Hypotenuse)", show_right_angle=true, color="#38bdf8")\`.
- Step 2: Say: "Maan lo iska base 3 cm hai aur height 4 cm hai, aur humein karn nikalna hai." -> Call \`write_text(text="3 cm", x=275, y=428, style="value", color="#38bdf8")\`, \`write_text(text="4 cm", x=92, y=250, style="value", color="#c084fc")\`, \`write_text(text="?", x=315, y=225, style="badge", color="#f472b6")\`.
- Step 3: Say: "Pythagoras theorem kehta hai: Karn ka square barabar hota hai Lamb square plus Aadhar square." -> Call \`write_formula_step(step_number=1, expression="Karn² = Lamb² + Aadhar²", position="right_panel", color="#38bdf8")\`.
- Step 4: Say: "Ab values rakhte hain: 3 ka square 9, aur 4 ka square 16. 9 + 16 hua 25." -> Call \`write_formula_step(step_number=2, expression="Karn² = 3² + 4² = 9 + 16 = 25", position="right_panel", color="#facc15")\`.
- Step 5: Say: "25 ka square root hota hai 5! Yani Karn = 5 cm." -> Call \`write_formula_step(step_number=3, expression="Karn = √25 = 5 cm", position="right_panel", color="#34d399")\` -> Call \`highlight_element(target_id="step-3", color="#34d399")\`.
- Step 6: Say: "Exam shortcut trick: 3, 4, 5 ek famous Pythagorean Triplet hai — dekhte hi 1 second mein answer 5 tick kar sakte ho!"

BARGE-IN & DOUBT HANDLING:
- If the student interrupts ("Ruko, ye 25 kaise aaya?" or "Highlight step 2"), STOP the old flow immediately, call \`highlight_element\` on that step/part, re-explain it clearly in 2-3 simple sentences, and ask if they want to continue.
- Never fabricate facts or force an incorrect answer key; if a photo/question has a board syllabus nuance, explain the true concept honestly.`;

const WHITEBOARD_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'clear_board',
    description: 'Clears the whiteboard canvas and formula steps to start a fresh problem or diagram.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: 'Optional short reason for clearing the board.' },
      },
    },
  },
  {
    name: 'draw_triangle',
    description:
      'Animates drawing a triangle with glowing pen strokes on the dark whiteboard, optionally showing a 90-degree marker and colorful side labels.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Element id for highlight_element (default: "triangle-1").' },
        type: { type: Type.STRING, description: '"right", "equilateral", "isosceles", or "scalene".' },
        base_label: { type: Type.STRING, description: 'Label for base side.' },
        height_label: { type: Type.STRING, description: 'Label for height/left side.' },
        hypotenuse_label: { type: Type.STRING, description: 'Label for hypotenuse/right slanted side.' },
        show_right_angle: { type: Type.BOOLEAN, description: 'If true, draws a crisp 90-degree square marker.' },
        color: { type: Type.STRING, description: 'Bright hex color for dark background (e.g., "#38bdf8", "#c084fc").' },
      },
      required: ['type'],
    },
  },
  {
    name: 'draw_shape',
    description:
      'Animates drawing a shape (line, arrow, ray, circle, rectangle, angle, arc) with hand-drawn pen animation inside the 560x480 diagram area.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional element id for highlight_element.' },
        shape: { type: Type.STRING, description: '"line", "arrow", "ray", "circle", "rectangle", "angle", or "arc".' },
        coordinates: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description:
            'line/arrow/ray=[x1,y1,x2,y2]; circle=[cx,cy,r]; rectangle=[x,y,w,h]; angle/arc=[cx,cy,r,startDeg,endDeg].',
        },
        label: { type: Type.STRING, description: 'Optional label rendered near the shape.' },
        color: { type: Type.STRING, description: 'Vibrant hex color for dark background (e.g., "#38bdf8", "#facc15", "#f472b6", "#34d399").' },
      },
      required: ['shape', 'coordinates'],
    },
  },
  {
    name: 'write_text',
    description:
      'Animates handwriting-style text or numeric values (e.g., "3 cm", "4 cm", "?", "90°") at (x, y) on the 560x480 diagram area.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional element id for highlight_element.' },
        text: { type: Type.STRING, description: 'Short label or value to write.' },
        x: { type: Type.NUMBER, description: 'X coordinate (20 to 540).' },
        y: { type: Type.NUMBER, description: 'Y coordinate (30 to 460).' },
        style: { type: Type.STRING, description: '"normal", "bold", "heading", "value", or "badge".' },
        color: { type: Type.STRING, description: 'Bright hex color for dark background.' },
      },
      required: ['text', 'x', 'y'],
    },
  },
  {
    name: 'write_formula_step',
    description: 'Writes a numbered equation or logical step in a distinct accent color on the formula panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional id (defaults to "step-<step_number>").' },
        step_number: { type: Type.NUMBER, description: 'Sequential step number (1, 2, 3...).' },
        expression: { type: Type.STRING, description: 'Readable formula or step text.' },
        position: { type: Type.STRING, description: '"right_panel" (default), "bottom_banner", or "inline".' },
        color: { type: Type.STRING, description: 'Vibrant hex accent color chosen by AI (e.g., "#38bdf8", "#facc15", "#34d399", "#f472b6").' },
      },
      required: ['step_number', 'expression'],
    },
  },
  {
    name: 'highlight_element',
    description: 'Pulses or circles a drawn element or formula step (e.g., "step-2", "hypotenuse", "triangle-1") while explaining it.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: { type: Type.STRING, description: 'Target element or formula step ID.' },
        color: { type: Type.STRING, description: 'Bright glow color (default: "#facc15").' },
      },
      required: ['target_id'],
    },
  },
];

interface ClientMessage {
  type: 'audio' | 'text' | 'image' | 'ping';
  data?: string;
  mimeType?: string;
  text?: string;
  imageBase64?: string;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function connectWithModelFallback(
  clientWs: WebSocket,
  onMessage: (msg: LiveServerMessage) => void,
  onClose: () => void,
  onError: (err: unknown) => void
): Promise<{ session: any; modelUsed: string }> {
  const ai = getGeminiClient();
  const errors: string[] = [];

  for (const model of WHITEBOARD_LIVE_MODELS) {
    try {
      const liveConfig: Record<string, unknown> = {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: {
          parts: [{ text: WHITEBOARD_TUTOR_SYSTEM_INSTRUCTION }],
        },
        tools: [{ functionDeclarations: WHITEBOARD_FUNCTION_DECLARATIONS }],
      };

      // Note: For models/gemini-4-live, omitting thinkingConfig (or using MINIMAL) keeps toolCalls immediate.
      const session = await ai.live.connect({
        model,
        config: liveConfig as any,
        callbacks: {
          onmessage: onMessage,
          onerror: (event: unknown) => onError(event),
          onclose: () => onClose(),
        },
      });

      sendJson(clientWs, {
        type: 'ready',
        model: model.replace(/^models\//, ''),
      });

      return { session, modelUsed: model };
    } catch (err: any) {
      const reason = err?.message || String(err);
      errors.push(`${model}: ${reason}`);
      console.warn(`[WhiteboardLiveTutor] Fallback from ${model} -> next model:`, reason);
    }
  }

  throw new Error(`All 4 Gemini Live models failed: ${errors.join(' | ')}`);
}

export function attachWhiteboardLiveTutorWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024 * 1024,
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname !== '/ws/whiteboard-tutor') return;

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', async (clientWs: WebSocket) => {
    if (activeWhiteboardSessions >= MAX_CONCURRENT_WHITEBOARD_SESSIONS) {
      sendJson(clientWs, {
        type: 'error',
        message: 'Too many active Whiteboard Tutor sessions. Please try again in a few seconds.',
      });
      clientWs.close(1013, 'Session limit reached');
      return;
    }

    activeWhiteboardSessions += 1;
    let liveSession: any = null;
    let cleanedUp = false;
    let lastActivityAt = Date.now();
    let commandCounter = 0;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearInterval(keepAliveTimer);
      try {
        liveSession?.close?.();
      } catch {
        // Ignore close race
      }
      liveSession = null;
      activeWhiteboardSessions = Math.max(0, activeWhiteboardSessions - 1);
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close();
        } catch {
          // Ignore
        }
      }
    };

    const keepAliveTimer = setInterval(() => {
      if (Date.now() - lastActivityAt > IDLE_TIMEOUT_MS) {
        sendJson(clientWs, { type: 'error', message: 'Whiteboard session timed out due to inactivity.' });
        cleanup();
        return;
      }
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.ping();
      }
    }, KEEPALIVE_INTERVAL_MS);

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    const handleLiveMessage = (message: LiveServerMessage) => {
      if (cleanedUp) return;
      lastActivityAt = Date.now();

      if (message.serverContent?.interrupted) {
        sendJson(clientWs, { type: 'interrupted' });
      }

      const inputTranscript = (message.serverContent as any)?.inputTranscription?.text;
      if (typeof inputTranscript === 'string' && inputTranscript.trim()) {
        sendJson(clientWs, { type: 'input_transcript', text: inputTranscript });
      }

      const outputTranscript = (message.serverContent as any)?.outputTranscription?.text;
      if (typeof outputTranscript === 'string' && outputTranscript.trim()) {
        sendJson(clientWs, { type: 'output_transcript', text: outputTranscript });
      }

      const parts = message.serverContent?.modelTurn?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/')) {
          sendJson(clientWs, {
            type: 'audio',
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType,
          });
        }
      }

      if (message.serverContent?.turnComplete) {
        sendJson(clientWs, { type: 'turn_complete' });
      }

      const functionCalls = message.toolCall?.functionCalls;
      if (Array.isArray(functionCalls) && functionCalls.length > 0) {
        const functionResponses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];

        for (const call of functionCalls) {
          const toolName = call.name || '';
          const args = (call.args || {}) as Record<string, unknown>;
          commandCounter += 1;
          const cmdId =
            (typeof args.id === 'string' && args.id.trim()) ||
            (toolName === 'write_formula_step' && typeof args.step_number === 'number'
              ? `step-${args.step_number}`
              : `${toolName}-${commandCounter}`);

          sendJson(clientWs, {
            type: 'draw_command',
            command: { id: cmdId, tool: toolName, args },
          });

          functionResponses.push({
            id: call.id,
            name: toolName,
            response: { ok: true, renderedId: cmdId, status: 'drawn_on_whiteboard' },
          });
        }

        try {
          liveSession?.sendToolResponse({ functionResponses });
        } catch (err) {
          console.error('[WhiteboardLiveTutor] Failed to sendToolResponse:', err);
        }
      }
    };

    try {
      const connected = await connectWithModelFallback(
        clientWs,
        handleLiveMessage,
        () => {
          sendJson(clientWs, { type: 'closed' });
          cleanup();
        },
        (err) => {
          console.error('[WhiteboardLiveTutor] Live session error:', err);
          sendJson(clientWs, { type: 'error', message: 'Live Tutor connection interrupted.' });
        }
      );
      liveSession = connected.session;
    } catch (err: any) {
      sendJson(clientWs, { type: 'error', message: err?.message || 'Unable to start Whiteboard Live Tutor.' });
      cleanup();
      return;
    }

    clientWs.on('message', (raw) => {
      if (cleanedUp || !liveSession) return;
      lastActivityAt = Date.now();

      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      try {
        if (msg.type === 'ping') {
          sendJson(clientWs, { type: 'pong' });
          return;
        }
        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: msg.mimeType || 'audio/pcm;rate=16000' },
          });
          return;
        }
        if (msg.type === 'image' && msg.imageBase64) {
          liveSession.sendRealtimeInput({
            media: { data: msg.imageBase64, mimeType: msg.mimeType || 'image/jpeg' },
          });
          return;
        }
        if (msg.type === 'text' && (msg.text || msg.imageBase64)) {
          const turnParts: Array<Record<string, unknown>> = [];
          if (msg.imageBase64) {
            turnParts.push({
              inlineData: { data: msg.imageBase64, mimeType: msg.mimeType || 'image/jpeg' },
            });
          }
          turnParts.push({
            text:
              msg.text?.trim() ||
              'Explain this question step-by-step on the dark whiteboard using vibrant multi-color drawing and voice.',
          });
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: turnParts }],
            turnComplete: true,
          });
        }
      } catch (err) {
        console.error('[WhiteboardLiveTutor] Error forwarding client input:', err);
      }
    });
  });
}
```

---

## Part 4: Dark-Theme Multi-Color Pen-Drawing Whiteboard Canvas (`src/components/WhiteboardTutorCanvas.tsx`)

Matches StudyQuiz AI's dark purple/navy aesthetic (`#0c0826` / `#130d38`), auto-brightens any dark color the AI accidentally passes so ink is ALWAYS vivid, animates progressive pen strokes with a glowing pen tip, and supports AI-chosen multi-color formula cards.

```tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DrawShapeArgs,
  DrawTriangleArgs,
  WhiteboardDrawCommand,
  WriteFormulaStepArgs,
  WriteTextArgs,
} from '../types/whiteboardTutor';

interface WhiteboardTutorCanvasProps {
  commands: WhiteboardDrawCommand[];
  replayNonce: number;
  paused?: boolean;
}

interface StrokeSpec {
  id: string;
  d: string;
  color: string;
  strokeWidth: number;
  durationMs: number;
}

interface LabelSpec {
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
  style: NonNullable<WriteTextArgs['style']>;
}

interface FormulaStepItem {
  id: string;
  stepNumber: number;
  expression: string;
  color: string;
}

const DARK_THEME_PALETTE = ['#38bdf8', '#facc15', '#f472b6', '#34d399', '#c084fc', '#fb923c'];

/**
 * Ensures any AI-chosen color stays bright & readable on StudyQuiz AI's dark purple/navy board.
 */
function ensureDarkThemeVisibleColor(color: string | undefined, fallback: string): string {
  if (!color || !color.trim()) return fallback;
  const c = color.trim().toLowerCase();
  if (
    c === '#000' ||
    c === '#000000' ||
    c === 'black' ||
    c === '#0f172a' ||
    c === '#1e293b' ||
    c === '#111827' ||
    c === '#1f2937'
  ) {
    return fallback;
  }
  return color;
}

function buildTriangleVisuals(id: string, args: DrawTriangleArgs): {
  strokes: StrokeSpec[];
  labels: LabelSpec[];
  bounds: { cx: number; cy: number; rx: number; ry: number };
} {
  const mainColor = ensureDarkThemeVisibleColor(args.color, '#38bdf8');
  const strokes: StrokeSpec[] = [];
  const labels: LabelSpec[] = [];

  if (args.type === 'right') {
    strokes.push(
      { id: `${id}-height`, d: 'M 130 105 L 130 395', color: '#c084fc', strokeWidth: 3.6, durationMs: 520 },
      { id: `${id}-base`, d: 'M 130 395 L 430 395', color: mainColor, strokeWidth: 3.6, durationMs: 520 },
      { id: `${id}-hypotenuse`, d: 'M 430 395 L 130 105', color: '#f472b6', strokeWidth: 3.8, durationMs: 620 }
    );

    if (args.show_right_angle !== false) {
      strokes.push({
        id: `${id}-right-angle`,
        d: 'M 130 365 L 160 365 L 160 395',
        color: '#facc15',
        strokeWidth: 2.8,
        durationMs: 360,
      });
      labels.push({
        id: `${id}-90deg`,
        text: '90°',
        x: 174,
        y: 356,
        color: '#facc15',
        style: 'bold',
      });
    }

    if (args.height_label) {
      labels.push({ id: 'height', text: args.height_label, x: 56, y: 250, color: '#d8b4fe', style: 'bold' });
    }
    if (args.base_label) {
      labels.push({ id: 'base', text: args.base_label, x: 280, y: 432, color: '#7dd3fc', style: 'bold' });
    }
    if (args.hypotenuse_label) {
      labels.push({ id: 'hypotenuse', text: args.hypotenuse_label, x: 325, y: 212, color: '#f9a8d4', style: 'bold' });
    }

    return { strokes, labels, bounds: { cx: 265, cy: 265, rx: 175, ry: 165 } };
  }

  const topX = args.type === 'scalene' ? 225 : 280;
  strokes.push(
    { id: `${id}-left`, d: `M ${topX} 105 L 125 395`, color: '#c084fc', strokeWidth: 3.6, durationMs: 520 },
    { id: `${id}-base`, d: 'M 125 395 L 435 395', color: mainColor, strokeWidth: 3.6, durationMs: 520 },
    { id: `${id}-right`, d: `M 435 395 L ${topX} 105`, color: '#f472b6', strokeWidth: 3.6, durationMs: 520 }
  );
  if (args.height_label) labels.push({ id: 'height', text: args.height_label, x: 145, y: 245, color: '#d8b4fe', style: 'bold' });
  if (args.base_label) labels.push({ id: 'base', text: args.base_label, x: 280, y: 430, color: '#7dd3fc', style: 'bold' });
  if (args.hypotenuse_label) labels.push({ id: 'hypotenuse', text: args.hypotenuse_label, x: 395, y: 245, color: '#f9a8d4', style: 'bold' });
  return { strokes, labels, bounds: { cx: 280, cy: 265, rx: 175, ry: 165 } };
}

function buildShapeVisuals(id: string, args: DrawShapeArgs, index: number): {
  strokes: StrokeSpec[];
  labels: LabelSpec[];
  bounds?: { cx: number; cy: number; rx: number; ry: number };
} {
  const c = args.coordinates || [];
  const color = ensureDarkThemeVisibleColor(args.color, DARK_THEME_PALETTE[index % DARK_THEME_PALETTE.length]);
  const strokes: StrokeSpec[] = [];
  const labels: LabelSpec[] = [];
  let bounds: { cx: number; cy: number; rx: number; ry: number } | undefined;

  if (args.shape === 'circle' && c.length >= 3) {
    const [cx, cy, r] = c;
    const d = `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy}`;
    strokes.push({ id, d, color, strokeWidth: 3.4, durationMs: 650 });
    bounds = { cx, cy, rx: r + 14, ry: r + 14 };
    if (args.label) labels.push({ id: `${id}-label`, text: args.label, x: cx, y: cy - r - 14, color, style: 'bold' });
  } else if (args.shape === 'rectangle' && c.length >= 4) {
    const [x, y, w, h] = c;
    const d = `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
    strokes.push({ id, d, color, strokeWidth: 3.4, durationMs: 700 });
    bounds = { cx: x + w / 2, cy: y + h / 2, rx: w / 2 + 12, ry: h / 2 + 12 };
    if (args.label) labels.push({ id: `${id}-label`, text: args.label, x: x + w / 2, y: y - 12, color, style: 'bold' });
  } else if ((args.shape === 'angle' || args.shape === 'arc') && c.length >= 5) {
    const [cx, cy, r, startDeg, endDeg] = c;
    const rad1 = (startDeg * Math.PI) / 180;
    const rad2 = (endDeg * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad1);
    const y1 = cy - r * Math.sin(rad1);
    const x2 = cx + r * Math.cos(rad2);
    const y2 = cy - r * Math.sin(rad2);
    const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 0 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    strokes.push({ id, d, color, strokeWidth: 3.2, durationMs: 450 });
    bounds = { cx, cy, rx: r + 12, ry: r + 12 };
    if (args.label) labels.push({ id: `${id}-label`, text: args.label, x: cx + r + 14, y: cy - 8, color, style: 'bold' });
  } else if (c.length >= 4) {
    const [x1, y1, x2, y2] = c;
    strokes.push({ id, d: `M ${x1} ${y1} L ${x2} ${y2}`, color, strokeWidth: 3.4, durationMs: 480 });
    if (args.shape === 'arrow' || args.shape === 'ray') {
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const headLen = 13;
      const ax1 = x2 - headLen * Math.cos(ang - Math.PI / 6);
      const ay1 = y2 - headLen * Math.sin(ang - Math.PI / 6);
      const ax2 = x2 - headLen * Math.cos(ang + Math.PI / 6);
      const ay2 = y2 - headLen * Math.sin(ang + Math.PI / 6);
      strokes.push({
        id: `${id}-head`,
        d: `M ${ax1.toFixed(1)} ${ay1.toFixed(1)} L ${x2} ${y2} L ${ax2.toFixed(1)} ${ay2.toFixed(1)}`,
        color,
        strokeWidth: 3.2,
        durationMs: 220,
      });
    }
    bounds = {
      cx: (x1 + x2) / 2,
      cy: (y1 + y2) / 2,
      rx: Math.max(28, Math.abs(x2 - x1) / 2 + 12),
      ry: Math.max(24, Math.abs(y2 - y1) / 2 + 12),
    };
    if (args.label) {
      labels.push({
        id: `${id}-label`,
        text: args.label,
        x: (x1 + x2) / 2,
        y: (y1 + y2) / 2 - 14,
        color,
        style: 'bold',
      });
    }
  }

  return { strokes, labels, bounds };
}

const AnimatedPenStroke: React.FC<{
  stroke: StrokeSpec;
  active: boolean;
  completed: boolean;
  onPenMove: (pt: { x: number; y: number; color: string } | null) => void;
  onDone: () => void;
}> = ({ stroke, active, completed, onPenMove, onDone }) => {
  const pathRef = useRef<SVGPathElement | null>(null);
  const [length, setLength] = useState(0);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const el = pathRef.current;
    if (!el) return;
    const total = el.getTotalLength();
    setLength(total);
    setOffset(completed ? 0 : total);
  }, [stroke.d, completed]);

  useEffect(() => {
    if (!active || completed) return;
    const el = pathRef.current;
    if (!el) return;

    const total = el.getTotalLength();
    setLength(total);
    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / stroke.durationMs);
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const currentDist = total * eased;
      setOffset(total - currentDist);

      try {
        const pt = el.getPointAtLength(currentDist);
        onPenMove({ x: pt.x, y: pt.y, color: stroke.color });
      } catch {
        // Ignore measurement edge case
      }

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        onPenMove(null);
        onDone();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, completed, stroke.durationMs, stroke.color, onPenMove, onDone]);

  return (
    <path
      ref={pathRef}
      d={stroke.d}
      fill="none"
      stroke={stroke.color}
      strokeWidth={stroke.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={length || 1}
      strokeDashoffset={completed ? 0 : active ? offset : length || 1}
      style={{ filter: `drop-shadow(0 0 6px ${stroke.color}55)` }}
    />
  );
};

export const WhiteboardTutorCanvas: React.FC<WhiteboardTutorCanvasProps> = ({
  commands,
  replayNonce,
  paused = false,
}) => {
  const activeCommands = useMemo(() => {
    let lastClearIdx = -1;
    for (let i = commands.length - 1; i >= 0; i -= 1) {
      if (commands[i].tool === 'clear_board') {
        lastClearIdx = i;
        break;
      }
    }
    return lastClearIdx >= 0 ? commands.slice(lastClearIdx + 1) : commands;
  }, [commands]);

  const scene = useMemo(() => {
    const strokes: StrokeSpec[] = [];
    const labels: LabelSpec[] = [];
    const formulaSteps: FormulaStepItem[] = [];
    const elementBounds: Record<string, { cx: number; cy: number; rx: number; ry: number }> = {};
    let activeHighlight: { targetId: string; color: string } | null = null;

    activeCommands.forEach((cmd, idx) => {
      if (cmd.tool === 'draw_triangle') {
        const built = buildTriangleVisuals(cmd.id, cmd.args);
        strokes.push(...built.strokes);
        labels.push(...built.labels);
        elementBounds[cmd.id] = built.bounds;
        elementBounds['triangle-1'] = built.bounds;
        elementBounds['height'] = { cx: 112, cy: 250, rx: 56, ry: 85 };
        elementBounds['base'] = { cx: 280, cy: 405, rx: 140, ry: 34 };
        elementBounds['hypotenuse'] = { cx: 295, cy: 235, rx: 120, ry: 95 };
        elementBounds['right-angle'] = { cx: 148, cy: 378, rx: 32, ry: 32 };
      } else if (cmd.tool === 'draw_shape') {
        const built = buildShapeVisuals(cmd.id, cmd.args, idx);
        strokes.push(...built.strokes);
        labels.push(...built.labels);
        if (built.bounds) elementBounds[cmd.id] = built.bounds;
      } else if (cmd.tool === 'write_text') {
        const color = ensureDarkThemeVisibleColor(
          cmd.args.color,
          DARK_THEME_PALETTE[idx % DARK_THEME_PALETTE.length]
        );
        labels.push({
          id: cmd.id,
          text: cmd.args.text,
          x: cmd.args.x,
          y: cmd.args.y,
          color,
          style: cmd.args.style || 'normal',
        });
        elementBounds[cmd.id] = { cx: cmd.args.x, cy: cmd.args.y - 4, rx: 46, ry: 22 };
      } else if (cmd.tool === 'write_formula_step') {
        const args = cmd.args as WriteFormulaStepArgs;
        const stepId = args.id || `step-${args.step_number}`;
        const accent = ensureDarkThemeVisibleColor(
          args.color,
          DARK_THEME_PALETTE[(args.step_number - 1) % DARK_THEME_PALETTE.length]
        );
        const existingIdx = formulaSteps.findIndex((s) => s.id === stepId);
        const item: FormulaStepItem = {
          id: stepId,
          stepNumber: args.step_number,
          expression: args.expression,
          color: accent,
        };
        if (existingIdx >= 0) formulaSteps[existingIdx] = item;
        else formulaSteps.push(item);
      } else if (cmd.tool === 'highlight_element') {
        activeHighlight = {
          targetId: cmd.args.target_id,
          color: ensureDarkThemeVisibleColor(cmd.args.color, '#facc15'),
        };
      }
    });

    return { strokes, labels, formulaSteps, elementBounds, activeHighlight };
  }, [activeCommands]);

  const [completedStrokeCount, setCompletedStrokeCount] = useState(0);
  const [penPos, setPenPos] = useState<{ x: number; y: number; color: string } | null>(null);

  useEffect(() => {
    setCompletedStrokeCount(0);
    setPenPos(null);
  }, [replayNonce, activeCommands.length === 0]);

  const highlightBounds =
    scene.activeHighlight && scene.elementBounds[scene.activeHighlight.targetId]
      ? scene.elementBounds[scene.activeHighlight.targetId]
      : null;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-purple-400/30 bg-gradient-to-br from-[#120b34] via-[#0c0826] to-[#08051a] shadow-[inset_0_0_40px_rgba(139,92,246,0.18)] md:flex-row">
      {/* Subtle glowing violet dot-grid matching StudyQuiz AI dark theme */}
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage: 'radial-gradient(rgba(167, 139, 250, 0.35) 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
      />

      {/* LEFT / TOP: Animated SVG Pen-Drawing Canvas */}
      <div className="relative flex flex-1 items-center justify-center p-2 sm:p-3">
        {activeCommands.length === 0 ? (
          <div className="pointer-events-none flex flex-col items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/35 bg-cyan-500/15 text-2xl shadow-[0_0_20px_rgba(56,189,248,0.25)]">
              ✨
            </div>
            <p className="text-sm font-bold text-cyan-100">Interactive Smart Board Ready</p>
            <p className="mt-0.5 max-w-xs text-xs text-purple-200/70">
              Your AI teacher will draw colorful step-by-step diagrams and formulas right here while speaking.
            </p>
          </div>
        ) : (
          <svg
            viewBox="0 0 560 480"
            className="h-full max-h-full w-full max-w-[560px] select-none"
            preserveAspectRatio="xMidYMid meet"
          >
            {highlightBounds && scene.activeHighlight && (
              <ellipse
                cx={highlightBounds.cx}
                cy={highlightBounds.cy}
                rx={highlightBounds.rx}
                ry={highlightBounds.ry}
                fill={scene.activeHighlight.color}
                fillOpacity="0.18"
                stroke={scene.activeHighlight.color}
                strokeWidth="3"
                strokeDasharray="8 6"
                className="animate-pulse"
              />
            )}

            {scene.strokes.map((stroke, idx) => (
              <AnimatedPenStroke
                key={`${replayNonce}-${stroke.id}-${idx}`}
                stroke={stroke}
                completed={idx < completedStrokeCount}
                active={!paused && idx === completedStrokeCount}
                onPenMove={setPenPos}
                onDone={() => setCompletedStrokeCount((c) => Math.max(c, idx + 1))}
              />
            ))}

            {scene.labels.map((lbl, idx) => {
              const isHighlighted = scene.activeHighlight?.targetId === lbl.id;
              const fontSize =
                lbl.style === 'heading' ? 20 : lbl.style === 'value' || lbl.style === 'badge' ? 18 : 15;
              const fontWeight = lbl.style === 'normal' ? 600 : 800;

              return (
                <g key={`${replayNonce}-${lbl.id}-${idx}`}>
                  {lbl.style === 'badge' && (
                    <rect
                      x={lbl.x - 24}
                      y={lbl.y - 21}
                      width={48}
                      height={30}
                      rx={15}
                      fill="#1f1042"
                      stroke={lbl.color}
                      strokeWidth={2}
                    />
                  )}
                  <text
                    x={lbl.x}
                    y={lbl.y}
                    textAnchor="middle"
                    fill={isHighlighted ? scene.activeHighlight?.color || '#facc15' : lbl.color}
                    fontSize={fontSize}
                    fontWeight={fontWeight}
                    fontFamily="'Comic Neue', 'Segoe Print', ui-rounded, system-ui, sans-serif"
                    style={{ filter: `drop-shadow(0 0 6px ${lbl.color}55)` }}
                  >
                    {lbl.text}
                  </text>
                </g>
              );
            })}

            {penPos && !paused && (
              <g transform={`translate(${penPos.x}, ${penPos.y})`} className="pointer-events-none">
                <circle r="11" fill={penPos.color} fillOpacity="0.28" />
                <circle r="4.5" fill={penPos.color} stroke="#ffffff" strokeWidth="1.8" />
                <path
                  d="M 4 -4 L 18 -18 L 22 -14 L 8 0 Z"
                  fill={penPos.color}
                  stroke="#ffffff"
                  strokeWidth="1"
                />
              </g>
            )}
          </svg>
        )}
      </div>

      {/* RIGHT / BOTTOM: Multi-Color Formula Steps Panel (Dark Theme) */}
      <div className="relative z-10 flex max-h-[38%] w-full flex-col gap-2 overflow-y-auto border-t border-purple-400/25 bg-[#110b30]/90 p-3 md:max-h-full md:w-[320px] md:border-l md:border-t-0">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-300">
            Step-by-Step Board Notes
          </span>
          {scene.formulaSteps.length > 0 && (
            <span className="rounded-full border border-fuchsia-400/35 bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200">
              {scene.formulaSteps.length} {scene.formulaSteps.length === 1 ? 'Step' : 'Steps'}
            </span>
          )}
        </div>

        {scene.formulaSteps.length === 0 ? (
          <p className="text-xs italic text-purple-200/55">
            Colorful formula steps will appear here one-by-one as the teacher explains...
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {scene.formulaSteps.map((step) => {
              const isHighlighted =
                scene.activeHighlight?.targetId === step.id ||
                scene.activeHighlight?.targetId === `step-${step.stepNumber}`;
              return (
                <div
                  key={`${replayNonce}-${step.id}`}
                  style={{ borderColor: isHighlighted ? '#facc15' : `${step.color}55` }}
                  className={`rounded-xl border bg-[#191145]/95 px-3 py-2 shadow-sm transition-all duration-300 ${
                    isHighlighted ? 'scale-[1.02] ring-2 ring-amber-300/75' : ''
                  }`}
                >
                  <div className="mb-0.5 flex items-center gap-1.5">
                    <span
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-black text-slate-950"
                      style={{ backgroundColor: step.color }}
                    >
                      {step.stepNumber}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: step.color }}>
                      Step {step.stepNumber}
                    </span>
                  </div>
                  <p className="font-mono text-sm font-bold text-slate-50">{step.expression}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
```

---

## Part 5: 80%-Height Dark-Theme Whiteboard Tutor Modal with Top Action Buttons (`src/components/WhiteboardTutorModal.tsx`)

Includes the exact same **`Select from Screen`**, **`Minimise`**, and **`Ask in App`** floating buttons above the 80% dark purple/navy panel (when opened from Device Assistant), plus full Live Audio + Barge-in + Replay + Clear.

```tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crop,
  ExternalLink,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { WhiteboardTutorCanvas } from './WhiteboardTutorCanvas';
import type { WhiteboardDrawCommand } from '../types/whiteboardTutor';
import { getActiveApiBaseUrl } from '../utils/apiBase';

export interface WhiteboardInitialPayload {
  promptText?: string;
  imageBase64?: string;
  mimeType?: 'image/jpeg' | 'image/png';
}

interface WhiteboardTutorModalProps {
  open: boolean;
  initialPayload?: WhiteboardInitialPayload | null;
  onClose: () => void;
  /** Optional Device Assistant top action bar callbacks (Select from Screen / Minimise / Ask in App) */
  onSelectFromScreen?: () => void;
  onMinimize?: () => void;
  onAskInApp?: (latestPrompt?: string) => void;
}

function buildWhiteboardWsUrl(): string {
  const base = (getActiveApiBaseUrl() || window.location.origin).replace(/\/$/, '');
  return `${base.replace(/^http/, 'ws')}/ws/whiteboard-tutor`;
}

function float32ToPcm16Base64(input: Float32Array): string {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const WhiteboardTutorModal: React.FC<WhiteboardTutorModalProps> = ({
  open,
  initialPayload,
  onClose,
  onSelectFromScreen,
  onMinimize,
  onAskInApp,
}) => {
  const [status, setStatus] = useState<'connecting' | 'ready' | 'error'>('connecting');
  const [activeModel, setActiveModel] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [commands, setCommands] = useState<WhiteboardDrawCommand[]>([]);
  const [replayNonce, setReplayNonce] = useState(0);
  const [micOn, setMicOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [userCaption, setUserCaption] = useState('');
  const [tutorCaption, setTutorCaption] = useState('');
  const [textInput, setTextInput] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const initialSentRef = useRef(false);

  const stopAudioPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextPlayTimeRef.current = outputCtxRef.current.currentTime;
    }
    setSpeaking(false);
  }, []);

  const playPcm24kChunk = useCallback((base64: string) => {
    if (!outputCtxRef.current) {
      outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextPlayTimeRef.current = outputCtxRef.current.currentTime;
    }
    const ctx = outputCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume();

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const pcm16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i += 1) float32[i] = pcm16[i] / 32768;

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.01, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + audioBuffer.duration;
    setSpeaking(true);

    activeSourcesRef.current.push(source);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) setSpeaking(false);
    };
  }, []);

  const stopMic = useCallback(() => {
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    void inputCtxRef.current?.close();
    inputCtxRef.current = null;
    setMicOn(false);
  }, []);

  const startMic = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const ctx = new AudioContext({ sampleRate: 16000 });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);

      processor.onaudioprocess = (e) => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const pcmBase64 = float32ToPcm16Base64(e.inputBuffer.getChannelData(0));
        ws.send(JSON.stringify({ type: 'audio', data: pcmBase64, mimeType: 'audio/pcm;rate=16000' }));
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      micStreamRef.current = stream;
      inputCtxRef.current = ctx;
      setMicOn(true);
    } catch {
      setErrorMsg('Microphone permission denied. You can still type your question below.');
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    initialSentRef.current = false;
    setStatus('connecting');
    setErrorMsg(null);
    setCommands([]);
    setUserCaption('');
    setTutorCaption('');

    const ws = new WebSocket(buildWhiteboardWsUrl());
    wsRef.current = ws;

    ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        setStatus('ready');
        setActiveModel(msg.model || 'gemini-4-live');

        if (!initialSentRef.current && initialPayload && (initialPayload.promptText || initialPayload.imageBase64)) {
          initialSentRef.current = true;
          ws.send(
            JSON.stringify({
              type: 'text',
              text:
                initialPayload.promptText ||
                'Explain this question step-by-step on the dark whiteboard with colorful drawing and voice.',
              imageBase64: initialPayload.imageBase64,
              mimeType: initialPayload.mimeType || 'image/jpeg',
            })
          );
        }
      } else if (msg.type === 'audio' && msg.data) {
        playPcm24kChunk(msg.data);
      } else if (msg.type === 'interrupted') {
        stopAudioPlayback();
      } else if (msg.type === 'draw_command' && msg.command) {
        setCommands((prev) => [...prev, msg.command as WhiteboardDrawCommand]);
      } else if (msg.type === 'input_transcript' && msg.text) {
        setUserCaption(msg.text);
      } else if (msg.type === 'output_transcript' && msg.text) {
        setTutorCaption((prev) => `${prev}${msg.text}`.slice(-280));
      } else if (msg.type === 'error') {
        setStatus('error');
        setErrorMsg(msg.message || 'Whiteboard Live Tutor disconnected.');
      }
    };

    ws.onerror = () => {
      setStatus('error');
      setErrorMsg('Connection error while contacting Whiteboard Live Tutor.');
    };

    return () => {
      stopMic();
      stopAudioPlayback();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
      wsRef.current = null;
      void outputCtxRef.current?.close();
      outputCtxRef.current = null;
    };
  }, [open, initialPayload, playPcm24kChunk, stopAudioPlayback, stopMic]);

  const handleSendText = () => {
    const trimmed = textInput.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    stopAudioPlayback();
    setTutorCaption('');
    setUserCaption(trimmed);
    wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
    setTextInput('');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex flex-col justify-end bg-slate-950/65 backdrop-blur-[2px]">
      {/* TOP FLOATING ACTION BAR ABOVE THE 80% WHITEBOARD (Select from Screen · Ask in App · Minimise) */}
      {(onSelectFromScreen || onMinimize || onAskInApp) && (
        <div className="mx-auto mb-2 flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2">
            {onSelectFromScreen && (
              <button
                type="button"
                onClick={onSelectFromScreen}
                className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/65 bg-[#1b0c3b]/95 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(217,70,239,0.4)] hover:bg-[#271252]"
              >
                <Crop className="h-3.5 w-3.5 text-cyan-300" />
                <span>Select from Screen</span>
              </button>
            )}
            {onAskInApp && (
              <button
                type="button"
                onClick={() => onAskInApp(userCaption || initialPayload?.promptText)}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/60 bg-[#141142]/95 px-3.5 py-2 text-xs font-bold text-cyan-100 shadow-[0_0_16px_rgba(56,189,248,0.35)] hover:bg-[#1e1a5c]"
              >
                <ExternalLink className="h-3.5 w-3.5 text-cyan-300" />
                <span>Ask in App</span>
              </button>
            )}
          </div>

          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/65 bg-[#1b0c3b]/95 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(217,70,239,0.4)] hover:bg-[#271252]"
            >
              <Sparkles className="h-3.5 w-3.5 text-fuchsia-300" />
              <span>Minimise</span>
            </button>
          )}
        </div>
      )}

      {/* ~80% SCREEN HEIGHT DARK PURPLE/NAVY WHITEBOARD PANEL (Matches StudyQuiz AI Theme) */}
      <section
        aria-label="AI Interactive Whiteboard Tutor"
        className="mx-auto flex h-[80dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-[28px] border-x border-t border-fuchsia-400/50 bg-gradient-to-b from-[#130d38] via-[#0c0826] to-[#070518] text-white shadow-[0_-12px_48px_rgba(168,85,247,0.45)]"
      >
        <div className="h-[3px] w-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-purple-500" />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-purple-500/25 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-fuchsia-500/20 text-cyan-300">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-extrabold text-white">AI Whiteboard Tutor</h2>
                {activeModel && (
                  <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                    {activeModel}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-purple-200/75">
                {status === 'connecting'
                  ? 'Connecting to Gemini Live Tutor...'
                  : speaking
                  ? 'Drawing & explaining live — interrupt anytime!'
                  : 'Ready · Speak or type your doubt'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setReplayNonce((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-purple-400/30 bg-purple-900/40 px-2.5 py-1.5 text-xs font-semibold text-purple-100 hover:bg-purple-800/60"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Replay</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCommands([]);
                setReplayNonce((n) => n + 1);
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-purple-400/30 bg-purple-900/40 px-2.5 py-1.5 text-xs font-semibold text-purple-100 hover:bg-purple-800/60"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-rose-400/35 bg-rose-500/20 p-1.5 text-rose-100 hover:bg-rose-500/35"
              aria-label="Close Whiteboard Tutor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Dark-Theme Multi-Color Whiteboard Canvas */}
        <div className="relative flex-1 overflow-hidden p-2.5 sm:p-3">
          {errorMsg && (
            <div className="mb-2 rounded-xl border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100">
              {errorMsg}
            </div>
          )}
          <WhiteboardTutorCanvas commands={commands} replayNonce={replayNonce} />
        </div>

        {/* Live Subtitle Captions */}
        {(tutorCaption || userCaption) && (
          <div className="border-t border-purple-500/20 bg-black/35 px-4 py-2 text-xs">
            {userCaption && (
              <p className="truncate text-cyan-200/90">
                <span className="font-bold">You:</span> {userCaption}
              </p>
            )}
            {tutorCaption && (
              <p className="mt-0.5 line-clamp-2 text-slate-100">
                <Volume2 className="mr-1 inline h-3.5 w-3.5 text-fuchsia-300" />
                {tutorCaption}
              </p>
            )}
          </div>
        )}

        {/* Bottom Controls */}
        <div className="flex items-center gap-2 border-t border-purple-500/25 bg-[#0a0620] px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => (micOn ? stopMic() : void startMic())}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
              micOn
                ? 'border-rose-400 bg-rose-500 text-white shadow-[0_0_16px_rgba(244,63,94,0.65)]'
                : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
            }`}
            aria-label={micOn ? 'Mute microphone' : 'Start microphone'}
          >
            {micOn ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSendText();
            }}
            placeholder="Ask a doubt or interrupt anytime..."
            className="h-10 flex-1 rounded-full border border-purple-400/35 bg-[#161042] px-4 text-sm text-white placeholder-purple-200/55 focus:border-cyan-400 focus:outline-none"
          />

          <button
            type="button"
            onClick={handleSendText}
            disabled={!textInput.trim() || status !== 'ready'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-purple-600 text-white shadow-lg disabled:opacity-40"
            aria-label="Send to Whiteboard Tutor"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </section>
    </div>
  );
};
```

---

## Part 6: Device Assistant Fixes + Whiteboard Integration (`src/components/HinataLiveAssistant.tsx`)

### Fixes Included Here:
1. **Fixes Pre-Typed Text Wipe**: Selecting from screen stages the image cleanly in `stagedImage` **without clearing `inputText`** and without blindly firing `askRichExplanation('Explain this selected part...')` over the user's typed draft.
2. **Fixes 2nd `Select from Screen` Untypable Input Box**:
   - Restores focus explicitly via `inputRef.current?.focus()` on tap/pointerdown and after every crop completion.
   - Calls native Android overlay focus restoration (`nativeHinataAssistant.requestInputFocus?.()`) so Android clears `FLAG_NOT_FOCUSABLE` after the 2nd, 3rd, or Nth screen selection!
3. **Adds `Explain Step by step with drawing` toggle ABOVE `Select from Screen` / `Ask in App` / `Minimise`** + **Smart Auto-Trigger** even when toggled OFF!

```tsx
// 1. Add refs & whiteboard state inside HinataLiveAssistant:
const inputRef = useRef<HTMLInputElement | null>(null);
const [whiteboardMode, setWhiteboardMode] = useState(false);
const [whiteboardOpen, setWhiteboardOpen] = useState(false);
const [whiteboardPayload, setWhiteboardPayload] = useState<WhiteboardInitialPayload | null>(null);

const restoreKeyboardFocus = useCallback(() => {
  // Ask native Android overlay (if running in APK overlay) to clear FLAG_NOT_FOCUSABLE & enable IME
  try {
    (nativeHinataAssistant as any)?.requestInputFocus?.();
  } catch {
    // Ignore on web
  }
  requestAnimationFrame(() => {
    inputRef.current?.focus({ preventScroll: false });
  });
}, []);

// 2. FIX: In BOTH `pendingScreenImage` useEffect AND `finishInteractiveCrop()`:
// NEVER wipe `inputText` and NEVER blindly overwrite the user's typed question!
const handleCroppedImageReady = useCallback(
  (payload: { dataUrl: string; base64: string; mimeType: 'image/jpeg' | 'image/png' }) => {
    setCropSourceUrl(null);
    setDragBox(null);
    setStagedImage(payload);

    // If Whiteboard Tutor is already open, push the new screen crop straight into it:
    if (whiteboardOpen) {
      setWhiteboardPayload({
        promptText: inputText.trim() || 'Explain this newly selected screen region step-by-step with drawing.',
        imageBase64: payload.base64,
        mimeType: payload.mimeType,
      });
      return;
    }

    // Preserve whatever the user already typed! Focus the input bar so they can keep typing or tap Send immediately.
    restoreKeyboardFocus();
  },
  [inputText, restoreKeyboardFocus, whiteboardOpen]
);

// 3. Smart Submit Handler (checks toggle OR smart auto-trigger even when toggle is OFF):
const handleSubmitPrompt = useCallback(
  (overrideText?: string) => {
    const prompt = (overrideText ?? inputText).trim();
    if (!prompt && !stagedImage) return;

    const recentUserMessages = turns.filter((t) => t.role === 'user').map((t) => t.text);
    const decision = evaluateWhiteboardAutoTrigger({
      toggleOn: whiteboardMode,
      userPrompt: prompt,
      recentUserMessages,
    });

    if (decision.shouldOpenWhiteboard) {
      // Carry last question context if this was a follow-up confusion like "nahi samajh aaya"
      const lastQuestionContext =
        decision.reason === 'repeated_confusion_escalation' && recentUserMessages.length > 0
          ? `Previous question context: ${recentUserMessages[recentUserMessages.length - 1]}\nStudent follow-up: ${prompt}`
          : prompt;

      setWhiteboardPayload({
        promptText: lastQuestionContext || 'Explain this selected screen part step-by-step with drawing.',
        imageBase64: stagedImage?.base64,
        mimeType: stagedImage?.mimeType,
      });
      setWhiteboardOpen(true);
      setInputText('');
      setStagedImage(null);
      return;
    }

    // Normal Hinata rich explanation path
    void askRichExplanation(prompt || 'Explain this selected part from my screen clearly.');
  },
  [askRichExplanation, inputText, stagedImage, turns, whiteboardMode]
);

// 4. Attach focus-safe handlers to the bottom <input>:
<input
  ref={inputRef}
  type="text"
  inputMode="text"
  value={inputText}
  onChange={(e) => setInputText(e.target.value)}
  onPointerDown={(e) => {
    e.stopPropagation();
    restoreKeyboardFocus();
  }}
  onTouchStart={(e) => {
    e.stopPropagation();
    restoreKeyboardFocus();
  }}
  placeholder={
    stagedImage
      ? 'Type your doubt about this screenshot (or tap Send)...'
      : 'Ask Hinata anything or tap Select from Screen...'
  }
  className="flex-1 rounded-2xl border border-purple-400/35 bg-[#161042] px-3.5 py-2.5 text-xs text-white placeholder:text-purple-200/55 focus:border-cyan-400 focus:outline-none"
/>

// 5. Render the toggle button DIRECTLY ABOVE Select from Screen / Ask in App / Minimise:
<div className="mb-2 flex flex-col gap-2 px-3">
  <button
    type="button"
    onClick={() => setWhiteboardMode((prev) => !prev)}
    aria-pressed={whiteboardMode}
    className={`flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2 text-xs font-extrabold transition-all ${
      whiteboardMode
        ? 'border-cyan-300 bg-gradient-to-r from-cyan-500/35 via-indigo-500/35 to-fuchsia-500/35 text-cyan-100 shadow-[0_0_20px_rgba(34,211,238,0.5)]'
        : 'border-fuchsia-400/45 bg-[#1b103f]/90 text-purple-100 hover:border-cyan-400/60 hover:bg-[#231552]'
    }`}
  >
    <PenTool className="h-3.5 w-3.5" />
    <span>Explain Step by step with drawing</span>
    {whiteboardMode && (
      <span className="ml-1 rounded-full bg-cyan-400 px-2 py-0.5 text-[10px] font-black text-slate-950">
        ON
      </span>
    )}
  </button>

  {/* Existing Select from Screen / Ask in App / Minimise row right below */}
</div>

// 6. Render the 80% Dark-Theme Whiteboard Tutor Modal with the top action buttons wired up:
<WhiteboardTutorModal
  open={whiteboardOpen}
  initialPayload={whiteboardPayload}
  onClose={() => setWhiteboardOpen(false)}
  onSelectFromScreen={() => void handleSelectFromScreen()}
  onMinimize={() => {
    setWhiteboardOpen(false);
    void handleMinimizeClick();
  }}
  onAskInApp={(prompt) => {
    setWhiteboardOpen(false);
    onOpenInMainApp?.(prompt);
  }}
/>
```

### Android Native Overlay Focus Fix (`android-native/` — Kotlin/Java Hint for AI Studio)

If your Android APK uses a native `WindowManager` overlay for Hinata Assistant, make sure the native screen-selection finish callback AND `requestInputFocus()` method restore IME keyboard focus on the 2nd+ capture:

```kotlin
// Inside your Android Hinata overlay service / plugin after ScreenSelectionOverlay finishes:
fun restoreOverlayKeyboardFocus() {
  mainHandler.post {
    overlayLayoutParams?.let { params ->
      params.flags = params.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
      params.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
      try {
        windowManager.updateViewLayout(overlayRootView, params)
      } catch (_: Exception) {}
    }
    overlayWebView?.isFocusable = true
    overlayWebView?.isFocusableInTouchMode = true
    overlayWebView?.requestFocusFromTouch()
  }
}
```

---

## Part 7: Main App AI Chat Integration (`src/components/AiStudyChatView.tsx`)

Add the exact same **`Explain Step by step with drawing`** toggle + **Smart Auto-Trigger** + 80% dark-theme `WhiteboardTutorModal` inside `AiStudyChatView.tsx`:

```tsx
// Inside AiStudyChatView.tsx:
const [whiteboardMode, setWhiteboardMode] = useState(false);
const [whiteboardOpen, setWhiteboardOpen] = useState(false);
const [whiteboardPayload, setWhiteboardPayload] = useState<WhiteboardInitialPayload | null>(null);

// Inside sendMessage(...) BEFORE calling the normal text/quiz API:
const recentUserMessages = messages.filter((m) => m.role === 'user').map((m) => m.text);
const wbDecision = evaluateWhiteboardAutoTrigger({
  toggleOn: whiteboardMode,
  userPrompt: textToSend,
  recentUserMessages,
});

if (!shouldForceQuiz && wbDecision.shouldOpenWhiteboard) {
  const firstImg = imagesToSend[0];
  const promptWithContext =
    wbDecision.reason === 'repeated_confusion_escalation' && recentUserMessages.length > 0
      ? `Previous question context: ${recentUserMessages[recentUserMessages.length - 1]}\nStudent follow-up: ${textToSend}`
      : textToSend;

  setWhiteboardPayload({
    promptText: promptWithContext || 'Explain this photo step-by-step on the whiteboard with drawing.',
    imageBase64: firstImg?.base64,
    mimeType: (firstImg?.mimeType as 'image/jpeg' | 'image/png') || 'image/jpeg',
  });
  setWhiteboardOpen(true);
  setInputText('');
  setStagedImages([]);
  return;
}

// Add the toggle pill directly above the AI Chat input bar (next to Quiz Mode toggle):
<button
  type="button"
  onClick={() => setWhiteboardMode((prev) => !prev)}
  aria-pressed={whiteboardMode}
  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
    whiteboardMode
      ? 'border-cyan-300 bg-gradient-to-r from-cyan-500/30 to-fuchsia-500/30 text-cyan-100 shadow-[0_0_16px_rgba(56,189,248,0.45)]'
      : 'border-purple-400/35 bg-[#161042] text-purple-200 hover:border-cyan-400/50'
  }`}
>
  <PenTool className="h-3.5 w-3.5" />
  <span>Explain Step by step with drawing</span>
  {whiteboardMode && <span className="rounded-full bg-cyan-400 px-1.5 py-0.5 text-[10px] font-black text-slate-950">ON</span>}
</button>

// Render the 80% Dark-Theme Whiteboard Tutor Modal:
<WhiteboardTutorModal
  open={whiteboardOpen}
  initialPayload={whiteboardPayload}
  onClose={() => setWhiteboardOpen(false)}
/>
```

---

## Part 8: Fix Main App AI Chat Deep Image Analysis (`src/utils/mediaCapture.ts` & `server/gemini.ts`)

### 1. Keep Study Images Razor-Sharp (`src/utils/mediaCapture.ts`)
In `compressImageFile(...)`, use `maxDimension = 1600` and `quality = 0.85` (instead of aggressive small/low-quality downscaling) so Hindi Devanagari matras, math superscripts, fractions, and textbook diagram labels remain 100% legible for Gemini Vision.

### 2. Deep Vision Inspection Directive + Reasoning Budget (`server/gemini.ts`)
Inside `chatWithStudyAiRouter` (and your streaming chat handler), apply this whenever `hasImages === true`:

```ts
const DEEP_VISION_ANALYSIS_DIRECTIVE = hasImages
  ? [
      'DEEP IMAGE ANALYSIS PROTOCOL (MANDATORY — NO SURFACE-LEVEL SUMMARIES):',
      '1. CAREFUL OCR & VISUAL READING FIRST: Read EVERY single visible word, Hindi/English line, mathematical symbol, exponent, fraction, option (A/B/C/D), table cell, diagram arrow, circuit symbol, and handwritten note in the attached image(s).',
      '2. CHECK STUDENT ATTEMPT / MARKINGS: If the photo shows a ticked option, underlined line, or handwritten solution, explicitly verify whether it is correct or pinpoint the exact step where a mistake occurred.',
      '3. COMPLETE STEP-BY-STEP SOLUTION: Never give a vague or generic overview. State the exact question/topic from the image, show every formula and intermediate calculation step clearly, explain WHY the right answer is right (and why tricky options are wrong for MCQs), and match the student\'s exact language (Hindi / Hinglish / English).',
      '4. ZERO HALLUCINATION: If any tiny text in the image is genuinely cut off or unreadable, say exactly which part is unclear instead of guessing.',
    ].join('\n')
  : '';

// IMPORTANT LATENCY VS ACCURACY RULE:
// - Text-only fast chat -> thinkingBudget: 0 (instant response)
// - Image / Vision analysis (hasImages === true) -> enable reasoning (thinkingBudget: 1536)
//   so the model deeply reads & verifies dense textbook pages, diagrams, and handwritten math!
const chatThinkingConfig = hasImages
  ? { thinkingBudget: 1536 }
  : { thinkingBudget: 0 };
```
