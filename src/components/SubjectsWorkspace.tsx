import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Atom,
  BookOpen,
  BookText,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  FileCheck2,
  FileDown,
  FileQuestion,
  FileText,
  FlaskConical,
  Globe2,
  GraduationCap,
  HelpCircle,
  History,
  Landmark,
  Languages,
  Leaf,
  Lightbulb,
  ListTree,
  Loader2,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import {
  buildChapterRecordKey,
  doesClassRequireBoard,
  getBoardDefinition,
  getSubjectChaptersCount,
  getSubjectsForClassAndBoard,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  normalizeBoardId,
  normalizeClassId,
} from '../data/subjectsSyllabus';
import { api } from '../services/api';
import {
  fetchCloudBoardSections,
  fetchCloudChapterSections,
  subscribeCloudBoardSections,
  subscribeCloudChapterSections,
  syncCloudChapterSection,
} from '../services/firestoreSync';
import {
  getAutopilotStatusPresentation,
  isBackgroundFirestoreSyncBudgetExhausted,
  isFirestoreQuotaPaused,
} from '../utils/firestoreQuotaGuard';
import { localOfflineStore } from '../services/localOfflineStore';
import { containsAsciiDiagram } from '../utils/svgDiagramUtils';
const JeetInteractiveTutorModal = lazy(() =>
  import('./JeetInteractiveTutorModal').then((m) => ({ default: m.JeetInteractiveTutorModal }))
);
import type {
  BoardId,
  ChapterAiContext,
  ChapterLearningBundle,
  ChapterProgressSummary,
  ChapterQuizDifficulty,
  ChapterQuizFocus,
  ChapterSectionRecord,
  LearningSectionType,
  QuizFile,
  SectionGenerationStatus,
  SubjectDefinition,
  SubjectPartDefinition,
  SubjectsAutopilotStatus,
  SubjectsModelTaskAssignment,
  SyllabusChapterDefinition,
} from '../types';
import {
  exportCompleteChapterPdf,
  exportCompleteChapterZipPackage,
  exportSingleSectionPdf,
} from '../utils/chapterPdfZipExport';
import {
  attachCurriculumScopeToQuiz,
  filterQuizzesForCurriculumLevel,
  stripCurriculumScopeTag,
  type QuizCurriculumLevel,
} from '../utils/quizCurriculumMatcher';
import { isV3SectionContent, stripV3MetadataComment } from '../types/subjectsV3';
import { ClassBoardSelectModal } from './ClassBoardSelectModal';
import { RichAiText } from './RichAiText';
import { SubjectV3SectionRenderer } from './SubjectQuestionsSection';

interface SubjectsWorkspaceProps {
  studentClassFromProfile: string | null;
  userName: string | null;
  firebaseUser: FirebaseUser | null;
  quizzes?: QuizFile[];
  onPlayQuiz?: (quizId: string) => void;
  onSaveProfileClass?: (formattedClass: string) => void;
  onBackHome: () => void;
  onAskFromAi: (context: ChapterAiContext) => void;
  onQuizGenerated: (quiz: QuizFile, options?: { openImmediately?: boolean }) => void;
}

type SubjectsScreenStep = 'subjects' | 'parts' | 'chapters' | 'chapter_workspace' | 'section_detail';

function renderSubjectIcon(icon: string, className = 'h-6 w-6') {
  switch (icon) {
    case 'flask':
      return <FlaskConical className={className} />;
    case 'atom':
      return <Atom className={className} />;
    case 'beaker':
      return <FlaskConical className={className} />;
    case 'leaf':
      return <Leaf className={className} />;
    case 'globe':
      return <Globe2 className={className} />;
    case 'landmark':
      return <Landmark className={className} />;
    case 'scale':
      return <Scale className={className} />;
    case 'trending':
      return <TrendingUp className={className} />;
    case 'languages':
      return <Languages className={className} />;
    case 'calculator':
      return <Calculator className={className} />;
    case 'scroll':
      return <BookText className={className} />;
    case 'book':
    default:
      return <BookOpen className={className} />;
  }
}

function renderSectionIcon(sectionType: LearningSectionType, className = 'h-5 w-5') {
  switch (sectionType) {
    case 'full_explanation':
      return <BookOpen className={className} />;
    case 'key_points':
      return <Lightbulb className={className} />;
    case 'main_topic':
      return <ListTree className={className} />;
    case 'important_questions':
      return <FileQuestion className={className} />;
    case 'predicted_questions':
      return <Sparkles className={className} />;
    case 'less_important_recognisable':
      return <HelpCircle className={className} />;
    case 'short_notes_quick_revision':
      return <Zap className={className} />;
  }
}

function getSectionAccentClasses(accent: string): string {
  switch (accent) {
    case 'blue':
      return 'bg-blue-500/20 text-blue-300 border-blue-400/35';
    case 'amber':
      return 'bg-amber-500/20 text-amber-300 border-amber-400/35';
    case 'purple':
      return 'bg-purple-500/20 text-purple-300 border-purple-400/35';
    case 'rose':
      return 'bg-rose-500/20 text-rose-300 border-rose-400/35';
    case 'cyan':
      return 'bg-cyan-500/20 text-cyan-300 border-cyan-400/35';
    case 'violet':
      return 'bg-violet-500/20 text-violet-300 border-violet-400/35';
    case 'emerald':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35';
    default:
      return 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/35';
  }
}

function getStatusMeta(status: SectionGenerationStatus): {
  label: string;
  textClass: string;
  dotClass: string;
} {
  switch (status) {
    case 'VERIFIED':
      return { label: 'Verified', textClass: 'text-emerald-300', dotClass: 'bg-emerald-400' };
    case 'SAVED':
      return { label: 'Saved', textClass: 'text-cyan-300', dotClass: 'bg-cyan-400' };
    case 'NEEDS_REVIEW':
      return { label: 'Saved · Review', textClass: 'text-amber-300', dotClass: 'bg-amber-400' };
    case 'GENERATING':
      return { label: 'Generating...', textClass: 'text-fuchsia-300', dotClass: 'bg-fuchsia-400 animate-pulse' };
    case 'VERIFYING':
      return { label: 'Verifying...', textClass: 'text-violet-300', dotClass: 'bg-violet-400 animate-pulse' };
    case 'QUEUED':
      return { label: 'Queued', textClass: 'text-indigo-300', dotClass: 'bg-indigo-400 animate-pulse' };
    case 'FAILED':
      return { label: 'Failed', textClass: 'text-rose-300', dotClass: 'bg-rose-400' };
    case 'NOT_GENERATED':
    default:
      return { label: 'Not Generated', textClass: 'text-indigo-200/55', dotClass: 'bg-indigo-300/40' };
  }
}

interface VibrantCardPalette {
  cardClass: string;
  badgeClass: string;
  titleAccentClass: string;
  barClass: string;
  pillClass: string;
}

const VIBRANT_CARD_PALETTES: VibrantCardPalette[] = [
  {
    // 0: Cyan-Sky Electric
    cardClass:
      'border-cyan-400/50 bg-gradient-to-br from-[#06283d]/95 via-[#0b1d3b]/95 to-[#121236]/95 hover:border-cyan-300/85 shadow-[0_8px_26px_rgba(6,182,212,0.22)]',
    badgeClass:
      'border-cyan-300/55 bg-gradient-to-br from-cyan-500/35 to-sky-600/30 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.32)]',
    titleAccentClass: 'text-cyan-100 group-hover:text-cyan-200',
    barClass: 'from-cyan-400 via-sky-400 to-blue-500',
    pillClass: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200',
  },
  {
    // 1: Emerald-Teal Neon
    cardClass:
      'border-emerald-400/50 bg-gradient-to-br from-[#062e24]/95 via-[#09232d]/95 to-[#101434]/95 hover:border-emerald-300/85 shadow-[0_8px_26px_rgba(16,185,129,0.22)]',
    badgeClass:
      'border-emerald-300/55 bg-gradient-to-br from-emerald-500/35 to-teal-600/30 text-emerald-200 shadow-[0_0_16px_rgba(52,211,153,0.32)]',
    titleAccentClass: 'text-emerald-100 group-hover:text-emerald-200',
    barClass: 'from-emerald-400 via-teal-400 to-cyan-400',
    pillClass: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200',
  },
  {
    // 2: Amber-Orange Solar
    cardClass:
      'border-amber-400/50 bg-gradient-to-br from-[#361d06]/95 via-[#2c1516]/95 to-[#190f2e]/95 hover:border-amber-300/85 shadow-[0_8px_26px_rgba(245,158,11,0.22)]',
    badgeClass:
      'border-amber-300/55 bg-gradient-to-br from-amber-500/35 to-orange-600/30 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.32)]',
    titleAccentClass: 'text-amber-100 group-hover:text-amber-200',
    barClass: 'from-amber-400 via-orange-500 to-rose-500',
    pillClass: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  },
  {
    // 3: Rose-Crimson Ruby
    cardClass:
      'border-rose-400/50 bg-gradient-to-br from-[#3a0a22]/95 via-[#2b0c2c]/95 to-[#160d33]/95 hover:border-rose-300/85 shadow-[0_8px_26px_rgba(244,63,94,0.24)]',
    badgeClass:
      'border-rose-300/55 bg-gradient-to-br from-rose-500/35 to-pink-600/30 text-rose-200 shadow-[0_0_16px_rgba(251,113,133,0.32)]',
    titleAccentClass: 'text-rose-100 group-hover:text-rose-200',
    barClass: 'from-rose-400 via-pink-500 to-fuchsia-500',
    pillClass: 'border-rose-400/40 bg-rose-500/20 text-rose-200',
  },
  {
    // 4: Purple-Violet Cosmic
    cardClass:
      'border-purple-400/50 bg-gradient-to-br from-[#2a0d45]/95 via-[#20103d]/95 to-[#121134]/95 hover:border-purple-300/85 shadow-[0_8px_26px_rgba(168,85,247,0.24)]',
    badgeClass:
      'border-purple-300/55 bg-gradient-to-br from-purple-500/35 to-violet-600/30 text-purple-200 shadow-[0_0_16px_rgba(192,132,252,0.32)]',
    titleAccentClass: 'text-purple-100 group-hover:text-purple-200',
    barClass: 'from-purple-400 via-fuchsia-500 to-pink-500',
    pillClass: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
  },
  {
    // 5: Royal Blue-Indigo Sapphire
    cardClass:
      'border-blue-400/50 bg-gradient-to-br from-[#0b1f46]/95 via-[#13183e]/95 to-[#191036]/95 hover:border-blue-300/85 shadow-[0_8px_26px_rgba(59,130,246,0.24)]',
    badgeClass:
      'border-blue-300/55 bg-gradient-to-br from-blue-500/35 to-indigo-600/30 text-blue-200 shadow-[0_0_16px_rgba(96,165,250,0.32)]',
    titleAccentClass: 'text-blue-100 group-hover:text-blue-200',
    barClass: 'from-blue-400 via-indigo-400 to-violet-500',
    pillClass: 'border-blue-400/40 bg-blue-500/20 text-blue-200',
  },
  {
    // 6: Fuchsia-Magenta Neon
    cardClass:
      'border-fuchsia-400/50 bg-gradient-to-br from-[#370a3b]/95 via-[#270d39]/95 to-[#150e34]/95 hover:border-fuchsia-300/85 shadow-[0_8px_26px_rgba(217,70,239,0.24)]',
    badgeClass:
      'border-fuchsia-300/55 bg-gradient-to-br from-fuchsia-500/35 to-rose-600/30 text-fuchsia-200 shadow-[0_0_16px_rgba(232,121,249,0.32)]',
    titleAccentClass: 'text-fuchsia-100 group-hover:text-fuchsia-200',
    barClass: 'from-fuchsia-400 via-pink-500 to-amber-400',
    pillClass: 'border-fuchsia-400/40 bg-fuchsia-500/20 text-fuchsia-200',
  },
  {
    // 7: Teal-Lime Matrix
    cardClass:
      'border-teal-400/50 bg-gradient-to-br from-[#062d2d]/95 via-[#0b2334]/95 to-[#131436]/95 hover:border-teal-300/85 shadow-[0_8px_26px_rgba(20,184,166,0.24)]',
    badgeClass:
      'border-teal-300/55 bg-gradient-to-br from-teal-500/35 to-emerald-600/30 text-teal-200 shadow-[0_0_16px_rgba(45,212,191,0.32)]',
    titleAccentClass: 'text-teal-100 group-hover:text-teal-200',
    barClass: 'from-teal-400 via-emerald-400 to-lime-400',
    pillClass: 'border-teal-400/40 bg-teal-500/20 text-teal-200',
  },
];

function getVibrantPaletteByAccentOrIndex(accent?: string, index = 0): VibrantCardPalette {
  switch (accent) {
    case 'cyan':
      return VIBRANT_CARD_PALETTES[0];
    case 'emerald':
      return VIBRANT_CARD_PALETTES[1];
    case 'amber':
      return VIBRANT_CARD_PALETTES[2];
    case 'rose':
      return VIBRANT_CARD_PALETTES[3];
    case 'purple':
    case 'violet':
      return VIBRANT_CARD_PALETTES[4];
    case 'blue':
    case 'indigo':
      return VIBRANT_CARD_PALETTES[5];
    case 'fuchsia':
      return VIBRANT_CARD_PALETTES[6];
    default:
      return VIBRANT_CARD_PALETTES[index % VIBRANT_CARD_PALETTES.length];
  }
}

