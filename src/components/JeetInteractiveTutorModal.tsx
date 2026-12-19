import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  HelpCircle,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getActiveApiBaseUrl } from '../services/api';
import { directJeetDoubt, directJeetLecture } from '../services/directUserGemini';
import { buildSmartboardHeaders, resolveSmartboardBackendHttpUrl } from '../utils/apiBase';
import { formatCleanMathText } from '../utils/formatCleanMathText';
import { getPersonalGeminiKey } from '../utils/userApiKeyStore';

export interface JeetLectureScene {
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

export interface JeetInteractiveLecturePayload {
  topicTitle: string;
  subject: string;
  level: string;
  scenes: JeetLectureScene[];
}

export interface JeetInteractiveTutorModalProps {
  isOpen: boolean;
  onClose: () => void;
  topic: string;
  classLevel?: string;
  language?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

interface PinnedDoubtNote {
  id: string;
  sceneIdx: number;
  question: string;
  reply: string;
  boardNote: string;
  highlightTerm: string;
}

function getTutorApiBase(): string {
  return resolveSmartboardBackendHttpUrl({ activeApiBase: getActiveApiBaseUrl() }).replace(/\/$/, '');
}

function toSafeSvgDataUri(rawSvg?: string): string | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  const trimmed = rawSvg.trim();
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>$/i.test(trimmed)) return null;
  const openTagEnd = trimmed.indexOf('>');
  if (openTagEnd === -1) return null;
  let openTag = trimmed.slice(0, openTagEnd + 1);
  let body = trimmed.slice(openTagEnd + 1);
  if (!/xmlns\s*=/i.test(openTag)) {
    openTag = openTag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/\bviewBox\s*=/i.test(openTag)) {
    openTag = openTag.replace(/>$/, ' viewBox="0 0 360 180">');
  }
  if (!/\bpreserveAspectRatio\s*=/i.test(openTag)) {
    openTag = openTag.replace(/>$/, ' preserveAspectRatio="xMidYMid meet">');
  }
  if (/\bwidth\s*=/i.test(openTag)) {
    openTag = openTag.replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/i, 'width="100%"');
  } else {
    openTag = openTag.replace(/>$/, ' width="100%">');
  }
  if (/\bheight\s*=/i.test(openTag)) {
    openTag = openTag.replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*')/i, 'height="auto"');
  } else {
    openTag = openTag.replace(/>$/, ' height="auto">');
  }
  body = body.replace(
    /(<rect\b[^>]*\bfill\s*=\s*)(["'])(?:#fff|#ffffff|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))\2/gi,
    '$1"#070518"'
  );
  if (!/<rect\b[^>]*\bfill\s*=\s*["']#070518["']/i.test(body.slice(0, 220))) {
    body = `<rect x="0" y="0" width="100%" height="100%" fill="#070518"/>${body}`;
  }
  const normalized = openTag + body;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedLine(rawText: string, terms: string[]): React.ReactNode {
  const text = formatCleanMathText(rawText);
  const cleanTerms = Array.from(
    new Set(
      terms
        .map((t) => formatCleanMathText(String(t || '')))
        .filter((t) => t.length >= 2 && t.length <= 48)
    )
  ).sort((a, b) => b.length - a.length);

  if (cleanTerms.length === 0) return text;

  const pattern = new RegExp(`(${cleanTerms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;

  const lowerSet = new Set(cleanTerms.map((t) => t.toLowerCase()));
  return parts.map((part, idx) =>
    lowerSet.has(part.toLowerCase()) ? (
      <span
        key={`${part}-${idx}`}
        className="rounded-md border border-amber-300/60 bg-amber-400/20 px-1 py-0.5 font-semibold text-amber-200 underline decoration-amber-300/80 underline-offset-4"
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const JeetInteractiveTutorModal: React.FC<JeetInteractiveTutorModalProps> = ({
  isOpen,
  onClose,
  topic,
  classLevel = 'Class 10 / JEE Foundation',
  language = 'Hinglish',
  imageBase64,
  imageMimeType,
}) => {
  const [lecture, setLecture] = useState<JeetInteractiveLecturePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sceneIdx, setSceneIdx] = useState(0);
  const [visibleStepsCount, setVisibleStepsCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [pausedForQuiz, setPausedForQuiz] = useState(false);
  const [quizSelectionByScene, setQuizSelectionByScene] = useState<Record<number, number>>({});

  const [doubtInput, setDoubtInput] = useState('');
  const [doubtBusy, setDoubtBusy] = useState(false);
  const [doubtError, setDoubtError] = useState<string | null>(null);
  const [pinnedNotes, setPinnedNotes] = useState<PinnedDoubtNote[]>([]);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const stepTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const clearPlaybackTimers = useCallback(() => {
    if (stepTimerRef.current !== null) {
      window.clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const stopSpeech = useCallback(() => {
    clearPlaybackTimers();
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore synthesis errors in restricted WebViews
    }
  }, [clearPlaybackTimers]);

  const speakText = useCallback(
    (text: string, onDone?: () => void) => {
      if (!text.trim()) {
        onDone?.();
        return;
      }
      if (isMuted || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        advanceTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) onDone?.();
        }, Math.min(6000, Math.max(2400, text.length * 42)));
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = /english/i.test(language) ? 'en-IN' : 'hi-IN';
        utterance.rate = 0.98;
        utterance.pitch = 1.02;

        let finished = false;
        const finishOnce = () => {
          if (finished) return;
          finished = true;
          if (advanceTimerRef.current !== null) {
            window.clearTimeout(advanceTimerRef.current);
            advanceTimerRef.current = null;
          }
          if (mountedRef.current) onDone?.();
        };

        utterance.onend = finishOnce;
        utterance.onerror = finishOnce;
        window.speechSynthesis.speak(utterance);

        // Safety fallback in case browser speechSynthesis stalls without firing onend
        const maxWaitMs = Math.min(28000, Math.max(4500, text.length * 85));
        advanceTimerRef.current = window.setTimeout(finishOnce, maxWaitMs);
      } catch {
        onDone?.();
      }
    },
    [isMuted, language]
  );

  const loadLecture = useCallback(async () => {
    const cleanTopic = topic.trim();
    const hasImage = Boolean(imageBase64 && imageBase64.trim());
    if (!cleanTopic && !hasImage) {
      setError('Please provide a topic or question image to start the class.');
      return;
    }

    stopSpeech();
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setLoading(true);
    setError(null);
    setLecture(null);
    setSceneIdx(0);
    setVisibleStepsCount(0);
    setPausedForQuiz(false);
    setQuizSelectionByScene({});
    setPinnedNotes([]);
    setDoubtError(null);
    setIsPlaying(false);

    try {
      const userKey = getPersonalGeminiKey();
      let data: Partial<JeetInteractiveLecturePayload> & { error?: string; detail?: string };
      if (userKey) {
        data = (await directJeetLecture(
          userKey,
          {
            topic: cleanTopic || 'Explain the attached question image',
            classLevel,
            language,
            imageBase64: hasImage ? imageBase64 : undefined,
            imageMimeType: hasImage ? imageMimeType || 'image/jpeg' : undefined,
          },
          controller.signal
        )) as Partial<JeetInteractiveLecturePayload>;
      } else {
        const apiBase = getTutorApiBase();
        const res = await fetch(`${apiBase}/api/tutor/interactive-lecture`, {
          method: 'POST',
          headers: buildSmartboardHeaders(),
          body: JSON.stringify({
            topic: cleanTopic || 'Explain the attached question image',
            classLevel,
            language,
            imageBase64: hasImage ? imageBase64 : undefined,
            imageMimeType: hasImage ? imageMimeType || 'image/jpeg' : undefined,
          }),
          signal: controller.signal,
        });

        data = (await res.json().catch(() => ({}))) as Partial<JeetInteractiveLecturePayload> & {
          error?: string;
          detail?: string;
        };

        if (!res.ok) {
          throw new Error(data?.error || data?.detail || `Class could not start (${res.status})`);
        }
      }

      if (!Array.isArray(data.scenes) || data.scenes.length === 0) {
        throw new Error('Teacher returned an empty lecture. Please retry.');
      }

      if (!mountedRef.current || controller.signal.aborted) return;
      setLecture(data as JeetInteractiveLecturePayload);
      setSceneIdx(0);
      setVisibleStepsCount(1);
      setIsPlaying(true);
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Unable to start Live AI Class.';
      setError(msg);
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [classLevel, imageBase64, imageMimeType, language, stopSpeech, topic]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchAbortRef.current?.abort();
      stopSpeech();
    };
  }, [stopSpeech]);

  useEffect(() => {
    if (isOpen) {
      void loadLecture();
    } else {
      fetchAbortRef.current?.abort();
      stopSpeech();
      setIsPlaying(false);
    }
  }, [isOpen, loadLecture, stopSpeech]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopSpeech();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, stopSpeech]);

  const currentScene = lecture?.scenes[sceneIdx] ?? null;
  const totalScenes = lecture?.scenes.length ?? 0;
  const sceneQuizSelected = quizSelectionByScene[sceneIdx];
  const sceneQuizAnswered = typeof sceneQuizSelected === 'number';
  const scenePinnedNotes = useMemo(
    () => pinnedNotes.filter((n) => n.sceneIdx === sceneIdx),
    [pinnedNotes, sceneIdx]
  );

  const combinedHighlightTerms = useMemo(() => {
    const base = currentScene?.highlightTerms ?? [];
    const fromDoubts = scenePinnedNotes.map((n) => n.highlightTerm).filter(Boolean);
    return [...base, ...fromDoubts];
  }, [currentScene, scenePinnedNotes]);

  const svgDataUri = useMemo(
    () => toSafeSvgDataUri(currentScene?.simulationSvg),
    [currentScene?.simulationSvg]
  );

  // Progressive step reveal + voice narration when playing a scene
  useEffect(() => {
    if (!isOpen || !lecture || !currentScene || !isPlaying || pausedForQuiz) {
      return;
    }

    stopSpeech();

    const totalSteps = currentScene.boardSteps.length;
    setVisibleStepsCount((prev) => Math.max(1, Math.min(prev || 1, totalSteps || 1)));

    const revealNextStep = (stepNumber: number) => {
      if (!mountedRef.current) return;
      if (stepNumber > totalSteps) return;
      setVisibleStepsCount(stepNumber);
      if (stepNumber < totalSteps) {
        stepTimerRef.current = window.setTimeout(() => revealNextStep(stepNumber + 1), 1600);
      }
    };

    if (totalSteps > 1) {
      stepTimerRef.current = window.setTimeout(() => revealNextStep(2), 1400);
    }

    speakText(currentScene.speechText, () => {
      if (!mountedRef.current) return;
      setVisibleStepsCount(totalSteps);
      const hasUnansweredQuiz =
        Boolean(currentScene.comprehensionCheck) && typeof quizSelectionByScene[sceneIdx] !== 'number';
      if (hasUnansweredQuiz) {
        setPausedForQuiz(true);
        setIsPlaying(false);
        return;
      }
      if (sceneIdx < totalScenes - 1) {
        setSceneIdx((prev) => prev + 1);
        setVisibleStepsCount(1);
      } else {
        setIsPlaying(false);
      }
    });

    return () => {
      clearPlaybackTimers();
    };
  }, [
    clearPlaybackTimers,
    currentScene,
    isOpen,
    isPlaying,
    lecture,
    pausedForQuiz,
    quizSelectionByScene,
    sceneIdx,
    speakText,
    stopSpeech,
    totalScenes,
  ]);

  const goToScene = useCallback(
    (nextIndex: number, autoPlay = true) => {
      if (!lecture) return;
      const clamped = Math.max(0, Math.min(lecture.scenes.length - 1, nextIndex));
      stopSpeech();
      setSceneIdx(clamped);
      setPausedForQuiz(false);
      setDoubtError(null);
      setVisibleStepsCount(autoPlay ? 1 : lecture.scenes[clamped]?.boardSteps.length || 0);
      setIsPlaying(autoPlay);
    },
    [lecture, stopSpeech]
  );

  const handleTogglePlay = () => {
    if (!currentScene) return;
    if (pausedForQuiz && !sceneQuizAnswered) return;
    if (isPlaying) {
      stopSpeech();
      setIsPlaying(false);
    } else {
      setPausedForQuiz(false);
      setIsPlaying(true);
    }
  };

  const handleSelectQuizOption = (optionIndex: number) => {
    if (!currentScene?.comprehensionCheck || sceneQuizAnswered) return;
    stopSpeech();
    setQuizSelectionByScene((prev) => ({ ...prev, [sceneIdx]: optionIndex }));
    const isCorrect = optionIndex === currentScene.comprehensionCheck.correctIndex;
    const feedback = isCorrect
      ? `Shabash! Sahi jawab. ${currentScene.comprehensionCheck.explanation}`
      : `Koi baat nahi! ${currentScene.comprehensionCheck.explanation}`;
    speakText(feedback);
  };

  const handleContinueAfterQuiz = () => {
    stopSpeech();
    setPausedForQuiz(false);
    if (sceneIdx < totalScenes - 1) {
      setSceneIdx((prev) => prev + 1);
      setVisibleStepsCount(1);
      setIsPlaying(true);
    } else {
      setIsPlaying(false);
    }
  };

  const handleAskDoubt = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = doubtInput.trim();
    if (!q || !lecture || !currentScene || doubtBusy) return;

    stopSpeech();
    setIsPlaying(false);
    setDoubtBusy(true);
    setDoubtError(null);

    try {
      const userKey = getPersonalGeminiKey();
      let data: {
        speechReply?: string;
        addedBoardNote?: string;
        highlightTerm?: string;
        error?: string;
      };
      if (userKey) {
        data = await directJeetDoubt(userKey, {
          topicTitle: lecture.topicTitle,
          currentSceneTitle: currentScene.title,
          currentBoardSteps: currentScene.boardSteps,
          doubtQuestion: q,
          language,
        });
      } else {
        const apiBase = getTutorApiBase();
        const res = await fetch(`${apiBase}/api/tutor/lecture-doubt`, {
          method: 'POST',
          headers: buildSmartboardHeaders(),
          body: JSON.stringify({
            topicTitle: lecture.topicTitle,
            currentSceneTitle: currentScene.title,
            currentBoardSteps: currentScene.boardSteps,
            doubtQuestion: q,
            language,
          }),
        });

        data = (await res.json().catch(() => ({}))) as typeof data;

        if (!res.ok || !data.speechReply) {
          throw new Error(data.error || 'Could not answer your doubt right now.');
        }
      }

      if (!data.speechReply) {
        throw new Error('Could not answer your doubt right now.');
      }

      const note: PinnedDoubtNote = {
        id: `doubt-${Date.now()}`,
        sceneIdx,
        question: q,
        reply: data.speechReply,
        boardNote: data.addedBoardNote || `Doubt Clarified: ${q}`,
        highlightTerm: data.highlightTerm || '',
      };

      setPinnedNotes((prev) => [note, ...prev]);
      setDoubtInput('');
      setVisibleStepsCount(currentScene.boardSteps.length);
      speakText(data.speechReply);
    } catch (err) {
      setDoubtError(err instanceof Error ? err.message : 'Network error while asking doubt.');
    } finally {
      if (mountedRef.current) {
        setDoubtBusy(false);
      }
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live AI Class - Jeet Mode"
      data-testid="jeet-tutor-modal"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[#040310]/85 p-2 backdrop-blur-md sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopSpeech();
          onClose();
        }
      }}
    >
      <div className="flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-cyan-400/35 bg-gradient-to-b from-[#120d31] via-[#0c0824] to-[#08061a] text-white shadow-[0_24px_80px_rgba(34,211,238,0.22)]">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-purple-400/25 bg-[#16103b]/90 px-3 py-2.5 sm:px-5 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-300/40 bg-gradient-to-br from-cyan-500/30 via-fuchsia-500/25 to-purple-600/30">
              <GraduationCap className="h-5 w-5 text-cyan-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-sm font-extrabold text-white sm:text-base">
                  {formatCleanMathText(lecture?.topicTitle || topic || 'Live AI Class')}
                </h2>
                <span className="hidden shrink-0 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-200 sm:inline">
                  Jeet Mode
                </span>
              </div>
              <p className="truncate text-[11px] text-indigo-200/80">
                {lecture ? `${lecture.subject} · ${lecture.level}` : `${classLevel} · ${language}`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!isMuted) stopSpeech();
                setIsMuted((v) => !v);
              }}
              aria-label={isMuted ? 'Unmute teacher voice' : 'Mute teacher voice'}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-purple-400/30 bg-white/5 text-indigo-100 hover:border-cyan-400/50 hover:text-white"
            >
              {isMuted ? <VolumeX className="h-4 w-4 text-rose-300" /> : <Volume2 className="h-4 w-4 text-cyan-300" />}
            </button>
            <button
              type="button"
              onClick={() => void loadLecture()}
              disabled={loading}
              aria-label="Restart class"
              title="Restart / regenerate class"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-purple-400/30 bg-white/5 text-indigo-100 hover:border-cyan-400/50 hover:text-white disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                onClose();
              }}
              aria-label="Close Live AI Class"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-400/35 bg-rose-500/15 text-rose-100 hover:bg-rose-500/30"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-500/15 shadow-[0_0_28px_rgba(34,211,238,0.28)]">
                <Loader2 className="h-7 w-7 animate-spin text-cyan-300" />
              </div>
              <p className="mt-4 font-display text-base font-extrabold text-white">
                Preparing Your Interactive Class...
              </p>
              <p className="mt-1 max-w-sm text-xs text-indigo-200/80">
                Building progressive chalkboard steps, visual diagrams, and quick check-in questions.
              </p>
            </div>
          ) : error ? (
            <div className="mx-auto my-8 max-w-md rounded-2xl border border-rose-400/40 bg-rose-950/35 p-5 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-rose-300" />
              <p className="mt-2 text-sm font-bold text-white">Class could not load</p>
              <p className="mt-1 text-xs text-rose-200/85">{error}</p>
              <button
                type="button"
                data-testid="jeet-retry-btn"
                onClick={() => void loadLecture()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-fuchsia-600 px-4 py-2 text-xs font-extrabold text-white shadow-[0_0_18px_rgba(34,211,238,0.35)] hover:brightness-110"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Class</span>
              </button>
            </div>
          ) : lecture && currentScene ? (
            <div className="space-y-3.5">
              {/* Scene Progress Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                {lecture.scenes.map((sc, idx) => {
                  const isActive = idx === sceneIdx;
                  const isCompleted = idx < sceneIdx || typeof quizSelectionByScene[idx] === 'number';
                  return (
                    <button
                      key={`scene-${sc.sceneNumber}-${idx}`}
                      type="button"
                      onClick={() => goToScene(idx, true)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold transition ${
                        isActive
                          ? 'border-cyan-300 bg-gradient-to-r from-cyan-500/35 to-fuchsia-500/35 text-white shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                          : isCompleted
                            ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                            : 'border-purple-400/25 bg-white/5 text-indigo-200/80 hover:border-purple-300/45'
                      }`}
                    >
                      <span>{idx + 1}</span>
                      <span className="hidden max-w-[110px] truncate sm:inline">
                        {formatCleanMathText(sc.title)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Digital Chalkboard Card */}
              <div className="rounded-2xl border border-cyan-400/30 bg-[#090d22] p-3.5 shadow-inner sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-2.5">
                  <div className="min-w-0">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-300">
                      Scene {sceneIdx + 1} of {totalScenes}
                    </span>
                    <h3
                      data-testid="jeet-scene-title"
                      className="font-display text-base font-extrabold text-white sm:text-lg"
                    >
                      {formatCleanMathText(currentScene.title)}
                    </h3>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => goToScene(sceneIdx - 1, true)}
                      disabled={sceneIdx === 0}
                      aria-label="Previous scene"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-indigo-100 hover:bg-white/10 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-600 px-3 text-xs font-extrabold text-white hover:brightness-110"
                    >
                      {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{isPlaying ? 'Pause' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => goToScene(sceneIdx + 1, true)}
                      disabled={sceneIdx >= totalScenes - 1 || (pausedForQuiz && !sceneQuizAnswered)}
                      aria-label="Next scene"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-indigo-100 hover:bg-white/10 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Main Board Content: Steps + Safe Diagram */}
                <div className={`mt-3.5 grid gap-4 ${svgDataUri ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
                  <div className="space-y-2.5">
                    {currentScene.boardSteps.map((step, idx) => {
                      const revealed = idx < Math.max(1, visibleStepsCount);
                      return (
                        <div
                          key={`step-${idx}`}
                          className={`rounded-xl border px-3 py-2.5 text-sm leading-relaxed transition-all duration-300 ${
                            revealed
                              ? 'translate-y-0 border-purple-400/25 bg-[#121633] text-slate-100 opacity-100'
                              : 'pointer-events-none translate-y-1 border-transparent bg-white/5 text-slate-500 opacity-35'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-cyan-500/20 font-mono text-[11px] font-bold text-cyan-200">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1 break-words">
                              {revealed
                                ? renderHighlightedLine(step, combinedHighlightTerms)
                                : 'Writing next step...'}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Highlight Terms Strip */}
                    {combinedHighlightTerms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-amber-300/90">
                          Key Terms:
                        </span>
                        {Array.from(new Set(combinedHighlightTerms)).slice(0, 6).map((term) => (
                          <span
                            key={term}
                            className="rounded-md border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200"
                          >
                            {formatCleanMathText(term)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Safe SVG Simulation rendered inside isolated <img> data URI on dark cosmic #070518 canvas */}
                  {svgDataUri && (
                    <div
                      data-testid="jeet-svg-diagram"
                      className="flex w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-cyan-400/20 bg-[#070518] p-3"
                    >
                      <img
                        src={svgDataUri}
                        alt={`${formatCleanMathText(currentScene.title)} visual diagram`}
                        className="h-auto max-h-48 w-full max-w-md bg-[#070518] object-contain"
                      />
                      <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-300/80">
                        Visual Board Diagram
                      </span>
                    </div>
                  )}
                </div>

                {/* Teacher Spoken Narration Caption */}
                <div className="mt-3.5 rounded-xl border border-fuchsia-400/25 bg-fuchsia-950/20 px-3 py-2.5 text-xs leading-relaxed text-indigo-100 sm:text-sm">
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-fuchsia-300">
                    <Sparkles className="h-3 w-3" />
                    <span>Teacher Narration</span>
                  </div>
                  <p>{formatCleanMathText(currentScene.speechText)}</p>
                </div>

                {/* Pinned Barge-in Doubt Notes for Current Scene */}
                {scenePinnedNotes.length > 0 && (
                  <div className="mt-3 space-y-2" data-testid="jeet-doubt-reply">
                    {scenePinnedNotes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-xl border border-emerald-400/35 bg-emerald-950/25 p-3 text-xs text-emerald-50"
                      >
                        <p className="font-bold text-emerald-300">
                          Doubt: {formatCleanMathText(note.question)}
                        </p>
                        <p className="mt-1 text-slate-100">{formatCleanMathText(note.reply)}</p>
                        <p className="mt-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-1 font-semibold text-amber-200">
                          Board Note: {formatCleanMathText(note.boardNote)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Comprehension Check MCQ Auto-Pause Card */}
              {currentScene.comprehensionCheck && (
                <div
                  data-testid="jeet-quiz-block"
                  className={`rounded-2xl border p-3.5 sm:p-4 ${
                    pausedForQuiz && !sceneQuizAnswered
                      ? 'border-amber-400/60 bg-amber-950/25 shadow-[0_0_24px_rgba(251,191,36,0.2)]'
                      : 'border-purple-400/30 bg-[#140e34]/90'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-300">
                    <HelpCircle className="h-4 w-4" />
                    <span>Quick Concept Check</span>
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-white">
                    {formatCleanMathText(currentScene.comprehensionCheck.question)}
                  </p>

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {currentScene.comprehensionCheck.options.map((option, idx) => {
                      const isSelected = sceneQuizSelected === idx;
                      const isCorrect = idx === currentScene.comprehensionCheck?.correctIndex;
                      let optionClass =
                        'border-purple-400/30 bg-white/5 text-indigo-100 hover:border-cyan-400/60 hover:bg-cyan-500/10';
                      if (sceneQuizAnswered) {
                        if (isCorrect) {
                          optionClass = 'border-emerald-400 bg-emerald-500/20 text-emerald-100';
                        } else if (isSelected) {
                          optionClass = 'border-rose-400 bg-rose-500/20 text-rose-100';
                        } else {
                          optionClass = 'border-white/10 bg-white/5 text-slate-400 opacity-70';
                        }
                      }
                      return (
                        <button
                          key={`opt-${idx}`}
                          type="button"
                          disabled={sceneQuizAnswered}
                          onClick={() => handleSelectQuizOption(idx)}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition sm:text-sm ${optionClass}`}
                        >
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-black/25 font-mono text-[11px] font-bold">
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="min-w-0 flex-1 break-words">
                            {formatCleanMathText(option)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {sceneQuizAnswered && (
                    <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-cyan-400/25 bg-[#0a1026] p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-2 text-xs text-slate-100">
                        <CheckCircle2
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            sceneQuizSelected === currentScene.comprehensionCheck.correctIndex
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }`}
                        />
                        <p>{formatCleanMathText(currentScene.comprehensionCheck.explanation)}</p>
                      </div>
                      <button
                        type="button"
                        data-testid="jeet-continue-btn"
                        onClick={handleContinueAfterQuiz}
                        className="shrink-0 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:brightness-110"
                      >
                        {sceneIdx < totalScenes - 1 ? 'Continue Class →' : 'Finish Class'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Always-Available Anytime Barge-in Doubt Bar */}
        <footer className="shrink-0 border-t border-purple-400/25 bg-[#120d30]/95 px-3 py-2.5 sm:px-5 sm:py-3">
          {doubtError && (
            <p className="mb-1.5 text-[11px] font-semibold text-rose-300">{doubtError}</p>
          )}
          <form onSubmit={(e) => void handleAskDoubt(e)} className="flex items-center gap-2">
            <input
              type="text"
              data-testid="jeet-doubt-input"
              value={doubtInput}
              onChange={(e) => setDoubtInput(e.target.value)}
              disabled={!lecture || doubtBusy}
              placeholder="Interrupt & ask a doubt anytime (e.g. Yeh step kaise aaya?)..."
              className="min-w-0 flex-1 rounded-xl border border-purple-400/35 bg-[#0a0820] px-3 py-2 text-xs text-white placeholder:text-indigo-300/60 focus:border-cyan-400 focus:outline-none disabled:opacity-50 sm:text-sm"
            />
            <button
              type="submit"
              data-testid="jeet-doubt-submit"
              disabled={!lecture || !doubtInput.trim() || doubtBusy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 via-purple-600 to-fuchsia-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-[0_0_14px_rgba(168,85,247,0.4)] hover:brightness-110 disabled:opacity-45"
            >
              {doubtBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Ask Doubt</span>
            </button>
          </form>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default JeetInteractiveTutorModal;
