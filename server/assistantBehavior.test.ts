import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(root, relPath), 'utf8');

function checkDelimiterBalance(source: string, filename: string) {
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let brace = 0;
  let paren = 0;
  let bracket = 0;

  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (c === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (c === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === '"') inDouble = false;
      continue;
    }

    if (c === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (c === "'") {
      inSingle = true;
      continue;
    }
    if (c === '"') {
      inDouble = true;
      continue;
    }

    if (c === '{') brace++;
    else if (c === '}') brace--;
    else if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (c === '[') bracket++;
    else if (c === ']') bracket--;

    assert.ok(brace >= 0, `${filename}: negative brace depth at index ${i}`);
    assert.ok(paren >= 0, `${filename}: negative paren depth at index ${i}`);
    assert.ok(bracket >= 0, `${filename}: negative bracket depth at index ${i}`);
  }

  assert.equal(brace, 0, `${filename}: unbalanced {} (${brace})`);
  assert.equal(paren, 0, `${filename}: unbalanced () (${paren})`);
  assert.equal(bracket, 0, `${filename}: unbalanced [] (${bracket})`);
}

test('Modified Android native Java files have balanced delimiters and clean references', () => {
  const javaFiles = [
    'android-native/HinataAssistActivity.java',
    'android-native/HinataAssistantPlugin.java',
    'android-native/HinataAssistantService.java',
  ];

  for (const file of javaFiles) {
    const src = read(file);
    checkDelimiterBalance(src, file);
  }

  const assist = read('android-native/HinataAssistActivity.java');
  assert.ok(assist.includes('ASK for anything you want •'), 'Missing updated input placeholder');
  assert.ok(assist.includes('Select from Screen'), 'Missing Select from Screen button');
  assert.ok(assist.includes('ASK IN APP'), 'Missing ASK IN APP button');
  assert.ok(assist.includes('WarpScanOverlayView'), 'Missing Warp Scan animation overlay');
  assert.ok(assist.includes('stagePendingAiChatHandoff'), 'Missing AI Chat handoff call');
  assert.ok(assist.includes('Use Selection'), 'Missing explicit crop confirm button');
  assert.ok(!assist.includes('Summarise screen'), 'Old Summarise screen label still present');
  assert.ok(!assist.includes('Summarize screen'), 'Old Summarize screen label still present');
  assert.ok(!assist.includes('summarisePillBtn'), 'Old summarisePillBtn reference still present');
  assert.ok(!assist.includes('ACTION_MODE_SUMMARISE'), 'Old ACTION_MODE_SUMMARISE still present');
  assert.ok(assist.includes('promptInput.setHint("ASK for anything you want •")'), 'Missing updated input setHint');
  assert.ok(!assist.includes('setHint("Ask Hinata")'), 'Old Ask Hinata setHint still present');
  assert.ok(assist.includes('final int thinkingBarHeightPx = dp(66);'), 'thinkingBar must use fixed compact height so Warp Scan never fills screen');
  assert.ok(assist.includes('protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec)'), 'WarpScanOverlayView must clamp its measured height');
  assert.ok(assist.includes('buildCompactNeonPillButton'), 'topBarRow & primaryPillRow should use compact Android pill sizing');
  assert.ok(assist.includes('topBarSpacer.setVisibility(View.GONE)'), 'topBarSpacer must collapse when answer card pills are visible so Minimise stays on screen');

  const plugin = read('android-native/HinataAssistantPlugin.java');
  assert.ok(plugin.includes('ACTION_OPEN_AI_CHAT'), 'Missing ACTION_OPEN_AI_CHAT constant');
  assert.ok(plugin.includes('consumePendingAiChatHandoff'), 'Missing consumePendingAiChatHandoff plugin method');
  assert.ok(plugin.includes('hinataOpenAiChat'), 'Missing hinataOpenAiChat event');
});

test('Web assistant and AI Chat handoff match requested controls and animations', () => {
  const webAssist = read('src/components/HinataLiveAssistant.tsx');
  assert.ok(webAssist.includes('ASK for anything you want •'), 'Web assistant missing updated placeholder');
  assert.ok(webAssist.includes('Select from Screen'), 'Web assistant missing Select from Screen');
  assert.ok(webAssist.includes('ASK IN APP'), 'Web assistant missing ASK IN APP');
  assert.ok(webAssist.includes('warp-scan-bar'), 'Web assistant missing warp-scan-bar');
  assert.ok(webAssist.includes('Use Selection'), 'Web assistant missing resizable crop confirm button');
  assert.ok(!webAssist.includes('Summarise screen'), 'Web assistant still has Summarise screen');
  assert.ok(!webAssist.includes('Summarize screen'), 'Web assistant still has Summarize screen');

  const css = read('src/index.css');
  assert.ok(css.includes('@keyframes warp-scan-sweep'), 'Missing warp-scan-sweep CSS keyframes');
  assert.ok(css.includes('.warp-scan-bar'), 'Missing .warp-scan-bar CSS class');

  const app = read('src/App.tsx');
  assert.ok(app.includes('handleOpenAiChatWithHandoff'), 'App.tsx missing handleOpenAiChatWithHandoff');
  assert.ok(app.includes('consumePendingAiChatHandoff'), 'App.tsx missing native handoff consumption');
  assert.ok(app.includes('onOpenAiChat'), 'App.tsx missing live native handoff listener');
});

test('Backend device assistant prompts are free & independent without forced breakdowns', () => {
  const gemini = read('server/gemini.ts');
  assert.ok(
    gemini.includes('NEVER force a rigid structured breakdown') && gemini.includes('NO unsolicited breakdown'),
    'server/gemini.ts should explicitly forbid unsolicited forced breakdowns'
  );
  assert.ok(
    gemini.includes('short video') && gemini.includes('Instagram Reel'),
    'server/gemini.ts should mention short video/reel conversational handling'
  );

  const server = read('server.ts');
  assert.ok(
    !server.includes('Give the direct final answer first, then explain step by step clearly'),
    'server.ts screen-ask fallback should not force step-by-step breakdowns on every screen'
  );

  const live = read('server/liveAssistant.ts');
  assert.ok(
    live.includes('without forcing any structured breakdown'),
    'server/liveAssistant.ts should also avoid forcing breakdowns'
  );
});
