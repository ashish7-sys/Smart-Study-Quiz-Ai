import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateWhiteboardAutoTrigger } from '../src/types/whiteboardTutor.ts';
import {
  WHITEBOARD_LIVE_MODELS,
  normalizeToolCallToDrawCommand,
} from './whiteboardLiveTutor.ts';
import { streamFastStudyChat } from './geminiStream.ts';
import {
  autoHighlightQuestionForBoard,
  normalizeMathSymbols,
} from '../src/components/WhiteboardMathText.tsx';
import { buildFocusAnnotationPath } from '../src/components/WhiteboardTutorCanvas.tsx';

test('WHITEBOARD_LIVE_MODELS maintains strict 4-model Gemini Live fallback order', () => {
  assert.deepEqual(WHITEBOARD_LIVE_MODELS, [
    'models/gemini-4-live',
    'models/gemini-3.8-live',
    'models/gemini-3.8-live-extended-thinking',
    'models/gemini-3.1-flash-live-preview',
  ]);
});

test('evaluateWhiteboardAutoTrigger opens whenever toggle is ON', () => {
  const res = evaluateWhiteboardAutoTrigger({
    toggleOn: true,
    userPrompt: 'What is photosynthesis?',
  });
  assert.equal(res.shouldOpen, true);
  assert.equal(res.reason, 'toggle_on');
});

test('evaluateWhiteboardAutoTrigger detects explicit visual/diagram requests even when toggle is OFF', () => {
  for (const prompt of [
    'Explain Pythagoras theorem with a diagram',
    'diagram banakar samjhao ray optics',
    'बोर्ड पर चित्र बनाकर समझाओ',
    'draw a free body diagram for incline plane',
  ]) {
    const res = evaluateWhiteboardAutoTrigger({
      toggleOn: false,
      userPrompt: prompt,
    });
    assert.equal(res.shouldOpen, true, `Expected visual auto-trigger for: ${prompt}`);
    assert.equal(res.reason, 'explicit_visual_request');
  }
});

test('evaluateWhiteboardAutoTrigger escalates on repeated confusion / 2nd+ retry when toggle is OFF', () => {
  // Normal first question -> stays in normal chat
  const first = evaluateWhiteboardAutoTrigger({
    toggleOn: false,
    userPrompt: 'Explain Ohm law simply',
    recentUserMessages: [],
  });
  assert.equal(first.shouldOpen, false);

  // First light confusion with no prior confusion -> does not prematurely pop up
  const lightFirstConfusion = evaluateWhiteboardAutoTrigger({
    toggleOn: false,
    userPrompt: 'samajh nahi aaya',
    recentUserMessages: ['Explain Ohm law simply'],
  });
  assert.equal(lightFirstConfusion.shouldOpen, false);

  // 2nd confusion / repeated follow-up retry -> auto-opens Whiteboard!
  const secondConfusion = evaluateWhiteboardAutoTrigger({
    toggleOn: false,
    userPrompt: 'phir se samjhao samajh nahi aaya',
    recentUserMessages: ['Explain Ohm law simply', 'samajh nahi aaya'],
  });
  assert.equal(secondConfusion.shouldOpen, true);
  assert.equal(secondConfusion.reason, 'repeated_confusion');

  // Strong repeated confusion phrase after prior turn -> auto-opens Whiteboard!
  const strongConfusion = evaluateWhiteboardAutoTrigger({
    toggleOn: false,
    userPrompt: 'I am still confused about this',
    recentUserMessages: ['Explain Ohm law simply'],
  });
  assert.equal(strongConfusion.shouldOpen, true);
  assert.equal(strongConfusion.reason, 'repeated_confusion');
});

