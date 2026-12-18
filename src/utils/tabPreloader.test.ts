import test from 'node:test';
import assert from 'node:assert/strict';
import { awaitWithTimeout, createTabPreloader } from './tabPreloader';

test('preloadTab deduplicates concurrent and repeated calls per tab', async () => {
  let chatCalls = 0;
  const { preloadTab, resetCacheForTests } = createTabPreloader({
    chat: async () => {
      chatCalls += 1;
      return { ok: true };
    },
  });
  resetCacheForTests();

  await Promise.all([preloadTab('chat'), preloadTab('chat'), preloadTab('home')]);
  await preloadTab('chat');
  assert.equal(chatCalls, 1);
});

test('preloadTab clears cache on failure so subsequent tab switches can retry', async () => {
  let attempts = 0;
  const { preloadTab, resetCacheForTests } = createTabPreloader({
    capture: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk error');
      return { ok: true };
    },
  });
  resetCacheForTests();

  await preloadTab('capture');
  assert.equal(attempts, 1);
  await preloadTab('capture');
  assert.equal(attempts, 2);
});

test('awaitWithTimeout resolves promptly when loader settles or times out', async () => {
  const start = Date.now();
  await awaitWithTimeout(Promise.resolve(), 1000);
  assert.ok(Date.now() - start < 200);

  const never = new Promise<void>(() => {});
  const t0 = Date.now();
  await awaitWithTimeout(never, 40);
  assert.ok(Date.now() - t0 >= 30);
});

test('createPreloadableLazy marks isLoaded true after load() completes without throwing', async () => {
  let loadCalls = 0;
  const mockComponent = () => null;
  const preloadable = createTabPreloader({});
  assert.ok(preloadable);

  const { createPreloadableLazy } = await import('./tabPreloader');
  const lazyEntry = createPreloadableLazy(async () => {
    loadCalls += 1;
    return { default: mockComponent };
  });

  assert.equal(lazyEntry.isLoaded(), false);
  await lazyEntry.load();
  assert.equal(lazyEntry.isLoaded(), true);
  assert.equal(loadCalls, 1);

  // Subsequent load() calls reuse the cached resolved module
  await lazyEntry.load();
  assert.equal(loadCalls, 1);
});
