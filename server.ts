import 'dotenv/config';
import express, { type Request } from 'express';
import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  normalizeLeaderboardEntry,
  sortChallengeLeaderboard,
  type ChallengeLeaderboardEntry,
} from './src/types/challenge.ts';
import { attachLiveAssistantWebSocket } from './server/liveAssistant.ts';
import {
  attachWhiteboardLiveTutorWebSocket,
  extractWhiteboardQuestionFromImages,
  generateSmartboardFallbackLesson,
  prepareWhiteboardSolution,
} from './server/whiteboardLiveTutor.ts';
import { registerSmartboardRoutes } from './server/smartboardAi.ts';
import {
  answerLectureBargeInDoubt,
  generateInteractiveLecture,
} from './server/jeetTeacherEngine.ts';
import {
  extractValidUserGeminiKey,
  getUserGeminiKeyFromRequest,
  hasInvalidUserGeminiKeyHeader,
  runWithUserGeminiKey,
} from './server/requestGeminiContext.ts';

import { createGeminiClientForRequest } from './server/aiClientFactory.ts';

/**
 * Resolves a per-request GoogleGenAI client in memory using the optional
 * `x-user-gemini-key` header, falling back safely to `process.env.GEMINI_API_KEY`.
 * Automatically sends `x-goog-api-key` cleanly for Google's new `AQ.` keys.
 * NEVER logs or persists the user's API key.
 */
export function getGeminiClientForRequest(req: Request): GoogleGenAI {
  const userKey = getUserGeminiKeyFromRequest(req);
  return createGeminiClientForRequest(userKey, { apiVersion: 'v1beta' }).ai;
}
import { generateVoiceSyncedBoardLesson } from './server/liveLessonGenerator.ts';
import { detectStudentDepthMode } from './server/tutorPedagogyEngine.ts';
import {
  extractImagesBatchWithLiveAPI,
  type ExtractImageInput,
} from './server/liveVisionExtractor.ts';
import {
  FriendlyApiError,
  streamFastStudyChat,
  type StreamChatImage,
  type StreamChatMessage,
} from './server/geminiStream.ts';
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
  analyzeVideoLinkWithGemini,
  askVideoTopicWithGemini,
  chatWithStudyAiRouter,
  clearAllModelCooldowns,
  curateImportantFlashcardsWithGemini,
  explainQuestionDoubtWithGemini,
  explainQuestionFullWithRouter,
  extractQuestionsWithGemini,
  generateStructuredQuizWithGemini,
  getAiRouterStatusSnapshot,
  getGeminiClient,
  isDisallowedModelId,
  synthesizeHindiSpeechWithRouter,
  type StudyImageInput,
  type VideoQuestionCountModeType,
  type VideoStudyActionType,
} from './server/gemini.ts';
import {
  createAndRunBackgroundJob,
  deleteBackgroundJobForClient,
  getBackgroundJobForClient,
  listBackgroundJobsForClient,
  sanitizeClientKey,
  type BackgroundJobKind,
} from './server/jobManager.ts';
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
  listPublicSharedQuizzes,
  listQuizzes,
  publishPublicSharedQuiz,
  recordQuizAttempt,
  recordWeakPracticeAttempt,
  resetToSeedData,
  resetUserName,
  restoreFromBackupSnapshot,
  setUserProfile,
  unpublishPublicSharedQuiz,
  updateAppSettings,
  updateQuestionState,
  updateQuizMeta,
} from './server/store.ts';
import {
  CLASS_DEFINITIONS,
  EDUCATION_BOARDS,
  getSubjectsForClassAndBoard,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  normalizeBoardId,
} from './src/data/subjectsSyllabus.ts';
import {
  generateAndSaveChapterSection,
  generateChapterQuizWithAi,
  getChapterLearningBundle,
  getSubjectsModelAssignmentsList,
  markInteractiveGenerationStart,
  markLiveUserActivity,
  resolveChapterTarget,
  startChapterBatchGeneration,
  verifyChapterSectionWithAi,
} from './server/subjectsAi.ts';
import { subjectsAutopilot } from './server/subjectsAutoGenerator.ts';
import { subjectsGlobalSyncEngine } from './server/subjectsCloudSync.ts';
import { subjectsStore } from './server/subjectsStore.ts';
import type {
  ChapterAiContext,
  ChapterProgressSummary,
  ChapterQuizDifficulty,
  ChapterQuizFocus,
  ChapterSectionRecord,
  LearningSectionType,
  QuizExamMode,
  ReviewRating,
  SourceType,
} from './src/types.ts';

function sanitizeChapterAiContext(raw: unknown): ChapterAiContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const chapterName = typeof r.chapterName === 'string' ? r.chapterName.trim().slice(0, 140) : '';
  if (!chapterName) return null;
  return {
    classId: typeof r.classId === 'string' ? r.classId.trim().slice(0, 64) : 'class-10',
    classLabel: typeof r.classLabel === 'string' ? r.classLabel.trim().slice(0, 60) : 'Class 10',
    boardId: normalizeBoardId(typeof r.boardId === 'string' ? r.boardId : 'bseb'),
    boardName: typeof r.boardName === 'string' ? r.boardName.trim().slice(0, 80) : 'BSEB (Bihar Board)',
    subjectId: typeof r.subjectId === 'string' ? r.subjectId.trim().slice(0, 64) : 'science',
    subjectName: typeof r.subjectName === 'string' ? r.subjectName.trim().slice(0, 80) : 'Science',
    partId: typeof r.partId === 'string' && r.partId.trim() ? r.partId.trim().slice(0, 64) : null,
    partName: typeof r.partName === 'string' && r.partName.trim() ? r.partName.trim().slice(0, 80) : null,
    chapterId: typeof r.chapterId === 'string' ? r.chapterId.trim().slice(0, 80) : '',
    chapterNumber: Math.max(1, Math.min(99, Number(r.chapterNumber) || 1)),
    chapterName,
    textbookReference:
      typeof r.textbookReference === 'string' ? r.textbookReference.trim().slice(0, 180) : '',
    syllabusTopics: Array.isArray(r.syllabusTopics)
      ? r.syllabusTopics
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 180))
          .slice(0, 24)
      : [],
    sectionsDigest: Array.isArray(r.sectionsDigest)
      ? r.sectionsDigest
          .filter(
            (item): item is { sectionType: LearningSectionType; title: string; excerpt: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              isValidLearningSectionType((item as { sectionType?: unknown }).sectionType) &&
              typeof (item as { title?: unknown }).title === 'string' &&
              typeof (item as { excerpt?: unknown }).excerpt === 'string'
          )
          .slice(0, 7)
          .map((item) => ({
            sectionType: item.sectionType,
            title: item.title.trim().slice(0, 80),
            excerpt: item.excerpt.trim().slice(0, 2200),
          }))
      : [],
  };
}

