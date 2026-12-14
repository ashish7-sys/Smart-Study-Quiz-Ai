import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmbeddedSmartboardEnv } from './smartboardEmbedGuard.ts';

test('isEmbeddedSmartboardEnv detects query, hash, and Android native WebView bridge signals', () => {
  assert.equal(isEmbeddedSmartboardEnv({ search: '?embedSmartboard=1' }), true);
  assert.equal(isEmbeddedSmartboardEnv({ search: '?foo=bar&embedSmartboard=1&baz=2' }), true);
  assert.equal(isEmbeddedSmartboardEnv({ hash: '#embedSmartboard=1' }), true);
  assert.equal(isEmbeddedSmartboardEnv({ hash: '#/smartboard?embedSmartboard=1' }), true);
  assert.equal(isEmbeddedSmartboardEnv({ hasAndroidSmartboardBridge: true }), true);
  assert.equal(isEmbeddedSmartboardEnv({ hasSmartboardPayload: true }), true);
  assert.equal(isEmbeddedSmartboardEnv({ hasEmbedFlag: true }), true);
});

test('isEmbeddedSmartboardEnv returns false for normal app navigation URLs', () => {
  assert.equal(isEmbeddedSmartboardEnv({}), false);
  assert.equal(isEmbeddedSmartboardEnv({ search: '?challenge=abc123', hash: '#home' }), false);
  assert.equal(isEmbeddedSmartboardEnv({ search: '?embedSmartboard=0' }), false);
  assert.equal(isEmbeddedSmartboardEnv({ search: '?embedSmartboard=10' }), false);
});
