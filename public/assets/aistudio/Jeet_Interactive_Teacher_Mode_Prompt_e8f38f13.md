# Implement JEET AI-Style Interactive Teacher Mode & Fix Smartboard Errors

Implement the new **JEET AI-Style Interactive Teacher Mode** (`server/jeetTeacherEngine.ts` + `src/components/JeetInteractiveTutorModal.tsx`) and fix all remaining Whiteboard / Smartboard errors across the repo so that `npx tsc --noEmit` and `npm run build` pass with **ZERO** errors.

Locate the actual file paths in this repository and adapt imports, types, and Tailwind/dark-theme styling to match the existing codebase cleanly without breaking any unrelated features or layouts. Use the complete reference code at the bottom of this document as the source of truth for the new modules.

---

## 1. Backend: Interactive Lecture & Barge-In Engine (`server/jeetTeacherEngine.ts` + `server.ts`)

1. **Create `server/jeetTeacherEngine.ts`** using the complete Reference Code 1 below.
   - Uses `@google/genai` with model fallback (`gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite` -> `gemini-3.8-flash`).
   - Supports optional personal BYOK key via `x-user-gemini-key` request header, falling back automatically to `process.env.GEMINI_API_KEY`.
   - Caches generated lessons by normalized `classLevel::language::topic` key in memory (and optionally in Firestore if a Firestore instance is already configured in `server/`) so 50–60 students can replay the same Class 10 / JEE topic with zero extra API quota.
   - Sanitizes generated inline `<svg>` diagrams (`simulationSvg`) to strip any `<script>` tags and ensure valid `<svg ...>...</svg>` markup.

2. **Expose two routes in `server.ts`** (mounted **before** any 404/error handlers, with `express.json({ limit: '50mb' })` and CORS `origin: true` allowing the `x-user-gemini-key` header):
   - `POST /api/tutor/interactive-lecture`
     - Accepts `{ topic, classLevel, language, imageBase64, imageMimeType }`.
     - Reads optional `req.header('x-user-gemini-key')`.
     - Calls `generateInteractiveLecture(...)` and returns the JSON `InteractiveLecturePayload` (`topicTitle`, `subject`, `level`, `scenes`).
   - `POST /api/tutor/lecture-doubt`
     - Accepts `{ topicTitle, currentSceneTitle, currentBoardSteps, doubtQuestion, language }`.
     - Reads optional `req.header('x-user-gemini-key')`.
     - Calls `answerLectureBargeInDoubt(...)` and returns `{ speechReply, addedBoardNote, highlightTerm }` without resetting the ongoing class.

---

## 2. Frontend: JEET-Style Interactive Classroom (`src/components/JeetInteractiveTutorModal.tsx`)

1. **Create `src/components/JeetInteractiveTutorModal.tsx`** using the complete Reference Code 2 below.
   - Resolves the backend base URL cleanly: uses `VITE_API_BASE_URL` if set, uses `https://studyquiz-ai-api.onrender.com` on Capacitor/localhost/file origins, and falls back to `window.location.origin` on deployed web domains.
   - Attaches `x-user-gemini-key` from `localStorage.getItem('studyquiz_personal_gemini_key_v1')` when present.
   - Plays each scene progressively with voice narration (tries `/api/tts/speak` if available or browser `window.speechSynthesis` fallback in `hi-IN` / `en-IN`), reveals `boardSteps`, highlights `highlightTerms`, and renders `simulationSvg` cleanly inside a responsive dark-theme container.
   - Automatically pauses at scenes with a `comprehensionCheck` MCQ until the student answers and clicks **Continue Class →**.
   - Provides an always-available **Anytime Barge-in Doubt Bar** at the bottom so students can interrupt the teacher mid-scene, hear the explanation, see the pinned board note + highlighted term, and resume the class from the exact same scene.

2. **Add entry buttons** (adapting props/state to the existing components):
   - **`SubjectsWorkspace.tsx`**: Add a **"Start Live AI Class (Jeet Mode)"** button on every chapter/topic card that opens `JeetInteractiveTutorModal` with that chapter/topic title, class level, and preferred language.
   - **`AiStudyChatView.tsx`**: Add a **"Start Live AI Class (Jeet Mode)"** button next to `"Explain Step by step with drawing"` so students can launch an interactive spoken + visual class for any Class 10 or JEE question (passing the question text and optional attached image).

