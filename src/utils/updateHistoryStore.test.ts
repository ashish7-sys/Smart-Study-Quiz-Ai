import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRelativeTimeAgo,
  getUpdateHistory,
  recordAppUpdate,
  saveUpdateHistory,
} from './updateHistoryStore';

// In-memory mock for localStorage in Node test runner
const memoryStore: Record<string, string> = {};
const mockLocalStorage = {
  getItem: (key: string) => memoryStore[key] ?? null,
  setItem: (key: string, val: string) => {
    memoryStore[key] = val;
  },
  removeItem: (key: string) => {
    delete memoryStore[key];
  },
  clear: () => {
    for (const k of Object.keys(memoryStore)) delete memoryStore[k];
  },
};

(globalThis as unknown as { localStorage: typeof mockLocalStorage }).localStorage = mockLocalStorage;

// Mock window event dispatcher
let dispatchedEvents: string[] = [];
const mockWindow = {
  dispatchEvent: (evt: { type: string }) => {
    dispatchedEvents.push(evt.type);
    return true;
  },
};
(globalThis as unknown as { window: typeof mockWindow }).window = mockWindow;
(globalThis as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent = class CustomEvent {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
} as unknown as typeof CustomEvent;

test('formatRelativeTimeAgo calculates units accurately', () => {
  const now = Date.now();
  assert.equal(formatRelativeTimeAgo(now - 15 * 1000), '15 sec ago');
  assert.equal(formatRelativeTimeAgo(now - 5 * 60 * 1000), '5 min ago');
  assert.equal(formatRelativeTimeAgo(now - 3 * 3600 * 1000), '3 hr ago');
  assert.equal(formatRelativeTimeAgo(now - 24 * 3600 * 1000), '1 day ago');
  assert.equal(formatRelativeTimeAgo(now - 4 * 24 * 3600 * 1000), '4 days ago');
  assert.equal(formatRelativeTimeAgo(now - 35 * 24 * 3600 * 1000), '1 month ago');
  assert.equal(formatRelativeTimeAgo(now - 70 * 24 * 3600 * 1000), '2 months ago');
  assert.equal(formatRelativeTimeAgo(now - 400 * 24 * 3600 * 1000), '1 yr ago');
});

test('getUpdateHistory seeds initial APK and OTA entries if storage is empty', () => {
  mockLocalStorage.clear();
  const history = getUpdateHistory('1.3.2', '1.3.28');
  assert.equal(history.length, 2);
  assert.equal(history[0].type, 'OTA');
  assert.equal(history[0].version, '1.3.28');
  assert.equal(history[1].type, 'APK');
  assert.equal(history[1].version, '1.3.2');
});

test('recordAppUpdate adds new entry, deduplicates, and dispatches event', () => {
  mockLocalStorage.clear();
  dispatchedEvents = [];

  const initial = getUpdateHistory('1.3.2');
  assert.equal(initial.length, 1);

  const updated = recordAppUpdate({
    type: 'OTA',
    version: '1.3.29',
    notes: 'OTA Web Bundle applied',
  });

  assert.equal(updated.length, 2);
  assert.equal(updated[0].type, 'OTA');
  assert.equal(updated[0].version, '1.3.29');
  assert.equal(updated[0].notes, 'OTA Web Bundle applied');
  assert.ok(dispatchedEvents.includes('studyquiz:update-history-changed'));

  // Updating the same version updates the timestamp and moves it to top without duplicates
  const reUpdated = recordAppUpdate({
    type: 'OTA',
    version: '1.3.29',
    notes: 'Re-applied OTA Web Bundle',
  });
  assert.equal(reUpdated.length, 2);
  assert.equal(reUpdated[0].notes, 'Re-applied OTA Web Bundle');
});
