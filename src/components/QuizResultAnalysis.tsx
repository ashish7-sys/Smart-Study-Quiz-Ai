import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileText,
  Home,
  Loader2,
  MessageSquare,
  MinusCircle,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trophy,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { ExamMarkingScheme, FriendChallenge, QuizFile, QuizQuestion } from '../types';
import { api } from '../services/api';
import {
  evaluateCbtQuiz,
  formatMarkValue,
  type CbtEvaluationResult,
} from '../utils/quizLogic';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import { TopicPerformanceBarChart } from './AnalyticsCharts';
import { QuizShareExportModal } from './QuizShareExportModal';
import { RichAiText, stripRichAiMarkup } from './RichAiText';
import {
  loadCachedFullExplainMap,
  loadCachedTutorReplyMap,
  subscribeBackgroundJobs,
} from '../services/backgroundJobs';

type AnswerFilter = 'all' | 'correct' | 'wrong' | 'skipped';

interface FullExplainEntry {
  explanation: string;
  verifiedCorrectIndex?: number | null;
  keyDisagreesWithApp?: boolean;
  modelUsed: string;
  modelLabel: string;
  poolUsed: string;
}

interface TutorReplyEntry {
  answer: string;
  modelUsed?: string;
  modelLabel?: string;
}

interface QuizResultAnalysisProps {
  quiz: QuizFile;
  answers: Record<string, number>;
  durationSeconds: number;
  userName: string | null;
  markingScheme?: ExamMarkingScheme;
  activeChallenge?: FriendChallenge | null;
  onRetakeQuiz: () => void;
  onBackToQuizzes: () => void;
  onGoHome: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function getGradeBadgeStyle(grade: CbtEvaluationResult['gradeLabel']): string {
  switch (grade) {
    case 'Excellent':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800';
    case 'Very Good':
      return 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800';
    case 'Good':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800';
    case 'Average':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800';
    default:
      return 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800';
  }
}

export function QuizResultAnalysis({
  quiz,
  answers,
  durationSeconds,
  userName,
  markingScheme,
  activeChallenge = null,
  onRetakeQuiz,
  onBackToQuizzes,
  onGoHome,
}: QuizResultAnalysisProps) {
  const [filter, setFilter] = useState<AnswerFilter>('all');
  const [shareModalTab, setShareModalTab] = useState<'pdf' | 'challenge' | null>(null);

  // "Full Explain" Post-Quiz Doubt Solver state (hydrated from persistent background cache!)
  const [fullExplainCache, setFullExplainCache] = useState<Record<string, FullExplainEntry>>(() =>
    loadCachedFullExplainMap()
  );
  const [expandedExplainIds, setExpandedExplainIds] = useState<Record<string, boolean>>({});
  const [loadingExplainId, setLoadingExplainId] = useState<string | null>(null);
  const [explainErrorMap, setExplainErrorMap] = useState<Record<string, string>>({});

  // Optional Pool E Hindi Audio Read-Aloud (TTS) state
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [playingTtsId, setPlayingTtsId] = useState<string | null>(null);
  const [ttsErrorMap, setTtsErrorMap] = useState<Record<string, string>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  // Optional follow-up custom doubt tutor state (hydrated from persistent background cache!)
  const [openTutorId, setOpenTutorId] = useState<string | null>(null);
  const [doubtMap, setDoubtMap] = useState<Record<string, string>>({});
  const [replyMap, setReplyMap] = useState<Record<string, TutorReplyEntry>>(() =>
    loadCachedTutorReplyMap()
  );
  const [loadingTutorId, setLoadingTutorId] = useState<string | null>(null);
  const [tutorErrorMap, setTutorErrorMap] = useState<Record<string, string>>({});

  React.useEffect(() => {
    return subscribeBackgroundJobs(() => {
      setFullExplainCache((prev) => ({ ...prev, ...loadCachedFullExplainMap() }));
      setReplyMap((prev) => ({ ...prev, ...loadCachedTutorReplyMap() }));
    });
  }, []);

  React.useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  const evaluation = useMemo(
    () => evaluateCbtQuiz(quiz.questions, answers, quiz.subject, markingScheme),
    [quiz.questions, answers, quiz.subject, markingScheme]
  );

  const filteredQuestions = useMemo(() => {
    return quiz.questions
      .map((q, originalIndex) => {
        const picked = answers[q.id];
        const status: 'correct' | 'wrong' | 'skipped' =
          picked === undefined ? 'skipped' : picked === q.correctIndex ? 'correct' : 'wrong';
        return { q, originalIndex, picked, status };
      })
      .filter((item) => (filter === 'all' ? true : item.status === filter));
  }, [quiz.questions, answers, filter]);

  const handleFullExplain = async (q: QuizQuestion, picked: number | undefined, forceRefresh = false) => {
    // Instant toggle from cache without another API call
    if (!forceRefresh && fullExplainCache[q.id]) {
      setExpandedExplainIds((prev) => ({ ...prev, [q.id]: !prev[q.id] }));
      return;
    }

    setExpandedExplainIds((prev) => ({ ...prev, [q.id]: true }));
    setLoadingExplainId(q.id);
    setExplainErrorMap((prev) => ({ ...prev, [q.id]: '' }));

    try {
      const res = await api.explainQuestionFull({
        questionId: q.id,
        question: q.question,
        options: q.options,
        selectedOptionIndex: picked !== undefined ? picked : null,
        selectedOptionText:
          picked !== undefined && q.options[picked]
            ? `${OPTION_LETTERS[picked]}. ${q.options[picked]}`
            : 'Skipped',
        correctIndex: q.correctIndex,
        correctOptionText: `${OPTION_LETTERS[q.correctIndex]}. ${q.options[q.correctIndex]}`,
        subject: quiz.subject,
        conceptTag: q.conceptTag,
        existingExplanation: q.explanation,
      });

      setFullExplainCache((prev) => ({
        ...prev,
        [q.id]: {
          explanation: res.explanation,
          verifiedCorrectIndex: res.verifiedCorrectIndex,
          keyDisagreesWithApp: res.keyDisagreesWithApp,
          modelUsed: res.modelUsed,
          modelLabel: res.modelLabel,
          poolUsed: res.poolUsed,
        },
      }));
    } catch (err) {
      setExplainErrorMap((prev) => ({
        ...prev,
        [q.id]:
          err instanceof Error
            ? err.message
            : 'Unable to generate Full Explanation right now. Please try again.',
      }));
    } finally {
      setLoadingExplainId(null);
    }
  };

  const stopAudioPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingTtsId(null);
  };

