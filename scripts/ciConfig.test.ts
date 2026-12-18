import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

test('codemagic.yaml places changeset under top-level when (never inside triggering) on every workflow', () => {
  const yamlPath = path.join(rootDir, 'codemagic.yaml');
  const raw = fs.readFileSync(yamlPath, 'utf8');

  assert.equal(raw.includes('\t'), false, 'codemagic.yaml must not contain tab characters');

  const lines = raw.split(/\r?\n/);
  const workflowHeaders = lines
    .map((line, idx) => ({ line, idx }))
    .filter(({ line }) => /^  [a-z0-9_-]+:\s*$/.test(line));

  assert.ok(workflowHeaders.length >= 2, 'Expected at least 2 workflows in codemagic.yaml');

  for (let w = 0; w < workflowHeaders.length; w += 1) {
    const start = workflowHeaders[w].idx;
    const end = w + 1 < workflowHeaders.length ? workflowHeaders[w + 1].idx : lines.length;
    const wfSlice = lines.slice(start, end);
    const wfName = workflowHeaders[w].line.trim().replace(/:$/, '');

    const triggeringIdx = wfSlice.findIndex((l) => /^    triggering:\s*$/.test(l));
    const whenIdx = wfSlice.findIndex((l) => /^    when:\s*$/.test(l));
    const changesetAt6Spaces = wfSlice.findIndex((l) => /^      changeset:\s*$/.test(l));

    assert.ok(triggeringIdx !== -1, `${wfName} must define top-level triggering:`);
    assert.ok(whenIdx !== -1, `${wfName} must define top-level when:`);
    assert.ok(
      changesetAt6Spaces > whenIdx,
      `${wfName}: changeset: must appear under when:, not under triggering:`
    );

    // Ensure no line between triggering: and the next 4-space workflow key is changeset:
    const next4SpaceAfterTriggering = wfSlice.findIndex(
      (l, i) => i > triggeringIdx && /^    [a-z_]+:\s*$/.test(l)
    );
    const triggeringEnd =
      next4SpaceAfterTriggering === -1 ? wfSlice.length : next4SpaceAfterTriggering;
    const triggeringBlock = wfSlice.slice(triggeringIdx + 1, triggeringEnd);
    assert.equal(
      triggeringBlock.some((l) => /^\s*changeset:\s*$/.test(l)),
      false,
      `${wfName} -> triggering must never contain changeset:`
    );
  }
});

test('all native Android Java files in setup-android-native.mjs exist and match codemagic.yaml checks', () => {
  const setupSrc = fs.readFileSync(path.join(rootDir, 'scripts', 'setup-android-native.mjs'), 'utf8');
  const cmSrc = fs.readFileSync(path.join(rootDir, 'codemagic.yaml'), 'utf8');

  const javaFilesBlockMatch = setupSrc.match(/const\s+javaFiles\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(javaFilesBlockMatch, 'Expected const javaFiles = [...] in setup-android-native.mjs');
  const javaMatches = [...javaFilesBlockMatch[1].matchAll(/'([A-Za-z0-9_]+\.java)'/g)].map((m) => m[1]);
  assert.ok(javaMatches.length >= 12);

  for (const fileName of javaMatches) {
    const abs = path.join(rootDir, 'android-native', fileName);
    assert.equal(fs.existsSync(abs), true, `Missing android-native/${fileName}`);
    assert.equal(
      cmSrc.includes(`android/app/src/main/java/com/studyquiz/ai/${fileName}`),
      true,
      `codemagic.yaml verification loop should verify ${fileName}`
    );
  }
});
