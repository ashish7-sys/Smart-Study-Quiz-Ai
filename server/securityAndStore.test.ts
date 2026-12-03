import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeServerQuizFile } from './store.ts';
import { claimFirstRunAdminPassword } from './auth.ts';

test('AUD-005: normalizeServerQuizFile safely populates missing spacedRepetition on legacy questions', () => {
  const legacyQuiz = {
    id: 'legacy-q1',
    title: 'Legacy Backup Quiz',
    subject: 'Science',
    questions: [
      {
        id: 'q-missing-sr',
        question: 'Water ka chemical formula kya hai?',
        options: ['H2O', 'CO2', 'O2', 'NaCl'],
        correctIndex: 0,
        explanation: 'H2O is water.',
        // intentionally omitting spacedRepetition
      },
      null as unknown,
    ],
  } as unknown as Parameters<typeof normalizeServerQuizFile>[0];

  const normalized = normalizeServerQuizFile(legacyQuiz);
  assert.equal(normalized.questions.length, 1);
  assert.ok(normalized.questions[0].spacedRepetition);
  assert.equal(typeof normalized.questions[0].spacedRepetition.nextReviewAt, 'string');
  assert.equal(normalized.questions[0].spacedRepetition.intervalDays, 1);
  assert.equal(normalized.questions[0].spacedRepetition.easeFactor, 2.5);
});

test('AUD-003: claimFirstRunAdminPassword fails closed in production without ADMIN_PASSWORD or opt-in flag', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevPass = process.env.ADMIN_PASSWORD;
  const prevAllow = process.env.ALLOW_ADMIN_FIRST_RUN_SETUP;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ALLOW_ADMIN_FIRST_RUN_SETUP;

    const result = claimFirstRunAdminPassword('StrongPass123!');
    assert.equal(result.ok, false);
    assert.match(result.error || '', /disabled in production/i);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
    if (prevAllow === undefined) delete process.env.ALLOW_ADMIN_FIRST_RUN_SETUP;
    else process.env.ALLOW_ADMIN_FIRST_RUN_SETUP = prevAllow;
  }
});
