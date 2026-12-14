export type ImportanceLevel = 'high' | 'medium';
export type LanguageMode = 'auto' | 'hindi' | 'english' | string;
export type SourceType = 'screen' | 'video' | 'photo' | 'camera' | 'notes';
export type ReviewRating = 'again' | 'good' | 'easy';
export type QuestionFilter = 'all' | 'important' | 'weak' | 'unanswered' | 'bookmarked';
export type WorkspaceTab =
  | 'home'
  | 'subjects'
  | 'quizzes'
  | 'capture'
  | 'video'
  | 'quiz'
  | 'chat'
  | 'flashcards'
  | 'weak'
  | 'analytics'
  | 'settings';

export type CbtQuestionStatus =
  | 'not_visited'
  | 'not_answered'
  | 'answered'
  | 'marked'
  | 'answered_marked';

export interface SpacedRepetitionState {
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  nextReviewAt: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  hint: string;
  importance: ImportanceLevel;
  isImportantFlashcard?: boolean;
  importanceReason?: string;
  conceptTag: string;
  sourceLabel: string;
  sourceType: SourceType;
  flashcardFront: string;
  flashcardBack: string;
  bookmarked: boolean;
  attempts: number;
  wrongCount: number;
  skippedCount?: number;
  lastAnsweredCorrect: boolean | null;
  spacedRepetition: SpacedRepetitionState;
  createdAt: string;
}

export interface TopicAttemptBreakdown {
  topic: string;
  subject: string;
  correct: number;
  wrong: number;
  skipped: number;
  total: number;
}

export interface QuizAttemptSummary {
  id: string;
  mode: 'practice' | 'exam';
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  totalCount: number;
  scorePercent: number;
  accuracyPercent: number;
  durationSeconds: number;
  completedAt: string;
  topicBreakdown?: TopicAttemptBreakdown[];
}

export interface QuizFile {
  id: string;
  title: string;
  subject: string;
  language: LanguageMode;
  pinned: boolean;
  captureCount: number;
  questions: QuizQuestion[];
  attemptHistory: QuizAttemptSummary[];
  bestScorePercent: number | null;
  authorName?: string;
  isCommunity?: boolean;
  isShared?: boolean;
  sharedAt?: string | null;
  contentFingerprint?: string;
  isWeakPractice?: boolean;
  isTransientSolve?: boolean;
  sourceSummary?: string;
  createdAt: string;
  updatedAt: string;
}

export type ExamPresetId = 'practice' | 'board' | 'ssc' | 'neet_jee' | 'custom';

export interface ExamMarkingScheme {
  presetId: ExamPresetId;
  label: string;
  correctMarks: number;
  negativeMarks: number;
  timerMode: 'timed' | 'untimed';
  durationMinutes: number;
  instantFeedback?: boolean;
}

export type { ChallengeLeaderboardEntry, ChallengeReleaseInfo } from './types/challenge';
import type { ChallengeLeaderboardEntry } from './types/challenge';

export interface FriendChallenge {
  code: string;
  challengerName: string;
  challengerScore?: {
    score: number;
    maxScore: number;
    scorePercent: number;
    accuracyPercent: number;
    durationSeconds: number;
  } | null;
  markingScheme: ExamMarkingScheme;
  quiz: QuizFile;
  leaderboard: ChallengeLeaderboardEntry[];
  createdAt: string;
}

export type ModelPoolId =
  | 'vision_quiz'
  | 'text_high_quota'
  | 'live_unlimited'
  | 'embeddings'
  | 'tts_audio';

export interface CustomAiModelEntry {
  id: string;
  label: string;
  pool: ModelPoolId;
  quotaLabel?: string;
  enabled: boolean;
}

export interface AiRouterSettings {
  disabledPools: ModelPoolId[];
  disabledModelIds: string[];
  customModels: CustomAiModelEntry[];
}

export interface AiModelRuntimeInfo {
  id: string;
  label: string;
  pool: ModelPoolId;
  quotaLabel: string;
  role: string;
  enabled: boolean;
  isCustom: boolean;
  cooldownRemainingSec: number;
  lastError?: string | null;
}

