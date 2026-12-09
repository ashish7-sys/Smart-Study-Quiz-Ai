# StudyQuiz AI — Master Fix Pack (Floating Orb, Unbiased AI Verification, Rich Colors/Glow, Empty Quizzes & Shared Badge)

> **Unified Master File (100% TypeScript + Android Native Badge Snippet):** Combines ALL fixes from both requests into one clean, ready-to-paste AI Studio prompt + reference code package:
> 1. **Floating Orb Auto-Retry & Instant 1-Tap Retry** (fixes stuck `"waiting for connection"` banner).
> 2. **Floating Orb Top-Right Badge -> Quiz Question Count** (shows total extracted quiz questions, NOT slides sent).
> 3. **Unbiased Independent Fact-Checking** in `Full Explain`, `Ask Specific Doubt`, AND Device Assistant Pop-Up (never forces/defends a wrong answer; Answer-First top highlight for Device Assistant).
> 4. **Rich Dynamic Color + Glow Engine & Zero Raw HTML Tags** (`RichAiText.tsx` + `RICH_FORMATTING_DIRECTIVE`: green, blue, red, purple, orange, neon, black, white, highlighted, bold + glowing variants of every color; auto-renders stray `<mark>`, `<u>`, `<b>`).
> 5. **Hide `0 Qs` Empty Quizzes + 5-Minute Auto-Delete Cleanup** (invisible to users while empty; auto-deleted after 5 minutes if still `0 Qs`).
> 6. **Fix Fake `"Shared with Others"` Badge** (shown ONLY when `isShared && questions.length >= 50` — real published quizzes only).

---

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

Paste or attach this entire file in Google AI Studio:

