import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractChallengeCodeFromUrl,
  normalizeLeaderboardEntry,
  sortChallengeLeaderboard,
} from './challenge.ts';

test('extractChallengeCodeFromUrl handles /challenge/:code, ?challenge=:code, studyquiz:// and raw codes', () => {
  assert.equal(
    extractChallengeCodeFromUrl('https://studyquiz-ai-api.onrender.com/challenge/SQ-AB12CD'),
    'SQ-AB12CD'
  );
  assert.equal(
    extractChallengeCodeFromUrl('https://studyquiz-ai-api.onrender.com/?challenge=sq-xy9988'),
    'SQ-XY9988'
  );
  assert.equal(
    extractChallengeCodeFromUrl('studyquiz://challenge/SQ-DEEP42'),
    'SQ-DEEP42'
  );
  assert.equal(extractChallengeCodeFromUrl('SQ-RAW123'), 'SQ-RAW123');
});

test('extractChallengeCodeFromUrl returns null for normal home or unrelated URLs', () => {
  assert.equal(extractChallengeCodeFromUrl('https://studyquiz-ai-api.onrender.com/'), null);
  assert.equal(extractChallengeCodeFromUrl('https://studyquiz-ai-api.onrender.com/quizzes'), null);
  assert.equal(extractChallengeCodeFromUrl(''), null);
});

test('sortChallengeLeaderboard ranks by scorePercent desc, score desc, time asc, submittedAt asc', () => {
  const entries = [
    normalizeLeaderboardEntry(
      { id: '1', playerName: 'SlowHigh', score: 8, total: 10, maxScore: 10, scorePercent: 80, timeTakenSeconds: 120, submittedAt: '2026-01-01T10:00:00Z' },
      0,
      10
    ),
    normalizeLeaderboardEntry(
      { id: '2', playerName: 'FastHigh', score: 8, total: 10, maxScore: 10, scorePercent: 80, timeTakenSeconds: 60, submittedAt: '2026-01-01T10:05:00Z' },
      1,
      10
    ),
    normalizeLeaderboardEntry(
      { id: '3', playerName: 'TopScorer', score: 9, total: 10, maxScore: 10, scorePercent: 90, timeTakenSeconds: 95, submittedAt: '2026-01-01T10:10:00Z' },
      2,
      10
    ),
    normalizeLeaderboardEntry(
      { id: '4', playerName: 'EarlierTie', score: 8, total: 10, maxScore: 10, scorePercent: 80, timeTakenSeconds: 60, submittedAt: '2026-01-01T09:50:00Z' },
      3,
      10
    ),
  ];

  const sorted = sortChallengeLeaderboard(entries);
  assert.deepEqual(
    sorted.map((e) => e.playerName),
    ['TopScorer', 'EarlierTie', 'FastHigh', 'SlowHigh']
  );
});

test('normalizeLeaderboardEntry fills defaults for legacy entries safely', () => {
  const legacy = normalizeLeaderboardEntry(
    {
      playerName: 'Aarav',
      score: 4,
      maxScore: 5,
      scorePercent: 80,
      accuracyPercent: 100,
      durationSeconds: 42,
      completedAt: '2026-01-01T08:00:00Z',
    },
    0,
    5
  );
  assert.equal(legacy.playerName, 'Aarav');
  assert.equal(legacy.timeTakenSeconds, 42);
  assert.equal(legacy.submittedAt, '2026-01-01T08:00:00Z');
  assert.ok(legacy.id.length > 0);
});
