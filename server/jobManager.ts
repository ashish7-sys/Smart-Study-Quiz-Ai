import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type BackgroundJobKind =
  | 'chat'
  | 'video_analyze'
  | 'generate_quiz'
  | 'extract_preview'
  | 'explain_question'
  | 'ask_tutor'
  | 'curate_flashcards';

export type BackgroundJobStatus = 'running' | 'completed' | 'failed';

export interface ServerBackgroundJob {
  id: string;
  clientKey: string;
  kind: BackgroundJobKind;
  label: string;
  status: BackgroundJobStatus;
  progressMessage?: string;
  meta?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

const DATA_DIR = process.env.STUDYQUIZ_DATA_DIR?.trim()
  ? path.resolve(process.env.STUDYQUIZ_DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');
const JOBS_FILE_PATH = path.resolve(DATA_DIR, 'background-jobs.json');
const MAX_STORED_JOBS = 140;
const JOB_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const VALID_CLIENT_KEY_RX = /^[a-zA-Z0-9_-]{8,80}$/;

const jobsMap = new Map<string, ServerBackgroundJob>();
let persistScheduled = false;

export function sanitizeClientKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!VALID_CLIENT_KEY_RX.test(trimmed)) return null;
  return trimmed;
}

function pruneExpiredJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobsMap.entries()) {
    const ts = new Date(job.updatedAt || job.createdAt).getTime();
    if (!Number.isFinite(ts) || ts < cutoff) {
      jobsMap.delete(id);
    }
  }
  if (jobsMap.size > MAX_STORED_JOBS) {
    const sorted = [...jobsMap.values()].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const keepIds = new Set(sorted.slice(0, MAX_STORED_JOBS).map((j) => j.id));
    for (const id of jobsMap.keys()) {
      if (!keepIds.has(id)) jobsMap.delete(id);
    }
  }
}

function persistJobsToDiskNow(): void {
  persistScheduled = false;
  try {
    pruneExpiredJobs();
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload = JSON.stringify({
      version: 1,
      savedAt: new Date().toISOString(),
      jobs: [...jobsMap.values()],
    });
    const tmpPath = `${JOBS_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, JOBS_FILE_PATH);
  } catch (err) {
    console.warn('[jobManager] Could not persist background jobs:', err);
  }
}

function schedulePersist(): void {
  if (persistScheduled) return;
  persistScheduled = true;
  setTimeout(persistJobsToDiskNow, 120);
}

function loadJobsFromDisk(): void {
  try {
    if (!fs.existsSync(JOBS_FILE_PATH)) return;
    const raw = fs.readFileSync(JOBS_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as { jobs?: ServerBackgroundJob[] };
    if (!Array.isArray(parsed?.jobs)) return;
    const nowIso = new Date().toISOString();
    for (const item of parsed.jobs) {
      if (!item || typeof item.id !== 'string' || typeof item.clientKey !== 'string') continue;
      // If server restarted mid-job, convert stale running jobs to failed so client never spins forever
      if (item.status === 'running') {
        jobsMap.set(item.id, {
          ...item,
          status: 'failed',
          error: 'Server restarted while processing this task. Please tap Retry.',
          updatedAt: nowIso,
          completedAt: nowIso,
        });
      } else {
        jobsMap.set(item.id, item);
      }
    }
    pruneExpiredJobs();
  } catch (err) {
    console.warn('[jobManager] Failed to load persisted background jobs:', err);
  }
}

loadJobsFromDisk();

export function createAndRunBackgroundJob(input: {
  clientKey: string;
  kind: BackgroundJobKind;
  label: string;
  meta?: Record<string, unknown>;
  runner: (updateProgress: (message: string) => void) => Promise<unknown>;
}): ServerBackgroundJob {
  const nowIso = new Date().toISOString();
  const id = `job_${crypto.randomBytes(16).toString('hex')}`;
  const job: ServerBackgroundJob = {
    id,
    clientKey: input.clientKey,
    kind: input.kind,
    label: input.label.trim().slice(0, 140) || 'AI Study Task',
    status: 'running',
    progressMessage: 'Starting AI processing on server...',
    meta: input.meta,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  jobsMap.set(id, job);
  persistJobsToDiskNow();

  const updateProgress = (message: string) => {
    const existing = jobsMap.get(id);
    if (!existing || existing.status !== 'running') return;
    jobsMap.set(id, {
      ...existing,
      progressMessage: message.trim().slice(0, 160),
      updatedAt: new Date().toISOString(),
    });
    schedulePersist();
  };

  // Detached execution: survives client disconnect, app close, or mobile internet off!
  void Promise.resolve()
    .then(() => input.runner(updateProgress))
    .then((result) => {
      const doneIso = new Date().toISOString();
      const existing = jobsMap.get(id);
      if (!existing) return;
      jobsMap.set(id, {
        ...existing,
        status: 'completed',
        progressMessage: undefined,
        result,
        error: undefined,
        updatedAt: doneIso,
        completedAt: doneIso,
      });
      schedulePersist();
    })
    .catch((err) => {
      const doneIso = new Date().toISOString();
      const existing = jobsMap.get(id);
      if (!existing) return;
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim().slice(0, 400)
          : 'AI task could not be completed. Please try again.';
      jobsMap.set(id, {
        ...existing,
        status: 'failed',
        progressMessage: undefined,
        error: msg,
        updatedAt: doneIso,
        completedAt: doneIso,
      });
      schedulePersist();
    });

  return job;
}

export function getBackgroundJobForClient(
  id: string,
  clientKey: string
): ServerBackgroundJob | null {
  const job = jobsMap.get(id);
  if (!job || job.clientKey !== clientKey) return null;
  return job;
}

export function listBackgroundJobsForClient(clientKey: string): ServerBackgroundJob[] {
  pruneExpiredJobs();
  const out: ServerBackgroundJob[] = [];
  for (const job of jobsMap.values()) {
    if (job.clientKey === clientKey) {
      out.push(job);
    }
  }
  return out
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 40);
}

export function deleteBackgroundJobForClient(id: string, clientKey: string): boolean {
  const job = jobsMap.get(id);
  if (!job || job.clientKey !== clientKey) return false;
  jobsMap.delete(id);
  schedulePersist();
  return true;
}
