# StudyQuiz AI — 5 Production Fixes (Ready-to-Paste Implementation Guide)

Apply all 5 production fixes below strictly without changing our existing dark purple/navy UI theme or layout. Ready-to-use TypeScript & Android helper code is provided below—integrate it cleanly into the specified files:

---

## 1. BYPASS LOGIN GATE IN ANDROID DEVICE ASSISTANT POP-UP
**Files:** `src/App.tsx`, `src/components/HinataLiveAssistant.tsx`, `android-native/HinataAssistActivity.java`

- NEVER render the `StudyQuiz AI` Sign-In / Login screen when launched inside the Android Device Assistant Pop-Up (`HinataAssistActivity` / overlay mode / `?assistant=1` or `isAssistantMode()`).
- In `src/App.tsx`, detect assistant pop-up mode BEFORE any Firebase Auth gate renders and bypass the Login screen completely so `Select from Screen`, `Talk Live`, `AI Smartboard`, and `Ask` work immediately without asking to sign in again.
- Use this exact helper in `src/utils/assistantMode.ts` (and call it in `App.tsx` & `HinataLiveAssistant.tsx`) to detect assistant mode and read any synced auth token silently:

### `src/utils/assistantMode.ts`
```ts
export function isDeviceAssistantPopup(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return (
    params.get('assistant') === '1' ||
    params.get('overlay') === '1' ||
    window.location.pathname.includes('/assistant') ||
    Boolean((window as any).__HINATA_ASSISTANT_MODE__)
  );
}

export function getSyncedAssistantAuthToken(): string | null {
  try {
    return (
      localStorage.getItem('studyquiz_synced_id_token') ||
      (window as any).AndroidAssistantBridge?.getAuthToken?.() ||
      null
    );
  } catch {
    return null;
  }
}
```

- In `android-native/HinataAssistActivity.java`, ensure the WebView loads the assistant route (`?assistant=1`) and exposes `@JavascriptInterface public String getAuthToken()` reading from Android `SharedPreferences("StudyQuizAuth", MODE_PRIVATE)` so login state is shared silently whenever available without blocking guest usage.

---

## 2. CENTRALIZED LIVE API ONE-SHOT HELPER (UNLIMITED RPM)
**Create/Update:** `server/liveOneShotHelper.ts`

Create `server/liveOneShotHelper.ts` with this exact TypeScript implementation. It uses our Unlimited-RPM Live API models (`gemini-2.5-flash-native-audio-preview-12-2025` [1M TPM] -> `gemini-3.8-live` -> `gemini-4-live` -> `gemini-3.1-flash-live-preview`), strictly sets `responseModalities: [Modality.AUDIO]` (preventing WebSocket 1007 disconnects), extracts verified JSON via Function Calling, and immediately closes (`close()`) the socket once data arrives:

### `server/liveOneShotHelper.ts`
```ts
import { GoogleGenAI, Type, Modality, FunctionDeclaration } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

// Ordered by TPM capacity (1M TPM first for heavy images/JSON, then 65K TPM models)
export const LIVE_ONE_SHOT_MODELS = [
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-3.8-live',
  'gemini-4-live',
  'gemini-3.1-flash-live-preview',
] as const;

export const LIVE_TUTOR_VOICE_MODELS = [
  'gemini-4-live',
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-preview-12-2025',
] as const;

interface LiveToolCallOptions {
  systemInstruction: string;
  userPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  toolDeclaration: FunctionDeclaration;
  models?: readonly string[];
  timeoutMs?: number;
}

export async function runLiveOneShotTool<T = any>(opts: LiveToolCallOptions): Promise<T> {
  const models = opts.models ?? LIVE_ONE_SHOT_MODELS;
  const timeoutMs = opts.timeoutMs ?? 12000;
  let lastError: unknown = null;

  for (const model of models) {
    try {
      const result = await new Promise<T>((resolve, reject) => {
        let settled = false;
        let sessionRef: any = null;

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { sessionRef?.close?.(); } catch {}
            reject(new Error(`Timeout on ${model}`));
          }
        }, timeoutMs);

        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { sessionRef?.close?.(); } catch {}
          fn();
        };

        ai.live.connect({
          model,
          config: {
            // CRITICAL: Never pass "TEXT" here or Google Live API drops with WebSocket 1007
            responseModalities: [Modality.AUDIO],
            systemInstruction: { parts: [{ text: opts.systemInstruction }] },
            tools: [{ functionDeclarations: [opts.toolDeclaration] }],
          },
          callbacks: {
            onopen: () => {},
            onmessage: (msg: any) => {
              const calls = msg?.toolCall?.functionCalls;
              if (Array.isArray(calls) && calls.length > 0) {
                const args = calls[0].args as T;
                finish(() => resolve(args));
              }
            },
            onerror: (err: any) => finish(() => reject(err)),
            onclose: (ev: any) => {
              if (!settled) {
                finish(() => reject(new Error(`Socket closed (${ev?.code ?? 'unknown'}) on ${model}`)));
              }
            },
          },
        }).then((session) => {
          sessionRef = session;
          const parts: any[] = [{ text: opts.userPrompt }];
          if (opts.imageBase64) {
            parts.push({
              inlineData: {
                mimeType: opts.imageMimeType || 'image/jpeg',
                data: opts.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
              },
            });
          }
          session.sendClientContent({
            turns: [{ role: 'user', parts }],
            turnComplete: true,
          });
        }).catch((err) => finish(() => reject(err)));
      });

      return result;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error('All Live one-shot models failed');
}

export async function generateSmartboardStepsAndSolution(params: {
  question: string;
  imageBase64?: string;
  imageMimeType?: string;
  language?: string;
}) {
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

  return runLiveOneShotTool({
    systemInstruction:
      'You are an unbiased Indian Board Exam (CBSE/Bihar Board) expert teacher. Silently verify every math calculation and concept twice so there is ZERO mistake. Immediately call `submit_verified_solution` with accurate steps and full written solution. Do NOT speak long audio.',
    userPrompt: `Language: ${params.language || 'Hinglish'}.\nQuestion: ${params.question}\nVerify carefully and call submit_verified_solution immediately.`,
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType,
    toolDeclaration: declaration,
  });
}

export async function extractQuestionsViaLiveVision(params: {
  imageBase64: string;
  imageMimeType?: string;
  instruction?: string;
}) {
  const declaration: FunctionDeclaration = {
    name: 'submit_extracted_questions',
    description: 'Return clean extracted question text and MCQ options from the image.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        extractedText: { type: Type.STRING },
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
      required: ['extractedText', 'questions'],
    },
  };

  return runLiveOneShotTool({
    systemInstruction:
      'Extract exact text, equations, and questions from the image accurately. Immediately call `submit_extracted_questions`.',
    userPrompt: params.instruction || 'Extract the exact question(s) visible in this image.',
    imageBase64: params.imageBase64,
    imageMimeType: params.imageMimeType,
    toolDeclaration: declaration,
  });
}
```

