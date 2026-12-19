import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchSmartboardAnimation,
  fetchSmartboardSolution,
  type FetchSmartboardSolveOptions,
  type SmartboardAnimateResponse,
  type SmartboardSolveResponse,
} from '../services/smartboardApi';
import type { AnimateStatus } from '../components/SmartboardAnimationPlayer';

export type VoiceStatus = 'idle' | 'connecting' | 'live' | 'fallback-tts' | 'muted';

export function useSmartboardController(
  connectLiveVoiceFn?: (narrationScript: string, signal: AbortSignal) => Promise<void>
) {
  const [activeQuestion, setActiveQuestion] = useState('');
  const [solveLoading, setSolveLoading] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [solveData, setSolveData] = useState<SmartboardSolveResponse | null>(null);

  // Decoupled Voice State (never blocks Steps, Solution, or Board)
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('idle');

  // 4-State Non-Blocking Animate Feature
  const [animateStatus, setAnimateStatus] = useState<AnimateStatus>('idle');
  const [animateError, setAnimateError] = useState<string | null>(null);
  const [animationData, setAnimationData] = useState<SmartboardAnimateResponse | null>(null);
  const [showAnimationView, setShowAnimationView] = useState(false);

  const solveAbortRef = useRef<AbortController | null>(null);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const voiceGenRef = useRef(0);
  const animAbortRef = useRef<AbortController | null>(null);
  const animationCacheRef = useRef<Map<string, SmartboardAnimateResponse>>(new Map());

  const stopBrowserTts = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const speakWithBrowserFallback = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) {
      setVoiceStatus('muted');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN';
      utter.rate = 0.98;
      utter.onstart = () => setVoiceStatus('fallback-tts');
      utter.onend = () => setVoiceStatus('idle');
      utter.onerror = () => setVoiceStatus('muted');
      window.speechSynthesis.speak(utter);
    } catch {
      setVoiceStatus('muted');
    }
  }, []);

  const resetAnimationState = useCallback(() => {
    animAbortRef.current?.abort();
    animAbortRef.current = null;
    setAnimateStatus('idle');
    setAnimateError(null);
    setAnimationData(null);
    setShowAnimationView(false);
  }, []);

  const syncCachedAnimationForQuestion = useCallback((questionText: string) => {
    const key = questionText.trim().toLowerCase();
    if (!key) return;
    const cachedAnim = animationCacheRef.current.get(key);
    if (cachedAnim) {
      setAnimationData(cachedAnim);
      setAnimateStatus('ready');
    }
  }, []);

  const resetAllForNewQuestion = useCallback(() => {
    voiceGenRef.current += 1;
    solveAbortRef.current?.abort();
    voiceAbortRef.current?.abort();
    animAbortRef.current?.abort();
    stopBrowserTts();

    setSolveError(null);
    setSolveData(null);
    setVoiceStatus('idle');
    setAnimateStatus('idle');
    setAnimateError(null);
    setAnimationData(null);
    setShowAnimationView(false);
  }, [stopBrowserTts]);

  const startVoiceForNarration = useCallback(
    (narrationScript: string, enableVoice = true) => {
      const cleaned = narrationScript.trim();
      if (!enableVoice || !cleaned) return;

      const currentGen = ++voiceGenRef.current;
      voiceAbortRef.current?.abort();
      if (connectLiveVoiceFn) {
        const vController = new AbortController();
        voiceAbortRef.current = vController;
        setVoiceStatus('connecting');

        const voiceTimeout = window.setTimeout(() => {
          vController.abort();
        }, 12_000);

        connectLiveVoiceFn(cleaned, vController.signal)
          .then(() => {
            window.clearTimeout(voiceTimeout);
            if (!vController.signal.aborted && voiceGenRef.current === currentGen) {
              setVoiceStatus('live');
            }
          })
          .catch(() => {
            window.clearTimeout(voiceTimeout);
            if (voiceGenRef.current !== currentGen) return;
            // Graceful fallback to browser TTS without showing blocking errors
            speakWithBrowserFallback(cleaned);
          });
      } else {
        speakWithBrowserFallback(cleaned);
      }
    },
    [connectLiveVoiceFn, speakWithBrowserFallback]
  );

  /**
   * Step A: Solve via fast REST waterfall -> immediately renders Board, Steps, Solution.
   * Step B: Optionally trigger Live Voice with strict 12s timeout + TTS fallback.
   */
  const runQuestion = useCallback(
    async (
      question: string,
      enableVoice = true,
      solveOptions?: FetchSmartboardSolveOptions
    ): Promise<SmartboardSolveResponse | null> => {
      const trimmed = question.trim();
      const hasImages = Boolean(solveOptions?.images && solveOptions.images.length > 0);
      if (!trimmed && !hasImages) return null;

      resetAllForNewQuestion();
      if (trimmed) {
        setActiveQuestion(trimmed);
        syncCachedAnimationForQuestion(trimmed);
      }
      setSolveLoading(true);

      const controller = new AbortController();
      solveAbortRef.current = controller;

      try {
        const result = await fetchSmartboardSolution(
          trimmed,
          'hinglish',
          controller.signal,
          solveOptions
        );
        if (controller.signal.aborted) return null;

        const cleanQ = (result.questionClean || trimmed).trim();
        if (cleanQ) {
          setActiveQuestion(cleanQ);
          syncCachedAnimationForQuestion(cleanQ);
        }

        setSolveData(result);
        setSolveLoading(false);

        // Decoupled Voice: never blocks Steps / Solution / Board
        if (enableVoice && result.narrationScript) {
          startVoiceForNarration(result.narrationScript, true);
        }

        return result;
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return null;
        setSolveLoading(false);
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Solution load nahi ho paya. Retry karein.';
        setSolveError(message);
        return null;
      }
    },
    [resetAllForNewQuestion, startVoiceForNarration, syncCachedAnimationForQuestion]
  );

  /**
   * Non-blocking background Animation generator (triggered only when user clicks Animate).
   */
  const handleAnimateButtonClick = useCallback(
    async (overrideQuestion?: string, overrideStepsSummary?: string, isEmbeddedOverlay?: boolean) => {
      const targetQuestion = (overrideQuestion ?? activeQuestion).trim();
      if (!targetQuestion) return;

      const cacheKey = targetQuestion.toLowerCase();
      const cached = animationCacheRef.current.get(cacheKey);

      // If already generated -> open player immediately
      if ((animateStatus === 'ready' && animationData) || cached) {
        if (cached && !animationData) {
          setAnimationData(cached);
          setAnimateStatus('ready');
        }
        setShowAnimationView(true);
        return;
      }

      // Prevent duplicate clicks while generating
      if (animateStatus === 'generating') return;

      animAbortRef.current?.abort();
      const controller = new AbortController();
      animAbortRef.current = controller;

      setAnimateStatus('generating');
      setAnimateError(null);

      try {
        const stepsSummary =
          overrideStepsSummary ??
          (solveData
            ? `${solveData.steps
                .map((s) => `${s.stepNumber}. ${s.title}: ${s.explanation}`)
                .join('\n')}\nFinal Answer: ${solveData.finalAnswer}`
            : undefined);

        const anim = await fetchSmartboardAnimation(
          targetQuestion,
          stepsSummary,
          controller.signal,
          isEmbeddedOverlay
        );
        if (controller.signal.aborted) return;
        animationCacheRef.current.set(cacheKey, anim);
        setAnimationData(anim);
        setAnimateStatus('ready');
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setAnimateStatus('error');
        setAnimateError(
          err instanceof Error && err.message ? err.message : 'Animation generate nahi ho paya'
        );
      }
    },
    [activeQuestion, animateStatus, animationData, solveData]
  );

  const regenerateAnimation = useCallback(
    async (overrideQuestion?: string, overrideStepsSummary?: string, isEmbeddedOverlay?: boolean) => {
      const targetQuestion = (overrideQuestion ?? activeQuestion).trim();
      if (!targetQuestion) return;
      animationCacheRef.current.delete(targetQuestion.toLowerCase());
      animAbortRef.current?.abort();
      const controller = new AbortController();
      animAbortRef.current = controller;
      setShowAnimationView(false);
      setAnimateStatus('generating');
      setAnimateError(null);
      setAnimationData(null);

      try {
        const anim = await fetchSmartboardAnimation(
          targetQuestion,
          overrideStepsSummary,
          controller.signal,
          isEmbeddedOverlay
        );
        if (controller.signal.aborted) return;
        animationCacheRef.current.set(targetQuestion.toLowerCase(), anim);
        setAnimationData(anim);
        setAnimateStatus('ready');
        setShowAnimationView(true);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setAnimateStatus('error');
        setAnimateError(
          err instanceof Error && err.message ? err.message : 'Animation generate nahi ho paya'
        );
      }
    },
    [activeQuestion]
  );

  useEffect(() => {
    return () => {
      solveAbortRef.current?.abort();
      voiceAbortRef.current?.abort();
      animAbortRef.current?.abort();
      stopBrowserTts();
    };
  }, [stopBrowserTts]);

  return {
    activeQuestion,
    setActiveQuestion,
    solveLoading,
    solveError,
    setSolveError,
    solveData,
    setSolveData,
    voiceStatus,
    setVoiceStatus,
    animateStatus,
    setAnimateStatus,
    animateError,
    animationData,
    showAnimationView,
    setShowAnimationView,
    runQuestion,
    startVoiceForNarration,
    resetAllForNewQuestion,
    resetAnimationState,
    syncCachedAnimationForQuestion,
    handleAnimateButtonClick,
    regenerateAnimation,
  };
}
