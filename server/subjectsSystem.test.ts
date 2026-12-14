import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildChapterExportFolderPath,
  buildChapterRecordKey,
  buildSectionRecordId,
  doesClassRequireBoard,
  EDUCATION_BOARDS,
  findChapterInSyllabus,
  formatProfileClassAndBoard,
  getSubjectsForClassAndBoard,
  LEARNING_SECTIONS_ORDER,
  normalizeBoardId,
  normalizeClassId,
  parseProfileClassAndBoard,
} from '../src/data/subjectsSyllabus';
import { computeChapterProgress, SubjectsContentStore } from './subjectsStore';

test('Bihar Board (BSEB) is the primary default education board', () => {
  assert.equal(EDUCATION_BOARDS[0].id, 'bseb');
  assert.equal(normalizeBoardId(undefined), 'bseb');
  assert.equal(normalizeBoardId(''), 'bseb');
  assert.equal(normalizeBoardId('Bihar Board'), 'bseb');
  assert.equal(normalizeBoardId('CBSE'), 'cbse');
  assert.equal(normalizeBoardId('NCERT'), 'cbse');
  assert.equal(normalizeBoardId('ICSE'), 'icse');
  assert.equal(normalizeBoardId('UP Board'), 'other');
});

test('Class 10 Bihar Board (BSEB) exposes all 6 subjects with authentic BSTBPC chapters', () => {
  const subjects = getSubjectsForClassAndBoard('class-10', 'bseb', 'Class 10');
  assert.equal(subjects.length, 6);
  assert.deepEqual(
    subjects.map((s) => s.id),
    ['science', 'social-science', 'hindi', 'maths', 'sanskrit', 'english']
  );

  // Science has 3 parts: Physics, Chemistry, Biology
  const science = subjects[0];
  assert.equal(science.hasParts, true);
  assert.deepEqual(
    science.parts?.map((p) => p.id),
    ['physics', 'chemistry', 'biology']
  );
  assert.equal(science.parts?.[0].chapters.length, 5); // Includes Sources of Energy for BSEB

  // Social Science has 4 parts with BSEB BSTBPC chapters including Disaster Management & Bihar Geography
  const sst = subjects[1];
  assert.equal(sst.hasParts, true);
  assert.deepEqual(
    sst.parts?.map((p) => p.id),
    ['history', 'geography', 'civics', 'economics']
  );
  assert.ok(
    sst.parts?.[1].chapters.some((c) => c.name.includes('आपदा प्रबंधन')),
    'BSEB Geography must include Disaster Management (आपदा प्रबंधन)'
  );

  // Hindi (Godhuli/Varnika), Maths (15 BSEB chapters), Sanskrit (Piyusham), English (Panorama-II)
  const hindi = subjects[2];
  assert.equal(hindi.hasParts, false);
  assert.ok(hindi.chapters?.[0].name.includes('श्रम विभाजन'));

  const maths = subjects[3];
  assert.equal(maths.hasParts, false);
  assert.equal(maths.chapters?.length, 15);

  const sanskrit = subjects[4];
  assert.equal(sanskrit.hasParts, false);
  assert.ok(sanskrit.chapters?.[0].name.includes('मङ्गलम्'));

  const english = subjects[5];
  assert.equal(english.hasParts, false);
  assert.ok(english.chapters?.[0].name.includes('The Pace for Living'));
});

test('Switching board from BSEB to CBSE or ICSE updates syllabus chapters cleanly', () => {
  const bsebEng = getSubjectsForClassAndBoard('class-10', 'bseb').find((s) => s.id === 'english');
  const cbseEng = getSubjectsForClassAndBoard('class-10', 'cbse').find((s) => s.id === 'english');
  const icseEng = getSubjectsForClassAndBoard('class-10', 'icse').find((s) => s.id === 'english');

  assert.ok(bsebEng?.chapters?.[0].name.includes('The Pace for Living'));
  assert.ok(cbseEng?.chapters?.[0].name.includes('A Letter to God'));
  assert.ok(icseEng?.chapters?.[0].name.includes('Julius Caesar'));
});

test('normalizeClassId extracts both class and board when present, and maps JEE / JEE Advance tracks accurately', () => {
  const withBoard = normalizeClassId('Class 10 (Bihar Board)');
  assert.equal(withBoard.classId, 'class-10');
  assert.equal(withBoard.classLabel, 'Class 10');
  assert.equal(withBoard.extractedBoardId, 'bseb');

  const withoutBoard = normalizeClassId('Class 10');
  assert.equal(withoutBoard.classId, 'class-10');
  assert.equal(withoutBoard.extractedBoardId, null);

  assert.equal(normalizeClassId('CLASS 11 JEE').classId, 'class-11-jee');
  assert.equal(normalizeClassId('CLASS 11 JEE ADVANCE').classId, 'class-11-jee-adv');
  assert.equal(normalizeClassId('CLASS 12TH JEE').classId, 'class-12-jee');
  assert.equal(normalizeClassId('CLASS 12TH JEE ADVANCE').classId, 'class-12-jee-adv');
});

test('Deterministic IDs use v3__ prefix and ZIP export folder paths are clean and Firestore-safe', () => {
  const secId = buildSectionRecordId({
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
    chapterId: 'c10_bseb_phy_ch03_electricity',
    sectionType: 'full_explanation',
  });
  assert.ok(secId.startsWith('v3__'), 'Section ID must start with v3__ prefix');
  assert.match(secId, /^[a-zA-Z0-9_-]{1,128}$/);

  const chKey = buildChapterRecordKey({
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
    chapterId: 'c10_bseb_phy_ch03_electricity',
  });
  assert.ok(chKey.includes('class-10__bseb__science__physics'));

  const folder = buildChapterExportFolderPath({
    classLabel: 'Class 10',
    subjectName: 'Science',
    partName: 'Physics',
    chapterNumber: 3,
    chapterName: 'Electricity (विद्युत)',
  });
  assert.equal(folder, 'Class_10/Science/Physics/Chapter_03_Electricity');
});

