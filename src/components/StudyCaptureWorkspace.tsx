import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  CloudUpload,
  Edit3,
  FileText,
  FolderOpen,
  Globe,
  GraduationCap,
  HelpCircle,
  Image as ImageIcon,
  Languages,
  Lightbulb,
  Loader2,
  PlusCircle,
  Rocket,
  Save,
  Settings,
  Sparkles,
  Target,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  QuizExamMode,
  QuizFile,
  QuizQuestion,
  SourceType,
  StudyProfileStats,
} from '../types';
import {
  QUESTION_COUNT_OPTIONS,
  STUDY_CLASSES,
  STUDY_LANGUAGES,
  STUDY_SUBJECTS,
  getChaptersForSubjectAndClass,
} from '../data/curriculumCatalog';
import { api } from '../services/api';
import { isNativeCapacitorApp } from '../firebase';
import { nativeHinataAssistant } from '../services/nativeHinataAssistant';
import { compressImageFile, extractKeyFramesFromVideoFile } from '../utils/mediaCapture';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import {
  CrimsonStudyRobotMascot,
  CrimsonTargetGraphic,
  StudyQuizLogoMark,
} from './MascotAndIcons';

interface StudyCaptureWorkspaceProps {
  initialFocusMode?: 'screen' | 'camera' | 'photos' | null;
  onConsumeInitialFocusMode?: () => void;
  onBackHome: () => void;
  onOpenSettings: () => void;
  onSolveExtractedQuiz: (transientQuiz: QuizFile) => void;
  onQuizCreatedAndSaved: (
    quiz: QuizFile,
    stats: StudyProfileStats,
    options?: { openImmediately?: boolean }
  ) => void;
}

interface UploadedMediaPayload {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  data: string;
  label: string;
}

interface ExtractionPreviewState {
  questions: QuizQuestion[];
  suggestedTitle: string;
  detectedSubject: string;
  detectedLanguage: string;
  summary: string;
  sourceLabel: string;
  sourceType: SourceType;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function StudyCaptureWorkspace({
  initialFocusMode,
  onConsumeInitialFocusMode,
  onBackHome,
  onOpenSettings,
  onSolveExtractedQuiz,
  onQuizCreatedAndSaved,
}: StudyCaptureWorkspaceProps) {
  // Hidden native inputs for Camera fallback, Gallery (photos/videos), and Files (PDF/docs)
  const cameraFileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);

  // Live Camera modal state
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Section A: Upload Photo/Video/Files & Extraction Review State
  const [extracting, setExtracting] = useState(false);
  const [extractStatusText, setExtractStatusText] = useState<string>('');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [selectedSourceLabels, setSelectedSourceLabels] = useState<string[]>([]);
  const [extractionPreview, setExtractionPreview] = useState<ExtractionPreviewState | null>(null);