export interface AiPoolRuntimeInfo {
  id: ModelPoolId;
  name: string;
  description: string;
  enabled: boolean;
  models: AiModelRuntimeInfo[];
}

export interface AppSettings {
  theme: 'dark' | 'light';
  aiModel: string;
  questionsPerCapture: number;
  captureIntervalSec: number;
  cameraAutoScanIntervalSec: number;
  autoDetectChangesOnly: boolean;
  orbIdleTimeoutSec: number;
  orbIdleOpacity: number;
  orbSize: 'sm' | 'md' | 'lg';
  orbGlowEnabled: boolean;
  notificationsEnabled: boolean;
  autoShareQuizzes: boolean;
  aiRouter?: AiRouterSettings;
}

export interface StudyProfileStats {
  userName: string | null;
  studentClass: string | null;
  studentBoard?: string | null;
  streakDays: number;
  totalQuizzes: number;
  myQuizzesCount: number;
  othersQuizzesCount: number;
  totalQuestions: number;
  weakQuestionsCount: number;
  dueForReviewCount: number;
  developerEmail: string;
}

export interface ExtractionQueueItem {
  id: string;
  label: string;
  sourceType: SourceType;
  status: 'queued' | 'analyzing' | 'done' | 'error';
  addedCount?: number;
  modelUsed?: string;
  modelLabel?: string;
  errorMessage?: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  quizId?: string;
  actionTab?: WorkspaceTab;
  isUpdateAlert?: boolean;
  category?: 'quiz' | 'update' | 'community' | 'revision' | 'account';
}

export interface AdminStatusResponse {
  configuredViaEnv: boolean;
  setupRequired: boolean;
  authenticated: boolean;
  developerEmail: string;
  stats: {
    quizFilesCount: number;
    questionsCount: number;
    attemptsCount: number;
    dbSizeBytes: number;
    lastUpdatedAt: string;
  } | null;
}

export type QuizExamMode = 'normal' | 'board_prediction' | 'pyq_official';

export interface VerifiedWebSource {
  title: string;
  url: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  chatTitle?: string;
  imagePreviews?: string[];
  createdQuiz?: QuizFile | null;
  sources?: VerifiedWebSource[];
  webGrounded?: boolean;
  modelUsed?: string;
  modelLabel?: string;
  isError?: boolean;
  timestamp: string;
}