```text
Apply this unified 6-part fix pack cleanly across StudyQuiz AI (100% TypeScript + Android FloatingOverlayService badge update) without breaking existing working features.

Flexible Integration Rules:
- Automatically locate the matching files in this repo (`src/App.tsx`, `src/components/FloatingQuestionFinder.tsx`, `android-native/FloatingOverlayService.java`, `server/gemini.ts`, `src/components/QuizResultAnalysis.tsx`, `src/components/RichAiText.tsx`, `src/components/MyQuizzesView.tsx`, and Device Assistant / Hinata prompt builders) and adapt all imports, types, and state names to match the live codebase.

Apply all 6 fixes cleanly:

1. Floating Orb "Waiting for connection" Auto-Retry & Instant 1-Tap Retry (`src/App.tsx`, `src/components/FloatingQuestionFinder.tsx`):
- Add an automatic exponential-backoff retry loop (`3s -> 6s -> 12s -> 20s`, capped at `20s`) whenever `pendingNativeFrames.length > 0`, plus immediate retry on `window` `online`, `focus`, and `visibilitychange` events.
- Upgrade `drainNativePendingFrames(forceManual?: boolean)` to merge BOTH native disk frames and in-memory `pendingNativeFrames`, clear any stale queue/backoff lock immediately on 1 tap of `Retry Now`, and show `isRetryingPendingSlides` feedback (`"Retrying..."` / `"extracting now..."`) instead of falsely saying `"waiting for connection"` when internet is ON.

2. Floating Orb Top-Right Badge = Total Quiz Questions (NOT Slides Sent):
- On both the Android floating orb (`android-native/FloatingOverlayService.java`) and web floating orb (`FloatingQuestionFinder.tsx`), display the active quiz's **total extracted questions count** (`extractedCount` / `activeQuizQuestionCount`) in the top-right badge — NOT `capturedCount` (slides sent to AI).

3. Unbiased Independent Fact-Checking (`Full Explain`, `Ask Specific Doubt`) & Answer-First Device Assistant Pop-Up (`server/gemini.ts`, `QuizResultAnalysis.tsx`):
- NEVER force `Full Explain` or `Ask Specific Doubt` to defend `correctIndex`. Pass `Question`, `Options (A–D)`, `Subject/Class/Board`, and `Student Selected Option`, and pass the app's stored key ONLY as an unverified hint labeled `"DO NOT assume right — verify independently from NCERT/BSEB textbooks and correct openly if wrong"`.
- Emit `[[VERIFIED_OPTION:A|B|C|D]]` on line 1 (stripped before display) so `explainQuestionFullWithRouter` returns `verifiedCorrectIndex` and `keyDisagreesWithApp`, and show an Amber/Emerald "Answer Key Correction" badge in `QuizResultAnalysis.tsx` whenever the AI detects a wrong quiz key.
- For the Device Assistant / Hinata Pop-Up (`Select from Screen` / screenshot doubt): ALWAYS lead at the VERY TOP with a highlighted direct verdict (`=={{glow-green:इस प्रश्न का सही उत्तर विकल्प [X] ([Option]) है।}}==`), immediately flag if the screenshot's marked answer is wrong (`{{glow-red:स्क्रीनशॉट में गलत उत्तर को सही बताया गया है।}}`), and THEN explain cleanly below.

4. Dynamic Multi-Color & Glow Text Engine + Zero Raw HTML Tags (`src/components/RichAiText.tsx`, `server/gemini.ts`):
- Normalize any stray HTML tags (`<mark>`, `<u>`, `<b>`, `<strong>`, `<br>`) into native styled tokens so raw tags NEVER appear on screen.
- Upgrade `SEMANTIC_STYLE_MAP` and `RICH_FORMATTING_DIRECTIVE` so the AI can intelligently choose semantic colors (`green`, `blue`, `cyan`, `red`, `pink`, `purple`, `orange`, `gold`, `neon`, `white`, `black`, `bold`, `highlight`, `formula`, `quote`) AND glowing variants of every color (`glow-green`, `glow-blue`, `glow-cyan`, `glow-red`, `glow-pink`, `glow-purple`, `glow-orange`, `glow-gold`, `glow-neon`, `glow-white`) to make key answers, traps, formulas, and concepts pop cleanly without clutter.

5. Hide 0-Question Quizzes from Users + 5-Minute Auto-Delete Cleanup (`src/components/MyQuizzesView.tsx`, `src/App.tsx`):
- Filter out `quiz.questions.length === 0` quizzes from the user-facing `My Quizzes` list so users NEVER see empty `0 Qs` quizzes (they automatically appear as soon as questions are added).
- Add an automatic cleanup check in `src/App.tsx` (every 60s + on mount): if any `0 Qs` quiz is older than **5 minutes** (`5 * 60 * 1000` ms) and has no active pending extraction, automatically delete it from state, local offline storage, and backend/cloud.

6. Eliminate Fake "Shared with Others" Badge (`src/components/MyQuizzesView.tsx`):
- Show `"Shared with Others"` ONLY when `quiz.isShared && quiz.questions.length >= 50` (matching the real 50+ question publishing rule in `firestoreSync.ts`). For `< 50` questions, show `"Private"` (or `"Auto-shares at 50+ Qs"` if sharing toggle is on), NEVER `"Shared with Others"`.

Run TypeScript typecheck after integrating and fix any import or type mismatches.
```

---

## 2. Module 1 — Floating Orb Auto-Retry & Instant 1-Tap Drain (`src/App.tsx` + `FloatingQuestionFinder.tsx`)

