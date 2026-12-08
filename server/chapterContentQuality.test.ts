import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditAndCleanChapterMarkdown,
  clampSvgRightEdgeText,
  FOREIGN_SCRIPT_BLEED_REGEX,
} from './chapterContentQualityGuard.ts';
import {
  GLOBAL_CHAPTER_QUALITY_RULES,
  SECTION_PEDAGOGICAL_BLUEPRINTS,
  buildSectionQualityDirective,
} from './subjectsPromptBlueprints.ts';
import {
  SUBJECTS_TASK_MODEL_CONFIG,
  SUBJECTS_CONTENT_MODEL_PRIORITY,
} from './subjectsAi.ts';
import {
  LEARNING_SECTIONS_ORDER,
  buildSectionRecordId,
} from '../src/data/subjectsSyllabus.ts';
import { SubjectsContentStore } from './subjectsStore.ts';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('auditAndCleanChapterMarkdown cleans raw <br> tags in tables and plain text', () => {
  const input = [
    '| Concept | Description |',
    '| --- | --- |',
    '| Ohm Law | V = I * R<br>Where R is resistance<br/>SI unit is Ohm |',
    '',
    'Here is some text.<br>Line two of text.',
  ].join('\n');

  const audit = auditAndCleanChapterMarkdown(input);
  assert.equal(audit.cleanedMarkdown.includes('<br'), false);
  assert.match(audit.cleanedMarkdown, /V = I \* R • Where R is resistance • SI unit is Ohm/);
  assert.match(audit.cleanedMarkdown, /Here is some text\.\nLine two of text\./);
});

test('auditAndCleanChapterMarkdown auto-stacks cramped inline MCQs onto separate lines', () => {
  const input = [
    '### Q1. What is the SI unit of electric potential difference?',
    ' (A) Ampere (B) Volt (C) Ohm (D) Watt',
    '',
    '**Correct Answer:** (B)',
  ].join('\n');

  const audit = auditAndCleanChapterMarkdown(input);
  assert.match(audit.cleanedMarkdown, /- \*\*\(A\)\*\* Ampere/);
  assert.match(audit.cleanedMarkdown, /- \*\*\(B\)\*\* Volt/);
  assert.match(audit.cleanedMarkdown, /- \*\*\(C\)\*\* Ohm/);
  assert.match(audit.cleanedMarkdown, /- \*\*\(D\)\*\* Watt/);
});

test('auditAndCleanChapterMarkdown separates jammed Question and Answer and formats Exam Tip blockquote', () => {
  const input =
    '### Q2. Why is tungsten used for filament? Answer: Tungsten has high resistivity and high melting point. Exam Tip: Mention 3380°C melting point.';

  const audit = auditAndCleanChapterMarkdown(input);
  assert.match(audit.cleanedMarkdown, /\?\n\n\*\*Answer:\*\* Tungsten/);
  assert.match(audit.cleanedMarkdown, /> \*\*Exam Tip:\*\* Mention 3380°C/);
});

test('clampSvgRightEdgeText clamps right-edge labels to text-anchor="end" at x<=576', () => {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 350" width="100%" height="auto">',
    '  <rect width="600" height="350" fill="#0f172a"/>',
    '  <text x="510" y="140" fill="#f8fafc" font-size="14">तंत्रिका अंत:ग्रथन (Axon Terminal)</text>',
    '  <text x="12" y="140" fill="#f8fafc" font-size="14">Left Note</text>',
    '</svg>',
  ].join('\n');

  const clamped = clampSvgRightEdgeText(svg);
  assert.match(clamped, /<text x="510" y="140" fill="#f8fafc" font-size="14" text-anchor="end">/);
  assert.match(clamped, /<text x="22" y="140" fill="#f8fafc" font-size="14">/);
});

test('FOREIGN_SCRIPT_BLEED_REGEX catches corrupted Arabic/Urdu characters inside text and flags repair pass', () => {
  const corrupted = 'पौधे में उद्दीपन के प्रति प्रतिक्रिया: सूरजमुखी (सूरجमुखी) और छुईमुई (प्याس) के पौधे।';
  const clean = 'पौधे में उद्दीपन के प्रति प्रतिक्रिया: सूरजमुखी और छुईमुई के पौधे।';

  assert.equal(FOREIGN_SCRIPT_BLEED_REGEX.test(corrupted), true);
  assert.equal(FOREIGN_SCRIPT_BLEED_REGEX.test(clean), false);

  const auditCorrupted = auditAndCleanChapterMarkdown(corrupted);
  assert.equal(auditCorrupted.hasForeignScriptBleed, true);
  assert.equal(auditCorrupted.needsRepairPass, true);

  const auditClean = auditAndCleanChapterMarkdown(clean);
  assert.equal(auditClean.hasForeignScriptBleed, false);
  assert.equal(auditClean.needsRepairPass, false);
});