export function SubjectsWorkspace({
  studentClassFromProfile,
  userName,
  firebaseUser,
  quizzes = [],
  onPlayQuiz,
  onSaveProfileClass,
  onBackHome,
  onAskFromAi,
  onQuizGenerated,
}: SubjectsWorkspaceProps) {
  // Resolve initial class/board from saved Subjects preference or profile (only auto-skip if BOTH class & board are known)
  const initialSelection = useMemo(() => {
    const savedPref = localOfflineStore.getSubjectsPreference();
    if (savedPref && savedPref.classId && savedPref.boardId) {
      return {
        hasSaved: true,
        classId: savedPref.classId,
        classLabel: savedPref.classLabel,
        boardId: normalizeBoardId(savedPref.boardId),
      };
    }
    const parsedProfile = normalizeClassId(studentClassFromProfile);
    if (parsedProfile && parsedProfile.classId && parsedProfile.extractedBoardId) {
      return {
        hasSaved: true,
        classId: parsedProfile.classId,
        classLabel: parsedProfile.classLabel,
        boardId: parsedProfile.extractedBoardId,
      };
    }
    return {
      hasSaved: false,
      classId: parsedProfile?.classId || 'class-10',
      classLabel: parsedProfile?.classLabel || 'Class 10',
      boardId: 'bseb' as BoardId,
    };
  }, [studentClassFromProfile]);

  const [classId, setClassId] = useState<string>(initialSelection.classId);
  const [classLabel, setClassLabel] = useState<string>(initialSelection.classLabel);
  const [boardId, setBoardId] = useState<BoardId>(initialSelection.boardId);
  const [needsClassSelection, setNeedsClassSelection] = useState<boolean>(
    !initialSelection.hasSaved
  );
  const [classModalOpen, setClassModalOpen] = useState<boolean>(false);

  // Navigation hierarchy
  const [step, setStep] = useState<SubjectsScreenStep>('subjects');
  const [subjects, setSubjects] = useState<SubjectDefinition[]>(() =>
    initialSelection.hasSaved
      ? getSubjectsForClassAndBoard(
          initialSelection.classId,
          initialSelection.boardId,
          initialSelection.classLabel
        )
      : []
  );
  const [chapterProgressMap, setChapterProgressMap] = useState<
    Record<string, ChapterProgressSummary>
  >({});
  const [loadingSyllabus, setLoadingSyllabus] = useState(false);

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [chapterSearch, setChapterSearch] = useState('');

  // Chapter workspace & section state
  const [bundle, setBundle] = useState<ChapterLearningBundle | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [activeSectionType, setActiveSectionType] = useState<LearningSectionType | null>(null);
  const [busySectionType, setBusySectionType] = useState<LearningSectionType | null>(null);
  const [verifyingSectionType, setVerifyingSectionType] = useState<LearningSectionType | null>(null);
  const [batchStarting, setBatchStarting] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showModelsInfo, setShowModelsInfo] = useState(false);
  const [modelAssignments, setModelAssignments] = useState<SubjectsModelTaskAssignment[]>([]);

  // Bottom action modals: MAKE QUIZ, GLOBAL QUIZ LIST & EXPORT
  const [quizModalOpen, setQuizModalOpen] = useState(false);
  const [quizTargetLevel, setQuizTargetLevel] = useState<QuizCurriculumLevel>('chapter');
  const [quizListModalTarget, setQuizListModalTarget] = useState<{
    level: QuizCurriculumLevel;
    title: string;
    subtitle: string;
    subjectId: string;
    partId: string | null;
    chapterId: string | null;
  } | null>(null);
  const [quizFocus, setQuizFocus] = useState<ChapterQuizFocus>('mixed');
  const [quizDifficulty, setQuizDifficulty] = useState<ChapterQuizDifficulty>('board_exam');
  const [quizCount, setQuizCount] = useState<number>(50);
  const [quizLanguage, setQuizLanguage] = useState<string>('auto');
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);

  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportBusyLabel, setExportBusyLabel] = useState<string | null>(null);
  const [exportProgressPct, setExportProgressPct] = useState<number>(0);
  const [exportStatusMsg, setExportStatusMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [autopilotStatus, setAutopilotStatus] = useState<SubjectsAutopilotStatus | null>(null);
  const [generatingChapterId, setGeneratingChapterId] = useState<string | null>(null);
  const [jeetModalState, setJeetModalState] = useState<{
    open: boolean;
    topic: string;
    classLevel: string;
    language: string;
  }>({ open: false, topic: '', classLevel: 'Class 10 / JEE Foundation', language: 'Hinglish' });
  const lastAutopilotCompletedRef = useRef<number>(-1);

  const pollTimerRef = useRef<number | null>(null);
  const sectionReaderScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (step === 'section_detail' && sectionReaderScrollRef.current) {
      sectionReaderScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [step, activeSectionType]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  // Load saved backend preference + model assignments on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [pref, cfg] = await Promise.all([
          api.getSubjectsPreference().catch(() => null),
          api.getSubjectsConfig().catch(() => null),
        ]);
        if (cancelled) return;
        if (cfg?.modelAssignments) {
          setModelAssignments(cfg.modelAssignments);
        }
        if (pref && !initialSelection.hasSaved) {
          setClassId(pref.classId);
          setClassLabel(pref.classLabel);
          setBoardId(normalizeBoardId(pref.boardId));
          setNeedsClassSelection(false);
        }
      } catch {
        // Non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSelection.hasSaved]);

  // Fetch syllabus & progress whenever classId / boardId changes
  const refreshSyllabus = useCallback(async () => {
    if (!classId) return;
    // Render local verified syllabus immediately for instant 0ms response
    const localSubjects = getSubjectsForClassAndBoard(classId, boardId, classLabel);
    setSubjects(localSubjects);
    setLoadingSyllabus(true);
    try {
      await localOfflineStore.ensureSeedHydrated();
      const localSyllabus = localOfflineStore.buildLocalSubjectsSyllabus({
        classId,
        boardId,
        classLabel,
      });
      setSubjects(localSyllabus.subjects);
      setChapterProgressMap(localSyllabus.chapterProgress);

      const res = await api.getSubjectsSyllabus({ classId, boardId, classLabel });
      setSubjects(res.subjects);
      setChapterProgressMap(res.chapterProgress ?? localSyllabus.chapterProgress);

      const applySyncedSections = (incoming: ChapterSectionRecord[]) => {
        if (!incoming || incoming.length === 0) return;
        localOfflineStore.saveCachedChapterSections(incoming);
        const enrichedLocal = localOfflineStore.buildLocalSubjectsSyllabus({
          classId,
          boardId,
          classLabel,
        });
        setChapterProgressMap((prev) => {
          const merged = { ...prev };
          for (const [chId, locProg] of Object.entries(enrichedLocal.chapterProgress)) {
            const cur = merged[chId];
            if (
              !cur ||
              locProg.savedSections > cur.savedSections ||
              (locProg.savedSections === cur.savedSections &&
                locProg.verifiedSections > cur.verifiedSections)
            ) {
              merged[chId] = locProg;
            }
          }
          return merged;
        });
      };

      // Primary full-library sync from gzipped Express backend snapshot (works even if Firestore daily quota is paused!)
      void api
        .getSubjectsLibrarySnapshot({ boardId, classId, limit: 2500 })
        .then((snap) => {
          if (snap?.sections?.length) {
            applySyncedSections(snap.sections);
          }
        })
        .catch(() => {
          // Non-blocking fallback
        });

      // Secondary cloud sync: fetch board sections from Firestore (/subjectChapterSections) when available
      void fetchCloudBoardSections({ classId, boardId }).then((cloudSections) => {
        if (cloudSections.length > 0) {
          applySyncedSections(cloudSections);
        }
      });
    } catch {
      // Keep local syllabus gracefully if offline
    } finally {
      setLoadingSyllabus(false);
    }
  }, [classId, boardId, classLabel]);

  useEffect(() => {
    if (!needsClassSelection && classId) {
      void refreshSyllabus();
    }
  }, [needsClassSelection, classId, boardId, refreshSyllabus]);

  // Real-time board-wide Firestore listener: as soon as ANY newly generated section hits Firestore,
  // every open browser & installed APK updates chapter progress bars & content LIVE!
  useEffect(() => {
    if (needsClassSelection || !classId) return;
    const unsub = subscribeCloudBoardSections({ classId, boardId }, (cloudSections) => {
      if (cloudSections.length === 0) return;
      localOfflineStore.saveCachedChapterSections(cloudSections);
      const enrichedLocal = localOfflineStore.buildLocalSubjectsSyllabus({
        classId,
        boardId,
        classLabel,
      });
      setChapterProgressMap((prev) => {
        let changed = false;
        const merged = { ...prev };
        for (const [chId, locProg] of Object.entries(enrichedLocal.chapterProgress)) {
          const cur = merged[chId];
          if (
            !cur ||
            locProg.savedSections > cur.savedSections ||
            (locProg.savedSections === cur.savedSections &&
              locProg.verifiedSections > cur.verifiedSections)
          ) {
            merged[chId] = locProg;
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
    });
    return () => unsub();
  }, [needsClassSelection, classId, boardId, classLabel]);

  // Poll continuous autonomous generator + Real-Time Backend Delta Sync (mount & every 20s) merged with Firestore
  useEffect(() => {
    let cancelled = false;
    let latestSnapshotSections: ChapterSectionRecord[] = [];
    let cloudDripInFlight = false;
    let lastCloudDripAtMs = 0;
    let deltaSyncInFlight = false;
    let lastManifestHash = '';

    const mergeLocalProgressIntoView = () => {
      const enrichedLocal = localOfflineStore.buildLocalSubjectsSyllabus({
        classId,
        boardId,
        classLabel,
      });
      setChapterProgressMap((prev) => {
        let changed = false;
        const merged = { ...prev };
        for (const [chId, locProg] of Object.entries(enrichedLocal.chapterProgress)) {
          const cur = merged[chId];
          if (
            !cur ||
            locProg.savedSections > cur.savedSections ||
            (locProg.savedSections === cur.savedSections &&
              locProg.verifiedSections > cur.verifiedSections)
          ) {
            merged[chId] = locProg;
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
    };

    const dripSyncUnsyncedSectionsToCloud = async () => {
      // Ultra-low-write Firestore drip: max once every 60s, max 5 genuinely unsynced sections per cycle
      if (Date.now() - lastCloudDripAtMs < 60_000) return;
      const cachedSections = localOfflineStore.listAllCachedChapterSections({ boardId, classId });
      const combinedMap = new Map<string, ChapterSectionRecord>();
      for (const s of cachedSections) {
        if (s?.id && s?.content?.trim().length >= 40) combinedMap.set(s.id, s);
      }
      for (const s of latestSnapshotSections) {
        if (s?.id && s?.content?.trim().length >= 40) combinedMap.set(s.id, s);
      }
      const candidates = Array.from(combinedMap.values());
      if (
        cancelled ||
        cloudDripInFlight ||
        !firebaseUser ||
        isFirestoreQuotaPaused() ||
        isBackgroundFirestoreSyncBudgetExhausted() ||
        candidates.length === 0
      ) {
        return;
      }
      cloudDripInFlight = true;
      lastCloudDripAtMs = Date.now();
      try {
        const SYNC_STAMP_KEY = 'studyquiz_subj_cloud_synced_v4_plain';
        let syncedMap: Record<string, string> = {};
        try {
          syncedMap = JSON.parse(window.localStorage.getItem(SYNC_STAMP_KEY) || '{}') as Record<
            string,
            string
          >;
        } catch {
          syncedMap = {};
        }
        const stampOf = (s: ChapterSectionRecord) =>
          `${s.version || 1}:${s.updatedAt || ''}:${s.content.length}`;
        const unsyncedBatch = candidates
          .filter((sec) => sec?.content?.trim().length >= 40 && syncedMap[sec.id] !== stampOf(sec))
          .sort((a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'))
          .slice(0, 5);

        let changed = false;
        for (const sec of unsyncedBatch) {
          if (
            cancelled ||
            isFirestoreQuotaPaused() ||
            isBackgroundFirestoreSyncBudgetExhausted()
          ) {
            break;
          }
          const ok = await syncCloudChapterSection(firebaseUser, sec, { isBackgroundSync: true });
          if (ok) {
            syncedMap[sec.id] = stampOf(sec);
            changed = true;
          }
        }
        if (changed) {
          try {
            window.localStorage.setItem(SYNC_STAMP_KEY, JSON.stringify(syncedMap));
          } catch {
            // Ignore storage quota
          }
        }
      } finally {
        cloudDripInFlight = false;
      }
    };

    const syncDeltaFromBackendManifest = async (forceCheck = false) => {
      if (cancelled || deltaSyncInFlight) return;
      deltaSyncInFlight = true;
      try {
        await localOfflineStore.ensureSeedHydrated();
        const manifest = await api.getSubjectsSyncManifest();
        if (cancelled || !manifest) return;

        // Immediately merge backend autopilot + live total count so every device (logged-in OR guest) sees 398+/595 live!
        if (manifest.autopilot) {
          const remoteAuto = manifest.autopilot;
          const localAuto = localOfflineStore.getLocalAutopilotStatus('bseb', 'class-10');
          const bestCompleted = Math.max(
            remoteAuto.completedSections,
            manifest.totalCompletedSections,
            localAuto.completedSections
          );
          const totalQueued = Math.max(
            remoteAuto.totalQueuedSections,
            localAuto.totalQueuedSections,
            bestCompleted
          );
          const bsebRemote = Number(manifest.boardCounts?.bseb || 0);
          const bestPriorityCompleted = Math.max(
            remoteAuto.priorityBoardCompleted,
            localAuto.priorityBoardCompleted,
            bsebRemote > 0 ? Math.min(remoteAuto.priorityBoardTotal || bsebRemote, bsebRemote) : 0
          );
          const priorityTotal = Math.max(remoteAuto.priorityBoardTotal, localAuto.priorityBoardTotal);
          setAutopilotStatus({
            ...remoteAuto,
            completedSections: bestCompleted,
            totalQueuedSections: totalQueued,
            remainingSections: Math.max(0, totalQueued - bestCompleted),
            completionPercent: totalQueued > 0 ? Math.round((bestCompleted / totalQueued) * 100) : 0,
            priorityBoardCompleted: bestPriorityCompleted,
            priorityBoardTotal: priorityTotal,
            priorityBoardPercent:
              priorityTotal > 0 ? Math.round((bestPriorityCompleted / priorityTotal) * 100) : 0,
          });
        }

        // Skip diffing only if manifest hash is unchanged AND not a forced initial check
        if (!forceCheck && lastManifestHash && manifest.versionHash === lastManifestHash) {
          return;
        }
        lastManifestHash = manifest.versionHash;

        // Compare local device cache against backend manifest by chapterKey
        const allLocalSections = localOfflineStore.listAllCachedChapterSections();
        const localByChapter = new Map<string, { count: number; maxUpdatedAt: number }>();
        for (const sec of allLocalSections) {
          if (!sec?.content || sec.content.trim().length < 40) continue;
          const chKey = buildChapterRecordKey({
            classId: sec.classId,
            boardId: sec.boardId,
            subjectId: sec.subjectId,
            partId: sec.partId,
            chapterId: sec.chapterId,
          });
          const ts = Date.parse(sec.updatedAt || '') || 0;
          const cur = localByChapter.get(chKey) || { count: 0, maxUpdatedAt: 0 };
          cur.count += 1;
          if (ts > cur.maxUpdatedAt) cur.maxUpdatedAt = ts;
          localByChapter.set(chKey, cur);
        }

        const missingOrStaleKeys: string[] = [];
        for (const remoteCh of manifest.chapters) {
          const localInfo = localByChapter.get(remoteCh.chapterKey);
          const remoteCount = Number(remoteCh.completedCount ?? remoteCh.completedSections ?? 0);
          if (
            !localInfo ||
            localInfo.count < remoteCount ||
            (remoteCh.updatedAt > 0 && localInfo.maxUpdatedAt + 2000 < remoteCh.updatedAt)
          ) {
            missingOrStaleKeys.push(remoteCh.chapterKey);
          }
        }

        if (missingOrStaleKeys.length > 0) {
          const pulledAll: ChapterSectionRecord[] = [];
          const BATCH_SIZE = 25;
          for (let i = 0; i < missingOrStaleKeys.length && !cancelled; i += BATCH_SIZE) {
            const batch = missingOrStaleKeys.slice(i, i + BATCH_SIZE);
            const pullRes = await api.pullSubjectsSyncChapters(batch);
            if (pullRes.sections.length > 0) {
              pulledAll.push(...pullRes.sections);
            }
          }
          if (!cancelled && pulledAll.length > 0) {
            latestSnapshotSections = pulledAll;
            mergeLocalProgressIntoView();
            void dripSyncUnsyncedSectionsToCloud();
          }
        }
      } catch {
        // Non-blocking fallback
      } finally {
        deltaSyncInFlight = false;
      }
    };

    const pollAutopilot = async () => {
      const status = await api.getSubjectsAutopilotStatus();
      if (cancelled || !status) return;
      setAutopilotStatus(status);
      const isInitialFetch = lastAutopilotCompletedRef.current < 0;
      const grew =
        lastAutopilotCompletedRef.current >= 0 &&
        status.completedSections > lastAutopilotCompletedRef.current;
      if (isInitialFetch || grew) {
        if (grew) {
          void refreshSyllabus();
        }
        void syncDeltaFromBackendManifest(true);
      } else {
        void dripSyncUnsyncedSectionsToCloud();
      }
      lastAutopilotCompletedRef.current = status.completedSections;
    };

    void syncDeltaFromBackendManifest(true);
    void pollAutopilot();

    const deltaTimer = window.setInterval(() => {
      void syncDeltaFromBackendManifest(false);
    }, 20_000);
    const autopilotTimer = window.setInterval(() => {
      void pollAutopilot();
    }, 10_000);

    return () => {
      cancelled = true;
      window.clearInterval(deltaTimer);
      window.clearInterval(autopilotTimer);
    };
  }, [boardId, classId, classLabel, firebaseUser, refreshSyllabus]);

  const selectedSubject: SubjectDefinition | null = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) ?? null,
    [subjects, selectedSubjectId]
  );

  const selectedPart: SubjectPartDefinition | null = useMemo(() => {
    if (!selectedSubject?.hasParts || !selectedSubject.parts) return null;
    return selectedSubject.parts.find((p) => p.id === selectedPartId) ?? null;
  }, [selectedSubject, selectedPartId]);

  const activeChapters: SyllabusChapterDefinition[] = useMemo(() => {
    if (!selectedSubject) return [];
    if (selectedSubject.hasParts) {
      return selectedPart?.chapters ?? [];
    }
    return selectedSubject.chapters ?? [];
  }, [selectedSubject, selectedPart]);

  const filteredChapters = useMemo(() => {
    const q = chapterSearch.trim().toLowerCase();
    if (!q) return activeChapters;
    return activeChapters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.hindiName && c.hindiName.toLowerCase().includes(q)) ||
        String(c.chapterNumber).includes(q) ||
        c.syllabusTopics.some((t) => t.toLowerCase().includes(q))
    );
  }, [activeChapters, chapterSearch]);

  const boardDef = useMemo(() => getBoardDefinition(boardId), [boardId]);
  const autoUpgradedAsciiIdsRef = useRef<Set<string>>(new Set());
  const asciiUpgradeRunningRef = useRef<boolean>(false);

  const shouldPreferIncomingSection = useCallback(
    (
      existing: ChapterSectionRecord | undefined,
      incoming: ChapterSectionRecord | undefined,
      allowVerifiedPromotion = false
    ): boolean => {
      if (!incoming || !incoming.content || incoming.content.trim().length < 20) return false;
      if (!existing || !existing.content || existing.content.trim().length < 20) return true;

      const existingHasAscii = containsAsciiDiagram(existing.content);
      const incomingHasAscii = containsAsciiDiagram(incoming.content);
      // Never downgrade clean SVG content to legacy ASCII art
      if (!existingHasAscii && incomingHasAscii) return false;
      // Always prefer clean SVG content over legacy ASCII art
      if (existingHasAscii && !incomingHasAscii) return true;

      if (incoming.version > existing.version) return true;
      if (allowVerifiedPromotion && incoming.status === 'VERIFIED' && existing.status !== 'VERIFIED') {
        return true;
      }
      return false;
    },
    []
  );

  // Gently upgrades at most 1–2 legacy ASCII-art sections in the opened chapter (one-shot, sequential, zero heavy load)
  const autoUpgradeAsciiSectionsInBundle = useCallback(
    async (
      loadedBundle: ChapterLearningBundle,
      target: { subjectId: string; partId: string | null; chapterId: string }
    ) => {
      if (!classId || asciiUpgradeRunningRef.current || busySectionType || batchStarting) return;

      const candidates = LEARNING_SECTIONS_ORDER.filter((secType) => {
        const rec = loadedBundle.sections[secType];
        if (!rec || !rec.content || rec.content.trim().length < 40) return false;
        if (rec.status !== 'SAVED' && rec.status !== 'VERIFIED' && rec.status !== 'NEEDS_REVIEW') {
          return false;
        }
        if (autoUpgradedAsciiIdsRef.current.has(rec.id)) return false;
        return containsAsciiDiagram(rec.content);
      }).slice(0, 2);

      if (candidates.length === 0) return;

      asciiUpgradeRunningRef.current = true;
      try {
        for (let idx = 0; idx < candidates.length; idx += 1) {
          const secType = candidates[idx];
          const rec = loadedBundle.sections[secType];
          if (!rec) continue;
          autoUpgradedAsciiIdsRef.current.add(rec.id);

          try {
            const res = await api.generateChapterSection({
              classId,
              classLabel,
              boardId,
              subjectId: target.subjectId,
              partId: target.partId,
              chapterId: target.chapterId,
              sectionType: secType,
              forceRegenerate: true,
            });
            if (res.section?.content?.trim()) {
              setBundle((prev) =>
                prev && prev.chapter.id === target.chapterId ? res.bundle : prev
              );
              setChapterProgressMap((prev) => ({
                ...prev,
                [target.chapterId]: res.bundle.progress,
              }));
              localOfflineStore.saveCachedChapterBundle(res.bundle);
              if (firebaseUser) {
                void syncCloudChapterSection(firebaseUser, res.section);
              }
            }
          } catch {
            // Non-blocking: backend autopilot will continue upgrading smoothly
          }

          if (idx + 1 < candidates.length) {
            await new Promise((resolve) => window.setTimeout(resolve, 1800));
          }
        }
      } finally {
        asciiUpgradeRunningRef.current = false;
      }
    },
    [batchStarting, boardId, busySectionType, classId, classLabel, firebaseUser]
  );

  // Load chapter learning bundle + merge with seed cache and universal Firestore cloud cache
  const loadChapterBundle = useCallback(
    async (
      target: {
        subjectId: string;
        partId: string | null;
        chapterId: string;
      },
      silent = false
    ) => {
      if (!classId) return;
      if (!silent) {
        setLoadingBundle(true);
        setBundleError(null);
      }

      const chapterKey = buildChapterRecordKey({
        classId,
        boardId,
        subjectId: target.subjectId,
        partId: target.partId,
        chapterId: target.chapterId,
      });

      if (!silent) {
        const cached =
          localOfflineStore.getCachedChapterBundle(chapterKey) ??
          localOfflineStore.buildLocalChapterBundle({
            classId,
            classLabel,
            boardId,
            subjectId: target.subjectId,
            partId: target.partId,
            chapterId: target.chapterId,
          });
        if (cached) setBundle(cached);
      }

      try {
        const nextBundle = await api.getChapterLearningBundle({
          classId,
          classLabel,
          boardId,
          subjectId: target.subjectId,
          partId: target.partId,
          chapterId: target.chapterId,
        });

        // Merge any built-in seed / local cached sections that backend doesn't have yet
        const localSeedSections = localOfflineStore.getCachedChapterSectionsMap({
          classId,
          boardId,
          subjectId: target.subjectId,
          partId: target.partId,
          chapterId: target.chapterId,
        });
        let mergedBundle = nextBundle;
        let mergedAnyFromSeed = false;
        for (const secType of LEARNING_SECTIONS_ORDER) {
          const seedRec = localSeedSections[secType];
          const curRec = mergedBundle.sections[secType];
          if (seedRec && shouldPreferIncomingSection(curRec, seedRec, false)) {
            mergedBundle = {
              ...mergedBundle,
              sections: {
                ...mergedBundle.sections,
                [secType]: seedRec,
              },
            };
            mergedAnyFromSeed = true;
            void api.hydrateChapterSectionToBackend(seedRec);
          }
        }
        if (mergedAnyFromSeed) {
          const savedSections = LEARNING_SECTIONS_ORDER.filter(
            (t) => mergedBundle.sections[t]?.content?.trim().length >= 20
          ).length;
          const verifiedSections = LEARNING_SECTIONS_ORDER.filter(
            (t) =>
              mergedBundle.sections[t]?.content?.trim().length >= 20 &&
              mergedBundle.sections[t]?.status === 'VERIFIED'
          ).length;
          mergedBundle = {
            ...mergedBundle,
            progress: {
              ...mergedBundle.progress,
              savedSections,
              verifiedSections,
              completionPercent: Math.round((savedSections / 7) * 100),
              overallStatus:
                verifiedSections === 7
                  ? 'VERIFIED'
                  : savedSections > 0
                    ? 'SAVED'
                    : mergedBundle.progress.overallStatus,
            },
          };
        }

        localOfflineStore.saveCachedChapterBundle(mergedBundle);
        setBundle(mergedBundle);
        setChapterProgressMap((prev) => ({
          ...prev,
          [target.chapterId]: mergedBundle.progress,
        }));

        if (firebaseUser) {
          for (const secType of LEARNING_SECTIONS_ORDER) {
            const sec = mergedBundle.sections[secType];
            if (sec?.content?.trim()) {
              void syncCloudChapterSection(firebaseUser, sec);
            }
          }
        }

        // Global Firestore curriculum sync for ALL users (signed-in AND guests/fresh installs)
        if (!silent) {
          void fetchCloudChapterSections({
            classId,
            boardId,
            subjectId: target.subjectId,
            partId: target.partId,
            chapterId: target.chapterId,
          }).then(async (cloudSections) => {
            let hydratedAny = false;
            const toCache: ChapterSectionRecord[] = [];
            let cloudMergedBundle = mergedBundle;
            for (const secType of LEARNING_SECTIONS_ORDER) {
              const cloudRec = cloudSections[secType];
              const localRec = cloudMergedBundle.sections[secType];
              if (cloudRec && shouldPreferIncomingSection(localRec, cloudRec, true)) {
                toCache.push(cloudRec);
                cloudMergedBundle = {
                  ...cloudMergedBundle,
                  sections: {
                    ...cloudMergedBundle.sections,
                    [secType]: cloudRec,
                  },
                };
                void api.hydrateChapterSectionToBackend(cloudRec);
                hydratedAny = true;
              }
            }
            if (toCache.length > 0) {
              localOfflineStore.saveCachedChapterSections(toCache);
            }
            if (hydratedAny) {
              const savedSections = LEARNING_SECTIONS_ORDER.filter(
                (t) => cloudMergedBundle.sections[t]?.content?.trim().length >= 20
              ).length;
              const verifiedSections = LEARNING_SECTIONS_ORDER.filter(
                (t) =>
                  cloudMergedBundle.sections[t]?.content?.trim().length >= 20 &&
                  cloudMergedBundle.sections[t]?.status === 'VERIFIED'
              ).length;
              cloudMergedBundle = {
                ...cloudMergedBundle,
                progress: {
                  ...cloudMergedBundle.progress,
                  savedSections,
                  verifiedSections,
                  completionPercent: Math.round((savedSections / 7) * 100),
                  overallStatus:
                    verifiedSections === 7
                      ? 'VERIFIED'
                      : savedSections > 0
                        ? 'SAVED'
                        : cloudMergedBundle.progress.overallStatus,
                },
              };
              localOfflineStore.saveCachedChapterBundle(cloudMergedBundle);
              setBundle(cloudMergedBundle);
              setChapterProgressMap((prev) => ({
                ...prev,
                [target.chapterId]: cloudMergedBundle.progress,
              }));
            }
            // Gently upgrade any remaining legacy ASCII diagram in this chapter (max 2, one-shot)
            void autoUpgradeAsciiSectionsInBundle(cloudMergedBundle, target);
          });
        }
      } catch (err) {
        if (!silent) {
          const fallbackBundle =
            localOfflineStore.getCachedChapterBundle(chapterKey) ??
            localOfflineStore.buildLocalChapterBundle({
              classId,
              classLabel,
              boardId,
              subjectId: target.subjectId,
              partId: target.partId,
              chapterId: target.chapterId,
            });
          if (fallbackBundle) {
            setBundle(fallbackBundle);
            setChapterProgressMap((prev) => ({
              ...prev,
              [target.chapterId]: fallbackBundle.progress,
            }));
          } else {
            setBundleError(
              err instanceof Error
                ? err.message
                : 'Could not load chapter study content. Check your connection.'
            );
          }
        }
      } finally {
        if (!silent) setLoadingBundle(false);
      }
    },
    [autoUpgradeAsciiSectionsInBundle, boardId, classId, classLabel, shouldPreferIncomingSection]
  );

  // Real-time global Firestore subscription while viewing a chapter:
  // If ANY student or autonomous backend generates a section for this chapter, it appears live here.
  useEffect(() => {
    if (
      !classId ||
      !selectedSubjectId ||
      !selectedChapterId ||
      (step !== 'chapter_workspace' && step !== 'section_detail')
    ) {
      return;
    }

    const unsub = subscribeCloudChapterSections(
      {
        classId,
        boardId,
        subjectId: selectedSubjectId,
        partId: selectedPartId,
        chapterId: selectedChapterId,
      },
      (cloudSections) => {
        const incomingList = Object.values(cloudSections).filter(
          (s): s is ChapterSectionRecord => Boolean(s && s.content && s.content.trim().length >= 20)
        );
        if (incomingList.length === 0) return;

        localOfflineStore.saveCachedChapterSections(incomingList);

        setBundle((prev) => {
          if (!prev || prev.chapter.id !== selectedChapterId) return prev;
          let changed = false;
          const nextSections = { ...prev.sections };
          for (const sec of incomingList) {
            const existing = nextSections[sec.sectionType];
            if (shouldPreferIncomingSection(existing, sec, true)) {
              nextSections[sec.sectionType] = sec;
              changed = true;
              void api.hydrateChapterSectionToBackend(sec);
            }
          }
          if (!changed) return prev;

          const savedSections = LEARNING_SECTIONS_ORDER.filter(
            (t) => nextSections[t]?.content?.trim().length >= 20
          ).length;
          const verifiedSections = LEARNING_SECTIONS_ORDER.filter(
            (t) => nextSections[t]?.status === 'VERIFIED'
          ).length;
          const nextProgress: ChapterProgressSummary = {
            ...prev.progress,
            savedSections,
            verifiedSections,
            completionPercent: Math.round((savedSections / 7) * 100),
            overallStatus:
              verifiedSections === 7 ? 'VERIFIED' : savedSections > 0 ? 'SAVED' : prev.progress.overallStatus,
          };
          setChapterProgressMap((prevMap) => ({
            ...prevMap,
            [selectedChapterId]: nextProgress,
          }));
          const updatedBundle = { ...prev, sections: nextSections, progress: nextProgress };
          localOfflineStore.saveCachedChapterBundle(updatedBundle);
          return updatedBundle;
        });
      }
    );

    return () => {
      unsub();
    };
  }, [
    boardId,
    classId,
    selectedChapterId,
    selectedPartId,
    selectedSubjectId,
    shouldPreferIncomingSection,
    step,
  ]);

  // Poll automatically whenever any section in the current bundle is QUEUED / GENERATING / VERIFYING
  const hasActiveBackgroundWork = useMemo(() => {
    if (!bundle) return false;
    return LEARNING_SECTIONS_ORDER.some((t) => {
      const st = bundle.sections[t]?.status;
      return st === 'QUEUED' || st === 'GENERATING' || st === 'VERIFYING';
    });
  }, [bundle]);

  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (
      hasActiveBackgroundWork &&
      selectedSubjectId &&
      selectedChapterId &&
      (step === 'chapter_workspace' || step === 'section_detail')
    ) {
      pollTimerRef.current = window.setInterval(() => {
        void loadChapterBundle(
          {
            subjectId: selectedSubjectId,
            partId: selectedPartId,
            chapterId: selectedChapterId,
          },
          true
        );
      }, 2800);
    }
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [
    hasActiveBackgroundWork,
    selectedSubjectId,
    selectedPartId,
    selectedChapterId,
    step,
    loadChapterBundle,
  ]);

  const handleConfirmClassBoard = async (sel: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    customClassLabel?: string;
  }) => {
    setClassId(sel.classId);
    setClassLabel(sel.classLabel);
    setBoardId(sel.boardId);
    setNeedsClassSelection(false);
    setClassModalOpen(false);
    setStep('subjects');
    setSelectedSubjectId(null);
    setSelectedPartId(null);
    setSelectedChapterId(null);
    setBundle(null);
    setActiveSectionType(null);

    await api.saveSubjectsPreference(sel);
    const requiresBoard = doesClassRequireBoard(sel.classId, sel.classLabel);
    const boardShort = getBoardDefinition(sel.boardId).shortName;
    if (requiresBoard) {
      onSaveProfileClass?.(`${sel.classLabel} (${boardShort})`);
      showToast(`Saved ${sel.classLabel} · ${boardShort} syllabus`);
    } else {
      onSaveProfileClass?.(sel.classLabel);
      showToast(`Saved ${sel.classLabel} (Bilingual Hindi + English IIT-JEE syllabus)`);
    }
  };

  const handleOpenSubject = (subject: SubjectDefinition) => {
    setSelectedSubjectId(subject.id);
    setSelectedPartId(null);
    setSelectedChapterId(null);
    setChapterSearch('');
    setBundle(null);
    setActiveSectionType(null);
    if (subject.hasParts && subject.parts && subject.parts.length > 0) {
      setStep('parts');
    } else {
      setStep('chapters');
    }
  };

  const handleOpenPart = (part: SubjectPartDefinition) => {
    setSelectedPartId(part.id);
    setSelectedChapterId(null);
    setChapterSearch('');
    setBundle(null);
    setActiveSectionType(null);
    setStep('chapters');
  };

  const handleOpenChapter = (chapter: SyllabusChapterDefinition) => {
    if (!selectedSubjectId) return;
    setSelectedChapterId(chapter.id);
    setActiveSectionType(null);
    setStep('chapter_workspace');
    void loadChapterBundle({
      subjectId: selectedSubjectId,
      partId: selectedPartId,
      chapterId: chapter.id,
    });
  };

  const handleGenerateSingleSection = async (
    sectionType: LearningSectionType,
    forceRegenerate = false
  ) => {
    if (!selectedSubjectId || !selectedChapterId || busySectionType) return;
    setBusySectionType(sectionType);
    setBundleError(null);
    try {
      const res = await api.generateChapterSection({
        classId,
        classLabel,
        boardId,
        subjectId: selectedSubjectId,
        partId: selectedPartId,
        chapterId: selectedChapterId,
        sectionType,
        forceRegenerate,
      });
      setBundle(res.bundle);
      localOfflineStore.saveCachedChapterBundle(res.bundle);
      setChapterProgressMap((prev) => ({
        ...prev,
        [selectedChapterId]: res.bundle.progress,
      }));
      if (firebaseUser) {
        for (const secType of LEARNING_SECTIONS_ORDER) {
          const sec = res.bundle.sections[secType];
          if (sec?.content?.trim()) {
            void syncCloudChapterSection(firebaseUser, sec);
          }
        }
      }
      const meta = LEARNING_SECTION_META[sectionType];
      if (res.section.status === 'FAILED') {
        showToast(`${meta.title} failed: ${res.section.errorMessage || 'Please retry'}`);
      } else {
        showToast(`${meta.title} saved${res.section.status === 'VERIFIED' ? ' & verified' : ''}!`);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Generation failed. Tap Retry to try again.'
      );
    } finally {
      setBusySectionType(null);
    }
  };

  const handleVerifySection = async (sectionType: LearningSectionType) => {
    if (!selectedSubjectId || !selectedChapterId || verifyingSectionType) return;
    setVerifyingSectionType(sectionType);
    try {
      const res = await api.verifyChapterSection({
        classId,
        classLabel,
        boardId,
        subjectId: selectedSubjectId,
        partId: selectedPartId,
        chapterId: selectedChapterId,
        sectionType,
      });
      setBundle(res.bundle);
      if (firebaseUser && res.section?.content?.trim()) {
        void syncCloudChapterSection(firebaseUser, res.section);
      }
      showToast(
        res.section.status === 'VERIFIED'
          ? `Independently verified (${res.section.verificationReport?.coverageScore ?? 100}% coverage)`
          : 'Verification audit updated.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verification could not complete.');
    } finally {
      setVerifyingSectionType(null);
    }
  };

  const handleStartBatchGenerate = async (retryFailedOnly = false) => {
    if (!selectedSubjectId || !selectedChapterId || batchStarting) return;
    setBatchStarting(true);
    try {
      const res = await api.startChapterBatchGeneration({
        classId,
        classLabel,
        boardId,
        subjectId: selectedSubjectId,
        partId: selectedPartId,
        chapterId: selectedChapterId,
        retryFailedOnly,
      });
      setBundle(res.bundle);
      if (res.queuedSections.length === 0) {
        showToast('All 7 sections are already generated and saved!');
      } else {
        showToast(
          `Generating ${res.queuedSections.length} section${res.queuedSections.length > 1 ? 's' : ''} progressively...`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not start chapter generation.');
    } finally {
      setBatchStarting(false);
    }
  };

  const handleOpenSectionDetail = (sectionType: LearningSectionType) => {
    setActiveSectionType(sectionType);
    setShowVersionHistory(false);
    setStep('section_detail');
    // Auto-generate when student opens an ungenerated section so it feels instant & helpful
    const current = bundle?.sections[sectionType];
    if (current && current.status === 'NOT_GENERATED' && !busySectionType) {
      void handleGenerateSingleSection(sectionType, false);
    }
  };

  const handleTriggerAskFromAi = () => {
    if (!bundle) return;
    const sectionsDigest = LEARNING_SECTIONS_ORDER.map((secType) => {
      const rec = bundle.sections[secType];
      if (!rec?.content?.trim()) return null;
      return {
        sectionType: secType,
        title: LEARNING_SECTION_META[secType].title,
        excerpt: stripV3MetadataComment(rec.content).trim().slice(0, 1400),
      };
    }).filter((x): x is NonNullable<typeof x> => Boolean(x));

    onAskFromAi({
      classId: bundle.classId,
      classLabel: bundle.classLabel,
      boardId: bundle.board.id,
      boardName: bundle.board.name,
      subjectId: bundle.subject.id,
      subjectName: bundle.subject.displayName,
      partId: bundle.part?.id ?? null,
      partName: bundle.part?.displayName ?? null,
      chapterId: bundle.chapter.id,
      chapterNumber: bundle.chapter.chapterNumber,
      chapterName: bundle.chapter.name,
      textbookReference: bundle.chapter.textbookReference,
      syllabusTopics: bundle.chapter.syllabusTopics,
      sectionsDigest,
    });
  };

  const handleGenerateChapterQuiz = async () => {
    if (quizBusy || !selectedSubject) return;
    if (quizTargetLevel === 'chapter' && !bundle) return;
    setQuizBusy(true);
    setQuizError(null);
    try {
      const targetSubjectId =
        quizTargetLevel === 'chapter' && bundle ? bundle.subject.id : selectedSubject.id;
      const targetPartId =
        quizTargetLevel === 'subject'
          ? null
          : quizTargetLevel === 'part'
            ? selectedPart?.id ?? null
            : bundle?.part?.id ?? selectedPartId ?? null;
      const targetChapterId =
        quizTargetLevel === 'subject'
          ? '__ALL_SUBJECT__'
          : quizTargetLevel === 'part'
            ? '__ALL_PART__'
            : bundle!.chapter.id;

      const res = await api.generateChapterQuiz({
        classId: bundle?.classId || classId,
        classLabel: bundle?.classLabel || classLabel,
        boardId: bundle?.board.id || boardId,
        subjectId: targetSubjectId,
        partId: targetPartId,
        chapterId: targetChapterId,
        focus: quizFocus,
        difficulty: quizDifficulty,
        questionCount: quizCount,
        language: quizLanguage,
        userName,
      });

      const scopedQuiz = attachCurriculumScopeToQuiz(res.quiz, {
        level: quizTargetLevel,
        classId: bundle?.classId || classId,
        boardId: bundle?.board.id || boardId,
        subjectId: targetSubjectId,
        partId: targetPartId,
        chapterId:
          quizTargetLevel === 'chapter' && bundle ? bundle.chapter.id : null,
      });

      setQuizModalOpen(false);
      onQuizGenerated(scopedQuiz, { openImmediately: true });
    } catch (err) {
      setQuizError(
        err instanceof Error ? err.message : 'Failed to generate quiz. Please retry.'
      );
    } finally {
      setQuizBusy(false);
    }
  };

  // Filtered global & personal quizzes for the 3 hierarchy levels:
  // 1. Whole Subject (e.g. Science or Mathematics)
  const subjectLevelQuizzes = useMemo(() => {
    if (!selectedSubject) return [];
    return filterQuizzesForCurriculumLevel(quizzes, {
      level: 'subject',
      classId,
      boardId,
      classLabel,
      subjectId: selectedSubject.id,
      partId: null,
      chapterId: null,
    });
  }, [boardId, classId, classLabel, quizzes, selectedSubject]);

  // 2. Sub-Subject / Part (e.g. Physics inside Science)
  const partLevelQuizzes = useMemo(() => {
    if (!selectedSubject || !selectedPart) return [];
    return filterQuizzesForCurriculumLevel(quizzes, {
      level: 'part',
      classId,
      boardId,
      classLabel,
      subjectId: selectedSubject.id,
      partId: selectedPart.id,
      chapterId: null,
    });
  }, [boardId, classId, classLabel, quizzes, selectedPart, selectedSubject]);

  // 3. Specific Chapter
  const chapterLevelQuizzes = useMemo(() => {
    const chId = bundle?.chapter.id || selectedChapterId;
    const subjId = bundle?.subject.id || selectedSubjectId;
    if (!subjId || !chId) return [];
    return filterQuizzesForCurriculumLevel(quizzes, {
      level: 'chapter',
      classId,
      boardId,
      classLabel,
      subjectId: subjId,
      partId: bundle?.part?.id ?? selectedPartId ?? null,
      chapterId: chId,
    });
  }, [boardId, bundle, classId, classLabel, quizzes, selectedChapterId, selectedPartId, selectedSubjectId]);

  const activeModalQuizList = useMemo(() => {
    if (!quizListModalTarget) return [];
    return filterQuizzesForCurriculumLevel(quizzes, {
      level: quizListModalTarget.level,
      classId,
      boardId,
      classLabel,
      subjectId: quizListModalTarget.subjectId,
      partId: quizListModalTarget.partId,
      chapterId: quizListModalTarget.chapterId,
    });
  }, [boardId, classId, classLabel, quizListModalTarget, quizzes]);

  const renderHierarchyQuizButton = (params: {
    level: QuizCurriculumLevel;
    title: string;
    subtitle: string;
    subjectId: string;
    partId: string | null;
    chapterId: string | null;
    matchingQuizzes: QuizFile[];
  }) => {
    const count = params.matchingQuizzes.length;
    const shared50Count = params.matchingQuizzes.filter((q) => q.questions.length >= 50).length;
    return (
      <button
        type="button"
        onClick={() =>
          setQuizListModalTarget({
            level: params.level,
            title: params.title,
            subtitle: params.subtitle,
            subjectId: params.subjectId,
            partId: params.partId,
            chapterId: params.chapterId,
          })
        }
        className="group relative flex w-full items-center justify-between gap-3.5 overflow-hidden rounded-2xl border border-amber-300/60 bg-gradient-to-r from-[#3b0a28]/95 via-[#35124b]/95 to-[#0b2a3d]/95 p-4 text-left shadow-[0_10px_30px_rgba(245,158,11,0.25)] transition-all hover:scale-[1.008] hover:border-amber-200 active:scale-[0.995]"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-300/65 bg-gradient-to-br from-amber-400/35 via-rose-500/35 to-fuchsia-600/35 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.4)]">
            <FileCheck2 className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-gradient-to-r from-amber-200 via-rose-200 to-cyan-200 bg-clip-text font-display text-base font-black tracking-wider text-transparent uppercase sm:text-lg">
                QUIZ
              </span>
              <span className="rounded-full border border-amber-300/50 bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.28)]">
                {count} {count === 1 ? 'Quiz' : 'Quizzes'} Saved
              </span>
              {shared50Count > 0 && (
                <span className="rounded-full border border-cyan-300/50 bg-cyan-400/20 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100">
                  {shared50Count} Global 50+ Qs
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs font-medium text-amber-100/85">
              {params.subtitle}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-xl border border-rose-300/45 bg-gradient-to-r from-rose-500/30 to-amber-500/30 px-3 py-1.5 text-[11px] font-extrabold text-white sm:inline-flex">
            Open Quizzes
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-amber-200 transition-transform group-hover:translate-x-1 group-hover:text-white" />
        </div>
      </button>
    );
  };

  const handleExportMasterPdf = async () => {
    if (!bundle || exportBusyLabel) return;
    setExportBusyLabel('Building Complete Chapter PDF...');
    setExportProgressPct(45);
    setExportStatusMsg(null);
    try {
      const res = await exportCompleteChapterPdf(bundle);
      setExportProgressPct(100);
      setExportStatusMsg(`Exported ${res.filename}`);
      showToast(`Complete Chapter PDF ready: ${res.filename}`);
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportBusyLabel(null);
    }
  };

  const handleExportSinglePdf = async (sectionType: LearningSectionType) => {
    if (!bundle || exportBusyLabel) return;
    const meta = LEARNING_SECTION_META[sectionType];
    setExportBusyLabel(`Building ${meta.pdfFileName}...`);
    setExportProgressPct(50);
    setExportStatusMsg(null);
    try {
      const res = await exportSingleSectionPdf(bundle, sectionType);
      setExportProgressPct(100);
      setExportStatusMsg(`Exported ${res.filename}`);
      showToast(`${meta.title} PDF exported!`);
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportBusyLabel(null);
    }
  };

  const handleExportZipPackage = async () => {
    if (!bundle || exportBusyLabel) return;
    setExportBusyLabel('Preparing Complete Study Package ZIP...');
    setExportProgressPct(5);
    setExportStatusMsg(null);
    try {
      const res = await exportCompleteChapterZipPackage(bundle, (stepNum, total, label) => {
        setExportBusyLabel(label);
        setExportProgressPct(Math.round((stepNum / total) * 100));
      });
      setExportStatusMsg(
        `Exported ${res.filename} (${res.filesCount} PDFs inside ${res.folderPath})`
      );
      showToast(`ZIP study package exported (${res.filesCount} PDFs)!`);
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'ZIP package export failed.');
    } finally {
      setExportBusyLabel(null);
    }
  };

  // Helper to compute subject or part progress
  const getSubjectProgressPercent = (subj: SubjectDefinition): { saved: number; total: number } => {
    const chList = subj.hasParts && subj.parts
      ? subj.parts.flatMap((p) => p.chapters)
      : subj.chapters ?? [];
    let saved = 0;
    const total = chList.length * 7;
    for (const ch of chList) {
      saved += chapterProgressMap[ch.id]?.savedSections ?? 0;
    }
    return { saved, total };
  };

  const getPartProgressPercent = (part: SubjectPartDefinition): { saved: number; total: number } => {
    let saved = 0;
    const total = part.chapters.length * 7;
    for (const ch of part.chapters) {
      saved += chapterProgressMap[ch.id]?.savedSections ?? 0;
    }
    return { saved, total };
  };

  // Back navigation within Subjects hierarchy
  const handleBackNavigation = () => {
    if (step === 'section_detail') {
      setStep('chapter_workspace');
      setActiveSectionType(null);
      return;
    }
    if (step === 'chapter_workspace') {
      setStep('chapters');
      setSelectedChapterId(null);
      setBundle(null);
      return;
    }
    if (step === 'chapters') {
      if (selectedSubject?.hasParts) {
        setStep('parts');
        setSelectedPartId(null);
      } else {
        setStep('subjects');
        setSelectedSubjectId(null);
      }
      return;
    }
    if (step === 'parts') {
      setStep('subjects');
      setSelectedSubjectId(null);
      return;
    }
    onBackHome();
  };

  // Phase 2: If no class is saved yet, show the dedicated SELECT YOUR CLASS screen first
  if (needsClassSelection) {
    return (
      <div className="min-h-[82vh] bg-gradient-to-b from-[#0b0720] via-[#120826] to-[#1a0720]">
        <div className="mx-auto max-w-2xl px-4 pt-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 rounded-xl border border-purple-400/25 bg-[#191138]/80 px-3 py-2 text-xs font-semibold text-indigo-100 hover:bg-purple-800/40"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Home</span>
          </button>
        </div>
        <ClassBoardSelectModal
          embedded
          initialClassId={classId || 'class-10'}
          initialClassLabel={classLabel || 'Class 10'}
          initialBoardId={boardId || 'bseb'}
          onConfirm={(sel) => void handleConfirmClassBoard(sel)}
        />
      </div>
    );
  }

  const activeSectionRecord: ChapterSectionRecord | null =
    bundle && activeSectionType ? bundle.sections[activeSectionType] : null;
  const activeSectionMeta = activeSectionType ? LEARNING_SECTION_META[activeSectionType] : null;

  return (
    <div
      className={`relative min-h-[85vh] bg-gradient-to-b from-[#09061a] via-[#130827] to-[#1e0722] text-white ${
        step === 'chapter_workspace' || step === 'section_detail' ? 'pb-48' : 'pb-28'
      }`}
    >
      {/* Subtle toast notification */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-18 right-4 z-[60] flex items-center gap-2 rounded-2xl border border-fuchsia-400/45 bg-[#1b0e38]/95 px-4 py-2.5 text-xs font-semibold text-white shadow-[0_12px_36px_rgba(168,85,247,0.45)] backdrop-blur-xl"
        >
          <Sparkles className="h-4 w-4 text-fuchsia-300" />
          <span>{toastMsg}</span>
        </div>
      )}

      <div className="mx-auto w-full max-w-3xl px-4 pt-4 sm:px-6">
        {/* Top Sub-Header Navigation Bar */}
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleBackNavigation}
              aria-label="Go back"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-purple-400/25 bg-[#1a103a]/90 text-white transition hover:border-fuchsia-400/50 hover:bg-[#261652]"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate font-display text-lg font-extrabold tracking-tight text-white sm:text-xl">
                {step === 'subjects' && 'Subjects'}
                {step === 'parts' && (selectedSubject?.displayName || 'Subject Parts')}
                {step === 'chapters' &&
                  (selectedPart?.displayName || selectedSubject?.displayName || 'Chapters')}
                {step === 'chapter_workspace' &&
                  (bundle?.chapter.name || 'Chapter Study Workspace')}
                {step === 'section_detail' &&
                  (activeSectionMeta
                    ? `${activeSectionMeta.order}. ${activeSectionMeta.title}`
                    : 'Learning Section')}
              </h1>
              <p className="truncate text-xs font-medium text-indigo-200/75">
                {step === 'subjects' && `${classLabel} · ${boardDef.name}`}
                {step === 'parts' && `${classLabel} (${boardDef.shortName}) · Choose Subject Part`}
                {step === 'chapters' &&
                  `${classLabel} (${boardDef.shortName}) · ${selectedSubject?.displayName}${selectedPart ? ` · ${selectedPart.displayName}` : ''}`}
                {step === 'chapter_workspace' &&
                  bundle &&
                  `Chapter ${bundle.chapter.chapterNumber} · ${bundle.subject.displayName}${bundle.part ? ` · ${bundle.part.displayName}` : ''} (${bundle.board.shortName})`}
                {step === 'section_detail' &&
                  bundle &&
                  `Chapter ${bundle.chapter.chapterNumber}: ${bundle.chapter.name}`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setClassModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/35 bg-gradient-to-r from-purple-900/70 to-rose-900/60 px-3 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(217,70,239,0.22)] transition hover:border-fuchsia-300/65"
            >
              <GraduationCap className="h-3.5 w-3.5 text-fuchsia-300" />
              <span className="max-w-[115px] truncate">
                {classLabel} · {boardDef.shortName}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowModelsInfo(true)}
              title="AI Model Assignments & Sources"
              aria-label="AI Model Assignments"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-purple-400/25 bg-[#191038]/85 text-indigo-200 transition hover:border-fuchsia-400/45 hover:text-white"
            >
              <Cpu className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ================================================================ */}
        {/* SCREEN 1: SUBJECTS LIST / GRID                                   */}
        {/* ================================================================ */}
        {step === 'subjects' && (
          <div className="space-y-3.5">
            {/* Hero summary strip with AI IS GENERATING & colorful progress box */}
            <div className="rounded-3xl border border-fuchsia-400/40 bg-gradient-to-br from-[#1b0b38]/95 via-[#130d35]/95 to-[#0b1936]/95 p-4 shadow-[0_12px_34px_rgba(168,85,247,0.22)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="bg-gradient-to-r from-cyan-300 via-fuchsia-300 to-amber-300 bg-clip-text text-[11px] font-black tracking-wider text-transparent uppercase">
                    {boardDef.shortName} Verified Syllabus
                  </p>
                  <h2 className="mt-0.5 font-display text-base font-extrabold text-white sm:text-lg">
                    {classLabel} Complete Subjects
                  </h2>
                  <p className="mt-0.5 text-xs text-indigo-100/80">
                    {subjects.length} subjects configured · 7 complete AI learning sections per chapter
                  </p>
                </div>
                {loadingSyllabus && (
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin text-cyan-300" />
                )}
              </div>

              {autopilotStatus && autopilotStatus.priorityBoardTotal > 0 && (() => {
                const presentation = getAutopilotStatusPresentation(autopilotStatus);
                const dotClass =
                  presentation.tone === 'emerald'
                    ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]'
                    : presentation.tone === 'cyan'
                      ? 'bg-cyan-400 animate-ping'
                      : presentation.tone === 'amber'
                        ? 'bg-amber-400 shadow-[0_0_10px_#fbbf24]'
                        : presentation.tone === 'rose'
                          ? 'bg-rose-500 shadow-[0_0_10px_#f43f5e]'
                          : 'bg-slate-400';
                const titleClass =
                  presentation.tone === 'rose'
                    ? 'text-rose-300'
                    : presentation.tone === 'amber'
                      ? 'text-amber-200'
                      : presentation.tone === 'emerald'
                        ? 'text-emerald-200'
                        : 'bg-gradient-to-r from-cyan-200 via-amber-200 to-pink-200 bg-clip-text text-transparent';
                const borderClass =
                  presentation.tone === 'rose'
                    ? 'border-rose-400/50'
                    : presentation.tone === 'amber'
                      ? 'border-amber-400/50'
                      : 'border-cyan-400/45';
                return (
                  <div className={`mt-3.5 rounded-2xl border ${borderClass} bg-gradient-to-r from-[#081c36]/95 via-[#1c0c3b]/95 to-[#310a26]/95 px-4 py-3 shadow-[0_6px_24px_rgba(34,211,238,0.18)]`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                      <span className="inline-flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
                        <span className={`font-display text-xs font-black tracking-widest uppercase sm:text-sm ${titleClass}`}>
                          {presentation.label}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className="rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 py-0.5 text-[11px] font-extrabold text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.2)]">
                          10th BSEB: {autopilotStatus.priorityBoardCompleted}/{autopilotStatus.priorityBoardTotal}
                        </span>
                        <span className="rounded-lg border border-fuchsia-400/45 bg-fuchsia-500/20 px-2.5 py-0.5 text-[11px] font-extrabold text-fuchsia-200 shadow-[0_0_12px_rgba(217,70,239,0.2)]">
                          Total: {autopilotStatus.completedSections}/{autopilotStatus.totalQueuedSections}
                        </span>
                        {autopilotStatus.dailyBudget && (
                          <span className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                            Today: {autopilotStatus.dailyBudget.usedChapters} ch
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/10 p-0.5">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 via-amber-400 to-rose-500 shadow-[0_0_14px_rgba(34,211,238,0.5)] transition-all duration-700"
                        style={{
                          width: `${Math.max(
                            autopilotStatus.completedSections > 0 ? 4 : 2,
                            autopilotStatus.completionPercent
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="mt-2 truncate text-[11px] font-medium text-cyan-100/85">
                      {presentation.subtitle}
                    </p>
                    {boardId !== 'bseb' && (
                      <p className="mt-1 text-[10px] font-semibold text-amber-300/95">
                        On-Demand Mode ({boardDef.shortName}): Click &quot;Generate&quot; on any chapter to build it with AI and sync immediately across all devices.
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {subjects.map((subject, idx) => {
                const totalChapters = getSubjectChaptersCount(subject);
                const prog = getSubjectProgressPercent(subject);
                const pct = prog.total > 0 ? Math.round((prog.saved / prog.total) * 100) : 0;
                const palette = getVibrantPaletteByAccentOrIndex(subject.accent, idx);
                return (
                  <button
                    key={subject.id}
                    type="button"
                    data-radius="16"
                    onClick={() => handleOpenSubject(subject)}
                    className={`glow-target group flex w-full items-center gap-3.5 rounded-2xl border p-4 text-left transition-all hover:scale-[1.012] active:scale-[0.99] ${palette.cardClass}`}
                  >
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${palette.badgeClass}`}
                    >
                      {renderSubjectIcon(subject.icon, 'h-6 w-6')}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate font-display text-base font-extrabold tracking-wide ${palette.titleAccentClass}`}
                        >
                          {subject.name}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-white/75 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-200/80">
                        {subject.hasParts && subject.parts
                          ? `${subject.parts.length} parts · ${totalChapters} chapters`
                          : `${totalChapters} chapters`}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${palette.barClass} transition-all`}
                            style={{ width: `${Math.max(pct, prog.saved > 0 ? 6 : 0)}%` }}
                          />
                        </div>
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold ${palette.pillClass}`}>
                          {prog.saved > 0 ? `${pct}%` : `${totalChapters} Ch`}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 2: SUBJECT PARTS (e.g., Science -> Physics/Chem/Bio)      */}
        {/* ================================================================ */}
        {step === 'parts' && selectedSubject?.parts && (
          <div className="space-y-3.5">
            <div className="rounded-2xl border border-cyan-400/35 bg-gradient-to-r from-[#111b3a]/95 via-[#1c0f38]/95 to-[#2b0c2e]/95 p-4">
              <p className="text-xs font-medium text-cyan-100/90">
                {selectedSubject.description}
              </p>
            </div>

            {/* LEVEL 1 GLOBAL QUIZ BUTTON — ABOVE SUB-SUBJECTS (e.g., Science QUIZ above Physics/Chemistry/Biology) */}
            {renderHierarchyQuizButton({
              level: 'subject',
              title: `${selectedSubject.displayName} · Complete Subject Quizzes`,
              subtitle: `Global 50+ question quizzes for full ${selectedSubject.displayName} (${selectedSubject.parts.map((p) => p.displayName).join(', ')})`,
              subjectId: selectedSubject.id,
              partId: null,
              chapterId: null,
              matchingQuizzes: subjectLevelQuizzes,
            })}

            <div className="space-y-3">
              {selectedSubject.parts.map((part, idx) => {
                const prog = getPartProgressPercent(part);
                const pct = prog.total > 0 ? Math.round((prog.saved / prog.total) * 100) : 0;
                const palette = getVibrantPaletteByAccentOrIndex(part.accent, idx);
                return (
                  <button
                    key={part.id}
                    type="button"
                    data-radius="16"
                    onClick={() => handleOpenPart(part)}
                    className={`glow-target group flex w-full items-center gap-4 rounded-2xl border p-4 text-left transition-all hover:scale-[1.008] active:scale-[0.995] ${palette.cardClass}`}
                  >
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${palette.badgeClass}`}
                    >
                      {renderSubjectIcon(part.icon, 'h-6 w-6')}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate font-display text-base font-extrabold tracking-wide ${palette.titleAccentClass}`}
                        >
                          {part.name}
                        </span>
                        <ChevronRight className="h-5 w-5 shrink-0 text-white/75 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-200/80">
                        {part.chapters.length} chapters · {part.description}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${palette.barClass} transition-all`}
                            style={{ width: `${Math.max(pct, prog.saved > 0 ? 6 : 0)}%` }}
                          />
                        </div>
                        <span className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${palette.pillClass}`}>
                          {prog.saved}/{prog.total} sections
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 3: CHAPTERS LIST WITH SEARCH & PROGRESS                   */}
        {/* ================================================================ */}
        {step === 'chapters' && selectedSubject && (
          <div className="space-y-3.5">
            {/* Search bar */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-cyan-300/75" />
              <input
                type="text"
                value={chapterSearch}
                onChange={(e) => setChapterSearch(e.target.value)}
                placeholder={`Search ${activeChapters.length} chapters or topics...`}
                className="w-full rounded-2xl border border-cyan-400/35 bg-[#111436]/95 py-3 pr-9 pl-10 text-sm text-white placeholder:text-indigo-200/55 focus:border-cyan-300 focus:outline-none"
              />
              {chapterSearch && (
                <button
                  type="button"
                  onClick={() => setChapterSearch('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-indigo-300/70 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* LEVEL 2 GLOBAL QUIZ BUTTON — BEFORE / ABOVE ALL CHAPTER NAMES */}
            {selectedPart
              ? renderHierarchyQuizButton({
                  level: 'part',
                  title: `${selectedPart.displayName} · Complete Sub-Subject Quizzes`,
                  subtitle: `Global 50+ question quizzes covering all ${selectedPart.chapters.length} chapters of ${selectedPart.displayName}`,
                  subjectId: selectedSubject.id,
                  partId: selectedPart.id,
                  chapterId: null,
                  matchingQuizzes: partLevelQuizzes,
                })
              : renderHierarchyQuizButton({
                  level: 'subject',
                  title: `${selectedSubject.displayName} · Complete Subject Quizzes`,
                  subtitle: `Global 50+ question quizzes covering all ${activeChapters.length} chapters of ${selectedSubject.displayName}`,
                  subjectId: selectedSubject.id,
                  partId: null,
                  chapterId: null,
                  matchingQuizzes: subjectLevelQuizzes,
                })}

            {filteredChapters.length === 0 ? (
              <div className="rounded-2xl border border-purple-400/20 bg-[#150e31]/80 px-5 py-10 text-center">
                <Search className="mx-auto h-7 w-7 text-indigo-300/45" />
                <p className="mt-2 text-sm font-bold text-white">No matching chapters</p>
                <p className="mt-1 text-xs text-indigo-200/70">
                  Try another chapter number, title, or topic keyword.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredChapters.map((chapter, idx) => {
                  const prog = chapterProgressMap[chapter.id];
                  const savedCount = prog?.savedSections ?? 0;
                  const verifiedCount = prog?.verifiedSections ?? 0;
                  const pct = prog?.completionPercent ?? 0;
                  const statusMeta = getStatusMeta(prog?.overallStatus ?? 'NOT_GENERATED');
                  const isGeneratingThisChapter = generatingChapterId === chapter.id;
                  const palette = VIBRANT_CARD_PALETTES[idx % VIBRANT_CARD_PALETTES.length];

                  return (
                    <div
                      key={chapter.id}
                      data-radius="16"
                      onClick={() => handleOpenChapter(chapter)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenChapter(chapter);
                        }
                      }}
                      className={`glow-target group flex w-full cursor-pointer items-center gap-3.5 rounded-2xl border p-4 text-left transition-all hover:scale-[1.006] ${palette.cardClass}`}
                    >
                      <div
                        className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border font-display text-sm font-extrabold ${palette.badgeClass}`}
                      >
                        <span className="text-[9px] font-bold uppercase opacity-85">
                          Ch
                        </span>
                        <span className="-mt-0.5">{chapter.chapterNumber}</span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p
                            className={`truncate font-display text-sm font-extrabold sm:text-base ${palette.titleAccentClass}`}
                          >
                            {chapter.name}
                          </p>
                          <div className="flex shrink-0 items-center gap-2">
                            {savedCount < 7 && (
                              <button
                                type="button"
                                disabled={Boolean(generatingChapterId)}
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  if (!selectedSubjectId || generatingChapterId) return;
                                  setGeneratingChapterId(chapter.id);
                                  showToast(`Generating all 7 sections for ${chapter.name} & syncing across all devices...`);
                                  try {
                                    const res = await api.generateChapterSection({
                                      classId,
                                      classLabel,
                                      boardId,
                                      subjectId: selectedSubjectId,
                                      partId: selectedPartId,
                                      chapterId: chapter.id,
                                      sectionType: 'full_explanation',
                                      forceRegenerate: false,
                                    });
                                    localOfflineStore.saveCachedChapterBundle(res.bundle);
                                    setChapterProgressMap((prev) => ({
                                      ...prev,
                                      [chapter.id]: res.bundle.progress,
                                    }));
                                    if (firebaseUser) {
                                      for (const secType of LEARNING_SECTIONS_ORDER) {
                                        const sec = res.bundle.sections[secType];
                                        if (sec?.content?.trim()) {
                                          void syncCloudChapterSection(firebaseUser, sec);
                                        }
                                      }
                                    }
                                    showToast(`${chapter.name} generated & synced across all devices!`);
                                  } catch (err) {
                                    showToast(
                                      err instanceof Error
                                        ? err.message
                                        : 'Chapter generation failed. Tap chapter to retry.'
                                    );
                                  } finally {
                                    setGeneratingChapterId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-300/60 bg-gradient-to-r from-[#0ea5e9] via-[#8b5cf6] to-[#ec4899] px-2.5 py-1 text-[11px] font-extrabold text-white shadow-[0_0_14px_rgba(236,72,153,0.45)] transition hover:brightness-110 disabled:opacity-60"
                              >
                                {isGeneratingThisChapter ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    <span>Generating...</span>
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="h-3 w-3" />
                                    <span>Generate</span>
                                  </>
                                )}
                              </button>
                            )}
                            <ChevronRight className="h-4 w-4 shrink-0 text-white/75 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                          </div>
                        </div>

                        {chapter.hindiName && (
                          <p className="truncate text-xs font-medium text-amber-200/90">
                            {chapter.hindiName}
                          </p>
                        )}

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 font-bold">
                            <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
                            <span className={statusMeta.textClass}>{statusMeta.label}</span>
                          </span>
                          <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${palette.pillClass}`}>
                            {savedCount}/7 sections
                            {verifiedCount > 0 ? ` · ${verifiedCount} verified` : ''}
                          </span>
                          {chapter.sectionLabel && (
                            <span className="text-indigo-200/75">{chapter.sectionLabel}</span>
                          )}
                        </div>

                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${palette.barClass} transition-all`}
                            style={{ width: `${Math.max(pct, savedCount > 0 ? 8 : 0)}%` }}
                          />
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid={`subject-jeet-btn-${chapter.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setJeetModalState({
                                open: true,
                                topic: chapter.hindiName
                                  ? `${chapter.name} (${chapter.hindiName})`
                                  : chapter.name,
                                classLevel: `${classLabel}${boardId ? ` (${boardId.toUpperCase()})` : ''}`,
                                language: 'Hinglish',
                              });
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200 transition hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-white"
                          >
                            <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Start Live AI Class (Jeet Mode)</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 4: CHAPTER LEARNING WORKSPACE (7 SECTIONS + QUIZ BUTTON)  */}
        {/* ================================================================ */}
        {step === 'chapter_workspace' && (
          <div className="space-y-4">
            {loadingBundle && !bundle ? (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-purple-400/20 bg-[#140d30]/80 py-16 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-fuchsia-400" />
                <p className="mt-3 text-sm font-bold text-white">Loading Chapter Study Package...</p>
                <p className="mt-1 text-xs text-indigo-200/70">
                  Checking saved backend and cloud study sections
                </p>
              </div>
            ) : bundleError && !bundle ? (
              <div className="rounded-3xl border border-rose-500/35 bg-rose-950/35 p-6 text-center">
                <AlertCircle className="mx-auto h-8 w-8 text-rose-400" />
                <p className="mt-2 text-sm font-bold text-white">Could not load chapter</p>
                <p className="mt-1 text-xs text-rose-200/80">{bundleError}</p>
                <button
                  type="button"
                  onClick={() =>
                    selectedSubjectId &&
                    selectedChapterId &&
                    void loadChapterBundle({
                      subjectId: selectedSubjectId,
                      partId: selectedPartId,
                      chapterId: selectedChapterId,
                    })
                  }
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : bundle ? (
              <>
                {/* Complete Study Package Hero Card */}
                <div className="rounded-3xl border border-cyan-400/40 bg-gradient-to-br from-[#0e1b3d]/95 via-[#1c0f3b]/95 to-[#2f0a2b]/95 p-4 shadow-[0_12px_34px_rgba(34,211,238,0.18)] sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-3.5">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-cyan-300/50 bg-gradient-to-br from-cyan-500/35 via-fuchsia-500/30 to-rose-600/35 shadow-[0_0_24px_rgba(34,211,238,0.3)]">
                        <BookOpen className="h-6 w-6 text-white" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="bg-gradient-to-r from-cyan-200 via-white to-amber-200 bg-clip-text font-display text-base font-extrabold text-transparent sm:text-lg">
                          Complete Study Package
                        </h2>
                        <p className="mt-0.5 text-xs text-indigo-100/85">
                          {bundle.chapter.textbookReference}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                          <span className="rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-2 py-0.5 text-cyan-200">
                            {bundle.progress.savedSections}/7 Sections Saved
                          </span>
                          <span className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-emerald-200">
                            {bundle.progress.verifiedSections}/7 Verified
                          </span>
                          {hasActiveBackgroundWork && (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Generating progressively...
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="chapter-workspace-jeet-btn"
                        onClick={() => {
                          setJeetModalState({
                            open: true,
                            topic: bundle.chapter.hindiName
                              ? `${bundle.chapter.name} (${bundle.chapter.hindiName})`
                              : bundle.chapter.name,
                            classLevel: `${classLabel}${boardId ? ` (${boardId.toUpperCase()})` : ''}`,
                            language: 'Hinglish',
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3.5 py-2 text-xs font-extrabold text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.28)] transition hover:bg-emerald-500/30"
                      >
                        <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Start Live AI Class (Jeet Mode)</span>
                      </button>
                      {bundle.progress.failedSections > 0 && (
                        <button
                          type="button"
                          disabled={batchStarting}
                          onClick={() => void handleStartBatchGenerate(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-600/30 px-3.5 py-2 text-xs font-bold text-rose-100 hover:bg-rose-600/45 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Retry Failed ({bundle.progress.failedSections})</span>
                        </button>
                      )}
                      {bundle.progress.savedSections < 7 && (
                        <button
                          type="button"
                          disabled={batchStarting || hasActiveBackgroundWork}
                          onClick={() => void handleStartBatchGenerate(false)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0ea5e9] via-[#9333ea] to-[#ff2a5f] px-4 py-2.5 text-xs font-extrabold text-white shadow-[0_6px_22px_rgba(236,72,153,0.42)] transition hover:brightness-110 disabled:opacity-60"
                        >
                          {batchStarting || hasActiveBackgroundWork ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {hasActiveBackgroundWork
                              ? 'Generating All...'
                              : bundle.progress.savedSections === 0
                                ? 'Generate All 7 Sections'
                                : `Generate Remaining (${7 - bundle.progress.savedSections})`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Rainbow Progress bar */}
                  <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 via-amber-400 to-rose-500 transition-all duration-500"
                      style={{ width: `${bundle.progress.completionPercent}%` }}
                    />
                  </div>
                </div>

                {/* 7 Independently Accessible Learning Sections — Each Styled in Its Own Distinct Vibrant Color Card */}
                <div className="space-y-2.5">
                  {LEARNING_SECTIONS_ORDER.map((sectionType, idx) => {
                    const meta = LEARNING_SECTION_META[sectionType];
                    const rec = bundle.sections[sectionType];
                    const isBusy =
                      busySectionType === sectionType ||
                      rec.status === 'GENERATING' ||
                      rec.status === 'QUEUED' ||
                      rec.status === 'VERIFYING';
                    const statusMeta = getStatusMeta(
                      busySectionType === sectionType ? 'GENERATING' : rec.status
                    );
                    const hasContent = Boolean(rec.content && rec.content.trim().length > 0);
                    const palette = getVibrantPaletteByAccentOrIndex(meta.accent, idx);

                    return (
                      <div
                        key={sectionType}
                        className={`group flex items-center gap-3 rounded-2xl border px-4 py-3.5 transition-all hover:scale-[1.006] ${palette.cardClass}`}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSectionDetail(sectionType)}
                          className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                        >
                          <div
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${palette.badgeClass}`}
                          >
                            {isBusy ? (
                              <Loader2 className="h-5 w-5 animate-spin" />
                            ) : (
                              renderSectionIcon(sectionType, 'h-5 w-5')
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`truncate font-display text-sm font-extrabold sm:text-base ${palette.titleAccentClass}`}
                              >
                                {meta.order}. {meta.title}
                              </span>
                            </div>
                            {rec.errorMessage && rec.status === 'FAILED' && (
                              <p className="mt-0.5 truncate text-[11px] text-rose-200/90">
                                {rec.errorMessage}
                              </p>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-bold">
                              <span className="inline-flex items-center gap-1">
                                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                                <span className={statusMeta.textClass}>{statusMeta.label}</span>
                              </span>
                              {rec.modelLabel && hasContent && (
                                <span className={`rounded border px-1.5 py-0.2 ${palette.pillClass}`}>
                                  {rec.modelLabel}
                                </span>
                              )}
                              {rec.version > 0 && (
                                <span className="text-indigo-200/70">· v{rec.version}</span>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {rec.status === 'FAILED' ? (
                            <button
                              type="button"
                              disabled={Boolean(busySectionType)}
                              onClick={() => void handleGenerateSingleSection(sectionType, false)}
                              className="inline-flex items-center gap-1 rounded-xl border border-rose-400/45 bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-bold text-rose-100 hover:bg-rose-500/35 disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Retry</span>
                            </button>
                          ) : !hasContent && !isBusy ? (
                            <button
                              type="button"
                              disabled={Boolean(busySectionType)}
                              onClick={() => void handleGenerateSingleSection(sectionType, false)}
                              className="inline-flex items-center gap-1 rounded-xl border border-cyan-300/50 bg-gradient-to-r from-cyan-500/30 to-fuchsia-500/30 px-2.5 py-1.5 text-[11px] font-extrabold text-white hover:brightness-110 disabled:opacity-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              <span>Generate</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => handleOpenSectionDetail(sectionType)}
                            aria-label={`Open ${meta.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/75 transition hover:bg-white/10 hover:text-white"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* LEVEL 3 GLOBAL QUIZ BUTTON — BELOW ALL 7 SECTIONS (Section 8: Chapter QUIZ) */}
                  {renderHierarchyQuizButton({
                    level: 'chapter',
                    title: `Ch ${bundle.chapter.chapterNumber}: ${bundle.chapter.name} · Quizzes`,
                    subtitle: `Global 50+ question quizzes saved for Chapter ${bundle.chapter.chapterNumber} (${bundle.chapter.name})`,
                    subjectId: bundle.subject.id,
                    partId: bundle.part?.id ?? null,
                    chapterId: bundle.chapter.id,
                    matchingQuizzes: chapterLevelQuizzes,
                  })}
                </div>

                {/* Syllabus Topics & Official Source Reference */}
                <div className="rounded-2xl border border-cyan-400/30 bg-gradient-to-br from-[#101738]/90 to-[#1a0d33]/90 p-4">
                  <p className="bg-gradient-to-r from-cyan-300 via-emerald-300 to-amber-300 bg-clip-text text-[11px] font-black tracking-wider text-transparent uppercase">
                    Verified Syllabus Topics ({bundle.chapter.syllabusTopics.length} · 100% Covered in Full Explanation)
                  </p>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {bundle.chapter.syllabusTopics.map((topic, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-xs text-indigo-100/90"
                      >
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{topic}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 border-t border-cyan-400/20 pt-2.5 text-[11px] text-indigo-200/75">
                    Official Reference: {bundle.chapter.textbookReference} · {bundle.board.name}
                  </p>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 5: FULL-SCREEN SECTION DETAIL READER VIEW                 */}
        {/* ================================================================ */}
        {step === 'section_detail' && bundle && activeSectionType && activeSectionMeta && activeSectionRecord && (
          <div
            data-testid="subjects-fullscreen-reader"
            className="fixed inset-0 z-[45] flex flex-col bg-gradient-to-b from-[#080518] via-[#0e0722] to-[#080416] text-white"
          >
            {/* Compact Full-Width Sticky Reader Header + 1-7 Section Switcher */}
            <div className="shrink-0 border-b border-purple-400/20 bg-[#0d0823]/95 px-3 pt-2.5 pb-2 backdrop-blur-xl sm:px-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={handleBackNavigation}
                    aria-label="Go back"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-400/30 bg-[#1a103a]/90 text-white transition hover:border-fuchsia-400/55 hover:bg-[#261652]"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <div className="min-w-0">
                    <h1 className="truncate font-display text-sm font-extrabold tracking-tight text-white sm:text-base">
                      {activeSectionMeta.order}. {activeSectionMeta.title}
                    </h1>
                    <p className="truncate text-[11px] font-medium text-indigo-200/75">
                      Ch. {bundle.chapter.chapterNumber}: {bundle.chapter.name}
                    </p>
                  </div>
                </div>

                {/* Compact action toolbar in top bar */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeSectionRecord.content.trim().length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(exportBusyLabel)}
                        onClick={() => void handleExportSinglePdf(activeSectionType)}
                        className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-2 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">PDF</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(verifyingSectionType) || Boolean(busySectionType)}
                        onClick={() => void handleVerifySection(activeSectionType)}
                        className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        {verifyingSectionType === activeSectionType ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">Verify</span>
                      </button>

                      {activeSectionRecord.versionHistory &&
                        activeSectionRecord.versionHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowVersionHistory((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-xl border border-purple-400/30 bg-purple-500/15 px-2 py-1.5 text-[11px] font-bold text-purple-200 hover:bg-purple-500/25"
                          >
                            <History className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">
                              History ({activeSectionRecord.versionHistory.length})
                            </span>
                          </button>
                        )}
                    </>
                  )}

                  <button
                    type="button"
                    disabled={Boolean(busySectionType)}
                    onClick={() =>
                      void handleGenerateSingleSection(
                        activeSectionType,
                        activeSectionRecord.content.trim().length > 0
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-fuchsia-400/45 bg-fuchsia-600/25 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-fuchsia-600/40 disabled:opacity-50"
                  >
                    {busySectionType === activeSectionType ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {activeSectionRecord.content.trim().length > 0 ? 'Regenerate' : 'Generate'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Section quick switcher strip */}
              <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
                {LEARNING_SECTIONS_ORDER.map((sType) => {
                  const m = LEARNING_SECTION_META[sType];
                  const isActive = sType === activeSectionType;
                  const saved = Boolean(bundle.sections[sType]?.content?.trim());
                  return (
                    <button
                      key={sType}
                      type="button"
                      onClick={() => handleOpenSectionDetail(sType)}
                      className={`shrink-0 rounded-xl border px-3 py-1 text-xs font-bold transition ${
                        isActive
                          ? 'border-fuchsia-300/75 bg-gradient-to-r from-[#d81b60] to-[#7c3aed] text-white shadow-[0_0_16px_rgba(217,70,239,0.35)]'
                          : saved
                            ? 'border-purple-400/30 bg-[#1a113c] text-indigo-100 hover:border-fuchsia-400/50'
                            : 'border-purple-400/15 bg-[#120b2c]/80 text-indigo-200/60 hover:text-white'
                      }`}
                    >
                      {m.order}. {m.shortTitle}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Full-Screen Scrollable Edge-to-Edge Reading Canvas */}
            <div
              ref={sectionReaderScrollRef}
              className="flex-1 overflow-y-auto overscroll-y-contain scroll-smooth"
            >
              <div className="w-full px-3.5 pt-3.5 pb-28 sm:px-8 lg:px-14">
                {/* Inline lightweight status line */}
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                  {(() => {
                    const st = getStatusMeta(
                      busySectionType === activeSectionType
                        ? 'GENERATING'
                        : verifyingSectionType === activeSectionType
                          ? 'VERIFYING'
                          : activeSectionRecord.status
                    );
                    return (
                      <span className="inline-flex items-center gap-1.5 font-bold">
                        <span className={`h-2 w-2 rounded-full ${st.dotClass}`} />
                        <span className={st.textClass}>{st.label}</span>
                      </span>
                    );
                  })()}
                  {activeSectionRecord.modelLabel && (
                    <span className="text-[11px] text-indigo-200/70">
                      · {activeSectionRecord.modelLabel}
                    </span>
                  )}
                  {activeSectionRecord.version > 0 && (
                    <span className="text-[11px] text-indigo-200/65">
                      · v{activeSectionRecord.version}
                    </span>
                  )}
                </div>

                {/* Predicted Questions Mandatory Disclaimer */}
                {activeSectionType === 'predicted_questions' && (
                  <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <div>
                      <p className="font-bold text-amber-200">
                        AI-Generated Practice Predictions (Not Guaranteed Exam Questions)
                      </p>
                      <p className="mt-0.5 leading-relaxed text-amber-100/85">
                        These questions are generated from official syllabus coverage, conceptual
                        importance, and standard board formats for practice only — they are not
                        guaranteed examination questions.
                      </p>
                    </div>
                  </div>
                )}

                {/* Independent Verification Report Card */}
                {activeSectionRecord.verificationReport && (
                  <div
                    className={`mb-4 rounded-2xl border p-3.5 text-xs ${
                      activeSectionRecord.status === 'VERIFIED'
                        ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100'
                        : 'border-amber-400/35 bg-amber-500/10 text-amber-100'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold">
                        <FileCheck2 className="h-4 w-4" />
                        <span>
                          Independent Quality Audit ·{' '}
                          {activeSectionRecord.verificationReport.coverageScore}% Syllabus Coverage
                        </span>
                      </span>
                      <span className="text-[11px] opacity-80">
                        Verifier: {activeSectionRecord.verificationReport.verifierModelLabel}
                      </span>
                    </div>
                    <p className="mt-1 opacity-90">{activeSectionRecord.verificationReport.summary}</p>
                    {activeSectionRecord.verificationReport.missingConcepts.length > 0 && (
                      <p className="mt-1.5 text-[11px] opacity-85">
                        Suggested additions:{' '}
                        {activeSectionRecord.verificationReport.missingConcepts.join(', ')}
                      </p>
                    )}
                  </div>
                )}

                {/* Version History Drawer */}
                {showVersionHistory &&
                  activeSectionRecord.versionHistory &&
                  activeSectionRecord.versionHistory.length > 0 && (
                    <div className="mb-4 rounded-2xl border border-purple-400/25 bg-[#120b2b] p-3.5">
                      <p className="text-xs font-bold text-purple-200">Previous Saved Versions</p>
                      <div className="mt-2 space-y-2">
                        {activeSectionRecord.versionHistory.map((vh) => (
                          <div
                            key={vh.version}
                            className="flex items-center justify-between rounded-xl border border-purple-400/15 bg-white/5 px-3 py-2 text-[11px]"
                          >
                            <span className="font-semibold text-white">
                              v{vh.version} · {vh.modelLabel}
                            </span>
                            <span className="text-indigo-200/70">
                              {new Date(vh.savedAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Full-Screen Edge-to-Edge Study Content Body */}
                <div className="w-full">
                  {busySectionType === activeSectionType ||
                  activeSectionRecord.status === 'GENERATING' ||
                  activeSectionRecord.status === 'QUEUED' ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-fuchsia-400/40 bg-fuchsia-500/20">
                        <Loader2 className="h-7 w-7 animate-spin text-fuchsia-300" />
                      </div>
                      <p className="mt-4 font-display text-base font-bold text-white">
                        Generating {activeSectionMeta.title}...
                      </p>
                      <p className="mt-1 max-w-md text-xs leading-relaxed text-indigo-200/75">
                        Researching official {bundle.board.shortName} syllabus topics, generating
                        detailed study content, saving persistently, and running independent quality
                        verification.
                      </p>
                    </div>
                  ) : activeSectionRecord.content.trim().length > 0 ? (
                    isV3SectionContent(activeSectionRecord.content) ? (
                      <SubjectV3SectionRenderer
                        content={activeSectionRecord.content}
                        isPredictedSection={activeSectionType === 'predicted_questions'}
                      />
                    ) : (
                      <div className="subjects-prose text-[15px] leading-relaxed text-slate-100">
                        <RichAiText content={activeSectionRecord.content} />
                      </div>
                    )
                  ) : (
                    <div className="flex flex-col items-center justify-center py-14 text-center">
                      <AlertCircle className="h-8 w-8 text-fuchsia-300/70" />
                      <p className="mt-3 font-display text-base font-bold text-white">
                        {activeSectionRecord.status === 'FAILED'
                          ? 'Generation Interrupted'
                          : 'Ready to Generate'}
                      </p>
                      <p className="mt-1 max-w-md text-xs text-indigo-200/75">
                        {activeSectionRecord.errorMessage ||
                          `Tap Generate to create ${activeSectionMeta.title} strictly grounded in ${bundle.chapter.textbookReference}.`}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleGenerateSingleSection(activeSectionType, false)}
                        className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#ff2a5f] via-[#e11d48] to-[#8b5cf6] px-5 py-2.5 text-xs font-extrabold text-white shadow-[0_6px_22px_rgba(236,72,153,0.42)]"
                      >
                        <Sparkles className="h-4 w-4" />
                        <span>Generate {activeSectionMeta.title}</span>
                      </button>
                    </div>
                  )}

                  {/* Source references footer inside full-screen reader */}
                  {activeSectionRecord.sourceReferences.length > 0 && (
                    <div className="mt-8 border-t border-purple-400/20 pt-4 text-[11px] text-indigo-200/70">
                      <p className="font-bold text-indigo-100/85">Verified Syllabus Sources:</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {activeSectionRecord.sourceReferences.map((src, idx) => (
                          <li key={idx}>{src}</li>
                        ))}
                      </ul>
                      {activeSectionRecord.sourceLimitationNote && (
                        <p className="mt-2 italic text-indigo-200/65">
                          Note: {activeSectionRecord.sourceLimitationNote}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================== */}
      {/* PHASE 7 — THREE PROMINENT BOTTOM ACTION BUTTONS (CHAPTER SCREENS)  */}
      {/* ================================================================== */}
      {(step === 'chapter_workspace' || step === 'section_detail') && bundle && (
        <div
          className={
            step === 'section_detail'
              ? 'pointer-events-none fixed right-0 bottom-0 left-0 z-[46] px-3 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]'
              : 'pointer-events-none fixed right-0 left-0 z-[35] px-3 lg:left-[276px]'
          }
          style={
            step === 'section_detail'
              ? undefined
              : { bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))' }
          }
        >
          <div
            className={`pointer-events-auto mx-auto grid grid-cols-3 gap-2.5 rounded-2xl border border-fuchsia-500/35 bg-[#0c0720]/95 p-2 shadow-[0_12px_36px_rgba(4,2,14,0.85)] backdrop-blur-xl ${
              step === 'section_detail' ? 'max-w-4xl' : 'max-w-3xl'
            }`}
          >
            {/* 1. ASK FROM AI */}
            <button
              type="button"
              onClick={handleTriggerAskFromAi}
              className="flex flex-col items-center justify-center gap-0.5 rounded-2xl border border-purple-300/40 bg-gradient-to-r from-[#5b21b6] via-[#7c3aed] to-[#9333ea] px-2 py-2.5 text-white shadow-[0_6px_22px_rgba(124,58,237,0.45)] transition hover:brightness-110 active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="text-[11px] font-extrabold tracking-wide uppercase sm:text-xs">
                ASK FROM AI
              </span>
            </button>

            {/* 2. MAKE QUIZ */}
            <button
              type="button"
              onClick={() => {
                setQuizTargetLevel('chapter');
                setQuizCount(50);
                setQuizError(null);
                setQuizModalOpen(true);
              }}
              className="flex flex-col items-center justify-center gap-0.5 rounded-2xl border border-rose-300/45 bg-gradient-to-r from-[#be123c] via-[#e11d48] to-[#ff1e56] px-2 py-2.5 text-white shadow-[0_6px_22px_rgba(225,29,72,0.45)] transition hover:brightness-110 active:scale-[0.98]"
            >
              <FileCheck2 className="h-4 w-4 shrink-0" />
              <span className="text-[11px] font-extrabold tracking-wide uppercase sm:text-xs">
                MAKE QUIZ
              </span>
            </button>

            {/* 3. EXPORT (Visible text: EXPORT + small PDF subtitle) */}
            <button
              type="button"
              onClick={() => {
                setExportStatusMsg(null);
                setExportModalOpen(true);
              }}
              className="flex flex-col items-center justify-center gap-0 rounded-2xl border border-sky-300/45 bg-gradient-to-r from-[#0284c7] via-[#0ea5e9] to-[#2563eb] px-2 py-2 text-white shadow-[0_6px_22px_rgba(14,165,233,0.45)] transition hover:brightness-110 active:scale-[0.98]"
            >
              <div className="flex items-center gap-1">
                <Download className="h-4 w-4 shrink-0" />
                <span className="text-[11px] font-extrabold tracking-wide uppercase sm:text-xs">
                  EXPORT
                </span>
              </div>
              <span className="text-[9px] font-bold tracking-widest text-sky-100/90 uppercase">
                PDF · ZIP
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* CLASS & BOARD SWITCHER MODAL                                       */}
      {/* ================================================================== */}
      {classModalOpen && (
        <ClassBoardSelectModal
          initialClassId={classId}
          initialClassLabel={classLabel}
          initialBoardId={boardId}
          onClose={() => setClassModalOpen(false)}
          onConfirm={(sel) => void handleConfirmClassBoard(sel)}
        />
      )}

      {/* ================================================================== */}
      {/* HIERARCHICAL GLOBAL QUIZ LIST MODAL (SUBJECT / SUB-SUBJECT / CH)   */}
      {/* ================================================================== */}
      {quizListModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={quizListModalTarget.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQuizListModalTarget(null);
          }}
        >
          <div className="flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-amber-300/50 bg-gradient-to-b from-[#1e0d38] via-[#140c2e] to-[#0a081e] text-white shadow-[0_16px_48px_rgba(245,158,11,0.3)]">
            <div className="flex items-start justify-between gap-3 border-b border-amber-400/25 px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg border border-amber-300/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-black tracking-wider text-amber-200 uppercase">
                    {quizListModalTarget.level === 'subject'
                      ? 'Whole Subject Quiz Bank'
                      : quizListModalTarget.level === 'part'
                        ? 'Sub-Subject Quiz Bank'
                        : 'Chapter Quiz Bank'}
                  </span>
                  <span className="rounded-lg border border-cyan-300/45 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-extrabold text-cyan-200">
                    Global 50+ Shared
                  </span>
                </div>
                <h3 className="mt-1.5 truncate font-display text-base font-extrabold text-white sm:text-lg">
                  {quizListModalTarget.title}
                </h3>
                <p className="mt-0.5 text-xs text-indigo-200/80">
                  {quizListModalTarget.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuizListModalTarget(null)}
                aria-label="Close quiz list modal"
                className="rounded-xl p-1.5 text-indigo-200/75 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
              {activeModalQuizList.length === 0 ? (
                <div className="rounded-2xl border border-amber-400/25 bg-white/5 px-5 py-8 text-center">
                  <FileCheck2 className="mx-auto h-8 w-8 text-amber-300/75" />
                  <p className="mt-2.5 font-display text-sm font-extrabold text-white">
                    No Saved Quizzes Yet for This {quizListModalTarget.level === 'subject' ? 'Subject' : quizListModalTarget.level === 'part' ? 'Sub-Subject' : 'Chapter'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-indigo-200/75">
                    Any quiz created anywhere in the app for this {quizListModalTarget.level} automatically saves here and shares globally (50+ questions) with all students!
                  </p>
                </div>
              ) : (
                activeModalQuizList.map((q, qIdx) => {
                  const palette = VIBRANT_CARD_PALETTES[qIdx % VIBRANT_CARD_PALETTES.length];
                  const isGlobal50 = q.questions.length >= 50;
                  const cleanSummary = stripCurriculumScopeTag(q.sourceSummary);
                  return (
                    <div
                      key={q.id}
                      onClick={() => {
                        setQuizListModalTarget(null);
                        if (onPlayQuiz) {
                          onPlayQuiz(q.id);
                        } else {
                          onQuizGenerated(q, { openImmediately: true });
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setQuizListModalTarget(null);
                          if (onPlayQuiz) {
                            onPlayQuiz(q.id);
                          } else {
                            onQuizGenerated(q, { openImmediately: true });
                          }
                        }
                      }}
                      className={`group flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3.5 transition-all hover:scale-[1.006] ${palette.cardClass}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${palette.pillClass}`}>
                            {q.questions.length} Qs
                          </span>
                          {isGlobal50 && (
                            <span className="rounded-md border border-amber-300/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-200">
                              Global Shared (50+)
                            </span>
                          )}
                          {q.bestScorePercent !== null && (
                            <span className="rounded-md border border-emerald-300/45 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200">
                              Best: {q.bestScorePercent}%
                            </span>
                          )}
                        </div>
                        <p className={`mt-1 truncate font-display text-sm font-extrabold ${palette.titleAccentClass}`}>
                          {q.title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-200/75">
                          {q.authorName ? `By ${q.authorName} · ` : ''}
                          {cleanSummary || q.subject}
                        </p>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-300/50 bg-gradient-to-r from-amber-500/35 to-rose-500/35 px-3 py-2 text-xs font-extrabold text-white shadow-[0_0_14px_rgba(245,158,11,0.3)] group-hover:brightness-110">
                        <span>Start Quiz</span>
                        <ChevronRight className="h-4 w-4" />
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-amber-400/25 bg-[#120926]/95 px-5 py-3.5">
              <button
                type="button"
                onClick={() => {
                  const targetLevel = quizListModalTarget.level;
                  setQuizListModalTarget(null);
                  setQuizTargetLevel(targetLevel);
                  setQuizCount(50);
                  setQuizError(null);
                  setQuizModalOpen(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-300/60 bg-gradient-to-r from-[#d97706] via-[#e11d48] to-[#9333ea] py-3 text-xs font-black tracking-wide text-white uppercase shadow-[0_8px_24px_rgba(225,29,72,0.45)] transition hover:brightness-110 sm:text-sm"
              >
                <Sparkles className="h-4 w-4" />
                <span>
                  + Make New 50+ Question Global Quiz (
                  {quizListModalTarget.level === 'subject'
                    ? selectedSubject?.displayName || 'Subject'
                    : quizListModalTarget.level === 'part'
                      ? selectedPart?.displayName || 'Sub-Subject'
                      : bundle
                        ? `Ch ${bundle.chapter.chapterNumber}`
                        : 'Chapter'}
                  )
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MAKE QUIZ MODAL (SUBJECT / SUB-SUBJECT / CHAPTER QUIZ BUILDER)     */}
      {/* ================================================================== */}
      {quizModalOpen && selectedSubject && (quizTargetLevel !== 'chapter' || bundle) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Make Quiz"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quizBusy) setQuizModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-3xl border border-rose-400/35 bg-gradient-to-b from-[#1a0d33] to-[#0f0824] p-5 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-extrabold text-white">
                  {quizTargetLevel === 'subject'
                    ? `Make ${selectedSubject.displayName} Full Quiz`
                    : quizTargetLevel === 'part' && selectedPart
                      ? `Make ${selectedPart.displayName} Quiz`
                      : 'Make Chapter Quiz'}
                </h3>
                <p className="mt-0.5 text-xs text-indigo-200/75">
                  {quizTargetLevel === 'subject'
                    ? `Covers all chapters of ${selectedSubject.displayName} · Auto-saved to Subject QUIZ button`
                    : quizTargetLevel === 'part' && selectedPart
                      ? `Covers all ${selectedPart.chapters.length} chapters of ${selectedPart.displayName} · Auto-saved to ${selectedPart.displayName} QUIZ button`
                      : bundle
                        ? `Ch ${bundle.chapter.chapterNumber}: ${bundle.chapter.name} (${bundle.progress.savedSections}/7 stored sections used)`
                        : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={quizBusy}
                onClick={() => setQuizModalOpen(false)}
                aria-label="Close quiz modal"
                className="rounded-lg p-1.5 text-indigo-200/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Question Type Focus */}
              <div>
                <p className="mb-1.5 text-[11px] font-bold tracking-wider text-indigo-200/80 uppercase">
                  Question Focus
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['mixed', 'Mixed (All Types)'],
                      ['important', 'Important Questions'],
                      ['conceptual', 'Conceptual & HOTS'],
                      ['numerical', 'Numerical / Applied'],
                    ] as Array<[ChapterQuizFocus, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setQuizFocus(val)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                        quizFocus === val
                          ? 'border-rose-300/70 bg-rose-600/35 text-white'
                          : 'border-purple-400/20 bg-white/5 text-indigo-200 hover:border-purple-400/45'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Difficulty Level */}
              <div>
                <p className="mb-1.5 text-[11px] font-bold tracking-wider text-indigo-200/80 uppercase">
                  Difficulty Level
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['easy', 'Easy'],
                      ['medium', 'Medium'],
                      ['hard', 'Hard'],
                      ['board_exam', `${boardDef.shortName} Board Exam`],
                    ] as Array<[ChapterQuizDifficulty, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setQuizDifficulty(val)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                        quizDifficulty === val
                          ? 'border-fuchsia-300/70 bg-fuchsia-600/35 text-white'
                          : 'border-purple-400/20 bg-white/5 text-indigo-200 hover:border-purple-400/45'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Question Count & Language */}
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-[11px] font-bold tracking-wider text-indigo-200/80 uppercase">
                      Number of Questions
                    </p>
                    <span className="rounded-md bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-200">
                      {quizCount} Qs {quizCount >= 50 ? '· Auto-Shared Globally (50+)' : ''}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[5, 10, 15, 20, 25, 30, 40, 50, 75, 100].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setQuizCount(cnt)}
                        className={`rounded-xl border py-1.5 text-xs font-bold transition ${
                          quizCount === cnt
                            ? 'border-rose-300/70 bg-rose-600/35 text-white shadow-[0_0_12px_rgba(225,29,72,0.35)]'
                            : 'border-purple-400/20 bg-white/5 text-indigo-200 hover:border-purple-400/45'
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-purple-400/20 bg-white/5 px-3 py-1.5">
                    <label
                      htmlFor="custom-chapter-quiz-count"
                      className="text-[11px] font-semibold text-indigo-200/85"
                    >
                      Custom Question Count (5–100):
                    </label>
                    <input
                      id="custom-chapter-quiz-count"
                      type="number"
                      min={5}
                      max={100}
                      value={quizCount}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val)) {
                          setQuizCount(Math.min(100, Math.max(5, val)));
                        }
                      }}
                      className="w-20 rounded-lg border border-purple-400/35 bg-[#170f38] px-2.5 py-1 text-center font-mono text-xs font-bold text-white focus:border-rose-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-bold tracking-wider text-indigo-200/80 uppercase">
                    Language
                  </p>
                  <select
                    value={quizLanguage}
                    onChange={(e) => setQuizLanguage(e.target.value)}
                    className="w-full rounded-xl border border-purple-400/30 bg-[#170f38] px-2.5 py-2 text-xs font-semibold text-white focus:border-fuchsia-400 focus:outline-none"
                  >
                    <option value="auto">Auto (Board Default)</option>
                    <option value="English">English</option>
                    <option value="Hindi">Hindi (हिन्दी)</option>
                  </select>
                </div>
              </div>

              {quizError && (
                <p className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {quizError}
                </p>
              )}

              <button
                type="button"
                disabled={quizBusy}
                onClick={() => void handleGenerateChapterQuiz()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#be123c] via-[#e11d48] to-[#9333ea] py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(225,29,72,0.45)] transition hover:brightness-110 disabled:opacity-60"
              >
                {quizBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Generating Quiz & Sharing Globally...</span>
                  </>
                ) : (
                  <>
                    <FileCheck2 className="h-4 w-4" />
                    <span>Generate {quizCount}-Question Quiz</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* EXPORT STUDY PACKAGE MODAL (COMPLETE PDF + 7 PDFs + ZIP ARCHIVE)   */}
      {/* ================================================================== */}
      {exportModalOpen && bundle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export Study Package"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget && !exportBusyLabel) setExportModalOpen(false);
          }}
        >
          <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-sky-400/35 bg-gradient-to-b from-[#161036] to-[#0c0822] p-5 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-extrabold text-white">
                  Export Study Package
                </h3>
                <p className="mt-0.5 text-xs text-indigo-200/75">
                  {bundle.exportFolderPath}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(exportBusyLabel)}
                onClick={() => setExportModalOpen(false)}
                aria-label="Close export modal"
                className="rounded-lg p-1.5 text-indigo-200/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {bundle.progress.savedSections < 7 && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  {bundle.progress.savedSections}/7 sections are currently saved. For a full
                  7-section package without ungenerated sections, tap “Generate Remaining” first or
                  export your currently saved sections now.
                </span>
              </div>
            )}

            {/* Primary Package Exports */}
            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                disabled={Boolean(exportBusyLabel)}
                onClick={() => void handleExportZipPackage()}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-sky-300/45 bg-gradient-to-r from-[#0369a1] via-[#0284c7] to-[#4f46e5] p-4 text-left text-white shadow-[0_8px_26px_rgba(14,165,233,0.35)] transition hover:brightness-110 disabled:opacity-60"
              >
                <div className="flex items-center gap-3">
                  <Archive className="h-6 w-6 shrink-0" />
                  <div>
                    <p className="text-sm font-extrabold">
                      Complete Study Package (.ZIP)
                    </p>
                    <p className="text-[11px] text-sky-100/85">
                      1 Complete Chapter PDF + all 7 individual section PDFs in clean folder tree
                    </p>
                  </div>
                </div>
                <Download className="h-5 w-5 shrink-0" />
              </button>

              <button
                type="button"
                disabled={Boolean(exportBusyLabel)}
                onClick={() => void handleExportMasterPdf()}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-fuchsia-400/35 bg-gradient-to-r from-[#3b0764] to-[#831843] p-3.5 text-left text-white transition hover:brightness-110 disabled:opacity-60"
              >
                <div className="flex items-center gap-3">
                  <FileText className="h-5 w-5 shrink-0 text-fuchsia-200" />
                  <div>
                    <p className="text-sm font-bold">Complete_Chapter.pdf</p>
                    <p className="text-[11px] text-fuchsia-100/80">
                      Cover page, Table of Contents & all 7 sections in order
                    </p>
                  </div>
                </div>
                <FileDown className="h-4 w-4 shrink-0" />
              </button>
            </div>

            {/* Individual 7 Section PDFs */}
            <div className="mt-4">
              <p className="mb-2 text-[11px] font-bold tracking-wider text-indigo-200/75 uppercase">
                Individual Section PDFs
              </p>
              <div className="space-y-1.5">
                {LEARNING_SECTIONS_ORDER.map((sType) => {
                  const meta = LEARNING_SECTION_META[sType];
                  const saved = Boolean(bundle.sections[sType]?.content?.trim());
                  return (
                    <div
                      key={sType}
                      className="flex items-center justify-between gap-2 rounded-xl border border-purple-400/20 bg-white/5 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-white">
                          {meta.order}. {meta.pdfFileName}
                        </p>
                        <p className="text-[10px] text-indigo-200/65">
                          {saved ? 'Saved content ready' : 'Not yet generated'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(exportBusyLabel)}
                        onClick={() => void handleExportSinglePdf(sType)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        <span>PDF</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {exportBusyLabel && (
              <div className="mt-4 rounded-xl border border-sky-400/35 bg-sky-500/15 p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-100">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
                  <span>{exportBusyLabel}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-sky-400 transition-all"
                    style={{ width: `${exportProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            {exportStatusMsg && !exportBusyLabel && (
              <p className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200">
                {exportStatusMsg}
              </p>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* AI MODEL ASSIGNMENTS & SOURCE TRANSPARENCY MODAL                   */}
      {/* ================================================================== */}
      {showModelsInfo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Subjects AI Architecture"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowModelsInfo(false);
          }}
        >
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-purple-400/35 bg-gradient-to-b from-[#170f35] to-[#0c0720] p-5 text-white shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-5 w-5 text-fuchsia-300" />
                <h3 className="font-display text-base font-extrabold text-white">
                  Task-Based AI Model Pipeline
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModelsInfo(false)}
                aria-label="Close AI info"
                className="rounded-lg p-1.5 text-indigo-200/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-indigo-200/75">
              Every chapter section is generated server-side, saved persistently per section, and
              audited independently by a separate verification model.
            </p>

            <div className="mt-4 space-y-2.5">
              {modelAssignments.map((m) => (
                <div
                  key={m.role}
                  className="rounded-2xl border border-purple-400/20 bg-white/5 p-3"
                >
                  <p className="text-xs font-extrabold text-fuchsia-200">{m.name}</p>
                  <p className="mt-0.5 text-[11px] text-indigo-200/80">{m.description}</p>
                  <p className="mt-1.5 text-[11px] text-cyan-200">
                    Primary: <span className="font-mono font-bold">{m.primaryModelId}</span>
                  </p>
                  <p className="mt-0.5 text-[10px] text-indigo-300/70">
                    Fallback: {m.fallbackModelIds.join(' → ')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {jeetModalState.open && (
        <Suspense fallback={null}>
          <JeetInteractiveTutorModal
            isOpen={jeetModalState.open}
            onClose={() => setJeetModalState((prev) => ({ ...prev, open: false }))}
            topic={jeetModalState.topic}
            classLevel={jeetModalState.classLevel}
            language={jeetModalState.language}
          />
        </Suspense>
      )}
    </div>
  );
}
