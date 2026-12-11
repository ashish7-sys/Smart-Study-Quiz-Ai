import React, { useState } from 'react';
import {
  decodeV3SectionPayload,
  upgradeV3SectionColorsAndSvgsInPlace,
  type InstantMcqItem,
  type InstantMcqOption,
  type QuestionBankSectionData,
  type ShortNotesItem,
  type SubjectMainTopicBlock,
  type SubjectiveQAItem,
} from '../types/subjectsV3';
import { sanitizeInlineSvg } from '../utils/svgDiagramUtils';
import { InlineSvgDiagramCard, RichAiText } from './RichAiText';

const TOPIC_HEADING_GLOW_CLASSES = [
  'text-cyan-700 dark:text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.65)]',
  'text-amber-600 dark:text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.65)]',
  'text-emerald-700 dark:text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.65)]',
  'text-purple-700 dark:text-fuchsia-300 drop-shadow-[0_0_8px_rgba(217,70,239,0.65)]',
  'text-pink-700 dark:text-pink-300 drop-shadow-[0_0_8px_rgba(244,114,182,0.65)]',
  'text-orange-600 dark:text-orange-300 drop-shadow-[0_0_8px_rgba(251,146,60,0.65)]',
  'text-blue-700 dark:text-sky-300 drop-shadow-[0_0_8px_rgba(56,189,248,0.65)]',
] as const;

const SUBTOPIC_HEADING_GLOW_CLASSES = [
  'text-purple-700 dark:text-fuchsia-300 drop-shadow-[0_0_6px_rgba(217,70,239,0.55)]',
  'text-cyan-700 dark:text-cyan-300 drop-shadow-[0_0_6px_rgba(34,211,238,0.55)]',
  'text-amber-600 dark:text-yellow-300 drop-shadow-[0_0_6px_rgba(250,204,21,0.55)]',
  'text-emerald-700 dark:text-emerald-300 drop-shadow-[0_0_6px_rgba(52,211,153,0.55)]',
  'text-pink-700 dark:text-pink-300 drop-shadow-[0_0_6px_rgba(244,114,182,0.55)]',
  'text-orange-600 dark:text-orange-300 drop-shadow-[0_0_6px_rgba(251,146,60,0.55)]',
] as const;

const BULLET_DOT_GLOW_CLASSES = [
  'bg-cyan-500 dark:bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.85)]',
  'bg-amber-500 dark:bg-yellow-300 shadow-[0_0_8px_rgba(250,204,21,0.85)]',
  'bg-emerald-500 dark:bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
  'bg-fuchsia-500 dark:bg-fuchsia-300 shadow-[0_0_8px_rgba(217,70,239,0.85)]',
  'bg-pink-500 dark:bg-pink-300 shadow-[0_0_8px_rgba(244,114,182,0.85)]',
  'bg-orange-500 dark:bg-orange-300 shadow-[0_0_8px_rgba(251,146,60,0.85)]',
] as const;

