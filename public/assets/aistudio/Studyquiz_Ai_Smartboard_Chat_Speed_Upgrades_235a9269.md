# StudyQuiz AI — Smartboard Voice-Synced Player, Unlimited-RPM Live API Tool Calls & Ultra-Fast AI Chat Upgrades

Apply all 5 production upgrades below cleanly without changing our existing dark purple/navy UI theme or layout. Integrate the exact TypeScript modules and routing rules provided below (adapting relative imports to match the live repository cleanly):

---

## 1. UPGRADE SMARTBOARD `Live Solution` TO ZERO-DROP 15-RPM REST + VOICE-SYNCED BOARD PLAYER
**Files:** `server/liveLessonGenerator.ts` (new), `server.ts`, `src/components/WhiteboardTutorModal.tsx`, `src/components/EmbeddedSmartboardOverlayHost.tsx`, `src/components/WhiteboardTutorCanvas.tsx`

- STOP using the fragile WebSocket (`wss://.../ws/whiteboard-tutor`) for initial `Live Solution` playback (which caused `Live connection interrupted` on Android APK & Assistant Pop-Up). Reserve WebSocket Live API ONLY if the user explicitly taps the mic button for live voice barge-in.
- Create `server/liveLessonGenerator.ts` with this exact TypeScript code and expose `POST /api/smartboard/live-lesson` in `server.ts`:

### `server/liveLessonGenerator.ts`
```ts
import { GoogleGenAI, Type } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const FAST_LESSON_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

export interface BoardAction {
  type:
    | 'highlight_question_part'
    | 'draw_triangle'
    | 'draw_shape'
    | 'write_formula_step'
    | 'highlight_element'
    | 'draw_arrow';
  payload: Record<string, any>;
}

export interface TeachingBeat {
  speechText: string;
  boardActions: BoardAction[];
}

export async function generateVoiceSyncedBoardLesson(params: {
  question: string;
  imageBase64?: string;
  imageMimeType?: string;
  language?: string;
  depthMode?: 'FOUNDATION_BEGINNER' | 'BOARD_STANDARD' | 'ADVANCED_PRO';
}): Promise<{ subject: string; extractedQuestion: string; beats: TeachingBeat[] }> {
  const depth = params.depthMode || 'BOARD_STANDARD';
  const lang = params.language || 'Hinglish';

  const systemInstruction = `You are an expert Indian Board Exam teacher (CBSE/Bihar Board) teaching on a digital Smartboard.
