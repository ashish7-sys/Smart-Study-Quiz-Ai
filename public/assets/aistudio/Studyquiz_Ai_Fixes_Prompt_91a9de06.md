# StudyQuiz AI — 4 Verified Fixes (Prompt & Implementation Reference)

Fix all 4 verified issues cleanly without slowing down normal study prompts and without breaking our dark purple/navy UI:

## 1. FIX PERSONAL `AQ.` API KEY ROUTING, CORS PREFLIGHT & 50-QUESTION VVI QUIZ TIMEOUT (`server/aiClientFactory.ts`, `server.ts`, `src/utils/apiClient.ts`)

- Why Quiz Generation and Photo Chat showed `"Could not reach StudyQuiz AI server right now"` right after saving a personal `AQ.` key:
  - **(A)** CORS preflight (`OPTIONS`) on Render rejected the custom `x-user-gemini-key` header whenever `allowedHeaders` did not explicitly include `x-user-gemini-key`. Update `server.ts` CORS config to explicitly allow `['Content-Type', 'Authorization', 'x-user-gemini-key', 'X-Requested-With']` across all routes and `OPTIONS` preflight.
  - **(B)** Google's new `AQ.` authorization keys fail if sent via `?key=` query string—use the centralized `createGeminiClientForRequest(userKey)` in `server/aiClientFactory.ts` (code below) across ALL AI routes (`/api/ai-chat/stream`, `/api/chat`, `/api/study/generate-quiz`, `/api/smartboard/*`, `/api/tutor/*`, `/api/explain-question`, `/api/assistant/*`) so `AQ.` keys always send `x-goog-api-key` cleanly and automatically fall back to `process.env.GEMINI_API_KEY` if the personal key hits a transient error.
- Fix 50-question VVI Quiz generation (`POST /api/study/generate-quiz`): when `numQuestions > 20` (e.g., 50 questions), generate in parallel batches of 20 + 20 + 10 (with `thinkingConfig: { thinkingBudget: 0 }`) so it finishes in 5-8 seconds instead of hitting Render's 30s HTTP timeout.

## 2. FIX JEET MODE DIAGRAM CROPPING & RAW `$O_2$` / `$CO_2$` LATEX (`src/components/JeetInteractiveTutorModal.tsx` + `server/jeetTeacherEngine.ts`)

- Strip/render raw `$...$` LaTeX tokens (`$O_2$` -> `O₂`, `$CO_2$` -> `CO₂`, `$H_2$` -> `H₂`, `$N_2$` -> `N₂`, `$x^2$` -> `x²`) via `formatCleanMathText()` in `JeetInteractiveTutorModal.tsx` so options, steps, and narration never show ugly raw `$O_2$` dollar signs.
- Force `simulationSvg` in `server/jeetTeacherEngine.ts` and `JeetInteractiveTutorModal.tsx` to always render on a dark cosmic background (`#070518`, never white) with `viewBox="0 0 360 180"`, `width="100%"`, `height="auto"`, and `preserveAspectRatio="xMidYMid meet"` so diagrams are never cropped or white-boxed.

## 3. ZERO-OVERHEAD ON-DEMAND APP SELF-AWARENESS (`server/appSelfAwareness.ts` + AI Chat & Hinata Assistant)

- Do NOT attach app documentation to normal study prompts (keeps normal study responses 100% fast with zero extra tokens).
- Wire `buildOnDemandAppContext(userPrompt, hasPersonalKey, maskedKey)` from `server/appSelfAwareness.ts` (code below) into `server/geminiStream.ts`, `server/gemini.ts`, and `server/liveAssistant.ts`: it triggers ONLY when the user asks about the app, API keys, Play Store, updates/OTA, or features—telling the AI accurately:
  1. Whether the user is currently running on their **Personal Gemini API Key (`AQ.Ab8...`)** or the **App's Default Developer API Key**.
  2. That **StudyQuiz AI is NOT on Google Play Store**—it is a private institute app for Class 9–12 & JEE students distributed via signed APK & GitHub Releases / In-App OTA (`Settings -> Latest update`), featuring `Settings -> SECRETS` (BYOK API key with 60s view lock & biometric revoke), `Jeet Interactive AI Class`, `Classroom Smartboard`, `Hinata Device Assistant Pop-Up`, `Weak Bank`, and `Friend Challenge`.
- Verify `npm run build` and `tsc --noEmit` pass with ZERO errors.

---

## Reference Implementation Code

### FILE 1: `server/aiClientFactory.ts`

```ts
// ============================================================================
// FILE 1: server/aiClientFactory.ts
// ============================================================================
import { GoogleGenAI } from '@google/genai';

export function extractUserGeminiKey(headers: Record<string, any>): string {
  const raw = headers?.['x-user-gemini-key'] || headers?.['X-User-Gemini-Key'] || '';
  return String(Array.isArray(raw) ? raw[0] : raw).trim();
}

export function createGeminiClientForRequest(
  userApiKey?: string,
  options?: { apiVersion?: string }
): { ai: GoogleGenAI; isPersonalKey: boolean } {
  const cleanUserKey = (userApiKey || '').trim();
  const activeKey = cleanUserKey || process.env.GEMINI_API_KEY || '';
  const isPersonalKey = Boolean(cleanUserKey);

  // For new AQ. authorization keys, pass custom fetch that ensures x-goog-api-key header
  // is sent cleanly without ?key= query parameter rejection
  const isAqKey = activeKey.startsWith('AQ.');
  const customFetch: typeof fetch | undefined = isAqKey
    ? async (input, init) => {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const urlObj = new URL(rawUrl);
        urlObj.searchParams.delete('key');
        const nextHeaders = new Headers(init?.headers || {});
        nextHeaders.set('x-goog-api-key', activeKey);
        nextHeaders.delete('authorization');
        return fetch(urlObj.toString(), { ...init, headers: nextHeaders });
      }
    : undefined;

  const ai = new GoogleGenAI({
    apiKey: activeKey,
    ...(options?.apiVersion ? { apiVersion: options.apiVersion } : {}),
    ...(customFetch ? { httpOptions: { fetch: customFetch as any } } : {}),
  });

  return { ai, isPersonalKey };
}
```