export function SubjectiveQuestionCard({
  index,
  item,
}: {
  index: number;
  item: SubjectiveQAItem;
}) {
  const [showAnswer, setShowAnswer] = useState(false);

  return (
    <div className="mb-4 rounded-xl border border-slate-700/45 bg-slate-900/55 p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 text-base font-semibold text-slate-100">
          <span className="mr-1.5 font-display font-extrabold text-cyan-300 drop-shadow-[0_0_6px_rgba(34,211,238,0.7)]">
            Q{index + 1}.
          </span>
          <RichAiText content={item.q} compact className="inline" />
        </div>
        {item.marks ? (
          <span className="shrink-0 rounded-md border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-yellow-300">
            {item.marks} Marks
          </span>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => setShowAnswer((prev) => !prev)}
        className="subject-see-answer-btn"
      >
        {showAnswer ? 'HIDE ANSWER' : 'SEE ANSWER'}
      </button>

      {showAnswer && (
        <div className="mt-3 rounded-lg border-l-4 border-emerald-400 bg-slate-900/90 p-3 text-sm leading-relaxed text-slate-100">
          <RichAiText content={item.answer} compact />
        </div>
      )}
    </div>
  );
}

/**
 * Google-style Instant Objective Quiz — ONLY inside SUBJECTS Important & Predicted Questions.
 */
export function SubjectInstantQuiz({ questions }: { questions: InstantMcqItem[] }) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedMap, setSelectedMap] = useState<Record<number, Array<InstantMcqOption['id']>>>({});
  const [statusMap, setStatusMap] = useState<Record<number, 'correct' | 'wrong'>>({});
  const [showHint, setShowHint] = useState(false);

  const q = questions[currentIdx];
  if (!q) return null;

  const clickedIds = selectedMap[currentIdx] ?? [];

  const handleOptionClick = (opt: InstantMcqOption) => {
    if (clickedIds.includes(opt.id)) return;
    setSelectedMap((prev) => ({
      ...prev,
      [currentIdx]: [...(prev[currentIdx] ?? []), opt.id],
    }));

    setStatusMap((prev) =>
      prev[currentIdx]
        ? prev
        : { ...prev, [currentIdx]: opt.isCorrect ? 'correct' : 'wrong' }
    );
  };

  return (
    <div className="mt-7 rounded-2xl border border-slate-700/80 bg-[#181A1F] p-4 text-white shadow-xl">
      {/* Top Progress Bar with ✓ / ✕ */}
      <div className="mb-4 flex items-center gap-2">
        <div className="flex flex-1 gap-1.5">
          {questions.map((_, idx) => {
            const st = statusMap[idx];
            return (
              <div key={idx} className="flex flex-1 flex-col items-center">
                <span
                  className={`mb-1 h-4 text-xs font-bold ${
                    st === 'correct' ? 'text-emerald-400' : st === 'wrong' ? 'text-rose-400' : ''
                  }`}
                >
                  {st === 'correct' ? '✓' : st === 'wrong' ? '✕' : ''}
                </span>
                <div
                  className={`h-1.5 w-full rounded-full transition-colors ${
                    idx === currentIdx
                      ? 'bg-blue-500'
                      : st === 'correct'
                        ? 'bg-emerald-500'
                        : st === 'wrong'
                          ? 'bg-rose-400'
                          : 'bg-slate-600'
                  }`}
                />
              </div>
            );
          })}
        </div>
        <span className="ml-2 text-xs font-semibold text-slate-300">
          {currentIdx + 1} / {questions.length}
        </span>
      </div>

      {/* Question */}
      <div className="mb-4 text-base font-bold leading-snug sm:text-lg">
        <span className="mr-1.5 font-display font-extrabold text-cyan-300 drop-shadow-[0_0_6px_rgba(34,211,238,0.7)]">
          {currentIdx + 1}.
        </span>
        <RichAiText content={q.q} compact />
      </div>

      {/* Instant-Feedback Options (Retryable until correct option is found) */}
      <div className="space-y-2.5">
        {q.options.map((opt) => {
          const isClicked = clickedIds.includes(opt.id);
          let cardClass = 'bg-[#262930] text-slate-100 hover:bg-[#2F333C]';
          if (isClicked && opt.isCorrect) {
            cardClass = 'bg-[#86EFAC] text-[#052E16]';
          } else if (isClicked && !opt.isCorrect) {
            cardClass = 'bg-[#FCA5A5] text-[#450A0A]';
          }

          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleOptionClick(opt)}
              className={`w-full rounded-xl p-3.5 text-left transition-all ${cardClass}`}
            >
              <div className="font-semibold">
                {opt.id}. {opt.text}
              </div>
              {isClicked && (
                <div className="mt-1.5 text-sm leading-snug opacity-95">{opt.feedback}</div>
              )}
            </button>
          );
        })}
      </div>

      {/* Hint Toggle */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => setShowHint((prev) => !prev)}
          className="text-sm font-medium text-slate-300 hover:text-white"
        >
          Show hint {showHint ? '▴' : '▾'}
        </button>
        {showHint && (
          <div className="mt-2 rounded-lg bg-amber-950/45 p-2.5 text-sm text-amber-200">
            <RichAiText content={q.hint} compact />
          </div>
        )}
      </div>

      {/* Navigation */}
      <div className="mt-5 flex justify-end gap-3">
        <button
          type="button"
          disabled={currentIdx === 0}
          onClick={() => {
            setCurrentIdx((i) => Math.max(0, i - 1));
            setShowHint(false);
          }}
          className="rounded-full bg-slate-700 px-5 py-2 text-sm font-medium disabled:opacity-40"
        >
          Back
        </button>
        <button
          type="button"
          disabled={currentIdx === questions.length - 1}
          onClick={() => {
            setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
            setShowHint(false);
          }}
          className="rounded-full bg-blue-600 px-5 py-2 text-sm font-medium disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function SubjectTopicBlocksView({ blocks }: { blocks: SubjectMainTopicBlock[] }) {
  return (
    <div className="subject-chapter-doc space-y-4">
      {blocks.map((block, idx) => {
        const cleanSvg = block.svgDiagram ? sanitizeInlineSvg(block.svgDiagram) : null;
        const headingGlowClass =
          TOPIC_HEADING_GLOW_CLASSES[idx % TOPIC_HEADING_GLOW_CLASSES.length];
        const bracketGlowClass =
          TOPIC_HEADING_GLOW_CLASSES[(idx + 2) % TOPIC_HEADING_GLOW_CLASSES.length];

        return (
          <div
            key={idx}
            className="rounded-2xl border border-slate-300/60 dark:border-fuchsia-500/25 bg-white/85 dark:bg-slate-950/60 p-4 sm:p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-purple-500/25 pb-2 mb-3">
              <h2 className={`font-display text-lg sm:text-xl font-extrabold tracking-tight flex-1 ${headingGlowClass}`}>
                {block.titlePrimary}
                {block.titleBracket ? (
                  <span className={`ml-2 font-mono text-[0.84em] font-bold tracking-wide ${bracketGlowClass}`}>
                    [{block.titleBracket}]
                  </span>
                ) : null}
              </h2>
              {block.examWeightage ? (
                <span className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-0.5 text-xs font-extrabold text-amber-700 dark:text-yellow-300 drop-shadow-[0_0_6px_rgba(250,204,21,0.5)]">
                  {block.examWeightage}
                </span>
              ) : null}
            </div>

            {block.explanation && (
              <div className="mb-3 text-[0.98rem] leading-relaxed text-slate-800 dark:text-slate-100">
                <RichAiText content={block.explanation} compact />
              </div>
            )}

            {Array.isArray(block.points) && block.points.length > 0 && (
              <ul className="my-2.5 space-y-2 pl-1">
                {block.points.map((pt, pIdx) => {
                  const dotClass =
                    BULLET_DOT_GLOW_CLASSES[(idx + pIdx) % BULLET_DOT_GLOW_CLASSES.length];
                  return (
                    <li key={pIdx} className="flex items-start gap-2.5 text-[0.95rem] leading-relaxed text-slate-800 dark:text-slate-100">
                      <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                      <div className="min-w-0 flex-1">
                        <RichAiText content={pt.replace(/^[•\-*]\s*/, '')} compact />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {cleanSvg && <InlineSvgDiagramCard rawSvg={cleanSvg} />}

            {Array.isArray(block.subTopics) && block.subTopics.length > 0 && (
              <div className="mt-4 space-y-3.5 border-l-2 border-fuchsia-400/45 dark:border-cyan-400/40 pl-3.5 sm:pl-4">
                {block.subTopics.map((sub, sIdx) => {
                  const subSvg = sub.svgDiagram ? sanitizeInlineSvg(sub.svgDiagram) : null;
                  const subHeadingGlow =
                    SUBTOPIC_HEADING_GLOW_CLASSES[(idx + sIdx) % SUBTOPIC_HEADING_GLOW_CLASSES.length];
                  const subBracketGlow =
                    SUBTOPIC_HEADING_GLOW_CLASSES[(idx + sIdx + 2) % SUBTOPIC_HEADING_GLOW_CLASSES.length];
                  return (
                    <div key={sIdx} className="pt-1">
                      <h3 className={`font-display text-base sm:text-[1.06rem] font-extrabold mb-1.5 ${subHeadingGlow}`}>
                        {sub.titlePrimary}
                        {sub.titleBracket ? (
                          <span className={`ml-1.5 font-mono text-[0.85em] font-bold ${subBracketGlow}`}>
                            [{sub.titleBracket}]
                          </span>
                        ) : null}
                      </h3>
                      {sub.explanation && (
                        <div className="mb-2 text-[0.95rem] leading-relaxed text-slate-800 dark:text-slate-100">
                          <RichAiText content={sub.explanation} compact />
                        </div>
                      )}
                      {Array.isArray(sub.points) && sub.points.length > 0 && (
                        <ul className="my-2 space-y-1.5 pl-1">
                          {sub.points.map((pt, spIdx) => {
                            const dotClass =
                              BULLET_DOT_GLOW_CLASSES[(idx + sIdx + spIdx) % BULLET_DOT_GLOW_CLASSES.length];
                            return (
                              <li key={spIdx} className="flex items-start gap-2.5 text-[0.94rem] leading-relaxed text-slate-800 dark:text-slate-100">
                                <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                                <div className="min-w-0 flex-1">
                                  <RichAiText content={pt.replace(/^[•\-*]\s*/, '')} compact />
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {subSvg && <InlineSvgDiagramCard rawSvg={subSvg} />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ShortNotesV3View({ notes }: { notes: ShortNotesItem[] }) {
  return (
    <div className="subject-chapter-doc grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      {notes.map((note, idx) => {
        const cleanMiniSvg = note.miniSvg ? sanitizeInlineSvg(note.miniSvg) : null;
        const headingGlow =
          TOPIC_HEADING_GLOW_CLASSES[idx % TOPIC_HEADING_GLOW_CLASSES.length];
        return (
          <div
            key={idx}
            className="rounded-2xl border border-emerald-500/30 bg-white/85 dark:bg-slate-950/60 p-4 shadow-sm"
          >
            <h3 className={`font-display text-lg font-extrabold border-b border-slate-200/80 dark:border-purple-500/25 pb-1.5 mb-2.5 ${headingGlow}`}>
              {note.heading}
            </h3>
            <ul className="space-y-1.5 pl-1 mb-1">
              {(note.microPoints ?? []).map((mp, mIdx) => {
                const dotClass =
                  BULLET_DOT_GLOW_CLASSES[(idx + mIdx) % BULLET_DOT_GLOW_CLASSES.length];
                return (
                  <li key={mIdx} className="flex items-start gap-2 text-[0.94rem] font-medium text-slate-800 dark:text-slate-100">
                    <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                    <div className="min-w-0 flex-1">
                      <RichAiText content={mp.replace(/^[•\-*]\s*/, '')} compact />
                    </div>
                  </li>
                );
              })}
            </ul>
            {cleanMiniSvg && <InlineSvgDiagramCard rawSvg={cleanMiniSvg} />}
          </div>
        );
      })}
    </div>
  );
}

export function SubjectQuestionBankView({
  bank,
  isPredictedSection,
}: {
  bank: QuestionBankSectionData;
  isPredictedSection?: boolean;
}) {
  return (
    <div className="subject-chapter-doc space-y-6">
      {isPredictedSection && (
        <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/35 px-4 py-3 text-xs leading-relaxed text-cyan-200">
          <strong className="font-bold text-cyan-300">AI Practice Predictions:</strong> These
          questions are generated from official syllabus weightage and exam patterns for high-yield
          practice.
        </div>
      )}

      {/* Top: Subjective Questions with SEE ANSWER toggle */}
      <div>
        <h3 className="font-display text-lg sm:text-xl font-extrabold text-cyan-700 dark:text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.65)] mb-3">
          Subjective Questions (दीर्घ एवं लघु उत्तरीय प्रश्न)
        </h3>
        {(bank.subjective ?? []).length > 0 ? (
          bank.subjective.map((item, idx) => (
            <SubjectiveQuestionCard key={item.id || idx} index={idx} item={item} />
          ))
        ) : (
          <p className="text-sm text-slate-400">No subjective questions available.</p>
        )}
      </div>

      {/* Bottom: Google-style Instant Objective Quiz */}
      {(bank.objectiveQuiz ?? []).length > 0 && (
        <div>
          <h3 className="font-display text-lg sm:text-xl font-extrabold text-amber-600 dark:text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.65)] mt-2 mb-2">
            Instant Objective Quiz (वस्तुनिष्ठ प्रश्न — Google Instant Feedback)
          </h3>
          <SubjectInstantQuiz questions={bank.objectiveQuiz} />
        </div>
      )}
    </div>
  );
}

export function SubjectV3SectionRenderer({
  content,
  isPredictedSection,
}: {
  content: string;
  isPredictedSection?: boolean;
}): React.ReactElement | null {
  const decoded = React.useMemo(() => {
    const upgraded = upgradeV3SectionColorsAndSvgsInPlace(content, sanitizeInlineSvg);
    return decodeV3SectionPayload(upgraded);
  }, [content]);

  if (!decoded) return null;

  if (decoded.kind === 'topic_blocks') {
    return <SubjectTopicBlocksView blocks={decoded.blocks} />;
  }
  if (decoded.kind === 'question_bank') {
    return (
      <SubjectQuestionBankView
        bank={decoded.bank}
        isPredictedSection={isPredictedSection}
      />
    );
  }
  if (decoded.kind === 'short_notes') {
    return <ShortNotesV3View notes={decoded.notes} />;
  }
  return null;
}
