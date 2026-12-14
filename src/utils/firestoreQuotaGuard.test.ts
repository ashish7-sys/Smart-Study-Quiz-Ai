import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearFirestoreQuotaPause,
  computeNextPacificMidnightMs,
  didChapterSectionChange,
  didQuizContentChange,
  didUserProfileChange,
  getAutopilotStatusPresentation,
  getBackgroundFirestoreSyncBudget,
  isBackgroundFirestoreSyncBudgetExhausted,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  markFirestoreQuotaExceeded,
  recordBackgroundFirestoreWriteBytes,
  resetBackgroundFirestoreSyncBudget,
  subscribeFirestoreQuotaStatus,
} from './firestoreQuotaGuard.ts';

test('isFirestoreQuotaExceededError detects Firestore free-tier daily write quota errors and ignores unrelated errors', () => {
  assert.equal(
    isFirestoreQuotaExceededError({
      code: 'resource-exhausted',
      message: 'Quota limit exceeded.',
    }),
    true
  );
  assert.equal(
    isFirestoreQuotaExceededError(
      new Error(
        "FirebaseError: [code=resource-exhausted]: Quota limit exceeded. Cause - Quota exceeded for quota metric 'Free daily write units per project (free tier database)'"
      )
    ),
    true
  );
  assert.equal(isFirestoreQuotaExceededError(new Error('permission-denied')), false);
  assert.equal(isFirestoreQuotaExceededError(new Error('network timeout')), false);
  assert.equal(isFirestoreQuotaExceededError(null), false);
});

test('markFirestoreQuotaExceeded pauses cloud writes until Pacific midnight and clears cleanly', () => {
  clearFirestoreQuotaPause();
  const baseNow = Date.UTC(2026, 11, 13, 12, 5, 0);
  const nextMidnight = computeNextPacificMidnightMs(baseNow);
  assert.ok(nextMidnight > baseNow, 'Next Pacific midnight must be in the future');
  assert.ok(nextMidnight - baseNow <= 24 * 3600 * 1000 + 180_000, 'Reset window must be within ~24h');

  let observedPaused = false;
  const unsub = subscribeFirestoreQuotaStatus((st) => {
    observedPaused = st.paused;
  });

  const status = markFirestoreQuotaExceeded('Free daily write units reached', baseNow);
  assert.equal(status.paused, true);
  assert.equal(observedPaused, true);
  assert.equal(isFirestoreQuotaPaused(baseNow + 60_000), true);
  // Automatically unpauses once the reset timestamp has passed
  assert.equal(isFirestoreQuotaPaused((status.pausedUntilMs ?? baseNow) + 1000), false);

  unsub();
  clearFirestoreQuotaPause();
  assert.equal(isFirestoreQuotaPaused(baseNow), false);
});

test('didUserProfileChange skips no-op /users/{uid} updates when all fields match', () => {
  const existing = {
    userName: 'Ashish',
    studentClass: 'Class 10',
    streakDays: 5,
    lastStudyDate: '2026-12-13',
    theme: 'dark',
    autoShareQuizzes: true,
  };
  assert.equal(
    didUserProfileChange(existing, {
      userName: 'Ashish',
      studentClass: 'Class 10',
      streakDays: 5,
      lastStudyDate: '2026-12-13',
      theme: 'dark',
      autoShareQuizzes: true,
    }),
    false
  );
  assert.equal(
    didUserProfileChange(existing, {
      userName: 'Ashish',
      studentClass: 'Class 10',
      streakDays: 6,
      lastStudyDate: '2026-12-13',
      theme: 'dark',
      autoShareQuizzes: true,
    }),
    true
  );
});

test('didQuizContentChange skips no-op quiz rewrites and detects real progress changes', () => {
  const baseQuiz = {
    title: 'Physics Mechanics',
    subject: 'Physics',
    language: 'English',
    captureCount: 2,
    isShared: false,
    sharedAt: '',
    contentFingerprint: 'fp_1234567890abcdef',
    bestScorePercent: 85,
    questions: [
      { id: 'q1', bookmarked: false, attempts: 1, wrongCount: 0, skippedCount: 0, lastAnsweredCorrect: true },
    ],
    attemptHistory: [{ id: 'att-1', scorePercent: 85 }],
  };

  assert.equal(didQuizContentChange(baseQuiz, { ...baseQuiz }), false);
  assert.equal(
    didQuizContentChange(baseQuiz, {
      ...baseQuiz,
      questions: [
        { id: 'q1', bookmarked: true, attempts: 1, wrongCount: 0, skippedCount: 0, lastAnsweredCorrect: true },
      ],
    }),
    true
  );
  assert.equal(
    didQuizContentChange(baseQuiz, {
      ...baseQuiz,
      attemptHistory: [
        { id: 'att-1', scorePercent: 85 },
        { id: 'att-2', scorePercent: 95 },
      ],
    }),
    true
  );
});

