import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_VISION_MODELS,
  LIVE_TRANSLATE_MODELS,
  getCandidateLiveModels,
  buildExtractorSystemPrompt,
} from './liveVisionExtractor.ts';
import { buildStructuredMultiTurnContents } from './gemini.ts';
import {
  MAX_CHAT_IMAGES,
  LIVE_VISION_BATCH_SIZE,
  extractImagesContextViaBackend,
  type LiveVisionExtractResponseItem,
} from '../src/services/liveVisionClient.ts';

test('LIVE_VISION_MODELS follows exact priority order and excludes translate/transcribe models', () => {
  assert.deepEqual([...LIVE_VISION_MODELS], [
    'models/gemini-2.5-flash-native-audio-preview-12-2025',
    'models/gemini-3.8-live',
    'models/gemini-4-live',
    'models/gemini-3.1-flash-live-preview',
    'models/gemini-2.5-flash-native-audio-latest',
  ]);

  const generalModels = getCandidateLiveModels(false);
  assert.deepEqual([...generalModels], [...LIVE_VISION_MODELS]);
  for (const model of generalModels) {
    assert.equal(model.includes('translate'), false, `General mode must not include ${model}`);
    assert.equal(model.includes('transcribe'), false, `General mode must not include ${model}`);
  }
});

test('getCandidateLiveModels(true) prioritizes LIVE_TRANSLATE_MODELS before vision fallbacks', () => {
  assert.deepEqual([...LIVE_TRANSLATE_MODELS], [
    'gemini-4-live-translate',
    'gemini-3.5-live-translate',
  ]);

  const translateModels = getCandidateLiveModels(true);
  assert.equal(translateModels[0], 'gemini-4-live-translate');
  assert.equal(translateModels[1], 'gemini-3.5-live-translate');
  assert.deepEqual(translateModels.slice(2), [...LIVE_VISION_MODELS]);
});

test('buildExtractorSystemPrompt differentiates general study analysis and translate mode', () => {
  const studyPrompt = buildExtractorSystemPrompt(false);
  const translatePrompt = buildExtractorSystemPrompt(true);

  assert.match(studyPrompt, /formula|diagram|question/i);
  assert.match(translatePrompt, /translate/i);
  assert.notEqual(studyPrompt, translatePrompt);
});

test('extractImagesContextViaBackend chunks 20 images into batches of 3, sorts out-of-order results, and tracks progress', async () => {
  assert.equal(MAX_CHAT_IMAGES, 20);
  assert.equal(LIVE_VISION_BATCH_SIZE, 3);

  const images = Array.from({ length: 20 }, (_, i) => ({
    mimeType: 'image/jpeg' as const,
    data: `BASE64_IMAGE_PAYLOAD_${i + 1}`,
    label: `page_${i + 1}.jpg`,
  }));

  const observedBatchSizes: number[] = [];
  const observedTranslateFlags: boolean[] = [];
  const progressEvents: Array<[number, number]> = [];

  const summary = await extractImagesContextViaBackend(
    images,
    async (payload) => {
      observedBatchSizes.push(payload.images.length);
      observedTranslateFlags.push(payload.isTranslateMode);

      // Deliberately reverse result order within each batch to verify index sorting
      const results: LiveVisionExtractResponseItem[] = [...payload.images]
        .reverse()
        .map((img) => ({
          index: img.index,
          label: img.label || `Image ${img.index + 1}`,
          text: img.index === 5 ? 'Could not extract readable details from this image.' : `Extracted Q${img.index + 1}`,
          modelUsed: img.index === 5 ? null : img.index % 2 === 0 ? 'gemini-4-live' : 'gemini-3.8-live',
          success: img.index !== 5,
          ...(img.index === 5 ? { error: 'Simulated timeout' } : {}),
        }));

      return { results };
    },
    {
      isTranslateMode: false,
      onProgress: (completed, total) => progressEvents.push([completed, total]),
    }
  );

  assert.deepEqual(observedBatchSizes, [3, 3, 3, 3, 3, 3, 2]);
  assert.equal(observedTranslateFlags.every((flag) => flag === false), true);
  assert.deepEqual(progressEvents, [
    [0, 20],
    [3, 20],
    [6, 20],
    [9, 20],
    [12, 20],
    [15, 20],
    [18, 20],
    [20, 20],
  ]);

  assert.equal(summary.totalCount, 20);
  assert.equal(summary.failedCount, 1);
  assert.deepEqual(summary.modelsUsed.sort(), ['gemini-3.8-live', 'gemini-4-live']);
  assert.match(summary.contextBlock, /^--- ATTACHED IMAGES CONTEXT \(20 IMAGES\) ---/);
  assert.match(summary.contextBlock, /--- END OF ATTACHED IMAGES CONTEXT ---$/);

  const pos1 = summary.contextBlock.indexOf('[Image 1 (page_1.jpg)]:\nExtracted Q1');
  const pos2 = summary.contextBlock.indexOf('[Image 2 (page_2.jpg)]:\nExtracted Q2');
  const pos20 = summary.contextBlock.indexOf('[Image 20 (page_20.jpg)]:\nExtracted Q20');
  assert.ok(pos1 > 0 && pos2 > pos1 && pos20 > pos2, 'Blocks must be sorted by image index');
});

