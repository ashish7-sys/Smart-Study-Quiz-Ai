import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  claimFirstRunAdminPassword,
  createAdminSession,
  extractBearerToken,
  isAdminAuthenticated,
  isConfiguredViaEnv,
  isSetupRequired,
  revokeAdminSession,
  verifyAdminPassword,
} from './server/auth.ts';
import {
  chatWithStudyAiRouter,
  clearAllModelCooldowns,
  curateImportantFlashcardsWithGemini,
  explainQuestionDoubtWithGemini,
  explainQuestionFullWithRouter,
  extractQuestionsWithGemini,
  generateStructuredQuizWithGemini,
  getAiRouterStatusSnapshot,
  isDisallowedModelId,
  synthesizeHindiSpeechWithRouter,
  type StudyImageInput,
} from './server/gemini.ts';
import {
  appendExtractedQuestions,
  buildTransientWeakPracticeQuiz,
  clearAllQuizzes,
  cloneQuizToMyLibrary,
  createQuizFile,
  deleteQuestionById,
  deleteQuizFile,
  getAdminStorageStats,
  getAppSettings,
  getDbSnapshotForExport,
  getDeveloperEmail,
  getQuizById,
  getStudyProfileStats,
  listQuizzes,
  recordQuizAttempt,
  recordWeakPracticeAttempt,
  resetToSeedData,
  resetUserName,
  restoreFromBackupSnapshot,
  setUserProfile,
  updateAppSettings,
  updateQuestionState,
  updateQuizMeta,
} from './server/store.ts';
import type { ReviewRating, SourceType } from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_STUDY_MEDIA_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const ALLOWED_SOURCES = new Set<SourceType>(['screen', 'video', 'photo', 'camera', 'notes']);
const AUTO_CAPTURE_COOLDOWN_MS = 4_500;
let lastAutoCaptureAtMs = 0;

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API key was rejected. Please verify your API key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Free-tier AI rate limit reached briefly. Please wait a few seconds and try again.',
    };
  }
  return { status: 500, message: raw || 'Unexpected server error.' };
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isAdminAuthenticated(req)) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '24mb' }));

  const isAllowedOrigin = (origin: string): boolean => {
    if (!origin) return true;
    if (process.env.APP_URL && origin === process.env.APP_URL) return true;
    return /^(https?:\/\/localhost(:\d+)?|https?:\/\/127\.0\.0\.1(:\d+)?|capacitor:\/\/localhost|ionic:\/\/localhost|https:\/\/[a-z0-9.-]+\.(run\.app|onrender\.com|web\.app|firebaseapp\.com))$/i.test(
      origin
    );
  };

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  // --- Ephemeral RAM-Only Single-Use Mobile Google Auth Relay (3-min TTL, never persisted) ---
  const MOBILE_AUTH_TTL_MS = 180_000;
  const MOBILE_AUTH_STATE_RE = /^[a-zA-Z0-9_-]{16,128}$/;
  const mobileAuthPendingTokens = new Map<
    string,
    { idToken: string; accessToken: string; createdAt: number }
  >();

  const pruneExpiredMobileAuthTokens = () => {
    const now = Date.now();
    for (const [key, entry] of mobileAuthPendingTokens.entries()) {
      if (now - entry.createdAt > MOBILE_AUTH_TTL_MS) {
        mobileAuthPendingTokens.delete(key);
      }
    }
    while (mobileAuthPendingTokens.size > 500) {
      const oldestKey = mobileAuthPendingTokens.keys().next().value;
      if (!oldestKey) break;
      mobileAuthPendingTokens.delete(oldestKey);
    }
  };

  app.post('/api/mobile-auth/complete', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    pruneExpiredMobileAuthTokens();
    const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const accessToken =
      typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';

    if (!MOBILE_AUTH_STATE_RE.test(state)) {
      res.status(400).json({ error: 'Invalid auth state.' });
      return;
    }
    if (!idToken && !accessToken) {
      res.status(400).json({ error: 'Missing Google OAuth token.' });
      return;
    }
    if (idToken.length > 8192 || accessToken.length > 4096) {
      res.status(400).json({ error: 'Invalid token payload size.' });
      return;
    }

    mobileAuthPendingTokens.set(state, {
      idToken,
      accessToken,
      createdAt: Date.now(),
    });
    res.json({ ok: true });
  });

  app.get('/api/mobile-auth/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    pruneExpiredMobileAuthTokens();
    const state = typeof req.query?.state === 'string' ? req.query.state.trim() : '';
    if (!MOBILE_AUTH_STATE_RE.test(state)) {
      res.status(400).json({ ready: false, error: 'Invalid auth state.' });
      return;
    }
    const entry = mobileAuthPendingTokens.get(state);
    if (!entry) {
      res.json({ ready: false });
      return;
    }
    // Single-use: immediately delete upon delivery
    mobileAuthPendingTokens.delete(state);
    res.json({
      ready: true,
      idToken: entry.idToken,
      accessToken: entry.accessToken,
    });
  });

  // --- Health, Release Proxy, Profile & Settings ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, developerEmail: getDeveloperEmail() });
  });

  let cachedLatestRelease: { expiresAt: number; payload: Record<string, unknown> } | null = null;
  app.get('/api/app/latest-release', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (cachedLatestRelease && Date.now() < cachedLatestRelease.expiresAt) {
      res.json(cachedLatestRelease.payload);
      return;
    }

    const repo = 'ashish7-sys/Study-Quiz-Ai';
    const fallbackManifestPath = path.resolve(process.cwd(), 'public', 'version.json');
    let fallbackManifest: Record<string, unknown> | null = null;
    try {
      const fsSync = await import('node:fs');
      if (fsSync.existsSync(fallbackManifestPath)) {
        fallbackManifest = JSON.parse(fsSync.readFileSync(fallbackManifestPath, 'utf8'));
      }
    } catch {
      fallbackManifest = null;
    }

    try {
      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'StudyQuizAI-Release-Proxy',
      };
      if (process.env.GITHUB_TOKEN) {
        ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      }
      const ghRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: ghHeaders,
      });

      if (ghRes.ok) {
        const data = (await ghRes.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          html_url?: string;
          published_at?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };
        const versionName = String(data.tag_name || data.name || '').replace(/^v/i, '').trim();
        const apkAsset = (data.assets || []).find(
          (a) =>
            typeof a.name === 'string' &&
            a.name.toLowerCase().endsWith('.apk') &&
            typeof a.browser_download_url === 'string'
        );
        const codeMatch = String(data.body || '').match(/versionCode:\s*(\d+)/i);
        const payload = {
          versionName: versionName || String(fallbackManifest?.versionName || '1.2.0'),
          versionCode: codeMatch ? Number.parseInt(codeMatch[1], 10) : undefined,
          apkUrl:
            apkAsset?.browser_download_url ||
            `https://github.com/${repo}/releases/latest/download/StudyQuiz-AI-signed.apk`,
          releasePageUrl: data.html_url || `https://github.com/${repo}/releases/latest`,
          publishedAt: data.published_at,
          forceUpdate: false,
          releaseNotes: String(data.body || '')
            .split(/\r?\n/)
            .map((l) => l.replace(/^[-*•#]+\s*/, '').trim())
            .filter((l) => l && !/^versionCode:/i.test(l))
            .slice(0, 5),
        };
        cachedLatestRelease = { expiresAt: Date.now() + 60_000, payload };
        res.json(payload);
        return;
      }
    } catch {
      // Fall through to HTML redirect check (no REST rate limit)
    }

    // Fallback: follow GitHub /releases/latest redirect URL (never rate-limited by GitHub API)
    try {
      const redirRes = await fetch(`https://github.com/${repo}/releases/latest`, {
        method: 'GET',
        redirect: 'manual',
      });
      const loc = redirRes.headers.get('location') || '';
      const tagMatch = loc.match(/\/releases\/tag\/v?([^/?#]+)/i);
      if (tagMatch?.[1]) {
        const versionName = tagMatch[1].trim();
        const payload = {
          versionName,
          apkUrl: `https://github.com/${repo}/releases/download/v${versionName}/StudyQuiz-AI-signed.apk`,
          releasePageUrl: `https://github.com/${repo}/releases/tag/v${versionName}`,
          forceUpdate: false,
          releaseNotes: Array.isArray(fallbackManifest?.releaseNotes)
            ? fallbackManifest.releaseNotes
            : ['Latest StudyQuiz AI APK update ready to install.'],
        };
        cachedLatestRelease = { expiresAt: Date.now() + 60_000, payload };
        res.json(payload);
        return;
      }
    } catch {
      // Fall through to local public/version.json manifest
    }

    if (fallbackManifest) {
      res.json(fallbackManifest);
      return;
    }
    res.status(404).json({ error: 'No release metadata available yet.' });
  });

  app.get('/api/stats', (_req, res) => {
    res.json(getStudyProfileStats());
  });

  app.patch('/api/profile', (req, res) => {
    const rawName = typeof req.body?.userName === 'string' ? req.body.userName.trim() : undefined;
    const rawClass =
      typeof req.body?.studentClass === 'string' ? req.body.studentClass.trim() : undefined;
    if (rawName !== undefined && rawName.length < 1 && rawClass === undefined) {
      res.status(400).json({ error: 'Please enter a valid name or class.' });
      return;
    }
    const stats = setUserProfile({
      userName: rawName,
      studentClass: rawClass,
    });
    res.json({ stats });
  });

  app.delete('/api/profile', (_req, res) => {
    const stats = resetUserName();
    res.json({ stats });
  });

  app.get('/api/settings', (_req, res) => {
    res.json({ settings: getAppSettings() });
  });

  app.patch('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const settings = updateAppSettings(body);
    res.json({ settings });
  });

  // --- Student Data Backup & Restore ---
  app.get('/api/backup', (_req, res) => {
    res.json(getDbSnapshotForExport());
  });

  app.post('/api/backup/restore', (req, res) => {
    const result = restoreFromBackupSnapshot(req.body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      quizzes: result.quizzes,
      stats: result.stats,
      settings: result.settings,
    });
  });

  // --- Quiz Files CRUD ---
  app.get('/api/quizzes', (_req, res) => {
    res.json({
      quizzes: listQuizzes(),
      stats: getStudyProfileStats(),
      settings: getAppSettings(),
    });
  });

  app.get('/api/quizzes/:id', (req, res) => {
    const quiz = getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }
    res.json({ quiz });
  });

  app.post('/api/quizzes', (req, res) => {
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 60) : 'General';
    const isShared = typeof body.isShared === 'boolean' ? body.isShared : undefined;
    const sourceSummary =
      typeof body.sourceSummary === 'string' ? body.sourceSummary.trim().slice(0, 80) : undefined;

    const quiz = createQuizFile({
      title: title || 'New Study Session',
      subject: subject || 'General',
      isShared,
      sourceSummary,
    });
    res.status(201).json({ quiz, stats: getStudyProfileStats() });
  });

  // Build a transient Weak Practice CBT session (NOT saved to My Quizzes or Others' Quizzes)
  app.post('/api/quizzes/weak-practice', (req, res) => {
    const questionIds = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    if (questionIds.length === 0) {
      res.status(400).json({ error: 'Select at least one weak question to start Weak Bank practice.' });
      return;
    }
    const quiz = buildTransientWeakPracticeQuiz(questionIds);
    if (!quiz) {
      res.status(404).json({ error: 'No matching weak questions found.' });
      return;
    }
    res.json({ quiz, stats: getStudyProfileStats() });
  });

  // Submit a transient Weak Practice CBT session: clears mastered questions from Weak Bank directly
  app.post('/api/weak-bank/practice-submit', (req, res) => {
    const body = req.body ?? {};
    const questionIds = Array.isArray(body.questionIds)
      ? body.questionIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const durationSeconds =
      typeof body.durationSeconds === 'number' && Number.isFinite(body.durationSeconds)
        ? body.durationSeconds
        : 60;
    const answers = Array.isArray(body.answers)
      ? body.answers.filter(
          (a: unknown): a is { questionId: string; selectedIndex: number } =>
            Boolean(a) &&
            typeof (a as { questionId?: unknown }).questionId === 'string' &&
            typeof (a as { selectedIndex?: unknown }).selectedIndex === 'number'
        )
      : [];

    const result = recordWeakPracticeAttempt({ questionIds, durationSeconds, answers });
    if (!result) {
      res.status(404).json({ error: 'No matching source questions found for Weak Bank update.' });
      return;
    }
    res.json(result);
  });

  // Clone an Others' Quiz into My Quizzes
  app.post('/api/quizzes/:id/clone', (req, res) => {
    const quiz = cloneQuizToMyLibrary(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'Source quiz file not found.' });
      return;
    }
    res.status(201).json({ quiz, stats: getStudyProfileStats() });
  });

  app.patch('/api/quizzes/:id', (req, res) => {
    const body = req.body ?? {};
    const updated = updateQuizMeta(req.params.id, {
      title: typeof body.title === 'string' ? body.title : undefined,
      subject: typeof body.subject === 'string' ? body.subject : undefined,
      pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
      isShared: typeof body.isShared === 'boolean' ? body.isShared : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }
    res.json({ quiz: updated, stats: getStudyProfileStats() });
  });

  app.delete('/api/quizzes/:id', (req, res) => {
    const deleted = deleteQuizFile(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }
    res.json({ deleted: true, stats: getStudyProfileStats() });
  });

  // --- Background AI Extraction Route (Always generates Hindi Devanagari quiz content) ---
  app.post('/api/quizzes/:id/extract', async (req, res) => {
    try {
      const body = req.body ?? {};
      let quiz = getQuizById(req.params.id);
      if (!quiz) {
        // Auto-bootstrap quizzes created offline on installed Android APKs or after serverless cold restarts
        const fallbackTitle =
          typeof body.quizTitle === 'string' && body.quizTitle.trim()
            ? body.quizTitle.trim().slice(0, 120)
            : 'Live Study Session';
        const fallbackSubject =
          typeof body.quizSubject === 'string' && body.quizSubject.trim()
            ? body.quizSubject.trim().slice(0, 60)
            : 'General';
        quiz = createQuizFile({
          id: req.params.id,
          title: fallbackTitle,
          subject: fallbackSubject,
          sourceSummary: 'Mobile Study Capture',
        });
      }

      const sourceType: SourceType = ALLOWED_SOURCES.has(body.sourceType)
        ? body.sourceType
        : 'photo';
      const isAutoCapture =
        (sourceType === 'screen' || sourceType === 'camera') && body.manual !== true;

      if (isAutoCapture) {
        const now = Date.now();
        const elapsed = now - lastAutoCaptureAtMs;
        if (elapsed < AUTO_CAPTURE_COOLDOWN_MS) {
          const waitSec = Math.ceil((AUTO_CAPTURE_COOLDOWN_MS - elapsed) / 1000);
          res.status(429).json({
            error: `Auto-capture cooldown active (${waitSec}s remaining) to protect free-tier RPM.`,
          });
          return;
        }
        lastAutoCaptureAtMs = now;
      }

      const studyText = typeof body.studyText === 'string' ? body.studyText.trim() : '';
      const sourceLabel =
        typeof body.sourceLabel === 'string' ? body.sourceLabel.trim().slice(0, 80) : undefined;
      const defaultCount = getAppSettings().questionsPerCapture;
      const questionCount =
        typeof body.questionCount === 'number' && Number.isFinite(body.questionCount)
          ? Math.min(100, Math.max(1, Math.round(body.questionCount)))
          : defaultCount;

      const rawImages = Array.isArray(body.images) ? body.images : [];
      const sanitizedImages: StudyImageInput[] = [];
      for (const item of rawImages.slice(0, 6)) {
        if (
          item &&
          typeof item.data === 'string' &&
          item.data.length > 20 &&
          typeof item.mimeType === 'string' &&
          ALLOWED_MIME_TYPES.has(item.mimeType)
        ) {
          sanitizedImages.push({
            mimeType: item.mimeType as StudyImageInput['mimeType'],
            data: item.data,
            label: typeof item.label === 'string' ? item.label.slice(0, 80) : undefined,
          });
        }
      }

      if (sanitizedImages.length === 0 && studyText.length < 15) {
        res.status(400).json({
          error:
            'Please provide at least one study image/video frame or paste at least 15 characters of study notes.',
        });
        return;
      }

      const clientExistingQuestions = Array.isArray(body.existingQuestions)
        ? body.existingQuestions
            .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
            .slice(0, 200)
        : [];
      const serverExistingQuestions = quiz.questions.map(
        (q) => `${q.question} [Ans: ${q.options[q.correctIndex] ?? ''}]`
      );
      const mergedExistingQuestions = Array.from(
        new Set([...serverExistingQuestions, ...clientExistingQuestions])
      ).slice(-200);

      const callerStudentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 60)
          : null;
      const extracted = await extractQuestionsWithGemini({
        subject: quiz.subject,
        topicHint: quiz.title,
        sourceType,
        sourceLabel,
        studyText,
        images: sanitizedImages,
        existingQuestions: mergedExistingQuestions,
        questionCount,
        studentClass: callerStudentClass,
      });

      const appended = appendExtractedQuestions(
        quiz.id,
        extracted.questions,
        extracted.suggestedTitle
      );
      if (!appended) {
        res.status(404).json({ error: 'Quiz file disappeared while saving.' });
        return;
      }

      if (quiz.subject === 'General' && extracted.detectedSubject) {
        updateQuizMeta(quiz.id, { subject: extracted.detectedSubject });
      }

      const refreshedQuiz = getQuizById(quiz.id) ?? appended.quiz;
      res.json({
        quiz: refreshedQuiz,
        addedQuestions: appended.addedQuestions,
        summary: extracted.summary,
        modelUsed: extracted.modelUsed,
        modelLabel: extracted.modelLabel,
        poolUsed: extracted.poolUsed,
        stats: getStudyProfileStats(),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Record Completed CBT Quiz Attempt ---
  app.post('/api/quizzes/:id/attempt', (req, res) => {
    const body = req.body ?? {};
    const mode = body.mode === 'practice' ? 'practice' : 'exam';
    const durationSeconds =
      typeof body.durationSeconds === 'number' && Number.isFinite(body.durationSeconds)
        ? body.durationSeconds
        : 60;
    const answers = Array.isArray(body.answers)
      ? body.answers.filter(
          (a: unknown): a is { questionId: string; selectedIndex: number } =>
            Boolean(a) &&
            typeof (a as { questionId?: unknown }).questionId === 'string' &&
            typeof (a as { selectedIndex?: unknown }).selectedIndex === 'number'
        )
      : [];

    const result = recordQuizAttempt(req.params.id, {
      mode,
      durationSeconds,
      answers,
    });
    if (!result) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }

    res.json({
      quiz: result.quiz,
      attempt: result.attempt,
      stats: getStudyProfileStats(),
    });
  });

  // --- Update Single Question ---
  app.patch('/api/questions/:questionId', (req, res) => {
    const body = req.body ?? {};
    const validRatings = new Set<ReviewRating>(['again', 'good', 'easy']);
    const updated = updateQuestionState(req.params.questionId, {
      bookmarked: typeof body.bookmarked === 'boolean' ? body.bookmarked : undefined,
      reviewRating: validRatings.has(body.reviewRating) ? body.reviewRating : undefined,
      answeredCorrect: typeof body.answeredCorrect === 'boolean' ? body.answeredCorrect : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    res.json({
      quizId: updated.quizId,
      question: updated.question,
      stats: getStudyProfileStats(),
    });
  });

  app.delete('/api/questions/:questionId', (req, res) => {
    const removed = deleteQuestionById(req.params.questionId);
    if (!removed) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    res.json({ deleted: true, stats: getStudyProfileStats() });
  });

  // --- Full StudyQuiz AI Chatbot Route (Doubts, Photos & Instant Quiz Creation) ---
  app.post('/api/chat', async (req, res) => {
    try {
      const body = req.body ?? {};
      const rawMessages = Array.isArray(body.messages) ? body.messages : [];
      const sanitizedMessages = rawMessages
        .slice(-14)
        .filter(
          (m: unknown): m is { role: 'user' | 'assistant'; text: string } =>
            Boolean(m) &&
            ((m as { role?: unknown }).role === 'user' ||
              (m as { role?: unknown }).role === 'assistant') &&
            typeof (m as { text?: unknown }).text === 'string' &&
            (m as { text: string }).text.trim().length > 0
        )
        .map((m: { role: 'user' | 'assistant'; text: string }) => ({
          role: m.role,
          text: m.text.trim().slice(0, 4000),
        }));

      const rawImages = Array.isArray(body.images) ? body.images : [];
      const sanitizedImages: StudyImageInput[] = [];
      for (const item of rawImages.slice(0, 4)) {
        if (
          item &&
          typeof item.data === 'string' &&
          item.data.length > 20 &&
          typeof item.mimeType === 'string' &&
          ALLOWED_MIME_TYPES.has(item.mimeType)
        ) {
          sanitizedImages.push({
            mimeType: item.mimeType as StudyImageInput['mimeType'],
            data: item.data,
            label: typeof item.label === 'string' ? item.label.slice(0, 80) : undefined,
          });
        }
      }

      if (sanitizedMessages.length === 0 && sanitizedImages.length === 0) {
        res.status(400).json({ error: 'Please send a message or attach at least one image.' });
        return;
      }

      const settings = getAppSettings();
      const forceQuiz = body.forceQuiz === true;
      const questionCount =
        typeof body.questionCount === 'number' && Number.isFinite(body.questionCount)
          ? Math.min(200, Math.max(1, Math.round(body.questionCount)))
          : undefined;
      const callerUserName =
        typeof body.userName === 'string' && body.userName.trim()
          ? body.userName.trim().slice(0, 60)
          : null;
      const callerStudentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 60)
          : null;

      const chatResult = await chatWithStudyAiRouter({
        messages: sanitizedMessages,
        images: sanitizedImages,
        forceQuiz,
        questionCount,
        userName: callerUserName,
        studentClass: callerStudentClass,
      });

      if (
        chatResult.mode === 'quiz' &&
        chatResult.extracted &&
        chatResult.extracted.questions.length > 0
      ) {
        const nowIso = new Date().toISOString();
        const quizId = `quiz-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const createdQuiz = {
          id: quizId,
          title: chatResult.extracted.suggestedTitle || 'AI Chat Study Quiz',
          subject: chatResult.extracted.detectedSubject || 'General',
          language: chatResult.extracted.detectedLanguage || 'auto',
          createdAt: nowIso,
          updatedAt: nowIso,
          pinned: false,
          isShared: settings.autoShareQuizzes,
          authorName: callerUserName || 'Student',
          authorClass: callerStudentClass || 'All Classes',
          isCommunity: false,
          sourceSummary: sanitizedImages.length > 0 ? 'AI Chat · Photo Quiz' : 'StudyQuiz AI Chat',
          questions: chatResult.extracted.questions,
          attemptHistory: [],
        };

        res.json({
          mode: 'quiz',
          reply: chatResult.reply,
          createdQuiz,
          modelUsed: chatResult.modelUsed,
          modelLabel: chatResult.modelLabel,
          poolUsed: chatResult.poolUsed,
        });
        return;
      }

      res.json({
        mode: 'chat',
        reply: chatResult.reply,
        createdQuiz: null,
        modelUsed: chatResult.modelUsed,
        modelLabel: chatResult.modelLabel,
        poolUsed: chatResult.poolUsed,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Stateless Study Material Extraction Preview (Photos, Camera, Video Frames, PDFs, Docs) ---
  app.post('/api/study/extract-preview', async (req, res) => {
    try {
      const body = req.body ?? {};
      const rawFiles = Array.isArray(body.files)
        ? body.files
        : Array.isArray(body.images)
          ? body.images
          : [];
      const sanitizedMedia: StudyImageInput[] = [];
      for (const item of rawFiles.slice(0, 6)) {
        if (
          item &&
          typeof item.data === 'string' &&
          item.data.length > 20 &&
          typeof item.mimeType === 'string' &&
          ALLOWED_STUDY_MEDIA_MIMES.has(item.mimeType)
        ) {
          sanitizedMedia.push({
            mimeType: item.mimeType as StudyImageInput['mimeType'],
            data: item.data,
            label: typeof item.label === 'string' ? item.label.slice(0, 80) : undefined,
          });
        }
      }

      const studyText = typeof body.studyText === 'string' ? body.studyText.trim().slice(0, 18000) : '';
      if (sanitizedMedia.length === 0 && !studyText) {
        res.status(400).json({
          error: 'Please upload a photo, video, PDF, or text document to extract questions.',
        });
        return;
      }

      const sourceType: SourceType = ALLOWED_SOURCES.has(body.sourceType)
        ? body.sourceType
        : 'photo';
      const sourceLabel =
        typeof body.sourceLabel === 'string' && body.sourceLabel.trim()
          ? body.sourceLabel.trim().slice(0, 100)
          : sanitizedMedia[0]?.label || 'Uploaded Study Material';
      const questionCount =
        typeof body.questionCount === 'number' && Number.isFinite(body.questionCount)
          ? Math.min(30, Math.max(1, Math.round(body.questionCount)))
          : 10;
      const studentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 60)
          : null;

      const extracted = await extractQuestionsWithGemini({
        subject: typeof body.subject === 'string' ? body.subject.trim() : '',
        topicHint: sourceLabel,
        sourceType,
        sourceLabel,
        studyText: studyText || undefined,
        images: sanitizedMedia.length > 0 ? sanitizedMedia : undefined,
        questionCount,
        studentClass,
      });

      const nowIso = new Date().toISOString();
      const questions = extracted.questions.map((d, idx) => ({
        id: `ext-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        question: d.question,
        options: d.options,
        correctIndex: d.correctIndex,
        explanation: d.explanation,
        hint: d.hint,
        importance: d.importance,
        isImportantFlashcard: d.isImportantFlashcard,
        importanceReason: d.importanceReason,
        conceptTag: d.conceptTag,
        sourceLabel: d.sourceLabel,
        sourceType: d.sourceType,
        flashcardFront: d.flashcardFront,
        flashcardBack: d.flashcardBack,
        bookmarked: false,
        attempts: 0,
        wrongCount: 0,
        skippedCount: 0,
        lastAnsweredCorrect: null,
        spacedRepetition: {
          intervalDays: 1,
          easeFactor: 2.5,
          repetitions: 0,
          nextReviewAt: nowIso,
        },
        createdAt: nowIso,
      }));

      res.json({
        questions,
        suggestedTitle: extracted.suggestedTitle,
        detectedSubject: extracted.detectedSubject,
        detectedLanguage: extracted.detectedLanguage || 'auto',
        summary: extracted.summary,
        modelUsed: extracted.modelUsed,
        modelLabel: extracted.modelLabel,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Stateless Structured AI Quiz Generator (Subject + Class + Chapter + Question Count) ---
  app.post('/api/study/generate-quiz', async (req, res) => {
    try {
      const body = req.body ?? {};
      const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 80) : '';
      const studentClass =
        typeof body.studentClass === 'string' ? body.studentClass.trim().slice(0, 60) : '';
      const chapter = typeof body.chapter === 'string' ? body.chapter.trim().slice(0, 120) : '';
      const language =
        typeof body.language === 'string' && body.language.trim()
          ? body.language.trim().slice(0, 60)
          : 'Hindi';
      const rawCount = Number(body.questionCount);
      const questionCount = Number.isFinite(rawCount)
        ? Math.min(100, Math.max(1, Math.round(rawCount)))
        : 10;
      const availableChapters = Array.isArray(body.availableChapters)
        ? body.availableChapters.map(String).slice(0, 30)
        : undefined;

      if (!subject || !studentClass || !chapter) {
        res.status(400).json({
          error: 'Please choose Subject, Class, and Chapter before generating a quiz.',
        });
        return;
      }

      const generated = await generateStructuredQuizWithGemini({
        subject,
        studentClass,
        chapter,
        questionCount,
        languageHint: language,
        availableChapters,
      });

      const nowIso = new Date().toISOString();
      const questions = generated.questions.map((d, idx) => ({
        id: `gen-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        question: d.question,
        options: d.options,
        correctIndex: d.correctIndex,
        explanation: d.explanation,
        hint: d.hint,
        importance: d.importance,
        isImportantFlashcard: d.isImportantFlashcard,
        importanceReason: d.importanceReason,
        conceptTag: d.conceptTag,
        sourceLabel: d.sourceLabel,
        sourceType: d.sourceType,
        flashcardFront: d.flashcardFront,
        flashcardBack: d.flashcardBack,
        bookmarked: false,
        attempts: 0,
        wrongCount: 0,
        skippedCount: 0,
        lastAnsweredCorrect: null,
        spacedRepetition: {
          intervalDays: 1,
          easeFactor: 2.5,
          repetitions: 0,
          nextReviewAt: nowIso,
        },
        createdAt: nowIso,
      }));

      res.json({
        questions,
        suggestedTitle: generated.suggestedTitle,
        detectedSubject: generated.detectedSubject,
        detectedLanguage: generated.detectedLanguage || language,
        summary: generated.summary,
        modelUsed: generated.modelUsed,
        modelLabel: generated.modelLabel,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- AI Important Flashcards Curation (Selects ONLY High-Yield Questions) ---
  app.post('/api/flashcards/curate', async (req, res) => {
    try {
      const body = req.body ?? {};
      const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
      if (rawQuestions.length === 0) {
        res.status(400).json({ error: 'Provide quiz questions to curate important flashcards.' });
        return;
      }

      const candidates = rawQuestions
        .filter((q: unknown) => q && typeof (q as { id?: unknown }).id === 'string')
        .slice(0, 120)
        .map((q: Record<string, unknown>) => ({
          id: String(q.id),
          question: String(q.question ?? '').slice(0, 300),
          answer: String(q.answer ?? '').slice(0, 180),
          conceptTag: typeof q.conceptTag === 'string' ? q.conceptTag.slice(0, 60) : undefined,
          importance: typeof q.importance === 'string' ? q.importance : undefined,
          explanation: typeof q.explanation === 'string' ? q.explanation.slice(0, 200) : undefined,
        }));

      const result = await curateImportantFlashcardsWithGemini({
        quizTitle: typeof body.quizTitle === 'string' ? body.quizTitle.slice(0, 120) : undefined,
        subject: typeof body.subject === 'string' ? body.subject.slice(0, 60) : undefined,
        questions: candidates,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Post-Quiz "Full Explain" Doubt Solver (Pool C Live API -> Pool B Gemma 4 -> Pool A) ---
  app.post('/api/explain-question', async (req, res) => {
    try {
      const body = req.body ?? {};
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      const options = Array.isArray(body.options) ? body.options.map(String).slice(0, 4) : [];
      const correctOptionText =
        typeof body.correctOptionText === 'string'
          ? body.correctOptionText.trim()
          : typeof body.correctOption === 'string'
            ? body.correctOption.trim()
            : '';

      if (!question || options.length < 2 || !correctOptionText) {
        res.status(400).json({
          error: 'Question text, options, and correct answer are required for Full Explain.',
        });
        return;
      }

      const profileStats = getStudyProfileStats();
      const result = await explainQuestionFullWithRouter({
        question,
        options,
        selectedOptionIndex:
          typeof body.selectedOptionIndex === 'number' ? body.selectedOptionIndex : null,
        selectedOptionText:
          typeof body.selectedOptionText === 'string' ? body.selectedOptionText.trim() : undefined,
        correctIndex: typeof body.correctIndex === 'number' ? body.correctIndex : undefined,
        correctOptionText,
        subject: typeof body.subject === 'string' ? body.subject.trim() : undefined,
        conceptTag: typeof body.conceptTag === 'string' ? body.conceptTag.trim() : undefined,
        existingExplanation:
          typeof body.existingExplanation === 'string' ? body.existingExplanation.trim() : undefined,
        studentClass: profileStats.studentClass,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- AI Tutor Inline Doubt Solver (Source-Language Explanation) ---
  app.post('/api/tutor/explain', async (req, res) => {
    try {
      const body = req.body ?? {};
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      const options = Array.isArray(body.options) ? body.options.map(String).slice(0, 4) : [];
      const correctOption = typeof body.correctOption === 'string' ? body.correctOption.trim() : '';
      const explanation = typeof body.explanation === 'string' ? body.explanation.trim() : '';
      const userDoubt = typeof body.userDoubt === 'string' ? body.userDoubt.trim() : '';

      if (!question || !userDoubt) {
        res.status(400).json({ error: 'Question context and your doubt are required.' });
        return;
      }

      const profileStats = getStudyProfileStats();
      const result = await explainQuestionDoubtWithGemini({
        question,
        options,
        correctOption,
        explanation,
        userDoubt: userDoubt.slice(0, 500),
        studentClass: profileStats.studentClass,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Optional Pool E: Hindi Audio Read-Aloud (TTS) ---
  app.post('/api/tts/speak', async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) {
        res.status(400).json({ error: 'Text is required for Hindi audio read-aloud.' });
        return;
      }
      const audio = await synthesizeHindiSpeechWithRouter(text);
      res.json(audio);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Extensible AI Multi-Model Router Status & Configuration ---
  app.get('/api/ai/models', (_req, res) => {
    res.json({
      pools: getAiRouterStatusSnapshot(),
      settings: getAppSettings(),
    });
  });

  app.patch('/api/ai/models', (req, res) => {
    const body = req.body ?? {};
    if (body.clearCooldowns === true) {
      clearAllModelCooldowns();
    }

    if (body.aiRouter && typeof body.aiRouter === 'object') {
      const customModels = Array.isArray(body.aiRouter.customModels)
        ? body.aiRouter.customModels
        : undefined;
      if (customModels) {
        const blocked = customModels.find(
          (m: { id?: unknown }) => typeof m?.id === 'string' && isDisallowedModelId(m.id)
        );
        if (blocked) {
          res.status(400).json({
            error: `Model "${blocked.id}" is a 0/0 paid-only or deprecated model and cannot be added to the free-tier router.`,
          });
          return;
        }
      }
      updateAppSettings({ aiRouter: body.aiRouter });
    }

    res.json({
      pools: getAiRouterStatusSnapshot(),
      settings: getAppSettings(),
    });
  });

  // --- Backend Admin Vault Routes ---
  app.get('/api/admin/status', (req, res) => {
    res.json({
      configuredViaEnv: isConfiguredViaEnv(),
      setupRequired: isSetupRequired(),
      authenticated: isAdminAuthenticated(req),
      developerEmail: getDeveloperEmail(),
      stats: getAdminStorageStats(),
    });
  });

  app.post('/api/admin/setup', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = claimFirstRunAdminPassword(password);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const token = createAdminSession();
    res.status(201).json({
      token,
      authenticated: true,
      setupRequired: false,
      stats: getAdminStorageStats(),
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }
    if (isSetupRequired()) {
      res.status(409).json({
        error: 'Admin password has not been configured yet. Complete first-run setup.',
      });
      return;
    }
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Incorrect backend admin password.' });
      return;
    }
    const token = createAdminSession();
    res.json({
      token,
      authenticated: true,
      stats: getAdminStorageStats(),
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) revokeAdminSession(token);
    res.json({ ok: true });
  });

  app.get('/api/admin/export', requireAdmin, (_req, res) => {
    res.json(getDbSnapshotForExport());
  });

  app.post('/api/admin/reset-seed', requireAdmin, (_req, res) => {
    resetToSeedData();
    res.json({
      quizzes: listQuizzes(),
      stats: getStudyProfileStats(),
      adminStats: getAdminStorageStats(),
    });
  });

  app.post('/api/admin/clear-all', requireAdmin, (_req, res) => {
    clearAllQuizzes();
    res.json({
      quizzes: [],
      stats: getStudyProfileStats(),
      adminStats: getAdminStorageStats(),
    });
  });

  // --- Friend Challenge Link & Leaderboard Store ---
  const CHALLENGES_FILE = path.resolve(process.cwd(), 'data', 'friend-challenges.json');
  interface StoredChallengeEntry {
    code: string;
    challengerName: string;
    challengerScore: {
      score: number;
      maxScore: number;
      scorePercent: number;
      accuracyPercent: number;
      durationSeconds: number;
    } | null;
    markingScheme: {
      presetId: string;
      label: string;
      correctMarks: number;
      negativeMarks: number;
      timerMode: 'timed' | 'untimed';
      durationMinutes: number;
      instantFeedback?: boolean;
    };
    quiz: Record<string, unknown>;
    leaderboard: Array<{
      playerName: string;
      score: number;
      maxScore: number;
      scorePercent: number;
      accuracyPercent: number;
      durationSeconds: number;
      completedAt: string;
    }>;
    createdAt: string;
  }

  const challengeStore = new Map<string, StoredChallengeEntry>();
  try {
    if (fs.existsSync(CHALLENGES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CHALLENGES_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.code === 'string') {
            challengeStore.set(item.code.toUpperCase(), item as StoredChallengeEntry);
          }
        }
      }
    }
  } catch {
    // start with fresh map if file missing or unreadable
  }

  const persistChallenges = () => {
    try {
      const dir = path.dirname(CHALLENGES_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const entries = Array.from(challengeStore.values()).slice(-400);
      fs.writeFileSync(CHALLENGES_FILE, JSON.stringify(entries), 'utf8');
    } catch {
      // non-fatal on ephemeral filesystems
    }
  };

  const generateChallengeCode = (): string => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = crypto.randomBytes(6);
      let code = 'SQ-';
      for (let i = 0; i < 6; i++) {
        code += alphabet[bytes[i] % alphabet.length];
      }
      if (!challengeStore.has(code)) return code;
    }
    return `SQ-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  };

  app.post('/api/challenges', (req, res) => {
    try {
      const body = req.body ?? {};
      const quiz = body.quiz;
      if (!quiz || typeof quiz !== 'object' || !Array.isArray(quiz.questions) || quiz.questions.length === 0) {
        res.status(400).json({ error: 'A valid quiz with at least 1 question is required.' });
        return;
      }

      const challengerName =
        typeof body.challengerName === 'string' && body.challengerName.trim()
          ? body.challengerName.trim().slice(0, 48)
          : 'StudyQuiz Student';

      const rawScheme = body.markingScheme ?? {};
      const correctMarks =
        typeof rawScheme.correctMarks === 'number' && rawScheme.correctMarks > 0
          ? Math.min(10, rawScheme.correctMarks)
          : 1;
      const negativeMarks =
        typeof rawScheme.negativeMarks === 'number' && rawScheme.negativeMarks >= 0
          ? Math.min(10, rawScheme.negativeMarks)
          : 0;
      const durationMinutes =
        typeof rawScheme.durationMinutes === 'number' && rawScheme.durationMinutes >= 1
          ? Math.min(240, Math.round(rawScheme.durationMinutes))
          : Math.max(10, quiz.questions.length * 2);

      const markingScheme = {
        presetId: typeof rawScheme.presetId === 'string' ? rawScheme.presetId : 'board',
        label: typeof rawScheme.label === 'string' ? rawScheme.label.slice(0, 60) : 'Exam Mode',
        correctMarks,
        negativeMarks,
        timerMode: (rawScheme.timerMode === 'untimed' ? 'untimed' : 'timed') as 'timed' | 'untimed',
        durationMinutes,
        instantFeedback: Boolean(rawScheme.instantFeedback),
      };

      let challengerScore: StoredChallengeEntry['challengerScore'] = null;
      const leaderboard: StoredChallengeEntry['leaderboard'] = [];
      if (body.challengerScore && typeof body.challengerScore === 'object') {
        const s = body.challengerScore;
        challengerScore = {
          score: Number(s.score) || 0,
          maxScore: Number(s.maxScore) || quiz.questions.length * correctMarks,
          scorePercent: Math.max(0, Math.min(100, Math.round(Number(s.scorePercent) || 0))),
          accuracyPercent: Math.max(0, Math.min(100, Math.round(Number(s.accuracyPercent) || 0))),
          durationSeconds: Math.max(1, Math.round(Number(s.durationSeconds) || 1)),
        };
        leaderboard.push({
          playerName: challengerName,
          ...challengerScore,
          completedAt: new Date().toISOString(),
        });
      }

      const sanitizedQuestions = quiz.questions.slice(0, 100).map((q: Record<string, unknown>, idx: number) => {
        const rawOptions = Array.isArray(q.options) ? q.options : null;
        return {
        id: typeof q.id === 'string' ? q.id : `ch-q-${idx + 1}`,
        question: String(q.question ?? '').slice(0, 600),
        options: rawOptions
          ? [0, 1, 2, 3].map((i) => String(rawOptions[i] ?? '').slice(0, 280))
          : ['A', 'B', 'C', 'D'],
        correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0)),
        explanation: String(q.explanation ?? '').slice(0, 700),
        hint: String(q.hint ?? '').slice(0, 240),
        importance: q.importance === 'high' ? 'high' : 'medium',
        conceptTag: String(q.conceptTag ?? quiz.subject ?? 'General').slice(0, 80),
        sourceLabel: String(q.sourceLabel ?? 'Friend Challenge').slice(0, 80),
        sourceType: 'notes',
        flashcardFront: String(q.flashcardFront ?? q.question ?? '').slice(0, 240),
        flashcardBack: String(q.flashcardBack ?? '').slice(0, 240),
        bookmarked: false,
        attempts: 0,
        wrongCount: 0,
        skippedCount: 0,
        lastAnsweredCorrect: null,
        spacedRepetition: {
          intervalDays: 1,
          easeFactor: 2.5,
          repetitions: 0,
          nextReviewAt: new Date().toISOString(),
        },
        createdAt: new Date().toISOString(),
        };
      });

      const code = generateChallengeCode();
      const nowIso = new Date().toISOString();
      const entry: StoredChallengeEntry = {
        code,
        challengerName,
        challengerScore,
        markingScheme,
        quiz: {
          id: `challenge-${code.toLowerCase()}`,
          title: String(quiz.title ?? 'Friend Challenge Quiz').slice(0, 120),
          subject: String(quiz.subject ?? 'General').slice(0, 60),
          language: String(quiz.language ?? 'Hindi').slice(0, 40),
          pinned: false,
          captureCount: 1,
          questions: sanitizedQuestions,
          attemptHistory: [],
          bestScorePercent: null,
          authorName: challengerName,
          isCommunity: false,
          isShared: false,
          sourceSummary: `Friend Challenge by ${challengerName} (${code})`,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        leaderboard,
        createdAt: nowIso,
      };

      challengeStore.set(code, entry);
      if (challengeStore.size > 400) {
        const oldestKey = challengeStore.keys().next().value;
        if (oldestKey) challengeStore.delete(oldestKey);
      }
      persistChallenges();

      res.json({ challenge: entry });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create friend challenge.',
      });
    }
  });

  app.get('/api/challenges/:code', (req, res) => {
    const rawCode = String(req.params.code || '').trim().toUpperCase();
    const normalized = rawCode.startsWith('SQ-') ? rawCode : `SQ-${rawCode.replace(/^SQ-?/i, '')}`;
    const entry = challengeStore.get(rawCode) ?? challengeStore.get(normalized);
    if (!entry) {
      res.status(404).json({
        error: `Challenge "${rawCode}" was not found or has expired. Ask your friend to generate a fresh link.`,
      });
      return;
    }
    res.json({ challenge: entry });
  });

  app.post('/api/challenges/:code/score', (req, res) => {
    const rawCode = String(req.params.code || '').trim().toUpperCase();
    const normalized = rawCode.startsWith('SQ-') ? rawCode : `SQ-${rawCode.replace(/^SQ-?/i, '')}`;
    const entry = challengeStore.get(rawCode) ?? challengeStore.get(normalized);
    if (!entry) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    const body = req.body ?? {};
    const playerName =
      typeof body.playerName === 'string' && body.playerName.trim()
        ? body.playerName.trim().slice(0, 48)
        : 'Challenger';
    const nextRow = {
      playerName,
      score: Number(body.score) || 0,
      maxScore: Number(body.maxScore) || 10,
      scorePercent: Math.max(0, Math.min(100, Math.round(Number(body.scorePercent) || 0))),
      accuracyPercent: Math.max(0, Math.min(100, Math.round(Number(body.accuracyPercent) || 0))),
      durationSeconds: Math.max(1, Math.round(Number(body.durationSeconds) || 1)),
      completedAt: new Date().toISOString(),
    };

    entry.leaderboard.push(nextRow);
    entry.leaderboard.sort(
      (a, b) =>
        b.scorePercent - a.scorePercent ||
        b.score - a.score ||
        a.durationSeconds - b.durationSeconds
    );
    entry.leaderboard = entry.leaderboard.slice(0, 50);
    persistChallenges();

    res.json({ challenge: entry });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyQuiz AI full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StudyQuiz AI server:', err);
  process.exit(1);
});