---

## 3. WIRE SMARTBOARD (`Live Solution` + `Steps` + `Solution`) PROPERLY
**Files:** `server/whiteboardLiveTutor.ts`, `server.ts`, `src/components/WhiteboardTutorModal.tsx`, `src/components/EmbeddedSmartboardOverlayHost.tsx`

- In `server/whiteboardLiveTutor.ts`:
  - Import and use `LIVE_TUTOR_VOICE_MODELS` (`gemini-4-live` -> `gemini-3.8-live` -> `gemini-3.8-live-extended-thinking` -> `gemini-3.1-flash-live-preview` -> `gemini-2.5-flash-native-audio-preview-12-2025`).
  - Strictly set `responseModalities: [Modality.AUDIO]` (never `TEXT`) and `outputAudioTranscription: {}` so `Live connection interrupted (1007)` does not happen.
- In `server.ts`, add `POST /api/smartboard/steps-solution` calling `generateSmartboardStepsAndSolution` from `server/liveOneShotHelper.ts` (with silent fallback to `gemini-3.5-flash-lite` if all Live models fail).
- In `WhiteboardTutorModal.tsx` & `EmbeddedSmartboardOverlayHost.tsx`:
  - When Smartboard opens, start Live Solution WebSocket immediately AND fire `POST /api/smartboard/steps-solution` after a `350ms` stagger (prevents concurrent socket collision).
  - Never leave `Steps` or `Solution` stuck on `"preparing..."` if the Live voice WebSocket drops; `Steps` and `Solution` must render independently as soon as `/api/smartboard/steps-solution` returns.

---

## 4. CLIENT IMAGE COMPRESSION + LIVE VISION EXTRACTION
**Files:** `src/utils/imageCompress.ts`, `server/liveVisionExtractor.ts`

- Create `src/utils/imageCompress.ts` and use it before sending any photo/screenshot in Smartboard, Screen-Ask, or Floating Question Finder so payloads stay tiny and well within 65K TPM:

### `src/utils/imageCompress.ts`
```ts
export async function compressImageForAi(
  dataUrl: string,
  maxWidth = 1024,
  quality = 0.75
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL('image/jpeg', quality);
      resolve({
        base64: compressed.split(',')[1] || '',
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () =>
      resolve({
        base64: dataUrl.split(',')[1] || dataUrl,
        mimeType: 'image/jpeg',
      });
    img.src = dataUrl;
  });
}
```

- Wire `server/liveVisionExtractor.ts` to call `extractQuestionsViaLiveVision` first (Unlimited RPM), falling back to `gemini-3.5-flash-lite` (15 RPM) on error.

---

## 5. FIX SLOW AI RESPONSE SPEED ACROSS THE APP
**Files:** `server/gemini.ts`, `server/geminiStream.ts`, `server/store.ts`

- Remove all dead/deprecated/0-quota model IDs (`gemini-2.5-flash`, `gemini-2-flash`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-pro`) so requests never waste seconds failing on unavailable models.
- Set active REST fallback chains cleanly based on our verified Free Tier limits:
  - **Fast Streaming / Chat:** `['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']` (15 RPM first, minimal thinking budget for `<1s` first token).
  - **Heavy Subject/Quiz Generation:** `['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']`.