export interface AiChatSession {
  id: string;
  title: string;
  aiTitle?: string;
  messages: AiChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export type VideoStudyAction =
  | 'make_quiz'
  | 'explain'
  | 'important_questions'
  | 'important_quiz'
  | 'summarize';

export interface VideoImportantQuestionItem {
  id: string;
  question: string;
  answer: string;
  reason: string;
  conceptTag: string;
  timestamp?: string;
}

export type VideoQuestionCountMode =
  | '10'
  | '20'
  | '50'
  | '70'
  | '100'
  | 'max'
  | 'all_from_video'
  | 'other';

export interface VideoQuizPart {
  partNumber: number;
  totalParts: number;
  title: string;
  questions: QuizQuestion[];
}

export interface VideoCachedMaterialPayload {
  videoTitle?: string;
  detectedSubject?: string;
  detectedLanguage?: string;
  durationSeconds?: number | null;
  summary?: string;
  topicsCovered?: string[];
  extractedMaterial: string;
}

export interface VideoStudyAnalysisResult {
  action: VideoStudyAction;
  videoUrl: string;
  videoId?: string | null;
  sourceKind: 'youtube_native' | 'web_url_context';
  videoTitle: string;
  durationSeconds?: number | null;
  segmentsProcessed?: number;
  totalSegments?: number;
  detectedSubject: string;
  detectedLanguage: string;
  suggestedTitle: string;
  summary: string;
  topicsCovered: string[];
  extractedMaterial?: string;
  fromCloudCache?: 'instant' | 'material_ai';
  markdownContent?: string;
  importantQuestions?: VideoImportantQuestionItem[];
  questions?: QuizQuestion[];
  quizParts?: VideoQuizPart[];
  modelUsed: string;
  modelLabel: string;
}

// ============================================================================
// SUBJECTS & AI LEARNING SYSTEM TYPES
// ============================================================================

export type BoardId = 'cbse' | 'bseb' | 'icse' | 'other';

export interface BoardDefinition {
  id: BoardId;
  name: string;
  shortName: string;
  description: string;
  defaultLanguage: string;
  officialSources: string[];
}

export interface ClassDefinition {
  id: string;
  label: string;
  shortLabel: string;
  phase: 'A' | 'B' | 'C';
  fullSupport: boolean;
}

export type LearningSectionType =
  | 'full_explanation'
  | 'key_points'
  | 'main_topic'
  | 'important_questions'
  | 'predicted_questions'
  | 'less_important_recognisable'
  | 'short_notes_quick_revision';

export type SubjectsModelTaskRole =
  | 'MODEL_A_RESEARCH_SYLLABUS'
  | 'MODEL_B_EDUCATIONAL_CONTENT'
  | 'MODEL_C_STRUCTURED_EXTRACTION'
  | 'MODEL_D_QUESTION_GENERATION'
  | 'MODEL_E_INDEPENDENT_VERIFICATION';

export interface LearningSectionMeta {
  type: LearningSectionType;
  order: number;
  title: string;
  shortTitle: string;
  subtitle: string;
  pdfFileName: string;
  modelTaskRole: SubjectsModelTaskRole;
  accent: 'blue' | 'amber' | 'purple' | 'rose' | 'cyan' | 'violet' | 'emerald';
}

export type SectionGenerationStatus =
  | 'NOT_GENERATED'
  | 'QUEUED'
  | 'GENERATING'
  | 'SAVED'
  | 'VERIFYING'
  | 'VERIFIED'
  | 'NEEDS_REVIEW'
  | 'FAILED';

export type SectionVerificationStatus = 'pending' | 'verified' | 'needs_review' | 'failed';

export interface SectionVerificationReport {
  passed: boolean;
  coverageScore: number; // 0..100
  summary: string;
  issues: string[];
  missingConcepts: string[];
  verifierModelId: string;
  verifierModelLabel: string;
  verifiedAt: string;
}

export interface ChapterSectionVersion {
  version: number;
  content: string;
  modelUsed: string;
  modelLabel: string;
  status: SectionGenerationStatus;
  savedAt: string;
}

export interface ChapterSectionRecord {
  id: string;
  classId: string;
  classLabel: string;
  boardId: BoardId;
  subjectId: string;
  partId: string | null;
  chapterId: string;
  sectionType: LearningSectionType;
  content: string;
  sourceReferences: string[];
  sourceLimitationNote?: string | null;
  modelUsed: string;
  modelLabel: string;
  modelTaskRole: SubjectsModelTaskRole;
  status: SectionGenerationStatus;
  verificationStatus: SectionVerificationStatus;
  verificationReport?: SectionVerificationReport | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  schemaVersion?: number;
  versionHistory?: ChapterSectionVersion[];
}

export interface ChapterSyllabusBrief {
  chapterKey: string;
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId: string | null;
  chapterId: string;
  chapterName: string;
  learningObjectives: string[];
  syllabusTopics: string[];
  examWeightageNotes: string;
  verifiedSources: string[];
  sourceScopeNote: string;
  modelUsed: string;
  modelLabel: string;
  createdAt: string;
  updatedAt: string;
}

export interface SyllabusChapterDefinition {
  id: string;
  chapterNumber: number;
  name: string;
  hindiName?: string;
  sectionLabel?: string;
  textbookReference: string;
  syllabusTopics: string[];
}

export interface SubjectPartDefinition {
  id: string;
  name: string;
  displayName: string;
  icon: string;
  accent: string;
  description: string;
  chapters: SyllabusChapterDefinition[];
}

export interface SubjectDefinition {
  id: string;
  name: string;
  displayName: string;
  icon: string;
  accent: string;
  description: string;
  hasParts: boolean;
  parts?: SubjectPartDefinition[];
  chapters?: SyllabusChapterDefinition[];
}

export interface ChapterProgressSummary {
  chapterKey: string;
  totalSections: number;
  savedSections: number;
  verifiedSections: number;
  failedSections: number;
  generatingSections: number;
  completionPercent: number;
  overallStatus: SectionGenerationStatus;
}

export interface ChapterLearningBundle {
  chapterKey: string;
  classId: string;
  classLabel: string;
  board: BoardDefinition;
  subject: Pick<SubjectDefinition, 'id' | 'name' | 'displayName' | 'icon' | 'accent' | 'hasParts'>;
  part: Pick<SubjectPartDefinition, 'id' | 'name' | 'displayName' | 'icon' | 'accent'> | null;
  chapter: SyllabusChapterDefinition;
  syllabusBrief: ChapterSyllabusBrief | null;
  sections: Record<LearningSectionType, ChapterSectionRecord>;
  progress: ChapterProgressSummary;
  exportFolderPath: string;
}

export interface SubjectsModelTaskAssignment {
  role: SubjectsModelTaskRole;
  name: string;
  description: string;
  primaryModelId: string;
  fallbackModelIds: string[];
  appliesTo: string[];
}

export interface SubjectsPreference {
  classId: string;
  classLabel: string;
  boardId: BoardId;
  customClassLabel?: string;
  updatedAt: string;
}

export interface ChapterAiContext {
  classId: string;
  classLabel: string;
  boardId: BoardId;
  boardName: string;
  subjectId: string;
  subjectName: string;
  partId?: string | null;
  partName?: string | null;
  chapterId: string;
  chapterNumber: number;
  chapterName: string;
  textbookReference?: string;
  syllabusTopics: string[];
  sectionsDigest: Array<{
    sectionType: LearningSectionType;
    title: string;
    excerpt: string;
  }>;
}

export type ChapterQuizFocus = 'mixed' | 'important' | 'conceptual' | 'numerical';
export type ChapterQuizDifficulty = 'easy' | 'medium' | 'hard' | 'board_exam';

export interface SubjectChapterQuizOptions {
  classId: string;
  classLabel: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
  focus: ChapterQuizFocus;
  difficulty: ChapterQuizDifficulty;
  questionCount: number;
  language?: LanguageMode;
  avoidQuestions?: string[];
  userName?: string | null;
}

export interface SubjectsAutopilotDailyBudget {
  dayKey: string;
  usedChapters: number;
  halfLimitChapters: number;
  usedRequests: number;
  halfLimitRequests: number;
  nextRefreshAt: string;
}

export interface SubjectsAutopilotStatus {
  enabled: boolean;
  state:
    | 'idle'
    | 'running'
    | 'cooling_down'
    | 'limit_reached'
    | 'error_paused'
    | 'completed'
    | 'paused'
    | 'no_api_key';
  priorityBoardId: BoardId;
  priorityClassId: string;
  totalQueuedSections: number;
  completedSections: number;
  verifiedSections: number;
  remainingSections: number;
  completionPercent: number;
  priorityBoardTotal: number;
  priorityBoardCompleted: number;
  priorityBoardPercent: number;
  currentTask: {
    boardId: BoardId;
    classLabel: string;
    subjectName: string;
    partName: string | null;
    chapterNumber: number;
    chapterName: string;
    sectionTitle: string;
    sectionType: LearningSectionType;
  } | null;
  lastCompletedTask: {
    chapterName: string;
    sectionTitle: string;
    modelLabel: string;
    savedAt: string;
  } | null;
  cooldownUntil: string | null;
  lastMessage: string;
  seedExportedCount: number;
  seedExportedAt: string | null;
  dailyBudget?: SubjectsAutopilotDailyBudget | null;
}

export * from './types/subjectsV3';