test('streamFastStudyChat uses thinkingBudget 1536 and Deep Vision directive when images are attached, and 0 for text-only', async () => {
  const capturedConfigs: Array<Record<string, unknown>> = [];

  const mockAi = {
    models: {
      generateContentStream: async (params: { model: string; config?: Record<string, unknown> }) => {
        capturedConfigs.push(params.config ?? {});
        async function* gen() {
          yield { text: 'Verified deep vision answer' };
        }
        return gen();
      },
    },
  };

  // 1. Text-only call -> thinkingBudget: 0, no Deep Vision directive
  await streamFastStudyChat({
    messages: [{ role: 'user', text: 'Define acceleration' }],
    onChunk: () => {},
    aiClient: mockAi as never,
    baseBackoffMs: 1,
  });

  // 2. Image call -> thinkingBudget: 1536, includes DEEP VISION INSPECTION DIRECTIVE
  await streamFastStudyChat({
    messages: [{ role: 'user', text: 'Solve this image question' }],
    images: [{ mimeType: 'image/jpeg', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' }],
    onChunk: () => {},
    aiClient: mockAi as never,
    baseBackoffMs: 1,
  });

  assert.equal(capturedConfigs.length, 2);
  assert.deepEqual(capturedConfigs[0].thinkingConfig, { thinkingBudget: 0 });
  assert.equal(
    String(capturedConfigs[0].systemInstruction || '').includes('DEEP VISION INSPECTION DIRECTIVE'),
    false
  );
  assert.deepEqual(capturedConfigs[1].thinkingConfig, { thinkingBudget: 1536 });
  assert.equal(
    String(capturedConfigs[1].systemInstruction || '').includes('DEEP VISION INSPECTION DIRECTIVE'),
    true
  );
});

test('Android HinataAssistActivity and android-native Java sources have no duplicate methods, preserve focus safely, and balance braces', () => {
  const nativeDir = path.resolve(process.cwd(), 'android-native');
  const actSrc = fs.readFileSync(path.join(nativeDir, 'HinataAssistActivity.java'), 'utf8');
  const pluginSrc = fs.readFileSync(path.join(nativeDir, 'HinataAssistantPlugin.java'), 'utf8');

  assert.ok(actSrc.includes('sSavedDraftPrompt'), 'Missing sSavedDraftPrompt preservation');
  assert.ok(actSrc.includes('saveDraftPromptBeforeTransition()'), 'Missing draft save before transition');
  assert.ok(actSrc.includes('restoreSavedDraftPromptIfAny()'), 'Missing draft restore after crop');
  assert.ok(actSrc.includes('focusPromptInputForTyping()'), 'Missing keyboard focus restoration');
  assert.ok(actSrc.includes('public void onWindowFocusChanged(boolean hasFocus)'), 'Missing onWindowFocusChanged IME binding');
  assert.ok(actSrc.includes('pendingInputFocusOnWindowGain'), 'Missing deferred focus restoration on window focus gain');
  assert.ok(actSrc.includes('imm.restartInput(promptInput)'), 'Missing InputMethodManager.restartInput(promptInput)');
  assert.ok(
    actSrc.includes('scrollAnswerToBottomWithoutStealingFocus()'),
    'Missing focus-safe scrollAnswerToBottomWithoutStealingFocus()'
  );
  assert.equal(
    actSrc.includes('answerScrollView.fullScroll(View.FOCUS_DOWN)'),
    false,
    'answerScrollView.fullScroll(View.FOCUS_DOWN) steals focus from promptInput onto selectable TextViews'
  );
  const focusMethodDecls = actSrc.match(/private\s+void\s+focusPromptInputForTyping\s*\(\s*\)/g) || [];
  assert.equal(
    focusMethodDecls.length,
    1,
    `Expected exactly 1 declaration of focusPromptInputForTyping(), found ${focusMethodDecls.length}`
  );
  assert.ok(
    actSrc.includes('Explain Step by step with drawing'),
    'Missing Explain Step by step with drawing toggle in native overlay'
  );
  assert.ok(
    actSrc.includes('openInOverlaySmartboard(prompt, attachedImages)'),
    'Native overlay must open AI Smartboard directly inside the floating overlay instead of launching MainActivity'
  );
  assert.equal(
    actSrc.includes('openInAppAiChatInternal(prompt, attachedImages, true)'),
    false,
    'submitPrompt must NOT launch MainActivity when Explain Step by step with drawing is used inside the pop-up'
  );
  assert.ok(
    actSrc.includes('sExplainWithDrawingEnabled = false;'),
    'Fresh pop-up launch & session reset must reset Explain Step by step with drawing toggle to OFF'
  );
  assert.ok(pluginSrc.includes('public void requestInputFocus('), 'Missing requestInputFocus plugin method');
  assert.ok(pluginSrc.includes('openWhiteboard'), 'Missing openWhiteboard handoff payload');

  const javaFiles = fs
    .readdirSync(nativeDir)
    .filter((f) => f.endsWith('.java'))
    .sort();
  assert.ok(javaFiles.length > 0, 'Expected Java files in android-native/');

  for (const name of javaFiles) {
    const src = fs.readFileSync(path.join(nativeDir, name), 'utf8');
    let depth = 0;
    let inStr = false;
    let inChar = false;
    let inLineComment = false;
    let inBlockComment = false;
    // Strip comments/strings while checking brace balance and tracking top-level class method declarations (depth === 1)
    let stripped = '';
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      const next = src[i + 1];
      if (inLineComment) {
        if (ch === '\n') {
          inLineComment = false;
          stripped += '\n';
        }
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 1;
        } else if (ch === '\n') {
          stripped += '\n';
        }
        continue;
      }
      if (inStr) {
        if (ch === '\\') i += 1;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (inChar) {
        if (ch === '\\') i += 1;
        else if (ch === "'") inChar = false;
        continue;
      }
      if (ch === '/' && next === '/') {
        inLineComment = true;
        i += 1;
      } else if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
      } else if (ch === '"') {
        inStr = true;
      } else if (ch === "'") {
        inChar = true;
      } else {
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          assert.ok(depth >= 0, `Unmatched closing brace in ${name}`);
        }
        stripped += ch;
      }
    }
    assert.equal(depth, 0, `Unbalanced braces in ${name} (final depth: ${depth})`);

    // Scan top-level class scope (brace depth === 1) for duplicate method signatures
    const seenTopLevelMethods = new Map<string, number>();
    let lineDepth = 0;
    const lines = stripped.split('\n');
    const methodRe =
      /^\s*(?:(?:public|private|protected|static|final|synchronized|abstract|native)\s+)+(?:<[^>]+>\s+)?[\w.$<>\[\]]+\s+([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)\s*(?:throws\s+[\w.,\s]+)?\{/;
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      if (lineDepth === 1) {
        const m = line.match(methodRe);
        if (m) {
          const methodName = m[1];
          const paramsNorm = m[2]
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => {
              // Strip annotations & final & parameter name, keep erased type
              const cleaned = p
                .replace(/@\w+(?:\([^)]*\))?\s*/g, '')
                .replace(/\bfinal\s+/g, '')
                .trim();
              const parts = cleaned.split(/\s+/);
              return parts.length > 1 ? parts.slice(0, -1).join(' ') : cleaned;
            })
            .join(',');
          const sig = `${methodName}(${paramsNorm})`;
          assert.equal(
            seenTopLevelMethods.has(sig),
            false,
            `Duplicate method ${sig} in ${name} at line ${idx + 1} (first declared at line ${seenTopLevelMethods.get(sig)})`
          );
          seenTopLevelMethods.set(sig, idx + 1);
        }
      }
      for (const c of line) {
        if (c === '{') lineDepth += 1;
        else if (c === '}') lineDepth -= 1;
      }
    }
  }
});

