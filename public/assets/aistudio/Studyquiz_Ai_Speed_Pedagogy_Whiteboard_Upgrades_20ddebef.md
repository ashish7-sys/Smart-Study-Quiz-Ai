# StudyQuiz AI — Speed, Adaptive Pedagogy & Voice-Paced Whiteboard Upgrades

Upgrade our AI speed, Live coordination, and Interactive Whiteboard Tutor strictly without changing our dark purple/navy UI theme or layout. Implement all 6 production upgrades below using the exact TypeScript code provided:

---

## 1. INSTANT SERVER-SIDE TOOL ACK & MINIMAL THINKING (ZERO-LAG VOICE + BOARD)
**File:** `server/whiteboardLiveTutor.ts`

- Eliminate voice-to-drawing network lag: Whenever Gemini Live emits ANY `toolCall` (`clear_board`, `draw_triangle`, `draw_shape`, `write_text`, `write_formula_step`, `highlight_element`, `highlight_question_part`, `draw_arrow`), immediately forward the tool event to the client WebSocket AND in the EXACT SAME MILLISECOND send `session.sendToolResponse(...)` back to Gemini from the server (`status: "ok"`) without waiting for a client round-trip ACK.
- Lock minimal thinking for instant `<800ms` first audio & pen stroke: On Live models (`gemini-4-live`, `gemini-3.8-live`, `gemini-3.1-flash-live-preview`, `gemini-2.5-flash-native-audio-preview-12-2025`), pass `thinkingConfig: { thinkingBudget: 0 }` (or `thinkingLevel: "MINIMAL"`) unless `gemini-3.8-live-extended-thinking` is active. Keep `responseModalities: [Modality.AUDIO]` strictly.

---

## 2. FASTEST FIRST-TOKEN STREAMING & RENDER COLD-START WARMUP
**Files:** `server/geminiStream.ts`, `server/gemini.ts`, `src/App.tsx`

- In `server/geminiStream.ts` and `server/gemini.ts`, set `thinkingConfig: { thinkingBudget: 0 }` for standard chat and fast explanations so SSE first-token streaming starts in `<800ms` instead of pausing several seconds to think.
- In `src/App.tsx`, fire a silent non-blocking `fetch('/api/health').catch(() => {})` immediately on app mount so the Render backend wakes up before the user taps Smartboard or Chat.

---

## 3. ADAPTIVE STUDENT LEVEL & COGNITIVE PACING ENGINE
**Create File:** `server/tutorPedagogyEngine.ts` and wire into `server/whiteboardLiveTutor.ts`

Create `server/tutorPedagogyEngine.ts` with this exact TypeScript code so the AI automatically detects whether to teach step-by-step from zero level (e.g., `(a+b)^2`, basic concepts, or repeated doubts), Board Exam standard, or sharp JEE/Advanced level:

### `server/tutorPedagogyEngine.ts`
```ts
export type StudentDepthMode = 'FOUNDATION_BEGINNER' | 'BOARD_STANDARD' | 'ADVANCED_PRO';

export function detectStudentDepthMode(
  questionText: string,
  userMessage?: string,
  repeatDoubtCount = 0
): StudentDepthMode {
  const combined = `${questionText} ${userMessage || ''}`.toLowerCase();

  // Explicit request for simple/basic explanation OR repeated doubt -> always switch to Foundation mode
  if (
    repeatDoubtCount > 0 ||
    /(bilkul\s*(basic|simple|asan|aasan)|ek\s*ek\s*(step|cheez)|bachche\s*ki\s*tarah|samajh\s*nahi|zero\s*level|slowly)/i.test(combined)
  ) {
    return 'FOUNDATION_BEGINNER';
  }

  // Very fundamental algebraic/arithmetic identities (e.g., (a+b)^2, basic fractions, simple linear eq)
  if (
    /(\(a\s*[\+\-]\s*b\)\s*(\^2|²)|lcm|hcf|percentage|basic|fraction|bodmas)/i.test(combined) &&
    combined.length < 140
  ) {
    return 'FOUNDATION_BEGINNER';
  }

  // Advanced JEE / Calculus / Higher-order problems
  if (
    /(jee|advanced|integration|differentiation|derivative|limit|matrix|determinant|vector\s*3d|conic|electrostatics|rotational)/i.test(combined)
  ) {
    return 'ADVANCED_PRO';
  }

  return 'BOARD_STANDARD';
}

export function buildAdaptivePedagogyInstruction(mode: StudentDepthMode): string {
  if (mode === 'FOUNDATION_BEGINNER') {
    return `TEACHING MODE: FOUNDATION_BEGINNER (Student asked a fundamental concept or needs extra clarity).
- Break down EVERY micro-step clearly like teaching a beginner. Never skip basic algebra/arithmetic (for example, explicitly explain that square means multiplying the bracket twice, show how each term multiplies each term using arrows/circles, and combine like terms step-by-step).
- Use warm, encouraging Hinglish pointer phrases: "Bilkul aasan tareeke se dekho...", "Yahan dhyan do...", "Isse isko multiply karenge...".
- Circle ('circle') or underline every term in the top question ('highlight_question_part') and solution steps ('highlight_element') right as you speak about it.`;
  }

  if (mode === 'ADVANCED_PRO') {
    return `TEACHING MODE: ADVANCED_PRO (Student is solving an advanced/competitive problem).
