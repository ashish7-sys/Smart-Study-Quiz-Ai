import test from 'node:test';
import assert from 'node:assert/strict';
import { separateImagePromptInstruction } from './smartboardInstruction.ts';

test('separateImagePromptInstruction keeps language/style commands out of the QUESTION card when images are attached', () => {
  for (const directive of [
    'hindi me explain karo',
    'in hindi',
    'solve karo',
    'hinglish me samjhao',
    'please explain step by step',
    'Analyze this photo',
  ]) {
    const res = separateImagePromptInstruction(directive, true);
    assert.equal(res.isPureInstruction, true, `Expected pure instruction for "${directive}"`);
    assert.equal(res.questionCardFallback, '', `Expected empty question card fallback for "${directive}"`);
    assert.equal(res.userInstruction, directive);
  }
});

test('separateImagePromptInstruction keeps genuine text questions intact with or without images', () => {
  const textOnly = separateImagePromptInstruction('Prove that angle sum of a triangle is 180 degrees', false);
  assert.equal(textOnly.isPureInstruction, false);
  assert.equal(textOnly.questionCardFallback, 'Prove that angle sum of a triangle is 180 degrees');
  assert.equal(textOnly.userInstruction, '');

  const withImageAndMath = separateImagePromptInstruction('Solve 2x + 5 = 15', true);
  assert.equal(withImageAndMath.isPureInstruction, false);
  assert.equal(withImageAndMath.questionCardFallback, 'Solve 2x + 5 = 15');
  assert.equal(withImageAndMath.userInstruction, 'Solve 2x + 5 = 15');
});
