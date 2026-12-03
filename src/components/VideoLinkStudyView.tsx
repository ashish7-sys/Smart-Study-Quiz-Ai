import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Layers,
  Link2,
  Loader2,
  MessageSquarePlus,
  Play,
  Save,
  Sparkles,
  Star,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  QuizFile,
  QuizQuestion,
  StudyProfileStats,
  VideoQuestionCountMode,
  VideoQuizPart,
  VideoStudyAction,
  VideoStudyAnalysisResult,
} from '../types';
import { api } from '../services/api';
import { RichAiText, stripRichAiMarkup } from './RichAiText';
import {
  getTrackedBackgroundJobs,
  loadLastVideoStudyResult,
  subscribeBackgroundJobs,
} from '../services/backgroundJobs';

interface VideoLinkStudyViewProps {
  onBackHome: () => void;
  onOpenSettings?: () => void;
  onSolveVideoQuiz: (transientQuiz: QuizFile) => void;
  onOpenSavedQuiz: (quizId: string) => void;
  onQuizCreatedAndSaved: (
    quiz: QuizFile,
    nextStats: StudyProfileStats,
    options?: { openImmediately?: boolean }
  ) => void;
}

function extractClientYouTubeId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const v = parsed.searchParams.get('v')?.trim() ?? '';
      if (/^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (
        segs.length >= 2 &&
        ['shorts', 'live', 'embed', 'v'].includes(segs[0].toLowerCase()) &&
        /^[a-zA-Z0-9_-]{11}$/.test(segs[1])
      ) {
        return segs[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const ACTION_CARDS: Array<{
  id: VideoStudyAction;
  label: string;
  subtitle: string;
  loadingLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  gradient: string;
  border: string;
}> = [
  {
    id: 'make_quiz',
    label: 'Make Quiz',
    subtitle: 'Full quiz covering every topic & question taught',
    loadingLabel: 'Building complete quiz from video...',
    icon: Sparkles,
    gradient: 'from-violet-600 via-purple-600 to-indigo-600',
    border: 'border-purple-400/50',
  },
  {
    id: 'explain',
    label: 'Explain',
    subtitle: 'Step-by-step full explanation of every concept',
    loadingLabel: 'Writing detailed explanation of video...',
    icon: BookOpenCheck,
    gradient: 'from-cyan-600 via-blue-600 to-indigo-600',
    border: 'border-cyan-400/45',
  },
  {
    id: 'important_questions',
    label: 'Important Questions',
    subtitle: 'High-yield exam questions & answers from video',
    loadingLabel: 'Extracting important exam questions...',
    icon: Star,
    gradient: 'from-amber-500 via-orange-600 to-rose-600',
    border: 'border-amber-400/50',
  },
  {
    id: 'important_quiz',
    label: 'Quiz of Important Questions',
    subtitle: 'Focused CBT quiz of ONLY top exam questions',
    loadingLabel: 'Creating high-yield important questions quiz...',
    icon: Flame,
    gradient: 'from-rose-600 via-fuchsia-600 to-purple-700',
    border: 'border-rose-400/50',
  },
  {
    id: 'summarize',
    label: 'Summarize',
    subtitle: 'Crisp revision notes, formulas & key takeaways',
    loadingLabel: 'Summarizing lecture into revision notes...',
    icon: FileText,
    gradient: 'from-emerald-600 via-teal-600 to-cyan-700',
    border: 'border-emerald-400/45',
  },
];

const MAX_PER_SINGLE_QUIZ = 150;

const QUESTION_MODE_OPTIONS: Array<{
  mode: VideoQuestionCountMode;
  label: string;
  count?: number;
}> = [
  { mode: '10', label: '10', count: 10 },
  { mode: '20', label: '20', count: 20 },
  { mode: '50', label: '50', count: 50 },
  { mode: '70', label: '70', count: 70 },
  { mode: '100', label: '100', count: 100 },
  { mode: 'max', label: `Max (${MAX_PER_SINGLE_QUIZ})`, count: MAX_PER_SINGLE_QUIZ },
  { mode: 'all_from_video', label: 'All from video' },
  { mode: 'other', label: 'Other' },
];

function formatDurationBadge(seconds?: number | null): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function deriveQuizPartsFromResult(res: VideoStudyAnalysisResult | null): VideoQuizPart[] {
  if (!res) return [];
  if (Array.isArray(res.quizParts) && res.quizParts.length > 0) {
    return res.quizParts;
  }
  if (Array.isArray(res.questions) && res.questions.length > 0) {
    const baseTitle = res.suggestedTitle || res.videoTitle || 'Video Lecture Quiz';
    const totalParts = Math.ceil(res.questions.length / MAX_PER_SINGLE_QUIZ);
    const out: VideoQuizPart[] = [];
    for (let i = 0; i < totalParts; i += 1) {
      out.push({
        partNumber: i + 1,
        totalParts,
        title: totalParts > 1 ? `${baseTitle} · Part ${i + 1}` : baseTitle,
        questions: res.questions.slice(i * MAX_PER_SINGLE_QUIZ, (i + 1) * MAX_PER_SINGLE_QUIZ),
      });
    }
    return out;
  }
  return [];
}

export function VideoLinkStudyView({
  onBackHome,
  onSolveVideoQuiz,
  onOpenSavedQuiz,
  onQuizCreatedAndSaved,
}: VideoLinkStudyViewProps) {
  const initialSaved = loadLastVideoStudyResult();
  const [videoUrl, setVideoUrl] = useState(() => initialSaved?.videoUrl ?? '');
  const [additionalComment, setAdditionalComment] = useState('');
  const [questionMode, setQuestionMode] = useState<VideoQuestionCountMode>('20');
  const [customCountInput, setCustomCountInput] = useState<string>('200');

  const [loadingAction, setLoadingAction] = useState<VideoStudyAction | null>(null);
  const [liveProgressMsg, setLiveProgressMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<VideoStudyAnalysisResult | null>(() => initialSaved);

  // Editable multi-part quiz state when Make Quiz / Quiz of Important Questions completes
  const [quizPartsDraft, setQuizPartsDraft] = useState<VideoQuizPart[]>(() =>
    deriveQuizPartsFromResult(initialSaved)
  );
  const [activePartIndex, setActivePartIndex] = useState<number>(0);
  const [quizTitleDraft, setQuizTitleDraft] = useState(
    () => initialSaved?.suggestedTitle || initialSaved?.videoTitle || ''
  );
  const [savedQuizzesByPart, setSavedQuizzesByPart] = useState<Record<number, QuizFile>>({});

  React.useEffect(() => {
    const syncFromJobs = () => {
      const runningVideoJob = getTrackedBackgroundJobs().find(
        (j) => j.kind === 'video_analyze' && j.status === 'running'
      );
      setLiveProgressMsg(runningVideoJob?.progressMessage ?? null);

      const latest = loadLastVideoStudyResult();
      if (latest) {
        setResult((prev) => {
          if (
            prev &&
            prev.videoUrl === latest.videoUrl &&
            prev.action === latest.action &&
            prev.summary === latest.summary &&
            (prev.questions?.length ?? 0) === (latest.questions?.length ?? 0)
          ) {
            return prev;
          }
          const parts = deriveQuizPartsFromResult(latest);
          setQuizPartsDraft(parts);
          setActivePartIndex(0);
          setSavedQuizzesByPart({});
          if (parts.length > 0) {
            setQuizTitleDraft(latest.suggestedTitle || latest.videoTitle || 'Video Lecture Quiz');
          }
          if (latest.videoUrl) setVideoUrl(latest.videoUrl);
          return latest;
        });
      }
    };
    syncFromJobs();
    return subscribeBackgroundJobs(syncFromJobs);
  }, []);

  // UI helpers
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showAllAnswers, setShowAllAnswers] = useState(true);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const detectedYouTubeId = useMemo(() => extractClientYouTubeId(videoUrl), [videoUrl]);
  const urlValid = useMemo(() => isValidHttpUrl(videoUrl), [videoUrl]);

  const parsedCustomCount = useMemo(() => {
    const n = Number.parseInt(customCountInput, 10);
    if (!Number.isFinite(n) || n < 5) return 5;
    return Math.min(500, n);
  }, [customCountInput]);

  const effectiveRequestedCount = useMemo(() => {
    if (questionMode === 'max') return MAX_PER_SINGLE_QUIZ;
    if (questionMode === 'all_from_video') return 500;
    if (questionMode === 'other') return parsedCustomCount;
    return Number(questionMode) || 20;
  }, [questionMode, parsedCustomCount]);

  const activePart = quizPartsDraft[activePartIndex] ?? quizPartsDraft[0] ?? null;
  const totalGeneratedQuestions = useMemo(
    () => quizPartsDraft.reduce((acc, part) => acc + part.questions.length, 0),
    [quizPartsDraft]
  );

  const handlePasteLink = async () => {
    setPasteNotice(null);
    try {
      if (navigator.clipboard?.readText) {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          setVideoUrl(text);
          setErrorMsg(null);
          return;
        }
      }
      setPasteNotice('Tap the link box and paste your YouTube URL.');
    } catch {
      setPasteNotice('Tap the link box and press Paste.');
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    const cleanText = stripRichAiMarkup(text);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cleanText);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = cleanText;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey(null), 2000);
      } catch {
        // Ignore gracefully if WebView blocks all copy paths
      }
    }
  };

  const runVideoAction = async (action: VideoStudyAction) => {
    const trimmedUrl = videoUrl.trim();
    if (!trimmedUrl) {
      setErrorMsg('Please paste a YouTube or public lecture video link first.');
      return;
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setErrorMsg('Please enter a valid link starting with https:// (for example a YouTube share link).');
      return;
    }
    if (questionMode === 'other') {
      const n = Number.parseInt(customCountInput, 10);
      if (!Number.isFinite(n) || n < 5 || n > 500) {
        setErrorMsg('Please enter a number between 5 and 500 in the Other question count box.');
        return;
      }
    }

    setErrorMsg(null);
    setLoadingAction(action);
    setLiveProgressMsg('Checking video duration & starting server analyzer...');
    setSavedQuizzesByPart({});

    try {
      const response = await api.analyzeVideoLink({
        videoUrl: trimmedUrl,
        action,
        additionalComment: additionalComment.trim() || undefined,
        questionMode,
        questionCount: effectiveRequestedCount,
      });

      setResult(response);
      const parts = deriveQuizPartsFromResult(response);
      setQuizPartsDraft(parts);
      setActivePartIndex(0);
      if (parts.length > 0) {
        setQuizTitleDraft(response.suggestedTitle || response.videoTitle || 'Video Lecture Quiz');
      } else {
        setQuizTitleDraft('');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not analyze this video link right now. Please try again.';
      setErrorMsg(msg);
    } finally {
      setLoadingAction(null);
      setLiveProgressMsg(null);
    }
  };

  const handleRemoveDraftQuestion = (partIdx: number, questionId: string) => {
    setQuizPartsDraft((prev) =>
      prev.map((part, idx) =>
        idx === partIdx
          ? { ...part, questions: part.questions.filter((q) => q.id !== questionId) }
          : part
      )
    );
  };

  const getPartTitle = (part: VideoQuizPart): string => {
    const base = quizTitleDraft.trim() || result?.suggestedTitle || 'Video Lecture Quiz';
    if (quizPartsDraft.length <= 1) return base;
    return `${base} · Part ${part.partNumber}`;
  };

  const handleSolvePartNow = (part: VideoQuizPart) => {
    if (!result || part.questions.length === 0) return;
    const nowIso = new Date().toISOString();
    const transientQuiz: QuizFile = {
      id: `transient-video-p${part.partNumber}-${Date.now().toString(36)}`,
      title: getPartTitle(part),
      subject: result.detectedSubject || 'General',
      language: result.detectedLanguage || 'auto',
      pinned: false,
      captureCount: 1,
      questions: part.questions,
      attemptHistory: [],
      bestScorePercent: null,
      isTransientSolve: true,
      sourceSummary: `Video Link: ${result.videoUrl}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onSolveVideoQuiz(transientQuiz);
  };

  const handleSavePartToMyQuizzes = (partIdx: number, openImmediately = false) => {
    const part = quizPartsDraft[partIdx];
    if (!result || !part || part.questions.length === 0) return;
    const { quiz, stats } = api.saveNewQuizWithQuestions({
      title: getPartTitle(part),
      subject: result.detectedSubject || 'General',
      language: result.detectedLanguage || 'auto',
      sourceSummary: `Video Link (${result.action === 'important_quiz' ? 'Important Qs' : 'Full Video'}): ${result.videoUrl}`,
      questions: part.questions,
    });
    setSavedQuizzesByPart((prev) => ({ ...prev, [partIdx]: quiz }));
    onQuizCreatedAndSaved(quiz, stats, { openImmediately });
  };

  const handleSaveAllPartsToMyQuizzes = () => {
    if (!result || quizPartsDraft.length === 0) return;
    const nextSaved: Record<number, QuizFile> = { ...savedQuizzesByPart };
    quizPartsDraft.forEach((part, idx) => {
      if (nextSaved[idx] || part.questions.length === 0) return;
      const { quiz, stats } = api.saveNewQuizWithQuestions({
        title: getPartTitle(part),
        subject: result.detectedSubject || 'General',
        language: result.detectedLanguage || 'auto',
        sourceSummary: `Video Link (Part ${part.partNumber}/${quizPartsDraft.length}): ${result.videoUrl}`,
        questions: part.questions,
      });
      nextSaved[idx] = quiz;
      onQuizCreatedAndSaved(quiz, stats, { openImmediately: false });
    });
    setSavedQuizzesByPart(nextSaved);
  };

  const activeLoadingCard = ACTION_CARDS.find((c) => c.id === loadingAction);
  const allPartsSaved =
    quizPartsDraft.length > 0 &&
    quizPartsDraft.every((p, idx) => p.questions.length === 0 || Boolean(savedQuizzesByPart[idx]));
  const durationBadge = formatDurationBadge(result?.durationSeconds);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pt-3 pb-28 sm:px-6 lg:pb-20">
      {/* HEADER */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-700 shadow-sm transition hover:bg-white dark:border-purple-400/25 dark:bg-[#191142] dark:text-purple-100 dark:hover:bg-[#24195a]"
            aria-label="Back to Home"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
              Study from Video Link
            </h1>
            <p className="truncate text-xs text-slate-600 dark:text-purple-200/80">
              AI watches &amp; listens to YouTube lectures → Quiz, Explain &amp; Notes
            </p>
          </div>
        </div>
        <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/15 px-3 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-200 sm:inline-flex">
          <Video className="h-3.5 w-3.5" />
          Audio + Visual AI
        </span>
      </div>

      {/* INPUT CARD: LINK + YOUTUBE PREVIEW + ADDITIONAL COMMENT */}
      <section className="glass-card rounded-3xl border border-slate-200/80 p-4 shadow-lg dark:border-purple-400/25 dark:bg-[#130d33]/95 sm:p-5">
        <label
          htmlFor="video-link-input"
          className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-purple-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
            Paste Video Link (YouTube)
          </span>
          {videoUrl && (
            <button
              type="button"
              onClick={() => {
                setVideoUrl('');
                setResult(null);
                setErrorMsg(null);
                setQuizPartsDraft([]);
                setSavedQuizzesByPart({});
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium normal-case text-slate-500 hover:text-rose-500 dark:text-purple-300 dark:hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </label>

        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id="video-link-input"
            type="url"
            value={videoUrl}
            onChange={(e) => {
              setVideoUrl(e.target.value);
              setErrorMsg(null);
            }}
            placeholder="https://youtu.be/... or https://www.youtube.com/watch?v=..."
            className="w-full min-w-0 flex-1 rounded-2xl border border-slate-300/90 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-400/30 dark:bg-[#1b1445] dark:text-white dark:placeholder:text-purple-300/50 dark:focus:border-fuchsia-400 dark:focus:bg-[#221a56] dark:focus:text-white"
          />
          <button
            type="button"
            onClick={handlePasteLink}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-purple-400/35 bg-purple-600/15 px-4 py-3 text-xs font-semibold text-purple-700 transition hover:bg-purple-600/25 dark:bg-purple-500/20 dark:text-purple-100 dark:hover:bg-purple-500/30"
          >
            <ClipboardPaste className="h-4 w-4" />
            Paste Link
          </button>
        </div>

        {pasteNotice && (
          <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-300">{pasteNotice}</p>
        )}

        {/* LIVE YOUTUBE THUMBNAIL PREVIEW */}
        {detectedYouTubeId && (
          <div className="mt-3 flex items-center gap-3 overflow-hidden rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-2.5">
            <img
              src={`https://img.youtube.com/vi/${detectedYouTubeId}/hqdefault.jpg`}
              alt="YouTube lecture preview"
              className="h-16 w-28 shrink-0 rounded-xl object-cover shadow"
            />
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                YouTube Lecture Ready
              </div>
              <p className="mt-1 truncate text-xs text-slate-700 dark:text-purple-100/90">
                AI will analyze both spoken audio &amp; board/screen questions.
              </p>
            </div>
          </div>
        )}

        {!detectedYouTubeId && urlValid && (
          <div className="mt-3 flex items-center gap-2 rounded-2xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200">
            <Link2 className="h-4 w-4 shrink-0" />
            <span>
              Public web/lecture URL detected. Note: Public YouTube links give the deepest frame-by-frame &amp; audio analysis.
            </span>
          </div>
        )}

        {/* ADDITIONAL COMMENT / CUSTOM INSTRUCTIONS */}
        <div className="mt-4">
          <label
            htmlFor="video-additional-comment"
            className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-purple-200"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-fuchsia-500 dark:text-fuchsia-400" />
            Additional Comment (Optional)
          </label>
          <textarea
            id="video-additional-comment"
            rows={2}
            value={additionalComment}
            onChange={(e) => setAdditionalComment(e.target.value)}
            placeholder="e.g. Hindi me explain karo, sirf numericals aur formulas par 20 questions banao, Class 10 Bihar Board / NEET level..."
            className="mt-1.5 w-full resize-none rounded-2xl border border-slate-300/90 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-400/30 dark:bg-[#1b1445] dark:text-white dark:placeholder:text-purple-300/50 dark:focus:border-fuchsia-400 dark:focus:bg-[#221a56] dark:focus:text-white"
          />
        </div>

        {/* QUIZ QUESTION COUNT SELECTOR (10, 20, 50, 70, 100, Max, All from video, Other) */}
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-purple-200">
              Number of Questions (Quiz Actions)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-purple-300/80">
              Max {MAX_PER_SINGLE_QUIZ} / quiz · Extra auto-splits into Part 2, 3…
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {QUESTION_MODE_OPTIONS.map((opt) => {
              const selected = questionMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => {
                    setQuestionMode(opt.mode);
                    setErrorMsg(null);
                  }}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    selected
                      ? 'bg-gradient-to-r from-fuchsia-600 to-purple-600 text-white shadow-[0_0_14px_rgba(168,85,247,0.55)]'
                      : 'border border-slate-300/80 bg-slate-100 text-slate-700 hover:bg-slate-200 dark:border-purple-400/25 dark:bg-[#1a1340] dark:text-purple-200 dark:hover:bg-[#261c5c]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {questionMode === 'other' && (
            <div className="mt-2.5 flex flex-col gap-2 rounded-2xl border border-purple-400/30 bg-purple-500/10 p-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="video-custom-q-count"
                  className="shrink-0 text-xs font-semibold text-slate-700 dark:text-purple-100"
                >
                  Custom Questions:
                </label>
                <input
                  id="video-custom-q-count"
                  type="number"
                  min={5}
                  max={500}
                  value={customCountInput}
                  onChange={(e) => setCustomCountInput(e.target.value)}
                  placeholder="e.g. 220"
                  className="w-28 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-400/35 dark:bg-[#1b1445] dark:text-white dark:focus:border-fuchsia-400 dark:focus:bg-[#221a56] dark:focus:text-white"
                />
              </div>
              <p className="text-[11px] leading-snug text-slate-600 dark:text-purple-200/85">
                {parsedCustomCount > MAX_PER_SINGLE_QUIZ
                  ? `Above ${MAX_PER_SINGLE_QUIZ} (Max) → will auto-split into ${Math.ceil(parsedCustomCount / MAX_PER_SINGLE_QUIZ)} separate quizzes (Part 1 = ${MAX_PER_SINGLE_QUIZ} Qs, then Part 2, …)!`
                  : `Enter any count from 5 to 500. Above ${MAX_PER_SINGLE_QUIZ} shifts automatically into the next quiz.`}
              </p>
            </div>
          )}

          {questionMode === 'all_from_video' && (
            <p className="mt-2 text-[11px] text-cyan-700 dark:text-cyan-300/90">
              AI will extract every distinct question &amp; concept taught in the entire video. If it exceeds {MAX_PER_SINGLE_QUIZ} Qs, extra questions automatically roll into Part 2, Part 3 quizzes.
            </p>
          )}
        </div>

        {/* 5 REQUIRED ACTION BUTTONS */}
        <div className="mt-5">
          <p className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-purple-200">
            Choose Action
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {ACTION_CARDS.map((card, idx) => {
              const Icon = card.icon;
              const isBusy = loadingAction === card.id;
              const isAnyBusy = loadingAction !== null;
              const isWide = idx === 4; // 5th button spans full width cleanly on 2-col grid
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={isAnyBusy}
                  onClick={() => void runVideoAction(card.id)}
                  className={`${
                    isWide ? 'sm:col-span-2' : ''
                  } group relative flex items-center gap-3 overflow-hidden rounded-2xl border ${card.border} bg-gradient-to-r ${card.gradient} px-4 py-3.5 text-left text-white shadow-md transition-all hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm">
                    {isBusy ? (
                      <Loader2 className="h-5 w-5 animate-spin text-white" />
                    ) : (
                      <Icon className="h-5 w-5 text-white" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-sm font-bold leading-tight text-white sm:text-[15px]">
                      {card.label}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-white/85">
                      {card.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <p className="mt-3 text-[11px] text-slate-500 dark:text-purple-300/70">
          Tip: Works best on public YouTube lecture videos (private or paid DRM app videos cannot be accessed directly).
        </p>
      </section>

      {/* ERROR BANNER */}
      {errorMsg && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-400/45 bg-rose-500/15 px-4 py-3 text-sm text-rose-700 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-500 dark:text-rose-300" />
          <p className="min-w-0 flex-1">{errorMsg}</p>
        </div>
      )}

      {/* LOADING STATE WITH LIVE SERVER PROGRESS */}
      {loadingAction && (
        <div className="mt-5 flex flex-col items-center justify-center rounded-3xl border border-purple-400/30 bg-purple-950/35 px-6 py-10 text-center">
          <Loader2 className="h-9 w-9 animate-spin text-fuchsia-400" />
          <p className="mt-3 font-display text-base font-bold text-slate-900 dark:text-white">
            {activeLoadingCard?.loadingLabel || 'Analyzing lecture video...'}
          </p>
          {liveProgressMsg && (
            <p className="mt-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-1 text-xs font-semibold text-cyan-700 dark:text-cyan-200">
              {liveProgressMsg}
            </p>
          )}
          <p className="mt-2 max-w-md text-xs text-slate-600 dark:text-purple-200/80">
            Multi-hour classes (up to 12 hours) automatically split into 40-min chapters &amp; keep running in the background even if you close the app or turn off internet!
          </p>
        </div>
      )}

      {/* RESULT PANEL */}
      {!loadingAction && result && (
        <section className="mt-5 space-y-4">
          {/* METADATA & TOPICS HEADER */}
          <div className="glass-card rounded-3xl border border-purple-400/30 p-4 dark:bg-[#130d33]/95 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                  <span className="rounded-lg bg-purple-500/20 px-2.5 py-0.5 text-purple-700 dark:text-purple-200">
                    {result.detectedSubject}
                  </span>
                  <span className="rounded-lg bg-cyan-500/20 px-2.5 py-0.5 text-cyan-700 dark:text-cyan-200">
                    {result.detectedLanguage}
                  </span>
                  <span className="rounded-lg bg-emerald-500/20 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-200">
                    {result.action === 'make_quiz'
                      ? 'Full Quiz'
                      : result.action === 'important_quiz'
                        ? 'Important Qs Quiz'
                        : result.action === 'important_questions'
                          ? 'Important Questions'
                          : result.action === 'explain'
                            ? 'Full Explanation'
                            : 'Summary'}
                  </span>
                  {durationBadge && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-0.5 text-amber-700 dark:text-amber-200">
                      <Clock className="h-3 w-3" />
                      {durationBadge}
                      {result.totalSegments && result.totalSegments > 1
                        ? ` · ${result.segmentsProcessed ?? result.totalSegments}/${result.totalSegments} Chapters`
                        : ''}
                    </span>
                  )}
                </div>
                <h2 className="mt-2 font-display text-lg font-bold text-slate-900 dark:text-white sm:text-xl">
                  {result.videoTitle}
                </h2>
                {result.summary && (
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-purple-200/85 sm:text-sm">
                    {result.summary}
                  </p>
                )}
              </div>
            </div>

            {result.topicsCovered && result.topicsCovered.length > 0 && (
              <div className="mt-3">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-purple-300/75">
                  Topics Covered in Video
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {result.topicsCovered.map((topic, i) => (
                    <span
                      key={i}
                      className="rounded-lg border border-slate-200 bg-slate-100/90 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-purple-400/25 dark:bg-[#1d154c] dark:text-purple-100"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* MODE A: QUIZ RESULT (Make Quiz / Quiz of Important Questions — supports Auto-Split Multi-Part Quizzes!) */}
          {(result.action === 'make_quiz' || result.action === 'important_quiz') && activePart && (
            <div className="glass-card rounded-3xl border border-purple-400/30 p-4 dark:bg-[#130d33]/95 sm:p-5">
              {/* Multi-Part Switcher when > 150 Questions shifted into Part 2, Part 3... */}
              {quizPartsDraft.length > 1 && (
                <div className="mb-4 rounded-2xl border border-fuchsia-400/35 bg-fuchsia-500/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-fuchsia-700 dark:text-fuchsia-200">
                      <Layers className="h-4 w-4 shrink-0" />
                      <span>
                        Auto-Split into {quizPartsDraft.length} Quizzes ({totalGeneratedQuestions} Total Qs · Max {MAX_PER_SINGLE_QUIZ}/Quiz)
                      </span>
                    </div>
                    {!allPartsSaved ? (
                      <button
                        type="button"
                        onClick={handleSaveAllPartsToMyQuizzes}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-emerald-500"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save All {quizPartsDraft.length} Quizzes
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        All {quizPartsDraft.length} Saved!
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {quizPartsDraft.map((part, idx) => {
                      const isCurrent = idx === activePartIndex;
                      const isPartSaved = Boolean(savedQuizzesByPart[idx]);
                      return (
                        <button
                          key={part.partNumber}
                          type="button"
                          onClick={() => setActivePartIndex(idx)}
                          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                            isCurrent
                              ? 'bg-purple-600 text-white shadow'
                              : 'border border-purple-400/30 bg-white/80 text-slate-700 hover:bg-white dark:bg-[#1a1342] dark:text-purple-100 dark:hover:bg-[#251b5c]'
                          }`}
                        >
                          <span>Part {part.partNumber}</span>
                          <span className="opacity-80">({part.questions.length} Qs)</span>
                          {isPartSaved && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="video-quiz-title"
                    className="text-xs font-semibold text-slate-600 dark:text-purple-200"
                  >
                    {quizPartsDraft.length > 1
                      ? `Base Quiz Name (Viewing Part ${activePart.partNumber} · ${activePart.questions.length} Qs)`
                      : `Quiz Name (${activePart.questions.length} Questions)`}
                  </label>
                  <input
                    id="video-quiz-title"
                    type="text"
                    value={quizTitleDraft}
                    onChange={(e) => setQuizTitleDraft(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 focus:border-purple-500 focus:outline-none dark:border-purple-400/30 dark:bg-[#1b1445] dark:text-white dark:focus:border-fuchsia-400 dark:focus:bg-[#221a56] dark:focus:text-white"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={activePart.questions.length === 0}
                    onClick={() => handleSolvePartNow(activePart)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-purple-600 px-4 py-2.5 text-xs font-bold text-white shadow-md transition hover:brightness-110 disabled:opacity-50"
                  >
                    <Play className="h-4 w-4 fill-white" />
                    {quizPartsDraft.length > 1 ? `Solve Part ${activePart.partNumber}` : 'Solve Now'}
                  </button>
                  {!savedQuizzesByPart[activePartIndex] ? (
                    <button
                      type="button"
                      disabled={activePart.questions.length === 0}
                      onClick={() => handleSavePartToMyQuizzes(activePartIndex, false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-600/20 px-4 py-2.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-600/30 dark:text-emerald-200 disabled:opacity-50"
                    >
                      <Save className="h-4 w-4" />
                      {quizPartsDraft.length > 1
                        ? `Save Part ${activePart.partNumber}`
                        : 'Save to My Quizzes'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenSavedQuiz(savedQuizzesByPart[activePartIndex].id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Saved! Open Quiz
                    </button>
                  )}
                </div>
              </div>

              {savedQuizzesByPart[activePartIndex] && (
                <p className="mt-2 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                  Saved as a separate quiz file in My Quizzes!
                </p>
              )}

              {/* QUESTION PREVIEW LIST */}
              <div className="mt-4 space-y-3">
                {activePart.questions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-2xl border border-slate-200/80 bg-white/80 p-3.5 dark:border-purple-400/20 dark:bg-[#1a1342]/90"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        <span className="mr-1.5 font-mono text-purple-600 dark:text-fuchsia-300">
                          Q{activePartIndex * MAX_PER_SINGLE_QUIZ + idx + 1}.
                        </span>
                        {q.question}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRemoveDraftQuestion(activePartIndex, q.id)}
                        title="Remove question"
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {q.options.map((opt, oi) => (
                        <div
                          key={oi}
                          className={`rounded-xl px-3 py-1.5 text-xs ${
                            oi === q.correctIndex
                              ? 'border border-emerald-400/50 bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-200'
                              : 'border border-slate-200/70 bg-slate-50 text-slate-700 dark:border-purple-400/15 dark:bg-[#130e33] dark:text-purple-100/85'
                          }`}
                        >
                          <span className="mr-1.5 font-mono font-bold">
                            {String.fromCharCode(65 + oi)}.
                          </span>
                          {opt}
                        </div>
                      ))}
                    </div>
                    {(q.importanceReason || q.conceptTag) && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {q.conceptTag && (
                          <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-purple-700 dark:text-purple-200">
                            {q.conceptTag}
                          </span>
                        )}
                        {q.isImportantFlashcard && (
                          <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-200">
                            ★ {q.importanceReason || 'Important'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* MODE B: IMPORTANT QUESTIONS Q&A LIST */}
          {result.action === 'important_questions' && result.importantQuestions && (
            <div className="glass-card rounded-3xl border border-amber-400/35 p-4 dark:bg-[#130d33]/95 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {result.importantQuestions.length} Important Questions from Video
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllAnswers((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-purple-400/30 dark:text-purple-100"
                  >
                    {showAllAnswers ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showAllAnswers ? 'Hide Answers' : 'Show Answers'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        'imp_qs',
                        result.importantQuestions!
                          .map(
                            (item, i) =>
                              `Q${i + 1}. ${item.question}\nAnswer: ${item.answer}\nWhy Important: ${item.reason}`
                          )
                          .join('\n\n')
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-purple-400/35 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-700 dark:text-purple-100"
                  >
                    {copiedKey === 'imp_qs' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey === 'imp_qs' ? 'Copied' : 'Copy All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runVideoAction('important_quiz')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-purple-600 px-3 py-1.5 text-xs font-bold text-white shadow"
                  >
                    <Flame className="h-3.5 w-3.5" />
                    Quiz of Important Questions
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {result.importantQuestions.map((item, idx) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-200/80 bg-white/85 p-4 dark:border-purple-400/20 dark:bg-[#1a1342]/90"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-amber-700 dark:text-amber-200">
                        #{idx + 1} · {item.reason}
                      </span>
                      {item.conceptTag && (
                        <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-purple-700 dark:text-purple-200">
                          {item.conceptTag}
                        </span>
                      )}
                      {item.timestamp && (
                        <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 font-mono text-cyan-700 dark:text-cyan-200">
                          @{item.timestamp}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                      <RichAiText content={item.question} compact />
                    </div>
                    {showAllAnswers && (
                      <div className="mt-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3 text-xs leading-relaxed text-slate-800 dark:text-emerald-100 sm:text-sm">
                        <span className="font-display font-bold text-emerald-700 dark:text-emerald-300">
                          Answer:{' '}
                        </span>
                        <RichAiText content={item.answer} compact className="mt-1" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* MODE C: EXPLAIN / SUMMARIZE MARKDOWN NOTES */}
          {(result.action === 'explain' || result.action === 'summarize') && result.markdownContent && (
            <div className="glass-card rounded-3xl border border-cyan-400/30 p-4 dark:bg-[#130d33]/95 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {result.action === 'explain' ? 'Complete Video Explanation' : 'Revision Summary'}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyText('notes', result.markdownContent!)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-purple-400/35 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-700 dark:text-purple-100"
                  >
                    {copiedKey === 'notes' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey === 'notes' ? 'Copied' : 'Copy Notes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runVideoAction('make_quiz')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Make Quiz
                  </button>
                  <button
                    type="button"
                    onClick={() => void runVideoAction('important_quiz')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-purple-600 px-3 py-1.5 text-xs font-bold text-white shadow"
                  >
                    <Flame className="h-3.5 w-3.5" />
                    Important Quiz
                  </button>
                </div>
              </div>

              <RichAiText
                content={result.markdownContent}
                className="font-devanagari text-sm text-slate-800 dark:text-purple-100/95"
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
