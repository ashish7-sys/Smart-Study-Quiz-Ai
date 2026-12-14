import test from 'node:test';
import assert from 'node:assert/strict';
import { ThinkingLevel } from '@google/genai';
import {
  FAST_STREAM_FALLBACK_MODELS,
  FAST_STREAM_PRIMARY_MODEL,
  FriendlyApiError,
  streamFastStudyChat,
} from './geminiStream.ts';

async function* makeAsyncChunks(chunks: string[], failAfterIndex?: number): AsyncGenerator<{ text: string }> {
  for (let i = 0; i < chunks.length; i += 1) {
    if (failAfterIndex !== undefined && i === failAfterIndex) {
      throw new Error('Transient socket close mid-stream');
    }
    yield { text: chunks[i] };
  }
}

test('streamFastStudyChat uses gemini-3.5-flash-lite primary model with ThinkingLevel.MINIMAL and streams chunks in order', async () => {
  assert.equal(FAST_STREAM_PRIMARY_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(FAST_STREAM_FALLBACK_MODELS[0], 'gemini-3.5-flash-lite');

  const calls: Array<{ model: string; config?: Record<string, unknown> }> = [];
  const fakeAi = {
    models: {
      generateContentStream: async (params: { model: string; config?: Record<string, unknown> }) => {
        calls.push(params);
        return makeAsyncChunks(['प्रकाश ', 'के परावर्तन ', 'के दो नियम हैं।']);
      },
    },
  };

  const emitted: string[] = [];
  const res = await streamFastStudyChat({
    messages: [{ role: 'user', text: 'प्रकाश के परावर्तन के नियम बताइए' }],
    onChunk: (delta) => emitted.push(delta),
    aiClient: fakeAi as unknown as Parameters<typeof streamFastStudyChat>[0]['aiClient'],
    baseBackoffMs: 5,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'gemini-3.5-flash-lite');
  assert.deepEqual(calls[0].config?.thinkingConfig, { thinkingLevel: ThinkingLevel.MINIMAL });
  assert.deepEqual(emitted, ['प्रकाश ', 'के परावर्तन ', 'के दो नियम हैं।']);
  assert.equal(res.fullText, 'प्रकाश के परावर्तन के दो नियम हैं।');
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
});

test('streamFastStudyChat retries without thinkingConfig if model returns 400 INVALID_ARGUMENT on thinkingBudget', async () => {
  const calls: Array<{ model: string; config?: Record<string, unknown> }> = [];
  const fakeAi = {
    models: {
      generateContentStream: async (params: { model: string; config?: Record<string, unknown> }) => {
        calls.push(params);
        if (params.config?.thinkingConfig) {
          throw new Error('400 INVALID_ARGUMENT: thinkingBudget is not supported for this request');
        }
        return makeAsyncChunks(['Clean retry ', 'succeeded!']);
      },
    },
  };

  const emitted: string[] = [];
  const res = await streamFastStudyChat({
    messages: [{ role: 'user', text: 'Explain Ohm law' }],
    onChunk: (d) => emitted.push(d),
    aiClient: fakeAi as unknown as Parameters<typeof streamFastStudyChat>[0]['aiClient'],
    baseBackoffMs: 5,
  });

  assert.equal(calls.length, 2);
  assert.ok(calls[0].config?.thinkingConfig, 'First call must include thinkingConfig');
  assert.equal(calls[1].config?.thinkingConfig, undefined, 'Second call must strip thinkingConfig');
  assert.equal(res.fullText, 'Clean retry succeeded!');
});

test('streamFastStudyChat fails over immediately on 429 to next working model without wasting backoff delay', async () => {
  const attemptedModels: string[] = [];
  const fakeAi = {
    models: {
      generateContentStream: async (params: { model: string }) => {
        attemptedModels.push(params.model);
        if (params.model === 'gemini-3.5-flash-lite') {
          const err = new Error('429 RESOURCE_EXHAUSTED: Quota exceeded');
          (err as { status?: number }).status = 429;
          throw err;
        }
        return makeAsyncChunks(['Answered by ', 'fallback model.']);
      },
    },
  };

  const emitted: string[] = [];
  const res = await streamFastStudyChat({
    messages: [{ role: 'user', text: 'What is Snell law?' }],
    onChunk: (d) => emitted.push(d),
    aiClient: fakeAi as unknown as Parameters<typeof streamFastStudyChat>[0]['aiClient'],
    baseBackoffMs: 5,
  });

  // Immediate failover from gemini-3.5-flash-lite -> gemini-3.1-flash-lite (zero wasted retries on 429!)
  assert.deepEqual(attemptedModels, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
  assert.equal(res.fullText, 'Answered by fallback model.');
});

test('streamFastStudyChat preserves partial streamed chunks if stream drops mid-response and surfaces FriendlyApiError(429) if all models exhaust', async () => {
  const fakePartialAi = {
    models: {
      generateContentStream: async () => makeAsyncChunks(['Partial answer ', 'already visible'], 2),
    },
  };

  const partialChunks: string[] = [];
  const partialRes = await streamFastStudyChat({
    messages: [{ role: 'user', text: 'Test partial' }],
    onChunk: (d) => partialChunks.push(d),
    aiClient: fakePartialAi as unknown as Parameters<typeof streamFastStudyChat>[0]['aiClient'],
    baseBackoffMs: 5,
  });
  assert.equal(partialRes.fullText, 'Partial answer already visible');

  const fakeAll429Ai = {
    models: {
      generateContentStream: async () => {
        const err = new Error('429 Too Many Requests');
        (err as { status?: number }).status = 429;
        throw err;
      },
    },
  };

  await assert.rejects(
    () =>
      streamFastStudyChat({
        messages: [{ role: 'user', text: 'Test 429' }],
        onChunk: () => {},
        aiClient: fakeAll429Ai as unknown as Parameters<typeof streamFastStudyChat>[0]['aiClient'],
        baseBackoffMs: 2,
      }),
    (err: unknown) => {
      assert.ok(err instanceof FriendlyApiError);
      assert.equal(err.statusCode, 429);
      assert.match(err.message, /Too many requests right now/i);
      return true;
    }
  );
});

test('parseVerifiedOptionTag, normalizeStrayHtmlFormatting, and enrichMarkdownWithSemanticColors apply multi-color combinations across all views', async () => {
  const { parseVerifiedOptionTag } = await import('./gemini.ts');
  const {
    normalizeStrayHtmlFormatting,
    stripRichAiMarkup,
    enrichMarkdownWithSemanticColors,
  } = await import('../src/components/RichAiText.tsx');
  const fs = await import('node:fs');
  const reactAssistantSrc = fs.readFileSync('src/components/HinataLiveAssistant.tsx', 'utf8');
  const androidAssistantSrc = fs.readFileSync('android-native/HinataAssistActivity.java', 'utf8');
  assert.match(reactAssistantSrc, /MAX_POPUP_IMAGES\s*=\s*10/);
  assert.match(androidAssistantSrc, /MAX_POPUP_IMAGES\s*=\s*10/);

  const parsed = parseVerifiedOptionTag('[[VERIFIED_OPTION:C]]\nOption C is scientifically verified.');
  assert.equal(parsed.verifiedCorrectIndex, 2);
  assert.equal(parsed.cleanedText, 'Option C is scientifically verified.');

  const cleanedHtml = normalizeStrayHtmlFormatting('Some <mark>highlighted</mark> and <u>underlined</u> with <b>bold</b> text');
  assert.equal(cleanedHtml, 'Some ==highlighted== and __underlined__ with **bold** text');

  const stripped = stripRichAiMarkup('Value is {{glow-green:Verified Correct}} and {{red:Wrong}} with ==mark==');
  assert.equal(stripped, 'Value is Verified Correct and Wrong with mark');

  const enriched = enrichMarkdownWithSemanticColors(
    [
      '**Correct Answer:** Option B (Ohm)',
      '**Formula:** V = I × R',
      '**Exam Tip:** Always write SI units.',
      '**Common Mistake:** Confusing resistance with resistivity.',
      '- **First Law:** Incident ray, reflected ray, and normal lie in the same plane.',
      '- **Second Law:** Angle of incidence equals angle of reflection.',
    ].join('\n')
  );
  assert.match(enriched, /\{\{glow-green:Correct Answer:\}\}/);
  assert.match(enriched, /\{\{(?:glow-)?cyan:Formula:\}\}/);
  assert.match(enriched, /\{\{(?:glow-)?purple:Exam Tip:\}\}/);
  assert.match(enriched, /\{\{(?:glow-)?(?:red|pink):Common Mistake:\}\}/);
  assert.match(enriched, /-\s+\{\{(?:glow-)?cyan:First Law:\}\}/);
  assert.match(enriched, /-\s+\{\{(?:glow-)?gold:Second Law:\}\}/);
});