function isValidLearningSectionType(val: unknown): val is LearningSectionType {
  return (
    typeof val === 'string' &&
    (LEARNING_SECTIONS_ORDER as readonly string[]).includes(val)
  );
}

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
  let raw = err instanceof Error ? err.message : String(err);

  // Unwrap raw JSON error strings from upstream Google GenAI SDK responses
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string; status?: string; code?: number };
        message?: string;
      };
      if (parsed?.error?.message && typeof parsed.error.message === 'string') {
        raw = parsed.error.message;
      } else if (parsed?.message && typeof parsed.message === 'string') {
        raw = parsed.message;
      }
    } catch {
      // keep raw message
    }
  }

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
  if (/invalid json payload|not valid json|unexpected token/i.test(raw)) {
    return {
      status: 502,
      message: 'AI returned an unreadable response for this video. Please tap once more to retry.',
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

function getClientIp(req: express.Request): string {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(ip).slice(0, 64);
}

function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message: string;
  skipForValidUserKey?: boolean;
}): express.RequestHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const MAX_BUCKETS = 5000;

  return (req, res, next) => {
    if (options.skipForValidUserKey && getUserGeminiKeyFromRequest(req)) {
      next();
      return;
    }
    const now = Date.now();
    if (buckets.size > MAX_BUCKETS) {
      for (const [key, entry] of buckets.entries()) {
        if (entry.resetAt <= now) buckets.delete(key);
      }
      if (buckets.size > MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest) buckets.delete(oldest);
      }
    }

    const bucketKey = `${options.keyPrefix}:${getClientIp(req)}`;
    const existing = buckets.get(bucketKey);
    if (!existing || existing.resetAt <= now) {
      buckets.set(bucketKey, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: options.message });
      return;
    }
    next();
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Permissive CORS before all routes and body parsers so cross-origin Android APK requests and preflights always succeed
  const ALLOWED_CORS_HEADERS = [
    'Content-Type',
    'Authorization',
    'x-user-gemini-key',
    'X-Requested-With',
    'X-StudyQuiz-Client-Id',
    'Cache-Control',
    'Pragma',
  ].join(',');
  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Per-request in-memory BYOK routing (NEVER logs or persists user API keys; NEVER falls back to owner key on malformed header)
  app.use((req, res, next) => {
    if (hasInvalidUserGeminiKeyHeader(req)) {
      res.status(401).json({
        error: 'Your saved personal Gemini API key appears invalid. Please update or remove it in Settings > SECRETS.',
      });
      return;
    }
    const userKey = getUserGeminiKeyFromRequest(req);
    runWithUserGeminiKey(userKey, () => next());
  });

  const aiRateLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 45,
    keyPrefix: 'ai',
    message: 'Too many AI requests right now. Please wait a minute and try again.',
    skipForValidUserKey: true,
  });

  // Live Key Verification Endpoint (NEVER log or persist req.body.apiKey)
  app.post('/api/verify-user-key', aiRateLimiter, async (req, res) => {
    const apiKey = extractValidUserGeminiKey(req.body?.apiKey);
    if (!apiKey) {
      return res.status(400).json({
        valid: false,
        error: 'API key is not working: Invalid format (must start with AQ. or AIza).',
      });
    }

    const sanitize = (text: string): string => text.split(apiKey).join('[REDACTED]');
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'OK' }] }],
          generationConfig: { maxOutputTokens: 4 },
        }),
        signal: AbortSignal.timeout(15_000),
      });

      const rawBody = await response.text();
      type GeminiVerifyResponse = {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        error?: { code?: number; status?: string; message?: string; details?: unknown };
      };
      const parseVerifyResponse = (text: string): GeminiVerifyResponse | null => {
        if (!text) return null;
        try {
          return JSON.parse(text) as GeminiVerifyResponse;
        } catch {
          return null;
        }
      };
      const parsed = parseVerifyResponse(rawBody);

      if (!response.ok) {
        const googleStatus = parsed?.error?.status ? sanitize(String(parsed.error.status)) : '';
        const googleMessage = parsed?.error?.message
          ? sanitize(String(parsed.error.message))
          : sanitize(rawBody.slice(0, 500) || response.statusText || 'Unknown error');
        const loggedPayload = parsed
          ? sanitize(JSON.stringify(parsed))
          : sanitize(rawBody.slice(0, 1000));

        console.error(
          `[verify-user-key] Google API error (HTTP ${response.status}${googleStatus ? ` ${googleStatus}` : ''}): ${loggedPayload}`
        );

        const detail = googleStatus
          ? `${googleStatus} (${response.status}): ${googleMessage}`
          : `HTTP ${response.status}: ${googleMessage}`;

        return res.status(401).json({
          valid: false,
          error: `API key is not working: ${detail}`,
        });
      }

      if (Array.isArray(parsed?.candidates) && parsed.candidates.length > 0) {
        return res.json({ valid: true });
      }

      console.error(
        `[verify-user-key] Empty candidates in Google API response: ${sanitize(rawBody.slice(0, 500))}`
      );
      return res.status(401).json({
        valid: false,
        error: 'API key is not working: Empty response from Gemini API.',
      });
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      const safeMsg = sanitize(rawMsg);
      console.error(`[verify-user-key] Request error: ${safeMsg}`);
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return res.status(401).json({
        valid: false,
        error: `API key is not working: ${isTimeout ? 'Verification request timed out. Please try again.' : safeMsg || 'Verification request failed.'}`,
      });
    }
  });
  const adminAuthLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 10,
    keyPrefix: 'admin-auth',
    message: 'Too many admin authentication attempts. Please try again in 15 minutes.',
  });
  const challengeLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 30,
    keyPrefix: 'challenge',
    message: 'Too many challenge requests. Please wait a moment and try again.',
  });
  const mobileAuthLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 15,
    keyPrefix: 'mobile-auth',
    message: 'Too many sign-in relay requests. Please wait a moment and try again.',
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

  app.post('/api/mobile-auth/complete', mobileAuthLimiter, (req, res) => {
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
    if (mobileAuthPendingTokens.has(state)) {
      res.status(409).json({ error: 'Auth state already used.' });
      return;
    }

    mobileAuthPendingTokens.set(state, {
      idToken,
      accessToken,
      createdAt: Date.now(),
    });
    res.json({ ok: true });
  });

  app.get('/api/mobile-auth/poll', mobileAuthLimiter, (req, res) => {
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
    res.json({ ok: true });
  });

  let cachedLatestRelease: { expiresAt: number; payload: Record<string, unknown> } | null = null;
  app.get('/api/app/latest-release', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (cachedLatestRelease && Date.now() < cachedLatestRelease.expiresAt) {
      res.json(cachedLatestRelease.payload);
      return;
    }

    const repo = (process.env.GITHUB_REPO || 'ashish7-sys/Smart-Study-Quiz-Ai').trim();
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
          versionName: versionName || String(fallbackManifest?.versionName || '1.3.2'),
          versionCode: codeMatch ? Number.parseInt(codeMatch[1], 10) : undefined,
          apkUrl:
            apkAsset?.browser_download_url ||
            `https://github.com/${repo}/releases/latest/download/StudyQuiz-AI-signed.apk`,
          releasePageUrl: data.html_url || `https://github.com/${repo}/releases/latest`,
          apiBaseUrl: String(
            fallbackManifest?.apiBaseUrl ||
              'https://ais-pre-t2ddydp2sfh2gcp5a6gs64-129876694118.asia-southeast1.run.app'
          ),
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

  app.get('/api/stats', requireAdmin, (_req, res) => {
    res.json(getStudyProfileStats());
  });

  app.patch('/api/profile', requireAdmin, (req, res) => {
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

  app.delete('/api/profile', requireAdmin, (_req, res) => {
    const stats = resetUserName();
    res.json({ stats });
  });

  app.get('/api/settings', requireAdmin, (_req, res) => {
    res.json({ settings: getAppSettings() });
  });

  app.patch('/api/settings', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const settings = updateAppSettings(body);
    res.json({ settings });
  });

  // --- Student Data Backup & Restore (Legacy server DB protected by admin auth) ---
  app.get('/api/backup', requireAdmin, (_req, res) => {
    res.json(getDbSnapshotForExport());
  });

  app.post('/api/backup/restore', requireAdmin, (req, res) => {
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

  // --- Quiz Files CRUD (Legacy server DB protected by admin auth; users sync via localOfflineStore + Firestore) ---
  app.get('/api/quizzes', requireAdmin, (_req, res) => {
    res.json({
      quizzes: listQuizzes(),
      stats: getStudyProfileStats(),
      settings: getAppSettings(),
    });
  });

  app.get('/api/quizzes/:id', requireAdmin, (req, res) => {
    const quiz = getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }
    res.json({ quiz });
  });

  app.post('/api/quizzes', requireAdmin, (req, res) => {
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
  app.post('/api/quizzes/weak-practice', requireAdmin, (req, res) => {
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
  app.post('/api/weak-bank/practice-submit', requireAdmin, (req, res) => {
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
  app.post('/api/quizzes/:id/clone', requireAdmin, (req, res) => {
    const quiz = cloneQuizToMyLibrary(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'Source quiz file not found.' });
      return;
    }
    res.status(201).json({ quiz, stats: getStudyProfileStats() });
  });

  app.patch('/api/quizzes/:id', requireAdmin, (req, res) => {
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

  app.delete('/api/quizzes/:id', requireAdmin, (req, res) => {
    const deleted = deleteQuizFile(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Quiz file not found.' });
      return;
    }
    res.json({ deleted: true, stats: getStudyProfileStats() });
  });

  // --- Background AI Extraction Route (Always generates Hindi Devanagari quiz content) ---
  app.post('/api/quizzes/:id/extract', aiRateLimiter, async (req, res) => {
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
  app.post('/api/quizzes/:id/attempt', requireAdmin, (req, res) => {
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
  app.patch('/api/questions/:questionId', requireAdmin, (req, res) => {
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

  app.delete('/api/questions/:questionId', requireAdmin, (req, res) => {
    const removed = deleteQuestionById(req.params.questionId);
    if (!removed) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    res.json({ deleted: true, stats: getStudyProfileStats() });
  });

  // --- Stage 1 Live API Vision Extractor (Batches of 1–6 compressed images, up to 20 per message) ---
  app.post('/api/ai-chat/extract-images', aiRateLimiter, async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const body = req.body ?? {};
      const rawImages = Array.isArray(body.images) ? body.images : [];
      const isTranslateMode = body.isTranslateMode === true;

      if (rawImages.length === 0) {
        res.status(400).json({ error: 'No images provided for extraction.' });
        return;
      }
      if (rawImages.length > 6) {
        res.status(400).json({ error: 'Maximum 6 images allowed per extraction batch.' });
        return;
      }

      const sanitized: ExtractImageInput[] = [];
      for (let idx = 0; idx < rawImages.length; idx += 1) {
        const item = rawImages[idx] as Record<string, unknown> | null;
        if (!item || typeof item !== 'object') continue;
        const data = typeof item.data === 'string' ? item.data.trim() : '';
        if (typeof item.mimeType === 'string' && !ALLOWED_MIME_TYPES.has(item.mimeType)) {
          continue;
        }
        const mimeType =
          typeof item.mimeType === 'string' && ALLOWED_MIME_TYPES.has(item.mimeType)
            ? (item.mimeType as ExtractImageInput['mimeType'])
            : 'image/jpeg';
        if (data.length < 20 || data.length > 6_000_000) continue;

        sanitized.push({
          index:
            typeof item.index === 'number' && Number.isFinite(item.index)
              ? Math.max(0, Math.min(100, Math.round(item.index)))
              : idx,
          label:
            typeof item.label === 'string' && item.label.trim()
              ? item.label.trim().slice(0, 120)
              : `Image ${idx + 1}`,
          mimeType,
          data,
        });
      }

      if (sanitized.length === 0) {
        res.status(400).json({ error: 'Please provide valid compressed JPEG, PNG, or WebP image data.' });
        return;
      }

      const results = await extractImagesBatchWithLiveAPI(sanitized, {
        isTranslateMode,
        concurrency: 3,
      });

      res.json({ results });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Full StudyQuiz AI Chatbot Route (Doubts, Photos & Instant Quiz Creation) ---
  app.post('/api/chat', aiRateLimiter, async (req, res) => {
    markLiveUserActivity(15_000);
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

      const extractedImageContext =
        typeof body.extractedImageContext === 'string'
          ? body.extractedImageContext.trim().slice(0, 60_000)
          : '';

      if (
        sanitizedMessages.length === 0 &&
        sanitizedImages.length === 0 &&
        extractedImageContext.length === 0
      ) {
        res.status(400).json({ error: 'Please send a message or attach at least one image.' });
        return;
      }

      const settings = getAppSettings();
      const forceQuiz = body.forceQuiz === true;
      const questionCount =
        typeof body.questionCount === 'number' && Number.isFinite(body.questionCount)
          ? Math.min(200, Math.max(1, Math.round(body.questionCount)))
          : undefined;
      const serverProfile = getStudyProfileStats();
      const callerUserName =
        typeof body.userName === 'string' && body.userName.trim()
          ? body.userName.trim().slice(0, 60)
          : serverProfile.userName || null;
      const callerStudentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 80)
          : serverProfile.studentClass || null;
      const pastChatsMemory =
        typeof body.pastChatsMemory === 'string' && body.pastChatsMemory.trim()
          ? body.pastChatsMemory.trim().slice(0, 3500)
          : null;
      const avoidQuestions = Array.isArray(body.avoidQuestions)
        ? body.avoidQuestions
            .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
            .map((q: string) => q.trim().slice(0, 180))
            .slice(0, 60)
        : undefined;

      const chapterContext = sanitizeChapterAiContext(body.chapterContext);

      const chatResult = await chatWithStudyAiRouter({
        messages: sanitizedMessages,
        images: sanitizedImages,
        extractedImageContext: extractedImageContext || undefined,
        forceQuiz,
        questionCount,
        userName: callerUserName,
        studentClass: callerStudentClass,
        pastChatsMemory,
        avoidQuestions,
        chapterContext,
      });

      if (
        chatResult.mode === 'quiz' &&
        chatResult.extracted &&
        chatResult.extracted.questions.length > 0
      ) {
        const nowIso = new Date().toISOString();
        const quizId = `quiz-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const hasPhotoSource = sanitizedImages.length > 0 || extractedImageContext.length > 0;
        const sourceLabel = hasPhotoSource ? 'AI Chat · Photo Quiz' : 'StudyQuiz AI Chat';
        const fullQuestions = chatResult.extracted.questions.map((cand, idx) => {
          const opts = Array.isArray(cand.options) ? cand.options : [];
          const normalizedOpts: [string, string, string, string] = [
            String(opts[0] ?? 'Option A'),
            String(opts[1] ?? 'Option B'),
            String(opts[2] ?? 'Option C'),
            String(opts[3] ?? 'Option D'),
          ];
          const safeCorrect = Math.min(3, Math.max(0, Number(cand.correctIndex) || 0));
          return {
            id: `q-chat-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            question: String(cand.question || '').trim(),
            options: normalizedOpts,
            correctIndex: safeCorrect,
            explanation: String(cand.explanation || '').trim(),
            hint: String(cand.hint || '').trim(),
            importance: cand.importance === 'high' ? ('high' as const) : ('medium' as const),
            conceptTag: String(cand.conceptTag || chatResult.extracted?.detectedSubject || 'General'),
            sourceLabel,
            sourceType: hasPhotoSource ? ('photos' as const) : ('notes' as const),
            flashcardFront: String(cand.flashcardFront || cand.question || '').trim(),
            flashcardBack: String(cand.flashcardBack || normalizedOpts[safeCorrect] || '').trim(),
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
          };
        });
        const createdQuiz = {
          id: quizId,
          title: chatResult.extracted.suggestedTitle || 'AI Chat Study Quiz',
          subject: chatResult.extracted.detectedSubject || 'General',
          language: chatResult.extracted.detectedLanguage || 'auto',
          createdAt: nowIso,
          updatedAt: nowIso,
          pinned: false,
          captureCount: 1,
          bestScorePercent: null,
          isShared: settings.autoShareQuizzes,
          sharedAt: null,
          authorName: callerUserName || 'Student',
          authorClass: callerStudentClass || 'All Classes',
          isCommunity: false,
          sourceSummary: sourceLabel,
          questions: fullQuestions,
          attemptHistory: [],
        };

        res.json({
          mode: 'quiz',
          reply: chatResult.reply,
          chatTitle: chatResult.chatTitle,
          createdQuiz,
          sources: chatResult.sources,
          webGrounded: chatResult.webGrounded,
          modelUsed: chatResult.modelUsed,
          modelLabel: chatResult.modelLabel,
          poolUsed: chatResult.poolUsed,
        });
        return;
      }

      res.json({
        mode: 'chat',
        reply: chatResult.reply,
        chatTitle: chatResult.chatTitle,
        createdQuiz: null,
        sources: chatResult.sources,
        webGrounded: chatResult.webGrounded,
        modelUsed: chatResult.modelUsed,
        modelLabel: chatResult.modelLabel,
        poolUsed: chatResult.poolUsed,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Instant Gemini-Style SSE Streaming Chat Route (gemini-2.5-flash + thinkingBudget: 0) ---
  app.post('/api/ai-chat/stream', aiRateLimiter, async (req, res) => {
    markLiveUserActivity(15_000);
    const body = req.body ?? {};
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const sanitizedMessages: StreamChatMessage[] = rawMessages
      .slice(-14)
      .filter(
        (m: unknown): m is { role: 'user' | 'assistant'; text: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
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
    const sanitizedImages: StreamChatImage[] = [];
    for (const item of rawImages.slice(0, 4)) {
      if (
        item &&
        typeof item.data === 'string' &&
        item.data.length > 20 &&
        typeof item.mimeType === 'string' &&
        ALLOWED_MIME_TYPES.has(item.mimeType)
      ) {
        sanitizedImages.push({
          mimeType: item.mimeType as StreamChatImage['mimeType'],
          data: item.data,
          label: typeof item.label === 'string' ? item.label.slice(0, 80) : undefined,
        });
      }
    }

    const extractedImageContext =
      typeof body.extractedImageContext === 'string'
        ? body.extractedImageContext.trim().slice(0, 60_000)
        : '';

    if (
      sanitizedMessages.length === 0 &&
      sanitizedImages.length === 0 &&
      extractedImageContext.length === 0
    ) {
      res.status(400).json({ error: 'Message or image is required.' });
      return;
    }

    const systemInstruction =
      typeof body.systemInstruction === 'string' && body.systemInstruction.trim()
        ? body.systemInstruction.trim().slice(0, 12_000)
        : undefined;
    const serverProfile = getStudyProfileStats();
    const callerUserName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 60)
        : serverProfile.userName || null;
    const callerStudentClass =
      typeof body.studentClass === 'string' && body.studentClass.trim()
        ? body.studentClass.trim().slice(0, 80)
        : serverProfile.studentClass || null;
    const pastChatsMemory =
      typeof body.pastChatsMemory === 'string' && body.pastChatsMemory.trim()
        ? body.pastChatsMemory.trim().slice(0, 3500)
        : null;
    const chapterContext = sanitizeChapterAiContext(body.chapterContext);

    // Standard SSE headers + disable proxy buffering (essential on Render/Nginx)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let closed = false;

    const sendEvent = (payload: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // IMPORTANT: On Node 18+ POST requests with express.json(), `req` emits 'close' as soon as the
    // request body is consumed (NOT when the client disconnects). Always watch `res.on('close')`!
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    try {
      const result = await streamFastStudyChat({
        messages: sanitizedMessages,
        images: sanitizedImages,
        extractedImageContext: extractedImageContext || undefined,
        chapterContext,
        userName: callerUserName,
        studentClass: callerStudentClass,
        pastChatsMemory,
        systemInstruction,
        signal: abortController.signal,
        onChunk: (deltaText) => {
          sendEvent({ type: 'chunk', text: deltaText });
        },
      });

      sendEvent({
        type: 'done',
        modelUsed: result.modelUsed,
        modelLabel: result.modelLabel,
        chatTitle: result.chatTitle,
      });
    } catch (err) {
      const friendly =
        err instanceof FriendlyApiError
          ? err
          : new FriendlyApiError(
              'Too many requests or temporary connection error. Please try again in a few seconds.',
              500,
              true
            );

      sendEvent({
        type: 'error',
        message: friendly.message,
        statusCode: friendly.statusCode,
        retryable: friendly.retryable,
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Hinata Live Assistant — Instant Connection Prewarm on Popup Open
  app.get('/api/assistant/prewarm', (_req, res) => {
    try {
      // Warm up Gemini client initialization in memory immediately when popup opens
      getGeminiClient();
    } catch {
      // ignore if key is configured per-route
    }
    res.json({ ok: true, ready: true, maxPopupImages: 10, timestamp: Date.now() });
  });

  // Hinata Live Assistant — Screen Selection & Rich Formatted Study Q&A (up to 10 images at once in popup!)
  app.post('/api/assistant/screen-ask', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const rawQuestion =
        typeof body.question === 'string' && body.question.trim()
          ? body.question
          : typeof body.prompt === 'string'
            ? body.prompt
            : '';
      const question = rawQuestion.trim().slice(0, 2000);
      const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg';
      const defaultMimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
        rawMime === 'image/png' || rawMime === 'image/webp' ? rawMime : 'image/jpeg';

      // Collect up to 10 attached popup images (from body.images[] and/or single body.imageBase64)
      const MAX_POPUP_IMAGES = 10;
      const images: StudyImageInput[] = [];
      const seenHashes = new Set<string>();

      if (Array.isArray(body.images)) {
        for (let i = 0; i < body.images.length && images.length < MAX_POPUP_IMAGES; i += 1) {
          const item = body.images[i] as Record<string, unknown> | null;
          if (!item || typeof item !== 'object') continue;
          const rawData =
            typeof item.data === 'string' && item.data.trim()
              ? item.data.trim()
              : typeof item.imageBase64 === 'string' && item.imageBase64.trim()
                ? item.imageBase64.trim()
                : '';
          const cleanData = rawData.replace(/^data:[^;]+;base64,/, '');
          if (cleanData.length <= 20) continue;
          const sig = `${cleanData.length}:${cleanData.slice(0, 48)}:${cleanData.slice(-48)}`;
          if (seenHashes.has(sig)) continue;
          seenHashes.add(sig);

          const itemMimeRaw = typeof item.mimeType === 'string' ? item.mimeType : defaultMimeType;
          const itemMime: 'image/jpeg' | 'image/png' | 'image/webp' =
            itemMimeRaw === 'image/png' || itemMimeRaw === 'image/webp' ? itemMimeRaw : 'image/jpeg';
          images.push({
            mimeType: itemMime,
            data: cleanData,
            label:
              typeof item.label === 'string' && item.label.trim()
                ? item.label.trim().slice(0, 80)
                : `Popup Image #${images.length + 1}`,
          });
        }
      }

      if (imageBase64.length > 20 && images.length < MAX_POPUP_IMAGES) {
        const cleanSingle = imageBase64.replace(/^data:[^;]+;base64,/, '');
        const sig = `${cleanSingle.length}:${cleanSingle.slice(0, 48)}:${cleanSingle.slice(-48)}`;
        if (!seenHashes.has(sig)) {
          seenHashes.add(sig);
          images.push({
            mimeType: defaultMimeType,
            data: cleanSingle,
            label: images.length === 0 ? 'Selected Screen Region' : `Popup Image #${images.length + 1}`,
          });
        }
      }

      const extractedImageContext =
        typeof body.extractedImageContext === 'string' && body.extractedImageContext.trim()
          ? body.extractedImageContext.trim().slice(0, 24000)
          : undefined;

      if (!question && images.length === 0 && !extractedImageContext) {
        res.status(400).json({ error: 'Please select a screen region, attach up to 10 images, or ask a question.' });
        return;
      }

      const history = Array.isArray(body.history)
        ? body.history
            .filter(
              (m: unknown): m is { role: 'user' | 'assistant'; text: string } =>
                Boolean(m) &&
                typeof m === 'object' &&
                ((m as { role?: unknown }).role === 'user' ||
                  (m as { role?: unknown }).role === 'assistant') &&
                typeof (m as { text?: unknown }).text === 'string'
            )
            .slice(-6)
        : [];

      const promptText =
        question ||
        (images.length > 1
          ? `Look closely at all ${images.length} attached images/screen selections and respond naturally based on what is shown: if it is a question, MCQ, or problem, solve it clearly; otherwise reply directly and naturally without forcing an unnecessary breakdown.`
          : 'Look closely at this selected screen/image and respond naturally based on what is shown: if it is a question, MCQ, or problem, solve it clearly; otherwise reply directly and naturally without forcing an unnecessary breakdown.');

      const serverProfile = getStudyProfileStats();
      const chatResult = await chatWithStudyAiRouter({
        messages: [...history, { role: 'user', text: promptText }],
        images,
        extractedImageContext,
        forceQuiz: false,
        fastAssistantMode: true,
        userName:
          typeof body.userName === 'string' && body.userName.trim()
            ? body.userName.trim().slice(0, 60)
            : serverProfile.userName || null,
        studentClass:
          typeof body.studentClass === 'string' && body.studentClass.trim()
            ? body.studentClass.trim().slice(0, 80)
            : serverProfile.studentClass || null,
        pastChatsMemory:
          typeof body.pastChatsMemory === 'string' && body.pastChatsMemory.trim()
            ? body.pastChatsMemory.trim().slice(0, 3500)
            : null,
      });

      res.json({
        reply: chatResult.reply,
        sources: chatResult.sources,
        webGrounded: chatResult.webGrounded,
        modelUsed: chatResult.modelUsed,
        modelLabel: chatResult.modelLabel,
        poolUsed: chatResult.poolUsed,
        attachedImageCount: images.length,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Stateless Study Material Extraction Preview (Photos, Camera, Video Frames, PDFs, Docs) ---
  app.post('/api/study/extract-preview', aiRateLimiter, async (req, res) => {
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
  app.post('/api/study/generate-quiz', aiRateLimiter, async (req, res) => {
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
      const examMode: QuizExamMode =
        body.examMode === 'board_prediction' || body.examMode === 'pyq_official'
          ? body.examMode
          : 'normal';
      const boardName =
        typeof body.boardName === 'string' ? body.boardName.trim().slice(0, 80) : undefined;
      const avoidQuestions = Array.isArray(body.avoidQuestions)
        ? body.avoidQuestions
            .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
            .map((q: string) => q.trim().slice(0, 180))
            .slice(0, 60)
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
        examMode,
        boardName,
        avoidQuestions,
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
        sources: generated.sources,
        webGrounded: generated.webGrounded,
        modelUsed: generated.modelUsed,
        modelLabel: generated.modelLabel,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Video Link Study Analyzer (YouTube Native Multimodal + Public URL Context) ---
  app.post('/api/video/analyze', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const videoUrl =
        typeof body.videoUrl === 'string' ? body.videoUrl.trim().slice(0, 1000) : '';
      const rawAction = typeof body.action === 'string' ? body.action.trim() : '';
      const validActions: VideoStudyActionType[] = [
        'make_quiz',
        'explain',
        'important_questions',
        'important_quiz',
        'summarize',
      ];
      if (!videoUrl) {
        res.status(400).json({ error: 'Please paste a YouTube or public lecture video link first.' });
        return;
      }
      if (!validActions.includes(rawAction as VideoStudyActionType)) {
        res.status(400).json({ error: 'Invalid video study action selected.' });
        return;
      }

      const additionalComment =
        typeof body.additionalComment === 'string'
          ? body.additionalComment.trim().slice(0, 1000)
          : '';
      const validQuestionModes: VideoQuestionCountModeType[] = [
        '10',
        '20',
        '50',
        '70',
        '100',
        'max',
        'all_from_video',
        'other',
      ];
      const questionMode: VideoQuestionCountModeType = validQuestionModes.includes(
        body.questionMode as VideoQuestionCountModeType
      )
        ? (body.questionMode as VideoQuestionCountModeType)
        : '20';
      const rawCount = Number(body.questionCount);
      const questionCount = Number.isFinite(rawCount)
        ? Math.min(500, Math.max(5, Math.round(rawCount)))
        : 20;
      const studentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 60)
          : getStudyProfileStats().studentClass;

      const rawCached =
        body.cachedMaterial && typeof body.cachedMaterial === 'object'
          ? (body.cachedMaterial as Record<string, unknown>)
          : null;
      const cachedMaterial =
        rawCached &&
        typeof rawCached.extractedMaterial === 'string' &&
        rawCached.extractedMaterial.trim().length >= 160
          ? {
              videoTitle:
                typeof rawCached.videoTitle === 'string'
                  ? rawCached.videoTitle.trim().slice(0, 200)
                  : undefined,
              detectedSubject:
                typeof rawCached.detectedSubject === 'string'
                  ? rawCached.detectedSubject.trim().slice(0, 80)
                  : undefined,
              detectedLanguage:
                typeof rawCached.detectedLanguage === 'string'
                  ? rawCached.detectedLanguage.trim().slice(0, 40)
                  : undefined,
              durationSeconds:
                typeof rawCached.durationSeconds === 'number' &&
                Number.isFinite(rawCached.durationSeconds)
                  ? rawCached.durationSeconds
                  : null,
              summary:
                typeof rawCached.summary === 'string'
                  ? rawCached.summary.trim().slice(0, 3000)
                  : undefined,
              topicsCovered: Array.isArray(rawCached.topicsCovered)
                ? rawCached.topicsCovered
                    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
                    .slice(0, 40)
                : undefined,
              extractedMaterial: rawCached.extractedMaterial.trim().slice(0, 120_000),
            }
          : null;

      const analyzed = await analyzeVideoLinkWithGemini({
        videoUrl,
        action: rawAction as VideoStudyActionType,
        additionalComment,
        questionMode,
        questionCount,
        studentClass,
        cachedMaterial,
      });

      const nowIso = new Date().toISOString();
      const mapVideoQuestion = (
        d: NonNullable<typeof analyzed.questions>[number],
        idx: number,
        prefix: string
      ) => ({
        id: `${prefix}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        question: d.question,
        options: d.options,
        correctIndex: d.correctIndex,
        explanation: d.explanation,
        hint: d.hint,
        importance: d.importance,
        isImportantFlashcard: d.isImportantFlashcard,
        importanceReason: d.importanceReason,
        conceptTag: d.conceptTag,
        sourceLabel: d.sourceLabel || analyzed.videoTitle,
        sourceType: 'video' as const,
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
      });

      const normalizedQuestions = Array.isArray(analyzed.questions)
        ? analyzed.questions.map((d, idx) => mapVideoQuestion(d, idx, 'vid'))
        : undefined;
      const normalizedQuizParts = Array.isArray(analyzed.quizParts)
        ? analyzed.quizParts.map((part) => ({
            partNumber: part.partNumber,
            totalParts: part.totalParts,
            title: part.title,
            questions: part.questions.map((d, idx) =>
              mapVideoQuestion(d, idx, `vidp${part.partNumber}`)
            ),
          }))
        : undefined;

      res.json({
        action: analyzed.action,
        videoUrl: analyzed.videoUrl,
        videoId: analyzed.videoId,
        sourceKind: analyzed.sourceKind,
        videoTitle: analyzed.videoTitle,
        durationSeconds: analyzed.durationSeconds,
        segmentsProcessed: analyzed.segmentsProcessed,
        totalSegments: analyzed.totalSegments,
        detectedSubject: analyzed.detectedSubject,
        detectedLanguage: analyzed.detectedLanguage,
        suggestedTitle: analyzed.suggestedTitle,
        summary: analyzed.summary,
        topicsCovered: analyzed.topicsCovered,
        extractedMaterial: analyzed.extractedMaterial,
        fromCloudCache: analyzed.fromCloudCache,
        markdownContent: analyzed.markdownContent,
        importantQuestions: analyzed.importantQuestions,
        questions: normalizedQuestions,
        quizParts: normalizedQuizParts,
        modelUsed: analyzed.modelUsed,
        modelLabel: analyzed.modelLabel,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Video Link Follow-Up "Ask" Route (Q&A & Custom Tasks on Analyzed Video Topic) ---
  app.post('/api/video/ask', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2000) : '';
      if (!prompt) {
        res.status(400).json({ error: 'Please type a question or task about this video topic.' });
        return;
      }

      const history = Array.isArray(body.history)
        ? body.history
            .slice(-10)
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
              text: m.text.trim().slice(0, 3000),
            }))
        : [];

      const topicsCovered = Array.isArray(body.topicsCovered)
        ? body.topicsCovered
            .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
            .slice(0, 30)
            .map((t: string) => t.trim().slice(0, 140))
        : undefined;

      const studentClass =
        typeof body.studentClass === 'string' && body.studentClass.trim()
          ? body.studentClass.trim().slice(0, 60)
          : getStudyProfileStats().studentClass;

      const asked = await askVideoTopicWithGemini({
        prompt,
        videoTitle:
          typeof body.videoTitle === 'string' ? body.videoTitle.trim().slice(0, 240) : undefined,
        videoUrl:
          typeof body.videoUrl === 'string' ? body.videoUrl.trim().slice(0, 1000) : undefined,
        detectedSubject:
          typeof body.detectedSubject === 'string'
            ? body.detectedSubject.trim().slice(0, 80)
            : undefined,
        detectedLanguage:
          typeof body.detectedLanguage === 'string'
            ? body.detectedLanguage.trim().slice(0, 40)
            : undefined,
        summary:
          typeof body.summary === 'string' ? body.summary.trim().slice(0, 3500) : undefined,
        topicsCovered,
        responseContext:
          typeof body.responseContext === 'string'
            ? body.responseContext.trim().slice(0, 20_000)
            : undefined,
        extractedMaterial:
          typeof body.extractedMaterial === 'string'
            ? body.extractedMaterial.trim().slice(0, 45_000)
            : undefined,
        history,
        studentClass,
      });

      res.json(asked);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Universal Persistent Background AI Job Queue (Survives App Close & Offline Disconnect) ---
  const VALID_BG_JOB_KINDS: BackgroundJobKind[] = [
    'chat',
    'video_analyze',
    'generate_quiz',
    'extract_preview',
    'explain_question',
    'ask_tutor',
    'curate_flashcards',
  ];

  const getReqClientKey = (req: express.Request): string | null =>
    sanitizeClientKey(req.headers['x-studyquiz-client-id']) ??
    sanitizeClientKey((req.body as { clientKey?: unknown } | undefined)?.clientKey);

  app.post('/api/jobs/submit', aiRateLimiter, (req, res) => {
    try {
      const clientKey = getReqClientKey(req);
      if (!clientKey) {
        res.status(400).json({ error: 'Missing or invalid client identifier for background task.' });
        return;
      }

      const body = req.body ?? {};
      const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
      if (!VALID_BG_JOB_KINDS.includes(kind as BackgroundJobKind)) {
        res.status(400).json({ error: 'Unsupported background task type.' });
        return;
      }

      const label =
        typeof body.label === 'string' && body.label.trim()
          ? body.label.trim().slice(0, 140)
          : 'AI Study Task';
      const payload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<
        string,
        unknown
      >;
      const meta =
        body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)
          ? (body.meta as Record<string, unknown>)
          : undefined;

      const buildRunner = (): ((
        updateProgress: (message: string) => void
      ) => Promise<unknown>) => {
        switch (kind as BackgroundJobKind) {
          case 'chat': {
            const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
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

            const rawImages = Array.isArray(payload.images) ? payload.images : [];
            const sanitizedImages: StudyImageInput[] = [];
            for (const item of rawImages.slice(0, 4)) {
              const rec = item as Record<string, unknown> | null;
              if (
                rec &&
                typeof rec.data === 'string' &&
                rec.data.length > 20 &&
                typeof rec.mimeType === 'string' &&
                ALLOWED_MIME_TYPES.has(rec.mimeType)
              ) {
                sanitizedImages.push({
                  mimeType: rec.mimeType as StudyImageInput['mimeType'],
                  data: rec.data,
                  label: typeof rec.label === 'string' ? rec.label.slice(0, 80) : undefined,
                });
              }
            }
            const extractedImageContext =
              typeof payload.extractedImageContext === 'string'
                ? payload.extractedImageContext.trim().slice(0, 60_000)
                : '';

            if (
              sanitizedMessages.length === 0 &&
              sanitizedImages.length === 0 &&
              extractedImageContext.length === 0
            ) {
              throw new Error('Please send a message or attach at least one image.');
            }
            const settings = getAppSettings();
            const forceQuiz = payload.forceQuiz === true;
            const questionCount =
              typeof payload.questionCount === 'number' && Number.isFinite(payload.questionCount)
                ? Math.min(200, Math.max(1, Math.round(payload.questionCount)))
                : undefined;
            const serverProfile = getStudyProfileStats();
            const callerUserName =
              typeof payload.userName === 'string' && payload.userName.trim()
                ? payload.userName.trim().slice(0, 60)
                : serverProfile.userName || null;
            const callerStudentClass =
              typeof payload.studentClass === 'string' && payload.studentClass.trim()
                ? payload.studentClass.trim().slice(0, 80)
                : serverProfile.studentClass || null;
            const pastChatsMemory =
              typeof payload.pastChatsMemory === 'string' && payload.pastChatsMemory.trim()
                ? payload.pastChatsMemory.trim().slice(0, 3500)
                : null;
            const avoidQuestions = Array.isArray(payload.avoidQuestions)
              ? payload.avoidQuestions
                  .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
                  .map((q: string) => q.trim().slice(0, 180))
                  .slice(0, 60)
              : undefined;

            const chapterContext = sanitizeChapterAiContext(payload.chapterContext);

            return async () => {
              const chatResult = await chatWithStudyAiRouter({
                messages: sanitizedMessages,
                images: sanitizedImages,
                extractedImageContext: extractedImageContext || undefined,
                forceQuiz,
                questionCount,
                userName: callerUserName,
                studentClass: callerStudentClass,
                pastChatsMemory,
                avoidQuestions,
                chapterContext,
              });
              if (
                chatResult.mode === 'quiz' &&
                chatResult.extracted &&
                chatResult.extracted.questions.length > 0
              ) {
                const nowIso = new Date().toISOString();
                const quizId = `quiz-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
                const hasPhotoSource =
                  sanitizedImages.length > 0 || extractedImageContext.length > 0;
                const sourceLabel = hasPhotoSource
                  ? 'AI Chat · Photo Quiz'
                  : 'StudyQuiz AI Chat';
                const fullQuestions = chatResult.extracted.questions.map((cand, idx) => {
                  const opts = Array.isArray(cand.options) ? cand.options : [];
                  const normalizedOpts: [string, string, string, string] = [
                    String(opts[0] ?? 'Option A'),
                    String(opts[1] ?? 'Option B'),
                    String(opts[2] ?? 'Option C'),
                    String(opts[3] ?? 'Option D'),
                  ];
                  const safeCorrect = Math.min(3, Math.max(0, Number(cand.correctIndex) || 0));
                  return {
                    id: `q-chat-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                    question: String(cand.question || '').trim(),
                    options: normalizedOpts,
                    correctIndex: safeCorrect,
                    explanation: String(cand.explanation || '').trim(),
                    hint: String(cand.hint || '').trim(),
                    importance: cand.importance === 'high' ? ('high' as const) : ('medium' as const),
                    isImportantFlashcard: Boolean(cand.isImportantFlashcard),
                    importanceReason: cand.importanceReason,
                    conceptTag: String(
                      cand.conceptTag || chatResult.extracted?.detectedSubject || 'General'
                    ),
                    sourceLabel,
                    sourceType: hasPhotoSource ? ('photo' as const) : ('notes' as const),
                    flashcardFront: String(cand.flashcardFront || cand.question || '').trim(),
                    flashcardBack: String(
                      cand.flashcardBack || normalizedOpts[safeCorrect] || ''
                    ).trim(),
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
                  };
                });
                const createdQuiz = {
                  id: quizId,
                  title: chatResult.extracted.suggestedTitle || 'AI Chat Study Quiz',
                  subject: chatResult.extracted.detectedSubject || 'General',
                  language: chatResult.extracted.detectedLanguage || 'auto',
                  createdAt: nowIso,
                  updatedAt: nowIso,
                  pinned: false,
                  captureCount: 1,
                  bestScorePercent: null,
                  isShared: settings.autoShareQuizzes,
                  sharedAt: null,
                  authorName: callerUserName || 'Student',
                  isCommunity: false,
                  sourceSummary: sourceLabel,
                  questions: fullQuestions,
                  attemptHistory: [],
                };
                return {
                  mode: 'quiz',
                  reply: chatResult.reply,
                  chatTitle: chatResult.chatTitle,
                  createdQuiz,
                  sources: chatResult.sources,
                  webGrounded: chatResult.webGrounded,
                  modelUsed: chatResult.modelUsed,
                  modelLabel: chatResult.modelLabel,
                  poolUsed: chatResult.poolUsed,
                };
              }
              return {
                mode: 'chat',
                reply: chatResult.reply,
                chatTitle: chatResult.chatTitle,
                createdQuiz: null,
                sources: chatResult.sources,
                webGrounded: chatResult.webGrounded,
                modelUsed: chatResult.modelUsed,
                modelLabel: chatResult.modelLabel,
                poolUsed: chatResult.poolUsed,
              };
            };
          }

          case 'video_analyze': {
            const videoUrl =
              typeof payload.videoUrl === 'string' ? payload.videoUrl.trim().slice(0, 1000) : '';
            const rawAction = typeof payload.action === 'string' ? payload.action.trim() : '';
            const validActions: VideoStudyActionType[] = [
              'make_quiz',
              'explain',
              'important_questions',
              'important_quiz',
              'summarize',
            ];
            if (!videoUrl) {
              throw new Error('Please paste a YouTube or public lecture video link first.');
            }
            if (!validActions.includes(rawAction as VideoStudyActionType)) {
              throw new Error('Invalid video study action selected.');
            }
            const additionalComment =
              typeof payload.additionalComment === 'string'
                ? payload.additionalComment.trim().slice(0, 1000)
                : '';
            const validQuestionModes: VideoQuestionCountModeType[] = [
              '10',
              '20',
              '50',
              '70',
              '100',
              'max',
              'all_from_video',
              'other',
            ];
            const questionMode: VideoQuestionCountModeType = validQuestionModes.includes(
              payload.questionMode as VideoQuestionCountModeType
            )
              ? (payload.questionMode as VideoQuestionCountModeType)
              : '20';
            const rawCount = Number(payload.questionCount);
            const questionCount = Number.isFinite(rawCount)
              ? Math.min(500, Math.max(5, Math.round(rawCount)))
              : 20;
            const studentClass =
              typeof payload.studentClass === 'string' && payload.studentClass.trim()
                ? payload.studentClass.trim().slice(0, 60)
                : getStudyProfileStats().studentClass;

            const rawCached =
              payload.cachedMaterial && typeof payload.cachedMaterial === 'object'
                ? (payload.cachedMaterial as Record<string, unknown>)
                : null;
            const cachedMaterial =
              rawCached &&
              typeof rawCached.extractedMaterial === 'string' &&
              rawCached.extractedMaterial.trim().length >= 160
                ? {
                    videoTitle:
                      typeof rawCached.videoTitle === 'string'
                        ? rawCached.videoTitle.trim().slice(0, 200)
                        : undefined,
                    detectedSubject:
                      typeof rawCached.detectedSubject === 'string'
                        ? rawCached.detectedSubject.trim().slice(0, 80)
                        : undefined,
                    detectedLanguage:
                      typeof rawCached.detectedLanguage === 'string'
                        ? rawCached.detectedLanguage.trim().slice(0, 40)
                        : undefined,
                    durationSeconds:
                      typeof rawCached.durationSeconds === 'number' &&
                      Number.isFinite(rawCached.durationSeconds)
                        ? rawCached.durationSeconds
                        : null,
                    summary:
                      typeof rawCached.summary === 'string'
                        ? rawCached.summary.trim().slice(0, 3000)
                        : undefined,
                    topicsCovered: Array.isArray(rawCached.topicsCovered)
                      ? rawCached.topicsCovered
                          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
                          .slice(0, 40)
                      : undefined,
                    extractedMaterial: rawCached.extractedMaterial.trim().slice(0, 120_000),
                  }
                : null;

            return async (updateProgress) => {
              const analyzed = await analyzeVideoLinkWithGemini({
                videoUrl,
                action: rawAction as VideoStudyActionType,
                additionalComment,
                questionMode,
                questionCount,
                studentClass,
                cachedMaterial,
                onProgress: updateProgress,
              });
              const nowIso = new Date().toISOString();
              const mapVideoQuestion = (
                d: NonNullable<typeof analyzed.questions>[number],
                idx: number,
                prefix: string
              ) => ({
                id: `${prefix}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
                question: d.question,
                options: d.options,
                correctIndex: d.correctIndex,
                explanation: d.explanation,
                hint: d.hint,
                importance: d.importance,
                isImportantFlashcard: d.isImportantFlashcard,
                importanceReason: d.importanceReason,
                conceptTag: d.conceptTag,
                sourceLabel: d.sourceLabel || analyzed.videoTitle,
                sourceType: 'video' as const,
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
              });

              const normalizedQuestions = Array.isArray(analyzed.questions)
                ? analyzed.questions.map((d, idx) => mapVideoQuestion(d, idx, 'vid'))
                : undefined;
              const normalizedQuizParts = Array.isArray(analyzed.quizParts)
                ? analyzed.quizParts.map((part) => ({
                    partNumber: part.partNumber,
                    totalParts: part.totalParts,
                    title: part.title,
                    questions: part.questions.map((d, idx) =>
                      mapVideoQuestion(d, idx, `vidp${part.partNumber}`)
                    ),
                  }))
                : undefined;

              return {
                action: analyzed.action,
                videoUrl: analyzed.videoUrl,
                videoId: analyzed.videoId,
                sourceKind: analyzed.sourceKind,
                videoTitle: analyzed.videoTitle,
                durationSeconds: analyzed.durationSeconds,
                segmentsProcessed: analyzed.segmentsProcessed,
                totalSegments: analyzed.totalSegments,
                detectedSubject: analyzed.detectedSubject,
                detectedLanguage: analyzed.detectedLanguage,
                suggestedTitle: analyzed.suggestedTitle,
                summary: analyzed.summary,
                topicsCovered: analyzed.topicsCovered,
                extractedMaterial: analyzed.extractedMaterial,
                fromCloudCache: analyzed.fromCloudCache,
                markdownContent: analyzed.markdownContent,
                importantQuestions: analyzed.importantQuestions,
                questions: normalizedQuestions,
                quizParts: normalizedQuizParts,
                modelUsed: analyzed.modelUsed,
                modelLabel: analyzed.modelLabel,
              };
            };
          }

          case 'generate_quiz': {
            const subject =
              typeof payload.subject === 'string' ? payload.subject.trim().slice(0, 80) : '';
            const studentClass =
              typeof payload.studentClass === 'string'
                ? payload.studentClass.trim().slice(0, 60)
                : '';
            const chapter =
              typeof payload.chapter === 'string' ? payload.chapter.trim().slice(0, 120) : '';
            const language =
              typeof payload.language === 'string' && payload.language.trim()
                ? payload.language.trim().slice(0, 60)
                : 'Hindi';
            const rawCount = Number(payload.questionCount);
            const questionCount = Number.isFinite(rawCount)
              ? Math.min(100, Math.max(1, Math.round(rawCount)))
              : 10;
            const availableChapters = Array.isArray(payload.availableChapters)
              ? payload.availableChapters.map(String).slice(0, 30)
              : undefined;
            const examMode: QuizExamMode =
              payload.examMode === 'board_prediction' || payload.examMode === 'pyq_official'
                ? payload.examMode
                : 'normal';
            const boardName =
              typeof payload.boardName === 'string'
                ? payload.boardName.trim().slice(0, 80)
                : undefined;
            const avoidQuestions = Array.isArray(payload.avoidQuestions)
              ? payload.avoidQuestions
                  .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
                  .map((q: string) => q.trim().slice(0, 180))
                  .slice(0, 60)
              : undefined;

            if (!subject || !studentClass || !chapter) {
              throw new Error('Please choose Subject, Class, and Chapter before generating a quiz.');
            }

            return async () => {
              const generated = await generateStructuredQuizWithGemini({
                subject,
                studentClass,
                chapter,
                questionCount,
                languageHint: language,
                availableChapters,
                examMode,
                boardName,
                avoidQuestions,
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
              return {
                questions,
                suggestedTitle: generated.suggestedTitle,
                detectedSubject: generated.detectedSubject,
                detectedLanguage: generated.detectedLanguage || language,
                summary: generated.summary,
                sources: generated.sources,
                webGrounded: generated.webGrounded,
                modelUsed: generated.modelUsed,
                modelLabel: generated.modelLabel,
              };
            };
          }

          case 'extract_preview': {
            const rawFiles = Array.isArray(payload.files)
              ? payload.files
              : Array.isArray(payload.images)
                ? payload.images
                : [];
            const sanitizedMedia: StudyImageInput[] = [];
            for (const item of rawFiles.slice(0, 6)) {
              const rec = item as Record<string, unknown> | null;
              if (
                rec &&
                typeof rec.data === 'string' &&
                rec.data.length > 20 &&
                typeof rec.mimeType === 'string' &&
                ALLOWED_STUDY_MEDIA_MIMES.has(rec.mimeType)
              ) {
                sanitizedMedia.push({
                  mimeType: rec.mimeType as StudyImageInput['mimeType'],
                  data: rec.data,
                  label: typeof rec.label === 'string' ? rec.label.slice(0, 80) : undefined,
                });
              }
            }
            const studyText =
              typeof payload.studyText === 'string' ? payload.studyText.trim().slice(0, 18000) : '';
            if (sanitizedMedia.length === 0 && !studyText) {
              throw new Error(
                'Please upload a photo, video, PDF, or text document to extract questions.'
              );
            }
            const sourceType: SourceType = ALLOWED_SOURCES.has(payload.sourceType as SourceType)
              ? (payload.sourceType as SourceType)
              : 'photo';
            const sourceLabel =
              typeof payload.sourceLabel === 'string' && payload.sourceLabel.trim()
                ? payload.sourceLabel.trim().slice(0, 100)
                : sanitizedMedia[0]?.label || 'Uploaded Study Material';
            const questionCount =
              typeof payload.questionCount === 'number' && Number.isFinite(payload.questionCount)
                ? Math.min(30, Math.max(1, Math.round(payload.questionCount)))
                : 10;
            const studentClass =
              typeof payload.studentClass === 'string' && payload.studentClass.trim()
                ? payload.studentClass.trim().slice(0, 60)
                : null;

            return async () => {
              const extracted = await extractQuestionsWithGemini({
                subject: typeof payload.subject === 'string' ? payload.subject.trim() : '',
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
              return {
                questions,
                suggestedTitle: extracted.suggestedTitle,
                detectedSubject: extracted.detectedSubject,
                detectedLanguage: extracted.detectedLanguage || 'auto',
                summary: extracted.summary,
                modelUsed: extracted.modelUsed,
                modelLabel: extracted.modelLabel,
              };
            };
          }

          case 'explain_question': {
            const question =
              typeof payload.question === 'string' ? payload.question.trim().slice(0, 1200) : '';
            const options = Array.isArray(payload.options)
              ? payload.options.slice(0, 4).map((o) => String(o ?? '').slice(0, 400))
              : [];
            const correctOptionText =
              typeof payload.correctOptionText === 'string'
                ? payload.correctOptionText.trim().slice(0, 400)
                : '';
            if (!question || !correctOptionText) {
              throw new Error('Question and correct option are required for Full Explanation.');
            }
            return () =>
              explainQuestionFullWithRouter({
                question,
                options,
                selectedOptionIndex:
                  typeof payload.selectedOptionIndex === 'number'
                    ? payload.selectedOptionIndex
                    : null,
                selectedOptionText:
                  typeof payload.selectedOptionText === 'string'
                    ? payload.selectedOptionText.slice(0, 400)
                    : undefined,
                correctIndex:
                  typeof payload.correctIndex === 'number' ? payload.correctIndex : undefined,
                correctOptionText,
                subject: typeof payload.subject === 'string' ? payload.subject.slice(0, 80) : undefined,
                conceptTag:
                  typeof payload.conceptTag === 'string' ? payload.conceptTag.slice(0, 120) : undefined,
                existingExplanation:
                  typeof payload.existingExplanation === 'string'
                    ? payload.existingExplanation.slice(0, 1200)
                    : undefined,
                studentClass:
                  typeof payload.studentClass === 'string'
                    ? payload.studentClass.slice(0, 60)
                    : getStudyProfileStats().studentClass,
              });
          }

          case 'ask_tutor': {
            const question =
              typeof payload.question === 'string' ? payload.question.trim().slice(0, 1200) : '';
            const userDoubt =
              typeof payload.userDoubt === 'string' ? payload.userDoubt.trim().slice(0, 800) : '';
            const options = Array.isArray(payload.options)
              ? payload.options.slice(0, 4).map((o) => String(o ?? '').slice(0, 400))
              : [];
            const correctOption =
              typeof payload.correctOption === 'string' ? payload.correctOption.slice(0, 400) : '';
            const explanation =
              typeof payload.explanation === 'string' ? payload.explanation.slice(0, 1200) : '';
            if (!question || !userDoubt) {
              throw new Error('Please type your doubt before asking AI.');
            }
            return () =>
              explainQuestionDoubtWithGemini({
                question,
                options,
                correctOption,
                explanation,
                userDoubt,
                studentClass:
                  typeof payload.studentClass === 'string'
                    ? payload.studentClass.slice(0, 60)
                    : getStudyProfileStats().studentClass,
              });
          }

          case 'curate_flashcards': {
            const rawQuestions = Array.isArray(payload.questions) ? payload.questions : [];
            if (rawQuestions.length === 0) {
              throw new Error('Provide quiz questions to curate important flashcards.');
            }
            const candidates = rawQuestions
              .filter((q: unknown) => q && typeof (q as { id?: unknown }).id === 'string')
              .slice(0, 120)
              .map((q: unknown) => {
                const rec = q as Record<string, unknown>;
                return {
                  id: String(rec.id),
                  question: String(rec.question ?? '').slice(0, 500),
                  answer: String(rec.answer ?? '').slice(0, 300),
                  conceptTag: typeof rec.conceptTag === 'string' ? rec.conceptTag.slice(0, 80) : undefined,
                  importance: typeof rec.importance === 'string' ? rec.importance : undefined,
                  explanation:
                    typeof rec.explanation === 'string' ? rec.explanation.slice(0, 300) : undefined,
                };
              });
            return () =>
              curateImportantFlashcardsWithGemini({
                quizTitle: typeof payload.quizTitle === 'string' ? payload.quizTitle.slice(0, 120) : 'Quiz',
                subject: typeof payload.subject === 'string' ? payload.subject.slice(0, 60) : 'General',
                questions: candidates,
              });
          }
        }
      };

      const runner = buildRunner();
      const job = createAndRunBackgroundJob({
        clientKey,
        kind: kind as BackgroundJobKind,
        label,
        meta,
        runner,
      });

      res.status(202).json({ job });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status === 500 ? 400 : formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/jobs', (req, res) => {
    const clientKey = sanitizeClientKey(req.headers['x-studyquiz-client-id']);
    if (!clientKey) {
      res.status(400).json({ error: 'Missing client identifier.' });
      return;
    }
    res.json({ jobs: listBackgroundJobsForClient(clientKey) });
  });

  app.get('/api/jobs/:id', (req, res) => {
    const clientKey = sanitizeClientKey(req.headers['x-studyquiz-client-id']);
    if (!clientKey) {
      res.status(400).json({ error: 'Missing client identifier.' });
      return;
    }
    const job = getBackgroundJobForClient(String(req.params.id || ''), clientKey);
    if (!job) {
      res.status(404).json({ error: 'Background task not found or expired.' });
      return;
    }
    res.json({ job });
  });

  app.delete('/api/jobs/:id', (req, res) => {
    const clientKey = sanitizeClientKey(req.headers['x-studyquiz-client-id']);
    if (!clientKey) {
      res.status(400).json({ error: 'Missing client identifier.' });
      return;
    }
    const deleted = deleteBackgroundJobForClient(String(req.params.id || ''), clientKey);
    res.json({ deleted });
  });

  // --- AI Important Flashcards Curation (Selects ONLY High-Yield Questions) ---
  app.post('/api/flashcards/curate', aiRateLimiter, async (req, res) => {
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
  app.post('/api/explain-question', aiRateLimiter, async (req, res) => {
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
  app.post('/api/tutor/explain', aiRateLimiter, async (req, res) => {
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
  app.post('/api/tts/speak', aiRateLimiter, async (req, res) => {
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

  app.patch('/api/ai/models', requireAdmin, (req, res) => {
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
    const authenticated = isAdminAuthenticated(req);
    res.json({
      configuredViaEnv: isConfiguredViaEnv(),
      setupRequired: isSetupRequired(),
      authenticated,
      developerEmail: authenticated ? getDeveloperEmail() : '',
      stats: authenticated ? getAdminStorageStats() : null,
    });
  });

  app.post('/api/admin/setup', adminAuthLimiter, (req, res) => {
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

  app.post('/api/admin/login', adminAuthLimiter, (req, res) => {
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
  const CHALLENGES_DATA_DIR = process.env.STUDYQUIZ_DATA_DIR?.trim()
    ? path.resolve(process.env.STUDYQUIZ_DATA_DIR.trim())
    : path.resolve(process.cwd(), 'data');
  const CHALLENGES_FILE = path.resolve(CHALLENGES_DATA_DIR, 'friend-challenges.json');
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
    leaderboard: ChallengeLeaderboardEntry[];
    createdAt: string;
  }

  let firebasePublicConfig: { projectId?: string; firestoreDatabaseId?: string } | null = null;
  try {
    const fbPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(fbPath)) {
      firebasePublicConfig = JSON.parse(fs.readFileSync(fbPath, 'utf8'));
    }
  } catch {
    firebasePublicConfig = null;
  }

  const normalizeStoredChallenge = (raw: StoredChallengeEntry): StoredChallengeEntry => {
    const questions = Array.isArray(raw.quiz?.questions) ? raw.quiz.questions : [];
    const totalCount = Math.max(1, questions.length);
    const normalizedBoard = sortChallengeLeaderboard(
      (Array.isArray(raw.leaderboard) ? raw.leaderboard : []).map((row, idx) =>
        normalizeLeaderboardEntry(row as unknown as Record<string, unknown>, idx, totalCount)
      )
    );
    return {
      ...raw,
      code: String(raw.code || '').trim().toUpperCase(),
      leaderboard: normalizedBoard,
    };
  };

  const challengeStore = new Map<string, StoredChallengeEntry>();
  try {
    if (fs.existsSync(CHALLENGES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CHALLENGES_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.code === 'string') {
            const clean = normalizeStoredChallenge(item as StoredChallengeEntry);
            challengeStore.set(clean.code, clean);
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
      const entries = Array.from(challengeStore.values()).slice(-500);
      const tmpPath = `${CHALLENGES_FILE}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(entries), 'utf8');
      fs.renameSync(tmpPath, CHALLENGES_FILE);
    } catch {
      // non-fatal on ephemeral filesystems
    }
  };

  const decodeFirestoreRestValue = (val: Record<string, unknown> | undefined): unknown => {
    if (!val || typeof val !== 'object') return undefined;
    if ('stringValue' in val) return String(val.stringValue);
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('timestampValue' in val) return String(val.timestampValue);
    if ('nullValue' in val) return null;
    if ('arrayValue' in val) {
      const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })?.values;
      return Array.isArray(arr) ? arr.map((v) => decodeFirestoreRestValue(v)) : [];
    }
    if ('mapValue' in val) {
      const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields ?? {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFirestoreRestValue(v);
      }
      return out;
    }
    return undefined;
  };

  // Recover a shared Friend Challenge from public Firestore /sharedQuizzes/challenge_<code> after Render restart
  const hydrateChallengeFromFirestoreRest = async (
    normalizedCode: string
  ): Promise<StoredChallengeEntry | null> => {
    const projectId = firebasePublicConfig?.projectId;
    if (!projectId) return null;
    const dbId = firebasePublicConfig?.firestoreDatabaseId || '(default)';
    const docId = `challenge_${normalizedCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`.slice(0, 64);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/sharedQuizzes/${encodeURIComponent(docId)}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) return null;
      const docJson = (await response.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      if (!docJson?.fields) return null;
      const data = decodeFirestoreRestValue({ mapValue: { fields: docJson.fields } }) as Record<
        string,
        unknown
      >;
      const rawQuestions = Array.isArray(data.questions)
        ? (data.questions as Array<Record<string, unknown>>)
        : [];
      if (rawQuestions.length === 0) return null;

      const metaParts = String(data.studentClass || '').split('|');
      const isSqc = metaParts[0] === 'SQC';
      const correctMarks = isSqc ? Number(metaParts[1]) || 1 : 1;
      const negativeMarks = isSqc ? Number(metaParts[2]) || 0 : 0;
      const durationMinutes = isSqc
        ? Number(metaParts[3]) || Math.max(10, rawQuestions.length * 2)
        : Math.max(10, rawQuestions.length * 2);
      const timerMode: 'timed' | 'untimed' =
        isSqc && metaParts[4] === 'untimed' ? 'untimed' : 'timed';
      const instantFeedback = isSqc && metaParts[5] === '1';
      const presetId = isSqc && metaParts[6] ? metaParts[6] : 'board';
      const challengerName = String(data.authorName || 'Student').slice(0, 48);
      const createdAtIso =
        typeof data.createdAt === 'string' && data.createdAt
          ? data.createdAt
          : new Date().toISOString();

      let challengerScore: StoredChallengeEntry['challengerScore'] = null;
      const leaderboard: ChallengeLeaderboardEntry[] = [];
      if (isSqc && metaParts[7]) {
        const sp = metaParts[7].split(':');
        if (sp.length >= 5) {
          challengerScore = {
            score: Number(sp[0]) || 0,
            maxScore: Number(sp[1]) || rawQuestions.length * correctMarks,
            scorePercent: Number(sp[2]) || 0,
            accuracyPercent: Number(sp[3]) || 0,
            durationSeconds: Number(sp[4]) || 60,
          };
          leaderboard.push(
            normalizeLeaderboardEntry(
              {
                id: `challenger_${normalizedCode.toLowerCase()}`,
                playerName: challengerName,
                score: challengerScore.score,
                total: rawQuestions.length,
                marks: challengerScore.score,
                maxScore: challengerScore.maxScore,
                maxMarks: challengerScore.maxScore,
                scorePercent: challengerScore.scorePercent,
                accuracyPercent: challengerScore.accuracyPercent,
                timeTakenSeconds: challengerScore.durationSeconds,
                durationSeconds: challengerScore.durationSeconds,
                submittedAt: createdAtIso,
                completedAt: createdAtIso,
                isChallenger: true,
              },
              0,
              rawQuestions.length
            )
          );
        }
      }

      const hydrated: StoredChallengeEntry = {
        code: normalizedCode,
        challengerName,
        challengerScore,
        markingScheme: {
          presetId,
          label: presetId === 'board' ? 'Board Exam' : 'Exam Mode',
          correctMarks,
          negativeMarks,
          timerMode,
          durationMinutes,
          instantFeedback,
        },
        quiz: {
          id: `challenge-${normalizedCode.toLowerCase()}`,
          title: String(data.title || 'Friend Challenge Quiz').slice(0, 120),
          subject: String(data.subject || 'General').slice(0, 60),
          language: String(data.language || 'Hindi').slice(0, 40),
          pinned: false,
          captureCount: 1,
          questions: rawQuestions,
          attemptHistory: [],
          bestScorePercent: null,
          authorName: challengerName,
          isCommunity: false,
          isShared: false,
          sourceSummary: String(data.sourceSummary || `Friend Challenge (${normalizedCode})`),
          createdAt: createdAtIso,
          updatedAt: createdAtIso,
        },
        leaderboard,
        createdAt: createdAtIso,
      };
      challengeStore.set(normalizedCode, hydrated);
      persistChallenges();
      return hydrated;
    } catch {
      return null;
    }
  };

  const findChallengeEntry = async (rawParam: string): Promise<StoredChallengeEntry | null> => {
    const rawCode = String(rawParam || '').trim().toUpperCase();
    if (!rawCode || rawCode.length > 32) return null;
    const normalized = rawCode.startsWith('SQ-') ? rawCode : `SQ-${rawCode.replace(/^SQ-?/i, '')}`;
    const existing = challengeStore.get(rawCode) ?? challengeStore.get(normalized);
    if (existing) {
      return existing;
    }
    return hydrateChallengeFromFirestoreRest(normalized);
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

  app.post('/api/challenges', challengeLimiter, (req, res) => {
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

      const platform: 'app' | 'browser' = body.platform === 'app' ? 'app' : 'browser';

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
      const authoritativeMaxScore = Number((sanitizedQuestions.length * correctMarks).toFixed(2));
      const minPossibleScore = Number((-sanitizedQuestions.length * negativeMarks).toFixed(2));
      let challengerScore: StoredChallengeEntry['challengerScore'] = null;
      const leaderboard: ChallengeLeaderboardEntry[] = [];
      if (body.challengerScore && typeof body.challengerScore === 'object') {
        const s = body.challengerScore;
        const clampedScore = Math.max(
          minPossibleScore,
          Math.min(authoritativeMaxScore, Number(s.score) || 0)
        );
        challengerScore = {
          score: Number(clampedScore.toFixed(2)),
          maxScore: authoritativeMaxScore,
          scorePercent: Math.max(0, Math.min(100, Math.round(Number(s.scorePercent) || 0))),
          accuracyPercent: Math.max(0, Math.min(100, Math.round(Number(s.accuracyPercent) || 0))),
          durationSeconds: Math.max(1, Math.min(86_400, Math.round(Number(s.durationSeconds) || 1))),
        };
        leaderboard.push(
          normalizeLeaderboardEntry(
            {
              id: `challenger_${code.toLowerCase()}`,
              playerName: challengerName,
              score: challengerScore.score,
              total: sanitizedQuestions.length,
              marks: challengerScore.score,
              maxScore: challengerScore.maxScore,
              maxMarks: challengerScore.maxScore,
              scorePercent: challengerScore.scorePercent,
              accuracyPercent: challengerScore.accuracyPercent,
              timeTakenSeconds: challengerScore.durationSeconds,
              durationSeconds: challengerScore.durationSeconds,
              submittedAt: nowIso,
              completedAt: nowIso,
              isChallenger: true,
              platform,
            },
            0,
            sanitizedQuestions.length
          )
        );
      }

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
      if (challengeStore.size > 500) {
        const oldestKey = challengeStore.keys().next().value;
        if (oldestKey) challengeStore.delete(oldestKey);
      }
      persistChallenges();

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({ challenge: entry });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create friend challenge.',
      });
    }
  });

  app.get('/api/challenges/:code', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const entry = await findChallengeEntry(String(req.params.code || ''));
    if (!entry) {
      res.status(404).json({
        error: `Challenge "${String(req.params.code || '').trim().toUpperCase()}" was not found or has expired. Ask your friend to generate a fresh link.`,
      });
      return;
    }
    const cleanEntry = normalizeStoredChallenge(entry);
    res.json({
      challenge: cleanEntry,
      leaderboard: cleanEntry.leaderboard,
    });
  });

  const handleChallengeSubmission = async (
    req: express.Request,
    res: express.Response,
    requireArrayAnswers: boolean
  ) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const entry = await findChallengeEntry(String(req.params.code || ''));
    if (!entry) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }

    const body = req.body ?? {};
    const selectedByQuestionId = new Map<string, number>();

    if (Array.isArray(body.answers)) {
      for (const item of body.answers) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { questionId?: unknown }).questionId === 'string' &&
          typeof (item as { selectedIndex?: unknown }).selectedIndex === 'number' &&
          Number.isInteger((item as { selectedIndex: number }).selectedIndex)
        ) {
          const idx = (item as { selectedIndex: number }).selectedIndex;
          if (idx >= 0 && idx <= 3) {
            selectedByQuestionId.set((item as { questionId: string }).questionId, idx);
          }
        }
      }
    } else if (!requireArrayAnswers && body.answers && typeof body.answers === 'object') {
      for (const [qId, val] of Object.entries(body.answers as Record<string, unknown>)) {
        if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 3) {
          selectedByQuestionId.set(qId, val);
        }
      }
    } else {
      res.status(400).json({
        error: 'Submitted answers array is required for verified challenge scoring.',
      });
      return;
    }

    const playerName =
      typeof body.playerName === 'string' && body.playerName.trim()
        ? body.playerName.trim().slice(0, 48)
        : 'Guest Student';
    const rawDuration =
      typeof body.timeTakenSeconds === 'number'
        ? body.timeTakenSeconds
        : typeof body.durationSeconds === 'number'
          ? body.durationSeconds
          : 1;
    const durationSeconds = Math.max(1, Math.min(86_400, Math.round(Number(rawDuration) || 1)));
    const platform: 'app' | 'browser' = body.platform === 'app' ? 'app' : 'browser';

    // Authoritative server-side grading against stored challenge questions & marking scheme
    const storedQuestions = Array.isArray(entry.quiz?.questions)
      ? (entry.quiz.questions as Array<{ id?: string; correctIndex?: number }>)
      : [];

    const correctMarks = entry.markingScheme?.correctMarks ?? 1;
    const negativeMarks = entry.markingScheme?.negativeMarks ?? 0;
    let correctCount = 0;
    let wrongCount = 0;
    for (const q of storedQuestions) {
      if (!q?.id) continue;
      const selected = selectedByQuestionId.get(q.id);
      if (selected === undefined) continue;
      if (selected === Number(q.correctIndex)) {
        correctCount += 1;
      } else {
        wrongCount += 1;
      }
    }

    const totalCount = Math.max(1, storedQuestions.length);
    const attemptedCount = correctCount + wrongCount;
    const maxScore = Number((totalCount * correctMarks).toFixed(2));
    const rawScore = Number((correctCount * correctMarks - wrongCount * negativeMarks).toFixed(2));
    const scorePercent =
      maxScore > 0 ? Math.max(0, Math.min(100, Math.round((Math.max(0, rawScore) / maxScore) * 100))) : 0;
    const accuracyPercent =
      attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 100) : 0;
    const nowIso = new Date().toISOString();

    const nextRow = normalizeLeaderboardEntry(
      {
        id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        playerName,
        score: rawScore,
        total: totalCount,
        marks: rawScore,
        maxScore,
        maxMarks: maxScore,
        scorePercent,
        accuracyPercent,
        timeTakenSeconds: durationSeconds,
        durationSeconds,
        submittedAt: nowIso,
        completedAt: nowIso,
        isChallenger: false,
        platform,
      },
      entry.leaderboard.length,
      totalCount
    );

    entry.leaderboard = sortChallengeLeaderboard([
      ...entry.leaderboard.map((row, idx) =>
        normalizeLeaderboardEntry(row as unknown as Record<string, unknown>, idx, totalCount)
      ),
      nextRow,
    ]).slice(0, 100);
    persistChallenges();

    const rank = entry.leaderboard.findIndex((r) => r.id === nextRow.id) + 1;

    res.json({
      challenge: entry,
      entry: nextRow,
      rank: rank > 0 ? rank : entry.leaderboard.length,
      leaderboard: entry.leaderboard,
    });
  };

  app.post('/api/challenges/:code/submit', challengeLimiter, (req, res) => {
    void handleChallengeSubmission(req, res, false);
  });

  app.post('/api/challenges/:code/score', challengeLimiter, (req, res) => {
    void handleChallengeSubmission(req, res, true);
  });

  // =========================================================================
  // SUBJECTS & AI LEARNING SYSTEM ROUTES (Persistent Disk + Multi-Model AI)
  // =========================================================================

  app.get('/api/subjects/config', (_req, res) => {
    res.json({
      boards: EDUCATION_BOARDS,
      classes: CLASS_DEFINITIONS,
      sectionsMeta: LEARNING_SECTION_META,
      sectionsOrder: LEARNING_SECTIONS_ORDER,
      modelAssignments: getSubjectsModelAssignmentsList(),
      storageStats: subjectsStore.getStorageStats(),
    });
  });

  app.get('/api/subjects/preferences', (req, res) => {
    const clientKey = sanitizeClientKey(req.header('X-StudyQuiz-Client-Id')) || 'default-client';
    const preference = subjectsStore.getUserPreference(clientKey);
    res.json({ preference });
  });

  app.put('/api/subjects/preferences', (req, res) => {
    const clientKey = sanitizeClientKey(req.header('X-StudyQuiz-Client-Id')) || 'default-client';
    const body = req.body ?? {};
    const classId = typeof body.classId === 'string' ? body.classId.trim().slice(0, 64) : '';
    const classLabel = typeof body.classLabel === 'string' ? body.classLabel.trim().slice(0, 60) : '';
    if (!classId || !classLabel) {
      res.status(400).json({ error: 'classId and classLabel are required.' });
      return;
    }
    const boardId = normalizeBoardId(typeof body.boardId === 'string' ? body.boardId : 'bseb');
    const customClassLabel =
      typeof body.customClassLabel === 'string' && body.customClassLabel.trim()
        ? body.customClassLabel.trim().slice(0, 60)
        : undefined;

    const preference = subjectsStore.saveUserPreference(clientKey, {
      classId,
      classLabel,
      boardId,
      customClassLabel,
    });
    res.json({ preference });
  });

  app.get('/api/subjects/syllabus', (req, res) => {
    const classId =
      typeof req.query.classId === 'string' && req.query.classId.trim()
        ? req.query.classId.trim().slice(0, 64)
        : 'class-10';
    const boardId = normalizeBoardId(
      typeof req.query.boardId === 'string' ? req.query.boardId : 'bseb'
    );
    const classLabel =
      typeof req.query.classLabel === 'string' && req.query.classLabel.trim()
        ? req.query.classLabel.trim().slice(0, 60)
        : CLASS_DEFINITIONS.find((c) => c.id === classId)?.label || 'Class 10';

    const subjects = getSubjectsForClassAndBoard(classId, boardId, classLabel);
    const chapterProgress: Record<string, ChapterProgressSummary> = {};

    for (const subj of subjects) {
      if (subj.hasParts && subj.parts) {
        for (const part of subj.parts) {
          for (const ch of part.chapters) {
            chapterProgress[ch.id] = subjectsStore.getChapterProgress({
              classId,
              classLabel,
              boardId,
              subjectId: subj.id,
              partId: part.id,
              chapterId: ch.id,
            });
          }
        }
      } else if (subj.chapters) {
        for (const ch of subj.chapters) {
          chapterProgress[ch.id] = subjectsStore.getChapterProgress({
            classId,
            classLabel,
            boardId,
            subjectId: subj.id,
            partId: null,
            chapterId: ch.id,
          });
        }
      }
    }

    subjectsAutopilot.ensureRunning();
    res.json({
      classId,
      classLabel,
      boardId,
      subjects,
      chapterProgress,
    });
  });

  app.get('/api/subjects/chapter', (req, res) => {
    try {
      const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : 'class-10';
      const classLabel = typeof req.query.classLabel === 'string' ? req.query.classLabel.trim() : undefined;
      const boardId = normalizeBoardId(typeof req.query.boardId === 'string' ? req.query.boardId : 'bseb');
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const partId =
        typeof req.query.partId === 'string' && req.query.partId.trim() ? req.query.partId.trim() : null;
      const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }
      const bundle = getChapterLearningBundle({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
      });
      res.json({ bundle });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Chapter not found in syllabus.',
      });
    }
  });

  app.get('/api/subjects/chapter/export-data', (req, res) => {
    try {
      const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : 'class-10';
      const classLabel = typeof req.query.classLabel === 'string' ? req.query.classLabel.trim() : undefined;
      const boardId = normalizeBoardId(typeof req.query.boardId === 'string' ? req.query.boardId : 'bseb');
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const partId =
        typeof req.query.partId === 'string' && req.query.partId.trim() ? req.query.partId.trim() : null;
      const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }
      const bundle = getChapterLearningBundle({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
      });
      res.json({ bundle });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Chapter export data unavailable.',
      });
    }
  });

  app.post('/api/subjects/section/generate', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      if (!isValidLearningSectionType(body.sectionType)) {
        res.status(400).json({ error: 'Valid sectionType is required.' });
        return;
      }
      const classId = typeof body.classId === 'string' ? body.classId.trim() : 'class-10';
      const classLabel = typeof body.classLabel === 'string' ? body.classLabel.trim() : undefined;
      const boardId = normalizeBoardId(typeof body.boardId === 'string' ? body.boardId : 'bseb');
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const partId =
        typeof body.partId === 'string' && body.partId.trim() ? body.partId.trim() : null;
      const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }

      const releaseInteractive = markInteractiveGenerationStart();
      try {
        const section = await generateAndSaveChapterSection({
          classId,
          classLabel,
          boardId,
          subjectId,
          partId,
          chapterId,
          sectionType: body.sectionType,
          forceRegenerate: body.forceRegenerate === true,
          skipVerification: body.skipVerification === true,
        });
        subjectsAutopilot.scheduleSeedExport();

        const bundle = getChapterLearningBundle({
          classId,
          classLabel,
          boardId,
          subjectId,
          partId,
          chapterId,
        });

        res.json({ section, bundle });
      } finally {
        releaseInteractive();
      }
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate chapter section.',
      });
    }
  });

  app.post('/api/subjects/section/verify', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      if (!isValidLearningSectionType(body.sectionType)) {
        res.status(400).json({ error: 'Valid sectionType is required.' });
        return;
      }
      const classId = typeof body.classId === 'string' ? body.classId.trim() : 'class-10';
      const classLabel = typeof body.classLabel === 'string' ? body.classLabel.trim() : undefined;
      const boardId = normalizeBoardId(typeof body.boardId === 'string' ? body.boardId : 'bseb');
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const partId =
        typeof body.partId === 'string' && body.partId.trim() ? body.partId.trim() : null;
      const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }

      const target = resolveChapterTarget({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
      });
      const existingSections = subjectsStore.getChapterSectionsMap({
        classId: target.classId,
        classLabel: target.classLabel,
        boardId: target.board.id,
        subjectId: target.subject.id,
        partId: target.part?.id ?? null,
        chapterId: target.chapter.id,
      });
      const sectionType: LearningSectionType = body.sectionType;
      const existingSection = existingSections[sectionType];
      if (!existingSection || !existingSection.content || existingSection.content.trim().length < 40) {
        res.status(400).json({ error: 'Generate and save this section before running verification.' });
        return;
      }

      const section = await verifyChapterSectionWithAi(target, existingSection);

      const bundle = getChapterLearningBundle({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
      });

      res.json({ section, bundle });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to verify chapter section.',
      });
    }
  });

  app.post('/api/subjects/chapter/generate', aiRateLimiter, (req, res) => {
    try {
      const body = req.body ?? {};
      const classId = typeof body.classId === 'string' ? body.classId.trim() : 'class-10';
      const classLabel = typeof body.classLabel === 'string' ? body.classLabel.trim() : undefined;
      const boardId = normalizeBoardId(typeof body.boardId === 'string' ? body.boardId : 'bseb');
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const partId =
        typeof body.partId === 'string' && body.partId.trim() ? body.partId.trim() : null;
      const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }

      const result = startChapterBatchGeneration({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
        retryFailedOnly: body.retryFailedOnly === true,
        forceRegenerate: body.forceRegenerate === true,
      });

      const bundle = getChapterLearningBundle({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
      });

      res.json({
        ...result,
        bundle,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start chapter generation.',
      });
    }
  });

  app.post('/api/subjects/section/hydrate', (req, res) => {
    const incoming = req.body?.section as ChapterSectionRecord | undefined;
    if (
      !incoming ||
      typeof incoming.id !== 'string' ||
      typeof incoming.content !== 'string' ||
      incoming.content.trim().length < 20 ||
      !isValidLearningSectionType(incoming.sectionType)
    ) {
      res.status(400).json({ error: 'Invalid section payload for hydration.' });
      return;
    }
    const saved = subjectsStore.hydrateSectionFromCloudIfNewer(incoming);
    subjectsAutopilot.scheduleSeedExport();
    res.json({ hydrated: true, section: saved });
  });

  // Autonomous Continuous Curriculum Auto-Generator & Global Library Sync Endpoints
  app.get('/api/subjects/autopilot/status', (_req, res) => {
    subjectsAutopilot.ensureRunning();
    res.json(subjectsAutopilot.getStatus());
  });

  app.post('/api/subjects/autopilot/start', (_req, res) => {
    subjectsAutopilot.start();
    res.json(subjectsAutopilot.getStatus());
  });

  app.post('/api/subjects/autopilot/pause', (_req, res) => {
    subjectsAutopilot.pause();
    res.json(subjectsAutopilot.getStatus());
  });

  app.get('/api/subjects/library-snapshot', (req, res) => {
    subjectsAutopilot.ensureRunning();
    const boardIdRaw = typeof req.query.boardId === 'string' ? req.query.boardId.trim() : '';
    const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : undefined;
    const sinceUpdatedAt =
      typeof req.query.sinceUpdatedAt === 'string' ? req.query.sinceUpdatedAt.trim() : undefined;
    const limitNum = Math.min(
      4000,
      Math.max(1, Number(req.query.limit) || 1200)
    );
    const rawSections = subjectsStore.listSavedSections({
      boardId: boardIdRaw ? normalizeBoardId(boardIdRaw) : undefined,
      classId,
      sinceUpdatedAt,
      limit: limitNum,
    });
    const V3_START = '<!-- SQ_SCHEMA_V3_JSON:';
    const V3_END = ':SQ_SCHEMA_V3_END -->';
    const sections = rawSections.map((sec) => {
      const c = sec.content || '';
      const a = c.indexOf(V3_START);
      const b = c.indexOf(V3_END);
      return {
        ...sec,
        content: a >= 0 && b > a ? c.slice(a, b + V3_END.length) : c,
        versionHistory: [],
      };
    });
    const body = JSON.stringify({
      totalReturned: sections.length,
      totalSavedSections: sections.length,
      storage: subjectsStore.getStorageStats(),
      autopilot: subjectsAutopilot.getStatus(),
      sections,
    });
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (acceptEnc.includes('gzip')) {
      const gz = zlib.gzipSync(Buffer.from(body, 'utf-8'));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(gz);
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(body);
  });

  // Real-time Delta Sync Manifest (lightweight chapter counts + timestamps for instant client diffing)
  app.get('/api/subjects/sync-manifest', (_req, res) => {
    subjectsAutopilot.ensureRunning();
    // Ensure subjectsStore has hydrated subjectsGlobalSyncEngine on cold boot
    const savedSections = subjectsStore.listSavedSections();
    let manifest = subjectsGlobalSyncEngine.getManifest();
    if (savedSections.length > manifest.totalCompletedSections) {
      subjectsGlobalSyncEngine.importSectionRecords(savedSections, false);
      manifest = subjectsGlobalSyncEngine.getManifest();
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...manifest,
      autopilot: subjectsAutopilot.getStatus(),
    });
  });

  // Real-time Delta Sync Batch Pull (returns compressed chapter payloads for only missing or stale keys)
  app.post('/api/subjects/sync-pull', (req, res) => {
    const body = req.body ?? {};
    const rawKeys = Array.isArray(body.missingOrStaleKeys)
      ? body.missingOrStaleKeys
      : Array.isArray(body.keys)
        ? body.keys
        : [];
    const requestedKeys = rawKeys
      .filter((k: unknown): k is string => typeof k === 'string' && k.trim().length > 0)
      .slice(0, 120);

    // Ensure sync engine is populated from store if needed
    const savedSections = subjectsStore.listSavedSections();
    if (savedSections.length > subjectsGlobalSyncEngine.getManifest().totalCompletedSections) {
      subjectsGlobalSyncEngine.importSectionRecords(savedSections, false);
    }

    const chapters = subjectsGlobalSyncEngine.getChaptersByKeys(requestedKeys);
    const sections = subjectsGlobalSyncEngine.getSectionsByChapterKeys(requestedKeys);
    const manifest = subjectsGlobalSyncEngine.getManifest();

    const payload = JSON.stringify({
      versionHash: manifest.versionHash,
      totalChapters: chapters.length,
      totalSections: sections.length,
      chapters,
      sections,
    });

    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (acceptEnc.includes('gzip')) {
      const gz = zlib.gzipSync(Buffer.from(payload, 'utf-8'));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(gz);
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(payload);
  });

  // Fast dedicated Vision OCR + diagram bounding box extractor for AI Smartboard (runs BEFORE Live & Steps in ~1s)
  app.post('/api/whiteboard/extract-question', async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images = rawImages
        .filter(
          (i: unknown): i is { data: string; mimeType?: string } =>
            Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
        )
        .slice(0, 4)
        .map((i: { data: string; mimeType?: string }) => ({
          data: i.data,
          mimeType: i.mimeType || 'image/jpeg',
        }));
      const extracted = await extractWhiteboardQuestionFromImages({ prompt, images });
      res.json({ extracted });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not extract question from photo.',
      });
    }
  });

  // Independent Classroom Whiteboard Steps & Full Text Solution generator (One-Shot Live API primary + REST fallback)
  app.post('/api/whiteboard/prepare-solution', async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
      const userInstruction =
        typeof req.body?.userInstruction === 'string' ? req.body.userInstruction : '';
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images = rawImages
        .filter(
          (i: unknown): i is { data: string; mimeType?: string } =>
            Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
        )
        .slice(0, 4)
        .map((i: { data: string; mimeType?: string }) => ({
          data: i.data,
          mimeType: i.mimeType || 'image/jpeg',
        }));
      const studentContext =
        req.body?.studentContext && typeof req.body.studentContext === 'object'
          ? req.body.studentContext
          : undefined;
      const preExtracted =
        req.body?.preExtracted && typeof req.body.preExtracted === 'object'
          ? req.body.preExtracted
          : undefined;
      const solution = await prepareWhiteboardSolution({
        prompt,
        userInstruction,
        images,
        studentContext,
        preExtracted,
      });
      res.json({ solution });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not prepare classroom solution.',
      });
    }
  });

  // Alias endpoint for Smartboard independent Steps & Solution (One-Shot Live API primary + REST fallback)
  app.post('/api/smartboard/steps-solution', async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const prompt =
        typeof req.body?.question === 'string' && req.body.question.trim()
          ? req.body.question
          : typeof req.body?.prompt === 'string'
            ? req.body.prompt
            : '';
      const userInstruction =
        typeof req.body?.userInstruction === 'string' ? req.body.userInstruction : '';
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images = rawImages
        .filter(
          (i: unknown): i is { data: string; mimeType?: string } =>
            Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
        )
        .slice(0, 4)
        .map((i: { data: string; mimeType?: string }) => ({
          data: i.data,
          mimeType: i.mimeType || 'image/jpeg',
        }));
      if (images.length === 0 && typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()) {
        images.push({
          data: req.body.imageBase64,
          mimeType: typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType : 'image/jpeg',
        });
      }
      const studentContext =
        req.body?.studentContext && typeof req.body.studentContext === 'object'
          ? req.body.studentContext
          : undefined;
      const preExtracted =
        req.body?.preExtracted && typeof req.body.preExtracted === 'object'
          ? req.body.preExtracted
          : undefined;
      const solution = await prepareWhiteboardSolution({
        prompt,
        userInstruction,
        images,
        studentContext,
        preExtracted,
      });
      res.json({
        verifiedAnswer: solution.finalAnswer,
        steps: solution.steps,
        fullSolutionMarkdown: solution.fullSolutionMarkdown,
        solution,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not prepare smartboard steps and solution.',
      });
    }
  });

  // Zero-Drop 15-RPM REST endpoint for Voice-Synced Smartboard Live Lesson beats
  app.post('/api/smartboard/live-lesson', async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const questionRaw =
        typeof req.body?.question === 'string' && req.body.question.trim()
          ? req.body.question.trim()
          : typeof req.body?.prompt === 'string'
            ? req.body.prompt.trim()
            : '';
      const userInstruction =
        typeof req.body?.userInstruction === 'string' ? req.body.userInstruction.trim() : '';
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const firstImage = rawImages.find(
        (i: unknown): i is { data: string; mimeType?: string } =>
          Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
      );
      const imageBase64 =
        typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()
          ? req.body.imageBase64.trim()
          : firstImage?.data?.trim();
      const imageMimeType =
        typeof req.body?.imageMimeType === 'string' && req.body.imageMimeType.trim()
          ? req.body.imageMimeType.trim()
          : firstImage?.mimeType || 'image/jpeg';

      const combinedQuestion =
        questionRaw && userInstruction && questionRaw !== userInstruction
          ? `${questionRaw}\n${userInstruction}`
          : questionRaw || userInstruction;

      const language =
        typeof req.body?.language === 'string' && req.body.language.trim()
          ? req.body.language.trim()
          : /[\u0900-\u097F]/.test(combinedQuestion)
            ? 'Hindi'
            : 'Hinglish';

      const depthMode = detectStudentDepthMode(questionRaw || userInstruction, userInstruction);
      const lesson = await generateVoiceSyncedBoardLesson({
        question: combinedQuestion || 'Solve the attached problem step by step',
        imageBase64,
        imageMimeType,
        language,
        depthMode,
      });

      res.json(lesson);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate live board lesson.',
      });
    }
  });

  registerSmartboardRoutes(app);

  // JEET AI-Style Interactive Teacher Mode endpoints
  app.post('/api/tutor/interactive-lecture', aiRateLimiter, async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const { topic, classLevel, language, imageBase64, imageMimeType } = req.body || {};
      const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;

      const payload = await generateInteractiveLecture({
        topic: String(topic || '').slice(0, 600),
        classLevel: classLevel ? String(classLevel).slice(0, 120) : undefined,
        language: language ? String(language).slice(0, 60) : undefined,
        imageBase64: imageBase64 ? String(imageBase64) : undefined,
        imageMimeType: imageMimeType ? String(imageMimeType).slice(0, 60) : undefined,
        userApiKey,
      });

      return res.json(payload);
    } catch (err: unknown) {
      console.error('[JEET Interactive Lecture Error]:', err);
      const formatted = formatApiError(err);
      return res.status(formatted.status).json({
        error: formatted.message || 'Failed to generate interactive lecture',
      });
    }
  });

  app.post('/api/tutor/lecture-doubt', aiRateLimiter, async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const {
        topicTitle,
        currentSceneTitle,
        currentBoardSteps,
        doubtQuestion,
        language,
      } = req.body || {};
      const userApiKey = String(req.header('x-user-gemini-key') || '').trim() || undefined;

      const reply = await answerLectureBargeInDoubt({
        topicTitle: String(topicTitle || '').slice(0, 200),
        currentSceneTitle: String(currentSceneTitle || '').slice(0, 200),
        currentBoardSteps: Array.isArray(currentBoardSteps)
          ? currentBoardSteps.slice(0, 12).map((s) => String(s || '').slice(0, 400))
          : [],
        doubtQuestion: String(doubtQuestion || '').slice(0, 500),
        language: language ? String(language).slice(0, 60) : undefined,
        userApiKey,
      });

      return res.json(reply);
    } catch (err: unknown) {
      console.error('[JEET Lecture Doubt Error]:', err);
      const formatted = formatApiError(err);
      return res.status(formatted.status).json({
        error: formatted.message || 'Failed to answer lecture doubt',
      });
    }
  });

  // Automatic Smartboard REST fallback endpoint (never leaves board blank if Live WS drops)
  app.post('/api/whiteboard-fallback', async (req, res) => {
    markLiveUserActivity(15_000);
    try {
      const prompt =
        typeof req.body?.prompt === 'string'
          ? req.body.prompt
          : typeof req.body?.promptText === 'string'
            ? req.body.promptText
            : '';
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images = rawImages
        .filter(
          (i: unknown): i is { data: string; mimeType?: string } =>
            Boolean(i && typeof i === 'object' && typeof (i as { data?: unknown }).data === 'string')
        )
        .slice(0, 4)
        .map((i: { data: string; mimeType?: string }) => ({
          data: i.data,
          mimeType: i.mimeType || 'image/jpeg',
        }));
      if (images.length === 0 && typeof req.body?.imageBase64 === 'string' && req.body.imageBase64) {
        images.push({
          data: req.body.imageBase64,
          mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg',
        });
      }
      const studentContext =
        req.body?.studentContext && typeof req.body.studentContext === 'object'
          ? req.body.studentContext
          : undefined;
      const lesson = await generateSmartboardFallbackLesson({
        prompt,
        images,
        studentContext,
      });
      res.json({ lesson });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not generate Smartboard fallback lesson.',
      });
    }
  });

  // Global 50+ Question Shared Community Quizzes (Cross-Device & Guest Fallback)
  app.get('/api/shared-quizzes', (_req, res) => {
    res.json({ quizzes: listPublicSharedQuizzes() });
  });

  app.post('/api/shared-quizzes', (req, res) => {
    const incoming = req.body?.quiz;
    if (!incoming || !Array.isArray(incoming.questions) || incoming.questions.length < 50) {
      res.status(400).json({ error: 'Shared quizzes require at least 50 questions.' });
      return;
    }
    const published = publishPublicSharedQuiz(incoming);
    if (!published) {
      res.status(400).json({ error: 'Unable to publish shared quiz.' });
      return;
    }
    res.json({ published: true, quiz: published });
  });

  app.delete('/api/shared-quizzes/:id', (req, res) => {
    const removed = unpublishPublicSharedQuiz(String(req.params.id || ''));
    res.json({ removed });
  });

  app.post('/api/subjects/chapter/quiz', aiRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const classId = typeof body.classId === 'string' ? body.classId.trim() : 'class-10';
      const classLabel =
        typeof body.classLabel === 'string' && body.classLabel.trim()
          ? body.classLabel.trim().slice(0, 60)
          : 'Class 10';
      const boardId = normalizeBoardId(typeof body.boardId === 'string' ? body.boardId : 'bseb');
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const partId =
        typeof body.partId === 'string' && body.partId.trim() ? body.partId.trim() : null;
      const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : '';
      if (!subjectId || !chapterId) {
        res.status(400).json({ error: 'subjectId and chapterId are required.' });
        return;
      }

      const validFocus: ChapterQuizFocus[] = ['important', 'conceptual', 'numerical', 'mixed'];
      const focus: ChapterQuizFocus = validFocus.includes(body.focus) ? body.focus : 'mixed';
      const validDiff: ChapterQuizDifficulty[] = ['easy', 'medium', 'hard', 'board_exam'];
      const difficulty: ChapterQuizDifficulty = validDiff.includes(body.difficulty)
        ? body.difficulty
        : 'board_exam';
      const questionCount = Math.min(100, Math.max(5, Math.round(Number(body.questionCount) || 10)));
      const language = typeof body.language === 'string' ? body.language.trim().slice(0, 40) : 'auto';
      const userName =
        typeof body.userName === 'string' && body.userName.trim()
          ? body.userName.trim().slice(0, 60)
          : null;
      const avoidQuestions = Array.isArray(body.avoidQuestions)
        ? body.avoidQuestions
            .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length > 0)
            .map((q: string) => q.trim().slice(0, 180))
            .slice(0, 60)
        : [];

      const generated = await generateChapterQuizWithAi({
        classId,
        classLabel,
        boardId,
        subjectId,
        partId,
        chapterId,
        focus,
        difficulty,
        questionCount,
        language,
        avoidQuestions,
        userName,
      });

      const settings = getAppSettings();
      const nowIso = new Date().toISOString();
      const quizId = `quiz-subj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const isAllSubjectQuiz = chapterId === '__ALL_SUBJECT__';
      const isAllPartQuiz = chapterId === '__ALL_PART__';
      const scopeLevel = isAllSubjectQuiz ? 'subject' : isAllPartQuiz ? 'part' : 'chapter';
      const scopeTag = `[SQ_SCOPE:${scopeLevel}:${classId.toLowerCase()}:${boardId.toLowerCase()}:${subjectId.toLowerCase()}:${(isAllSubjectQuiz ? '-' : partId || '-').toLowerCase()}:${(isAllSubjectQuiz || isAllPartQuiz ? '-' : chapterId).toLowerCase()}]`;
      const sourceLabel = `Subjects · ${classLabel} (${boardId.toUpperCase()}) ${scopeTag}`;

      const fullQuestions = generated.questions.map((cand, idx) => {
        const opts = Array.isArray(cand.options) ? cand.options : [];
        const normalizedOpts: [string, string, string, string] = [
          String(opts[0] ?? 'Option A'),
          String(opts[1] ?? 'Option B'),
          String(opts[2] ?? 'Option C'),
          String(opts[3] ?? 'Option D'),
        ];
        const safeCorrect = Math.min(3, Math.max(0, Number(cand.correctIndex) || 0));
        return {
          id: `q-subj-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          question: String(cand.question || '').trim(),
          options: normalizedOpts,
          correctIndex: safeCorrect,
          explanation: String(cand.explanation || '').trim(),
          hint: String(cand.hint || '').trim(),
          importance: cand.importance === 'high' ? ('high' as const) : ('medium' as const),
          conceptTag: String(cand.conceptTag || generated.detectedSubject || 'Chapter'),
          sourceLabel: `Subjects · ${classLabel} (${boardId.toUpperCase()})`,
          sourceType: 'notes' as const,
          flashcardFront: String(cand.flashcardFront || cand.question || '').trim(),
          flashcardBack: String(cand.flashcardBack || normalizedOpts[safeCorrect] || '').trim(),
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
        };
      });

      const quiz = {
        id: quizId,
        title: generated.suggestedTitle,
        subject: generated.detectedSubject,
        language: generated.detectedLanguage || 'auto',
        createdAt: nowIso,
        updatedAt: nowIso,
        pinned: false,
        captureCount: 1,
        bestScorePercent: null,
        isShared: fullQuestions.length >= 50 || settings.autoShareQuizzes,
        sharedAt: fullQuestions.length >= 50 ? nowIso : null,
        authorName: userName || 'Student',
        authorClass: `${classLabel} (${boardId.toUpperCase()})`,
        isCommunity: false,
        sourceSummary: sourceLabel,
        questions: fullQuestions,
        attemptHistory: [],
      };

      if (fullQuestions.length >= 50) {
        publishPublicSharedQuiz(quiz);
      }

      res.json({
        quiz,
        summary: generated.summary,
        modelUsed: generated.modelUsed,
        modelLabel: generated.modelLabel,
        usedSavedSectionsCount: generated.usedSavedSectionsCount,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate chapter quiz.',
      });
    }
  });

  // Prevent unmatched /api/* routes from falling through to the SPA index.html catch-all in production
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });

  // Never cache SPA HTML entrypoints so Render/CDN never serves stale challenge bundles
  app.get(['/', '/challenge/:code'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Serve /subjects-seed.json with dynamic HTTP gzip compression (no duplicate .json.gz file in public/ that breaks Android mergeReleaseAssets)
  let cachedSeedMtimeMs = 0;
  let cachedSeedRaw: Buffer | null = null;
  let cachedSeedGz: Buffer | null = null;
  app.get('/subjects-seed.json', (req, res, next) => {
    const publicSeed = path.resolve(process.cwd(), 'public', 'subjects-seed.json');
    const distSeed = path.resolve(process.cwd(), 'dist', 'subjects-seed.json');
    const seedPath = fs.existsSync(publicSeed)
      ? publicSeed
      : fs.existsSync(distSeed)
        ? distSeed
        : null;
    if (!seedPath) {
      next();
      return;
    }
    try {
      const stat = fs.statSync(seedPath);
      if (!cachedSeedRaw || cachedSeedMtimeMs !== stat.mtimeMs) {
        cachedSeedRaw = fs.readFileSync(seedPath);
        cachedSeedGz = zlib.gzipSync(cachedSeedRaw);
        cachedSeedMtimeMs = stat.mtimeMs;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Vary', 'Accept-Encoding');
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (acceptEnc.includes('gzip') && cachedSeedGz) {
        res.setHeader('Content-Encoding', 'gzip');
        res.send(cachedSeedGz);
        return;
      }
      res.send(cachedSeedRaw);
    } catch {
      next();
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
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

  const httpServer = http.createServer(app);
  attachLiveAssistantWebSocket(httpServer);
  attachWhiteboardLiveTutorWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `StudyQuiz AI full-stack server running on http://0.0.0.0:${PORT} (Live WS ready at /ws/live-assistant & /ws/whiteboard-tutor)`
    );
    // Warm-hydrate subjectsStore + subjectsGlobalSyncEngine immediately so /api/subjects/sync-manifest is hot on boot
    try {
      const bootSections = subjectsStore.listSavedSections();
      if (bootSections.length > 0) {
        subjectsGlobalSyncEngine.importSectionRecords(bootSections, false);
      }
    } catch {
      // Non-fatal
    }
    // Auto-start continuous background curriculum generation shortly after boot whenever ungenerated sections remain
    setTimeout(() => {
      subjectsAutopilot.start();
    }, 15_000).unref();
  });
}

startServer().catch((err) => {
  console.error('Failed to start StudyQuiz AI server:', err);
  process.exit(1);
});
