import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerLectureBargeInDoubt,
  clearLectureCache,
  generateInteractiveLecture,
  sanitizeSvg,
  TEACHER_MODELS,
  type JeetClientLike,
} from './jeetTeacherEngine.ts';

test('sanitizeSvg strips scripts, foreignObject, handlers, and dangerous URLs while preserving valid SVG', () => {
  const dirty = `\`\`\`svg
  <svg viewBox="0 0 360 180" onload="alert(1)">
    <script>alert("xss")</script>
    <foreignObject width="100" height="100"><div>evil</div></foreignObject>
    <style>body{background:red}</style>
    <a href="javascript:alert(1)"><circle cx="50" cy="50" r="20" onclick="evil()" fill="#38bdf8" /></a>
    <text x="80" y="55" fill="#ffffff">Right Triangle</text>
  </svg>
  \`\`\``;

  const clean = sanitizeSvg(dirty);
  assert.ok(clean, 'Expected sanitized SVG string');
  assert.ok(clean.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'Should add xmlns attribute');
  assert.ok(!/<script/i.test(clean), 'Should strip <script>');
  assert.ok(!/<foreignObject/i.test(clean), 'Should strip <foreignObject>');
  assert.ok(!/<style/i.test(clean), 'Should strip <style>');
  assert.ok(!/onload=/i.test(clean), 'Should strip onload');
  assert.ok(!/onclick=/i.test(clean), 'Should strip onclick');
  assert.ok(!/javascript:/i.test(clean), 'Should strip javascript: URL');
  assert.ok(clean.includes('Right Triangle'), 'Should keep safe labels');
});

test('sanitizeSvg returns undefined for empty or non-SVG content', () => {
  assert.equal(sanitizeSvg(''), undefined);
  assert.equal(sanitizeSvg('hello world'), undefined);
  assert.equal(sanitizeSvg('<div><p>not an svg</p></div>'), undefined);
});

test('generateInteractiveLecture caches normalized text lessons and bypasses cache for images', async () => {
  clearLectureCache();
  let calls = 0;

  const fakeClient: JeetClientLike = {
    models: {
      generateContent: async () => {
        calls += 1;
        return {
          text: JSON.stringify({
            topicTitle: 'Ohm Law',
            subject: 'Physics',
            level: 'Class 10',
            scenes: [
              {
                sceneNumber: 1,
                title: 'Intro',
                speechText: 'Yahan board par dekho V = IR',
                boardSteps: ['V = I × R'],
                highlightTerms: ['V = I × R'],
                simulationSvg: '<svg viewBox="0 0 100 50"><script>bad()</script><line x1="0" y1="25" x2="100" y2="25" stroke="#38bdf8"/></svg>',
              },
            ],
          }),
        };
      },
    },
  };

  const first = await generateInteractiveLecture({
    topic: '  Ohms Law  ',
    classLevel: 'Class 10',
    language: 'Hinglish',
    aiClient: fakeClient,
  });
  const second = await generateInteractiveLecture({
    topic: 'ohms law',
    classLevel: 'class 10',
    language: 'hinglish',
    aiClient: fakeClient,
  });

  assert.equal(calls, 1, 'Second identical normalized text request should hit cache');
  assert.equal(first.topicTitle, second.topicTitle);
  assert.ok(first.scenes[0].simulationSvg?.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(!first.scenes[0].simulationSvg?.includes('<script'));

  await generateInteractiveLecture({
    topic: 'ohms law',
    classLevel: 'class 10',
    language: 'hinglish',
    imageBase64: 'ZmFrZS1pbWFnZS1kYXRhLWJhc2U2NA==',
    imageMimeType: 'image/png',
    aiClient: fakeClient,
  });

  assert.equal(calls, 2, 'Requests with images must bypass cache');
});

test('generateInteractiveLecture falls back across TEACHER_MODELS when earlier model fails', async () => {
  clearLectureCache();
  const attempted: string[] = [];

  const fakeClient: JeetClientLike = {
    models: {
      generateContent: async ({ model }) => {
        attempted.push(model);
        if (model === TEACHER_MODELS[0]) {
          throw new Error('503 temporary unavailable');
        }
        return {
          text: JSON.stringify({
            topicTitle: 'Quadratic Formula',
            subject: 'Maths',
            level: 'Class 10',
            scenes: [
              {
                sceneNumber: 1,
                title: 'Formula',
                speechText: 'Dhyan se dekho',
                boardSteps: ['x = (-b ± √(b² - 4ac)) / 2a'],
                highlightTerms: ['b² - 4ac'],
                comprehensionCheck: {
                  question: 'Discriminant kya hota hai?',
                  options: ['b² - 4ac', 'b² + 4ac'],
                  correctIndex: 9,
                  explanation: 'D = b² - 4ac',
                },
              },
            ],
          }),
        };
      },
    },
  };

  const result = await generateInteractiveLecture({
    topic: 'Quadratic Formula Fallback Test',
    aiClient: fakeClient,
  });

  assert.deepEqual(attempted, [TEACHER_MODELS[0], TEACHER_MODELS[1]]);
  assert.equal(result.scenes[0].comprehensionCheck?.correctIndex, 1, 'Out-of-bounds correctIndex must clamp');
});

test('answerLectureBargeInDoubt returns structured reply and falls back gracefully on failure', async () => {
  const okClient: JeetClientLike = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          speechReply: 'Simple hai, dono sides ko R se divide kiya.',
          addedBoardNote: 'I = V / R',
          highlightTerm: 'V / R',
        }),
      }),
    },
  };

  const reply = await answerLectureBargeInDoubt({
    topicTitle: 'Ohm Law',
    currentSceneTitle: 'Rearranging Formula',
    currentBoardSteps: ['V = I × R'],
    doubtQuestion: 'I kaise nikala?',
    aiClient: okClient,
  });

  assert.equal(reply.addedBoardNote, 'I = V / R');
  assert.equal(reply.highlightTerm, 'V / R');

  const failingClient: JeetClientLike = {
    models: {
      generateContent: async () => {
        throw new Error('offline');
      },
    },
  };

  const fallback = await answerLectureBargeInDoubt({
    topicTitle: 'Ohm Law',
    currentSceneTitle: 'Rearranging Formula',
    currentBoardSteps: ['V = I × R'],
    doubtQuestion: 'Phir se samjhao',
    aiClient: failingClient,
  });

  assert.ok(fallback.speechReply.length > 0);
  assert.ok(fallback.addedBoardNote.includes('Phir se samjhao'));
  assert.equal(fallback.highlightTerm, 'V = I × R');
});