```typescript
// Inside src/App.tsx (near `pendingNativeFrames` state):
const pendingNativeFramesRef = useRef<NativeCapturedFrame[]>([]);
const retryAttemptCountRef = useRef<number>(0);
const retryTimerRef = useRef<number | null>(null);
const [isRetryingPendingSlides, setIsRetryingPendingSlides] = useState(false);

useEffect(() => {
  pendingNativeFramesRef.current = pendingNativeFrames;
  if (pendingNativeFrames.length === 0) {
    retryAttemptCountRef.current = 0;
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }
}, [pendingNativeFrames]);

const drainNativePendingFrames = useCallback(
  async (forceManual = false) => {
    if (forceManual) {
      retryAttemptCountRef.current = 0;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setCaptureError(null);
    }

    const mergedMap = new Map<string, NativeCapturedFrame>();
    for (const f of pendingNativeFramesRef.current) {
      if (f?.frameId && f?.base64) mergedMap.set(f.frameId, f);
    }

    if (isNativeAndroidOverlayAvailable()) {
      try {
        const diskFrames = await nativeFloatingOverlay.getPendingFrames();
        for (const f of diskFrames) {
          if (f?.frameId && f?.base64) mergedMap.set(f.frameId, f);
        }
      } catch {
        // Fallback to in-memory frames
      }
    }

    const framesToProcess = Array.from(mergedMap.values());
    setPendingNativeFrames(framesToProcess);
    if (framesToProcess.length === 0) return;

    // On manual 1-tap retry, clear any stale stuck queue flag immediately
    if (forceManual && nativeFrameQueueRef.current.length === 0) {
      isDrainingNativeQueueRef.current = false;
      processingNativeFrameIdsRef.current.clear();
    }

    setIsRetryingPendingSlides(true);
    try {
      for (const frame of framesToProcess) {
        enqueueNativeCapturedFrame(frame);
      }
      const waitStart = Date.now();
      while (isDrainingNativeQueueRef.current && Date.now() - waitStart < 25_000) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      setIsRetryingPendingSlides(false);
    }
  },
  [enqueueNativeCapturedFrame]
);

// Automatic background exponential-backoff retry (3s -> 6s -> 12s -> 20s) + instant online recovery
useEffect(() => {
  if (pendingNativeFrames.length === 0) return;

  const scheduleNextAutoRetry = () => {
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const attempt = retryAttemptCountRef.current;
    const delayMs = Math.min(20_000, 3_000 * Math.pow(2, Math.min(attempt, 3)));
    retryTimerRef.current = window.setTimeout(() => {
      retryAttemptCountRef.current += 1;
      void drainNativePendingFrames(false);
    }, delayMs);
  };

  scheduleNextAutoRetry();

  const handleBackOnline = () => {
    retryAttemptCountRef.current = 0;
    void drainNativePendingFrames(true);
  };

  window.addEventListener('online', handleBackOnline);
  return () => {
    window.removeEventListener('online', handleBackOnline);
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };
}, [pendingNativeFrames.length, drainNativePendingFrames]);
```

---

## 3. Module 2 — Floating Orb Top-Right Badge = Quiz Question Count

### 3A. Android Native Orb (`android-native/FloatingOverlayService.java`)
Ensure `orbView.setBadgeCount(...)` ALWAYS receives `activeQuizQuestionCount` (total saved quiz questions) instead of `capturedCount` (slides sent):

```java
// Whenever active quiz context is updated or questions are added to the quiz:
private int activeQuizQuestionCount = 0;

private void updateOrbQuestionBadge(int totalQuestionsInQuiz, boolean pulseGreen) {
    this.activeQuizQuestionCount = Math.max(0, totalQuestionsInQuiz);
    mainHandler.post(() -> {
        if (orbView != null) {
            orbView.setBadgeCount(this.activeQuizQuestionCount, pulseGreen);
        }
    });
}
// IMPORTANT: Remove any call that passes `capturedCount` into `orbView.setBadgeCount(...)`!
// Only call `updateOrbQuestionBadge(parsedQuizQuestionCount, true)` when quiz questions are extracted/synced.
```

### 3B. Web/In-App Floating Orb (`src/components/FloatingQuestionFinder.tsx`)
Render `extractedCount` (total quiz questions created) in the orb's top-right badge — NOT `capturedCount` (slides sent).

---

## 4. Module 3 — Unbiased Independent Fact-Check & Answer-First Device Assistant (`server/gemini.ts` + `QuizResultAnalysis.tsx`)

### 4A. Unbiased `explainQuestionFullWithRouter` & `explainQuestionDoubtWithGemini` (`server/gemini.ts`)