test('normalizeMathSymbols converts raw LaTeX/ASCII operators into clean classroom math notation', () => {
  assert.equal(normalizeMathSymbols('$3 \\times 4 \\Rightarrow 12$'), '3 × 4 ⇒ 12');
  assert.equal(normalizeMathSymbols('\\Delta = b^2 - 4 * a * c'), 'Δ = b^2 - 4 × a × c');
  assert.equal(normalizeMathSymbols('\\therefore x \\leq 5 \\neq 0'), '∴ x ≤ 5 ≠ 0');
  assert.equal(normalizeMathSymbols('30^\\circ + \\theta = \\pi'), '30° + θ = π');
});

test('autoHighlightQuestionForBoard applies focus color tags without altering already tagged text', () => {
  const highlighted = autoHighlightQuestionForBoard('Solve 3/4 = x/12 and find x^2');
  assert.ok(highlighted.includes('{{gold:Solve}}'), `Expected gold tag in: ${highlighted}`);
  assert.ok(highlighted.includes('3/4'), `Expected fraction preserved in: ${highlighted}`);
  assert.ok(highlighted.includes('x^2'), `Expected power preserved in: ${highlighted}`);

  const alreadyTagged = '{{cyan:Prove}} that {{gold:3/4}} = 0.75';
  assert.equal(autoHighlightQuestionForBoard(alreadyTagged), alreadyTagged);
});