test('All 7 section pedagogical blueprints exist, are distinct, and include global quality rules', () => {
  assert.match(GLOBAL_CHAPTER_QUALITY_RULES, /ELITE TEACHER-MENTOR WRITING & FORMATTING RULES/);
  assert.match(GLOBAL_CHAPTER_QUALITY_RULES, /NEVER COPY-PASTE TEXTBOOK STYLE/);

  for (const secType of LEARNING_SECTIONS_ORDER) {
    const blueprint = SECTION_PEDAGOGICAL_BLUEPRINTS[secType];
    assert.ok(blueprint, `Missing blueprint for ${secType}`);
    assert.ok(blueprint.length > 100, `Blueprint for ${secType} is too short`);

    const combinedDirective = buildSectionQualityDirective(secType);
    assert.ok(combinedDirective.includes(GLOBAL_CHAPTER_QUALITY_RULES.trim()));
    assert.ok(combinedDirective.includes(blueprint.trim()));
  }

  // Ensure sections do not have identical blueprints
  const blueprints = Object.values(SECTION_PEDAGOGICAL_BLUEPRINTS);
  const uniqueBlueprints = new Set(blueprints);
  assert.equal(uniqueBlueprints.size, LEARNING_SECTIONS_ORDER.length);
});

test('SUBJECTS_TASK_MODEL_CONFIG does not use Flash Lite as primary for deep content', () => {
  assert.deepEqual([...SUBJECTS_CONTENT_MODEL_PRIORITY], [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3-flash-preview',
    'gemini-3.5-flash-lite',
  ]);

  // Deep content roles must NOT have flash-lite as primary
  assert.notEqual(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_A_RESEARCH_SYLLABUS.primaryModelId,
    'gemini-3.5-flash-lite'
  );
  assert.notEqual(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_B_EDUCATIONAL_CONTENT.primaryModelId,
    'gemini-3.5-flash-lite'
  );
  assert.notEqual(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_C_STRUCTURED_EXTRACTION.primaryModelId,
    'gemini-3.5-flash-lite'
  );
  assert.notEqual(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_D_QUESTION_GENERATION.primaryModelId,
    'gemini-3.5-flash-lite'
  );
  assert.notEqual(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_E_INDEPENDENT_VERIFICATION.primaryModelId,
    'gemini-3.5-flash-lite'
  );

  assert.equal(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_B_EDUCATIONAL_CONTENT.primaryModelId,
    'gemini-4-hydrogen'
  );
  assert.equal(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_C_STRUCTURED_EXTRACTION.primaryModelId,
    'gemini-3.8-flash'
  );
  assert.equal(
    SUBJECTS_TASK_MODEL_CONFIG.MODEL_D_QUESTION_GENERATION.primaryModelId,
    'gemini-3-flash-preview'
  );
});

test('SubjectsContentStore automatically upgrades existing stored sections in place without removing them', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subjects-upgrade-test-'));
  try {
    const store = new SubjectsContentStore(tmpDir, 'test-store.json', null);

    // Save a section with raw <br> in table and cramped MCQ
    const uncleanedContent = [
      '# Electricity Key Points',
      '| Parameter | Formula & Unit |',
      '| --- | --- |',
      '| Resistance | R = V / I<br>Unit: Ohm |',
      '',
      '### Q1. What is Ohm law? Answer: V is proportional to I. Exam Tip: State constant temperature.',
      ' (A) V=IR (B) V=I/R (C) V=R/I (D) None',
    ].join('\n');

    const params = {
      classId: 'class-10',
      classLabel: 'Class 10',
      boardId: 'bseb' as const,
      subjectId: 'science',
      partId: 'physics',
      chapterId: 'ch1-electricity',
      sectionType: 'key_points' as const,
    };

    store.saveGeneratedSection({
      ...params,
      content: uncleanedContent,
      sourceReferences: ['NCERT / BSTBPC'],
      modelUsed: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
      forceRegenerate: true,
    });

    const expectedId = store.getSectionById(buildSectionRecordId(params))?.id;
    assert.ok(expectedId);

    // Verify it is saved
    const saved = store.getSectionById(expectedId);
    assert.ok(saved);
    assert.equal(saved.content.length > 0, true);

    // Reload from disk to simulate application restart with upgradeQualityOfStoredSections
    store.reloadFromDisk();
    const upgraded = store.getSectionById(expectedId);
    assert.ok(upgraded);
    // Must NOT be deleted or emptied
    assert.equal(upgraded.content.length > 0, true);
    // Must have <br> converted to • in the table
    assert.equal(upgraded.content.includes('<br>'), false);
    assert.match(upgraded.content, /R = V \/ I • Unit: Ohm/);
    // Must have separated Q&A and blockquote Exam Tip
    assert.match(upgraded.content, /> \*\*Exam Tip:\*\* State constant temperature\./);
    // Must have stacked MCQs
    assert.match(upgraded.content, /- \*\*\(A\)\*\* V=IR/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
