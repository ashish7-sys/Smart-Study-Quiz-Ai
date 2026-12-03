import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Share2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { ExamMarkingScheme, FriendChallenge, QuizFile } from '../types';
import { api } from '../services/api';
import {
  exportFileCrossPlatform,
  shareTextCrossPlatform,
} from '../services/nativeFileExporter';
import { exportQuizAsPdf } from '../utils/quizPdfExport';
import { exportQuizToMarkdown, formatMarkValue } from '../utils/quizLogic';

interface QuizShareExportModalProps {
  quiz: QuizFile;
  initialTab?: 'pdf' | 'challenge';
  userName?: string | null;
  markingScheme?: ExamMarkingScheme | null;
  scoreSummary?: {
    score: number;
    maxScore: number;
    scorePercent: number;
    accuracyPercent: number;
    correctCount: number;
    wrongCount: number;
    skippedCount: number;
    durationSeconds: number;
  } | null;
  onClose: () => void;
}

function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function QuizShareExportModal({
  quiz,
  initialTab = 'pdf',
  userName,
  markingScheme,
  scoreSummary,
  onClose,
}: QuizShareExportModalProps) {
  const [activeTab, setActiveTab] = useState<'pdf' | 'challenge'>(initialTab);

  // PDF Export state
  const [includeAnswerKey, setIncludeAnswerKey] = useState<boolean>(true);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Friend Challenge state
  const [creatingChallenge, setCreatingChallenge] = useState<boolean>(false);
  const [challengeData, setChallengeData] = useState<FriendChallenge | null>(null);
  const [shareUrl, setShareUrl] = useState<string>('');
  const [challengeError, setChallengeError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'link' | 'code' | 'message' | null>(null);

  const effectiveScheme: ExamMarkingScheme = markingScheme ?? {
    presetId: 'board',
    label: 'Board Exam (+1 / 0)',
    correctMarks: 1,
    negativeMarks: 0,
    timerMode: 'timed',
    durationMinutes: Math.max(10, Math.round(quiz.questions.length * 1.5)),
  };

  const handleGenerateChallenge = async () => {
    setCreatingChallenge(true);
    setChallengeError(null);
    try {
      const res = await api.createFriendChallenge({
        quiz,
        challengerName: userName?.trim() || 'StudyQuiz Student',
        markingScheme: effectiveScheme,
        challengerScore: scoreSummary
          ? {
              score: scoreSummary.score,
              maxScore: scoreSummary.maxScore,
              scorePercent: scoreSummary.scorePercent,
              accuracyPercent: scoreSummary.accuracyPercent,
              durationSeconds: scoreSummary.durationSeconds,
            }
          : null,
      });
      setChallengeData(res.challenge);
      setShareUrl(res.shareUrl);
    } catch (err) {
      setChallengeError(
        err instanceof Error
          ? err.message
          : 'Could not generate Friend Challenge link right now. Please check your internet connection.'
      );
    } finally {
      setCreatingChallenge(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'challenge' && !challengeData && !creatingChallenge && !challengeError) {
      void handleGenerateChallenge();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const handleExportPdf = async () => {
    setExportingPdf(true);
    setPdfFeedback(null);
    setPdfError(null);
    try {
      const res = await exportQuizAsPdf(quiz, {
        includeAnswerKey,
        studentName: userName,
        markingScheme: effectiveScheme,
        scoreSummary: scoreSummary
          ? {
              score: scoreSummary.score,
              maxScore: scoreSummary.maxScore,
              scorePercent: scoreSummary.scorePercent,
              accuracyPercent: scoreSummary.accuracyPercent,
              correctCount: scoreSummary.correctCount,
              wrongCount: scoreSummary.wrongCount,
              skippedCount: scoreSummary.skippedCount,
            }
          : null,
      });
      setPdfFeedback(
        res.shared
          ? `PDF shared successfully (${res.filename}).`
          : `PDF ready: ${res.filename}`
      );
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : 'Unable to generate PDF right now. Please try again.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportMarkdown = async () => {
    setPdfError(null);
    setPdfFeedback(null);
    try {
      const md = exportQuizToMarkdown(quiz);
      const filename = `${quiz.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'study-quiz'}.md`;
      const res = await exportFileCrossPlatform({
        filename,
        mimeType: 'text/markdown;charset=utf-8',
        data: md,
        shareTitle: `${quiz.title} — Study Notes`,
        shareText: `Markdown study sheet for "${quiz.title}" (StudyQuiz AI)`,
        saveToDownloads: true,
      });
      setPdfFeedback(
        res.shared
          ? `Markdown study sheet ready (${res.filename}).`
          : `Markdown study sheet saved: ${res.filename}`
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to export Markdown right now.');
    }
  };

  const inviteMessage = challengeData
    ? scoreSummary
      ? `StudyQuiz AI Challenge!\n${challengeData.challengerName} scored ${formatMarkValue(
          scoreSummary.score
        )}/${formatMarkValue(scoreSummary.maxScore)} (${scoreSummary.scorePercent}%) in "${
          quiz.title
        }" (${quiz.questions.length} Qs).\nCan you beat this score?\n\nPlay now: ${shareUrl}\nChallenge Code: ${
          challengeData.code
        }`
      : `StudyQuiz AI Challenge!\n${challengeData.challengerName} invited you to take "${
          quiz.title
        }" (${quiz.questions.length} Qs · ${effectiveScheme.label}).\n\nPlay now: ${shareUrl}\nChallenge Code: ${
          challengeData.code
        }`
    : '';

  const handleNativeShareChallenge = async () => {
    if (!challengeData || !shareUrl) return;
    const shared = await shareTextCrossPlatform({
      title: `StudyQuiz AI Challenge: ${quiz.title}`,
      text: inviteMessage,
      url: shareUrl,
    });
    if (shared) return;
    const ok = await copyTextSafe(inviteMessage);
    if (ok) {
      setCopiedField('message');
      window.setTimeout(() => setCopiedField(null), 2200);
    }
  };

  const handleCopy = async (kind: 'link' | 'code' | 'message', value: string) => {
    const ok = await copyTextSafe(value);
    if (ok) {
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 2000);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export PDF and Friend Challenge"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-purple-500/35 dark:bg-[#110c2d]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-purple-500/20">
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
              {quiz.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-indigo-200/75">
              {quiz.subject} · {quiz.questions.length} Questions
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-indigo-200/75 dark:hover:bg-purple-900/40 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-4">
          <div
            role="tablist"
            aria-label="Export or challenge mode"
            className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1 dark:bg-[#09061d]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pdf'}
              onClick={() => setActiveTab('pdf')}
              className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition-all ${
                activeTab === 'pdf'
                  ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200/75 dark:hover:text-white'
              }`}
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'challenge'}
              onClick={() => setActiveTab('challenge')}
              className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition-all ${
                activeTab === 'challenge'
                  ? 'bg-gradient-to-r from-rose-600 to-purple-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200/75 dark:hover:text-white'
              }`}
            >
              <Trophy className="h-4 w-4" aria-hidden="true" />
              <span>Friend Challenge</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="max-h-[72vh] overflow-y-auto px-5 py-4">
          {activeTab === 'pdf' ? (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-indigo-200/80">
                Export a crisp A4 printable PDF with full Hindi Devanagari, English, and Math symbol support.
              </p>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setIncludeAnswerKey(false)}
                  className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all ${
                    !includeAnswerKey
                      ? 'border-purple-500 bg-purple-50 dark:border-cyan-400 dark:bg-purple-950/50'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-purple-500/25 dark:bg-[#0b0822]'
                  }`}
                >
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    Question Paper Only
                  </span>
                  <span className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-indigo-200/70">
                    Clean blank exam sheet with student name &amp; marks header for self-testing or printing.
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIncludeAnswerKey(true)}
                  className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all ${
                    includeAnswerKey
                      ? 'border-purple-500 bg-purple-50 dark:border-cyan-400 dark:bg-purple-950/50'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-purple-500/25 dark:bg-[#0b0822]'
                  }`}
                >
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    Questions + Answer Key
                  </span>
                  <span className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-indigo-200/70">
                    Includes quick answer key table &amp; detailed explanations starting on a fresh page.
                  </span>
                </button>
              </div>

              {pdfError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-600 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{pdfError}</span>
                </div>
              )}

              {pdfFeedback && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{pdfFeedback}</span>
                </div>
              )}

              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportPdf()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-600 px-4 py-3 text-sm font-bold text-white shadow-lg transition active:scale-[0.99] disabled:opacity-60"
              >
                {exportingPdf ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Generating A4 PDF...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>
                      {includeAnswerKey
                        ? 'Download / Share PDF + Answer Key'
                        : 'Download / Share Question Paper PDF'}
                    </span>
                  </>
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-purple-600 hover:underline dark:text-indigo-200/70 dark:hover:text-cyan-300"
                >
                  Or download lightweight Markdown (.md) notes
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {creatingChallenge ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <Loader2 className="h-7 w-7 animate-spin text-rose-500 dark:text-cyan-400" />
                  <p className="mt-3 text-xs font-medium text-slate-600 dark:text-indigo-200/80">
                    Creating live Friend Challenge link &amp; leaderboard...
                  </p>
                </div>
              ) : challengeError ? (
                <div className="space-y-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-600 dark:text-rose-200">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{challengeError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGenerateChallenge()}
                    className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    Try Again
                  </button>
                </div>
              ) : challengeData ? (
                <>
                  <div className="rounded-2xl border border-purple-500/30 bg-gradient-to-br from-purple-50 to-rose-50 p-4 dark:from-purple-950/60 dark:to-rose-950/40">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-indigo-200/75">
                          Challenge Code
                        </p>
                        <p className="mt-0.5 font-mono text-2xl font-bold tracking-wider text-slate-900 dark:text-white">
                          {challengeData.code}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy('code', challengeData.code)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-purple-400/35 dark:bg-[#130e35] dark:text-white"
                      >
                        {copiedField === 'code' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>
                    </div>

                    {scoreSummary && (
                      <p className="mt-2.5 border-t border-purple-500/20 pt-2.5 text-xs font-medium text-purple-900 dark:text-cyan-200">
                        Target to beat: {formatMarkValue(scoreSummary.score)} /{' '}
                        {formatMarkValue(scoreSummary.maxScore)} ({scoreSummary.scorePercent}%) ·{' '}
                        {effectiveScheme.label}
                      </p>
                    )}
                  </div>

                  {/* Direct Link Box */}
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-purple-500/25 dark:bg-[#09061d]">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      aria-label="Friend challenge link"
                      className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-slate-700 focus:outline-none dark:text-indigo-100"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy('link', shareUrl)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-purple-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-purple-500"
                    >
                      {copiedField === 'link' ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Primary Share Actions */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => void handleNativeShareChallenge()}
                      className="flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:from-emerald-500 hover:to-teal-500"
                    >
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {copiedField === 'message' ? 'Invite Copied!' : 'Share on WhatsApp / Apps'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopy('message', inviteMessage)}
                      className="flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-purple-500/30 dark:bg-[#0b0822] dark:text-white dark:hover:bg-purple-900/40"
                    >
                      {copiedField === 'message' ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Users className="h-4 w-4 text-purple-500 dark:text-cyan-400" />
                      )}
                      <span>Copy Full Invite</span>
                    </button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-indigo-200/70">
                    Friends can open your link directly or enter code{' '}
                    <strong className="font-mono text-slate-800 dark:text-white">
                      {challengeData.code}
                    </strong>{' '}
                    inside <strong>My Quizzes → Join Challenge</strong> to compete under the same timer &amp; marking rules.
                  </p>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
