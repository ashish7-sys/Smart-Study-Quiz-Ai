import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveNotebookLines,
  computeVoiceSyncedHighlights,
  parseSolutionToRichBlocks,
  sanitizeInlineImage,
  tokenizeBoardLineForReveal,
} from './whiteboardSync.ts';
import { normalizeMathSymbols } from '../components/WhiteboardMathText.tsx';
import {
  normalizeToolCallToDrawCommand,
  safeParseSmartboardJson,
  WHITEBOARD_TOOL_DECLARATIONS,
} from '../../server/whiteboardLiveTutor.ts';
import {
  computePaddedCropRect,
  normalizeDiagramBox,
  transformDiagramRgbaForDarkBoard,
} from './diagramImageProcessor.ts';
import type { HighlightElementCommand, WhiteboardDrawCommand } from '../types/whiteboardTutor.ts';

test('sanitizeInlineImage strips data URL prefixes, normalizes image/jpg, and rejects empty payloads', () => {
  const fromDataUrl = sanitizeInlineImage({
    data: 'data:image/png;base64, iVBORw0KGgo=\n',
    mimeType: 'image/jpeg',
  });
  assert.deepEqual(fromDataUrl, {
    data: 'iVBORw0KGgo=',
    mimeType: 'image/png',
  });

  const normalizedJpg = sanitizeInlineImage({
    data: 'abc123==',
    mimeType: 'image/jpg',
  });
  assert.deepEqual(normalizedJpg, {
    data: 'abc123==',
    mimeType: 'image/jpeg',
  });

  assert.equal(sanitizeInlineImage({ data: '   ', mimeType: 'image/png' }), null);
  assert.equal(sanitizeInlineImage(null), null);
});

test('buildLiveNotebookLines converts write_board_line and legacy write_formula_step into natural notebook lines', () => {
  const cmds: WhiteboardDrawCommand[] = [
    {
      type: 'write_board_line',
      id: 'line-1',
      lineNumber: 1,
      kind: 'text',
      text: 'माना √3 एक परिमेय संख्या है, जहाँ p और q सह-अभाज्य हैं (q ≠ 0)',
    },
    {
      type: 'write_board_line',
      id: 'line-2',
      lineNumber: 2,
      kind: 'equation',
      text: '√3 = p/q',
      speakKeywords: ['root 3', 'p/q'],
    },
    {
      type: 'write_board_line',
      id: 'line-3',
      lineNumber: 3,
      kind: 'note',
      text: '(दोनों तरफ वर्ग करने पर)',
    },
    {
      type: 'write_formula_step',
      id: 'step-4',
      stepNumber: 4,
      title: 'Squaring',
      formula: '3q^2 = p^2',
      explanation: 'यहाँ 3, p² को विभाजित करता है।',
    },
  ];

  const lines = buildLiveNotebookLines(cmds, false);
  assert.equal(lines.length, 5);
  assert.equal(lines[0].kind, 'text');
  assert.equal(lines[1].kind, 'equation');
  assert.equal(lines[1].text, '√3 = p/q');
  assert.equal(lines[2].kind, 'note');
  assert.equal(lines[3].kind, 'text');
  assert.equal(lines[4].kind, 'equation');
  assert.equal(lines[4].text, '3q^2 = p^2');
});