```typescript
export interface FullExplainResult {
  explanation: string;
  verifiedCorrectIndex: number | null;
  keyDisagreesWithApp: boolean;
  modelUsed: string;
  modelLabel: string;
  poolUsed: ModelPoolId;
  attemptedModels: string[];
}

function parseVerifiedOptionTag(rawText: string): {
  cleanedText: string;
  verifiedCorrectIndex: number | null;
} {
  const letters = ['A', 'B', 'C', 'D'];
  const match = rawText.match(/^\s*\[\[VERIFIED_OPTION:\s*([ABCD])\]\]\s*/i);
  if (!match) return { cleanedText: rawText.trim(), verifiedCorrectIndex: null };
  const idx = letters.indexOf(match[1].toUpperCase());
  return {
    cleanedText: rawText.slice(match[0].length).trim(),
    verifiedCorrectIndex: idx >= 0 ? idx : null,
  };
}

// System Instruction for Full Explain & Ask Specific Doubt (ZERO forced answer defense):
const unbiasedExplainSystemInstruction = [
  'You are an honest, expert Indian Board (BSEB / NCERT / CBSE) & Competitive Exam teacher.',
  buildStudentAcademicContext(input.studentClass),
  RICH_FORMATTING_DIRECTIVE,
  'CRITICAL ANTI-BIAS & INDEPENDENT FACT-CHECKING RULE:',
  '1. NEVER blindly trust or forcefully defend any pre-marked answer key. Independently verify the TRUE factually correct option from official NCERT / Bihar Board (BSEB) textbooks.',
  '2. If the app’s unverified stored answer key is WRONG, openly state at the top: =={{glow-red:⚠️ Answer Key सुधार: ऐप की उत्तर कुंजी गलत है। वास्तविक सही उत्तर विकल्प [X] है।}}== — NEVER make excuses to defend a wrong option!',
  '3. Put ONLY `[[VERIFIED_OPTION:X]]` (X = A, B, C, or D) on line 1, then write the explanation starting on line 2.',
  '4. Always respond in the exact same language as the question / student doubt.',
].join('\n');

// Prompt for Device Assistant / Hinata Pop-Up ("Select from Screen" / Screenshot Question):
export const DEVICE_ASSISTANT_ANSWER_FIRST_RULE = `
ANSWER-FIRST POP-UP FORMAT (FOR SCREENSHOT / MCQ QUESTIONS):
1. VERY FIRST LINE (Highlighted Verdict): Immediately state the verified correct answer at the top — e.g.:
   =={{glow-green:इस प्रश्न का सही उत्तर विकल्प B (मदन) है।}}==
2. If the screenshot shows a WRONG answer marked as correct, immediately add on line 2:
   {{glow-red:⚠️ स्क्रीनशॉट में गलत उत्तर को सही बताया गया है।}}
3. THEN give a crisp, well-spaced, color-highlighted explanation (Book/Chapter/Author if literary, why the right option is right, why key distractors are wrong, and a 1-line exam tip).
4. NEVER output raw HTML tags like <mark>, <u>, <b>, or <span>. Use ONLY the allowed {{color:text}} / {{glow-color:text}} / ==highlight== / __underline__ / **bold** tokens!
`;
```

### 4B. Answer-Key Correction Badge (`src/components/QuizResultAnalysis.tsx`)
```tsx
{cachedFull?.keyDisagreesWithApp && typeof cachedFull.verifiedCorrectIndex === 'number' && (
  <div className="mb-2.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200">
    ⚠️ Independent Fact-Check: The true correct answer is{' '}
    <span className="font-bold text-emerald-300">
      Option {['A', 'B', 'C', 'D'][cachedFull.verifiedCorrectIndex]}
    </span>{' '}
    (the quiz answer key may have an error).
  </div>
)}
```

---

## 5. Module 4 — Rich Multi-Color + Glow Formatting Engine (`src/components/RichAiText.tsx` & `server/gemini.ts`)

### 5A. Expanded `SEMANTIC_STYLE_MAP` + Raw HTML Normalizer (`src/components/RichAiText.tsx`)