test('V3 Firestore envelope keeps <=740k sections plain for cross-version compatibility and gzips oversized >850k payloads losslessly', async () => {
  const { prepareV3ContentForFirestore, restoreV3ContentFromFirestore } = await import(
    '../src/services/firestoreSync.ts'
  );
  // 1. Realistic ~210k V3 topic_blocks payload stays plain JSON (compatible with BOTH old and new APK/web versions)
  const plainBlocks = Array.from({ length: 1100 }, (_, idx) => ({
    titlePrimary: `Topic ${idx + 1}: Reflection and Refraction`,
    explanation: `Detailed BSEB Class 10 explanation paragraph #${idx + 1} with mirror formula 1/f = 1/v + 1/u.`,
    points: ['Point A'],
  }));
  const plainJson = JSON.stringify({ schemaVersion: 3, kind: 'topic_blocks', blocks: plainBlocks });
  const plainOriginal = `<!-- SQ_SCHEMA_V3_JSON:${plainJson}:SQ_SCHEMA_V3_END -->\n\n# Redundant Markdown Tail\n${'extra '.repeat(3000)}`;
  assert.ok(plainJson.length > 180_000 && plainJson.length < 740_000);

  const preparedPlain = await prepareV3ContentForFirestore(plainOriginal);
  assert.ok(preparedPlain, 'prepareV3ContentForFirestore must return plain V3 payload');
  assert.ok(!preparedPlain.includes('"kind":"gzip_b64"'), 'Must avoid gzip_b64 under 740k chars');
  assert.ok(preparedPlain.length < 750_000);

  // 2. Extra-large >850k V3 payload exercises gzip_b64 fallback and round-trips losslessly
  const hugeBlocks = Array.from({ length: 5000 }, (_, idx) => ({
    titlePrimary: `Topic ${idx + 1}: Electricity and Magnetism`,
    explanation: `Comprehensive physics board exam explanation #${idx + 1} with Ohm Law V = IR and Joule Heating H = I^2 R t.`,
    points: ['Point 1', 'Point 2'],
  }));
  const rawJson = JSON.stringify({ schemaVersion: 3, kind: 'topic_blocks', blocks: hugeBlocks });
  const original = `<!-- SQ_SCHEMA_V3_JSON:${rawJson}:SQ_SCHEMA_V3_END -->`;

  assert.ok(rawJson.length > 850_000, 'Raw JSON must exceed 850k chars to exercise gzip envelope fallback');
  const prepared = await prepareV3ContentForFirestore(original);
  assert.ok(prepared, 'prepareV3ContentForFirestore must return a valid compact string');
  assert.ok(prepared.length < 750_000, `Expected <750k chars, got ${prepared.length}`);
  assert.ok(prepared.includes('"kind":"gzip_b64"'), 'Expected gzip_b64 envelope only for >740k/850k JSON');

  const restored = await restoreV3ContentFromFirestore(prepared);
  assert.ok(restored, 'restoreV3ContentFromFirestore must inflate cleanly');
  const extractedJson = restored
    .replace('<!-- SQ_SCHEMA_V3_JSON:', '')
    .replace(':SQ_SCHEMA_V3_END -->', '');
  assert.equal(extractedJson, rawJson);
});