- Do NOT waste time explaining elementary arithmetic or basic algebra expansions.
- Focus sharply on core concepts, key substitutions, boundary conditions, and tricky turning points.
- Use crisp Hinglish cues ("Yahan key trick dekho...", "Is condition par dhyan do...") and highlight only critical pivots.`;
  }

  return `TEACHING MODE: BOARD_STANDARD (Class 9-12 Board Exam level).
- Explain every formula, theorem, sign change, and substitution clearly without over-explaining trivial arithmetic.
- Always point out numbers/terms from the top question using 'highlight_question_part' and circle key terms with 'highlight_element' while saying "Yahan dekho" or "Is jagah dhyan do".`;
}
```

---

## 4. QUESTION-AREA TARGETED MARKING (`highlight_question_part`)
**Files:** `server/whiteboardLiveTutor.ts`, `src/components/WhiteboardTutorCanvas.tsx`, `src/types/whiteboardTutor.ts`

- Add `highlight_question_part` to the Gemini Live tool declarations in `server/whiteboardLiveTutor.ts`:
  - `targetText`: exact substring from the top question header (e.g. `"3"`, `"4"`, `"(a+b)²"`, `"a²+2ab+b²"`)
  - `style`: `"circle" | "underline" | "highlight"`
  - `color`: `"cyan" | "amber" | "fuchsia" | "emerald"`
- Also add `draw_arrow` tool (`fromLabel`, `toLabel`, `color`) so the AI can visually connect multiplying/substituting terms (such as `a` -> `(a+b)`).
- Enforce in `server/whiteboardLiveTutor.ts` system prompt:
  - Always speak natural Hinglish pointer cues right as you trigger each marker: *"Upar question mein dekho..."* (`highlight_question_part`), *"Yahan dhyan do..."* (`highlight_element` with `circle`), *"Is jagah se yahan dekho..."* (`draw_arrow`).
  - Never explain a number or term silently without visually marking it at that exact moment.

---

## 5. VOICE-PACED DRAWING QUEUE + AUTO-SCROLL + QUESTION OVERLAY MARKER
**Files:** `src/utils/whiteboardActionQueue.ts`, `src/components/WhiteboardTutorCanvas.tsx`

Create `src/utils/whiteboardActionQueue.ts` and wire it into `WhiteboardTutorCanvas.tsx` so incoming drawing/marking actions never dump all at once before the AI speaks them, and the board smoothly auto-scrolls to keep the active `ghera`/step centered:

### `src/utils/whiteboardActionQueue.ts`
```ts
export interface QueuedBoardAction {
  id: string;
  type:
    | 'clear_board'
    | 'draw_triangle'
    | 'draw_shape'
    | 'write_text'
    | 'write_formula_step'
    | 'highlight_element'
    | 'highlight_question_part'
    | 'draw_arrow';
  payload: Record<string, any>;
}

export class VoicePacedBoardQueue {
  private queue: QueuedBoardAction[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isAudioSpeaking = false;
  private onExecute: (action: QueuedBoardAction) => void;
  private stepDelayMs: number;

  constructor(onExecute: (action: QueuedBoardAction) => void, stepDelayMs = 420) {
    this.onExecute = onExecute;
    this.stepDelayMs = stepDelayMs;
  }

  setAudioSpeaking(speaking: boolean) {
    this.isAudioSpeaking = speaking;
    if (speaking && this.queue.length > 0 && !this.timer) {
      this.scheduleNext(80);
    }
  }

  enqueue(action: QueuedBoardAction) {
    if (action.type === 'clear_board') {
      this.clear();
      this.onExecute(action);
      return;
    }
    this.queue.push(action);
    if (!this.timer) {
      this.scheduleNext(this.isAudioSpeaking ? 100 : 220);
    }
  }

  private scheduleNext(delay: number) {
    this.timer = setTimeout(() => {
      this.timer = null;
      const next = this.queue.shift();
      if (!next) return;
      this.onExecute(next);
      if (this.queue.length > 0) {
        this.scheduleNext(this.isAudioSpeaking ? this.stepDelayMs : 320);
      }
    }, delay);
  }

  clear() {
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
```

- In `src/components/WhiteboardTutorCanvas.tsx`:
  - Route incoming WebSocket drawing/highlight events through `VoicePacedBoardQueue` and call `queue.setAudioSpeaking(true/false)` from the audio playback state.
  - When `highlight_question_part` executes, find `targetText` inside the top Question Header DOM/canvas text and render a crisp animated neon `circle` (`ghera`), `underline`, or `highlight` badge directly over that substring in the Question Area.
  - Whenever any step or `highlight_element` executes, smoothly scroll (`scrollTo({ behavior: 'smooth' })`) the board container so the active pen stroke or `ghera` remains clearly centered on screen.
  - On user Barge-in (when student interrupts with a follow-up doubt), DO NOT clear the existing board; keep previous steps visible and point/circle the exact step being clarified.