test('computeVoiceSyncedHighlights blocks premature highlights before voice starts and activates on exact spoken phrase', () => {
  const lines = buildLiveNotebookLines(
    [
      {
        type: 'write_board_line',
        id: 'line-1',
        lineNumber: 1,
        kind: 'text',
        text: 'माना √3 एक परिमेय संख्या है।',
      },
      {
        type: 'write_board_line',
        id: 'line-2',
        lineNumber: 2,
        kind: 'equation',
        text: '√3 = p/q',
        speakKeywords: ['root 3', 'p q'],
      },
      {
        type: 'write_board_line',
        id: 'line-3',
        lineNumber: 3,
        kind: 'equation',
        text: '3q² = p²',
        speakKeywords: ['3q square', 'p square'],
      },
    ],
    false
  );

  const highlightCommands: HighlightElementCommand[] = [
    {
      type: 'highlight_element',
      targetId: 'line-2',
      style: 'circle',
      color: '#fbbf24',
      triggerPhrase: 'root 3 barabar p q',
    },
  ];

  // 1. Before voice begins -> MUST return zero highlights (no premature ghera!)
  const beforeVoice = computeVoiceSyncedHighlights({
    lines,
    highlightCommands,
    assistantSpeechText: '',
    recentSpeechChunk: '',
    isSpeaking: false,
  });
  assert.equal(beforeVoice.size, 0, 'Must never draw premature highlights before teacher starts speaking');

  // 2. While speaking an unrelated intro sentence -> triggerPhrase not spoken yet, so line-2 stays unmarked
  const unrelatedSpeech = computeVoiceSyncedHighlights({
    lines,
    highlightCommands,
    assistantSpeechText: 'Aaj hum virodhabhas vidhi se prashna hal karenge.',
    recentSpeechChunk: 'Aaj hum virodhabhas vidhi se prashna hal karenge.',
    isSpeaking: true,
  });
  assert.equal(unrelatedSpeech.has('line-2'), false);

  // 3. Exact moment teacher says "yaha root 3 barabar p/q hai" -> line-2 highlights with primary focus!
  const syncedSpeech = computeVoiceSyncedHighlights({
    lines,
    highlightCommands,
    assistantSpeechText: 'Hum ise virodhabhas vidhi se hal karenge. Yaha root 3 barabar p/q hai.',
    recentSpeechChunk: 'Yaha root 3 barabar p/q hai.',
    isSpeaking: true,
  });
  assert.equal(syncedSpeech.has('line-2'), true);
  assert.equal(syncedSpeech.get('line-2')?.style, 'circle');
  assert.equal(syncedSpeech.get('line-2')?.isPrimaryFocus, true);
});

test('parseSolutionToRichBlocks structures Hindi board-exam proof into color-coded headings, steps, equations, and conclusion', () => {
  const sampleHindiProof = [
    'यह प्रश्न कक्षा 10 की गणित (वास्तविक संख्याएँ) की बोर्ड परीक्षाओं में बार-बार पूछा जाता है। इसे हम विरोधाभास विधि (Method of Contradiction) से सिद्ध करेंगे:',
    'सिद्ध करना है:',
    '√3 एक अपरिमेय संख्या (Irrational Number) है।',
    'उपपत्ति (Proof):',
    'चरण 1: विपरीत मानना',
    'मान लेते हैं कि √3 एक परिमेय संख्या (Rational Number) है।',
    '√3 = a / b',
    'चरण 2: दोनों पक्षों का वर्ग करना',
    '3b² = a² ......(समीकरण 1)',
    'चरण 4: विरोधाभास और निष्कर्ष',
    'अतः, यह सिद्ध होता है कि √3 एक अपरिमेय संख्या है।',
    '(इति सिद्धम् / Hence Proved)',
  ].join('\n');

  const blocks = parseSolutionToRichBlocks(sampleHindiProof);
  assert.ok(blocks.length >= 10);
  assert.equal(blocks[0].kind, 'paragraph');
  assert.equal(blocks[1].kind, 'heading');
  assert.equal(blocks[1].accent, 'cyan');
  assert.equal(blocks[3].kind, 'heading');
  assert.equal(blocks[3].accent, 'amber');
  assert.equal(blocks[4].kind, 'step-heading');
  assert.equal(blocks[6].kind, 'equation');
  assert.equal(blocks[8].kind, 'equation');
  assert.equal(blocks[blocks.length - 1].kind, 'conclusion');
  assert.equal(blocks[blocks.length - 1].accent, 'emerald');
});

test('parseSolutionToRichBlocks strips or converts inline **bold** markdown inside conclusion, headings, and steps without literal ** leaks', () => {
  const md = [
    '### **Given:**',
    '**Step 1: Formula**',
    'KE = (1/2) m v^2',
    '**Final Answer:** 18 J',
  ].join('\n');

  const blocks = parseSolutionToRichBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].kind, 'heading');
  assert.equal(blocks[0].text.includes('**'), false);
  assert.equal(blocks[1].kind, 'step-heading');
  assert.equal(blocks[1].text.includes('**'), false);
  assert.equal(blocks[2].kind, 'equation');
  assert.equal(blocks[3].kind, 'conclusion');
  assert.equal(blocks[3].text.includes('**'), false);
  assert.equal(blocks[3].text, '{{gold:Final Answer:}} 18 J');
});

