import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeGeminiKeyFormat,
  BYOK_VIEW_WINDOW_MS,
  getMaskedGeminiKey,
  getRemainingRevealSeconds,
  PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE,
  sanitizeGeminiKeyInput,
} from '../src/utils/userApiKeyStore.ts';
import {
  extractValidUserGeminiKey,
  getRequestUserGeminiKey,
  getUserKeyCooldownScope,
  hasInvalidUserGeminiKeyHeader,
  runWithUserGeminiKey,
} from './requestGeminiContext.ts';

test('analyzeGeminiKeyFormat validates AQ. keys, legacy AIza keys, and rejects malformed inputs', () => {
  const validAq = `AQ.${'Ab8Cd9Ef0Gh1Ij2Kl3Mn4Op5Qr6St7Uv8Wx9Yz0123456789'}`;
  const aqRes = analyzeGeminiKeyFormat(validAq);
  assert.equal(aqRes.isValidFormat, true);
  assert.equal(aqRes.keyType, 'NEW_AQ_KEY');

  const validAiza = `AIza${'SyB1234567890_abcdefghijklmnopqrstu'}`;
  assert.equal(validAiza.length, 39);
  const aizaRes = analyzeGeminiKeyFormat(validAiza);
  assert.equal(aizaRes.isValidFormat, true);
  assert.equal(aizaRes.keyType, 'LEGACY_AIZA_KEY');

  assert.equal(analyzeGeminiKeyFormat('').isValidFormat, false);
  assert.equal(analyzeGeminiKeyFormat('AQ.short').isValidFormat, false);
  assert.equal(analyzeGeminiKeyFormat('sk-1234567890123456789012345678901234567890').isValidFormat, false);
  assert.equal(analyzeGeminiKeyFormat(`${validAq} extra`).isValidFormat, false);
  assert.match(analyzeGeminiKeyFormat(`${validAq} extra`).message, /spaces/i);
});

test('getMaskedGeminiKey reveals only first 6 and last 2 characters', () => {
  assert.equal(getMaskedGeminiKey('AQ.Ab8CDEFGHIJKLMNOPQRSTUV9X'), 'AQ.Ab8••••••••9X');
  assert.equal(getMaskedGeminiKey('short'), '••••••••');
  assert.equal(getMaskedGeminiKey(''), '');
});

test('extractValidUserGeminiKey and AsyncLocalStorage isolate per-request keys safely', async () => {
  const keyA = `AQ.${'A'.repeat(42)}`;
  const keyB = `AIza${'B'.repeat(35)}`;

  assert.equal(extractValidUserGeminiKey(keyA), keyA);
  assert.equal(extractValidUserGeminiKey([keyB, keyA]), keyB);
  assert.equal(extractValidUserGeminiKey('invalid-key'), undefined);
  assert.equal(getRequestUserGeminiKey(), undefined);

  const [seenA, seenB] = await Promise.all([
    runWithUserGeminiKey(keyA, async () => {
      await new Promise((r) => setTimeout(r, 15));
      return getRequestUserGeminiKey();
    }),
    runWithUserGeminiKey(keyB, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return getRequestUserGeminiKey();
    }),
  ]);

  assert.equal(seenA, keyA);
  assert.equal(seenB, keyB);
  assert.equal(getRequestUserGeminiKey(), undefined);
});

test('getRemainingRevealSeconds enforces strict 60-second reveal window', () => {
  const store = new Map<string, string>();
  const origWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
    },
  };

  try {
    const savedAt = 1_700_000_000_000;
    store.set(PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE, String(savedAt));

    assert.equal(getRemainingRevealSeconds(savedAt), 60);
    assert.equal(getRemainingRevealSeconds(savedAt + 25_000), 35);
    assert.equal(getRemainingRevealSeconds(savedAt + BYOK_VIEW_WINDOW_MS), 0);
    assert.equal(getRemainingRevealSeconds(savedAt + BYOK_VIEW_WINDOW_MS + 5_000), 0);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  }
});

test('sanitizeGeminiKeyInput cleans Android zero-width characters and wrapping quotes', () => {
  const validAq = `AQ.${'Ab8Cd9Ef0Gh1Ij2Kl3Mn4Op5Qr6St7Uv8Wx9Yz0123456789'}`;
  assert.equal(sanitizeGeminiKeyInput(`\u200B\uFEFF "${validAq}" \u200D`), validAq);
  assert.equal(analyzeGeminiKeyFormat(`\u200B"${validAq}"\uFEFF`).isValidFormat, true);
  assert.equal(analyzeGeminiKeyFormat(`'${validAq}'`).isValidFormat, true);
  assert.equal(extractValidUserGeminiKey(`\u200B${validAq}\uFEFF`), validAq);
});

test('hasInvalidUserGeminiKeyHeader blocks malformed headers from falling back to owner key', () => {
  const validAq = `AQ.${'Z'.repeat(42)}`;
  assert.equal(hasInvalidUserGeminiKeyHeader({ headers: {} } as never), false);
  assert.equal(hasInvalidUserGeminiKeyHeader({ headers: { 'x-user-gemini-key': '' } } as never), false);
  assert.equal(hasInvalidUserGeminiKeyHeader({ headers: { 'x-user-gemini-key': validAq } } as never), false);
  assert.equal(hasInvalidUserGeminiKeyHeader({ headers: { 'x-user-gemini-key': 'bad-key' } } as never), true);
  assert.equal(getUserKeyCooldownScope(undefined), 'server');
  const scope = getUserKeyCooldownScope(validAq);
  assert.ok(scope.startsWith('user:') && !scope.includes(validAq));
});
