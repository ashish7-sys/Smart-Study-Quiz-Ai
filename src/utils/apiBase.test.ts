import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPLOYED_SMARTBOARD_API_URL,
  normalizeRemoteHttpBase,
  resolveSmartboardBackendHttpUrl,
  resolveSmartboardWsUrl,
  wakeBackendHealth,
} from './apiBase.ts';

test('normalizeRemoteHttpBase strips trailing slashes and rejects localhost URLs', () => {
  assert.equal(normalizeRemoteHttpBase('https://studyquiz-ai-api.onrender.com/'), 'https://studyquiz-ai-api.onrender.com');
  assert.equal(normalizeRemoteHttpBase('http://localhost:3000'), '');
  assert.equal(normalizeRemoteHttpBase('https://localhost'), '');
  assert.equal(normalizeRemoteHttpBase('http://127.0.0.1:8080'), '');
  assert.equal(normalizeRemoteHttpBase('ftp://invalid.com'), '');
});

test('resolveSmartboardWsUrl NEVER returns wss://localhost on Capacitor APK or Device Assistant Overlay', () => {
  const apkWs = resolveSmartboardWsUrl({
    isNative: true,
    locationProtocol: 'https:',
    locationHost: 'localhost',
    locationHostname: 'localhost',
    locationPort: '',
  });
  assert.equal(apkWs, 'wss://studyquiz-ai-api.onrender.com/ws/whiteboard-tutor');

  const overlayWs = resolveSmartboardWsUrl({
    isEmbeddedOverlay: true,
    locationProtocol: 'https:',
    locationHost: 'localhost',
    locationHostname: 'localhost',
    locationPort: '',
    locationSearch: '?embedSmartboard=1',
  });
  assert.equal(overlayWs, 'wss://studyquiz-ai-api.onrender.com/ws/whiteboard-tutor');

  // Even if activeApiBase accidentally points to localhost inside native/overlay, reject localhost!
  const injectedLocalWs = resolveSmartboardWsUrl({
    isEmbeddedOverlay: true,
    activeApiBase: 'http://localhost',
    hinataApiBase: '',
    locationProtocol: 'https:',
    locationHost: 'localhost',
    locationHostname: 'localhost',
  });
  assert.equal(injectedLocalWs, 'wss://studyquiz-ai-api.onrender.com/ws/whiteboard-tutor');
  assert.equal(
    resolveSmartboardBackendHttpUrl({ isNative: true, locationHostname: 'localhost' }),
    DEPLOYED_SMARTBOARD_API_URL
  );
});

test('resolveSmartboardWsUrl preserves local dev server ws://localhost:3000/ws/whiteboard-tutor in browser dev', () => {
  const devWs = resolveSmartboardWsUrl({
    isNative: false,
    isEmbeddedOverlay: false,
    locationProtocol: 'http:',
    locationHost: 'localhost:3000',
    locationHostname: 'localhost',
    locationPort: '3000',
  });
  assert.equal(devWs, 'ws://localhost:3000/ws/whiteboard-tutor');
});

test('wakeBackendHealth retries up to 2 times across cold-start failures and returns true on recovery', async () => {
  let calls = 0;
  const mockFetch = (async () => {
    calls += 1;
    if (calls < 3) {
      return new Response('Service Unavailable', { status: 503 });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const awake = await wakeBackendHealth('https://studyquiz-ai-api.onrender.com', {
    maxRetries: 2,
    totalBudgetMs: 5000,
    retryDelayMs: 120,
    fetchImpl: mockFetch,
  });

  assert.equal(awake, true);
  assert.equal(calls, 3);
});

test('wakeBackendHealth respects AbortSignal and exits cleanly when cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const mockFetch = (async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  const awake = await wakeBackendHealth('https://studyquiz-ai-api.onrender.com', {
    signal: controller.signal,
    fetchImpl: mockFetch,
  });

  assert.equal(awake, false);
  assert.equal(calls, 0);
});