test('normalizeToolCallToDrawCommand normalizes set_question_text and underline/circle highlight_element args', () => {
  const qCmd = normalizeToolCallToDrawCommand('set_question_text', {
    question_text: 'Find x if 3/4 = x/12 and compute x^2',
    subject_tag: 'Algebra',
  });
  assert.ok(qCmd && qCmd.type === 'set_question_text');
  assert.equal(qCmd.questionText, 'Find x if 3/4 = x/12 and compute x^2');
  assert.equal(qCmd.subjectTag, 'Algebra');

  const circleCmd = normalizeToolCallToDrawCommand('highlight_element', {
    target_id: 'step-2',
    style: 'circle',
    color: '#fbbf24',
    note: 'Key step',
  });
  assert.ok(circleCmd && circleCmd.type === 'highlight_element');
  assert.equal(circleCmd.targetId, 'step-2');
  assert.equal(circleCmd.style, 'circle');
  assert.equal(circleCmd.color, '#fbbf24');

  const underlineCmd = normalizeToolCallToDrawCommand('highlight_element', {
    targetId: 'tri-1',
    style: 'underline',
  });
  assert.ok(underlineCmd && underlineCmd.type === 'highlight_element');
  assert.equal(underlineCmd.style, 'underline');
});

test('buildFocusAnnotationPath produces valid SVG paths for hand-drawn underline and circle focus marks', () => {
  const bounds = { x: 100, y: 120, w: 180, h: 48 };
  const underlinePath = buildFocusAnnotationPath('underline', bounds);
  assert.ok(underlinePath.startsWith('M '), `Expected SVG M path for underline, got ${underlinePath}`);
  assert.ok(underlinePath.includes('Q '), `Expected smooth quadratic wave in underline path: ${underlinePath}`);
  assert.equal(underlinePath.includes('NaN'), false, `Underline path must not contain NaN: ${underlinePath}`);

  const circlePath = buildFocusAnnotationPath('circle', bounds);
  assert.ok(circlePath.startsWith('M '), `Expected SVG M path for circle, got ${circlePath}`);
  assert.ok(circlePath.includes('A '), `Expected elliptical arc hand-drawn circle in path: ${circlePath}`);
  assert.equal(circlePath.includes('NaN'), false, `Circle path must not contain NaN: ${circlePath}`);
});

test('WhiteboardLiveTutor does not silence Gemini Live tool responses with FunctionResponseScheduling.SILENT', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'server', 'whiteboardLiveTutor.ts'), 'utf8');
  assert.equal(
    src.includes('FunctionResponseScheduling.SILENT'),
    false,
    'FunctionResponseScheduling.SILENT causes Gemini Live 4 to swallow speech & stop drawing after 1 line'
  );
});

test('WhiteboardTutorModal defers explanation recording until first explanation event and handles upstream closed events', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'WhiteboardTutorModal.tsx'),
    'utf8'
  );
  assert.ok(src.includes('startExplanationRecordingIfNeeded'), 'Must defer recording start via helper');
  assert.ok(src.includes('recordingStartedRef'), 'Must track whether explanation recording has begun');
  assert.ok(src.includes("msg.type === 'closed'"), 'Must handle upstream Gemini Live closed messages cleanly');
});