test('didChapterSectionChange skips unchanged 100KB chapter rewrites while allowing upgrades', () => {
  const existing = {
    content: '<!-- SQ_SCHEMA_V3_JSON:{"schemaVersion":3,"kind":"gzip_b64","gz":"abc"}:SQ_SCHEMA_V3_END -->',
    status: 'VERIFIED',
    verificationStatus: 'verified',
    version: 2,
  };
  assert.equal(
    didChapterSectionChange(existing, {
      content: existing.content,
      status: 'VERIFIED',
      verificationStatus: 'verified',
      version: 2,
      isUpgrade: false,
    }),
    false
  );
  assert.equal(
    didChapterSectionChange(existing, {
      content: existing.content,
      status: 'VERIFIED',
      verificationStatus: 'verified',
      version: 3,
      isUpgrade: false,
    }),
    true
  );
  assert.equal(
    didChapterSectionChange(existing, {
      content: existing.content,
      status: 'VERIFIED',
      verificationStatus: 'verified',
      version: 2,
      isUpgrade: true,
    }),
    true
  );
});

test('background Firestore write budget stops at 50% daily cap and resets on the next Pacific day', () => {
  clearFirestoreQuotaPause();
  resetBackgroundFirestoreSyncBudget();
  const day1 = Date.UTC(2026, 11, 13, 18, 0, 0); // Dec 13 10:00 AM Pacific
  const day2 = Date.UTC(2026, 11, 14, 18, 0, 0); // Dec 14 10:00 AM Pacific

  assert.equal(isBackgroundFirestoreSyncBudgetExhausted(day1, 100), false);
  recordBackgroundFirestoreWriteBytes(50 * 1024, day1, 100);
  const mid = getBackgroundFirestoreSyncBudget(day1, 100);
  assert.equal(mid.exhausted, false);
  assert.ok(mid.usedKib >= 51);

  recordBackgroundFirestoreWriteBytes(60 * 1024, day1, 100);
  assert.equal(isBackgroundFirestoreSyncBudgetExhausted(day1, 100), true);

  // Next Pacific day automatically resets budget back to 0!
  const nextDayBudget = getBackgroundFirestoreSyncBudget(day2, 100);
  assert.equal(nextDayBudget.usedKib, 0);
  assert.equal(nextDayBudget.exhausted, false);
  resetBackgroundFirestoreSyncBudget();
});

test('getAutopilotStatusPresentation accurately distinguishes generating, half-limit wait, error paused, idle, and completed', () => {
  const running = getAutopilotStatusPresentation({
    state: 'running',
    currentTask: {
      classLabel: 'Class 10',
      subjectName: 'Hindi',
      chapterNumber: 1,
      chapterName: 'Shram Vibhajan',
    },
  });
  assert.equal(running.label, 'AI IS GENERATING');
  assert.equal(running.pulse, true);
  assert.match(running.subtitle, /Hindi/);

  const halfLimit = getAutopilotStatusPresentation({ state: 'limit_reached' });
  assert.equal(halfLimit.label, 'WAITING FOR LIMIT TO REFRESH');
  assert.equal(halfLimit.tone, 'amber');
  assert.equal(halfLimit.pulse, false);

  const errPaused = getAutopilotStatusPresentation({
    state: 'error_paused',
    lastMessage: 'Error when generating • paused (network reset)',
  });
  assert.equal(errPaused.label, 'ERROR WHEN GENERATING • PAUSED');
  assert.equal(errPaused.tone, 'rose');
  assert.equal(errPaused.pulse, false);

  const idle = getAutopilotStatusPresentation({ state: 'idle' });
  assert.notEqual(idle.label, 'AI IS GENERATING');
  assert.equal(idle.pulse, false);

  const done = getAutopilotStatusPresentation({ state: 'completed' });
  assert.equal(done.label, 'ALL CHAPTERS READY');
});