  const handleListenHindi = async (questionId: string, hindiText: string) => {
    if (playingTtsId === questionId) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    setLoadingTtsId(questionId);
    setTtsErrorMap((prev) => ({ ...prev, [questionId]: '' }));

    try {
      const res = await api.speakHindiAudio(stripRichAiMarkup(hindiText));
      const binary = atob(res.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      setPlayingTtsId(questionId);
      audio.onended = () => {
        stopAudioPlayback();
      };
      audio.onerror = () => {
        stopAudioPlayback();
      };
      await audio.play();
    } catch (err) {
      stopAudioPlayback();
      setTtsErrorMap((prev) => ({
        ...prev,
        [questionId]: err instanceof Error ? err.message : 'Hindi audio read-aloud unavailable right now.',
      }));
    } finally {
      setLoadingTtsId(null);
    }
  };

  const handleAskTutor = async (q: QuizQuestion, customDoubt?: string) => {
    const doubt = (customDoubt ?? doubtMap[q.id] ?? '').trim();
    if (!doubt) return;
    setLoadingTutorId(q.id);
    setTutorErrorMap((prev) => ({ ...prev, [q.id]: '' }));
    try {
      const res = await api.askTutor({
        questionId: q.id,
        question: q.question,
        options: q.options,
        correctOption: q.options[q.correctIndex],
        explanation: q.explanation,
        userDoubt: doubt,
      });
      setReplyMap((prev) => ({
        ...prev,
        [q.id]: {
          answer: res.answer,
          modelUsed: res.modelUsed,
          modelLabel: res.modelLabel,
        },
      }));
      if (!customDoubt) {
        setDoubtMap((prev) => ({ ...prev, [q.id]: '' }));
      }
    } catch (err) {
      setTutorErrorMap((prev) => ({
        ...prev,
        [q.id]: err instanceof Error ? err.message : 'Unable to reach AI tutor right now.',
      }));
    } finally {
      setLoadingTutorId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 pb-28 sm:px-6 lg:px-8 lg:pb-16">
      {/* Score Summary Card */}
      <section
        aria-label="Quiz score summary"
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-purple-500/25 dark:bg-[#110d2e]/90"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-xs font-medium text-slate-500 dark:text-indigo-200/75">
                Test Report{userName ? ` · ${userName}` : ''} · {quiz.subject}
              </p>
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${getGradeBadgeStyle(
                  evaluation.gradeLabel
                )}`}
              >
                {evaluation.gradeLabel}
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {quiz.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShareModalTab('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-purple-400 hover:bg-slate-50 whitespace-nowrap dark:border-purple-500/30 dark:bg-[#0b0822] dark:text-indigo-100 dark:hover:bg-purple-950/40"
            >
              <FileText className="h-3.5 w-3.5 text-purple-500 dark:text-cyan-400" aria-hidden="true" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setShareModalTab('challenge')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-purple-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:from-rose-500 hover:to-purple-500 whitespace-nowrap"
            >
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Challenge Friends</span>
            </button>
            <button
              type="button"
              onClick={onRetakeQuiz}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-purple-500 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retake Quiz</span>
            </button>
            <button
              type="button"
              onClick={onBackToQuizzes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-purple-500/30 dark:bg-[#0b0822] dark:text-indigo-100 dark:hover:bg-purple-950/40"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Quizzes</span>
            </button>
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-purple-500/30 dark:bg-[#0b0822] dark:text-indigo-100 dark:hover:bg-purple-950/40"
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Home</span>
            </button>
          </div>
        </div>

        {/* 6-Metric Exam Report Card Strip (with Negative Marking breakdown when active) */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-3 lg:grid-cols-6 dark:border-purple-500/20">
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">Net Score</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
              {formatMarkValue(evaluation.score)} / {formatMarkValue(evaluation.maxScore)}
            </p>
            {evaluation.negativeMarksPerQuestion > 0 && (
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-rose-600 dark:text-rose-400">
                +{formatMarkValue(evaluation.positiveMarks)} / -{formatMarkValue(evaluation.penaltyMarks)} neg
              </p>
            )}
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">Percentage</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-purple-600 dark:text-cyan-400">
              {evaluation.scorePercent}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">Accuracy</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
              {evaluation.accuracyPercent}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">Time Taken</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
              {formatDuration(durationSeconds)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">Correct / Wrong</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400">
                {evaluation.correctCount}
              </span>
              <span className="mx-1 text-slate-400">/</span>
              <span className="text-red-600 dark:text-red-400">{evaluation.wrongCount}</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">
              {evaluation.negativeMarksPerQuestion > 0 ? 'Neg. Deducted' : 'Skipped'}
            </p>
            <p
              className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                evaluation.negativeMarksPerQuestion > 0 && evaluation.penaltyMarks > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {evaluation.negativeMarksPerQuestion > 0
                ? `-${formatMarkValue(evaluation.penaltyMarks)}`
                : evaluation.skippedCount}
            </p>
          </div>
        </div>
      </section>

      {/* Friend Challenge Head-to-Head & Live Leaderboard */}
      {activeChallenge && (
        <section
          aria-label="Friend challenge leaderboard"
          className="mt-6 rounded-2xl border border-amber-400/40 bg-gradient-to-br from-amber-500/10 via-white to-purple-500/10 p-5 dark:from-amber-950/35 dark:via-[#110d2e] dark:to-purple-950/35"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-300">
                <Trophy className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Friend Challenge Leaderboard · {activeChallenge.code}
                </h2>
                {activeChallenge.challengerScore && (
                  <p className="text-xs text-slate-600 dark:text-indigo-200/80">
                    {evaluation.scorePercent > activeChallenge.challengerScore.scorePercent
                      ? `You beat ${activeChallenge.challengerName}'s score (${activeChallenge.challengerScore.scorePercent}%)!`
                      : evaluation.scorePercent === activeChallenge.challengerScore.scorePercent
                        ? `You tied with ${activeChallenge.challengerName} (${activeChallenge.challengerScore.scorePercent}%)!`
                        : `${activeChallenge.challengerName} leads with ${activeChallenge.challengerScore.scorePercent}% — retake to beat it!`}
                  </p>
                )}
              </div>
            </div>
          </div>

          {activeChallenge.leaderboard.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-purple-500/25 dark:text-indigo-200/70">
                    <th className="py-2 pr-3 font-semibold">#</th>
                    <th className="py-2 pr-3 font-semibold">Student</th>
                    <th className="py-2 pr-3 font-semibold">Score</th>
                    <th className="py-2 pr-3 font-semibold">Accuracy</th>
                    <th className="py-2 font-semibold">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-purple-500/15">
                  {activeChallenge.leaderboard.slice(0, 10).map((row, idx) => (
                    <tr key={`${row.playerName}-${row.completedAt}-${idx}`}>
                      <td className="py-2 pr-3 font-mono font-bold tabular-nums text-amber-600 dark:text-amber-300">
                        {idx + 1}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                        {row.playerName}
                      </td>
                      <td className="py-2 pr-3 font-mono font-semibold tabular-nums text-purple-700 dark:text-cyan-300">
                        {formatMarkValue(row.score)} / {formatMarkValue(row.maxScore)} (
                        {row.scorePercent}%)
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-slate-700 dark:text-indigo-200">
                        {row.accuracyPercent}%
                      </td>
                      <td className="py-2 font-mono tabular-nums text-slate-600 dark:text-indigo-200/75">
                        {formatDuration(row.durationSeconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Topic-wise Performance Chart */}
      <section
        aria-label="Topic-wise performance breakdown"
        className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-purple-500/25 dark:bg-[#110d2e]/90"
      >
        <div className="mb-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
            Topic-wise Performance Chart
          </h2>
          <p className="text-xs text-slate-500 dark:text-indigo-200/75">
            Comparison of Correct, Wrong, and Skipped answers across topics in this quiz
          </p>
        </div>
        <TopicPerformanceBarChart data={evaluation.topicBreakdown} />
      </section>

      {/* Detailed Answer Key & Hindi Explanations */}
      <section aria-label="Detailed answer key and explanations" className="mt-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
              Detailed Answer Key &amp; Explanations
            </h2>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">
              Review each Hindi question, compare your response with the correct answer, or tap Full Explain for step-by-step Hindi mastery.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter answer key"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 self-start dark:border-purple-500/25 dark:bg-[#0b0822]"
          >
            {(
              [
                { id: 'all', label: `All (${evaluation.totalCount})` },
                { id: 'correct', label: `Correct (${evaluation.correctCount})` },
                { id: 'wrong', label: `Wrong (${evaluation.wrongCount})` },
                { id: 'skipped', label: `Skipped (${evaluation.skippedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-purple-600 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200/75 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center text-sm text-slate-500 dark:border-purple-500/30 dark:text-indigo-200/75">
            No questions fall under the &ldquo;{filter}&rdquo; filter.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredQuestions.map(({ q, originalIndex, picked, status }) => {
              const cachedFull = fullExplainCache[q.id];
              const isExplainOpen = Boolean(expandedExplainIds[q.id]);
              const isExplainLoading = loadingExplainId === q.id;
              const explainError = explainErrorMap[q.id];
              const tutorReply = replyMap[q.id];

              return (
                <article
                  key={q.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-purple-500/25 dark:bg-[#110d2e]/90"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-indigo-200/75">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        Question {originalIndex + 1}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{q.conceptTag}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {status === 'correct'
                          ? `+${formatMarkValue(evaluation.correctMarksPerQuestion)} Marks`
                          : status === 'wrong' && evaluation.negativeMarksPerQuestion > 0
                            ? `-${formatMarkValue(evaluation.negativeMarksPerQuestion)} Marks`
                            : '0 Marks'}
                      </span>
                    </div>

                    {status === 'correct' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Correct
                      </span>
                    ) : status === 'wrong' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400">
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Wrong
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-slate-500 dark:text-slate-400">
                        <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Skipped
                      </span>
                    )}
                  </div>

                  {/* Hindi Question Text */}
                  <h3 className="font-devanagari mt-3 text-base font-semibold text-slate-900 dark:text-slate-50">
                    {formatMathAndChemistry(q.question)}
                  </h3>

                  {/* 4 Hindi Options highlighting User Answer vs Correct Answer */}
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {q.options.map((opt, idx) => {
                      const isCorrect = idx === q.correctIndex;
                      const isSelected = picked === idx;

                      let cardCls =
                        'border-slate-200 bg-slate-50/60 text-slate-700 dark:border-purple-500/20 dark:bg-[#0b0822] dark:text-indigo-100/90';
                      if (isCorrect) {
                        cardCls =
                          'border-emerald-500 bg-emerald-50/90 text-emerald-950 dark:border-emerald-500/80 dark:bg-emerald-950/40 dark:text-emerald-100';
                      } else if (isSelected && !isCorrect) {
                        cardCls =
                          'border-red-400 bg-red-50/90 text-red-950 dark:border-red-500/80 dark:bg-red-950/40 dark:text-red-100';
                      }

                      return (
                        <div
                          key={`${q.id}-res-${idx}`}
                          className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm ${cardCls}`}
                        >
                          <div className="flex items-start gap-2">
                            <span className="mt-0.5 font-mono text-xs font-semibold">
                              {OPTION_LETTERS[idx]}.
                            </span>
                            <span className="font-devanagari">{formatMathAndChemistry(opt)}</span>
                          </div>
                          <div className="shrink-0 text-[11px] font-medium whitespace-nowrap">
                            {isCorrect && isSelected && (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Your Answer · Correct
                              </span>
                            )}
                            {isCorrect && !isSelected && (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Correct Answer
                              </span>
                            )}
                            {!isCorrect && isSelected && (
                              <span className="text-red-600 dark:text-red-400">
                                Your Answer
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Concise Hindi Explanation */}
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-purple-500/20 dark:bg-[#0b0822]">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Quick Answer Key Explanation
                    </p>
                    <div className="font-devanagari mt-1 text-sm text-slate-700 dark:text-indigo-100/85">
                      <RichAiText content={q.explanation} compact />
                    </div>
                  </div>

                  {/* Action Row: Compact "Full Explain" + Optional Custom Doubt Tutor */}
                  <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={isExplainLoading}
                      onClick={() => void handleFullExplain(q, picked)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                        isExplainOpen && cachedFull
                          ? 'border-purple-500/60 bg-purple-600 text-white shadow-xs'
                          : 'border-purple-500/35 bg-purple-500/10 text-purple-700 hover:bg-purple-500/20 dark:text-cyan-300 dark:border-cyan-400/35 dark:bg-cyan-500/10 dark:hover:bg-cyan-500/20'
                      }`}
                    >
                      {isExplainLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isExplainLoading
                          ? 'Explaining in Hindi...'
                          : cachedFull
                            ? isExplainOpen
                              ? 'Hide Full Explain'
                              : 'Full Explain'
                            : 'Full Explain'}
                      </span>
                      {cachedFull && !isExplainLoading && (
                        isExplainOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setOpenTutorId((cur) => (cur === q.id ? null : q.id))}
                      className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-indigo-200/80 dark:hover:bg-purple-900/40 dark:hover:text-white"
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{openTutorId === q.id ? 'Hide Follow-up' : 'Ask Specific Doubt'}</span>
                    </button>
                  </div>

                  {/* Expandable "Full Explain" Detailed Hindi Card */}
                  {isExplainOpen && (
                    <div
                      aria-live="polite"
                      className="mt-3 rounded-2xl border border-purple-500/30 bg-purple-50/50 p-4 dark:border-cyan-400/30 dark:bg-[#0d0929]"
                    >
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BookOpen
                            className="h-4 w-4 text-purple-600 dark:text-cyan-400"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            Full Step-by-Step Hindi Explanation
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {cachedFull && (
                            <>
                              <button
                                type="button"
                                disabled={loadingTtsId === q.id}
                                onClick={() =>
                                  void handleListenHindi(q.id, cachedFull.explanation)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-purple-400 dark:border-purple-500/30 dark:bg-[#141038] dark:text-indigo-100"
                              >
                                {loadingTtsId === q.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                ) : playingTtsId === q.id ? (
                                  <Square className="h-3 w-3 fill-current text-rose-500" aria-hidden="true" />
                                ) : (
                                  <Volume2 className="h-3 w-3 text-cyan-500" aria-hidden="true" />
                                )}
                                <span>
                                  {loadingTtsId === q.id
                                    ? 'Preparing Audio...'
                                    : playingTtsId === q.id
                                      ? 'Stop Audio'
                                      : 'Listen'}
                                </span>
                              </button>

                              <span
                                title={`Answered by ${cachedFull.modelUsed} (${cachedFull.poolUsed})`}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:border-purple-500/30 dark:bg-[#16113b] dark:text-indigo-200/90"
                              >
                                <Cpu className="h-3 w-3 text-purple-500 dark:text-cyan-400" aria-hidden="true" />
                                <span>{cachedFull.modelLabel || cachedFull.modelUsed}</span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {isExplainLoading && (
                        <div className="flex items-center gap-2 py-3 text-xs text-slate-600 dark:text-indigo-200/80">
                          <Loader2 className="h-4 w-4 animate-spin text-purple-500 dark:text-cyan-400" />
                          <span>
                            Generating detailed step-by-step Hindi explanation via AI Router...
                          </span>
                        </div>
                      )}

                      {!isExplainLoading && explainError && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-200">
                          <span className="flex items-center gap-1.5">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span>{explainError}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleFullExplain(q, picked, true)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                          >
                            Retry
                          </button>
                        </div>
                      )}

                      {!isExplainLoading && cachedFull && (
                        <>
                          {cachedFull.keyDisagreesWithApp &&
                            typeof cachedFull.verifiedCorrectIndex === 'number' && (
                              <div className="mb-2.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                                ⚠️ Independent Fact-Check: The true correct answer is{' '}
                                <span className="font-bold text-emerald-700 dark:text-emerald-300">
                                  Option {OPTION_LETTERS[cachedFull.verifiedCorrectIndex]}
                                </span>{' '}
                                (the quiz answer key may have an error).
                              </div>
                            )}
                          <div className="font-devanagari text-sm leading-relaxed text-slate-800 dark:text-indigo-50/95">
                            <RichAiText content={cachedFull.explanation} />
                          </div>
                          {ttsErrorMap[q.id] && (
                            <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-300">
                              {ttsErrorMap[q.id]}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Optional Custom Follow-up Doubt Form */}
                  {openTutorId === q.id && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-purple-500/25 dark:bg-[#0b0822]">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleAskTutor(q);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={doubtMap[q.id] ?? ''}
                          onChange={(e) =>
                            setDoubtMap((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder="Ask your specific doubt about this question..."
                          aria-label={`Ask doubt for question ${originalIndex + 1}`}
                          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:bg-white focus:text-slate-900 focus:outline-none dark:border-purple-500/35 dark:bg-[#141038] dark:text-white dark:placeholder:text-indigo-300/60 dark:focus:border-purple-400 dark:focus:bg-[#1b154a] dark:focus:text-white"
                        />
                        <button
                          type="submit"
                          disabled={loadingTutorId === q.id || !(doubtMap[q.id] ?? '').trim()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50"
                        >
                          {loadingTutorId === q.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          <span>Ask</span>
                        </button>
                      </form>
                      {tutorErrorMap[q.id] && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          {tutorErrorMap[q.id]}
                        </p>
                      )}
                      {tutorReply && (
                        <div className="mt-3 border-t border-slate-100 pt-2.5 dark:border-purple-500/20">
                          {tutorReply.modelUsed && (
                            <div className="mb-1.5 flex justify-end">
                              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 font-mono text-[10px] text-slate-500 dark:border-purple-500/30 dark:text-indigo-200/80">
                                <Cpu className="h-2.5 w-2.5" aria-hidden="true" />
                                {tutorReply.modelLabel || tutorReply.modelUsed}
                              </span>
                            </div>
                          )}
                          <div className="font-devanagari text-sm text-slate-700 dark:text-indigo-100/90">
                            <RichAiText content={tutorReply.answer} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {shareModalTab && (
        <QuizShareExportModal
          quiz={quiz}
          initialTab={shareModalTab}
          userName={userName}
          markingScheme={markingScheme}
          scoreSummary={{
            score: evaluation.score,
            maxScore: evaluation.maxScore,
            scorePercent: evaluation.scorePercent,
            accuracyPercent: evaluation.accuracyPercent,
            correctCount: evaluation.correctCount,
            wrongCount: evaluation.wrongCount,
            skippedCount: evaluation.skippedCount,
            durationSeconds,
          }}
          onClose={() => setShareModalTab(null)}
        />
      )}
    </div>
  );
}
