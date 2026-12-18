import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  FileText,
  Flag,
  LayoutGrid,
  Loader2,
  Play,
  Send,
  ShieldAlert,
  Sliders,
  Trophy,
  X,
} from 'lucide-react';
import type {
  CbtQuestionStatus,
  ExamMarkingScheme,
  ExamPresetId,
  FriendChallenge,
  QuizAttemptSummary,
  QuizFile,
} from '../types';
import { api } from '../services/api';
import {
  computeCbtStatusCounts,
  evaluateCbtQuiz,
  formatMarkValue,
  getCbtQuestionStatus,
} from '../utils/quizLogic';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import { QuizResultAnalysis } from './QuizResultAnalysis';
import { QuizShareExportModal } from './QuizShareExportModal';

interface QuizRunnerProps {
  quiz: QuizFile;
  userName: string | null;
  activeChallenge?: FriendChallenge | null;
  autoStartChallenge?: boolean;
  challengePlayerName?: string | null;
  onChallengeSubmitted?: (payload: {
    challenge: FriendChallenge;
    scorePercent: number;
  }) => void;
  onChallengeUpdated?: (updatedChallenge: FriendChallenge) => void;
  onToggleBookmark: (questionId: string, bookmarked: boolean) => Promise<void>;
  onRecordAttempt: (payload: {
    mode: 'practice' | 'exam';
    durationSeconds: number;
    answers: Array<{ questionId: string; selectedIndex: number }>;
  }) => Promise<QuizAttemptSummary | null>;
  onBackToCapture: () => void;
  onBackToQuizzes: () => void;
  onGoHome: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

type PaletteFilter = 'all' | 'marked' | 'unanswered' | 'topic';

const FONT_SIZE_STEPS = [
  { label: 'Compact', question: 'text-base sm:text-lg', option: 'text-sm' },
  { label: 'Default', question: 'text-lg sm:text-xl', option: 'text-sm sm:text-base' },
  { label: 'Large', question: 'text-xl sm:text-2xl', option: 'text-base sm:text-lg' },
  { label: 'Extra Large', question: 'text-2xl sm:text-[26px]', option: 'text-lg sm:text-xl' },
] as const;

function buildDefaultScheme(presetId: ExamPresetId, questionCount: number): ExamMarkingScheme {
  const safeCount = Math.max(1, questionCount);
  switch (presetId) {
    case 'practice':
      return {
        presetId: 'practice',
        label: 'Practice Mode (+1 / 0)',
        correctMarks: 1,
        negativeMarks: 0,
        timerMode: 'untimed',
        durationMinutes: Math.max(10, safeCount * 2),
      };
    case 'ssc':
      return {
        presetId: 'ssc',
        label: 'SSC / Banking (+2 / -0.5)',
        correctMarks: 2,
        negativeMarks: 0.5,
        timerMode: 'timed',
        durationMinutes: Math.max(5, Math.ceil(safeCount * 1)),
      };
    case 'neet_jee':
      return {
        presetId: 'neet_jee',
        label: 'NEET / JEE (+4 / -1)',
        correctMarks: 4,
        negativeMarks: 1,
        timerMode: 'timed',
        durationMinutes: Math.max(5, Math.ceil(safeCount * 1.2)),
      };
    case 'custom':
      return {
        presetId: 'custom',
        label: 'Custom Mock Test',
        correctMarks: 1,
        negativeMarks: 0.25,
        timerMode: 'timed',
        durationMinutes: Math.max(5, Math.ceil(safeCount * 1.5)),
      };
    case 'board':
    default:
      return {
        presetId: 'board',
        label: 'Board Exam (+1 / 0)',
        correctMarks: 1,
        negativeMarks: 0,
        timerMode: 'timed',
        durationMinutes: Math.max(5, Math.ceil(safeCount * 1.5)),
      };
  }
}

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function QuizRunner({
  quiz,
  userName,
  activeChallenge = null,
  autoStartChallenge = false,
  challengePlayerName = null,
  onChallengeSubmitted,
  onChallengeUpdated,
  onToggleBookmark,
  onRecordAttempt,
  onBackToCapture,
  onBackToQuizzes,
  onGoHome,
}: QuizRunnerProps) {
  const effectivePlayerName =
    challengePlayerName?.trim() || userName?.trim() || 'Guest Student';

  // Exam / Mock Test Mode Configuration (pre-start setup screen)
  const [examStarted, setExamStarted] = useState<boolean>(
    () => Boolean(autoStartChallenge && activeChallenge)
  );
  const [markingScheme, setMarkingScheme] = useState<ExamMarkingScheme>(() =>
    activeChallenge?.markingScheme
      ? { ...activeChallenge.markingScheme }
      : buildDefaultScheme('board', quiz.questions.length)
  );
  const [shareModalTab, setShareModalTab] = useState<'pdf' | 'challenge' | null>(null);
  const [liveChallenge, setLiveChallenge] = useState<FriendChallenge | null>(activeChallenge);

  const totalExamSeconds = useMemo(
    () => Math.max(60, Math.round(markingScheme.durationMinutes * 60)),
    [markingScheme.durationMinutes]
  );

  const [remainingSeconds, setRemainingSeconds] = useState<number>(totalExamSeconds);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [markedIds, setMarkedIds] = useState<Set<string>>(() => new Set());
  const [visitedIds, setVisitedIds] = useState<Set<string>>(() =>
    quiz.questions[0] ? new Set([quiz.questions[0].id]) : new Set()
  );

  const [fontStep, setFontStep] = useState<number>(1);
  const [paletteFilter, setPaletteFilter] = useState<PaletteFilter>('all');
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<string>('all');
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState<boolean>(false);

  const [submitModalOpen, setSubmitModalOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [finalDurationSec, setFinalDurationSec] = useState<number>(0);

  const startedAtRef = useRef<number>(Date.now());
  const submittedRef = useRef<boolean>(false);

  // Reset exam cleanly whenever quiz ID or challenge code changes (never reset mid-exam when background captures append questions)
  const challengeCode = activeChallenge?.code ?? null;
  useEffect(() => {
    const nextScheme = activeChallenge?.markingScheme
      ? { ...activeChallenge.markingScheme }
      : buildDefaultScheme('board', quiz.questions.length);
    setLiveChallenge(activeChallenge);
    setMarkingScheme(nextScheme);
    setExamStarted(Boolean(autoStartChallenge && activeChallenge));
    setCurrentIndex(0);
    setAnswers({});
    setMarkedIds(new Set());
    setVisitedIds(quiz.questions[0] ? new Set([quiz.questions[0].id]) : new Set());
    setRemainingSeconds(Math.max(60, Math.round(nextScheme.durationMinutes * 60)));
    setElapsedSeconds(0);
    setPaletteFilter('all');
    setSelectedTopicFilter('all');
    setSubmitModalOpen(false);
    setSubmitted(false);
    submittedRef.current = false;
    startedAtRef.current = Date.now();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz.id, challengeCode, autoStartChallenge]);

  const currentQuestion = quiz.questions[currentIndex];

  // Mark current question as visited whenever index changes
  useEffect(() => {
    if (!currentQuestion || !examStarted) return;
    setVisitedIds((prev) => {
      if (prev.has(currentQuestion.id)) return prev;
      const next = new Set(prev);
      next.add(currentQuestion.id);
      return next;
    });
  }, [currentQuestion?.id, examStarted]);

  const handleStartExam = () => {
    setRemainingSeconds(Math.max(60, Math.round(markingScheme.durationMinutes * 60)));
    setElapsedSeconds(0);
    startedAtRef.current = Date.now();
    submittedRef.current = false;
    setSubmitted(false);
    setExamStarted(true);
  };

  const handleFinalSubmit = useCallback(async () => {
    if (submittedRef.current || quiz.questions.length === 0) return;
    submittedRef.current = true;
    setSubmitModalOpen(false);
    setSubmitting(true);

    const duration = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
    setFinalDurationSec(duration);

    try {
      const payloadAnswers = Object.entries(answers).map(([questionId, selectedIndex]) => ({
        questionId,
        selectedIndex,
      }));
      await onRecordAttempt({
        mode: markingScheme.timerMode === 'timed' ? 'exam' : 'practice',
        durationSeconds: duration,
        answers: payloadAnswers,
      });

      // If this attempt belongs to a Friend Challenge, submit raw answers for authoritative server-side scoring
      if (liveChallenge?.code) {
        const localEval = evaluateCbtQuiz(quiz.questions, answers, quiz.subject, markingScheme);
        const updated = await api.submitChallengeScore(liveChallenge.code, {
          playerName: effectivePlayerName,
          answers: payloadAnswers,
          durationSeconds: duration,
        });
        const finalChallenge = updated ?? liveChallenge;
        if (updated) {
          setLiveChallenge(updated);
          onChallengeUpdated?.(updated);
        }
        onChallengeSubmitted?.({
          challenge: finalChallenge,
          scorePercent: localEval.scorePercent,
        });
      }

      setSubmitted(true);
    } catch {
      submittedRef.current = false;
    } finally {
      setSubmitting(false);
    }
  }, [
    answers,
    effectivePlayerName,
    liveChallenge,
    markingScheme,
    onChallengeSubmitted,
    onChallengeUpdated,
    onRecordAttempt,
    quiz.questions,
    quiz.subject,
  ]);

  // Live countdown / elapsed timer with auto-submit at 00:00 in Timed Exam Mode
  useEffect(() => {
    if (!examStarted || submitted || quiz.questions.length === 0) return;

    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      if (markingScheme.timerMode === 'timed') {
        setRemainingSeconds((prev) => {
          if (prev <= 1) {
            window.clearInterval(interval);
            void handleFinalSubmit();
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [examStarted, submitted, quiz.questions.length, markingScheme.timerMode, handleFinalSubmit]);

  // Keyboard shortcuts: 1-4 select option, Left/Right navigate Previous/Next
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!examStarted || submitted || submitModalOpen || !currentQuestion) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key >= '1' && e.key <= '4') {
        const optionIdx = Number(e.key) - 1;
        setAnswers((prev) => ({ ...prev, [currentQuestion.id]: optionIdx }));
      } else if (e.key === 'ArrowRight' && currentIndex < quiz.questions.length - 1) {
        setCurrentIndex((i) => i + 1);
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        setCurrentIndex((i) => i - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [examStarted, submitted, submitModalOpen, currentQuestion, currentIndex, quiz.questions.length]);

  const statusCounts = useMemo(
    () => computeCbtStatusCounts(quiz.questions, answers, markedIds, visitedIds),
    [quiz.questions, answers, markedIds, visitedIds]
  );

  const uniqueTopics = useMemo(() => {
    const set = new Set<string>();
    quiz.questions.forEach((q) => {
      if (q.conceptTag) set.add(q.conceptTag);
    });
    return Array.from(set);
  }, [quiz.questions]);

  const paletteItems = useMemo(() => {
    return quiz.questions
      .map((q, idx) => ({
        question: q,
        index: idx,
        status: getCbtQuestionStatus(q.id, answers, markedIds, visitedIds),
      }))
      .filter((item) => {
        if (paletteFilter === 'marked') {
          return item.status === 'marked' || item.status === 'answered_marked';
        }
        if (paletteFilter === 'unanswered') {
          return (
            item.status === 'not_answered' ||
            item.status === 'not_visited' ||
            item.status === 'marked'
          );
        }
        if (paletteFilter === 'topic' && selectedTopicFilter !== 'all') {
          return item.question.conceptTag === selectedTopicFilter;
        }
        return true;
      });
  }, [quiz.questions, answers, markedIds, visitedIds, paletteFilter, selectedTopicFilter]);

  const handleSelectOption = (idx: number) => {
    if (!currentQuestion) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: idx }));
  };

  const handleClearResponse = () => {
    if (!currentQuestion) return;
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[currentQuestion.id];
      return next;
    });
  };

  const handleMarkForReviewAndNext = () => {
    if (!currentQuestion) return;
    setMarkedIds((prev) => {
      const next = new Set(prev);
      next.add(currentQuestion.id);
      return next;
    });
    if (currentIndex < quiz.questions.length - 1) {
      setCurrentIndex((i) => i + 1);
    }
  };

  const handleSaveAndNext = () => {
    if (!currentQuestion) return;
    setMarkedIds((prev) => {
      if (!prev.has(currentQuestion.id)) return prev;
      const next = new Set(prev);
      next.delete(currentQuestion.id);
      return next;
    });
    if (currentIndex < quiz.questions.length - 1) {
      setCurrentIndex((i) => i + 1);
    } else {
      setSubmitModalOpen(true);
    }
  };

  const handleRetake = () => {
    setAnswers({});
    setMarkedIds(new Set());
    setVisitedIds(quiz.questions[0] ? new Set([quiz.questions[0].id]) : new Set());
    setCurrentIndex(0);
    setRemainingSeconds(Math.max(60, Math.round(markingScheme.durationMinutes * 60)));
    setElapsedSeconds(0);
    setSubmitted(false);
    submittedRef.current = false;
    setExamStarted(false);
  };

  if (quiz.questions.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          This quiz file has no questions yet
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Capture a lecture screen, upload textbook photos or videos, or generate an AI quiz to start practicing.
        </p>
        <button
          type="button"
          onClick={onBackToCapture}
          className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Open Start Studying
        </button>
      </div>
    );
  }

