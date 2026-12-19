import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SMARTBOARD_MODEL_WATERFALL,
  extractJsonObject,
  generateSmartboardAnimation,
  sanitizeAndWrapAnimationHtml,
  solveSmartboardQuestion,
  type WaterfallClientLike,
} from './smartboardAi.ts';
import { mapSolveResultToPreparedSolution } from '../src/services/smartboardApi.ts';

test('SMARTBOARD_MODEL_WATERFALL uses verified 6-model Free Tier order and excludes 0/0 models', () => {
  assert.deepEqual(SMARTBOARD_MODEL_WATERFALL, [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
    'gemini-3.6-flash',
    'gemma-4-31b-it',
  ]);

  const disallowed = new Set([
    'gemini-4-argon',
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-3.1-pro',
    'gemini-2.0-flash',
    'gemini-2.0-flash-lite',
  ]);
  for (const m of SMARTBOARD_MODEL_WATERFALL) {
    assert.equal(disallowed.has(m), false, `Disallowed 0/0 model found: ${m}`);
  }
});

test('extractJsonObject parses markdown fences and conversational wrapper prose cleanly', () => {
  const fenced = 'Here is your solution:\n```json\n{"a": 1, "b": "ok"}\n```\nHope this helps!';
  assert.deepEqual(extractJsonObject<{ a: number; b: string }>(fenced), { a: 1, b: 'ok' });

  const noisy = 'Sure!\n{"x": 42, "steps": [{"stepNumber": 1}]} done.';
  assert.deepEqual(extractJsonObject<{ x: number; steps: unknown[] }>(noisy), {
    x: 42,
    steps: [{ stepNumber: 1 }],
  });

  assert.throws(() => extractJsonObject('not valid json at all'), /Invalid JSON/);
});

test('solveSmartboardQuestion falls back across models on 429, 503, invalid JSON, and incomplete payload', async () => {
  const triedModels: string[] = [];
  let gemmaSawMergedSystem = false;

  const mockAi: WaterfallClientLike = {
    models: {
      generateContent: async ({ model, contents }) => {
        triedModels.push(model);
        if (model === 'gemini-3.8-flash') {
          const err = new Error('RESOURCE_EXHAUSTED 429 quota exceeded') as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        if (model === 'gemini-4-hydrogen') {
          const err = new Error('Service Unavailable 503') as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        if (model === 'gemini-3.6-flash') {
          return { text: 'Sorry I cannot produce json right now {broken' };
        }
        if (model === 'gemini-3.5-flash-lite') {
          return { text: '{"questionClean": "x + 2 = 5", "steps": [], "solution": ""}' };
        }
        if (model === 'gemini-3.1-flash-lite') {
          const err = new Error('Request timeout') as Error & { status?: number };
          err.status = 408;
          throw err;
        }
        if (model === 'gemma-4-31b-it') {
          gemmaSawMergedSystem = typeof contents === 'string' && contents.includes('Bihar Board');
          return {
            text: `\`\`\`json
{
  "questionClean": "Solve x + 2 = 5",
  "subject": "Maths",
  "boardLines": [
    { "id": 1, "type": "given", "text": "Given: x + 2 = 5", "spokenNote": "Hume x + 2 = 5 diya hai." },
    { "id": 2, "type": "calculation", "text": "x = 5 - 2 = 3", "spokenNote": "2 ko right side bhejne par 3 milta hai." },
    { "id": 3, "type": "answer", "text": "Answer: x = 3", "spokenNote": "Final answer x = 3 hai." }
  ],
  "steps": [
    { "stepNumber": 1, "title": "Isolate x", "explanation": "Subtract 2 from both sides", "mathExpression": "x = 5 - 2" },
    { "stepNumber": 2, "title": "Final Value", "explanation": "Compute difference", "mathExpression": "x = 3" }
  ],
  "solution": "Given x + 2 = 5, subtracting 2 gives x = 3.",
  "finalAnswer": "x = 3",
  "narrationScript": "Chaliye is equation ko solve karte hain. x + 2 = 5 me se 2 ghatane par x = 3 aata hai."
}
\`\`\``,
          };
        }
        throw new Error('Unexpected model');
      },
    },
  };

  const result = await solveSmartboardQuestion('x + 2 = 5', 'hinglish', { aiClient: mockAi });

  assert.deepEqual(triedModels, [...SMARTBOARD_MODEL_WATERFALL]);
  assert.equal(gemmaSawMergedSystem, true);
  assert.equal(result.modelUsed, 'gemma-4-31b-it');
  assert.equal(result.questionClean, 'Solve x + 2 = 5');
  assert.equal(result.steps.length, 2);
  assert.equal(result.boardLines.length, 3);
  assert.equal(result.finalAnswer, 'x = 3');

  const prepared = mapSolveResultToPreparedSolution(result);
  assert.equal(prepared.steps.length, 2);
  assert.equal(prepared.liveBoardLines?.length, 3);
  assert.equal(prepared.finalAnswer, 'x = 3');
  assert.ok(prepared.fullSolutionMarkdown.includes('x = 3'));
});

test('sanitizeAndWrapAnimationHtml rejects CDNs, requires canvas/svg, and injects SMARTBOARD_ANIM_ERROR bridge', () => {
  assert.throws(
    () =>
      sanitizeAndWrapAnimationHtml(
        '<html><head><script src="https://cdn.example.com/lib.js"></script></head><body><canvas></canvas></body></html>'
      ),
    /External CDN/
  );

  assert.throws(
    () => sanitizeAndWrapAnimationHtml('<html><body><div>No visual element</div></body></html>'),
    /does not contain a <canvas> or <svg>/
  );

  const wrapped = sanitizeAndWrapAnimationHtml(
    '```html\n<!DOCTYPE html><html><head><title>Anim</title></head><body><canvas id="c"></canvas><script>// Step 1\n// Step 2\n// Step 3\n// Step 4</script></body></html>\n```'
  );
  assert.equal(wrapped.stepCount, 4);
  assert.ok(wrapped.html.includes('SMARTBOARD_ANIM_ERROR'));
  assert.ok(!wrapped.html.includes('```'));
});

test('generateSmartboardAnimation falls back when first model emits CDN script and succeeds on next', async () => {
  const tried: string[] = [];
  const mockAi: WaterfallClientLike = {
    models: {
      generateContent: async ({ model }) => {
        tried.push(model);
        if (model === 'gemini-3.5-flash-lite') {
          return {
            text: '<html><head><script src="https://unpkg.com/three.js"></script></head><body><canvas></canvas></body></html>',
          };
        }
        return {
          text: '<!DOCTYPE html><html><head></head><body><svg viewBox="0 0 400 200"></svg><script>// Step 1\n// Step 2\n// Step 3</script></body></html>',
        };
      },
    },
  };

  const anim = await generateSmartboardAnimation('Area of triangle base 6 height 4', 'Step 1: 1/2 * b * h', {
    aiClient: mockAi,
  });

  assert.deepEqual(tried, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.equal(anim.modelUsed, 'gemini-3.1-flash-lite');
  assert.equal(anim.stepCount, 3);
  assert.ok(anim.html.includes('SMARTBOARD_ANIM_ERROR'));
});