---

## 3. Fix All Existing Smartboard / Whiteboard Errors

Inspect and fix `WhiteboardTutorModal.tsx`, `EmbeddedSmartboardOverlayHost.tsx`, and `WhiteboardTutorCanvas.tsx` (adjusting paths if located under `src/components/` or a subfolder):

1. **Unified Backend URL & BYOK Header**:
   - Ensure every `fetch(...)` call resolves the absolute Render backend URL (`https://studyquiz-ai-api.onrender.com` on Capacitor or `localhost`, or `VITE_API_BASE_URL` if defined) and attaches `x-user-gemini-key` if saved in `localStorage`.
2. **Eliminate Fragile WebSocket Auto-Connect Banner**:
   - Remove any initial WebSocket auto-connect error banner such as `"Live connection interrupted"`.
   - Run `Live Solution` reliably over HTTP JSON (`POST /api/smartboard/live-lesson` or `POST /api/tutor/interactive-lecture`) with clean `window.speechSynthesis` / `/api/tts/speak` audio fallback.
3. **Decouple `Steps` and `Solution` Tabs**:
   - Keep `Steps` and `Solution` state and requests completely independent of live voice/WebSocket state so they never get stuck in an infinite loading state.
4. **Build Verification**:
   - Ensure all imports, TypeScript interfaces, JSX tags, and null-checks are valid so `npx tsc --noEmit` and `npm run build` complete with **0 errors**.

---

## Reference Code 1: `server/jeetTeacherEngine.ts`

```ts
import { GoogleGenAI, Type } from '@google/genai';

const TEACHER_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

export interface LectureScene {
  sceneNumber: number;
  title: string;
  speechText: string;
  boardSteps: string[];
  highlightTerms: string[];
  simulationSvg?: string;
  comprehensionCheck?: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
}

export interface InteractiveLecturePayload {
  topicTitle: string;
  subject: string;
  level: string;
  scenes: LectureScene[];
}

const lectureCache = new Map<string, InteractiveLecturePayload>();

function getClient(userApiKey?: string): GoogleGenAI {
  const key = (userApiKey || '').trim() || process.env.GEMINI_API_KEY || '';
  if (!key) {
    throw new Error('Missing Gemini API key');
  }
  return new GoogleGenAI({ apiKey: key });
}

function sanitizeSvg(rawSvg?: string): string | undefined {
  if (!rawSvg || typeof rawSvg !== 'string') return undefined;
  const trimmed = rawSvg.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return undefined;
  return trimmed
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '');
}

export async function generateInteractiveLecture(params: {
  topic: string;
  classLevel?: string;
  language?: string;
  imageBase64?: string;
  imageMimeType?: string;
  userApiKey?: string;
}): Promise<InteractiveLecturePayload> {
  const topicClean = (params.topic || '').trim();
  if (!topicClean && !params.imageBase64) {
    throw new Error('Topic or question image is required');
  }

  const level = (params.classLevel || 'Class 10 / JEE Foundation').trim();
  const lang = (params.language || 'Hinglish').trim();
  const cacheKey = `${level.toLowerCase()}::${lang.toLowerCase()}::${topicClean.toLowerCase()}`;

  if (!params.imageBase64 && lectureCache.has(cacheKey)) {
    return lectureCache.get(cacheKey)!;
  }

  const systemInstruction = `You are a JEET-style Personal AI Teacher for Indian Class 10 Board & JEE students.
