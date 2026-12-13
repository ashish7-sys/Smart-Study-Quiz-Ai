export interface ChallengeLeaderboardEntry {
  id: string;
  playerName: string;
  score: number;
  total: number;
  marks?: number;
  maxScore: number;
  maxMarks?: number;
  scorePercent: number;
  accuracyPercent: number;
  timeTakenSeconds: number;
  durationSeconds: number;
  submittedAt: string;
  completedAt: string;
  isChallenger?: boolean;
  platform?: 'app' | 'browser';
}

export interface ChallengeReleaseInfo {
  versionName: string;
  apkUrl: string;
  releasePageUrl?: string;
  releaseNotes?: string[];
}

export function normalizeChallengeCode(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  if (clean.startsWith('SQ-')) return clean;
  return `SQ-${clean.replace(/^SQ-?/i, '')}`;
}

export function extractChallengeCodeFromUrl(input: string): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // Match /challenge/<CODE> in web URLs or studyquiz://challenge/<CODE>
  const pathMatch = raw.match(/(?:studyquiz:\/\/|\/)challenge\/([A-Za-z0-9_-]{3,24})/i);
  if (pathMatch?.[1]) {
    return normalizeChallengeCode(pathMatch[1]);
  }

  // Match ?challenge=<CODE> or &challenge=<CODE>
  const queryMatch = raw.match(/[?&]challenge=([A-Za-z0-9_-]{3,24})/i);
  if (queryMatch?.[1]) {
    return normalizeChallengeCode(queryMatch[1]);
  }

  // Match standalone code like SQ-ABCDEF
  if (/^SQ-[A-Za-z0-9]{4,16}$/i.test(raw)) {
    return normalizeChallengeCode(raw);
  }

  return null;
}

export function normalizeLeaderboardEntry(
  rawInput: Partial<ChallengeLeaderboardEntry> | Record<string, unknown>,
  index: number,
  fallbackTotal: number
): ChallengeLeaderboardEntry {
  const raw = rawInput as Record<string, unknown>;
  const playerName =
    typeof raw.playerName === 'string' && raw.playerName.trim()
      ? raw.playerName.trim().slice(0, 48)
      : 'Student';
  const total = Math.max(1, Number(raw.total) || fallbackTotal || 1);
  const maxScore = Math.max(
    1,
    Number(raw.maxScore ?? raw.maxMarks ?? total) || total
  );
  const score = Number.isFinite(Number(raw.score ?? raw.marks))
    ? Number(Number(raw.score ?? raw.marks).toFixed(2))
    : 0;
  const scorePercent = Number.isFinite(Number(raw.scorePercent))
    ? Math.max(0, Math.min(100, Math.round(Number(raw.scorePercent))))
    : Math.max(0, Math.min(100, Math.round((Math.max(0, score) / maxScore) * 100)));
  const accuracyPercent = Number.isFinite(Number(raw.accuracyPercent))
    ? Math.max(0, Math.min(100, Math.round(Number(raw.accuracyPercent))))
    : scorePercent;
  const durationSeconds = Math.max(
    1,
    Math.round(Number(raw.timeTakenSeconds ?? raw.durationSeconds) || 1)
  );
  const submittedAt =
    typeof raw.submittedAt === 'string' && raw.submittedAt
      ? raw.submittedAt
      : typeof raw.completedAt === 'string' && raw.completedAt
        ? raw.completedAt
        : new Date().toISOString();
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `entry_${index}_${playerName.toLowerCase().replace(/[^a-z0-9]/g, '')}_${submittedAt}`;

  return {
    id,
    playerName,
    score,
    total,
    marks: score,
    maxScore,
    maxMarks: maxScore,
    scorePercent,
    accuracyPercent,
    timeTakenSeconds: durationSeconds,
    durationSeconds,
    submittedAt,
    completedAt: submittedAt,
    isChallenger: Boolean(raw.isChallenger),
    platform: raw.platform === 'app' ? 'app' : raw.platform === 'browser' ? 'browser' : undefined,
  };
}

export function sortChallengeLeaderboard(
  entries: ChallengeLeaderboardEntry[]
): ChallengeLeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.scorePercent !== a.scorePercent) return b.scorePercent - a.scorePercent;
    if (b.score !== a.score) return b.score - a.score;
    const timeA = a.timeTakenSeconds || a.durationSeconds || 0;
    const timeB = b.timeTakenSeconds || b.durationSeconds || 0;
    if (timeA !== timeB) return timeA - timeB;
    return String(a.submittedAt || a.completedAt || '').localeCompare(
      String(b.submittedAt || b.completedAt || '')
    );
  });
}
