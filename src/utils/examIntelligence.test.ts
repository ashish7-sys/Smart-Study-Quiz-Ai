import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAntiRepetitionBlock,
  detectBoardName,
  detectWebAndExamIntent,
  extractVerifiedWebSourcesFromResponse,
  pickPredictionVariationAngle,
} from './examIntelligence';

test('detectWebAndExamIntent classifies Bihar Board official sample paper & prediction prompts', () => {
  const bsebSample = detectWebAndExamIntent(
    'Bihar board class 10 science ke official sample paper ke question ka quiz banao'
  );
  assert.equal(bsebSample.needsWebSearch, true);
  assert.equal(bsebSample.examMode, 'pyq_official');
  assert.equal(bsebSample.detectedBoard, 'Bihar Board (BSEB)');

  const pred = detectWebAndExamIntent(
    'CBSE class 12 physics board exam 2026 ke liye VVI question prediction quiz banao'
  );
  assert.equal(pred.needsWebSearch, true);
  assert.equal(pred.examMode, 'board_prediction');
  assert.equal(pred.detectedBoard, 'CBSE');

  const pyqLinks = detectWebAndExamIntent(
    'Previous year question papers ka official link do Bihar Board class 10'
  );
  assert.equal(pyqLinks.needsWebSearch, true);
  assert.equal(pyqLinks.asksForLinks, true);
  assert.equal(pyqLinks.detectedBoard, 'Bihar Board (BSEB)');
});

test('detectWebAndExamIntent keeps standard normal study prompts fast without unnecessary web search', () => {
  const normal = detectWebAndExamIntent('Create a 10-question quiz on Photosynthesis');
  assert.equal(normal.examMode, 'normal');
  assert.equal(normal.needsWebSearch, false);
  assert.equal(normal.detectedBoard, null);
});

test('detectBoardName identifies major Indian boards and competitive exams', () => {
  assert.equal(detectBoardName('बिहार बोर्ड कक्षा 10 गणित'), 'Bihar Board (BSEB)');
  assert.equal(detectBoardName('UP Board class 12 chemistry'), 'UP Board (UPMSP)');
  assert.equal(detectBoardName('NEET Biology PYQ'), 'NEET (NTA)');
  assert.equal(detectBoardName('JEE Main Physics'), 'JEE (NTA)');
});

test('extractVerifiedWebSourcesFromResponse safely extracts deduplicated https sources and drops unsafe schemes', () => {
  const mockResp = {
    candidates: [
      {
        groundingMetadata: {
          groundingChunks: [
            { web: { uri: 'https://biharboardonline.bihar.gov.in/model-paper', title: 'BSEB Official' } },
            { web: { uri: 'https://biharboardonline.bihar.gov.in/model-paper', title: 'Duplicate' } },
            { web: { uri: 'javascript:alert(1)', title: 'Unsafe' } },
            { web: { uri: 'https://cbseacademic.nic.in/SQP_CLASSX_2025-26.html', title: 'CBSE SQP' } },
          ],
        },
      },
    ],
  };
  const sources = extractVerifiedWebSourcesFromResponse(mockResp);
  assert.equal(sources.length, 2);
  assert.equal(sources[0].url, 'https://biharboardonline.bihar.gov.in/model-paper');
  assert.equal(sources[1].title, 'CBSE SQP');
});

test('pickPredictionVariationAngle and buildAntiRepetitionBlock produce non-empty structured guidance', () => {
  const angle1 = pickPredictionVariationAngle(0, 1000);
  const angle2 = pickPredictionVariationAngle(3, 1000);
  assert.notEqual(angle1, angle2);

  const block = buildAntiRepetitionBlock([
    'What is Ohm law and its SI unit?',
    'short',
    'Define photosynthesis and write its balanced chemical equation.',
  ]);
  assert.match(block, /STRICT ANTI-REPETITION RULE/);
  assert.match(block, /Ohm law/);
  assert.doesNotMatch(block, /short/);
});