  if (submitted) {
    return (
      <QuizResultAnalysis
        quiz={quiz}
        answers={answers}
        durationSeconds={finalDurationSec}
        userName={liveChallenge ? effectivePlayerName : userName}
        markingScheme={markingScheme}
        activeChallenge={liveChallenge}
        onChallengeUpdated={(updated) => {
          setLiveChallenge(updated);
          onChallengeUpdated?.(updated);
        }}
        onRetakeQuiz={handleRetake}
        onBackToQuizzes={onBackToQuizzes}
        onGoHome={onGoHome}
      />
    );
  }

  // --- Pre-Start Exam / Mock Test Mode Setup Screen ---
  if (!examStarted) {
    const maxMarks = Math.round(quiz.questions.length * markingScheme.correctMarks * 100) / 100;
    const isLockedByChallenge = Boolean(liveChallenge);

    const presets: Array<{
      id: ExamPresetId;
      title: string;
      subtitle: string;
      rule: string;
    }> = [
      {
        id: 'board',
        title: 'Board Exam',
        subtitle: 'Standard timed exam paper',
        rule: '+1 / 0 · Timed',
      },
      {
        id: 'neet_jee',
        title: 'NEET / JEE Mock',
        subtitle: 'NTA negative marking pattern',
        rule: '+4 / -1 · Timed',
      },
      {
        id: 'ssc',
        title: 'SSC / Banking',
        subtitle: '1/4th negative marking',
        rule: '+2 / -0.5 · Timed',
      },
      {
        id: 'practice',
        title: 'Practice Mode',
        subtitle: 'No countdown, relaxed revision',
        rule: '+1 / 0 · Untimed',
      },
      {
        id: 'custom',
        title: 'Custom Exam',
        subtitle: 'Pick your own marks & timer',
        rule: 'Custom rules',
      },
    ];

    return (
      <div data-quiz-section="true" className="mx-auto w-full max-w-3xl px-4 py-6 pb-28 sm:px-6 lg:pb-16">
        <div className="mb-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackToQuizzes}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-purple-500/30 dark:bg-[#110d2e] dark:text-indigo-100 dark:hover:bg-purple-900/40"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShareModalTab('pdf')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-purple-400 dark:border-purple-500/30 dark:bg-[#110d2e] dark:text-indigo-100"
            >
              <FileText className="h-3.5 w-3.5 text-purple-500 dark:text-cyan-400" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setShareModalTab('challenge')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
            >
              <Trophy className="h-3.5 w-3.5" />
              <span>Challenge Friend</span>
            </button>
          </div>
        </div>

        {/* Friend Challenge Banner when opened via Challenge Link/Code */}
        {liveChallenge && (
          <div className="mb-4 rounded-2xl border border-amber-400/45 bg-gradient-to-r from-amber-500/15 via-rose-500/15 to-purple-500/15 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-500 dark:text-amber-300">
                  <Trophy className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                    Friend Challenge · Code {liveChallenge.code}
                  </p>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {liveChallenge.challengerName} challenged you to beat their score!
                  </p>
                </div>
              </div>
              {liveChallenge.challengerScore && (
                <div className="rounded-xl bg-black/25 px-3 py-1.5 text-right">
                  <p className="text-[10px] font-medium text-amber-200">Target Score</p>
                  <p className="font-mono text-sm font-bold tabular-nums text-white">
                    {formatMarkValue(liveChallenge.challengerScore.score)} /{' '}
                    {formatMarkValue(liveChallenge.challengerScore.maxScore)} (
                    {liveChallenge.challengerScore.scorePercent}%)
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Main Exam Configuration Card */}
        <section className="glass-card overflow-hidden rounded-3xl border border-slate-200 p-5 shadow-xl sm:p-6 dark:border-purple-500/30">
          <div className="border-b border-slate-200 pb-4 dark:border-purple-500/20">
            <p className="text-xs font-medium text-slate-500 dark:text-indigo-200/75">
              {quiz.subject} · {quiz.questions.length} Questions · Max {formatMarkValue(maxMarks)} Marks
            </p>
            <h1 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
              {quiz.title}
            </h1>
          </div>

          {/* Exam Preset Selector */}
          <div className="mt-5">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-white">
                <Award className="h-4 w-4 text-purple-500 dark:text-cyan-400" aria-hidden="true" />
                <span>Select Exam / Mock Test Mode</span>
              </h2>
              {isLockedByChallenge && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
                  Locked to challenge rules
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {presets.map((preset) => {
                const isSelected = markingScheme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isLockedByChallenge}
                    onClick={() =>
                      setMarkingScheme(buildDefaultScheme(preset.id, quiz.questions.length))
                    }
                    className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all disabled:opacity-65 ${
                      isSelected
                        ? 'btn-selected-red-glow border-rose-400'
                        : 'border-slate-200 bg-white hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#0d0928] dark:hover:border-cyan-400/50'
                    }`}
                  >
                    <span
                      className={`text-xs font-bold ${
                        isSelected ? 'text-white' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {preset.title}
                    </span>
                    <span
                      className={`mt-0.5 text-[11px] ${
                        isSelected ? 'text-rose-100/90' : 'text-slate-500 dark:text-indigo-200/70'
                      }`}
                    >
                      {preset.subtitle}
                    </span>
                    <span
                      className={`mt-2 font-mono text-[11px] font-semibold tabular-nums ${
                        isSelected ? 'text-amber-200' : 'text-purple-600 dark:text-cyan-300'
                      }`}
                    >
                      {preset.rule}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fine-Tune Controls (always editable when not locked by a Friend Challenge) */}
          {!isLockedByChallenge && (
            <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-purple-500/20 dark:bg-[#0a0720]">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-indigo-100">
                <Sliders className="h-3.5 w-3.5 text-purple-500 dark:text-cyan-400" />
                <span>Timer &amp; Negative Marking Settings</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {/* Correct Marks */}
                <div>
                  <label
                    htmlFor="exam-correct-marks"
                    className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-indigo-200/80"
                  >
                    Marks per Correct
                  </label>
                  <select
                    id="exam-correct-marks"
                    value={markingScheme.correctMarks}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 1;
                      setMarkingScheme((prev) => ({
                        ...prev,
                        presetId: 'custom',
                        label: `Custom (+${formatMarkValue(val)} / ${
                          prev.negativeMarks > 0 ? `-${formatMarkValue(prev.negativeMarks)}` : '0'
                        })`,
                        correctMarks: val,
                      }));
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#130e35] dark:text-white"
                  >
                    <option value={1}>+1 Mark</option>
                    <option value={2}>+2 Marks</option>
                    <option value={4}>+4 Marks (NEET/JEE)</option>
                  </select>
                </div>

                {/* Negative Marking */}
                <div>
                  <label
                    htmlFor="exam-negative-marks"
                    className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-indigo-200/80"
                  >
                    Negative Marking (Wrong)
                  </label>
                  <select
                    id="exam-negative-marks"
                    value={markingScheme.negativeMarks}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setMarkingScheme((prev) => ({
                        ...prev,
                        presetId: 'custom',
                        label: `Custom (+${formatMarkValue(prev.correctMarks)} / ${
                          val > 0 ? `-${formatMarkValue(val)}` : '0'
                        })`,
                        negativeMarks: val,
                      }));
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#130e35] dark:text-white"
                  >
                    <option value={0}>No Negative Marking (0)</option>
                    <option value={0.25}>-0.25 (1/4th Deduction)</option>
                    <option value={0.33}>-0.33 (1/3rd UPSC/RRB)</option>
                    <option value={0.5}>-0.50 (SSC/Banking)</option>
                    <option value={1}>-1.00 (NEET/JEE)</option>
                  </select>
                </div>

                {/* Exam Countdown Timer */}
                <div>
                  <label
                    htmlFor="exam-timer-select"
                    className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-indigo-200/80"
                  >
                    Countdown Timer
                  </label>
                  <select
                    id="exam-timer-select"
                    value={markingScheme.timerMode === 'untimed' ? 0 : markingScheme.durationMinutes}
                    onChange={(e) => {
                      const mins = Number(e.target.value);
                      if (mins <= 0) {
                        setMarkingScheme((prev) => ({
                          ...prev,
                          timerMode: 'untimed',
                        }));
                      } else {
                        setMarkingScheme((prev) => ({
                          ...prev,
                          timerMode: 'timed',
                          durationMinutes: mins,
                        }));
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#130e35] dark:text-white"
                  >
                    <option value={0}>Untimed (Stopwatch)</option>
                    <option value={5}>5 Minutes</option>
                    <option value={10}>10 Minutes</option>
                    <option value={15}>15 Minutes</option>
                    <option value={20}>20 Minutes</option>
                    <option value={30}>30 Minutes</option>
                    <option value={45}>45 Minutes</option>
                    <option value={60}>60 Minutes</option>
                    <option value={90}>90 Minutes</option>
                    <option value={120}>120 Minutes</option>
                    {![0, 5, 10, 15, 20, 30, 45, 60, 90, 120].includes(
                      markingScheme.durationMinutes
                    ) && (
                      <option value={markingScheme.durationMinutes}>
                        {markingScheme.durationMinutes} Minutes (Auto)
                      </option>
                    )}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Exam Rules Summary Strip */}
          <div className="mt-4 grid grid-cols-3 gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-center dark:border-purple-500/20 dark:bg-[#0c0824]">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">Marking</p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">
                  +{formatMarkValue(markingScheme.correctMarks)}
                </span>
                <span className="mx-1 text-slate-400">/</span>
                <span
                  className={
                    markingScheme.negativeMarks > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-indigo-200'
                  }
                >
                  {markingScheme.negativeMarks > 0
                    ? `-${formatMarkValue(markingScheme.negativeMarks)}`
                    : '0'}
                </span>
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">Time Limit</p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {markingScheme.timerMode === 'timed'
                  ? `${markingScheme.durationMinutes} min`
                  : 'Untimed'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-indigo-200/70">Max Score</p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-purple-600 dark:text-cyan-400">
                {formatMarkValue(maxMarks)}
              </p>
            </div>
          </div>

          {markingScheme.negativeMarks > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
              <span>
                Negative marking active: Each wrong answer deducts{' '}
                <strong>-{formatMarkValue(markingScheme.negativeMarks)}</strong> marks. Skipped
                questions carry 0 penalty. Answers reveal after final submission.
              </span>
            </div>
          )}

          {/* Start CTA */}
          <button
            type="button"
            onClick={handleStartExam}
            className="start-studying-card mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 font-display text-base font-bold text-white shadow-lg transition active:scale-[0.99]"
          >
            <Play className="h-5 w-5 fill-current" aria-hidden="true" />
            <span>
              {liveChallenge
                ? 'Accept Challenge & Start Test'
                : markingScheme.timerMode === 'timed'
                  ? 'Start Timed Mock Test'
                  : 'Start Practice Quiz'}
            </span>
          </button>
        </section>

        {shareModalTab && (
          <QuizShareExportModal
            quiz={quiz}
            initialTab={shareModalTab}
            userName={userName}
            markingScheme={markingScheme}
            onClose={() => setShareModalTab(null)}
          />
        )}
      </div>
    );
  }

  const fontStyle = FONT_SIZE_STEPS[fontStep];
  const isRedTimer =
    markingScheme.timerMode === 'timed' &&
    remainingSeconds < Math.min(300, Math.max(60, Math.round(totalExamSeconds * 0.15)));
  const isAmberTimer =
    markingScheme.timerMode === 'timed' &&
    !isRedTimer &&
    remainingSeconds < Math.round(totalExamSeconds * 0.3);

  const timerColorClass = isRedTimer
    ? 'border-red-400 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950/70 dark:text-red-300'
    : isAmberTimer
      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
      : 'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

  const getPaletteButtonClasses = (status: CbtQuestionStatus, isCurrent: boolean) => {
    const ring = isCurrent
      ? 'ring-2 ring-blue-600 ring-offset-2 ring-offset-white dark:ring-blue-400 dark:ring-offset-slate-900'
      : '';
    switch (status) {
      case 'answered':
        return `bg-emerald-600 text-white hover:bg-emerald-700 ${ring}`;
      case 'not_answered':
        return `bg-red-500 text-white hover:bg-red-600 ${ring}`;
      case 'marked':
      case 'answered_marked':
        return `bg-purple-600 text-white hover:bg-purple-700 ${ring}`;
      case 'not_visited':
      default:
        return `bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 ${ring}`;
    }
  };

  const paletteContent = (
    <div className="flex h-full flex-col bg-slate-50/70 dark:bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Question Palette
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Click any number to jump directly
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobilePaletteOpen(false)}
          aria-label="Close question palette"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Live 5-State Color-Coded Counters */}
      <div className="grid grid-cols-2 gap-2 border-b border-slate-200 px-4 py-3 text-[11px] dark:border-slate-800">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-600 font-mono text-xs font-semibold tabular-nums text-white">
            {statusCounts.answered}
          </span>
          <span className="text-slate-700 dark:text-slate-300">Answered</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-500 font-mono text-xs font-semibold tabular-nums text-white">
            {statusCounts.notAnswered}
          </span>
          <span className="text-slate-700 dark:text-slate-300">Not Answered</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-purple-600 font-mono text-xs font-semibold tabular-nums text-white">
            {statusCounts.marked}
          </span>
          <span className="text-slate-700 dark:text-slate-300">Marked</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-purple-600 font-mono text-xs font-semibold tabular-nums text-white">
            {statusCounts.answeredMarked}
            <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border border-white bg-emerald-500 dark:border-slate-900" />
          </span>
          <span className="leading-tight text-slate-700 dark:text-slate-300">
            Ans &amp; Marked
          </span>
        </div>

        <div className="col-span-2 flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-200 font-mono text-xs font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {statusCounts.notVisited}
          </span>
          <span className="text-slate-700 dark:text-slate-300">Not Visited</span>
        </div>
      </div>

      {/* Filter Controls */}
      <div className="space-y-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'topic', label: 'Topic' },
              { id: 'marked', label: 'Marked' },
              { id: 'unanswered', label: 'Unanswered' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setPaletteFilter(f.id);
                if (f.id === 'topic' && selectedTopicFilter === 'all' && uniqueTopics[0]) {
                  setSelectedTopicFilter(uniqueTopics[0]);
                }
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                paletteFilter === f.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {paletteFilter === 'topic' && uniqueTopics.length > 0 && (
          <div>
            <label htmlFor="palette-topic-select" className="sr-only">
              Select topic filter
            </label>
            <select
              id="palette-topic-select"
              value={selectedTopicFilter}
              onChange={(e) => setSelectedTopicFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">All Topics ({quiz.subject})</option>
              {uniqueTopics.map((topic) => (
                <option key={topic} value={topic}>
                  {topic}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Clickable Numbered Question Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {paletteItems.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No questions match this filter.
          </p>
        ) : (
          <div className="grid grid-cols-5 gap-2">
            {paletteItems.map(({ question, index, status }) => {
              const isCurrent = index === currentIndex;
              return (
                <button
                  key={question.id}
                  type="button"
                  onClick={() => {
                    setCurrentIndex(index);
                    setMobilePaletteOpen(false);
                  }}
                  aria-label={`Jump to question ${index + 1}, status ${status.replace('_', ' ')}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`relative flex h-10 items-center justify-center rounded-lg font-mono text-xs font-semibold tabular-nums transition-colors ${getPaletteButtonClasses(
                    status,
                    isCurrent
                  )}`}
                >
                  {index + 1}
                  {status === 'answered_marked' && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 bottom-1 h-2 w-2 rounded-full border border-white bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div data-quiz-section="true" className="flex min-h-full flex-col bg-white dark:bg-slate-950">
      {/* Top Sticky NTA / Board Exam Header */}
      <div className="sticky top-0 z-20 flex flex-col gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-2.5 dark:border-slate-800 dark:bg-slate-950/95">
        <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start sm:gap-3">
          <h1 className="max-w-[220px] truncate font-display text-sm font-semibold text-slate-900 sm:max-w-[280px] sm:text-base dark:text-slate-50">
            {quiz.title}
          </h1>
          <span className="hidden font-mono text-xs font-medium tabular-nums text-slate-600 md:inline dark:text-slate-300">
            Answered: {statusCounts.totalAnswered} / {quiz.questions.length}
          </span>
          <button
            type="button"
            onClick={() => setSubmitModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap sm:hidden"
          >
            <Send className="h-3 w-3" aria-hidden="true" />
            <span>Submit Test</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-1.5 sm:justify-end sm:gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="hidden text-[11px] font-semibold text-slate-500 sm:inline dark:text-indigo-200/75">
              {markingScheme.label}
            </span>

            {/* Live Countdown / Elapsed Clock */}
            <div
              aria-label={
                markingScheme.timerMode === 'timed' ? 'Time remaining' : 'Time elapsed'
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-xs font-semibold tabular-nums sm:gap-1.5 sm:px-2.5 sm:py-1.5 ${timerColorClass}`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {markingScheme.timerMode === 'timed'
                  ? formatClock(remainingSeconds)
                  : formatClock(elapsedSeconds)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Font Size Controls A- / A+ */}
            <div
              role="group"
              aria-label="Question text font size"
              className="flex items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
            >
              <button
                type="button"
                onClick={() => setFontStep((s) => Math.max(0, s - 1))}
                disabled={fontStep === 0}
                aria-label="Decrease question font size"
                className="rounded-l-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 sm:py-1.5 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontStep((s) => Math.min(FONT_SIZE_STEPS.length - 1, s + 1))}
                disabled={fontStep === FONT_SIZE_STEPS.length - 1}
                aria-label="Increase question font size"
                className="rounded-r-lg border-l border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 sm:py-1.5 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                A+
              </button>
            </div>

            {/* Mobile Question Palette Toggle */}
            <button
              type="button"
              onClick={() => setMobilePaletteOpen(true)}
              aria-label="Open question palette"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Palette</span>
            </button>

            {/* Desktop Green Submit Test Button */}
            <button
              type="button"
              onClick={() => setSubmitModalOpen(true)}
              className="hidden items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap sm:inline-flex"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Submit Test</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2-Column CBT Body */}
      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Left / Center Main Question Stage */}
        <div className="flex min-w-0 flex-1 flex-col justify-between px-4 py-6 sm:px-8">
          {currentQuestion && (
            <div className="mx-auto w-full max-w-3xl">
              {/* Meta Bar: Question X / N, Subject/Topic, Dynamic Marking Scheme */}
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3.5 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                    Question {currentIndex + 1} / {quiz.questions.length}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-medium text-blue-700 dark:text-cyan-300">
                    {quiz.subject} / {currentQuestion.conceptTag}
                  </span>
                  {markedIds.has(currentQuestion.id) && (
                    <span className="font-medium text-purple-700 dark:text-purple-400">
                      · Marked for Review
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Correct: +{formatMarkValue(markingScheme.correctMarks)}
                    </span>
                    <span className="mx-1.5 text-slate-300 dark:text-slate-700">|</span>
                    <span
                      className={
                        markingScheme.negativeMarks > 0
                          ? 'font-semibold text-rose-600 dark:text-rose-400'
                          : ''
                      }
                    >
                      Wrong:{' '}
                      {markingScheme.negativeMarks > 0
                        ? `-${formatMarkValue(markingScheme.negativeMarks)}`
                        : '0'}
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      void onToggleBookmark(currentQuestion.id, !currentQuestion.bookmarked)
                    }
                    aria-label={
                      currentQuestion.bookmarked ? 'Remove bookmark' : 'Bookmark question'
                    }
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                      currentQuestion.bookmarked
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Bookmark
                      className={`h-3.5 w-3.5 ${currentQuestion.bookmarked ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{currentQuestion.bookmarked ? 'Saved' : 'Save'}</span>
                  </button>
                </div>
              </div>

              {/* Question Text */}
              <h2
                className={`font-devanagari font-semibold text-slate-900 dark:text-slate-50 ${fontStyle.question}`}
              >
                {formatMathAndChemistry(currentQuestion.question)}
              </h2>

              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Source: {currentQuestion.sourceLabel}
              </p>

              {/* 4 Full-Width Clickable Option Cards (A, B, C, D) */}
              <div
                className="mt-6 space-y-3"
                role="radiogroup"
                aria-label="Select one answer option"
              >
                {currentQuestion.options.map((opt, idx) => {
                  const isSelected = answers[currentQuestion.id] === idx;
                  return (
                    <button
                      key={`${currentQuestion.id}-opt-${idx}`}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => handleSelectOption(idx)}
                      className={`flex w-full items-start gap-3.5 rounded-xl border px-4 py-3.5 text-left transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/80 text-slate-950 shadow-xs dark:border-blue-500 dark:bg-blue-950/50 dark:text-white'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-blue-500/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border font-mono text-xs font-semibold ${
                          isSelected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {OPTION_LETTERS[idx]}
                      </span>
                      <span className={`font-devanagari flex-1 ${fontStyle.option}`}>
                        {formatMathAndChemistry(opt)}
                      </span>
                      {isSelected && (
                        <CheckCircle2
                          className="mt-1 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="mt-4 hidden text-[11px] text-slate-400 sm:block dark:text-slate-500">
                Keyboard shortcuts: Press <kbd className="font-mono font-semibold">1–4</kbd> to
                select option · <kbd className="font-mono font-semibold">← / →</kbd> for Previous /
                Next question.
              </p>
            </div>
          )}

          {/* Bottom CBT Action Bar */}
          <div className="mx-auto mt-8 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                disabled={currentIndex === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </button>

              <button
                type="button"
                onClick={handleClearResponse}
                disabled={!currentQuestion || answers[currentQuestion.id] === undefined}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Response</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleMarkForReviewAndNext}
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-medium text-purple-700 hover:bg-purple-100 whitespace-nowrap dark:border-purple-800 dark:bg-purple-950/50 dark:text-purple-300 dark:hover:bg-purple-950"
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark for Review &amp; Next</span>
              </button>

              <button
                type="button"
                onClick={handleSaveAndNext}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <span>
                  {currentIndex < quiz.questions.length - 1
                    ? 'Save & Next'
                    : 'Save & Review Submit'}
                </span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Right Desktop Question Palette Column */}
        <aside
          aria-label="Question navigation palette"
          className="hidden w-[300px] shrink-0 border-l border-slate-200 lg:block dark:border-slate-800"
        >
          {paletteContent}
        </aside>
      </div>

      {/* Mobile Question Palette Slide-Over Drawer */}
      {mobilePaletteOpen && (
        <div
          className="fixed inset-0 z-40 flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-[1px]"
            onClick={() => setMobilePaletteOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-[300px] max-w-[85vw] border-l border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            {paletteContent}
          </div>
        </div>
      )}

      {/* In-Page Submit Confirmation Modal */}
      {submitModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h2
              id="submit-confirm-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              Submit Test?
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Review your attempt summary before finalizing. Marking scheme:{' '}
              <strong>
                +{formatMarkValue(markingScheme.correctMarks)} /{' '}
                {markingScheme.negativeMarks > 0
                  ? `-${formatMarkValue(markingScheme.negativeMarks)}`
                  : '0'}
              </strong>
              .
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Total Questions</p>
                <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                  {quiz.questions.length}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Answered</p>
                <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {statusCounts.totalAnswered}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Marked for Review</p>
                <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-purple-700 dark:text-purple-400">
                  {statusCounts.totalMarked}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Unanswered</p>
                <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
                  {statusCounts.totalUnanswered}
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                disabled={submitting}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Continue Test
              </button>
              <button
                type="button"
                onClick={() => void handleFinalSubmit()}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Final Submit</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