test('SubjectsContentStore persists v3 sections atomically, purges legacy v1/v2 records, archives versions, protects verified content, and recovers stale states', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyquiz-subjects-test-'));
  try {
    const store = new SubjectsContentStore(tmpDir, 'test-subjects.db.json', null);

    // Save preference
    const savedPref = store.saveUserPreference('client-test-1', {
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      boardId: 'bseb',
    });
    assert.equal(savedPref.boardId, 'bseb');
    assert.equal(store.getUserPreference('client-test-1')?.classId, 'class-10');

    const bsebMatch = findChapterInSyllabus({
      classId: 'class-10',
      boardId: 'bseb',
      subjectId: 'science',
      partId: 'physics',
      chapterId: getSubjectsForClassAndBoard('class-10', 'bseb')[0].parts![0].chapters[2].id,
    });
    assert.ok(bsebMatch, 'Should resolve BSEB Physics Chapter 3 Electricity');

    const baseTarget = {
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      boardId: 'bseb' as const,
      subjectId: 'science',
      partId: 'physics',
      chapterId: bsebMatch.chapter.id,
      sectionType: 'full_explanation' as const,
    };

    // Save first v3 content
    const v1Res = store.saveGeneratedSection({
      ...baseTarget,
      content: '## विद्युत धारा [Electric Current]\nओम का नियम [Ohm\'s Law]: V = IR ...',
      sourceReferences: ['BSEB / SCERT विज्ञान कक्षा 10'],
      sourceLimitationNote: null,
      modelUsed: 'gemini-2.5-pro',
      modelLabel: 'Gemini 2.5 Pro (4-Pass Pipeline V3)',
    });
    assert.equal(v1Res.skippedBecauseVerified, false);
    assert.equal(v1Res.record.version, 1);
    assert.equal(v1Res.record.schemaVersion, 3);
    assert.equal(v1Res.record.status, 'SAVED');

    // Mark as VERIFIED
    const verified = store.saveVerificationResult(
      v1Res.record.id,
      {
        passed: true,
        coverageScore: 95,
        summary: 'Complete BSEB syllabus coverage.',
        issues: [],
        missingConcepts: [],
        verifierModelId: 'gemini-2.5-flash',
        verifierModelLabel: 'Gemini 2.5 Flash',
        verifiedAt: new Date().toISOString(),
      },
      'verified'
    );
    assert.equal(verified?.status, 'VERIFIED');

    // Non-forced overwrite must NOT overwrite VERIFIED content
    const protectedRes = store.saveGeneratedSection({
      ...baseTarget,
      content: 'Overwritten draft',
      sourceReferences: [],
      sourceLimitationNote: null,
      modelUsed: 'gemini-2.5-flash',
      modelLabel: 'Gemini 2.5 Flash',
      forceRegenerate: false,
    });
    assert.equal(protectedRes.skippedBecauseVerified, true);
    assert.equal(protectedRes.record.version, 1);
    assert.ok(protectedRes.record.content.includes('ओम का नियम'));

    // Forced regeneration archives v1 into versionHistory and increments to v2
    const v2Res = store.saveGeneratedSection({
      ...baseTarget,
      content: '## विद्युत धारा [Electric Current] (Revised)\nविस्तृत व्याख्या और सूत्र V = IR, P = VI',
      sourceReferences: ['BSEB / SCERT विज्ञान कक्षा 10'],
      sourceLimitationNote: null,
      modelUsed: 'gemini-2.5-pro',
      modelLabel: 'Gemini 2.5 Pro (4-Pass Pipeline V3)',
      forceRegenerate: true,
    });
    assert.equal(v2Res.skippedBecauseVerified, false);
    assert.equal(v2Res.record.version, 2);
    assert.equal(v2Res.record.versionHistory?.length, 1);
    assert.equal(v2Res.record.versionHistory?.[0].version, 1);

    // Mark another section as GENERATING, then reload from disk to confirm crash recovery
    store.setSectionStatus({
      ...baseTarget,
      sectionType: 'key_points',
      status: 'GENERATING',
    });

    const reloadedStore = new SubjectsContentStore(tmpDir, 'test-subjects.db.json', null);
    const sectionsMap = reloadedStore.getChapterSectionsMap({
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      boardId: 'bseb',
      subjectId: 'science',
      partId: 'physics',
      chapterId: bsebMatch.chapter.id,
    });

    assert.equal(LEARNING_SECTIONS_ORDER.length, 7);
    assert.equal(sectionsMap.full_explanation.version, 2);
    assert.equal(sectionsMap.key_points.status, 'FAILED'); // Recovered from stale GENERATING into retryable state

    const progress = computeChapterProgress('test-key', sectionsMap);
    assert.equal(progress.totalSections, 7);
    assert.equal(progress.savedSections, 1);
    assert.equal(progress.completionPercent, Math.round((1 / 7) * 100));

    // Seed snapshot export -> fresh install store auto-hydrates v3 sections without any prior DB
    const seedPath = path.join(tmpDir, 'subjects-seed.json');
    const exported = reloadedStore.exportPublicSeedSnapshot(seedPath);
    assert.equal(exported.count, 1);
    assert.ok(fs.existsSync(seedPath));

    const freshInstallStore = new SubjectsContentStore(tmpDir, 'fresh-install.db.json', seedPath);
    const hydratedRec = freshInstallStore.getSectionById(v2Res.record.id);
    assert.ok(hydratedRec, 'Fresh install store must auto-hydrate exported v3 seed sections');
    assert.ok(hydratedRec.content.includes('विस्तृत व्याख्या'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Autonomous global generator follows exact 5-track priority sequence: 1. Class 10th BSEB -> 2. CLASS 11 JEE -> 3. CLASS 11 JEE ADVANCE -> 4. CLASS 12TH JEE -> 5. CLASS 12TH JEE ADVANCE', async () => {
  const { buildGlobalAutopilotQueue } = await import('./subjectsAutoGenerator');
  const queue = buildGlobalAutopilotQueue();
  assert.equal(
    queue.length,
    1225,
    `Queue should cover all 1225 sections across the 5 priority tracks (Class 10th BSEB + Class 11/12 JEE & JEE Advance), got ${queue.length}`
  );

  const idx10Bseb = queue.findIndex((i) => i.classId === 'class-10' && i.boardId === 'bseb');
  const idx11Jee = queue.findIndex((i) => i.classId === 'class-11-jee');
  const idx11JeeAdv = queue.findIndex((i) => i.classId === 'class-11-jee-adv');
  const idx12Jee = queue.findIndex((i) => i.classId === 'class-12-jee');
  const idx12JeeAdv = queue.findIndex((i) => i.classId === 'class-12-jee-adv');

  assert.equal(idx10Bseb, 0, '1. Class 10th BSEB must start at index 0');
  assert.ok(idx10Bseb < idx11Jee, '1. Class 10th BSEB must precede 2. CLASS 11 JEE');
  assert.ok(idx11Jee < idx11JeeAdv, '2. CLASS 11 JEE must precede 3. CLASS 11 JEE ADVANCE');
  assert.ok(idx11JeeAdv < idx12Jee, '3. CLASS 11 JEE ADVANCE must precede 4. CLASS 12TH JEE');
  assert.ok(idx12Jee < idx12JeeAdv, '4. CLASS 12TH JEE must precede 5. CLASS 12TH JEE ADVANCE');
});

test('getSubjectPedagogyProfile enforces Hindi+[English terms] for Class 10th BSEB and Bilingual Same-Place Hindi-to-English transition for Class 11/12 JEE & JEE Advance', async () => {
  const { getSubjectPedagogyProfile } = await import('./subjectsPipelineV3');

  const class10Sci = getSubjectPedagogyProfile({
    classId: 'class-10',
    boardName: 'Bihar Board (BSEB)',
    classLabel: 'Class 10th BSEB',
    subjectId: 'science',
    subjectName: 'Science',
    partName: 'Physics',
  });
  assert.equal(class10Sci.isJeeBilingual, false);
  assert.equal(class10Sci.isJeeAdv, false);
  assert.ok(class10Sci.languageRule.includes('Hindi (Devanagari)'));

  const class11JeePhy = getSubjectPedagogyProfile({
    classId: 'class-11-jee',
    boardName: 'BSEB / JEE',
    classLabel: 'CLASS 11 JEE',
    subjectId: 'physics',
    subjectName: 'Physics',
    partName: 'Mechanics',
  });
  assert.equal(class11JeePhy.isJeeBilingual, true);
  assert.equal(class11JeePhy.isJeeAdv, false);
  assert.ok(class11JeePhy.languageRule.includes('BILINGUAL SAME-PLACE HINDI-TO-ENGLISH IIT-JEE BRIDGE FORMAT'));

  const class12JeeAdvMath = getSubjectPedagogyProfile({
    classId: 'class-12-jee-adv',
    boardName: 'BSEB / IIT-JEE Advanced',
    classLabel: 'CLASS 12TH JEE ADVANCE',
    subjectId: 'maths',
    subjectName: 'Mathematics',
    partName: 'Calculus',
  });
  assert.equal(class12JeeAdvMath.isJeeBilingual, true);
  assert.equal(class12JeeAdvMath.isJeeAdv, true);
  assert.ok(class12JeeAdvMath.role.includes('IIT-JEE Advanced'));
});

test('Global public shared quizzes enforce 50+ questions threshold, strip private stats, and update cleanly', async () => {
  const {
    listPublicSharedQuizzes,
    publishPublicSharedQuiz,
    unpublishPublicSharedQuiz,
  } = await import('./store');

  const makeQuestions = (count: number, prefix: string): import('../src/types').QuizQuestion[] =>
    Array.from({ length: count }, (_, idx) => ({
      id: `${prefix}-q-${idx + 1}`,
      question: `${prefix} Sample Question ${idx + 1}?`,
      options: ['Option A', 'Option B', 'Option C', 'Option D'] as [string, string, string, string],
      correctIndex: 0,
      explanation: 'Verified explanation.',
      hint: 'Recall the formula.',
      importance: 'medium',
      conceptTag: 'Physics',
      sourceLabel: 'BSEB Class 10',
      sourceType: 'notes',
      flashcardFront: `${prefix} Q${idx + 1}`,
      flashcardBack: 'Option A',
      bookmarked: true,
      attempts: 5,
      wrongCount: 2,
      skippedCount: 1,
      lastAnsweredCorrect: false,
      spacedRepetition: {
        intervalDays: 1,
        easeFactor: 2.5,
        repetitions: 0,
        nextReviewAt: new Date().toISOString(),
      },
      createdAt: new Date().toISOString(),
    }));

  const uniqueId = `unit-test-shared-${Date.now()}`;
  try {
    // Below 50 questions must be rejected
    const rejected = publishPublicSharedQuiz({
      id: `${uniqueId}-small`,
      title: 'Too Small Quiz',
      subject: 'Science',
      questions: makeQuestions(49, `${uniqueId}-small`),
    });
    assert.equal(rejected, null);

    // 52 questions must publish, mark isCommunity & isShared, and strip private attempt stats
    const published = publishPublicSharedQuiz({
      id: uniqueId,
      title: 'Class 10 Bihar Board Mega Quiz',
      subject: 'Science',
      authorName: 'Test Student',
      questions: makeQuestions(52, uniqueId),
    });
    assert.ok(published);
    assert.equal(published.questions.length, 52);
    assert.equal(published.isCommunity, true);
    assert.equal(published.isShared, true);
    assert.equal(published.questions[0].bookmarked, false);
    assert.equal(published.questions[0].attempts, 0);

    const listed = listPublicSharedQuizzes();
    assert.ok(listed.some((q) => q.id === uniqueId), 'Published 50+ Q quiz must appear in public list');

    const removed = unpublishPublicSharedQuiz(uniqueId);
    assert.equal(removed, true);
    assert.ok(!listPublicSharedQuizzes().some((q) => q.id === uniqueId));
  } finally {
    unpublishPublicSharedQuiz(uniqueId);
  }
});

test('sanitizeInlineSvg strips XSS payloads & remote refs while preserving valid dark-mode SVG diagrams', async () => {
  const { sanitizeInlineSvg, parseSvgViewBox } = await import('../src/utils/svgDiagramUtils');

  const maliciousSvg = `
    <svg viewBox="0 0 600 320" onload="alert(1)" onclick="hack()">
      <defs>
        <marker id="arrow-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8"/>
        </marker>
      </defs>
      <style>@import url('https://evil.test/x.css'); text { fill: #f8fafc; }</style>
      <script>window.pwned = true;</script>
      <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)"/></body></foreignObject>
      <a href="javascript:alert(3)"><rect width="600" height="320" fill="#0f172a"/></a>
      <use href="https://evil.test/sprite.svg#x"/>
      <use href="#arrow-cyan"/>
      <line x1="80" y1="240" x2="520" y2="240" stroke="#38bdf8" stroke-width="3" marker-end="url(#arrow-cyan)" onmouseover="evil()"/>
      <text x="300" y="40" fill="#f8fafc">प्रकाश का परावर्तन</text>
    </svg>
  `;

  const cleaned = sanitizeInlineSvg(maliciousSvg);
  assert.ok(cleaned.startsWith('<svg '), 'Sanitized SVG should start with <svg');
  assert.ok(!/<script/i.test(cleaned), 'Must strip <script>');
  assert.ok(!/foreignObject/i.test(cleaned), 'Must strip <foreignObject>');
  assert.ok(!/\bon(?:load|click|mouseover|error)\s*=/i.test(cleaned), 'Must strip all on* event handlers');
  assert.ok(!/javascript:/i.test(cleaned), 'Must strip javascript: URIs');
  assert.ok(!/https:\/\/evil\.test/i.test(cleaned), 'Must strip remote href and @import URLs');
  assert.ok(cleaned.includes('xmlns="http://www.w3.org/2000/svg"'), 'Must ensure SVG xmlns');
  assert.ok(cleaned.includes('width="100%"'), 'Must enforce responsive width');
  assert.ok(cleaned.includes('height="auto"'), 'Must enforce responsive height');
  assert.ok(cleaned.includes('प्रकाश का परावर्तन'), 'Must preserve Hindi Devanagari text');
  assert.ok(cleaned.includes('href="#arrow-cyan"'), 'Must preserve safe local #id fragment refs');

  const vb = parseSvgViewBox(cleaned);
  assert.equal(vb.width, 600);
  assert.equal(vb.height, 320);
});

test('containsAsciiDiagram catches legacy ASCII schematics with zero false positives on Markdown tables or SVGs', async () => {
  const { containsAsciiDiagram } = await import('../src/utils/svgDiagramUtils');

  const asciiRayDiagram = [
    '## प्रकाश का परावर्तन',
    '```',
    '    \\  |  /',
    '     \\ | /',
    '      \\|/',
    '=================',
    '/////////////////',
    '```',
  ].join('\n');
  assert.equal(containsAsciiDiagram(asciiRayDiagram), true, 'Must catch fenced ASCII ray diagram');

  const asciiBoxDiagram = [
    'Circuit:',
    '+---------+      +---------+',
    '| Battery |----->| Bulb    |',
    '+---------+      +---------+',
  ].join('\n');
  assert.equal(containsAsciiDiagram(asciiBoxDiagram), true, 'Must catch ASCII box diagram');

  const cleanMarkdownWithTableAndSvg = [
    '## विद्युत (Electricity)',
    '{{gold:ओम का नियम}} — ==V = I × R==',
    '',
    '| राशि | सूत्र | SI मात्रक |',
    '| :--- | :--- | :--- |',
    '| विभवांतर | V = W/Q | वोल्ट (V) |',
    '| प्रतिरोध | R = V/I | ओम (Ω) |',
    '',
    '---',
    '',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 300" width="100%" height="auto"><rect width="600" height="300" fill="#0f172a"/><line x1="100" y1="150" x2="500" y2="150" stroke="#38bdf8" stroke-width="3"/></svg>',
  ].join('\n');
  assert.equal(
    containsAsciiDiagram(cleanMarkdownWithTableAndSvg),
    false,
    'Must NOT false-positive on Markdown tables, horizontal rules, or inline SVGs'
  );
});

test('postProcessChapterSvgContent unwraps fenced SVG blocks and sanitizes inline SVGs cleanly', async () => {
  const { postProcessChapterSvgContent } = await import('./subjectsAi');

  const raw = [
    '## दर्पण आरेख',
    '```svg',
    '<svg viewBox="0 0 600 320"><rect width="600" height="320" fill="#0f172a"/><script>alert(1)</script><line x1="50" y1="160" x2="550" y2="160" stroke="#facc15" stroke-width="3"/></svg>',
    '```',
    '**चित्र 1:** समतल दर्पण।',
  ].join('\n');

  const processed = postProcessChapterSvgContent(raw);
  assert.equal(processed.svgCount, 1);
  assert.equal(processed.hasAsciiFallback, false);
  assert.ok(!processed.content.includes('```svg'), 'Must unwrap ```svg fences');
  assert.ok(!processed.content.includes('<script>'), 'Must sanitize embedded SVG');
  assert.ok(processed.content.includes('<svg '), 'Must keep sanitized <svg>');
});

test('SubjectsContentStore upgrades VERIFIED legacy ASCII sections to SVG-clean content and blocks ASCII downgrades', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyquiz-svg-upgrade-test-'));
  try {
    const store = new SubjectsContentStore(tmpDir, 'test-svg-upgrade.db.json', null);
    const target = {
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      boardId: 'bseb' as const,
      subjectId: 'science',
      partId: 'physics',
      chapterId: 'c10_bseb_phy_ch01_light',
      sectionType: 'full_explanation' as const,
    };

    const asciiContent = [
      '## प्रकाश का परावर्तन',
      '```',
      '  \\  |  /',
      '   \\ | /',
      '    \\|/',
      '============',
      '////////////',
      '```',
    ].join('\n');

    const v1 = store.saveGeneratedSection({
      ...target,
      content: asciiContent,
      sourceReferences: ['BSEB'],
      modelUsed: 'gemini-2.5-flash',
      modelLabel: 'Gemini 2.5 Flash',
    });
    store.saveVerificationResult(
      v1.record.id,
      {
        passed: true,
        coverageScore: 92,
        summary: 'Verified',
        issues: [],
        missingConcepts: [],
        verifierModelId: 'gemini-2.5-flash',
        verifierModelLabel: 'Gemini 2.5 Flash',
        verifiedAt: new Date().toISOString(),
      },
      'verified'
    );

    const svgContent =
      '## प्रकाश का परावर्तन\n\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 320" width="100%" height="auto"><rect width="600" height="320" fill="#0f172a"/></svg>';

    // Even with forceRegenerate: false, clean SVG content MUST upgrade VERIFIED legacy ASCII
    const upgraded = store.saveGeneratedSection({
      ...target,
      content: svgContent,
      sourceReferences: ['BSEB'],
      modelUsed: 'gemini-2.5-pro',
      modelLabel: 'Gemini 2.5 Pro',
      forceRegenerate: false,
    });
    assert.equal(upgraded.skippedBecauseVerified, false);
    assert.equal(upgraded.record.version, 2);
    assert.ok(upgraded.record.content.includes('<svg '));

    // Hydrating a higher-version legacy ASCII record from cloud must NOT downgrade clean SVG
    const afterCloudHydrate = store.hydrateSectionFromCloudIfNewer({
      ...upgraded.record,
      version: 99,
      content: asciiContent,
    });
    assert.ok(afterCloudHydrate.content.includes('<svg '), 'Must never downgrade clean SVG to ASCII');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V3 hybrid section encoder/decoder round-trips Topic Blocks, Question Banks (SEE ANSWER + Instant Quiz), and Short Notes while rejecting legacy v1/v2 records in localOfflineStore', async () => {
  const {
    decodeV3SectionPayload,
    encodeV3QuestionBankContent,
    encodeV3ShortNotesContent,
    encodeV3TopicBlocksContent,
    stripV3MetadataComment,
    SUBJECTS_SCHEMA_VERSION,
  } = await import('../src/types/subjectsV3');
  const { localOfflineStore } = await import('../src/services/localOfflineStore');

  assert.equal(SUBJECTS_SCHEMA_VERSION, 3);

  const topicEncoded = encodeV3TopicBlocksContent(
    [
      {
        titlePrimary: '1. कूलॉम्ब का नियम',
        titleBracket: "COULOMB'S LAW",
        explanation:
          'दो बिंदु आवेशों [Point Charges] के बीच लगने वाला बल उनके गुणनफल के समानुपाती होता है।',
        points: ['F = k q1 q2 / r^2', 'SI मात्रक न्यूटन [Newton] है।'],
        subTopics: [
          {
            titlePrimary: 'परावैद्युतांक',
            titleBracket: 'RELATIVE PERMITTIVITY',
            explanation: 'माध्यम की विद्युतशीलता और निर्वात की विद्युतशीलता का अनुपात।',
            points: ['ε_r = ε / ε_0'],
          },
        ],
      },
    ],
    'Full Explanation'
  );

  const decodedTopics = decodeV3SectionPayload(topicEncoded);
  assert.ok(decodedTopics && decodedTopics.kind === 'topic_blocks');
  assert.equal(decodedTopics.blocks.length, 1);
  assert.equal(decodedTopics.blocks[0].subTopics?.length, 1);
  assert.ok(!stripV3MetadataComment(topicEncoded).includes('SQ_SCHEMA_V3_JSON'));

  const qBankEncoded = encodeV3QuestionBankContent(
    {
      subjective: [
        {
          id: 'imp-subj-1',
          q: "ओम का नियम [Ohm's Law] क्या है?",
          marks: 2,
          answer:
            'नियत ताप पर चालक के सिरों का विभवांतर [Potential Difference] प्रवाहित धारा के समानुपाती होता है (V = IR)।',
        },
      ],
      objectiveQuiz: [
        {
          id: 'imp-mcq-1',
          q: 'प्रतिरोध [Resistance] का SI मात्रक क्या है?',
          hint: 'V / I का मात्रक सोचें।',
          options: [
            {
              id: 'A',
              text: 'ओम [Ohm (Ω)]',
              isCorrect: true,
              feedback: 'सही! प्रतिरोध का SI मात्रक ओम (Ω) होता है।',
            },
            {
              id: 'B',
              text: 'वोल्ट [Volt]',
              isCorrect: false,
              feedback: 'गलत। वोल्ट विभवांतर का मात्रक है।',
            },
            {
              id: 'C',
              text: 'एम्पियर [Ampere]',
              isCorrect: false,
              feedback: 'गलत। एम्पियर विद्युत धारा का मात्रक है।',
            },
            {
              id: 'D',
              text: 'वाट [Watt]',
              isCorrect: false,
              feedback: 'गलत। वाट विद्युत शक्ति का मात्रक है।',
            },
          ],
        },
      ],
    },
    'Important Questions'
  );

  const decodedQBank = decodeV3SectionPayload(qBankEncoded);
  assert.ok(decodedQBank && decodedQBank.kind === 'question_bank');
  assert.equal(decodedQBank.bank.subjective.length, 1);
  assert.equal(decodedQBank.bank.objectiveQuiz.length, 1);

  const notesEncoded = encodeV3ShortNotesContent(
    [
      {
        heading: 'विद्युत धारा [Electric Current]',
        microPoints: ['• I = Q / t', '↳ SI मात्रक: एम्पियर [Ampere]'],
      },
    ],
    'Short Notes / Quick Revision'
  );
  const decodedNotes = decodeV3SectionPayload(notesEncoded);
  assert.ok(decodedNotes && decodedNotes.kind === 'short_notes');
  assert.equal(decodedNotes.notes.length, 1);

  // Verify public/subjects-seed.json is clean v3 schema
  const seedPath = path.resolve(process.cwd(), 'public', 'subjects-seed.json');
  const rawSeed = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as {
    version: number;
    schemaVersion: number;
    sections: import('../src/types').ChapterSectionRecord[];
  };
  assert.equal(rawSeed.schemaVersion, 3, 'public/subjects-seed.json must be at schemaVersion 3');

  // Legacy v1/v2 records without v3__ prefix or SQ_SCHEMA_V3_JSON marker must be rejected by localOfflineStore
  const savedLegacyCount = localOfflineStore.saveCachedChapterSections([
    {
      id: 'legacy_v1_record_id',
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      boardId: 'bseb',
      subjectId: 'science',
      partId: 'physics',
      chapterId: 'c10_bseb_phy_ch01_light',
      sectionType: 'full_explanation',
      content: 'Old legacy v1 markdown without v3 schema payload',
      sourceReferences: [],
      sourceLimitationNote: null,
      modelUsed: 'legacy',
      modelLabel: 'Legacy',
      modelTaskRole: 'MODEL_B_EDUCATIONAL_CONTENT',
      status: 'VERIFIED',
      verificationStatus: 'verified',
      verificationReport: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      versionHistory: [],
    },
  ]);

  assert.equal(savedLegacyCount, 0, 'Must reject legacy non-v3 record');
  assert.equal(
    localOfflineStore.getCachedChapterSection('legacy_v1_record_id'),
    null,
    'localOfflineStore must reject legacy v1/v2 records so old content never reappears'
  );
});

test('doesClassRequireBoard hides Education Board for JEE / JEE Advance tracks and requires Board for school classes', () => {
  assert.equal(doesClassRequireBoard('class-10'), true);
  assert.equal(doesClassRequireBoard('Class 10th BSEB'), true);
  assert.equal(doesClassRequireBoard('class-11-jee'), false);
  assert.equal(doesClassRequireBoard('class-11-jee-adv'), false);
  assert.equal(doesClassRequireBoard('class-12-jee'), false);
  assert.equal(doesClassRequireBoard('class-12-jee-adv'), false);
  assert.equal(doesClassRequireBoard('other', 'NEET Preparation'), false);
  assert.equal(doesClassRequireBoard('other', 'Class 9th'), true);

  assert.equal(
    formatProfileClassAndBoard({ classId: 'class-10', boardKey: 'bseb' }).formattedStudentClass,
    'Class 10th BSEB (Bihar Board)'
  );
  assert.equal(
    formatProfileClassAndBoard({ classId: 'class-10', boardKey: 'cbse' }).formattedStudentClass,
    'Class 10th (CBSE)'
  );
  assert.equal(
    formatProfileClassAndBoard({ classId: 'class-11-jee', boardKey: 'bseb' }).formattedStudentClass,
    'CLASS 11 JEE'
  );
  assert.equal(
    formatProfileClassAndBoard({ classId: 'class-12-jee-adv', boardKey: 'cbse' }).formattedStudentClass,
    'CLASS 12TH JEE ADVANCE'
  );

  const parsedBseb = parseProfileClassAndBoard('Class 10th (Bihar Board)');
  assert.equal(parsedBseb.classId, 'class-10');
  assert.equal(parsedBseb.boardId, 'bseb');
  assert.equal(parsedBseb.requiresBoard, true);

  const parsedJee = parseProfileClassAndBoard('CLASS 11 JEE ADVANCE');
  assert.equal(parsedJee.classId, 'class-11-jee-adv');
  assert.equal(parsedJee.requiresBoard, false);
});

test('upgradeV3SectionColorsAndSvgsInPlace enriches existing V3 chapters with multi-color glowing tokens and converts black SVG backgrounds to crystal-clear #F8FAFC light canvas', async () => {
  const {
    decodeV3SectionPayload,
    encodeV3TopicBlocksContent,
    upgradeV3SectionColorsAndSvgsInPlace,
  } = await import('../src/types/subjectsV3');
  const { sanitizeInlineSvg } = await import('../src/utils/svgDiagramUtils');

  const existingV3 = encodeV3TopicBlocksContent([
    {
      titlePrimary: 'प्रकाश का परावर्तन',
      titleBracket: 'REFLECTION OF LIGHT',
      explanation: 'प्रकाश की किरण [Ray of Light] दर्पण से टकराकर उसी माध्यम में लौट जाती है। ∠i = ∠r होता है।',
      points: [
        'प्रथम नियम: आपतित किरण, परावर्तित किरण और अभिलंब एक ही तल में होते हैं।',
        'द्वितीय नियम: आपतन कोण और परावर्तन कोण बराबर होते हैं (∠i = ∠r)।',
      ],
      svgDiagram:
        '<svg viewBox="0 0 600 320"><rect width="600" height="320" fill="#0f172a"/><text x="300" y="40" fill="#f8fafc">परावर्तन आरेख</text><line x1="100" y1="200" x2="500" y2="200" stroke="#38bdf8"/></svg>',
      subTopics: [],
    },
  ]);

  const upgraded = upgradeV3SectionColorsAndSvgsInPlace(existingV3, sanitizeInlineSvg);
  const decoded = decodeV3SectionPayload(upgraded);
  assert.ok(decoded && decoded.kind === 'topic_blocks');
  const block = decoded.blocks[0];

  // Must preserve existing text while enriching with glowing multi-color tokens & formula tokens
  assert.ok(block.explanation.includes('{{glow-'), 'Existing explanation must be enriched with glowing tokens');
  assert.ok(block.points[0].includes('{{glow-'), 'Existing bullet points must be enriched with glowing tokens');

  // Must convert black/dark SVG background (#0f172a) to crystal-clear light canvas (#F8FAFC) and white text (#f8fafc) to high-contrast (#0F172A)
  assert.ok(block.svgDiagram?.includes('#F8FAFC'), 'SVG must use #F8FAFC light canvas instead of black');
  assert.ok(!block.svgDiagram?.includes('#0f172a'), 'SVG must not retain dark #0f172a background');
  assert.ok(block.svgDiagram?.includes('#0F172A'), 'White SVG text must be remapped to high-contrast #0F172A');
});

test('synthesizeCompleteChapterV3 enforces 100% syllabus topic coverage across all sections and arranges all 6 sibling sections inside Full Explanation', async () => {
  const { synthesizeCompleteChapterV3 } = await import('../src/types/subjectsV3');
  const { sanitizeInlineSvg } = await import('../src/utils/svgDiagramUtils');

  const syllabusTopics = [
    'रासायनिक समीकरण [Chemical Equations]',
    'संतुलित रासायनिक समीकरण [Balanced Chemical Equations]',
    'संयोजन एवं वियोजन अभिक्रिया [Combination and Decomposition Reactions]',
    'विस्थापन एवं द्विविस्थापन [Displacement and Double Displacement]',
    'उपचयन एवं अपचयन [Oxidation and Reduction]',
    'संक्षारण एवं विकृतगंधिता [Corrosion and Rancidity]',
  ];

  // Simulate an incomplete chapter where AI only emitted 1 topic in fullExplanation and 0 blocks in keyPoints
  const synthesized = synthesizeCompleteChapterV3({
    chapterName: 'रासायनिक अभिक्रियाएँ एवं समीकरण',
    syllabusTopics,
    fullExplanation: [
      {
        titlePrimary: 'रासायनिक समीकरण',
        titleBracket: 'CHEMICAL EQUATIONS',
        explanation: 'अभिकारकों और उत्पादों को सूत्रों द्वारा लिखना रासायनिक समीकरण कहलाता है।',
        points: ['द्रव्यमान संरक्षण का नियम लागू होता है।'],
        subTopics: [],
      },
    ],
    keyPoints: [],
    mainTopics: [
      {
        titlePrimary: 'संतुलित रासायनिक समीकरण',
        titleBracket: 'BALANCED CHEMICAL EQUATIONS',
        explanation: 'तीर के दोनों ओर परमाणुओं की संख्या समान होती है।',
        points: ['हिट एंड ट्रायल विधि का प्रयोग किया जाता है।'],
        subTopics: [],
      },
    ],
    lessImportantTopics: [],
    importantQuestions: {
      subjective: [
        {
          id: 'imp-1',
          q: 'संतुलित रासायनिक समीकरण क्या है?',
          marks: 2,
          answer: 'जिसमें दोनों ओर प्रत्येक तत्व के परमाणुओं की संख्या समान हो।',
        },
      ],
      objectiveQuiz: [],
    },
    predictedQuestions: {
      subjective: [
        {
          id: 'pred-1',
          q: 'संक्षारण क्या है? उदाहरण दें।',
          marks: 2,
          answer: 'धातुओं का वायु एवं नमी से धीरे-धीरे नष्ट होना संक्षारण कहलाता है।',
        },
      ],
      objectiveQuiz: [],
    },
    shortNotesQuickRevision: [
      {
        heading: 'रासायनिक समीकरण [Chemical Equations]',
        microPoints: ['अभिकारक बाईं ओर तथा उत्पाद दाईं ओर लिखे जाते हैं।', '2Mg + O₂ → 2MgO'],
      },
    ],
    svgNormalizer: sanitizeInlineSvg,
  });

  assert.ok(
    synthesized.fullExplanation.length >= syllabusTopics.length + 2,
    'Full Explanation must cover all syllabus topics plus arranged sibling compendiums'
  );
  assert.ok(
    synthesized.keyPoints.length >= 4,
    'Key Points must be populated across all syllabus topics (never 0 blocks)'
  );
  assert.ok(
    synthesized.mainTopics.length >= 4,
    'Main Topics must cover the chapter topics'
  );
  assert.ok(
    synthesized.lessImportantTopics.length >= 4,
    'Less Important section must also be populated'
  );

  // Verify Full Explanation includes arranged content from the other 6 sections
  const fullTitles = synthesized.fullExplanation
    .map((b) => (b.titleBracket || '').toUpperCase())
    .join(' | ');
  assert.ok(
    fullTitles.includes('MASTER QUICK REVISION & FORMULA COMPENDIUM') &&
      fullTitles.includes('COMPLETE EXAM Q&A & NUMERICAL MASTERY'),
    'Full Explanation must arrange Short Notes and Important/Predicted Q&A inside itself'
  );
});

test('quizCurriculumMatcher routes quizzes created anywhere in the app to Subject, Sub-Subject Part, and Chapter QUIZ buttons', async () => {
  const {
    attachCurriculumScopeToQuiz,
    filterQuizzesForCurriculumLevel,
    inferCurriculumScopeFromQuiz,
  } = await import('../src/utils/quizCurriculumMatcher');

  const bsebSubjects = getSubjectsForClassAndBoard('class-10', 'bseb');
  const firstPhyChapterId = bsebSubjects[0].parts![0].chapters[0].id;

  const dummy50Questions = Array.from({ length: 50 }, (_, i) => ({
    id: `q-${i + 1}`,
    question: `Sample Question ${i + 1}`,
    options: ['A', 'B', 'C', 'D'] as [string, string, string, string],
    correctIndex: 0,
    explanation: 'Exp',
    hint: 'Hint',
    importance: 'high' as const,
    conceptTag: 'Science',
    sourceLabel: 'Test',
    sourceType: 'notes' as const,
    flashcardFront: 'Front',
    flashcardBack: 'Back',
    bookmarked: false,
    attempts: 0,
    wrongCount: 0,
    skippedCount: 0,
    lastAnsweredCorrect: null,
    spacedRepetition: {
      intervalDays: 1,
      easeFactor: 2.5,
      repetitions: 0,
      nextReviewAt: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
  }));

  // 1. Whole Subject Quiz (Science) created in AI Chat without explicit tag
  const scienceWholeQuiz = attachCurriculumScopeToQuiz(
    {
      id: 'qz-sci-whole',
      title: 'Class 10 Science Full Syllabus Marathon Quiz',
      subject: 'Science (विज्ञान)',
      language: 'Hindi',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pinned: false,
      captureCount: 1,
      bestScorePercent: null,
      isShared: false,
      sharedAt: null,
      authorName: 'Ashish',
      isCommunity: false,
      sourceSummary: 'Created from AI Chat',
      questions: dummy50Questions,
      attemptHistory: [],
    },
    null,
    'Class 10th BSEB (Bihar Board)'
  );
  assert.equal(scienceWholeQuiz.isShared, true, '50+ question quiz must auto-mark isShared=true');

  // 2. Sub-Subject Quiz (Physics) created in Home Quiz Generator
  const physicsPartQuiz = attachCurriculumScopeToQuiz(
    {
      ...scienceWholeQuiz,
      id: 'qz-phy-part',
      title: 'Physics Complete Objective Test (भौतिकी)',
      subject: 'Physics (भौतिकी)',
      sourceSummary: 'Created from Quiz Generator',
    },
    null,
    'Class 10th BSEB (Bihar Board)'
  );

  // 3. Specific Chapter Quiz (Reflection & Refraction of Light)
  const lightChapterQuiz = attachCurriculumScopeToQuiz(
    {
      ...scienceWholeQuiz,
      id: 'qz-phy-ch01',
      title: 'प्रकाश का परावर्तन तथा अपवर्तन (Light - Reflection and Refraction) Quiz',
      subject: 'Science · Physics',
      sourceSummary: 'Created from Chapter Workspace',
    },
    null,
    'Class 10th BSEB (Bihar Board)'
  );

  const inferredChapter = inferCurriculumScopeFromQuiz(lightChapterQuiz, 'class-10', 'bseb');
  assert.equal(inferredChapter?.level, 'chapter');
  assert.equal(inferredChapter?.subjectId, 'science');
  assert.equal(inferredChapter?.partId, 'physics');
  assert.equal(inferredChapter?.chapterId, firstPhyChapterId);

  const allQuizzes = [scienceWholeQuiz, physicsPartQuiz, lightChapterQuiz];

  // Filter at Level 1 (Whole Science — shown above Physics/Chemistry/Biology)
  const level1Science = filterQuizzesForCurriculumLevel(allQuizzes, {
    level: 'subject',
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
  });
  assert.deepEqual(
    level1Science.map((q) => q.id),
    ['qz-sci-whole']
  );

  // Filter at Level 2 (Physics Sub-Subject — shown before all Physics chapter names)
  const level2Physics = filterQuizzesForCurriculumLevel(allQuizzes, {
    level: 'part',
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
  });
  assert.deepEqual(
    level2Physics.map((q) => q.id),
    ['qz-phy-part']
  );

  // Filter at Level 3 (Specific Chapter — shown below all 7 learning sections)
  const level3LightCh = filterQuizzesForCurriculumLevel(allQuizzes, {
    level: 'chapter',
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
    chapterId: firstPhyChapterId,
  });
  assert.deepEqual(
    level3LightCh.map((q) => q.id),
    ['qz-phy-ch01']
  );
});

test('glowing color tag parser repairs glowcyan/nested/unclosed tags without double-wrapping and SVG sanitizer scopes styles strictly to .sq-diagram-svg', async () => {
  const {
    enrichMarkdownWithSemanticColors,
    repairAndNormalizeColorTokens,
    normalizeSemanticTagKey,
  } = await import('../src/components/RichAiText');
  const { enrichV3TextWithGlowingColors } = await import('../src/types/subjectsV3');
  const { sanitizeInlineSvg } = await import('../src/utils/svgDiagramUtils');

  // 1. Non-hyphenated & underscore glow tag keys normalize cleanly
  assert.equal(normalizeSemanticTagKey('glowcyan'), 'glow-cyan');
  assert.equal(normalizeSemanticTagKey('glow_purple'), 'glow-purple');
  assert.equal(normalizeSemanticTagKey('glowGold'), 'glow-gold');

  // 2. Existing {{glow-gold:[ANGLE OF INCIDENCE]}} must NEVER be double-wrapped
  const preEnriched =
    'आपतन कोण {{glow-gold:[ANGLE OF INCIDENCE]}} हमेशा परावर्तन कोण {{glow-green:[ANGLE OF REFLECTION]}} के बराबर होता है (∠{{formula:i =}}∠r)।';
  const afterRich = enrichMarkdownWithSemanticColors(preEnriched);
  assert.ok(!afterRich.includes('{{glow-gold:{{'), 'Must not double-wrap existing glow tag');
  assert.ok(afterRich.includes('{{glow-gold:[ANGLE OF INCIDENCE]}}'));
  assert.ok(afterRich.includes('{{formula:∠i = ∠r}}'), 'Must repair split angle formula');

  const afterV3 = enrichV3TextWithGlowingColors(afterRich);
  assert.ok(!afterV3.includes('{{glow-gold:{{'), 'V3 enricher must not double-wrap existing glow tag');

  // 3. Raw AI {{glowcyan:...}}, ⟪glow-cyan:...}}, and single-brace unclosed tags normalize cleanly
  const brokenAiText =
    '{{glowcyan:D = b^2 - 4ac}} और ⟪glow-gold:[CONVERGING MIRROR]}} तथा {{glow_purple:मूल वास्तविक}';
  const repaired = repairAndNormalizeColorTokens(brokenAiText);
  assert.equal(
    repaired,
    '{{glow-cyan:D = b^2 - 4ac}} और {{glow-gold:[CONVERGING MIRROR]}} तथा {{glow-purple:मूल वास्तविक}}'
  );

  // 4. SVG sanitizer must NEVER emit global unscoped `svg{background-color:...}` that turns Lucide button icons white
  const rawSvg =
    '<svg viewBox="0 0 600 350"><style>svg{background-color:#000;}text{fill:#fff;}</style><rect width="600" height="350" fill="#000"/><text x="20" y="30">Test</text></svg>';
  const cleanedSvg = sanitizeInlineSvg(rawSvg);
  assert.ok(cleanedSvg.includes('class="sq-diagram-svg"'));
  assert.ok(cleanedSvg.includes('.sq-diagram-svg{background-color:#F8FAFC;}'));
  assert.ok(!/(^|[}\s,;])svg\s*\{/i.test(cleanedSvg), 'Must not contain unscoped global svg{} rule');
});

test('synthesizeCompleteChapterV3 is strictly idempotent across repeated boots and isMeaningfulV3SectionContent rejects empty 130-byte Q&A shells', async () => {
  const {
    encodeV3QuestionBankContent,
    encodeV3TopicBlocksContent,
    isMeaningfulV3SectionContent,
    synthesizeCompleteChapterV3,
  } = await import('../src/types/subjectsV3');
  const { sanitizeInlineSvg } = await import('../src/utils/svgDiagramUtils');

  const emptyBank = encodeV3QuestionBankContent({ subjective: [], objectiveQuiz: [] }, 'Empty');
  assert.equal(isMeaningfulV3SectionContent(emptyBank), false, 'Empty V3 question_bank must be rejected');

  const nonEmptyBank = encodeV3QuestionBankContent(
    {
      subjective: [{ id: 's1', q: 'प्रश्न 1', marks: 2, answer: 'सही उत्तर उदाहरण।' }],
      objectiveQuiz: [],
    },
    'Real Q&A'
  );
  assert.equal(isMeaningfulV3SectionContent(nonEmptyBank), true);

  const nonEmptyBlocks = encodeV3TopicBlocksContent([
    {
      titlePrimary: 'धातु एवं अधातु',
      titleBracket: 'METALS AND NON-METALS',
      explanation: 'धातुएँ विद्युत की सुचालक होती हैं।',
      points: ['सोना और चाँदी सर्वोत्तम सुचालक हैं।'],
      subTopics: [],
    },
  ]);
  assert.equal(isMeaningfulV3SectionContent(nonEmptyBlocks), true);

  const params = {
    chapterName: 'धातु एवं अधातु',
    syllabusTopics: [
      'धातुओं के भौतिक गुण [Physical Properties of Metals]',
      'धातुओं के रासायनिक गुण [Chemical Properties of Metals]',
      'सक्रियता श्रेणी [Reactivity Series]',
      'संक्षारण एवं सुरक्षा [Corrosion and Prevention]',
    ],
    fullExplanation: [
      {
        titlePrimary: 'धातुओं के भौतिक गुण',
        titleBracket: 'PHYSICAL PROPERTIES OF METALS',
        explanation: 'धातुएँ चमकदार, तन्य और आघातवर्ध्य होती हैं।',
        points: ['ताँबा और एल्युमिनियम विद्युत तारों में प्रयुक्त होते हैं।'],
        subTopics: [],
      },
    ],
    keyPoints: [],
    mainTopics: [],
    lessImportantTopics: [],
    importantQuestions: {
      subjective: [{ id: 'q1', q: 'सक्रियता श्रेणी क्या है?', marks: 2, answer: 'धातुओं की क्रियाशीलता क्रम।' }],
      objectiveQuiz: [],
    },
    predictedQuestions: {
      subjective: [{ id: 'p1', q: 'यशदलेपन क्या है?', marks: 2, answer: 'लोहे पर जिंक की परत चढ़ाना।' }],
      objectiveQuiz: [],
    },
    shortNotesQuickRevision: [
      {
        heading: 'धातुओं के भौतिक गुण [PHYSICAL PROPERTIES]',
        microPoints: ['→ तन्यता, आघातवर्ध्यता, ऊष्मा एवं विद्युत चालकता'],
      },
    ],
    svgNormalizer: sanitizeInlineSvg,
  };

  const pass1 = synthesizeCompleteChapterV3(params);
  const pass2 = synthesizeCompleteChapterV3({
    ...params,
    ...pass1,
  });
  const pass3 = synthesizeCompleteChapterV3({
    ...params,
    ...pass2,
  });

  assert.equal(pass2.fullExplanation.length, pass1.fullExplanation.length, 'Pass 2 must not multiply fullExplanation blocks');
  assert.equal(pass3.fullExplanation.length, pass1.fullExplanation.length, 'Pass 3 must not multiply fullExplanation blocks');
  assert.equal(pass3.keyPoints.length, pass1.keyPoints.length, 'Pass 3 must not multiply keyPoints blocks');
  assert.equal(pass3.mainTopics.length, pass1.mainTopics.length, 'Pass 3 must not multiply mainTopics blocks');
  assert.equal(pass3.lessImportantTopics.length, pass1.lessImportantTopics.length, 'Pass 3 must not multiply lessImportantTopics');
  assert.equal(pass3.shortNotesQuickRevision.length, pass1.shortNotesQuickRevision.length, 'Pass 3 must not multiply shortNotes');
});

test('prepareV3ContentForFirestore preserves plain V3 JSON for sections <= 740k chars so old and new app versions decode every section', async () => {
  const { encodeV3TopicBlocksContent, encodeV3QuestionBankContent, decodeV3SectionPayload } = await import(
    '../src/types/subjectsV3'
  );
  const { prepareV3ContentForFirestore } = await import('../src/services/firestoreSync');

  const bigChapter = encodeV3TopicBlocksContent(
    Array.from({ length: 12 }, (_, idx) => ({
      titlePrimary: `अध्याय विषय ${idx + 1}`,
      titleBracket: `TOPIC_${idx + 1}`,
      explanation: `यह विस्तृत व्याख्या है जिसमें हिंदी और अंग्रेजी शब्दावली का प्रयोग किया गया है। `.repeat(18),
      points: Array.from({ length: 6 }, (__, pIdx) => `मुख्य बिंदु ${pIdx + 1}: सूत्र एवं नियम।`),
      subTopics: [],
    })),
    'Sample Huge Chapter'
  );
  assert.ok(bigChapter.length > 20_000, 'Test payload must exceed legacy 8KB gzip threshold');

  const prepared = await prepareV3ContentForFirestore(bigChapter);
  assert.ok(prepared, 'Prepared Firestore V3 content must not be null');
  assert.ok(!prepared.includes('"kind":"gzip_b64"'), 'Must store plain V3 JSON for cross-version compatibility');
  const decoded = decodeV3SectionPayload(prepared);
  assert.ok(decoded && decoded.kind === 'topic_blocks');
  assert.equal(decoded.blocks.length, 12);

  const emptyPrepared = await prepareV3ContentForFirestore(
    encodeV3QuestionBankContent({ subjective: [], objectiveQuiz: [] }, 'Empty')
  );
  assert.equal(emptyPrepared, null, 'Empty 130-byte Q&A placeholder must be skipped before Firestore writes');
});

test('exportPublicSeedSnapshot writes only subjects-seed.json, never emits duplicate .gz asset, and removes stale .gz siblings', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyquiz-seed-nogz-'));
  try {
    const store = new SubjectsContentStore(tmpDir, 'test-nogz.db.json', null);
    const seedPath = path.join(tmpDir, 'subjects-seed.json');
    const staleGzPath = `${seedPath}.gz`;
    fs.writeFileSync(staleGzPath, 'stale-gzip-bytes');
    assert.equal(fs.existsSync(staleGzPath), true);

    store.exportPublicSeedSnapshot(seedPath);
    assert.equal(fs.existsSync(seedPath), true, 'subjects-seed.json must exist');
    assert.equal(
      fs.existsSync(staleGzPath),
      false,
      'subjects-seed.json.gz must NOT exist to prevent Android mergeReleaseAssets duplicate resource failure'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SubjectsGlobalSyncEngine persists repo seed, serves manifest & delta pull, and backs off 5m on RESOURCE_EXHAUSTED', async () => {
  const { SubjectsGlobalSyncEngine } = await import('./subjectsCloudSync');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyquiz-global-sync-'));
  const seedFile = path.join(tmpDir, 'subjects_v3_seed.json');

  let quotaHitCount = 0;
  const failingWriter = async () => {
    quotaHitCount += 1;
    throw new Error('FirebaseError: [code=resource-exhausted]: RESOURCE_EXHAUSTED quota exceeded');
  };

  const engine = new SubjectsGlobalSyncEngine(failingWriter, seedFile);
  try {
    engine.upsertSection(
      {
        chapterKey: 'v3__class-10__bseb__hindi__root__ch-7',
        board: 'bseb',
        className: 'class-10',
        subject: 'hindi',
        chapterId: 'ch-7',
      },
      'full_explanation',
      {
        id: 'v3__class-10__bseb__hindi__root__ch-7__full_explanation',
        content: '<!-- SQ_SCHEMA_V3_JSON:{"kind":"topic_blocks","blocks":[]}:SQ_SCHEMA_V3_END -->\nEXTRA TAIL',
        updatedAt: '2026-12-14T10:00:00.000Z',
        versionHistory: [{ version: 1, content: 'old' }],
      },
      true
    );

    const manifest = engine.getManifest();
    assert.equal(manifest.totalCompletedSections, 1);
    assert.equal(manifest.totalCompleted, 1);
    assert.equal(manifest.boardCounts.bseb, 1);
    assert.equal(manifest.pendingCloudFlushCount, 1);
    assert.ok(manifest.versionHash.length >= 8);
    assert.equal(manifest.updatedChapters[0].chapterKey, 'v3__class-10__bseb__hindi__root__ch-7');

    // Delta pull returns compacted payload (stripped markdown tail & empty versionHistory)
    const pulled = engine.getChaptersByKeys(['v3__class-10__bseb__hindi__root__ch-7']);
    assert.equal(pulled.length, 1);
    assert.ok(!pulled[0].sections.full_explanation.content.includes('EXTRA TAIL'));
    assert.deepEqual(pulled[0].sections.full_explanation.versionHistory, []);

    // Save seed synchronously and verify reload from disk
    const saved = engine.saveSeedNow();
    assert.equal(saved.chapterCount, 1);
    assert.equal(saved.sectionCount, 1);
    assert.equal(fs.existsSync(seedFile), true);

    const reloaded = new SubjectsGlobalSyncEngine(undefined, seedFile);
    assert.equal(reloaded.getManifest().totalCompletedSections, 1);
    reloaded.dispose();

    // Verify RESOURCE_EXHAUSTED triggers 5-minute (300000ms) backoff and keeps dirty key queued
    const flushRes = await engine.flushCloudBatchNow();
    assert.equal(quotaHitCount, 1);
    assert.equal(flushRes.flushed, 0);
    assert.equal(flushRes.remaining, 1);
    assert.equal(engine.getLastQuotaBackoffMs(), 300000);
  } finally {
    engine.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('markLiveUserActivity pauses background autopilot for live student priority and high-quota Flash-Lite models lead waterfall', async () => {
  const {
    clearLiveUserActivityForTests,
    getLiveUserActivityRemainingMs,
    hasInteractiveGenerationActive,
    markLiveUserActivity,
    SUBJECTS_CONTENT_MODEL_PRIORITY,
  } = await import('./subjectsAi');
  const { AUTOPILOT_PACE_INTERVAL_MS } = await import('./subjectsAutoGenerator');

  clearLiveUserActivityForTests();
  assert.equal(getLiveUserActivityRemainingMs(), 0);

  markLiveUserActivity(15_000);
  assert.equal(hasInteractiveGenerationActive(), true);
  assert.ok(getLiveUserActivityRemainingMs() > 10_000);
  clearLiveUserActivityForTests();

  assert.equal(SUBJECTS_CONTENT_MODEL_PRIORITY[0], 'gemini-3.5-flash-lite');
  assert.equal(SUBJECTS_CONTENT_MODEL_PRIORITY[1], 'gemini-3.1-flash-lite');
  assert.ok(
    AUTOPILOT_PACE_INTERVAL_MS >= 6_000 && AUTOPILOT_PACE_INTERVAL_MS <= 8_000,
    `Expected continuous autopilot pacing between 6s and 8s, got ${AUTOPILOT_PACE_INTERVAL_MS}ms`
  );
});

test('tracked repo seed server/data/subjects_v3_seed.json carries migrated chapters and public/ has zero .gz duplicates', () => {
  const repoSeedPath = path.resolve(process.cwd(), 'server', 'data', 'subjects_v3_seed.json');
  assert.equal(fs.existsSync(repoSeedPath), true, 'server/data/subjects_v3_seed.json must exist');
  const parsed = JSON.parse(fs.readFileSync(repoSeedPath, 'utf8')) as Record<
    string,
    { completedCount?: number }
  >;
  const totalSections = Object.values(parsed).reduce(
    (sum, rec) => sum + (Number(rec?.completedCount) || 0),
    0
  );
  assert.ok(totalSections >= 390, `Expected >= 390 migrated sections in repo seed, found ${totalSections}`);

  const publicDir = path.resolve(process.cwd(), 'public');
  const publicFiles = fs.readdirSync(publicDir);
  assert.equal(
    publicFiles.some((f) => f.endsWith('.gz')),
    false,
    'public/ must never contain .gz asset siblings that break Android mergeReleaseAssets'
  );
});