  // Inline Question Editor State (inside Extracted Review Panel)
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    question: string;
    options: [string, string, string, string];
    correctIndex: number;
    explanation: string;
  } | null>(null);

  // Add to Quiz modal / inline drawer state
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [quizNameInput, setQuizNameInput] = useState('');
  const [savedQuizBanner, setSavedQuizBanner] = useState<{ id: string; title: string } | null>(
    null
  );

  // Section B: Create a Quiz State
  const [examMode, setExamMode] = useState<QuizExamMode>('normal');
  const [boardName, setBoardName] = useState<string>('Bihar Board (BSEB)');
  const [customBoardName, setCustomBoardName] = useState<string>('');
  const [subject, setSubject] = useState<string>('Science');
  const [customSubject, setCustomSubject] = useState<string>('');
  const [studentClass, setStudentClass] = useState<string>('Class 10');
  const [customClass, setCustomClass] = useState<string>('');
  const [chapter, setChapter] = useState<string>('All Chapters');
  const [customChapter, setCustomChapter] = useState<string>('');
  const [questionCountOption, setQuestionCountOption] = useState<string>('10');
  const [customQuestionCount, setCustomQuestionCount] = useState<string>('25');
  const [language, setLanguage] = useState<string>('Hindi');
  const [customLanguage, setCustomLanguage] = useState<string>('');

  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const BOARD_EXAM_OPTIONS = [
    'Bihar Board (BSEB)',
    'CBSE',
    'UP Board (UPMSP)',
    'ICSE / ISC',
    'MP Board (MPBSE)',
    'Rajasthan Board (RBSE)',
    'Jharkhand Board (JAC)',
    'Maharashtra Board',
    'NEET (NTA)',
    'JEE (NTA)',
    'Auto (NCERT)',
    'Other',
  ];

  const chapterOptions = useMemo(
    () => getChaptersForSubjectAndClass(subject, studentClass),
    [subject, studentClass]
  );

  // Automatically reset Chapter whenever Subject or Class changes so "All Chapters" is always valid
  useEffect(() => {
    setChapter('All Chapters');
    setCustomChapter('');
  }, [subject, studentClass]);

  // Honor shortcut focus from FloatingQuestionFinder if triggered
  useEffect(() => {
    if (!initialFocusMode) return;
    if (initialFocusMode === 'camera') {
      void openCameraCapture();
    } else if (initialFocusMode === 'photos') {
      galleryInputRef.current?.click();
    }
    onConsumeInitialFocusMode?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFocusMode]);

  // Clean up camera stream on unmount
  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  const stopCameraStream = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
  };

  const openCameraCapture = async () => {
    setCameraError(null);
    // In Capacitor Android APK, request CAMERA just-in-time if skipped on first launch,
    // then open the native Android camera directly so autofocus/flash work reliably.
    if (isNativeCapacitorApp()) {
      const granted = await nativeHinataAssistant.requestCameraPermission();
      if (!granted) {
        setCameraError('Camera permission is required to scan study pages. Please allow Camera access and try again.');
        return;
      }
      cameraFileInputRef.current?.click();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraFileInputRef.current?.click();
      return;
    }
    setCameraModalOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      stopCameraStream();
      setCameraModalOpen(false);
      // Graceful fallback to native Android camera picker
      cameraFileInputRef.current?.click();
    }
  };

  const closeCameraModal = () => {
    stopCameraStream();
    setCameraModalOpen(false);
    setCameraError(null);
  };

  const snapLiveCameraPhoto = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera is still initializing. Please try again in a second.');
      return;
    }
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    const base64 = dataUrl.split(',')[1] ?? '';
    closeCameraModal();

    if (!base64) return;
    const label = `Camera Photo · ${new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    await runExtractionPipeline({
      files: [{ mimeType: 'image/jpeg', data: base64, label }],
      sourceType: 'camera',
      sourceLabel: label,
      displayLabels: [label],
    });
  };

  const runExtractionPipeline = async (payload: {
    files?: UploadedMediaPayload[];
    studyText?: string;
    sourceType: SourceType;
    sourceLabel: string;
    displayLabels: string[];
  }) => {
    setExtracting(true);
    setExtractError(null);
    setSavedQuizBanner(null);
    setSaveDialogOpen(false);
    setEditingQuestionId(null);
    setSelectedSourceLabels(payload.displayLabels);
    setExtractStatusText('AI is reading your material & extracting questions in original language...');

    try {
      const res = await api.extractStudyPreview({
        files: payload.files,
        studyText: payload.studyText,
        sourceType: payload.sourceType,
        sourceLabel: payload.sourceLabel,
        questionCount: 12,
      });

      if (!res.questions || res.questions.length === 0) {
        setExtractError(
          'No clear study questions could be extracted from the uploaded material. Try a clearer photo, page, or PDF.'
        );
        return;
      }

      setExtractionPreview({
        questions: res.questions,
        suggestedTitle: res.suggestedTitle || payload.sourceLabel,
        detectedSubject: res.detectedSubject || 'General',
        detectedLanguage: res.detectedLanguage || 'auto',
        summary: res.summary || `Extracted ${res.questions.length} questions.`,
        sourceLabel: payload.sourceLabel,
        sourceType: payload.sourceType,
      });
      setQuizNameInput(res.suggestedTitle || payload.sourceLabel);
    } catch (err) {
      setExtractError(
        err instanceof Error ? err.message : 'Failed to extract questions. Please try again.'
      );
    } finally {
      setExtracting(false);
      setExtractStatusText('');
    }
  };

  const handleCameraFallbackFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setExtracting(true);
    setExtractError(null);
    setExtractStatusText('Preparing camera photo...');
    try {
      const compressed = await compressImageFile(file);
      await runExtractionPipeline({
        files: [{ mimeType: compressed.mimeType, data: compressed.data, label: file.name }],
        sourceType: 'camera',
        sourceLabel: `Camera · ${file.name}`,
        displayLabels: [file.name],
      });
    } catch (err) {
      setExtracting(false);
      setExtractError(err instanceof Error ? err.message : 'Could not process camera photo.');
    }
  };

  const handleGallerySelection = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 6);
    setExtracting(true);
    setExtractError(null);
    setExtractStatusText(`Processing ${files.length} selected photo(s)/video(s)...`);

    try {
      const mediaPayloads: UploadedMediaPayload[] = [];
      const labels: string[] = [];
      let detectedType: SourceType = 'photo';

      for (const file of files) {
        labels.push(file.name);
        const lowerName = file.name.toLowerCase();
        const isVideo =
          file.type.startsWith('video/') ||
          /\.(mp4|mov|webm|mkv|3gp|m4v)$/.test(lowerName);
        const isImage =
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/.test(lowerName) ||
          (!file.type && !isVideo);

        if (isVideo) {
          detectedType = 'video';
          setExtractStatusText(`Extracting key frames from "${file.name}"...`);
          const frames = await extractKeyFramesFromVideoFile(file, 4);
          for (const frame of frames) {
            if (mediaPayloads.length < 6) {
              mediaPayloads.push({
                mimeType: frame.mimeType,
                data: frame.data,
                label: frame.label,
              });
            }
          }
        } else if (isImage) {
          const compressed = await compressImageFile(file);
          if (mediaPayloads.length < 6) {
            mediaPayloads.push({
              mimeType: compressed.mimeType,
              data: compressed.data,
              label: compressed.label,
            });
          }
        }
      }

      if (mediaPayloads.length === 0) {
        setExtracting(false);
        setExtractError('Please choose valid image or video files.');
        return;
      }

      await runExtractionPipeline({
        files: mediaPayloads,
        sourceType: detectedType,
        sourceLabel: labels.length === 1 ? labels[0] : `${labels.length} Study Uploads`,
        displayLabels: labels,
      });
    } catch (err) {
      setExtracting(false);
      setExtractError(err instanceof Error ? err.message : 'Could not process gallery selection.');
    }
  };

  const handleDocumentFilesSelection = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 4);
    setExtracting(true);
    setExtractError(null);
    setExtractStatusText(`Reading ${files.length} document file(s)...`);

    try {
      const mediaPayloads: UploadedMediaPayload[] = [];
      const textChunks: string[] = [];
      const labels: string[] = [];

      for (const file of files) {
        labels.push(file.name);
        const lower = file.name.toLowerCase();
        const isImageDoc =
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/.test(lower);
        if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
          if (file.size > 12 * 1024 * 1024) {
            throw new Error(`"${file.name}" is larger than 12 MB. Please choose a smaller PDF.`);
          }
          const base64 = await readFileAsBase64(file);
          mediaPayloads.push({
            mimeType: 'application/pdf',
            data: base64,
            label: file.name,
          });
        } else if (isImageDoc) {
          const compressed = await compressImageFile(file);
          mediaPayloads.push({
            mimeType: compressed.mimeType,
            data: compressed.data,
            label: file.name,
          });
        } else {
          const content = await file.text();
          if (content.trim()) {
            textChunks.push(`--- ${file.name} ---\n${content.slice(0, 14000)}`);
          }
        }
      }

      if (mediaPayloads.length === 0 && textChunks.length === 0) {
        setExtracting(false);
        setExtractError('Please select a readable PDF, TXT, Markdown, or image document.');
        return;
      }

      await runExtractionPipeline({
        files: mediaPayloads.length > 0 ? mediaPayloads : undefined,
        studyText: textChunks.length > 0 ? textChunks.join('\n\n') : undefined,
        sourceType: 'notes',
        sourceLabel: labels.length === 1 ? labels[0] : `${labels.length} Study Documents`,
        displayLabels: labels,
      });
    } catch (err) {
      setExtracting(false);
      setExtractError(err instanceof Error ? err.message : 'Could not read the selected file(s).');
    }
  };

  // Review Panel: Edit & Remove Handlers
  const startEditingQuestion = (q: QuizQuestion) => {
    setEditingQuestionId(q.id);
    setEditDraft({
      question: q.question,
      options: [...q.options] as [string, string, string, string],
      correctIndex: q.correctIndex,
      explanation: q.explanation,
    });
  };

  const saveQuestionEdit = () => {
    if (!editingQuestionId || !editDraft || !extractionPreview) return;
    setExtractionPreview({
      ...extractionPreview,
      questions: extractionPreview.questions.map((q) =>
        q.id === editingQuestionId
          ? {
              ...q,
              question: editDraft.question.trim() || q.question,
              options: editDraft.options.map((opt, idx) => opt.trim() || q.options[idx]) as [
                string,
                string,
                string,
                string,
              ],
              correctIndex: editDraft.correctIndex,
              explanation: editDraft.explanation.trim() || q.explanation,
              flashcardFront: editDraft.question.trim() || q.flashcardFront,
              flashcardBack:
                editDraft.options[editDraft.correctIndex]?.trim() || q.flashcardBack,
            }
          : q
      ),
    });
    setEditingQuestionId(null);
    setEditDraft(null);
  };

  const removeExtractedQuestion = (id: string) => {
    if (!extractionPreview) return;
    const next = extractionPreview.questions.filter((q) => q.id !== id);
    if (editingQuestionId === id) {
      setEditingQuestionId(null);
      setEditDraft(null);
    }
    if (next.length === 0) {
      setExtractionPreview(null);
      setSaveDialogOpen(false);
      return;
    }
    setExtractionPreview({ ...extractionPreview, questions: next });
  };

  // Action 1: SOLVE (opens extracted questions immediately in QuizRunner without overwriting saved quizzes)
  const handleSolveExtracted = () => {
    if (!extractionPreview || extractionPreview.questions.length === 0) {
      setExtractError('Upload a photo, video, or file first so AI can extract questions to solve.');
      return;
    }
    const now = new Date().toISOString();
    const transientQuiz: QuizFile = {
      id: `solve-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: extractionPreview.suggestedTitle || 'Extracted Questions',
      subject: extractionPreview.detectedSubject || 'General',
      language: extractionPreview.detectedLanguage || 'auto',
      pinned: false,
      captureCount: 1,
      questions: extractionPreview.questions,
      attemptHistory: [],
      bestScorePercent: null,
      isCommunity: false,
      isShared: false,
      isTransientSolve: true,
      sourceSummary: `Extracted · ${extractionPreview.sourceLabel}`,
      createdAt: now,
      updatedAt: now,
    };
    onSolveExtractedQuiz(transientQuiz);
  };

  // Action 2: ADD TO QUIZ (prompts quiz name -> saves as brand-new separate quiz file in My Quizzes)
  const handleOpenAddToQuiz = () => {
    if (!extractionPreview || extractionPreview.questions.length === 0) {
      setExtractError('Upload a photo, video, or file first to extract questions before saving.');
      return;
    }
    setQuizNameInput((prev) => prev.trim() || extractionPreview.suggestedTitle || 'Extracted Quiz');
    setSaveDialogOpen(true);
  };

  const handleConfirmSaveAsNewQuiz = () => {
    if (!extractionPreview || extractionPreview.questions.length === 0) return;
    const finalTitle = quizNameInput.trim() || extractionPreview.suggestedTitle || 'Extracted Study Quiz';
    const { quiz, stats } = api.saveNewQuizWithQuestions({
      title: finalTitle,
      subject: extractionPreview.detectedSubject || 'General',
      language: extractionPreview.detectedLanguage || 'auto',
      sourceSummary: `Uploaded ${extractionPreview.sourceLabel}`,
      questions: extractionPreview.questions,
    });
    setSaveDialogOpen(false);
    setSavedQuizBanner({ id: quiz.id, title: quiz.title });
    onQuizCreatedAndSaved(quiz, stats, { openImmediately: false });
  };

  // Section B: Generate Structured AI Quiz
  const handleGenerateQuiz = async () => {
    setGenerateError(null);
    const effectiveSubject = subject === 'Other' ? customSubject.trim() : subject;
    const effectiveClass = studentClass === 'Other' ? customClass.trim() : studentClass;
    const effectiveChapter = chapter === 'Other' ? customChapter.trim() : chapter;
    const effectiveLanguage = language === 'Other' ? customLanguage.trim() : language;
    const effectiveBoard =
      examMode === 'normal'
        ? undefined
        : boardName === 'Other'
          ? customBoardName.trim()
          : boardName;
    const parsedCount =
      questionCountOption === 'Other'
        ? Number.parseInt(customQuestionCount, 10)
        : Number.parseInt(questionCountOption, 10);

    if (examMode !== 'normal' && !effectiveBoard) {
      setGenerateError('Please enter your Board or Exam name.');
      return;
    }
    if (!effectiveSubject) {
      setGenerateError('Please enter your custom Subject.');
      return;
    }
    if (!effectiveClass) {
      setGenerateError('Please enter your custom Class / Exam level.');
      return;
    }
    if (!effectiveChapter) {
      setGenerateError('Please enter your custom Chapter name.');
      return;
    }
    if (!effectiveLanguage) {
      setGenerateError('Please enter your custom Language.');
      return;
    }
    if (!Number.isFinite(parsedCount) || parsedCount < 1 || parsedCount > 100) {
      setGenerateError('Please enter a valid number of questions between 1 and 100.');
      return;
    }

    setGeneratingQuiz(true);
    try {
      const res = await api.generateStructuredQuiz({
        subject: effectiveSubject,
        studentClass: effectiveClass,
        chapter: effectiveChapter,
        questionCount: parsedCount,
        language: effectiveLanguage,
        availableChapters: chapterOptions,
        examMode,
        boardName: effectiveBoard,
      });

      if (!res.questions || res.questions.length === 0) {
        setGenerateError('AI could not generate questions for this selection. Please try again.');
        return;
      }

      const modeSummaryTag =
        examMode === 'board_prediction'
          ? `${effectiveBoard || 'Board'} VVI Predictor`
          : examMode === 'pyq_official'
            ? `${effectiveBoard || 'Board'} Official PYQ`
            : 'AI Quiz';

      const { quiz, stats } = api.saveNewQuizWithQuestions({
        title: res.suggestedTitle,
        subject: res.detectedSubject || effectiveSubject,
        language: res.detectedLanguage || effectiveLanguage,
        sourceSummary: `${modeSummaryTag} · ${effectiveClass} · ${effectiveSubject} · ${effectiveChapter} · ${effectiveLanguage}`,
        questions: res.questions,
      });

      onQuizCreatedAndSaved(quiz, stats, { openImmediately: true });
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Failed to generate quiz. Please try again.'
      );
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const hasExtractedQuestions = Boolean(
    extractionPreview && extractionPreview.questions.length > 0
  );

  return (
    <div className="study-crimson-canvas min-h-full w-full pb-28 text-white">
      {/* Hidden File Inputs */}
      <input
        ref={cameraFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleCameraFallbackFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleGallerySelection(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        accept=".pdf,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv,image/*,*/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleDocumentFilesSelection(e.target.files);
          e.target.value = '';
        }}
      />

      {/* ANDROID-NATIVE TOP HEADER BAR (Matches Reference Design) */}
      <header className="sticky top-0 z-30 border-b border-rose-500/20 bg-[#07020a]/90 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBackHome}
              aria-label="Back to Home"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-500/35 bg-rose-950/60 text-white transition hover:border-rose-400 hover:bg-rose-900/70 active:scale-95"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2.5">
              <StudyQuizLogoMark className="h-9 w-9 shrink-0 rounded-xl ring-1 ring-rose-500/35" />
              <div className="min-w-0 leading-tight">
                <p className="truncate font-display text-lg font-bold tracking-tight text-white">
                  StudyQuiz{' '}
                  <span className="text-rose-500 drop-shadow-[0_0_10px_rgba(255,30,86,0.75)]">
                    AI
                  </span>
                </p>
                <p className="truncate text-[11px] font-medium text-rose-200/70">
                  Study Smart · Score High
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open Settings"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-500/30 bg-rose-950/50 text-rose-100 transition hover:border-rose-400 hover:text-white active:scale-95"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* MAIN VERTICAL SCROLL CONTAINER */}
      <div className="mx-auto max-w-2xl space-y-5 px-4 pt-4">
        {/* HERO BANNER — Choose How You Want to Study! */}
        <section
          aria-label="Study mode hero"
          className="study-crimson-hero relative overflow-hidden rounded-3xl px-5 py-4"
        >
          <div
            className="pointer-events-none absolute -top-10 -right-10 h-40 w-40 rounded-full bg-rose-500/35 blur-3xl"
            aria-hidden="true"
          />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-[23px] leading-[1.15] font-bold tracking-tight text-white sm:text-3xl">
                Choose How You
                <br />
                Want to{' '}
                <span className="bg-gradient-to-r from-amber-300 via-yellow-300 to-amber-400 bg-clip-text italic text-transparent drop-shadow-[0_0_14px_rgba(251,191,36,0.5)]">
                  Study!
                </span>
              </h1>
              <svg
                viewBox="0 0 180 14"
                fill="none"
                className="mt-1 h-3 w-40"
                aria-hidden="true"
              >
                <path
                  d="M4 11C58 2 126 1 174 5"
                  stroke="url(#crimson-hero-swoosh)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                <defs>
                  <linearGradient
                    id="crimson-hero-swoosh"
                    x1="4"
                    y1="7"
                    x2="174"
                    y2="7"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.25" />
                    <stop offset="50%" stopColor="#FDE047" />
                    <stop offset="100%" stopColor="#FB7185" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <CrimsonStudyRobotMascot className="h-28 w-28 shrink-0 sm:h-34 sm:w-34" />
          </div>
        </section>

        {/* SECTION A: UPLOAD PHOTO / VIDEO / FILES */}
        <section aria-label="Upload Photo or Video" className="study-crimson-card overflow-hidden rounded-3xl">
          {/* Card Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/20 bg-gradient-to-r from-rose-950/80 via-[#380614]/70 to-transparent px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-red-700 text-white shadow-[0_0_18px_rgba(255,30,86,0.65)]">
                <CloudUpload className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="font-display text-lg font-bold text-white">Upload Photo/Video</h2>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/45 bg-rose-950/85 px-2.5 py-1 text-[11px] font-semibold text-rose-100">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span>AI Extracts Questions</span>
            </span>
          </div>

          <div className="space-y-4 p-4">
            <p className="text-xs leading-relaxed text-rose-100/80 sm:text-sm">
              Upload any question from photo, video, or PDF document and let AI extract it in the
              exact original language.
            </p>

            {/* 3-COLUMN UPLOAD PICKER GRID: Camera | Gallery | Files */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
              <button
                type="button"
                disabled={extracting}
                onClick={() => void openCameraCapture()}
                className="study-crimson-tile group flex flex-col items-center justify-center gap-2 rounded-2xl px-2 py-4 text-center transition active:scale-[0.97] disabled:opacity-50"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-600/35 to-red-900/50 text-rose-300 shadow-[0_0_18px_rgba(255,30,86,0.35)] transition-transform group-hover:scale-105">
                  <Camera className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="text-xs font-bold text-white sm:text-sm">Camera</span>
              </button>

              <button
                type="button"
                disabled={extracting}
                onClick={() => galleryInputRef.current?.click()}
                className="study-crimson-tile group flex flex-col items-center justify-center gap-2 rounded-2xl px-2 py-4 text-center transition active:scale-[0.97] disabled:opacity-50"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-600/35 to-red-900/50 text-rose-300 shadow-[0_0_18px_rgba(255,30,86,0.35)] transition-transform group-hover:scale-105">
                  <ImageIcon className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="text-xs font-bold text-white sm:text-sm">Gallery</span>
              </button>

              <button
                type="button"
                disabled={extracting}
                onClick={() => filesInputRef.current?.click()}
                className="study-crimson-tile group flex flex-col items-center justify-center gap-2 rounded-2xl px-2 py-4 text-center transition active:scale-[0.97] disabled:opacity-50"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-600/35 to-red-900/50 text-rose-300 shadow-[0_0_18px_rgba(255,30,86,0.35)] transition-transform group-hover:scale-105">
                  <FolderOpen className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="text-xs font-bold text-white sm:text-sm">Files</span>
              </button>
            </div>

            {/* Extraction Loading State */}
            {extracting && (
              <div className="flex items-center gap-3 rounded-2xl border border-rose-400/45 bg-rose-950/70 px-3.5 py-3 text-xs text-rose-100">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-rose-400" />
                <div className="min-w-0">
                  <p className="font-semibold text-white">{extractStatusText}</p>
                  {selectedSourceLabels.length > 0 && (
                    <p className="mt-0.5 truncate text-[11px] text-rose-200/75">
                      Source: {selectedSourceLabels.join(', ')}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Extraction Error */}
            {extractError && (
              <div className="flex items-start gap-2 rounded-2xl border border-rose-500/50 bg-rose-950/80 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{extractError}</span>
              </div>
            )}

            {/* Saved Separate Quiz File Confirmation Banner */}
            {savedQuizBanner && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-950/60 px-3.5 py-2.5 text-xs text-emerald-100">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    Saved <strong>{savedQuizBanner.title}</strong> as a separate quiz file in My
                    Quizzes!
                  </span>
                </div>
              </div>
            )}

            {/* EXTRACTED QUESTIONS REVIEW & EDIT SCREEN */}
            {hasExtractedQuestions && extractionPreview && (
              <div className="space-y-3 rounded-2xl border border-rose-500/35 bg-[#120309]/90 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/20 pb-2.5">
                  <div>
                    <p className="text-xs font-bold text-white">
                      Review Extracted Questions ({extractionPreview.questions.length})
                    </p>
                    <p className="mt-0.5 text-[11px] text-rose-200/75">
                      {extractionPreview.detectedSubject} · Language:{' '}
                      {extractionPreview.detectedLanguage} · Tap edit or remove before solving or
                      saving
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExtractionPreview(null);
                      setEditingQuestionId(null);
                      setSaveDialogOpen(false);
                      setSavedQuizBanner(null);
                    }}
                    className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/40"
                  >
                    Clear
                  </button>
                </div>

                <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                  {extractionPreview.questions.map((q, idx) => {
                    const isEditing = editingQuestionId === q.id && editDraft;
                    return (
                      <div
                        key={q.id}
                        className="rounded-xl border border-rose-500/25 bg-[#1d050e]/90 p-3 text-xs"
                      >
                        {isEditing && editDraft ? (
                          <div className="space-y-2">
                            <label className="block text-[11px] font-semibold text-rose-200">
                              Question {idx + 1}
                            </label>
                            <textarea
                              rows={2}
                              value={editDraft.question}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, question: e.target.value })
                              }
                              className="w-full rounded-lg border border-rose-400/40 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-rose-400 focus:outline-none"
                            />
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {editDraft.options.map((opt, oIdx) => (
                                <div key={oIdx} className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditDraft({ ...editDraft, correctIndex: oIdx })
                                    }
                                    title="Mark as correct option"
                                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold ${
                                      editDraft.correctIndex === oIdx
                                        ? 'bg-emerald-600 text-white'
                                        : 'border border-rose-500/35 bg-black/40 text-rose-200'
                                    }`}
                                  >
                                    {String.fromCharCode(65 + oIdx)}
                                  </button>
                                  <input
                                    type="text"
                                    value={opt}
                                    onChange={(e) => {
                                      const nextOpts = [...editDraft.options] as [
                                        string,
                                        string,
                                        string,
                                        string,
                                      ];
                                      nextOpts[oIdx] = e.target.value;
                                      setEditDraft({ ...editDraft, options: nextOpts });
                                    }}
                                    className="min-w-0 flex-1 rounded-lg border border-rose-500/30 bg-black/50 px-2 py-1 text-xs text-white focus:border-rose-400 focus:outline-none"
                                  />
                                </div>
                              ))}
                            </div>
                            <input
                              type="text"
                              value={editDraft.explanation}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, explanation: e.target.value })
                              }
                              placeholder="Explanation"
                              className="w-full rounded-lg border border-rose-500/30 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-rose-400 focus:outline-none"
                            />
                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingQuestionId(null);
                                  setEditDraft(null);
                                }}
                                className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={saveQuestionEdit}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Save</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-devanagari font-semibold leading-snug text-white">
                                <span className="mr-1.5 font-mono text-rose-400">Q{idx + 1}.</span>
                                {formatMathAndChemistry(q.question)}
                              </p>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditingQuestion(q)}
                                  aria-label={`Edit question ${idx + 1}`}
                                  className="rounded-lg p-1.5 text-rose-200/80 hover:bg-rose-900/50 hover:text-white"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeExtractedQuestion(q.id)}
                                  aria-label={`Remove question ${idx + 1}`}
                                  className="rounded-lg p-1.5 text-rose-300/80 hover:bg-rose-900/60 hover:text-rose-200"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                              {q.options.map((opt, oIdx) => (
                                <div
                                  key={oIdx}
                                  className={`font-devanagari rounded-lg px-2 py-1 text-[11px] ${
                                    oIdx === q.correctIndex
                                      ? 'border border-emerald-500/40 bg-emerald-500/15 font-semibold text-emerald-200'
                                      : 'bg-black/30 text-rose-100/75'
                                  }`}
                                >
                                  {String.fromCharCode(65 + oIdx)}. {formatMathAndChemistry(opt)}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* INLINE QUIZ NAME DRAWER FOR "ADD TO QUIZ" */}
            {saveDialogOpen && hasExtractedQuestions && (
              <div className="space-y-2.5 rounded-2xl border border-purple-400/45 bg-purple-950/60 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="new-extracted-quiz-name"
                    className="text-xs font-bold text-purple-100"
                  >
                    Name Your New Quiz File
                  </label>
                  <button
                    type="button"
                    onClick={() => setSaveDialogOpen(false)}
                    aria-label="Close save quiz name input"
                    className="rounded-lg p-1 text-purple-200 hover:bg-purple-900/60"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <input
                  id="new-extracted-quiz-name"
                  type="text"
                  value={quizNameInput}
                  onChange={(e) => setQuizNameInput(e.target.value)}
                  placeholder="e.g., Physics Ch 10 Important Questions"
                  className="w-full rounded-xl border border-purple-400/40 bg-black/55 px-3 py-2 text-sm text-white placeholder:text-purple-200/45 focus:border-purple-300 focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-purple-200/80">
                    Saves as a separate quiz file in My Quizzes (never overwrites existing quizzes).
                  </p>
                  <button
                    type="button"
                    onClick={handleConfirmSaveAsNewQuiz}
                    className="study-purple-btn inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white transition active:scale-95"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>Save Quiz</span>
                  </button>
                </div>
              </div>
            )}

            {/* AFTER EXTRACTION ACTION PANEL: SOLVE & ADD TO QUIZ (Matches Reference Design) */}
            <div className="rounded-2xl border border-rose-500/25 bg-[#19040b]/85 p-3">
              <p className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-rose-100/90">
                <Lightbulb className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>
                  {hasExtractedQuestions
                    ? `${extractionPreview?.questions.length} extracted questions ready — choose an action:`
                    : 'After extraction, you can:'}
                </span>
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={extracting || !hasExtractedQuestions}
                  onClick={handleSolveExtracted}
                  className="study-crimson-btn flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Solve</span>
                </button>

                <button
                  type="button"
                  disabled={extracting || !hasExtractedQuestions}
                  onClick={handleOpenAddToQuiz}
                  className="study-purple-btn flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Add to Quiz</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION B: CREATE A QUIZ (AI-Powered Subject + Class + Chapter + Count) */}
        <section aria-label="Create a Quiz" className="study-crimson-card overflow-hidden rounded-3xl">
          <div className="relative flex items-start justify-between gap-2 border-b border-rose-500/20 bg-gradient-to-r from-rose-950/80 via-[#380614]/70 to-transparent px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-red-700 text-white shadow-[0_0_18px_rgba(255,30,86,0.65)]">
                  <Wand2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="font-display text-lg font-bold text-white">Create a Quiz</h2>
              </div>
              <p className="mt-2 max-w-xs text-xs leading-relaxed text-rose-100/80 sm:text-sm">
                Generate a quiz with your preferred subject, class, chapter and language.
              </p>
            </div>
            <CrimsonTargetGraphic className="-mt-1 h-16 w-16 shrink-0" />
          </div>

          <div className="space-y-2.5 p-4">
            {/* 0. QUIZ MODE SELECTOR: Standard | Board Predictor (VVI) | Official PYQ */}
            <div className="study-crimson-row rounded-2xl p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-rose-100 uppercase">
                  <Target className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>Quiz Intelligence Mode</span>
                </span>
                {examMode !== 'normal' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                    <Globe className="h-3 w-3" aria-hidden="true" />
                    <span>Live Web Trends</span>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  {
                    id: 'normal' as QuizExamMode,
                    label: 'Standard',
                    sub: 'Full Syllabus',
                  },
                  {
                    id: 'board_prediction' as QuizExamMode,
                    label: 'VVI Predictor',
                    sub: 'Board Model',
                  },
                  {
                    id: 'pyq_official' as QuizExamMode,
                    label: 'Official PYQ',
                    sub: 'Past Papers',
                  },
                ].map((tab) => {
                  const active = examMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setExamMode(tab.id)}
                      className={`rounded-xl px-2 py-2 text-center transition active:scale-[0.98] ${
                        active
                          ? 'border border-purple-400/75 bg-gradient-to-br from-purple-600 via-fuchsia-600 to-rose-600 text-white shadow-[0_0_16px_rgba(168,85,247,0.45)]'
                          : 'border border-rose-500/20 bg-black/35 text-rose-100/80 hover:border-rose-400/45 hover:text-white'
                      }`}
                    >
                      <p className="text-xs font-bold leading-tight">{tab.label}</p>
                      <p className="mt-0.5 text-[10px] opacity-80">{tab.sub}</p>
                    </button>
                  );
                })}
              </div>
              {examMode !== 'normal' && (
                <p className="mt-2 px-1 text-[11px] leading-snug text-rose-100/75">
                  {examMode === 'board_prediction'
                    ? 'Researches official board blueprints & 5-year PYQ repeat trends to predict fresh VVI questions (never repeats your saved quiz questions).'
                    : 'Builds authentic exam-level MCQs aligned with official board Previous Year Questions & official sample papers.'}
                </p>
              )}
            </div>

            {/* CONDITIONAL TARGET BOARD / EXAM SELECTOR (Visible for VVI Predictor & Official PYQ) */}
            {examMode !== 'normal' && (
              <div className="study-crimson-row rounded-2xl border border-purple-400/35 px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="study-board-select"
                    className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                  >
                    <Award className="h-4 w-4 text-amber-300" aria-hidden="true" />
                    <span>Target Board / Exam</span>
                  </label>

                  <div className="relative min-w-0 flex-1 max-w-[56%]">
                    <select
                      id="study-board-select"
                      value={boardName}
                      onChange={(e) => setBoardName(e.target.value)}
                      className="w-full appearance-none bg-transparent py-1 pr-6 text-right text-xs font-semibold text-amber-200 focus:outline-none sm:text-sm"
                    >
                      {BOARD_EXAM_OPTIONS.map((b) => (
                        <option key={b} value={b} className="bg-[#18040c] text-white">
                          {b}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-amber-300"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {boardName === 'Other' && (
                  <input
                    type="text"
                    value={customBoardName}
                    onChange={(e) => setCustomBoardName(e.target.value)}
                    placeholder="Enter Board / Exam (e.g., West Bengal Board, BPSC, CUET)"
                    className="mt-2 w-full rounded-xl border border-purple-400/40 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-purple-300 focus:outline-none"
                  />
                )}
              </div>
            )}

            {/* 1. SELECT SUBJECT */}
            <div className="study-crimson-row rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="study-subject-select"
                  className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                >
                  <BookOpen className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <span>Select Subject</span>
                </label>

                <div className="relative min-w-0 flex-1 max-w-[56%]">
                  <select
                    id="study-subject-select"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full appearance-none bg-transparent py-1 pr-6 text-right text-xs font-semibold text-rose-100 focus:outline-none sm:text-sm"
                  >
                    {STUDY_SUBJECTS.map((s) => (
                      <option key={s} value={s} className="bg-[#18040c] text-white">
                        {s}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-rose-300"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {subject === 'Other' && (
                <input
                  type="text"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  placeholder="Enter custom subject (e.g., Economics, Sanskrit, Reasoning)"
                  className="mt-2 w-full rounded-xl border border-rose-400/35 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-rose-400 focus:outline-none"
                />
              )}
            </div>

            {/* 2. SELECT CLASS */}
            <div className="study-crimson-row rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="study-class-select"
                  className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                >
                  <GraduationCap className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <span>Select Class</span>
                </label>

                <div className="relative min-w-0 flex-1 max-w-[56%]">
                  <select
                    id="study-class-select"
                    value={studentClass}
                    onChange={(e) => setStudentClass(e.target.value)}
                    className="w-full appearance-none bg-transparent py-1 pr-6 text-right text-xs font-semibold text-rose-100 focus:outline-none sm:text-sm"
                  >
                    {STUDY_CLASSES.map((c) => (
                      <option key={c} value={c} className="bg-[#18040c] text-white">
                        {c}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-rose-300"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {studentClass === 'Other' && (
                <input
                  type="text"
                  value={customClass}
                  onChange={(e) => setCustomClass(e.target.value)}
                  placeholder="Enter custom class or exam (e.g., NEET, JEE, SSC, B.Sc)"
                  className="mt-2 w-full rounded-xl border border-rose-400/35 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-rose-400 focus:outline-none"
                />
              )}
            </div>

            {/* 3. SELECT CHAPTER (Dynamic by Subject & Class, "All Chapters" always first) */}
            <div className="study-crimson-row rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="study-chapter-select"
                  className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                >
                  <FileText className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <span>Select Chapter</span>
                </label>

                <div className="relative min-w-0 flex-1 max-w-[58%]">
                  <select
                    id="study-chapter-select"
                    value={chapter}
                    onChange={(e) => setChapter(e.target.value)}
                    className="w-full appearance-none truncate bg-transparent py-1 pr-6 text-right text-xs font-semibold text-rose-100 focus:outline-none sm:text-sm"
                  >
                    {chapterOptions.map((ch) => (
                      <option key={ch} value={ch} className="bg-[#18040c] text-white">
                        {ch}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-rose-300"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {chapter === 'Other' && (
                <input
                  type="text"
                  value={customChapter}
                  onChange={(e) => setCustomChapter(e.target.value)}
                  placeholder="Enter custom chapter or topic name"
                  className="mt-2 w-full rounded-xl border border-rose-400/35 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-rose-400 focus:outline-none"
                />
              )}
            </div>

            {/* 4. NO. OF QUESTIONS */}
            <div className="study-crimson-row rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="study-qcount-select"
                  className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                >
                  <HelpCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <span>No. of Questions</span>
                </label>

                <div className="relative min-w-0 flex-1 max-w-[56%]">
                  <select
                    id="study-qcount-select"
                    value={questionCountOption}
                    onChange={(e) => setQuestionCountOption(e.target.value)}
                    className="w-full appearance-none bg-transparent py-1 pr-6 text-right text-xs font-semibold text-rose-100 focus:outline-none sm:text-sm"
                  >
                    {QUESTION_COUNT_OPTIONS.map((opt) => (
                      <option key={opt} value={opt} className="bg-[#18040c] text-white">
                        {opt === 'Other' ? 'Other' : `${opt} Questions`}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-rose-300"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {questionCountOption === 'Other' && (
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={customQuestionCount}
                  onChange={(e) => setCustomQuestionCount(e.target.value)}
                  placeholder="Enter number of questions (1 – 100)"
                  className="mt-2 w-full rounded-xl border border-rose-400/35 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-rose-400 focus:outline-none"
                />
              )}
            </div>

            {/* 5. SELECT LANGUAGE (Default: Hindi) */}
            <div className="study-crimson-row rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="study-language-select"
                  className="flex shrink-0 items-center gap-2.5 text-xs font-semibold text-white sm:text-sm"
                >
                  <Languages className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <span>Select Language</span>
                </label>

                <div className="relative min-w-0 flex-1 max-w-[56%]">
                  <select
                    id="study-language-select"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full appearance-none bg-transparent py-1 pr-6 text-right text-xs font-semibold text-rose-100 focus:outline-none sm:text-sm"
                  >
                    {STUDY_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang} className="bg-[#18040c] text-white">
                        {lang}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-0 h-4 w-4 -translate-y-1/2 text-rose-300"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {language === 'Other' && (
                <input
                  type="text"
                  value={customLanguage}
                  onChange={(e) => setCustomLanguage(e.target.value)}
                  placeholder="Enter custom language (e.g., Bhojpuri, Nepali, Kannada, French)"
                  className="mt-2 w-full rounded-xl border border-rose-400/35 bg-black/50 px-3 py-2 text-xs text-white placeholder:text-rose-200/45 focus:border-rose-400 focus:outline-none"
                />
              )}
            </div>

            {generateError && (
              <div className="flex items-start gap-2 rounded-2xl border border-rose-500/50 bg-rose-950/80 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{generateError}</span>
              </div>
            )}

            {/* PRIMARY CTA: GENERATE QUIZ -> */}
            <button
              type="button"
              disabled={generatingQuiz}
              onClick={() => void handleGenerateQuiz()}
              className="study-crimson-btn mt-2 flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-full px-6 py-3.5 font-display text-base font-bold text-white transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {generatingQuiz ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>
                    {examMode === 'board_prediction'
                      ? 'Researching Board Trends & Predicting VVI...'
                      : examMode === 'pyq_official'
                        ? 'Fetching Official PYQ Patterns...'
                        : 'Generating AI Quiz...'}
                  </span>
                </>
              ) : (
                <>
                  <Rocket className="h-5 w-5" aria-hidden="true" />
                  <span>
                    {examMode === 'board_prediction'
                      ? 'Predict & Generate VVI Quiz'
                      : examMode === 'pyq_official'
                        ? 'Generate Official PYQ Quiz'
                        : 'Generate Quiz'}
                  </span>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* LIVE CAMERA CAPTURE MODAL */}
      {cameraModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Capture study question photo"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        >
          <div className="study-crimson-card w-full max-w-md overflow-hidden rounded-3xl">
            <div className="flex items-center justify-between border-b border-rose-500/25 px-4 py-3">
              <p className="font-display text-sm font-bold text-white">Capture Question Photo</p>
              <button
                type="button"
                onClick={closeCameraModal}
                aria-label="Close camera"
                className="rounded-full p-1.5 text-rose-200 hover:bg-rose-900/50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative aspect-[3/4] w-full bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
            </div>

            {cameraError && (
              <p className="px-4 pt-2 text-xs text-rose-300">{cameraError}</p>
            )}

            <div className="flex items-center justify-between gap-3 p-4">
              <button
                type="button"
                onClick={() => {
                  closeCameraModal();
                  cameraFileInputRef.current?.click();
                }}
                className="rounded-full border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-xs font-semibold text-rose-100"
              >
                Use Device Camera
              </button>
              <button
                type="button"
                onClick={() => void snapLiveCameraPhoto()}
                className="study-crimson-btn inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold text-white"
              >
                <Camera className="h-4 w-4" />
                <span>Capture &amp; Extract</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
