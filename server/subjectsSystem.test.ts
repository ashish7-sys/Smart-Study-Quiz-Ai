import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildChapterExportFolderPath,
  buildChapterRecordKey,
  buildSectionRecordId,
  EDUCATION_BOARDS,
  findChapterInSyllabus,
  getSubjectsForClassAndBoard,
  LEARNING_SECTIONS_ORDER,
  normalizeBoardId,
  normalizeClassId,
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

test('normalizeClassId extracts both class and board when present, and null board when absent', () => {
  const withBoard = normalizeClassId('Class 10 (Bihar Board)');
  assert.equal(withBoard.classId, 'class-10');
  assert.equal(withBoard.classLabel, 'Class 10');
  assert.equal(withBoard.extractedBoardId, 'bseb');

  const withoutBoard = normalizeClassId('Class 10');
  assert.equal(withoutBoard.classId, 'class-10');
  assert.equal(withoutBoard.extractedBoardId, null);
});

test('Deterministic IDs and ZIP export folder paths are clean and Firestore-safe', () => {
  const secId = buildSectionRecordId({
    classId: 'class-10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
    chapterId: 'c10_bseb_phy_ch03_electricity',
    sectionType: 'full_explanation',
  });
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

test('SubjectsContentStore persists sections atomically, archives versions, protects verified content, and recovers stale states', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyquiz-subjects-test-'));
  try {
    const store = new SubjectsContentStore(tmpDir, 'test-subjects.db.json', null);

    // Save preference
    const savedPref = store.saveUserPreference('client-test-1', {
      classId: 'class-10',
      classLabel: 'Class 10',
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
      classLabel: 'Class 10',
      boardId: 'bseb' as const,
      subjectId: 'science',
      partId: 'physics',
      chapterId: bsebMatch.chapter.id,
      sectionType: 'full_explanation' as const,
    };

    // Save v1 content
    const v1Res = store.saveGeneratedSection({
      ...baseTarget,
      content: '## विद्युत धारा (Electric Current)\nओम का नियम: V = IR ...',
      sourceReferences: ['BSEB / SCERT विज्ञान कक्षा 10'],
      sourceLimitationNote: null,
      modelUsed: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
    });
    assert.equal(v1Res.skippedBecauseVerified, false);
    assert.equal(v1Res.record.version, 1);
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
        verifierModelId: 'gemini-3-flash-preview',
        verifierModelLabel: 'Gemini 3 Flash',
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
      modelUsed: 'gemini-3.5-flash-lite',
      modelLabel: 'Gemini 3.5 Flash Lite',
      forceRegenerate: false,
    });
    assert.equal(protectedRes.skippedBecauseVerified, true);
    assert.equal(protectedRes.record.version, 1);
    assert.ok(protectedRes.record.content.includes('ओम का नियम'));

    // Forced regeneration archives v1 into versionHistory and increments to v2
    const v2Res = store.saveGeneratedSection({
      ...baseTarget,
      content: '## विद्युत धारा (Revised v2)\nविस्तृत व्याख्या और सूत्र V = IR, P = VI',
      sourceReferences: ['BSEB / SCERT विज्ञान कक्षा 10'],
      sourceLimitationNote: null,
      modelUsed: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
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
      classLabel: 'Class 10',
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

    // Seed snapshot export -> fresh install store auto-hydrates without any prior DB
    const seedPath = path.join(tmpDir, 'subjects-seed.json');
    const exported = reloadedStore.exportPublicSeedSnapshot(seedPath);
    assert.equal(exported.count, 1);
    assert.ok(fs.existsSync(seedPath));

    const freshInstallStore = new SubjectsContentStore(tmpDir, 'fresh-install.db.json', seedPath);
    const hydratedRec = freshInstallStore.getSectionById(v2Res.record.id);
    assert.ok(hydratedRec, 'Fresh install store must auto-hydrate exported seed sections');
    assert.ok(hydratedRec.content.includes('विस्तृत व्याख्या'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Autonomous global generator prioritizes Bihar Board (BSEB) Class 10 before CBSE and ICSE', async () => {
  const { buildGlobalAutopilotQueue } = await import('./subjectsAutoGenerator');
  const queue = buildGlobalAutopilotQueue();
  assert.ok(queue.length >= 400, 'Queue should cover all Class 10 BSEB, CBSE, and ICSE sections');

  const firstBsebIdx = queue.findIndex((item) => item.boardId === 'bseb' && item.classId === 'class-10');
  const lastBsebIdx = queue.map((i) => i.boardId).lastIndexOf('bseb');
  const firstCbseIdx = queue.findIndex((item) => item.boardId === 'cbse' && item.classId === 'class-10');
  const firstIcseIdx = queue.findIndex((item) => item.boardId === 'icse' && item.classId === 'class-10');

  assert.equal(firstBsebIdx, 0, 'Bihar Board (BSEB) Class 10 must be index 0');
  assert.ok(lastBsebIdx < firstCbseIdx, 'All BSEB Class 10 sections must queue before CBSE');
  assert.ok(firstCbseIdx < firstIcseIdx, 'CBSE Class 10 sections must queue before ICSE');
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
      classLabel: 'Class 10',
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
      modelUsed: 'gemini-3-flash-preview',
      modelLabel: 'Gemini 3 Flash',
    });
    store.saveVerificationResult(
      v1.record.id,
      {
        passed: true,
        coverageScore: 92,
        summary: 'Verified',
        issues: [],
        missingConcepts: [],
        verifierModelId: 'gemini-3-flash-preview',
        verifierModelLabel: 'Gemini 3 Flash',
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
      modelUsed: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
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

test('localOfflineStore hydrates full 600+ section public/subjects-seed.json in memory without localStorage quota overflow and builds offline syllabus + chapter bundles', async () => {
  const { localOfflineStore } = await import('../src/services/localOfflineStore');
  const seedPath = path.resolve(process.cwd(), 'public', 'subjects-seed.json');
  assert.ok(fs.existsSync(seedPath), 'public/subjects-seed.json must exist');

  const rawSeed = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as {
    sections: import('../src/types').ChapterSectionRecord[];
  };
  assert.ok(
    Array.isArray(rawSeed.sections) && rawSeed.sections.length >= 595,
    `Expected at least 595 sections in public/subjects-seed.json, found ${rawSeed.sections?.length ?? 0}`
  );

  // Save all 600+ sections into localOfflineStore (must not throw QuotaExceededError!)
  localOfflineStore.saveCachedChapterSections(rawSeed.sections);

  const cachedAll = localOfflineStore.listAllCachedChapterSections({
    boardId: 'bseb',
    classId: 'class-10',
  });
  assert.ok(cachedAll.length >= 595, `Expected >= 595 cached BSEB Class 10 sections, got ${cachedAll.length}`);

  // Build local syllabus for Class 10 Bihar Board (offline / APK fallback when remote server returns HTML 200)
  const localSyllabus = localOfflineStore.buildLocalSubjectsSyllabus({
    classId: 'class-10',
    boardId: 'bseb',
    classLabel: 'Class 10',
  });
  assert.equal(localSyllabus.subjects.length, 6);

  const firstPhysicsChId = localSyllabus.subjects[0].parts![0].chapters[0].id;
  const ch1Prog = localSyllabus.chapterProgress[firstPhysicsChId];
  assert.ok(ch1Prog, 'Must compute progress for Physics Chapter 1');
  assert.equal(ch1Prog.savedSections, 7);
  assert.equal(ch1Prog.completionPercent, 100);

  // Build local chapter bundle for Physics Chapter 1 (offline / APK fallback when /api/subjects/chapter returns unexpected 200 HTML)
  const localBundle = localOfflineStore.buildLocalChapterBundle({
    classId: 'class-10',
    classLabel: 'Class 10',
    boardId: 'bseb',
    subjectId: 'science',
    partId: 'physics',
    chapterId: firstPhysicsChId,
  });
  assert.equal(localBundle.progress.savedSections, 7);
  assert.equal(localBundle.progress.completionPercent, 100);
  for (const secType of LEARNING_SECTIONS_ORDER) {
    assert.ok(
      localBundle.sections[secType].content.trim().length >= 100,
      `Section ${secType} must be populated in offline/APK bundle`
    );
  }

  // Local autopilot status must reflect all 595/595 BSEB Class 10 sections
  const localStatus = localOfflineStore.getLocalAutopilotStatus('bseb', 'class-10');
  assert.equal(localStatus.priorityBoardTotal, 595);
  assert.equal(localStatus.priorityBoardCompleted, 595);
  assert.equal(localStatus.priorityBoardPercent, 100);
});



