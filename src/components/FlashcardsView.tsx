import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  RefreshCw,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import type { QuizFile, QuizQuestion, ReviewRating } from '../types';
import { api } from '../services/api';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import { normalizeQuestionKey } from '../utils/quizLogic';

interface FlashcardsViewProps {
  quizzes: QuizFile[];
  activeQuizId: string | null;
  onRateFlashcard: (questionId: string, rating: ReviewRating) => Promise<void>;
  onPersistImportantFlags: (
    quizId: string,
    importantIds: string[],
    reasonsById?: Record<string, string>
  ) => void;
  onBackToCapture: () => void;
}

interface FlashcardDeckItem {
  quizId: string;
  quizTitle: string;
  subject: string;
  question: QuizQuestion;
}

function classifyCardType(q: QuizQuestion): string {
  if (q.importanceReason && q.importanceReason.trim()) {
    return q.importanceReason.trim();
  }
  const txt = `${q.flashcardFront} ${q.flashcardBack}`;
  if (/[=θ²³√μ·π→]|सूत्र|formula|law|theorem/i.test(txt)) return 'Key Formula';
  if (q.wrongCount >= 2 || q.importance === 'high') return 'High-Yield Concept';
  return 'Key Definition';
}

function hasExplicitAiCuration(quiz: QuizFile): boolean {
  return quiz.questions.some((q) => typeof q.isImportantFlashcard === 'boolean');
}

/**
 * Fallback local importance selector ONLY if backend AI curation fails offline,
 * still strictly selecting ONLY a high-yield subset (~30%) instead of dumping all questions.
 */
function selectImportantSubsetLocally(questions: QuizQuestion[]): {
  importantIds: string[];
  reasonsById: Record<string, string>;
} {
  const n = questions.length;
  if (n === 0) return { importantIds: [], reasonsById: {} };
  const target = n <= 2 ? 1 : n <= 5 ? 2 : Math.max(2, Math.min(18, Math.round(n * 0.3)));

  const scored = questions
    .map((q) => {
      let score = q.importance === 'high' ? 4 : 1;
      const text = `${q.question} ${q.flashcardFront} ${q.flashcardBack} ${q.explanation}`;
      if (/[=θ²³√μ·π→]|सूत्र|formula|law|theorem|equation/i.test(text)) score += 3;
      if (/defin|परिभाषा|si unit|मात्रक|called|कहा जाता/i.test(text)) score += 2;
      if (q.wrongCount > 0) score += 2;
      return { q, score };
    })
    .sort((a, b) => b.score - a.score);

  const importantIds: string[] = [];
  const reasonsById: Record<string, string> = {};
  const seenConcepts = new Set<string>();

  for (const item of scored) {
    if (importantIds.length >= target) break;
    const conceptKey = item.q.conceptTag.toLowerCase().trim();
    if (!seenConcepts.has(conceptKey) || importantIds.length < Math.ceil(target * 0.6)) {
      seenConcepts.add(conceptKey);
      importantIds.push(item.q.id);
      reasonsById[item.q.id] =
        item.q.importance === 'high' ? 'High-Yield Exam Concept' : 'Core Concept';
    }
  }
  for (const item of scored) {
    if (importantIds.length >= target) break;
    if (!importantIds.includes(item.q.id)) {
      importantIds.push(item.q.id);
      reasonsById[item.q.id] = 'Core Concept';
    }
  }
  return { importantIds, reasonsById };
}