test('normalizeMathSymbols removes raw LaTeX operator leaks like \\gcd and \\lcm', () => {
  assert.equal(
    normalizeMathSymbols('Contradiction! Since \\gcd(a,b) = 1, \\sqrt{3} is irrational.'),
    'Contradiction! Since gcd(a,b) = 1, \\sqrt{3} is irrational.'
  );
  assert.equal(normalizeMathSymbols('\\lcm(6, 8) = 24 and x \\notin \\mathbb{Q}'), 'lcm(6, 8) = 24 and x ∉ Q');
});

test('normalizeToolCallToDrawCommand normalizes write_board_line and trigger_phrase on highlight_element', () => {
  const lineCmd = normalizeToolCallToDrawCommand('write_board_line', {
    line_number: 2,
    kind: 'equation',
    text: '√3 = p/q',
    speak_keywords: ['root 3', 'p/q'],
  });
  assert.ok(lineCmd && lineCmd.type === 'write_board_line');
  assert.equal(lineCmd.lineNumber, 2);
  assert.equal(lineCmd.kind, 'equation');
  assert.equal(lineCmd.text, '√3 = p/q');
  assert.deepEqual(lineCmd.speakKeywords, ['root 3', 'p/q']);

  const hlCmd = normalizeToolCallToDrawCommand('highlight_element', {
    target_id: 'line-2',
    style: 'underline',
    trigger_phrase: 'yaha root 3 barabar p/q',
  });
  assert.ok(hlCmd && hlCmd.type === 'highlight_element');
  assert.equal(hlCmd.triggerPhrase, 'yaha root 3 barabar p/q');
});

test('safeParseSmartboardJson recovers valid JSON containing single-escaped LaTeX commands like \\frac and \\sqrt', () => {
  const brokenJson = '{"formula": "\\sqrt{3} = \\frac{p}{q}, q \\neq 0, 3 \\times 2 = 6", "steps": [{"stepNumber": 1}]}';
  const parsed = safeParseSmartboardJson<{ formula: string; steps: Array<{ stepNumber: number }> }>(brokenJson);
  assert.ok(parsed);
  assert.equal(parsed.steps.length, 1);
  assert.ok(parsed.formula.includes('frac{p}{q}'));
  assert.ok(parsed.formula.includes('sqrt{3}'));
});

test('normalizeDiagramBox and computePaddedCropRect validate coordinates and add safe padding for edge labels', () => {
  assert.deepEqual(normalizeDiagramBox([257, 115, 446, 862]), [257, 115, 446, 862]);
  assert.equal(normalizeDiagramBox([500, 100, 400, 800]), null);
  assert.equal(normalizeDiagramBox([100, 100, 120, 120]), null);
  assert.equal(normalizeDiagramBox(null), null);

  const rect = computePaddedCropRect(1000, 2000, [250, 100, 450, 860], 0.05);
  assert.ok(rect.sx < 100, 'Left padding should preserve edge labels like O and z');
  assert.ok(rect.sy < 500, 'Top padding should preserve labels like 4m');
  assert.ok(rect.sx + rect.sw > 860, 'Right padding should preserve labels like ω');
  assert.ok(rect.sx >= 0 && rect.sy >= 0 && rect.sx + rect.sw <= 1000 && rect.sy + rect.sh <= 2000);
});