Language: ${lang}. Target Level: ${level}.
Teach like a real classroom teacher sitting next to the student:
1. Break the lesson into 4 to 6 progressive scenes (\`scenes\`).
2. In each scene, write warm, natural spoken teacher narration in \`speechText\` using pointer phrases ("Yahan board par dekho...", "Is formula par dhyan do...").
3. Put crisp, step-by-step equations/points in \`boardSteps\` (2-4 short lines per scene) and key terms to circle/underline in \`highlightTerms\`.
4. Whenever a diagram helps (triangle, motion, circuit, graph, ray diagram, molecular structure), generate a clean, self-contained dark-theme inline \`<svg viewBox="0 0 360 180" xmlns="http://www.w3.org/2000/svg">...</svg>\` in \`simulationSvg\` using bright neon strokes (#38bdf8, #fbbf24, #f472b6, #34d399) and white labels (#ffffff).
5. On Scene 2 and the final Scene, include a \`comprehensionCheck\` MCQ so the teacher pauses and verifies if the student understood before moving ahead.
6. Double-check all math & science calculations so there is ZERO error.`;

  const ai = getClient(params.userApiKey);
  let lastError: unknown = null;

  for (const model of TEACHER_MODELS) {
    try {
      const parts: Array<Record<string, unknown>> = [
        {
          text: `Teach this topic/question step-by-step in ${lang} for ${level}: ${topicClean || 'Explain the attached image question.'}`,
        },
      ];

      if (params.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: params.imageMimeType || 'image/jpeg',
            data: params.imageBase64.replace(/^data:image\/[\w+.-]+;base64,/, ''),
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
              topicTitle: { type: Type.STRING },
              subject: { type: Type.STRING },
              level: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.NUMBER },
                    title: { type: Type.STRING },
                    speechText: { type: Type.STRING },
                    boardSteps: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    highlightTerms: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    simulationSvg: { type: Type.STRING },
                    comprehensionCheck: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        correctIndex: { type: Type.NUMBER },
                        explanation: { type: Type.STRING },
                      },
                      required: ['question', 'options', 'correctIndex', 'explanation'],
                    },
                  },
                  required: ['sceneNumber', 'title', 'speechText', 'boardSteps', 'highlightTerms'],
                },
              },
            },
            required: ['topicTitle', 'subject', 'level', 'scenes'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as InteractiveLecturePayload;
      if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        parsed.scenes = parsed.scenes.map((sc, idx) => ({
          ...sc,
          sceneNumber: idx + 1,
          boardSteps: Array.isArray(sc.boardSteps) ? sc.boardSteps : [],
          highlightTerms: Array.isArray(sc.highlightTerms) ? sc.highlightTerms : [],
          simulationSvg: sanitizeSvg(sc.simulationSvg),
        }));

        if (!params.imageBase64) {
          lectureCache.set(cacheKey, parsed);
        }
        return parsed;
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Could not generate interactive lecture');
}

