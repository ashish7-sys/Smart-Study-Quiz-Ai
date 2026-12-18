import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAST_CHAT_MODELS,
  HEAVY_GENERATION_MODELS,
  trimChatHistory,
} from './fastModelRouter.ts';

test('FAST_CHAT_MODELS prioritizes high-RPM flash-lite models and excludes dead/5-RPM models', () => {
  assert.equal(FAST_CHAT_MODELS[0], 'gemini-3.5-flash-lite');
  assert.equal(FAST_CHAT_MODELS[1], 'gemini-3.1-flash-lite');
  assert.equal(FAST_CHAT_MODELS.includes('gemini-2.5-flash' as never), false);
  assert.equal(FAST_CHAT_MODELS.includes('gemini-2.5-pro' as never), false);
  assert.ok(HEAVY_GENERATION_MODELS.includes('gemini-4-hydrogen'));
});

test('trimChatHistory caps conversation history cleanly while preserving trailing messages', () => {
  const msgs = Array.from({ length: 14 }, (_, idx) => ({
    role: idx % 2 === 0 ? 'user' : 'assistant',
    text: `Message ${idx + 1}`,
  }));

  const trimmed = trimChatHistory(msgs, 8);
  assert.equal(trimmed.length, 8);
  assert.equal(trimmed[0].text, 'Message 7');
  assert.equal(trimmed[7].text, 'Message 14');

  assert.equal(trimChatHistory([], 8).length, 0);
  assert.equal(trimChatHistory(msgs.slice(0, 3), 8).length, 3);
});
