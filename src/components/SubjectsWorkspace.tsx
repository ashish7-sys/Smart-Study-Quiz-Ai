import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  subscribeCloudChapterSections,
  syncCloudChapterSection,
} from '../services/firestoreSync';
import { localOfflineStore } from '../services/localOfflineStore';
import { containsAsciiDiagram } from '../utils/svgDiagramUtils';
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
import { ClassBoardSelectModal } from './ClassBoardSelectModal';
import { RichAiText } from './RichAiText';

interface SubjectsWorkspaceProps {
  studentClassFromProfile: string | null;
  userName: string | null;
  firebaseUser: FirebaseUser | null;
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

function getSubjectIconTone(accent: string): string {
  switch (accent) {
    case 'cyan':
      return 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35';
    case 'blue':
      return 'bg-blue-500/15 text-blue-300 border-blue-400/35';
    case 'purple':
      return 'bg-purple-500/15 text-purple-300 border-purple-400/35';
    case 'emerald':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
    case 'amber':
      return 'bg-amber-500/15 text-amber-300 border-amber-400/35';
    case 'indigo':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-400/35';
    case 'rose':
      return 'bg-rose-500/15 text-rose-300 border-rose-400/35';
    default:
      return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/35';
  }
}

export function SubjectsWorkspace({
  studentClassFromProfile,
  userName,
  firebaseUser,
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

  // Bottom action modals: MAKE QUIZ & EXPORT
  const [quizModalOpen, setQuizModalOpen] = useState(false);
  const [quizFocus, setQuizFocus] = useState<ChapterQuizFocus>('mixed');
  const [quizDifficulty, setQuizDifficulty] = useState<ChapterQuizDifficulty>('board_exam');
  const [quizCount, setQuizCount] = useState<number>(10);
  const [quizLanguage, setQuizLanguage] = useState<string>('auto');
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);

  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportBusyLabel, setExportBusyLabel] = useState<string | null>(null);
  const [exportProgressPct, setExportProgressPct] = useState<number>(0);
  const [exportStatusMsg, setExportStatusMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [autopilotStatus, setAutopilotStatus] = useState<SubjectsAutopilotStatus | null>(null);
  const lastAutopilotCompletedRef = useRef<number>(0);

  const pollTimerRef = useRef<number | null>(null);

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

      // Universal cloud sync: fetch board sections from Firestore (/subjectChapterSections)
      // Works for ANY Gmail account and even logged-out guests on installed Android APKs!
      void fetchCloudBoardSections({ classId, boardId }).then((cloudSections) => {
        if (cloudSections.length === 0) return;
        localOfflineStore.saveCachedChapterSections(cloudSections);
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

  // Gently poll global shared curriculum library sync status while Subjects is open
  useEffect(() => {
    let cancelled = false;
    const pollAutopilot = async () => {
      const status = await api.getSubjectsAutopilotStatus();
      if (cancelled || !status) return;
      setAutopilotStatus(status);
      if (
        lastAutopilotCompletedRef.current > 0 &&
        status.completedSections > lastAutopilotCompletedRef.current
      ) {
        void refreshSyllabus();
      }
      lastAutopilotCompletedRef.current = status.completedSections;
    };
    void pollAutopilot();
    const timer = window.setInterval(() => {
      void pollAutopilot();
    }, 14_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshSyllabus]);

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
    const boardShort = getBoardDefinition(sel.boardId).shortName;
    onSaveProfileClass?.(`${sel.classLabel} (${boardShort})`);
    showToast(`Saved ${sel.classLabel} · ${boardShort} syllabus`);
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
      setChapterProgressMap((prev) => ({
        ...prev,
        [selectedChapterId]: res.bundle.progress,
      }));
      if (firebaseUser && res.section?.content?.trim()) {
        void syncCloudChapterSection(firebaseUser, res.section);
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
        excerpt: rec.content.trim().slice(0, 1400),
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
    if (!bundle || quizBusy) return;
    setQuizBusy(true);
    setQuizError(null);
    try {
      const res = await api.generateChapterQuiz({
        classId: bundle.classId,
        classLabel: bundle.classLabel,
        boardId: bundle.board.id,
        subjectId: bundle.subject.id,
        partId: bundle.part?.id ?? null,
        chapterId: bundle.chapter.id,
        focus: quizFocus,
        difficulty: quizDifficulty,
        questionCount: quizCount,
        language: quizLanguage,
        userName,
      });
      setQuizModalOpen(false);
      onQuizGenerated(res.quiz, { openImmediately: true });
    } catch (err) {
      setQuizError(
        err instanceof Error ? err.message : 'Failed to generate chapter quiz. Please retry.'
      );
    } finally {
      setQuizBusy(false);
    }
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
          className="fixed top-18 right-4 z-50 flex items-center gap-2 rounded-2xl border border-fuchsia-400/45 bg-[#1b0e38]/95 px-4 py-2.5 text-xs font-semibold text-white shadow-[0_12px_36px_rgba(168,85,247,0.45)] backdrop-blur-xl"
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
          <div className="space-y-3">
            {/* Hero summary strip matching mockup */}
            <div className="subjects-hero-card rounded-2xl p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold tracking-wider text-fuchsia-200/90 uppercase">
                    {boardDef.shortName} Verified Syllabus
                  </p>
                  <h2 className="mt-0.5 font-display text-base font-extrabold text-white sm:text-lg">
                    {classLabel} Complete Subjects
                  </h2>
                  <p className="mt-0.5 text-xs text-indigo-100/75">
                    {subjects.length} subjects configured · 7 complete AI learning sections per chapter
                  </p>
                </div>
                {loadingSyllabus && (
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin text-fuchsia-300" />
                )}
              </div>

              {autopilotStatus && autopilotStatus.priorityBoardTotal > 0 && (
                <div className="mt-3.5 rounded-xl border border-fuchsia-400/25 bg-[#12092d]/70 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1.5 text-fuchsia-100">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          autopilotStatus.state === 'completed'
                            ? 'bg-emerald-400'
                            : autopilotStatus.state === 'running'
                              ? 'bg-cyan-400 animate-pulse'
                              : 'bg-amber-400'
                        }`}
                      />
                      <span>
                        {autopilotStatus.state === 'completed'
                          ? 'Shared Study Library Complete'
                          : 'Shared Study Library · Auto-Syncing Globally'}
                      </span>
                    </span>
                    <span className="text-fuchsia-200/90 tabular-nums">
                      {autopilotStatus.priorityBoardCompleted}/{autopilotStatus.priorityBoardTotal} ready
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-rose-500 transition-all duration-700"
                      style={{
                        width: `${Math.max(
                          autopilotStatus.priorityBoardCompleted > 0 ? 3 : 0,
                          autopilotStatus.priorityBoardPercent
                        )}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 truncate text-[11px] text-indigo-200/70">
                    {autopilotStatus.currentTask
                      ? `Now preparing: ${autopilotStatus.currentTask.subjectName} · Ch ${autopilotStatus.currentTask.chapterNumber} (${autopilotStatus.currentTask.sectionTitle})`
                      : 'Every generated chapter syncs automatically for all students and fresh installs.'}
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {subjects.map((subject) => {
                const totalChapters = getSubjectChaptersCount(subject);
                const prog = getSubjectProgressPercent(subject);
                const pct = prog.total > 0 ? Math.round((prog.saved / prog.total) * 100) : 0;
                return (
                  <button
                    key={subject.id}
                    type="button"
                    onClick={() => handleOpenSubject(subject)}
                    className="subjects-nav-card group flex w-full items-center gap-3.5 rounded-2xl p-4 text-left transition-all hover:scale-[1.01] active:scale-[0.99]"
                  >
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${getSubjectIconTone(subject.accent)}`}
                    >
                      {renderSubjectIcon(subject.icon, 'h-6 w-6')}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-display text-base font-extrabold tracking-wide text-white">
                          {subject.name}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-fuchsia-200/70 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-indigo-200/75">
                        {subject.hasParts && subject.parts
                          ? `${subject.parts.length} parts · ${totalChapters} chapters`
                          : `${totalChapters} chapters`}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-rose-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-bold text-indigo-200/75">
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
          <div className="space-y-3">
            <div className="subjects-hero-card rounded-2xl p-4">
              <p className="text-xs font-medium text-indigo-100/80">
                {selectedSubject.description}
              </p>
            </div>

            <div className="space-y-3">
              {selectedSubject.parts.map((part) => {
                const prog = getPartProgressPercent(part);
                const pct = prog.total > 0 ? Math.round((prog.saved / prog.total) * 100) : 0;
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => handleOpenPart(part)}
                    className="subjects-nav-card group flex w-full items-center gap-4 rounded-2xl p-4 text-left transition-all hover:scale-[1.005] active:scale-[0.995]"
                  >
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${getSubjectIconTone(part.accent)}`}
                    >
                      {renderSubjectIcon(part.icon, 'h-6 w-6')}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-display text-base font-extrabold tracking-wide text-white">
                          {part.name}
                        </span>
                        <ChevronRight className="h-5 w-5 shrink-0 text-fuchsia-200/70 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-indigo-200/75">
                        {part.chapters.length} chapters · {part.description}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-rose-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-bold text-indigo-200/80">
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
          <div className="space-y-3">
            {/* Search bar */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-indigo-300/65" />
              <input
                type="text"
                value={chapterSearch}
                onChange={(e) => setChapterSearch(e.target.value)}
                placeholder={`Search ${activeChapters.length} chapters or topics...`}
                className="w-full rounded-2xl border border-purple-400/25 bg-[#160f35]/90 py-3 pr-9 pl-10 text-sm text-white placeholder:text-indigo-300/50 focus:border-fuchsia-400/70 focus:outline-none"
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
                {filteredChapters.map((chapter) => {
                  const prog = chapterProgressMap[chapter.id];
                  const savedCount = prog?.savedSections ?? 0;
                  const verifiedCount = prog?.verifiedSections ?? 0;
                  const pct = prog?.completionPercent ?? 0;
                  const statusMeta = getStatusMeta(prog?.overallStatus ?? 'NOT_GENERATED');

                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      onClick={() => handleOpenChapter(chapter)}
                      className={`group flex w-full items-center gap-3.5 rounded-2xl border p-4 text-left transition-all ${
                        savedCount > 0
                          ? 'border-fuchsia-400/45 bg-gradient-to-r from-[#2c0d3d]/95 via-[#250e3a]/95 to-[#1a0f3b]/95 shadow-[0_6px_24px_rgba(217,70,239,0.2)] hover:border-fuchsia-300/75'
                          : 'border-purple-400/20 bg-[#170f38]/90 hover:border-fuchsia-400/45 hover:bg-[#21134a]/95'
                      }`}
                    >
                      <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-600/30 to-rose-600/25 font-display text-sm font-extrabold text-white">
                        <span className="text-[9px] font-semibold text-fuchsia-200/80 uppercase">
                          Ch
                        </span>
                        <span className="-mt-0.5">{chapter.chapterNumber}</span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate font-display text-sm font-bold text-white sm:text-base">
                            {chapter.name}
                          </p>
                          <ChevronRight className="h-4 w-4 shrink-0 text-fuchsia-200/70 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                        </div>

                        {chapter.hindiName && (
                          <p className="truncate text-xs text-fuchsia-200/80">
                            {chapter.hindiName}
                          </p>
                        )}

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 font-semibold">
                            <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
                            <span className={statusMeta.textClass}>{statusMeta.label}</span>
                          </span>
                          <span className="text-indigo-200/70">
                            {savedCount}/7 sections
                            {verifiedCount > 0 ? ` · ${verifiedCount} verified` : ''}
                          </span>
                          {chapter.sectionLabel && (
                            <span className="text-indigo-300/65">{chapter.sectionLabel}</span>
                          )}
                        </div>

                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#ff2a5f] via-fuchsia-500 to-cyan-400 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 4: CHAPTER LEARNING WORKSPACE (7 SECTIONS + 3 ACTIONS)    */}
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
                {/* Complete Study Package Hero Card (matches mockup) */}
                <div className="subjects-hero-card rounded-3xl p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-3.5">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-fuchsia-300/35 bg-gradient-to-br from-fuchsia-500/30 to-rose-600/35 shadow-[0_0_24px_rgba(236,72,153,0.3)]">
                        <BookOpen className="h-6 w-6 text-white" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-display text-base font-extrabold text-white sm:text-lg">
                          Complete Study Package
                        </h2>
                        <p className="mt-0.5 text-xs text-indigo-100/80">
                          {bundle.chapter.textbookReference}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold">
                          <span className="text-fuchsia-200">
                            {bundle.progress.savedSections}/7 Sections Saved
                          </span>
                          <span className="text-emerald-300">
                            {bundle.progress.verifiedSections}/7 Verified
                          </span>
                          {hasActiveBackgroundWork && (
                            <span className="inline-flex items-center gap-1 text-cyan-300">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Generating progressively...
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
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
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#ff2a5f] via-[#e11d48] to-[#9333ea] px-4 py-2.5 text-xs font-extrabold text-white shadow-[0_6px_22px_rgba(236,72,153,0.42)] transition hover:brightness-110 disabled:opacity-60"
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

                  {/* Progress bar */}
                  <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#ff2a5f] via-fuchsia-500 to-emerald-400 transition-all duration-500"
                      style={{ width: `${bundle.progress.completionPercent}%` }}
                    />
                  </div>
                </div>

                {/* 7 Independently Accessible Learning Sections */}
                <div className="overflow-hidden rounded-3xl border border-purple-400/25 bg-[#120b2c]/95 divide-y divide-purple-400/15">
                  {LEARNING_SECTIONS_ORDER.map((sectionType) => {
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

                    return (
                      <div
                        key={sectionType}
                        className="group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-purple-500/10"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSectionDetail(sectionType)}
                          className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${getSectionAccentClasses(meta.accent)}`}
                          >
                            {isBusy ? (
                              <Loader2 className="h-5 w-5 animate-spin" />
                            ) : (
                              renderSectionIcon(sectionType, 'h-5 w-5')
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-display text-sm font-bold text-white sm:text-base">
                                {meta.order}. {meta.title}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-indigo-200/70">
                              {rec.errorMessage && rec.status === 'FAILED'
                                ? rec.errorMessage
                                : meta.subtitle}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-semibold">
                              <span className="inline-flex items-center gap-1">
                                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                                <span className={statusMeta.textClass}>{statusMeta.label}</span>
                              </span>
                              {rec.modelLabel && hasContent && (
                                <span className="text-indigo-300/60">· {rec.modelLabel}</span>
                              )}
                              {rec.version > 0 && (
                                <span className="text-indigo-300/60">· v{rec.version}</span>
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
                              className="inline-flex items-center gap-1 rounded-xl border border-fuchsia-400/40 bg-fuchsia-600/25 px-2.5 py-1.5 text-[11px] font-bold text-fuchsia-100 hover:bg-fuchsia-600/40 disabled:opacity-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              <span>Generate</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => handleOpenSectionDetail(sectionType)}
                            aria-label={`Open ${meta.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-indigo-200/70 transition hover:bg-white/10 hover:text-white"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Syllabus Topics & Official Source Reference */}
                <div className="rounded-2xl border border-purple-400/20 bg-[#130c2e]/85 p-4">
                  <p className="text-[11px] font-bold tracking-wider text-fuchsia-300/85 uppercase">
                    Verified Syllabus Topics ({bundle.chapter.syllabusTopics.length})
                  </p>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {bundle.chapter.syllabusTopics.map((topic, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-xs text-indigo-100/85"
                      >
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                        <span>{topic}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 border-t border-purple-400/15 pt-2.5 text-[11px] text-indigo-200/65">
                    Official Reference: {bundle.chapter.textbookReference} · {bundle.board.name}
                  </p>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* ================================================================ */}
        {/* SCREEN 5: SECTION DETAIL READER VIEW                             */}
        {/* ================================================================ */}
        {step === 'section_detail' && bundle && activeSectionType && activeSectionMeta && activeSectionRecord && (
          <div className="space-y-4">
            {/* Section quick switcher strip */}
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {LEARNING_SECTIONS_ORDER.map((sType) => {
                const m = LEARNING_SECTION_META[sType];
                const isActive = sType === activeSectionType;
                const saved = Boolean(bundle.sections[sType]?.content?.trim());
                return (
                  <button
                    key={sType}
                    type="button"
                    onClick={() => handleOpenSectionDetail(sType)}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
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

            {/* Predicted Questions Mandatory Disclaimer */}
            {activeSectionType === 'predicted_questions' && (
              <div className="flex items-start gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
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

            {/* Status & Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-purple-400/25 bg-[#150e33]/95 p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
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

              <div className="flex flex-wrap items-center gap-1.5">
                {activeSectionRecord.content.trim().length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(exportBusyLabel)}
                      onClick={() => void handleExportSinglePdf(activeSectionType)}
                      className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(verifyingSectionType) || Boolean(busySectionType)}
                      onClick={() => void handleVerifySection(activeSectionType)}
                      className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      {verifyingSectionType === activeSectionType ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      <span>Verify</span>
                    </button>

                    {activeSectionRecord.versionHistory &&
                      activeSectionRecord.versionHistory.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowVersionHistory((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-xl border border-purple-400/30 bg-purple-500/15 px-2.5 py-1.5 text-[11px] font-bold text-purple-200 hover:bg-purple-500/25"
                        >
                          <History className="h-3.5 w-3.5" />
                          <span>History ({activeSectionRecord.versionHistory.length})</span>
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
                  className="inline-flex items-center gap-1 rounded-xl border border-fuchsia-400/45 bg-fuchsia-600/25 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-fuchsia-600/40 disabled:opacity-50"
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

            {/* Independent Verification Report Card */}
            {activeSectionRecord.verificationReport && (
              <div
                className={`rounded-2xl border p-3.5 text-xs ${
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
                <div className="rounded-2xl border border-purple-400/25 bg-[#120b2b] p-3.5">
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

            {/* Main Content Body */}
            <div className="rounded-3xl border border-purple-400/25 bg-[#120b2d]/95 p-5 sm:p-6">
              {busySectionType === activeSectionType ||
              activeSectionRecord.status === 'GENERATING' ||
              activeSectionRecord.status === 'QUEUED' ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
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
                <div className="subjects-prose text-sm leading-relaxed text-slate-100">
                  <RichAiText content={activeSectionRecord.content} />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-12 text-center">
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

              {/* Source references footer inside reader */}
              {activeSectionRecord.sourceReferences.length > 0 && (
                <div className="mt-6 border-t border-purple-400/20 pt-4 text-[11px] text-indigo-200/70">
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
        )}
      </div>

      {/* ================================================================== */}
      {/* PHASE 7 — THREE PROMINENT BOTTOM ACTION BUTTONS (CHAPTER SCREENS)  */}
      {/* ================================================================== */}
      {(step === 'chapter_workspace' || step === 'section_detail') && bundle && (
        <div
          className="pointer-events-none fixed right-0 left-0 z-[35] px-3 lg:left-[276px]"
          style={{ bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="pointer-events-auto mx-auto grid max-w-3xl grid-cols-3 gap-2.5 rounded-2xl border border-fuchsia-500/35 bg-[#0c0720]/95 p-2 shadow-[0_12px_36px_rgba(4,2,14,0.85)] backdrop-blur-xl">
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
      {/* MAKE QUIZ MODAL (CHAPTER-GROUNDED QUIZ BUILDER)                    */}
      {/* ================================================================== */}
      {quizModalOpen && bundle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Make Chapter Quiz"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quizBusy) setQuizModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-3xl border border-rose-400/35 bg-gradient-to-b from-[#1a0d33] to-[#0f0824] p-5 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-extrabold text-white">
                  Make Chapter Quiz
                </h3>
                <p className="mt-0.5 text-xs text-indigo-200/75">
                  Ch {bundle.chapter.chapterNumber}: {bundle.chapter.name} ({bundle.progress.savedSections}/7 stored sections used)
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
                      ['board_exam', `${bundle.board.shortName} Board Exam`],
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
                      {quizCount} Qs {quizCount >= 50 ? '· Auto-Shareable (50+)' : ''}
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
                    <span>Generating Quiz & Saving to My Quizzes...</span>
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
    </div>
  );
}