test('transformDiagramRgbaForDarkBoard converts black-ink-on-white-paper into bright chalk on transparent dark board', () => {
  const rgba = new Uint8ClampedArray([
    250, 250, 250, 255,
    248, 249, 252, 255,
    252, 252, 250, 255,
    245, 245, 245, 255,
    250, 250, 250, 255,
    249, 250, 251, 255,
    15, 15, 18, 255,
    35, 35, 40, 255,
  ]);

  const result = transformDiagramRgbaForDarkBoard(rgba, 4, 2);
  assert.equal(result.wasLightPaper, true);
  assert.equal(rgba[3], 0, 'White paper pixel must become transparent');
  const inkOffset = 6 * 4;
  assert.ok(rgba[inkOffset] >= 225, `Expected bright chalk R >= 225, got ${rgba[inkOffset]}`);
  assert.ok(rgba[inkOffset + 1] >= 235, `Expected bright chalk G >= 235, got ${rgba[inkOffset + 1]}`);
  assert.equal(rgba[inkOffset + 2], 255, 'Expected bright chalk B === 255');
  assert.ok(rgba[inkOffset + 3] >= 220, 'Ink stroke must remain opaque and crisp');
});

test('normalizeMathSymbols renders \\vec{L}, \\hat{k}, \\omega_spin, and strips stray $ without raw LaTeX leaks', () => {
  const rendered = normalizeMathSymbols('The angular momentum is $L_{cm} = I_{cm}\\omega_spin + \\vec{L} along \\hat{k} at \\theta_0');
  assert.equal(rendered.includes('\\vec'), false);
  assert.equal(rendered.includes('\\hat'), false);
  assert.equal(rendered.includes('\\omega'), false);
  assert.equal(rendered.includes('\\theta'), false);
  assert.equal(rendered.includes('$'), false);
  assert.ok(rendered.includes('L\u20D7'));
  assert.ok(rendered.includes('k\u0302'));
  assert.ok(rendered.includes('ω_spin'));
  assert.ok(rendered.includes('θ_0'));
});

test('set_question_text preserves full long JEE multi-option questions (> 950 chars) without truncation', () => {
  const longJeeQuestion =
    'Q.7 Two thin circular discs of mass m and 4m, having radii of a and 2a, respectively, are rigidly fixed by a massless, rigid rod of length l = √24 a through their centers. This assembly is laid on a firm and flat surface, and set rolling without slipping on the surface so that the angular speed about the axis of the rod is ω. The angular momentum of the entire assembly about the point O is L⃗ (see the figure). Which of the following statement(s) is(are) true?\n' +
    '(A) The center of mass of the assembly rotates about the z-axis with an angular speed of ω/5\n' +
    '(B) The magnitude of angular momentum of center of mass of the assembly about the point O is 17ma²ω/2\n' +
    '(C) The magnitude of angular momentum of the assembly about its center of mass is 17ma²ω/2\n' +
    '(D) The magnitude of the z-component of L⃗ is 55ma²ω — extra verification sentence to ensure even very long multi-part JEE Advanced physics questions well beyond 950 characters are preserved completely verbatim without cutting off option (D) or any units or symbols.';
  assert.ok(longJeeQuestion.length > 950);

  const cmd = normalizeToolCallToDrawCommand('set_question_text', {
    question_text: longJeeQuestion,
    subject_tag: 'Physics',
  });
  assert.ok(cmd && cmd.type === 'set_question_text');
  assert.equal(cmd.questionText, longJeeQuestion);
  assert.ok(cmd.questionText.includes('55ma²ω'));
});

test('WHITEBOARD_TOOL_DECLARATIONS configure NON_BLOCKING behavior for uninterrupted Live voice', () => {
  assert.ok(WHITEBOARD_TOOL_DECLARATIONS.length >= 4);
  for (const decl of WHITEBOARD_TOOL_DECLARATIONS) {
    assert.equal(
      (decl as { behavior?: string }).behavior,
      'NON_BLOCKING',
      `Tool ${decl.name} must use NON_BLOCKING behavior so Live audio never chops`
    );
  }
});

test('tokenizeBoardLineForReveal preserves LaTeX commands and highlight tags as atomic tokens', () => {
  const sample = 'Formula {{gold:F = m a}} and \\frac{v^2}{r} + \\sqrt{2gh}';
  const tokens = tokenizeBoardLineForReveal(sample);
  assert.equal(tokens.join(''), sample);
  assert.ok(tokens.some((t) => t.startsWith('{{gold:F = m a}}')));
  assert.ok(tokens.some((t) => t.startsWith('\\frac{v^2}{r}')));
  assert.ok(tokens.some((t) => t.startsWith('\\sqrt{2gh}')));
});



