import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGeminiClientForRequest,
  extractUserGeminiKey,
  maskGeminiKey,
} from './aiClientFactory.ts';
import { buildOnDemandAppContext } from './appSelfAwareness.ts';
import { formatCleanMathText } from '../src/utils/formatCleanMathText.ts';

test('formatCleanMathText converts LaTeX wrappers, subscripts, superscripts, and operators cleanly', () => {
  assert.equal(formatCleanMathText('Photosynthesis releases $O_2$ and uses $CO_2$'), 'Photosynthesis releases O₂ and uses CO₂');
  assert.equal(formatCleanMathText('$$H_2 + N_2 \\rightarrow NH_3$$'), 'H₂ + N₂ → NH₃');
  assert.equal(formatCleanMathText('Area = $x^2 \\times 5 \\div 2$'), 'Area = x² × 5 ÷ 2');
  assert.equal(formatCleanMathText('Angle = $90^\\circ$'), 'Angle = 90°');
  assert.equal(formatCleanMathText(''), '');
});

test('buildOnDemandAppContext returns empty string for normal study questions and accurate live context for app queries', () => {
  assert.equal(
    buildOnDemandAppContext({
      userText: 'Explain Newton second law with a numerical example',
      isPersonalKey: true,
      maskedPersonalKey: 'AQ.Ab8••••Md',
    }),
    ''
  );

  const personalCtx = buildOnDemandAppContext({
    userText: 'Mera app kaun sa API key use kar raha hai aur update Play Store se hoga?',
    isPersonalKey: true,
    maskedPersonalKey: 'AQ.Ab8••••Md',
  });
  assert.match(personalCtx, /PERSONAL Gemini API Key/i);
  assert.match(personalCtx, /AQ\.Ab8••••Md/);
  assert.match(personalCtx, /NOT published on Google Play Store/i);
  assert.match(personalCtx, /Latest update/i);

  const defaultCtx = buildOnDemandAppContext({
    userText: 'Is StudyQuiz AI on Play Store?',
    isPersonalKey: false,
  });
  assert.match(defaultCtx, /SHARED DEFAULT Developer API Key/i);
  assert.match(defaultCtx, /NOT published on Google Play Store/i);
});

test('aiClientFactory extracts, masks, and builds AQ.-aware client cleanly without leaking secrets', () => {
  const dummyAq = 'AQ.DummyTest_Key-0123456789abcdefghijklmnopqrstuvwxyz';
  assert.equal(extractUserGeminiKey({ 'x-user-gemini-key': dummyAq }), dummyAq);
  assert.equal(extractUserGeminiKey({ 'X-User-Gemini-Key': `\u200B${dummyAq}\uFEFF` }), dummyAq);
  assert.equal(extractUserGeminiKey({ 'x-user-gemini-key': 'bad-key' }), '');
  assert.equal(maskGeminiKey(dummyAq), 'AQ.Dum••••yz');

  const created = createGeminiClientForRequest(dummyAq);
  assert.equal(created.isPersonalKey, true);
  assert.ok(created.ai);
});