```typescript
/**
 * Converts stray raw HTML formatting tags (<mark>, <u>, <b>, <strong>, <br>)
 * into safe native RichAiText tokens so raw tags NEVER appear on screen.
 */
export function normalizeStrayHtmlFormatting(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, '==$1==')
    .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '__$1__')
    .replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:span|font|div|p)\b[^>]*>/gi, '');
}

/**
 * Full semantic color + glowing color allowlist (100% pure React classes, zero dangerouslySetInnerHTML).
 */
export const SEMANTIC_STYLE_MAP: Record<string, string> = {
  // Standard crisp colors
  green: 'font-display font-bold text-emerald-700 dark:text-emerald-400 tracking-tight',
  emerald: 'font-display font-bold text-emerald-700 dark:text-emerald-400 tracking-tight',
  blue: 'font-display font-bold text-blue-700 dark:text-sky-400 tracking-tight',
  cyan: 'font-display font-bold text-cyan-700 dark:text-cyan-300 tracking-tight',
  red: 'font-display font-bold text-red-700 dark:text-rose-400 tracking-tight',
  pink: 'font-display font-bold text-pink-700 dark:text-pink-400 tracking-tight',
  rose: 'font-display font-bold text-rose-700 dark:text-rose-400 tracking-tight',
  purple: 'font-display font-bold text-purple-700 dark:text-fuchsia-400 tracking-tight',
  violet: 'font-display font-bold text-violet-700 dark:text-violet-300 tracking-tight',
  orange: 'font-display font-bold text-orange-600 dark:text-orange-400 tracking-tight',
  amber: 'font-display font-bold text-amber-700 dark:text-amber-300 tracking-tight',
  gold: 'font-display font-bold text-amber-600 dark:text-yellow-300 tracking-tight',
  neon: 'font-display font-extrabold text-lime-600 dark:text-lime-300 tracking-tight',
  white: 'font-display font-bold text-slate-900 dark:text-white tracking-tight',
  black: 'font-display font-extrabold text-black dark:text-slate-100 bg-slate-200/80 dark:bg-slate-800/90 px-1 rounded',
  bold: 'font-display font-extrabold text-slate-950 dark:text-white',
  highlight:
    'rounded-md bg-amber-300/45 px-1.5 py-0.5 font-bold text-slate-950 ring-1 ring-amber-400/50 dark:bg-amber-400/25 dark:text-amber-100',

  // Glowing variants (every core color with soft neon text glow)
  'glow-green':
    'font-display font-extrabold text-emerald-600 dark:text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.75)]',
  'glow-blue':
    'font-display font-extrabold text-blue-600 dark:text-sky-300 drop-shadow-[0_0_8px_rgba(56,189,248,0.75)]',
  'glow-cyan':
    'font-display font-extrabold text-cyan-600 dark:text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.8)]',
  'glow-red':
    'font-display font-extrabold text-red-600 dark:text-rose-400 drop-shadow-[0_0_8px_rgba(251,113,133,0.8)]',
  'glow-pink':
    'font-display font-extrabold text-pink-600 dark:text-pink-300 drop-shadow-[0_0_8px_rgba(244,114,182,0.8)]',
  'glow-purple':
    'font-display font-extrabold text-purple-600 dark:text-fuchsia-300 drop-shadow-[0_0_8px_rgba(217,70,239,0.8)]',
  'glow-orange':
    'font-display font-extrabold text-orange-600 dark:text-orange-300 drop-shadow-[0_0_8px_rgba(251,146,60,0.8)]',
  'glow-gold':
    'font-display font-extrabold text-amber-600 dark:text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.8)]',
  'glow-neon':
    'font-display font-extrabold text-lime-600 dark:text-lime-300 drop-shadow-[0_0_10px_rgba(163,230,53,0.85)]',
  'glow-white':
    'font-display font-extrabold text-slate-900 dark:text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.8)]',

  // Formula & Quote
  formula:
    'inline-block rounded-md border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[0.92em] font-semibold text-cyan-800 dark:border-cyan-400/35 dark:bg-cyan-500/15 dark:text-cyan-200',
  quote:
    'font-serif italic font-semibold text-indigo-800 dark:text-amber-200/95 tracking-normal',
};

// IMPORTANT: Update tokenRegex in parseInlineNodes() to accept hyphenated keys (`glow-green`, etc.):
// /\{\{([a-zA-Z-]+):([^}]+)\}\}|.../g
// And update stripRichAiMarkup() to also unwrap /\{\{([a-zA-Z-]+):([\s\S]*?)\}\}/g -> '$2'
// after calling normalizeStrayHtmlFormatting(raw).
```