export function FlashcardsView({
  quizzes,
  activeQuizId,
  onRateFlashcard,
  onPersistImportantFlags,
  onBackToCapture,
}: FlashcardsViewProps) {
  // Prioritize personal/extracted/generated quizzes that have questions
  const decks = useMemo(
    () => quizzes.filter((q) => !q.isWeakPractice && !q.isTransientSolve && q.questions.length > 0),
    [quizzes]
  );

  const [selectedDeckId, setSelectedDeckId] = useState<string>(() => {
    if (activeQuizId && quizzes.some((q) => q.id === activeQuizId && q.questions.length > 0)) {
      return activeQuizId;
    }
    return 'all';
  });
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [savingRating, setSavingRating] = useState(false);
  const [curatingStatus, setCuratingStatus] = useState<string | null>(null);
  const [curationError, setCurationError] = useState<string | null>(null);
  const curatedQuizIdsRef = useRef<Set<string>>(new Set());

  const effectiveDeckId = useMemo(() => {
    if (selectedDeckId === 'all') return 'all';
    return decks.some((q) => q.id === selectedDeckId) ? selectedDeckId : 'all';
  }, [decks, selectedDeckId]);

  const activeSourceDecks = useMemo(
    () => (effectiveDeckId === 'all' ? decks : decks.filter((q) => q.id === effectiveDeckId)),
    [decks, effectiveDeckId]
  );

  const curateQuizWithAi = async (quiz: QuizFile, force = false) => {
    if (!force && (hasExplicitAiCuration(quiz) || curatedQuizIdsRef.current.has(quiz.id))) {
      return;
    }
    curatedQuizIdsRef.current.add(quiz.id);
    setCuratingStatus(`AI is selecting only important questions from "${quiz.title}"...`);
    setCurationError(null);
    try {
      const res = await api.curateImportantFlashcards({
        quizId: quiz.id,
        quizTitle: quiz.title,
        subject: quiz.subject,
        questions: quiz.questions.map((q) => ({
          id: q.id,
          question: q.question,
          answer: q.options[q.correctIndex] ?? q.flashcardBack,
          conceptTag: q.conceptTag,
          importance: q.importance,
          explanation: q.explanation,
        })),
      });
      if (res.importantIds.length > 0) {
        onPersistImportantFlags(quiz.id, res.importantIds, res.reasonsById);
      } else {
        const localPick = selectImportantSubsetLocally(quiz.questions);
        onPersistImportantFlags(quiz.id, localPick.importantIds, localPick.reasonsById);
      }
    } catch {
      // Offline / transient network fallback: still strictly pick ONLY high-yield subset
      const localPick = selectImportantSubsetLocally(quiz.questions);
      onPersistImportantFlags(quiz.id, localPick.importantIds, localPick.reasonsById);
      setCurationError(
        'AI server could not be reached right now — selected top high-yield concepts locally.'
      );
    } finally {
      setCuratingStatus(null);
    }
  };

  // Automatically curate any uncurated quizzes (e.g. older saved quizzes) via AI
  useEffect(() => {
    const uncurated = activeSourceDecks.filter(
      (q) => !hasExplicitAiCuration(q) && !curatedQuizIdsRef.current.has(q.id)
    );
    if (uncurated.length === 0) return;

    let cancelled = false;
    const run = async () => {
      for (const quiz of uncurated) {
        if (cancelled) break;
        await curateQuizWithAi(quiz, false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSourceDecks.map((d) => d.id).join(',')]);

  const totalQuestionsAcrossSource = useMemo(
    () => activeSourceDecks.reduce((sum, d) => sum + d.questions.length, 0),
    [activeSourceDecks]
  );

  // Strictly include ONLY AI-selected important questions, deduplicated across decks
  const cards = useMemo<FlashcardDeckItem[]>(() => {
    const list: FlashcardDeckItem[] = [];
    const seenKeys = new Set<string>();

    for (const quiz of activeSourceDecks) {
      const explicitCurated = hasExplicitAiCuration(quiz);
      const selectedQuestions = explicitCurated
        ? quiz.questions.filter((q) => q.isImportantFlashcard === true)
        : [];

      for (const question of selectedQuestions) {
        const dedupeKey = normalizeQuestionKey(question.question || question.flashcardFront);
        if (dedupeKey && seenKeys.has(dedupeKey)) continue;
        if (dedupeKey) seenKeys.add(dedupeKey);
        list.push({
          quizId: quiz.id,
          quizTitle: quiz.title,
          subject: quiz.subject,
          question,
        });
      }
    }
    return list;
  }, [activeSourceDecks]);

  useEffect(() => {
    setIndex(0);
    setFlipped(false);
  }, [effectiveDeckId, cards.length]);

  const handleRecurateActive = async () => {
    for (const quiz of activeSourceDecks) {
      await curateQuizWithAi(quiz, true);
    }
  };

  if (decks.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 pt-12 pb-28 text-center">
        <Layers className="mx-auto h-10 w-10 text-rose-400" aria-hidden="true" />
        <h1 className="mt-3 font-display text-xl font-bold text-slate-900 dark:text-white">
          No important flashcards yet
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-purple-200/75">
          Upload study material or generate a quiz from Start Studying. AI automatically picks only
          the most important exam concepts, formulas, and definitions for Flash Cards.
        </p>
        <button
          type="button"
          onClick={onBackToCapture}
          className="mt-5 rounded-xl bg-gradient-to-r from-rose-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_0_20px_rgba(225,29,72,0.45)] hover:from-rose-500 hover:to-purple-500"
        >
          Start Studying
        </button>
      </div>
    );
  }

  if (curatingStatus && cards.length === 0) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-16 pb-28 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-500/15 text-rose-400">
          <Loader2 className="h-7 w-7 animate-spin" />
        </div>
        <h2 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-white">
          Curating Important Flash Cards
        </h2>
        <p className="mt-1.5 text-xs text-slate-600 dark:text-purple-200/80">{curatingStatus}</p>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-purple-300/65">
          Filtering out routine questions to keep only key formulas, definitions, and high-yield
          exam concepts.
        </p>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 pt-12 pb-28 text-center">
        <Layers className="mx-auto h-10 w-10 text-rose-400" aria-hidden="true" />
        <h1 className="mt-3 font-display text-xl font-bold text-slate-900 dark:text-white">
          No important cards selected yet
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-purple-200/75">
          Let AI scan your saved quizzes and extract only the genuinely important concepts.
        </p>
        <button
          type="button"
          onClick={() => void handleRecurateActive()}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white hover:from-rose-500 hover:to-purple-500"
        >
          <Sparkles className="h-4 w-4" />
          <span>Select Important Questions with AI</span>
        </button>
      </div>
    );
  }

  const current = cards[index] ?? cards[0];
  const card = current.question;
  const cardCategory = classifyCardType(card);
  const isKnown =
    (card.spacedRepetition?.repetitions ?? 0) >= 1 &&
    (card.spacedRepetition?.intervalDays ?? 1) >= 2;

  const handleRate = async (rating: ReviewRating) => {
    setSavingRating(true);
    try {
      await onRateFlashcard(card.id, rating);
      setFlipped(false);
      setIndex((prev) => (prev + 1) % cards.length);
    } finally {
      setSavingRating(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-4 pb-28 sm:px-6 lg:pb-24">
      {/* Header & Deck Switcher */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Flash Cards
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-purple-200/80">
            Only AI-selected important questions — {cards.length} high-yield cards curated from{' '}
            {totalQuestionsAcrossSource} total questions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="flashcard-deck-select" className="sr-only">
            Choose flashcard deck
          </label>
          <select
            id="flashcard-deck-select"
            value={effectiveDeckId}
            onChange={(e) => setSelectedDeckId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-rose-500 focus:outline-none sm:w-56 dark:border-purple-500/35 dark:bg-[#160f3d] dark:text-white"
          >
            <option value="all">All Important Decks ({cards.length} curated)</option>
            {decks.map((d) => {
              const impCount = d.questions.filter((q) => q.isImportantFlashcard === true).length;
              return (
                <option key={d.id} value={d.id}>
                  {d.title} ({impCount > 0 ? `${impCount}/${d.questions.length}` : d.questions.length})
                </option>
              );
            })}
          </select>

          <button
            type="button"
            disabled={Boolean(curatingStatus)}
            onClick={() => void handleRecurateActive()}
            title="Re-analyze questions with AI to select only high-yield flashcards"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20 disabled:opacity-50 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-200"
          >
            {curatingStatus ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>AI Re-filter</span>
          </button>
        </div>
      </div>

      {curatingStatus && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-xs text-purple-700 dark:text-purple-200">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>{curatingStatus}</span>
        </div>
      )}

      {curationError && (
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
          {curationError}
        </div>
      )}

      {/* Card Meta Strip */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-purple-200/75">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
            Important {index + 1} / {cards.length}
          </span>
          <span aria-hidden="true">·</span>
          <span>{current.subject}</span>
          <span aria-hidden="true">·</span>
          <span>{card.conceptTag}</span>
          <span aria-hidden="true">·</span>
          <span className="font-semibold text-rose-600 dark:text-rose-300">{cardCategory}</span>
        </div>
        <span className="font-mono tabular-nums">
          {isKnown ? 'Marked Known' : 'Needs Revision'} · {card.spacedRepetition?.intervalDays ?? 1}d
        </span>
      </div>

      {/* 3D Animated Flip Card */}
      <div className="perspective-1000">
        <button
          type="button"
          onClick={() => setFlipped((f) => !f)}
          aria-label={flipped ? 'Flip flashcard to question side' : 'Flip flashcard to reveal answer'}
          className="relative block h-[min(430px,62dvh)] min-h-[300px] w-full text-center focus-visible:outline-2 focus-visible:outline-purple-500"
        >
          <div
            className={`preserve-3d relative h-full w-full transition-transform duration-500 ${
              flipped ? 'rotate-y-180' : ''
            }`}
          >
            {/* FRONT FACE */}
            <div className="backface-hidden glass-card absolute inset-0 flex flex-col overflow-y-auto rounded-3xl p-5 sm:p-8">
              <div className="my-auto flex flex-col items-center">
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-300">
                  {cardCategory} · Tap card to flip
                </p>
                <p className="font-devanagari mt-4 max-w-xl break-words text-lg font-bold leading-snug text-slate-900 dark:text-white sm:text-2xl">
                  {formatMathAndChemistry(card.flashcardFront || card.question)}
                </p>
                <p className="mt-4 text-xs text-slate-500 dark:text-purple-200/70">
                  From: {current.quizTitle}
                </p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-purple-600 dark:text-purple-300">
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tap to reveal answer</span>
                </span>
              </div>
            </div>

            {/* BACK FACE */}
            <div className="backface-hidden rotate-y-180 glass-card dark:performance-card-dark absolute inset-0 flex flex-col overflow-y-auto rounded-3xl p-5 sm:p-8">
              <div className="my-auto flex flex-col items-center">
                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                  Answer &amp; Explanation
                </p>
                <p className="font-devanagari mt-3 max-w-xl break-words text-base font-bold leading-snug text-slate-900 dark:text-white sm:text-xl">
                  {formatMathAndChemistry(card.flashcardBack || card.options[card.correctIndex] || '')}
                </p>
                <p className="font-devanagari mt-3 max-w-lg break-words text-xs leading-relaxed text-slate-600 dark:text-purple-100/85 sm:text-sm">
                  {formatMathAndChemistry(card.explanation)}
                </p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tap to flip back</span>
                </span>
              </div>
            </div>
          </div>
        </button>
      </div>

      {/* Navigation & Mark as Known / Need Revision Controls */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFlipped(false);
              setIndex((prev) => (prev - 1 + cards.length) % cards.length);
            }}
            aria-label="Previous flashcard"
            className="glass-card flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:border-purple-400 dark:text-white"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFlipped(false);
              setIndex((prev) => (prev + 1) % cards.length);
            }}
            aria-label="Next flashcard"
            className="glass-card flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:border-purple-400 dark:text-white"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center">
          <button
            type="button"
            disabled={savingRating}
            onClick={() => void handleRate('again')}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-500/25 disabled:opacity-50 whitespace-nowrap dark:text-rose-200"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Need Revision</span>
          </button>
          <button
            type="button"
            disabled={savingRating}
            onClick={() => void handleRate('easy')}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Mark as Known</span>
          </button>
        </div>
      </div>
    </div>
  );
}