export async function answerLectureBargeInDoubt(params: {
  topicTitle: string;
  currentSceneTitle: string;
  currentBoardSteps: string[];
  doubtQuestion: string;
  language?: string;
  userApiKey?: string;
}): Promise<{
  speechReply: string;
  addedBoardNote: string;
  highlightTerm: string;
}> {
  const ai = getClient(params.userApiKey);
  const lang = (params.language || 'Hinglish').trim();

  for (const model of TEACHER_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Topic: ${params.topicTitle}
Current Board Step (${params.currentSceneTitle}):
${(params.currentBoardSteps || []).join('\n')}
Student interrupted with doubt: "${params.doubtQuestion}"
Reply clearly in ${lang} like a supportive teacher, give a short board note to pin on the board, and name the exact term on the board to circle.`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              speechReply: { type: Type.STRING },
              addedBoardNote: { type: Type.STRING },
              highlightTerm: { type: Type.STRING },
            },
            required: ['speechReply', 'addedBoardNote', 'highlightTerm'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as {
        speechReply?: string;
        addedBoardNote?: string;
        highlightTerm?: string;
      };
      if (parsed.speechReply) {
        return {
          speechReply: parsed.speechReply,
          addedBoardNote: parsed.addedBoardNote || `Doubt Clarified: ${params.doubtQuestion}`,
          highlightTerm: parsed.highlightTerm || params.currentBoardSteps?.[0] || '',
        };
      }
    } catch {
      // Fall through to next model
    }
  }

  return {
    speechReply: 'Chalo is step ko phir se aasan tareeke se samajhte hain.',
    addedBoardNote: `Doubt Clarified: ${params.doubtQuestion}`,
    highlightTerm: params.currentBoardSteps?.[0] || '',
  };
}
```

---

## Reference Code 2: `server.ts` Route Snippet

Mount these routes in `server.ts` **before** error handlers (ensure `express.json({ limit: '50mb' })` and CORS `origin: true` are active):

```ts
import {
  generateInteractiveLecture,
  answerLectureBargeInDoubt,
} from './server/jeetTeacherEngine';

app.post('/api/tutor/interactive-lecture', async (req, res) => {
  try {
    const { topic, classLevel, language, imageBase64, imageMimeType } = req.body || {};
    const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;

    const payload = await generateInteractiveLecture({
      topic: String(topic || ''),
      classLevel: classLevel ? String(classLevel) : undefined,
      language: language ? String(language) : undefined,
      imageBase64: imageBase64 ? String(imageBase64) : undefined,
      imageMimeType: imageMimeType ? String(imageMimeType) : undefined,
      userApiKey,
    });

    return res.json(payload);
  } catch (err: any) {
    console.error('[JEET Interactive Lecture Error]:', err);
    return res.status(500).json({
      error: err?.message || 'Failed to generate interactive lecture',
    });
  }
});

app.post('/api/tutor/lecture-doubt', async (req, res) => {
  try {
    const {
      topicTitle,
      currentSceneTitle,
      currentBoardSteps,
      doubtQuestion,
      language,
    } = req.body || {};
    const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;

    const reply = await answerLectureBargeInDoubt({
      topicTitle: String(topicTitle || ''),
      currentSceneTitle: String(currentSceneTitle || ''),
      currentBoardSteps: Array.isArray(currentBoardSteps) ? currentBoardSteps.map(String) : [],
      doubtQuestion: String(doubtQuestion || ''),
      language: language ? String(language) : undefined,
      userApiKey,
    });

    return res.json(reply);
  } catch (err: any) {
    console.error('[JEET Lecture Doubt Error]:', err);
    return res.status(500).json({
      error: err?.message || 'Failed to answer lecture doubt',
    });
  }
});
```

---

## Reference Code 3: `src/components/JeetInteractiveTutorModal.tsx`

```tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  Play,
  Pause,
  SkipForward,
  RotateCcw,
  Volume2,
  VolumeX,
  Hand,
  Send,
  CheckCircle2,
  Sparkles,
  Loader2,
} from 'lucide-react';

interface LectureSceneUI {
  sceneNumber: number;
  title: string;
  speechText: string;
  boardSteps: string[];
  highlightTerms: string[];
  simulationSvg?: string;
  comprehensionCheck?: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
}

interface LectureDataUI {
  topicTitle: string;
  subject: string;
  level: string;
  scenes: LectureSceneUI[];
}

interface DoubtReplyUI {
  speechReply: string;
  addedBoardNote: string;
  highlightTerm: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  topic: string;
  classLevel?: string;
  language?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

const RENDER_FALLBACK_API = 'https://studyquiz-ai-api.onrender.com';

function resolveBackendUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
  if (envUrl && String(envUrl).trim()) {
    return String(envUrl).trim().replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const { protocol, hostname, origin } = window.location;
    const isLocalOrNative =
      protocol === 'capacitor:' ||
      protocol === 'file:' ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1';
    if (!isLocalOrNative && origin.startsWith('http')) {
      return origin.replace(/\/$/, '');
    }
  }
  return RENDER_FALLBACK_API;
}

function getUserPersonalKey(): string {
  try {
    return (localStorage.getItem('studyquiz_personal_gemini_key_v1') || '').trim();
  } catch {
    return '';
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedLine(text: string, terms: string[], activeTerm?: string) {
  const allTerms = Array.from(
    new Set(
      [...(terms || []), ...(activeTerm ? [activeTerm] : [])]
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  );
  if (allTerms.length === 0) return text;

  const pattern = new RegExp(`(${allTerms.map(escapeRegExp).join('|')})`, 'gi');
  const segments = text.split(pattern);

  return segments.map((part, idx) => {
    const isActive = activeTerm && part.toLowerCase() === activeTerm.trim().toLowerCase();
    const isHighlighted = allTerms.some((t) => t.toLowerCase() === part.toLowerCase());
    if (!isHighlighted) return <React.Fragment key={idx}>{part}</React.Fragment>;

    return (
      <span
        key={idx}
        className={
          isActive
            ? 'px-1.5 py-0.5 rounded bg-fuchsia-500/30 text-fuchsia-200 border border-fuchsia-400/60 font-semibold'
            : 'px-1 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border-b border-cyan-400/60 font-semibold'
        }
      >
        {part}
      </span>
    );
  });
}

export const JeetInteractiveTutorModal: React.FC<Props> = ({
  isOpen,
  onClose,
  topic,
  classLevel = 'Class 10 / JEE',
  language = 'Hinglish',
  imageBase64,
  imageMimeType,
}) => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lecture, setLecture] = useState<LectureDataUI | null>(null);
  const [sceneIdx, setSceneIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  const [quizLocked, setQuizLocked] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);

  const [doubtInput, setDoubtInput] = useState('');
  const [doubtLoading, setDoubtLoading] = useState(false);
  const [pinnedDoubtNotes, setPinnedDoubtNotes] = useState<string[]>([]);
  const [activeDoubtReply, setActiveDoubtReply] = useState<DoubtReplyUI | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechActiveRef = useRef(false);

  const stopSpeech = useCallback(() => {
    speechActiveRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis errors
      }
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {
        // ignore audio cleanup errors
      }
      audioRef.current = null;
    }
  }, []);

  const speakText = useCallback(
    (text: string, onEnd?: () => void) => {
      stopSpeech();
      if (isMuted || !text.trim()) {
        if (onEnd) {
          const timer = window.setTimeout(onEnd, 1800);
          return () => window.clearTimeout(timer);
        }
        return;
      }

      speechActiveRef.current = true;

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = language.toLowerCase().includes('hindi') || language.toLowerCase().includes('hinglish')
            ? 'hi-IN'
            : 'en-IN';
          utter.rate = 0.98;
          utter.pitch = 1.0;
          utter.onend = () => {
            if (speechActiveRef.current && onEnd) onEnd();
          };
          utter.onerror = () => {
            if (speechActiveRef.current && onEnd) onEnd();
          };
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          // fallback below
        }
      }

      if (onEnd) {
        window.setTimeout(() => {
          if (speechActiveRef.current) onEnd();
        }, 2500);
      }
    },
    [isMuted, language, stopSpeech]
  );

  // Fetch interactive lecture whenever modal opens for a topic
  useEffect(() => {
    if (!isOpen) {
      stopSpeech();
      return;
    }

    let cancelled = false;
    const fetchLecture = async () => {
      setLoading(true);
      setErrorMsg(null);
      setLecture(null);
      setSceneIdx(0);
      setIsPlaying(false);
      setQuizLocked(false);
      setSelectedOption(null);
      setPinnedDoubtNotes([]);
      setActiveDoubtReply(null);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        const personalKey = getUserPersonalKey();
        if (personalKey) {
          headers['x-user-gemini-key'] = personalKey;
        }

        const res = await fetch(`${resolveBackendUrl()}/api/tutor/interactive-lecture`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            topic,
            classLevel,
            language,
            imageBase64,
            imageMimeType,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `Server error (${res.status})`);
        }
        if (!cancelled) {
          setLecture(data as LectureDataUI);
          setSceneIdx(0);
          setIsPlaying(true);
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || 'Could not start interactive AI class.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchLecture();
    return () => {
      cancelled = true;
      stopSpeech();
    };
  }, [isOpen, topic, classLevel, language, imageBase64, imageMimeType, stopSpeech]);

  // Reset per-scene quiz & doubt state when scene changes
  useEffect(() => {
    setSelectedOption(null);
    setQuizLocked(false);
    setPinnedDoubtNotes([]);
    setActiveDoubtReply(null);
  }, [sceneIdx]);

  // Drive narration when playing a scene
  useEffect(() => {
    if (!isOpen || !lecture || !isPlaying || quizLocked) return;
    const currentScene = lecture.scenes[sceneIdx];
    if (!currentScene) return;

    speakText(currentScene.speechText, () => {
      if (currentScene.comprehensionCheck) {
        setQuizLocked(true);
        setIsPlaying(false);
      } else if (sceneIdx < lecture.scenes.length - 1) {
        setSceneIdx((prev) => prev + 1);
      } else {
        setIsPlaying(false);
      }
    });

    return () => {
      stopSpeech();
    };
  }, [isOpen, lecture, sceneIdx, isPlaying, quizLocked, speakText, stopSpeech]);

  const handleDoubtSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lecture || !doubtInput.trim() || doubtLoading) return;

    const currentScene = lecture.scenes[sceneIdx];
    if (!currentScene) return;

    const questionText = doubtInput.trim();
    stopSpeech();
    setIsPlaying(false);
    setDoubtLoading(true);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const personalKey = getUserPersonalKey();
      if (personalKey) {
        headers['x-user-gemini-key'] = personalKey;
      }

      const res = await fetch(`${resolveBackendUrl()}/api/tutor/lecture-doubt`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          topicTitle: lecture.topicTitle,
          currentSceneTitle: currentScene.title,
          currentBoardSteps: currentScene.boardSteps,
          doubtQuestion: questionText,
          language,
        }),
      });

      const reply = (await res.json()) as DoubtReplyUI;
      if (!res.ok) {
        throw new Error((reply as any)?.error || 'Could not answer doubt');
      }

      setActiveDoubtReply(reply);
      if (reply.addedBoardNote) {
        setPinnedDoubtNotes((prev) => [...prev, reply.addedBoardNote]);
      }
      setDoubtInput('');
      speakText(reply.speechReply);
    } catch {
      setActiveDoubtReply({
        speechReply: 'Network thoda slow hai, par hum is step ko phir se dekh sakte hain.',
        addedBoardNote: `Doubt: ${questionText}`,
        highlightTerm: currentScene.highlightTerms?.[0] || '',
      });
    } finally {
      setDoubtLoading(false);
    }
  };

  if (!isOpen) return null;

  const currentScene = lecture?.scenes[sceneIdx] || null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-2 sm:p-4">
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[#0b0724] border border-cyan-500/30 shadow-2xl overflow-hidden text-slate-100">
        {/* Top Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#130d38] border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-300 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                {lecture?.topicTitle || topic || 'Live AI Class (Jeet Mode)'}
              </h2>
              <p className="text-[11px] text-cyan-300/80 truncate">
                {lecture ? `${lecture.subject} • ${lecture.level}` : `${classLevel} • ${language}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!isMuted) stopSpeech();
                setIsMuted((m) => !m);
              }}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300"
              title={isMuted ? 'Unmute Teacher' : 'Mute Teacher'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                onClose();
              }}
              className="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300"
              title="Close Classroom"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scene Progress Pills */}
        {lecture && (
          <div className="flex items-center gap-1.5 px-4 py-2 bg-[#0f0a2e] border-b border-white/5 overflow-x-auto">
            {lecture.scenes.map((sc, idx) => (
              <button
                key={sc.sceneNumber}
                type="button"
                onClick={() => {
                  stopSpeech();
                  setSceneIdx(idx);
                  setIsPlaying(true);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition ${
                  idx === sceneIdx
                    ? 'bg-cyan-500 text-slate-950'
                    : idx < sceneIdx
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-white/5 text-slate-400 hover:bg-white/10'
                }`}
              >
                {sc.sceneNumber}. {sc.title}
              </button>
            ))}
          </div>
        )}

        {/* Main Smartboard Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loading && (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-cyan-300">
              <Loader2 className="w-8 h-8 animate-spin" />
              <p className="text-sm font-medium">Preparing your interactive AI classroom...</p>
            </div>
          )}

          {!loading && errorMsg && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm">
              {errorMsg}
            </div>
          )}

          {!loading && currentScene && (
            <>
              {/* Scene Title & Teacher Narration Bubble */}
              <div className="rounded-2xl bg-[#130d38]/90 border border-cyan-500/20 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                    Scene {currentScene.sceneNumber} — {currentScene.title}
                  </span>
                  {isPlaying && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 animate-pulse">
                      Teacher Speaking...
                    </span>
                  )}
                </div>

                {/* Step-by-Step Board Lines */}
                <div className="space-y-2 pt-1">
                  {currentScene.boardSteps.map((step, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#09061d] border border-white/10 text-sm text-slate-100 leading-relaxed"
                    >
                      <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <div>
                        {renderHighlightedLine(
                          step,
                          currentScene.highlightTerms,
                          activeDoubtReply?.highlightTerm
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Inline High-Contrast SVG Simulation Diagram */}
                {currentScene.simulationSvg && (
                  <div className="rounded-xl bg-[#070516] border border-indigo-400/25 p-3 flex items-center justify-center overflow-hidden">
                    <div
                      className="w-full max-w-md [&>svg]:w-full [&>svg]:h-auto"
                      dangerouslySetInnerHTML={{ __html: currentScene.simulationSvg }}
                    />
                  </div>
                )}

                {/* Teacher Spoken Subtitle */}
                <div className="p-3 rounded-xl bg-indigo-950/60 border border-indigo-400/20 text-xs sm:text-sm text-indigo-100 leading-relaxed">
                  <span className="font-bold text-amber-300 mr-1.5">Teacher:</span>
                  {currentScene.speechText}
                </div>
              </div>

              {/* Active Barge-In Doubt Clarification Box */}
              {activeDoubtReply && (
                <div className="rounded-2xl bg-fuchsia-950/40 border border-fuchsia-400/40 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-fuchsia-300 text-xs font-bold uppercase">
                    <Hand className="w-4 h-4" />
                    Doubt Clarified (Class Paused Safely)
                  </div>
                  <p className="text-sm text-fuchsia-100">{activeDoubtReply.speechReply}</p>
                  {pinnedDoubtNotes.length > 0 && (
                    <div className="pt-1 space-y-1">
                      {pinnedDoubtNotes.map((note, idx) => (
                        <div
                          key={idx}
                          className="text-xs px-2.5 py-1.5 rounded-lg bg-fuchsia-500/15 border border-fuchsia-400/30 text-fuchsia-200"
                        >
                          Pinned Note: {note}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Mid-Lecture Comprehension Check MCQ */}
              {currentScene.comprehensionCheck && (
                <div className="rounded-2xl bg-emerald-950/30 border border-emerald-400/35 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold uppercase">
                    <CheckCircle2 className="w-4 h-4" />
                    Quick Concept Check
                  </div>
                  <p className="text-sm font-semibold text-white">
                    {currentScene.comprehensionCheck.question}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {currentScene.comprehensionCheck.options.map((opt, idx) => {
                      const answered = selectedOption !== null;
                      const isCorrect = idx === currentScene.comprehensionCheck!.correctIndex;
                      const isSelected = idx === selectedOption;
                      let btnClass =
                        'bg-[#0d092a] border-white/15 hover:border-cyan-400/60 text-slate-200';
                      if (answered && isCorrect) {
                        btnClass = 'bg-emerald-500/25 border-emerald-400 text-emerald-100';
                      } else if (answered && isSelected && !isCorrect) {
                        btnClass = 'bg-rose-500/25 border-rose-400 text-rose-100';
                      }

                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSelectedOption(idx)}
                          className={`text-left px-3 py-2.5 rounded-xl border text-xs sm:text-sm transition ${btnClass}`}
                        >
                          {String.fromCharCode(65 + idx)}. {opt}
                        </button>
                      );
                    })}
                  </div>

                  {selectedOption !== null && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <p className="text-xs text-emerald-200 leading-relaxed">
                        {currentScene.comprehensionCheck.explanation}
                      </p>
                      {lecture && sceneIdx < lecture.scenes.length - 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            stopSpeech();
                            setQuizLocked(false);
                            setSceneIdx((s) => s + 1);
                            setIsPlaying(true);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold shrink-0"
                        >
                          Continue Class →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Controls + Anytime Barge-in Doubt Bar */}
        <div className="p-3 sm:p-4 bg-[#100a30] border-t border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!lecture}
                onClick={() => {
                  if (isPlaying) {
                    stopSpeech();
                    setIsPlaying(false);
                  } else {
                    setQuizLocked(false);
                    setIsPlaying(true);
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-bold flex items-center gap-1.5"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isPlaying ? 'Pause' : 'Resume'}
              </button>

              <button
                type="button"
                disabled={!lecture}
                onClick={() => {
                  stopSpeech();
                  setQuizLocked(false);
                  setIsPlaying(false);
                  window.setTimeout(() => setIsPlaying(true), 60);
                }}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 text-slate-300"
                title="Replay Step"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              {lecture && sceneIdx < lecture.scenes.length - 1 && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    setQuizLocked(false);
                    setSceneIdx((s) => s + 1);
                    setIsPlaying(true);
                  }}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300"
                  title="Next Step"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}
            </div>

            <span className="text-xs font-medium text-slate-400">
              {lecture ? `Scene ${sceneIdx + 1} / ${lecture.scenes.length}` : 'Ready'}
            </span>
          </div>

          <form onSubmit={handleDoubtSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={doubtInput}
              onChange={(e) => setDoubtInput(e.target.value)}
              placeholder="Interrupt teacher & ask a doubt anytime..."
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#130d38] border border-white/10 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={doubtLoading || !doubtInput.trim() || !lecture}
              className="p-2.5 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 disabled:opacity-40 text-white"
              title="Ask Doubt"
            >
              {doubtLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
```
