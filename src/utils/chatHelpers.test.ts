import test from 'node:test';
import assert from 'node:assert/strict';
import { generateInstantChatTitle } from './chatHelpers.ts';

test('generateInstantChatTitle creates clean concise titles immediately from user prompts', () => {
  assert.equal(generateInstantChatTitle(''), 'Study Doubt Session');
  assert.equal(
    generateInstantChatTitle('Explain Newtons Second Law of Motion'),
    'Explain Newtons Second Law of'
  );
  assert.equal(
    generateInstantChatTitle('प्रकाश के परावर्तन के नियम बताओ'),
    'प्रकाश के परावर्तन के नियम'
  );

  const longTitle = generateInstantChatTitle(
    'Trigonometry identity verification problem step by step'
  );
  assert.ok(longTitle.length <= 36, `Title too long: ${longTitle}`);
  assert.ok(longTitle.endsWith('…'));
});