test('extractImagesContextViaBackend enforces MAX_CHAT_IMAGES cap and handles empty list', async () => {
  let called = false;
  const emptySummary = await extractImagesContextViaBackend([], async () => {
    called = true;
    return { results: [] };
  });
  assert.equal(called, false);
  assert.equal(emptySummary.totalCount, 0);
  assert.equal(emptySummary.contextBlock, '');

  const twentyFive = Array.from({ length: 25 }, (_, i) => ({
    mimeType: 'image/jpeg' as const,
    data: `PAYLOAD_${i}`,
    label: `img_${i}.jpg`,
  }));

  let totalSent = 0;
  const capped = await extractImagesContextViaBackend(
    twentyFive,
    async (payload) => {
      totalSent += payload.images.length;
      return {
        results: payload.images.map((img) => ({
          index: img.index,
          label: img.label || `Image ${img.index + 1}`,
          text: `Text ${img.index}`,
          modelUsed: 'gemini-4-live',
          success: true,
        })),
      };
    },
    { isTranslateMode: true }
  );

  assert.equal(totalSent, 20);
  assert.equal(capped.totalCount, 20);
  assert.equal(capped.failedCount, 0);
});

test('buildStructuredMultiTurnContents appends extractedImageContext without mutating caller messages or adding raw images', () => {
  const originalMessages = [
    { role: 'user' as const, text: 'Let us study Ohm law.' },
    { role: 'assistant' as const, text: 'Sure! V = I * R.' },
    { role: 'user' as const, text: 'Solve all questions from these 12 pages.' },
  ];
  const snapshot = JSON.stringify(originalMessages);

  const contextBlock =
    '--- ATTACHED IMAGES CONTEXT (12 IMAGES) ---\n\n[Image 1 (p1.jpg)]:\nFind resistance when V=10V, I=2A.\n\n--- END OF ATTACHED IMAGES CONTEXT ---';

  const turns = buildStructuredMultiTurnContents(originalMessages, [], contextBlock);

  // Original array must stay completely untouched
  assert.equal(JSON.stringify(originalMessages), snapshot);

  assert.equal(turns.length, 3);
  assert.equal(turns[0].role, 'user');
  assert.equal(turns[1].role, 'model');
  assert.equal(turns[2].role, 'user');

  // Verify zero inlineData parts when Stage 2 sends images: []
  for (const turn of turns) {
    for (const part of turn.parts) {
      assert.equal('inlineData' in part, false);
    }
  }

  const finalPart = turns[2].parts[0];
  assert.ok('text' in finalPart);
  assert.match(finalPart.text, /Solve all questions from these 12 pages\./);
  assert.match(finalPart.text, /Find resistance when V=10V, I=2A\./);
});

test('buildStructuredMultiTurnContents supports image-only prompt with extractedImageContext', () => {
  const turns = buildStructuredMultiTurnContents(
    [],
    [],
    '--- ATTACHED IMAGES CONTEXT (1 IMAGE) ---\n\n[Image 1 (note.jpg)]:\nF = m * a\n\n--- END OF ATTACHED IMAGES CONTEXT ---'
  );

  assert.equal(turns.length, 1);
  assert.equal(turns[0].role, 'user');
  const part = turns[0].parts[0];
  assert.ok('text' in part);
  assert.match(part.text, /Please analyze the attached image\(s\)/);
  assert.match(part.text, /F = m \* a/);
});
