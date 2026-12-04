export type ImportanceLevel = 'high' | 'medium';
export type LanguageMode = 'auto' | 'hindi' | 'english' | string;
export type SourceType = 'screen' | 'video' | 'photo' | 'camera' | 'notes';
export type ReviewRating = 'again' | 'good' | 'easy';
export type QuestionFilter = 'all' | 'important' | 'weak' | 'unanswered' | 'bookmarked';
export type WorkspaceTab =
  | 'home'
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

export interface ChallengeLeaderboardEntry {
  playerName: string;
  score: number;
  maxScore: number;
  scorePercent: number;
  accuracyPercent: number;
  durationSeconds: number;
  completedAt: string;
}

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

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  chatTitle?: string;
  imagePreviews?: string[];
  createdQuiz?: QuizFile | null;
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