Teaching Depth: ${depth}. Language: ${lang}.
RULES:
1. Never use hardcoded demo questions. Extract the real question from the photo/text first.
2. Break the explanation into 4 to 8 small sequential "beats". NEVER dump the entire solution in one beat.
3. In each beat, write natural spoken Hinglish/Hindi teacher cues like "Upar question mein dekho...", "Yahan dhyan do...", "Is step se aage..." in \`speechText\`, paired with matching \`boardActions\` (\`highlight_question_part\`, \`draw_triangle\`, \`draw_shape\`, \`write_formula_step\`, \`highlight_element\` with style \`circle\` or \`underline\`, \`draw_arrow\`).
4. Double-check all math & science logic so there is zero error.`;

  let lastError: unknown = null;

  for (const model of FAST_LESSON_MODELS) {
    try {
      const parts: any[] = [
        {
          text: `Question/Instruction: ${params.question}\nGenerate synchronized teaching beats in ${lang}.`,
        },
      ];
      if (params.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: params.imageMimeType || 'image/jpeg',
            data: params.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
          },
        });
      }

      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING },
              extractedQuestion: { type: Type.STRING },
              beats: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    speechText: { type: Type.STRING },
                    boardActions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          type: {
                            type: Type.STRING,
                            enum: [
                              'highlight_question_part',
                              'draw_triangle',
                              'draw_shape',
                              'write_formula_step',
                              'highlight_element',
                              'draw_arrow',
                            ],
                          },
                          payload: {
                            type: Type.OBJECT,
                            properties: {
                              targetText: { type: Type.STRING },
                              text: { type: Type.STRING },
                              formula: { type: Type.STRING },
                              label: { type: Type.STRING },
                              style: { type: Type.STRING },
                              color: { type: Type.STRING },
                              fromLabel: { type: Type.STRING },
                              toLabel: { type: Type.STRING },
                            },
                          },
                        },
                        required: ['type', 'payload'],
                      },
                    },
                  },
                  required: ['speechText', 'boardActions'],
                },
              },
            },
            required: ['subject', 'extractedQuestion', 'beats'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}');
      if (Array.isArray(parsed.beats) && parsed.beats.length > 0) {
        return parsed;
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error('Failed to generate voice-synced board lesson');
}
```

- On the frontend (`WhiteboardTutorCanvas.tsx`, `WhiteboardTutorModal.tsx`, `EmbeddedSmartboardOverlayHost.tsx`):
  - Fetch `POST /api/smartboard/live-lesson` when Smartboard opens, update the top question header with `extractedQuestion`, and play `beats` sequentially like a live classroom: speak `beat.speechText` (via `POST /api/tts/speak` with instant `speechSynthesis` fallback) while animating `beat.boardActions` (pen strokes, underlines, circles/`ghera`, arrows) line-by-line on the canvas in sync with the timeline scrubber (`00:00` -> total duration), Pause/Play, Replay, and smooth auto-scroll.
  - Purge any leftover hardcoded sample questions (`√2`, `अपरिमेय`, etc.) so uploaded photos always extract and solve the real question.

---

## 2. KEEP SMARTBOARD `Steps` & `Solution` ON UNLIMITED-RPM LIVE API (VIA CLEAN TOOL CALLING)
**Files:** `server/liveOneShotHelper.ts`, `server.ts` (`POST /api/smartboard/steps-solution`)

- Keep `Steps` and `Solution` tabs strictly on our Unlimited-RPM Live API models (`gemini-2.5-flash-native-audio-preview-12-2025` [1M TPM] -> `gemini-3.8-live` -> `gemini-4-live` -> `gemini-3.1-flash-live-preview`) using `runLiveOneShotTool` (`submit_verified_solution` function call) with `apiVersion: 'v1beta'`, `responseModalities: [Modality.AUDIO]`, NO `thinkingConfig` inside `ai.live.connect`, and a `25s` timeout + 1 retry so they reliably populate without touching text RPM quotas.

---

## 3. KEEP QUIZ `Full Explain` ON UNLIMITED-RPM LIVE API (FIX SCRIPT GLITCH & SPEED VIA TOOL CALL)
**Files:** `server/liveOneShotHelper.ts`, `server/gemini.ts`, `server.ts` (`POST /api/explain-question`, `POST /api/tutor/explain`)

- Keep Quiz `Full Explain` on our Unlimited-RPM Live API models (`runLiveOneShotTool`), NOT text models.
- Replace slow `outputAudioTranscription` (which caused 20-second waits and mixed Urdu/Hindi script glitches like `"पौधوں"`) with a forced Function Call (`submit_full_explanation`) that captures pure structured text immediately upon tool call and closes the socket (`close()`).
- Enforce strict pure Devanagari Hindi script when Hindi is selected (zero Urdu/Arabic script characters), and provide a quick silent fallback to `gemini-3.5-flash-lite` ONLY if all Live models fail.

### Add to `server/liveOneShotHelper.ts`
```ts
export async function explainQuestionViaLive(params: {
  question: string;
  options?: string[];
  correctAnswer: string;
  userAnswer?: string;
  language?: string;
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

  const langRule =
    (params.language || 'Hindi').toLowerCase().includes('hindi')
      ? 'Strictly write in pure Devanagari Hindi script ONLY. Never mix Urdu/Arabic script characters.'
      : `Write clearly in ${params.language || 'Hinglish'}.`;

  return runLiveOneShotTool({
    systemInstruction: `You are an unbiased NCERT/Board Exam teacher. ${langRule} Immediately call \`submit_full_explanation\` with a clear 3-part explanation (concept, why correct vs wrong options, memory trick). Do NOT speak long audio.`,
    userPrompt: `Question: ${params.question}\nOptions: ${(params.options || []).join(' | ')}\nCorrect Answer: ${params.correctAnswer}\nUser Selected: ${params.userAnswer || 'None'}\nCall submit_full_explanation immediately.`,
    toolDeclaration: declaration,
    timeoutMs: 22000,
  });
}
```

---

## 4. ULTRA-FAST AI CHAT & NORMAL MODELS (15-RPM PRIORITY + ZERO-DELAY FALLBACK + CONTEXT TRIM)
**Files:** `server/fastModelRouter.ts` (new), `server/geminiStream.ts`, `server/gemini.ts`, `src/App.tsx`

- Create `server/fastModelRouter.ts` and wire it into `server/geminiStream.ts` and `server/gemini.ts` so requests never stall on 5-RPM models or dead model IDs (`gemini-2.5-flash`, `gemini-2-flash`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-pro` removed):