### FILE 2: `server/appSelfAwareness.ts`

```ts
// ============================================================================
// FILE 2: server/appSelfAwareness.ts
// ============================================================================
const APP_QUERY_REGEX =
  /\b(app|studyquiz|api\s*key|gemini\s*key|developer\s*key|personal\s*key|play\s*store|google\s*play|update|ota|apk|secret|secrets|jeet\s*mode|smartboard|whiteboard|hinata|pop\s*up|popup|feature|features|kaise\s*kaam|kaun\s*sa\s*api|kaunsi\s*api)\b/i;

export function buildOnDemandAppContext(params: {
  userText: string;
  isPersonalKey: boolean;
  maskedPersonalKey?: string;
}): string {
  const text = (params.userText || '').trim();
  if (!text || !APP_QUERY_REGEX.test(text)) {
    // Zero extra tokens for normal study questions!
    return '';
  }

  const keyStatus = params.isPersonalKey
    ? `ACTIVE API SOURCE: The user is currently running on THEIR OWN PERSONAL Gemini API Key (${params.maskedPersonalKey || 'Personal Key'}) configured in Settings -> SECRETS.`
    : `ACTIVE API SOURCE: The user is currently running on the App's SHARED DEFAULT Developer API Key (they have not added a personal key in Settings -> SECRETS yet).`;

  return `
[VERIFIED STUDYQUIZ AI LIVE CONTEXT — ONLY USE WHEN ANSWERING APP/SYSTEM QUESTIONS]
- ${keyStatus}
- DISTRIBUTION & UPDATES: StudyQuiz AI is NOT published on Google Play Store. It is distributed directly to institute & board students as a signed Android APK via GitHub Releases with built-in In-App OTA Web-Bundle updates (checkable at the bottom of Settings -> "Latest update"). Never tell the user to update from Google Play Store.
- KEY APP FEATURES:
  1. Settings -> SECRETS: Optional Bring-Your-Own-Key (BYOK) supporting Google AI Studio's new "AQ." keys and legacy "AIza" keys, with 60-second reveal lock, biometric/device-lock revoke protection, and device-only privacy.
  2. Jeet Mode (Live AI Class): Multi-scene voice-narrated teaching with dark-theme SVG diagrams, mid-lesson comprehension MCQs, and anytime barge-in doubt clearing.
  3. Classroom Smartboard & Hinata Device Assistant Pop-Up: System-wide floating assistant over any app/PDF/YouTube video.
  4. CBT Quiz Engine, 5-Year PYQ VVI Predictor, Weak Bank, Flashcards, and Friend Challenge.
`;
}
```

### FILE 3: `src/utils/formatCleanMathText.ts` (Fixes raw `$O_2$`, `$CO_2$`, `$x^2$`)

```ts
// ============================================================================
// FILE 3: src/utils/formatCleanMathText.ts (Fixes raw $O_2$, $CO_2$, $x^2$)
// ============================================================================
const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

export function formatCleanMathText(input: string): string {
  if (!input) return '';
  return input
    // Strip $...$ or $$...$$ wrappers
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\n]+?)\$/g, '$1')
    // Convert _{12} or _2 to Unicode subscripts (e.g., O_2 -> O₂, CO_2 -> CO₂)
    .replace(/_\{([0-9+-]+)\}/g, (_, grp) =>
      grp
        .split('')
        .map((c: string) => SUBSCRIPT_MAP[c] || c)
        .join('')
    )
    .replace(/_([0-9+-])/g, (_, ch) => SUBSCRIPT_MAP[ch] || ch)
    // Convert ^{2} or ^2 to Unicode superscripts (e.g., x^2 -> x²)
    .replace(/\^\{([0-9+-]+)\}/g, (_, grp) =>
      grp
        .split('')
        .map((c: string) => SUPERSCRIPT_MAP[c] || c)
        .join('')
    )
    .replace(/\^([0-9+-])/g, (_, ch) => SUPERSCRIPT_MAP[ch] || ch)
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\rightarrow|\\to/g, '→')
    .trim();
}
```

### FILE 4: CORS & SVG Normalization Snippets to Wire in `server.ts` & Jeet Modal

```tsx
// ============================================================================
// FILE 4: CORS & SVG Normalization Snippets to Wire in server.ts & Jeet Modal
// ============================================================================
// 1. In server.ts (register BEFORE all /api/* routes):
app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-user-gemini-key', 'X-Requested-With'],
}));
app.options('*', cors());
app.use(express.json({ limit: '50mb' }));

// 2. In JeetInteractiveTutorModal.tsx SVG wrapper:
// Force dark background & responsive viewBox scaling so diagrams never crop or show white boxes:
<div
  className="w-full rounded-xl bg-[#070518] border border-cyan-400/20 p-3 flex items-center justify-center overflow-hidden [&_svg]:w-full [&_svg]:max-h-48 [&_svg]:h-auto [&_svg]:bg-[#070518]"
  dangerouslySetInnerHTML={{ __html: currentScene.simulationSvg }}
/>
// And wrap scene title, boardSteps, comprehensionCheck.question, and options with formatCleanMathText(...)!
```