### 5B. Updated `RICH_FORMATTING_DIRECTIVE` (`server/gemini.ts`)
Tell the AI to decide smartly which color or glow fits each concept (never spam colors on every word, never emit raw HTML):
- `{{green:...}}` / `{{glow-green:...}}` -> Final verified correct answer / right conclusion
- `{{red:...}}` / `{{glow-red:...}}` -> Wrong option warnings, exam traps, answer-key error alerts
- `{{blue:...}}` / `{{cyan:...}}` / `{{glow-cyan:...}}` -> Key scientific terms, definitions, formulas
- `{{orange:...}}` / `{{gold:...}}` / `{{glow-gold:...}}` -> Important names, dates, rules, marks boosters
- `{{purple:...}}` / `{{glow-purple:...}}` -> Chapter/book/author names & mnemonics
- `{{neon:...}}` / `{{glow-neon:...}}` -> Ultra-high-priority exam takeaways
- `==...==` (highlight), `__...__` (underline), `**...**` (bold), `{{formula:...}}`, `{{quote:...}}`.

---

## 6. Module 5 — Hide `0 Qs` Empty Quizzes, 5-Min Auto-Delete & Fix Fake `"Shared with Others"` Badge

### 6A. Hide Empty `0 Qs` Quizzes & Show ONLY Real Shared Badges (`src/components/MyQuizzesView.tsx`)

```typescript
const MIN_REAL_SHARE_QUESTIONS = 50;

// 1. Hide 0-question quizzes from user-visible lists (they appear automatically once questions > 0):
const visibleQuizzes = useMemo(
  () => quizzes.filter((q) => Array.isArray(q.questions) && q.questions.length > 0),
  [quizzes]
);

// 2. Replace the fake `quiz.isShared ? 'Shared with Others' : 'Private'` badge (around line 535):
const isActuallySharedWithOthers = Boolean(
  quiz.isShared && quiz.questions.length >= MIN_REAL_SHARE_QUESTIONS
);

<span className={isActuallySharedWithOthers ? 'text-cyan-600 dark:text-cyan-300 font-semibold' : 'text-slate-400'}>
  {isActuallySharedWithOthers ? 'Shared with Others' : 'Private'}
</span>
```

### 6B. 5-Minute Stale `0 Qs` Quiz Auto-Delete Sweep (`src/App.tsx`)

```typescript
const EMPTY_QUIZ_TTL_MS = 5 * 60 * 1000; // 5 minutes

useEffect(() => {
  const cleanupStaleEmptyQuizzes = () => {
    const now = Date.now();
    const hasPendingExtraction =
      isCapturingScreen || pendingNativeFramesRef.current.length > 0 || isDrainingNativeQueueRef.current;

    const staleIds = quizzesRef.current
      .filter((q) => {
        if (q.isCommunity || q.isWeakPractice) return false;
        if (Array.isArray(q.questions) && q.questions.length > 0) return false;
        // Keep the active live-capture target quiz alive while capture/extraction is actively running
        if (hasPendingExtraction && q.id === captureTargetQuizIdRef.current) return false;
        const createdMs = Date.parse(q.createdAt || q.updatedAt || '');
        if (!Number.isFinite(createdMs)) return true;
        return now - createdMs >= EMPTY_QUIZ_TTL_MS;
      })
      .map((q) => q.id);

    if (staleIds.length === 0) return;

    const staleSet = new Set(staleIds);
    setQuizzes((prev) => prev.filter((q) => !staleSet.has(q.id)));
    for (const id of staleIds) {
      localOfflineStore.deleteQuiz?.(id);
      void api.deleteQuiz(id).catch(() => {});
    }
  };

  cleanupStaleEmptyQuizzes();
  const interval = window.setInterval(cleanupStaleEmptyQuizzes, 60_000);
  return () => window.clearInterval(interval);
}, [isCapturingScreen]);
```