### `server/fastModelRouter.ts`
```ts
export const FAST_CHAT_MODELS = [
  'gemini-3.5-flash-lite', // 15 RPM, 250K TPM - fastest first token
  'gemini-3.1-flash-lite', // 15 RPM, 250K TPM - instant backup
  'gemini-3.8-flash',      // 5 RPM, 250K TPM - deeper reasoning backup
] as const;

export const HEAVY_GENERATION_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
] as const;

export function trimChatHistory<T extends { role: string; text?: string }>(
  messages: T[],
  maxTurns = 8
): T[] {
  if (!Array.isArray(messages) || messages.length <= maxTurns) return messages;
  return messages.slice(-maxTurns);
}
```

- Set `thinkingConfig: { thinkingBudget: 0 }` on `FAST_CHAT_MODELS` for instant `<800ms` SSE first-token streaming.
- Switch to the next fallback model with **0ms backoff delay** on `429`, `503`, or timeout (`10s` per-model timeout).
- Trim conversation history sent to the model to the **last 8 messages** (`trimChatHistory`) so long chats stay fast.
- Keep a silent `setInterval(() => fetch('/api/health').catch(() => {}), 8 * 60 * 1000)` heartbeat in `src/App.tsx` while the app is open to prevent Render cold starts.

---

## 5. AI CHAT UI UPGRADES (FULL-WIDTH OUTPUT, SQUARE STOP BUTTON, UNLOCKED INPUT, AUTO-TITLE)
**Files:** `src/utils/chatHelpers.ts` (new), `src/components/AiStudyChatView.tsx`

Create `src/utils/chatHelpers.ts` and wire it into `src/components/AiStudyChatView.tsx`:

### `src/utils/chatHelpers.ts`
```ts
export function generateInstantChatTitle(firstMessage: string): string {
  const cleaned = firstMessage
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[^\p{L}\p{N}\s+\-=^()/.?]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Study Doubt Session';
  const words = cleaned.split(' ').slice(0, 5).join(' ');
  return words.length > 36 ? `${words.slice(0, 35)}…` : words;
}
```

- In `src/components/AiStudyChatView.tsx`:
  1. **Full-Width AI Response Layout:** Move the AI avatar logo onto the TOP header row alongside `"StudyQuiz AI"`, and let the entire markdown/math output container below span **100% full width** (remove any left avatar column offset that squeezes text).
  2. **Square Stop (`■`) Button + Non-Blocking Prompt Input:** Keep the bottom `<textarea>` / `<input>` unlocked so the user can type their next question while AI is generating. While streaming/loading, transform the circular Send (`↑`) button into a **rounded-square Stop (`■`) button** wired to an `AbortController` (`abortControllerRef.current?.abort()`) that immediately cancels the active SSE stream and restores the Send button cleanly.
  3. **Automatic Smart Chat Naming:** Whenever a session titled `"New Study Chat"` receives its first user message, immediately update its title using `generateInstantChatTitle(userMessage)` (and optionally refine via non-blocking background call to `gemini-3.5-flash-lite`) and persist it to chat history.
