# StudyQuiz AI — Complete SUBJECTS Overhaul v3 (All Subjects, 4-Pass Free-Tier Heavy Pipeline, Adaptive Colors, Instant Quiz & Full Purge)

> **Upgraded Master Pack (100% TypeScript `.ts` / `.tsx`):** Completely wipes and replaces the old shallow `SUBJECTS` generator, cached chapters, UI renderer, and PDF layout across **ALL 6 Bihar Board / NCERT subjects** (Science, Social Science, Maths, Hindi, Sanskrit, English) using a **4-Pass Free-Tier Heavy Model Pipeline** (`gemini-2.5-pro` + `gemini-2.5-flash`), adaptive Light/Dark + Print color system, `SEE ANSWER` subjective cards, Google-style Instant Objective Quiz (scoped strictly to `SUBJECTS`), and crisp SVG-enabled PDF export.

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

Paste or attach this entire file in Google AI Studio:

```
Perform a COMPLETE, CLEAN REPLACEMENT of the `SUBJECTS` section in StudyQuiz AI (100% TypeScript) across ALL subjects (Science, Social Science, Maths, Hindi, Sanskrit, English) without touching the app's normal Quiz Mode.

Flexible Integration Rules:
- Automatically locate the matching files in this repo (`server/subjectsAi.ts`, `server/subjectsStore.ts`, `server/subjectsAutoGenerator.ts`, `server.ts`, `src/components/SubjectsWorkspace.tsx`, `src/utils/chapterPdfZipExport.ts`, `src/services/firestoreSync.ts`, `src/services/localOfflineStore.ts`, `src/types.ts`) and adapt imports, routes, and types to fit the live codebase cleanly.

Apply all 6 Core Requirements:

1. COMPLETE PURGE & WIPE OF OLD CHAPTER CONTENT (`SUBJECTS_SCHEMA_VERSION = 3`):
- Delete/purge all legacy v1/v2 cached chapter sections from `SubjectsContentStore`, local offline storage (`localOfflineStore`), and seed/cache files (including old `Physics Chapter 1: Light`, `Biology Chapter 2`, etc.).
- Add `schemaVersion: 3` on every generated `ChapterSectionRecord` so old v1/v2 records in Firestore `/subjectChapterSections` or local storage are automatically treated as stale and replaced cleanly by the new 4-pass content.

2. 4-PASS FREE-TIER HEAVY MODEL PIPELINE (RUNS ONCE PER CHAPTER, SAVED PERMANENTLY FOR ALL USERS):
- Use ONLY Free-Tier compatible Gemini models (`gemini-2.5-pro` + `gemini-2.5-flash`) with 4-second inter-pass gaps, 429 exponential backoff, and automatic `gemini-2.5-flash` fallback if `gemini-2.5-pro` Free Tier quota hits 429.
- Make the prompts **Subject-Aware** (Science, Maths, Social Science, Hindi, Sanskrit, English — NOT hardcoded to Science only!).
  • Pass 1 (`gemini-2.5-pro`): Exhaustive, book-grade Master Content + Minor/Filler topics (ZERO textbook copy-paste, ZERO questions inside `Full_Explanation`, NEVER write literal `"परिभाषा:"` labels).
  • Pass 2 (`gemini-2.5-flash`): Split into `Key_Points` (zero fillers), `Main_Topics` (2M/5M high-weightage only), `Less_Important_Topics` (all stripped fillers/side-terms), and handwritten-style ultra-compact `Short_Notes_Quick_Revision` (2–4 word arrows `→`, `↳`, mini inline SVGs).
  • Pass 3 (`gemini-2.5-pro`): Generate Board-level `Important_Questions` AND distinct `Predicted_Questions`, each with: (a) Subjective Q&A (`q`, `marks`, `answer`) and (b) Instant-Feedback Objective MCQs (`q`, `hint`, 4 options `A–D` where EVERY option has its own specific Hindi/subject feedback `"सही! ..."` or `"गलत। ..."`).
  • Pass 4 (`gemini-2.5-flash`): Strict QA audit & repair pass (Hindi spelling, zero Arabic/foreign script bleed, valid inline SVG tags with safe margins, zero questions in `Full_Explanation`) — then merge cleanly in TypeScript code (never ask Pass 4 to re-print 25K tokens of raw JSON!).

3. ADAPTIVE COLOUR & TYPOGRAPHY SYSTEM (CRISP ON BOTH DARK APP UI & WHITE A4 PDF):
- On White PDF / Light Theme (exact palette):
  • Main Topic Heading (`प्रकाश [LIGHT]`): Bold `20–22px`, `#1D4ED8` (Deep Royal Blue)
  • Main Topic Explanation (NO `"परिभाषा:"` prefix): Regular `15px`, `#1E293B` (Dark Slate)
  • Bullet Points (`•`): `14.5px`, `#047857` (Deep Emerald)
  • Sub-Topic Heading (`फोटोन [PHOTON]`): Semi-Bold `17px`, `#6488EA` (Soft Dim Blue)
  • Sub-Topic Explanation: Regular `14.5px`, `#6B21A8` (Deep Plum — consistent for ALL sub-topics)
- On StudyQuiz AI's Dark Theme (automatically switched via CSS variables so text is 100% luminous & readable, never dark-on-dark):
  • Main Topic Heading: `#60A5FA` | Main Explanation: `#F1F5F9` | Bullets: `#34D399` | Sub-Topic Heading: `#93C5FD` | Sub-Topic Explanation: `#D8B4FE`.

4. STRICT 7-SECTION UI + `SEE ANSWER` + GOOGLE-STYLE INSTANT QUIZ (ONLY IN `SUBJECTS`):
- In `Important_Questions` and `Predicted_Questions`:
  • Top: Subjective questions `Q1.`, `Q2.` with hidden answers and a **`SEE ANSWER`** toggle button styled with dim blue background (`rgba(30, 58, 138, 0.25)`) and red border (`1.5px solid #EF4444`).
  • Bottom: Google-style Instant Objective Quiz with top step progress bar (`✓` green / `✕` red), instant Light-Red (`#FCA5A5` bg, `#450A0A` text) wrong feedback + retry capability, Light-Green (`#86EFAC` bg, `#052E16` text) correct feedback, `Show hint ▾`, `Back`, and `Next`.
  • Do NOT alter the app's regular QuizRunner / My Quizzes mode!

5. PDF EXPORT (`src/utils/chapterPdfZipExport.ts`):
- Render structured v3 chapters with the exact white-paper print palette (`#1D4ED8`, `#1E293B`, `#047857`, `#6488EA`, `#6B21A8`), `Noto Sans Devanagari`, crisp inline SVGs, and for `Important_Questions.pdf` & `Predicted_Questions.pdf` render questions cleanly first and place all answers in a dedicated **"उत्तर कुंजी (Answer Key)"** section at the end.

Run TypeScript typecheck and tests after integrating.

```

## 2. Module 1 — Shared v3 TypeScript Schema & Subject-Aware Pedagogy (`src/types/subjectsV3.ts`)

*Suggested location: `src/types/subjectsV3.ts` (re-export from `src/types.ts`)*

```
export const SUBJECTS_SCHEMA_VERSION = 3;

export interface SubjectSubTopicBlock {
  titlePrimary: string;   // e.g. "फोटोन" (or English title for English subject)
  titleBracket?: string;  // e.g. "PHOTON"
  explanation: string;    // Direct explanation — NEVER starts with "परिभाषा:"
  points: string[];
  svgDiagram?: string | null;
}

export interface SubjectMainTopicBlock {
  titlePrimary: string;   // e.g. "प्रकाश का परावर्तन"
  titleBracket?: string;  // e.g. "REFLECTION OF LIGHT"
  examWeightage?: string; // e.g. "5 Marks VVI + Diagram" (used in Main_Topics)
  explanation: string;    // Direct explanation — NEVER starts with "परिभाषा:"
  points: string[];
  svgDiagram?: string | null;
  subTopics?: SubjectSubTopicBlock[];
}

export interface SubjectiveQAItem {
  id: string;
  q: string;
  marks?: number; // 2, 3, or 5
  answer: string;
}

export interface InstantMcqOption {
  id: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
  feedback: string; // e.g. "सही! ..." or "गलत। ..."
}

export interface InstantMcqItem {
  id: string;
  q: string;
  hint: string;
  options: [InstantMcqOption, InstantMcqOption, InstantMcqOption, InstantMcqOption];
}

export interface QuestionBankSectionData {
  subjective: SubjectiveQAItem[];
  objectiveQuiz: InstantMcqItem[];
}

export interface ShortNotesItem {
  heading: string;
  microPoints: string[]; // 2–4 word arrow points: "• दो नियम → ↳ ∠i = ∠r"
  miniSvg?: string | null;
}

export interface StructuredChapterV3 {
  schemaVersion: typeof SUBJECTS_SCHEMA_VERSION;
  chapterKey: string;
  generatedAt: string;
  modelsUsed: string[];
  fullExplanation: SubjectMainTopicBlock[];
  keyPoints: SubjectMainTopicBlock[];
  mainTopics: SubjectMainTopicBlock[];
  importantQuestions: QuestionBankSectionData;
  predictedQuestions: QuestionBankSectionData;
  lessImportantTopics: SubjectMainTopicBlock[];
  shortNotesQuickRevision: ShortNotesItem[];
}

```

## 3. Module 2 — Backend 4-Pass Free-Tier Heavy Pipeline + Complete Legacy Purge (`server/subjectsPipelineV3.ts`)

*Suggested location: `server/subjectsPipelineV3.ts` (uses your existing backend `getGeminiClient()` from `./gemini.ts`)*

````
import { getGeminiClient } from './gemini.ts';
import {
  SUBJECTS_SCHEMA_VERSION,
  type QuestionBankSectionData,
  type ShortNotesItem,
  type StructuredChapterV3,
  type SubjectMainTopicBlock,
} from '../src/types/subjectsV3';
import { sanitizeInlineSvg } from '../src/utils/svgDiagramUtils';

// Free-Tier Compatible Heavy Models (NEVER paid-only model IDs)
const FREE_PASS_MODELS = [
  process.env.FREE_MODEL_PASS_1 || 'gemini-2.5-pro',   // Pass 1: Deep Master Content
  process.env.FREE_MODEL_PASS_2 || 'gemini-2.5-flash', // Pass 2: Structured Splitter & SVGs
  process.env.FREE_MODEL_PASS_3 || 'gemini-2.5-pro',   // Pass 3: Subjective + Instant MCQs
  process.env.FREE_MODEL_PASS_4 || 'gemini-2.5-flash', // Pass 4: Strict QA & Hindi Proofread
] as const;

const INTER_PASS_DELAY_MS = 4_000;
const FOREIGN_SCRIPT_BLEED_REGEX = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u4E00-\u9FFF]/;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Subject-aware pedagogy & language profile so ALL 6 subjects (not just Science)
 * get authentic Bihar Board / NCERT depth, language, and diagram conventions.
 */
function getSubjectPedagogyProfile(params: {
  boardName: string;
  classLabel: string;
  subjectId: string;
  subjectName: string;
  partName?: string | null;
}): { role: string; languageRule: string; visualRule: string } {
  const sid = params.subjectId.toLowerCase();

  if (sid === 'english') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} English Literature & Grammar teacher`,
      languageRule:
        'Write crystal-clear English explanations with brief Hindi meaning hints in brackets for difficult vocabulary so Bihar Board students master every prose/poem effortlessly.',
      visualRule:
        'Use clean inline <svg viewBox="0 0 600 320" width="100%" height="auto"> story/theme flowcharts or character-relation diagrams where helpful.',
    };
  }
  if (sid === 'sanskrit') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Sanskrit (Piyusham) & Vyakaran teacher`,
      languageRule:
        'Include original Sanskrit shlokas/lines with exact Hindi सरलार्थ (भावार्थ), शब्दार्थ, सन्धि/समास notes, and headings in `हिन्दी [SANSKRIT/ENGLISH]` format.',
      visualRule:
        'Use clean inline <svg> mindmaps for shloka themes or grammar rules where helpful.',
    };
  }
  if (sid === 'hindi') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Hindi (गोधूलि / वर्णिका) teacher`,
      languageRule:
        'Write pure, rich Hindi (Devanagari) with author intro, central theme, character analysis, and exact textbook references. Do NOT add fake science formulas.',
      visualRule:
        'Use clean inline <svg> character-relationship or plot-arc diagrams where helpful.',
    };
  }
  if (sid === 'maths') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Mathematics teacher`,
      languageRule:
        'Write crystal-clear Hindi explanations with English math terms in `[BRACKETS]` on headings, exact formulas, theorems, and step-by-step board numerical examples.',
      visualRule:
        'Include accurate inline <svg viewBox="0 0 600 350" width="100%" height="auto"> geometry figures, triangles, circles, or coordinate graphs with Hindi/symbol labels.',
    };
  }
  if (sid === 'social-science') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Social Science (${params.partName || 'SST'}) teacher`,
      languageRule:
        'Write pure Hindi (Devanagari) with English terms in `[BRACKETS]` on headings, exact dates, events, causes/effects, constitutional articles, and Bihar-specific syllabus facts.',
      visualRule:
        'Include clean inline <svg> timelines, cause-effect flowcharts, or schematic diagrams with Hindi labels.',
    };
  }

  // Default: Science (Physics, Chemistry, Biology)
  return {
    role: `Senior ${params.boardName} ${params.classLabel} Science (${params.partName || 'Vigyan'}) teacher`,
    languageRule:
      'Write exhaustive, crystal-clear Hindi (Devanagari) explanations with English scientific terms in `[BRACKETS]` on headings (e.g. `प्रकाश का परावर्तन [REFLECTION OF LIGHT]`), laws, SI units, balanced equations, and real-life intuition.',
    visualRule:
      'Include accurate, Hindi-labelled inline <svg viewBox="0 0 600 350" width="100%" height="auto"> ray diagrams, circuits, magnetic fields, or biology structures (ZERO ASCII art). Keep all <text> inside x=24..576 so nothing clips.',
  };
}

function safeParseGeminiJson<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
  }
  return JSON.parse(candidate) as T;
}

async function callFreeTierModelJson<T>(
  passIndex: number,
  systemInstruction: string,
  prompt: string,
  maxRetries = 3
): Promise<{ data: T; modelUsed: string }> {
  const ai = getGeminiClient();
  const primaryModel = FREE_PASS_MODELS[passIndex] || 'gemini-2.5-flash';
  const modelsToTry =
    primaryModel === 'gemini-2.5-flash'
      ? ['gemini-2.5-flash']
      : [primaryModel, 'gemini-2.5-flash'];

  let lastErr: unknown = null;

  for (const modelName of modelsToTry) {
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            temperature: 0.25,
            systemInstruction,
            responseMimeType: 'application/json',
          },
        });
        const text = (resp.text ?? '').trim();
        if (!text) throw new Error(`${modelName} returned empty JSON.`);
        return { data: safeParseGeminiJson<T>(text), modelUsed: modelName };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        const is429 = (err as any)?.status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        if (is429 && attempt < maxRetries) {
          const waitMs = attempt * 6_000;
          console.warn(`[SubjectsV3] Pass ${passIndex + 1} (${modelName}) hit 429; waiting ${waitMs / 1000}s...`);
          await sleep(waitMs);
          continue;
        }
        if (attempt < maxRetries && /json|syntax/i.test(msg)) {
          await sleep(2_000);
          continue;
        }
        break; // Move to fallback model
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('4-Pass generation failed.');
}

function sanitizeTopicBlocks(blocks: SubjectMainTopicBlock[] = []): SubjectMainTopicBlock[] {
  const stripDefinitionPrefix = (s: string) =>
    (s || '')
      .replace(/^\s*(?:परिभाषा|definition|मुख्य परिभाषा)\s*[:：-]\s*/i, '')
      .trim();

  return blocks.map((b) => ({
    ...b,
    explanation: stripDefinitionPrefix(b.explanation),
    points: Array.isArray(b.points) ? b.points.map((p) => p.trim()).filter(Boolean) : [],
    svgDiagram: b.svgDiagram ? sanitizeInlineSvg(b.svgDiagram) : null,
    subTopics: Array.isArray(b.subTopics)
      ? b.subTopics.map((st) => ({
          ...st,
          explanation: stripDefinitionPrefix(st.explanation),
          points: Array.isArray(st.points) ? st.points.map((p) => p.trim()).filter(Boolean) : [],
          svgDiagram: st.svgDiagram ? sanitizeInlineSvg(st.svgDiagram) : null,
        }))
      : [],
  }));
}

/**
 * 4-Pass Free-Tier Heavy Pipeline: runs ONCE per chapter and stores permanently.
 */
export async function generatePermanentChapterV3(params: {
  chapterKey: string;
  boardName: string;
  classLabel: string;
  subjectId: string;
  subjectName: string;
  partName?: string | null;
  chapterTitle: string;
  syllabusTopics: string[];
}): Promise<StructuredChapterV3> {
  const profile = getSubjectPedagogyProfile(params);
  const modelsUsed = new Set<string>();
  const syllabusList = params.syllabusTopics.join(', ');

  // PASS 1 (gemini-2.5-pro): Exhaustive Master Content + Fillers (ZERO questions inside Full_Explanation)
  const pass1 = await callFreeTierModelJson<{
    fullExplanation: SubjectMainTopicBlock[];
    fillerTopics: SubjectMainTopicBlock[];
  }>(
    0,
    [
      `You are a ${profile.role}.`,
      profile.languageRule,
      profile.visualRule,
      'STRICT RULES:',
      '- Cover EVERY exam-relevant concept + minor/filler concepts so NO board exam question can come from outside.',
      '- Do NOT copy textbook paragraphs verbatim; teach with crystal-clear intuition and mechanism.',
      '- NEVER write literal labels like "परिभाषा:" or "प्रकाश की परिभाषा:" — write the explanation directly.',
      '- ZERO questions or Q&A inside fullExplanation.',
    ].join('\n'),
    `Generate JSON { "fullExplanation": SubjectMainTopicBlock[], "fillerTopics": SubjectMainTopicBlock[] } for ${params.boardName} ${params.classLabel} ${params.subjectName}${params.partName ? ` (${params.partName})` : ''} — Chapter: ${params.chapterTitle}.\nOfficial Syllabus Topics: ${syllabusList}`
  );
  modelsUsed.add(pass1.modelUsed);

  await sleep(INTER_PASS_DELAY_MS);

  // PASS 2 (gemini-2.5-flash): Clean Section Splitter (Key Points, Main Topics, Less Important, Handwritten Short Notes)
  const pass2 = await callFreeTierModelJson<{
    keyPoints: SubjectMainTopicBlock[];
    mainTopics: SubjectMainTopicBlock[];
    lessImportantTopics: SubjectMainTopicBlock[];
    shortNotesQuickRevision: ShortNotesItem[];
  }>(
    1,
    [
      `You are an elite ${params.boardName} study-material editor.`,
      'Split the master draft strictly by purpose:',
      '- keyPoints: Remove ALL minor fillers; keep only crisp exam-scoring rules, formulas, laws, and points.',
      '- mainTopics: ONLY high-weightage 2-mark & 5-mark board topics (include examWeightage tag).',
      '- lessImportantTopics: ONLY the minor/filler/recognisable topics stripped from keyPoints & mainTopics.',
      '- shortNotesQuickRevision: Handwritten micro-revision style — NO paragraphs, only 2–4 word bullets with arrows (→, ↳), key formulas, and mini inline SVGs.',
    ].join('\n'),
    `Using this master draft, return JSON { "keyPoints", "mainTopics", "lessImportantTopics", "shortNotesQuickRevision" }:\n${JSON.stringify(pass1.data)}`
  );
  modelsUsed.add(pass2.modelUsed);

  await sleep(INTER_PASS_DELAY_MS);

  // PASS 3 (gemini-2.5-pro): Important & Predicted Questions (Subjective + Google-Style Instant Feedback MCQs)
  const pass3 = await callFreeTierModelJson<{
    importantQuestions: QuestionBankSectionData;
    predictedQuestions: QuestionBankSectionData;
  }>(
    2,
    [
      `You are a ${params.boardName} ${params.classLabel} Board Exam paper setter.`,
      'Generate TWO distinct sets: importantQuestions AND predictedQuestions (do NOT repeat the exact same questions between them).',
      'Each set MUST have:',
      '1) subjective: 6–8 board-exam subjective Q&A ({ id, q, marks, answer }).',
      '2) objectiveQuiz: 8–10 MCQs ({ id, q, hint, options: [A, B, C, D] }) where EVERY SINGLE OPTION has its own specific feedback ("सही! ..." for the 1 correct option, "गलत। ..." explaining why that specific distractor is wrong for the other 3).',
    ].join('\n'),
    `Based on this chapter content for ${params.chapterTitle}, return JSON { "importantQuestions", "predictedQuestions" }:\n${JSON.stringify(pass1.data.fullExplanation)}`
  );
  modelsUsed.add(pass3.modelUsed);

  await sleep(INTER_PASS_DELAY_MS);

  // PASS 4 (gemini-2.5-flash): Targeted QA Proofread (only repairs if foreign-script bleed or formatting defect is detected)
  let fullExplanation = sanitizeTopicBlocks(pass1.data.fullExplanation);
  const rawCheckStr = JSON.stringify({ fullExplanation, pass2: pass2.data, pass3: pass3.data });

  if (FOREIGN_SCRIPT_BLEED_REGEX.test(rawCheckStr)) {
    const repair = await callFreeTierModelJson<{ fullExplanation: SubjectMainTopicBlock[] }>(
      3,
      'Fix any corrupted non-Devanagari/foreign characters, spelling mistakes, or broken SVG tags while preserving the exact JSON structure.',
      `Clean and return JSON { "fullExplanation" }:\n${JSON.stringify({ fullExplanation })}`
    );
    modelsUsed.add(repair.modelUsed);
    if (Array.isArray(repair.data.fullExplanation) && repair.data.fullExplanation.length > 0) {
      fullExplanation = sanitizeTopicBlocks(repair.data.fullExplanation);
    }
  }

  return {
    schemaVersion: SUBJECTS_SCHEMA_VERSION,
    chapterKey: params.chapterKey,
    generatedAt: new Date().toISOString(),
    modelsUsed: Array.from(modelsUsed),
    fullExplanation,
    keyPoints: sanitizeTopicBlocks(pass2.data.keyPoints),
    mainTopics: sanitizeTopicBlocks(pass2.data.mainTopics),
    importantQuestions: pass3.data.importantQuestions,
    predictedQuestions: pass3.data.predictedQuestions,
    lessImportantTopics: sanitizeTopicBlocks(
      pass2.data.lessImportantTopics?.length ? pass2.data.lessImportantTopics : pass1.data.fillerTopics
    ),
    shortNotesQuickRevision: (pass2.data.shortNotesQuickRevision ?? []).map((item) => ({
      ...item,
      miniSvg: item.miniSvg ? sanitizeInlineSvg(item.miniSvg) : null,
    })),
  };
}

````

### Legacy Wipe Utility (Call on Backend Boot + Client Cache Init)

* **Backend (`server/subjectsStore.ts`):** Add `purgeLegacyChaptersBelowVersion(3)` on store initialization to delete every old `v1/v2` chapter record (including old Physics Ch 1 & Biology Ch 2) from disk JSON/DB so nothing old survives.

* **Frontend (`src/services/localOfflineStore.ts`):** Store `studyquiz_subjects_schema_v` in `localStorage`; if `< 3`, wipe all cached chapter bundles automatically on app boot.

* **Firestore (`src/services/firestoreSync.ts`):** Ignore cloud documents where `(d.schemaVersion || 1) < 3` and allow `schemaVersion === 3` writes to cleanly replace old v1/v2 cloud documents even if previously marked `VERIFIED`.

## 4. Module 3 — Adaptive Colour System (Crisp in BOTH Dark App UI & White A4 PDF)

*Suggested location: `src/styles/subjectChapter.css` (import in `src/index.css`)*

```
/* White Paper / Light Mode — Exact Requested Colours */
:root {
  --subj-main-heading: #1D4ED8;      /* Deep Royal Blue */
  --subj-main-explanation: #1E293B;  /* Dark Slate */
  --subj-bullet-point: #047857;      /* Deep Emerald */
  --subj-sub-heading: #6488EA;       /* Dim/Soft Royal Blue */
  --subj-sub-explanation: #6B21A8;   /* Deep Plum (Fixed for ALL sub-topics) */
}

/* Dark Theme App UI — High-Contrast Luminous Counterparts (Never dark-on-dark!) */
.dark {
  --subj-main-heading: #60A5FA;      /* Luminous Royal Blue */
  --subj-main-explanation: #F1F5F9;  /* Crisp Slate White */
  --subj-bullet-point: #34D399;      /* Bright Emerald */
  --subj-sub-heading: #93C5FD;       /* Soft Dim Blue */
  --subj-sub-explanation: #D8B4FE;   /* Bright Lavender Plum (Fixed for ALL sub-topics) */
}

.subject-chapter-doc {
  font-family: 'Noto Sans Devanagari', 'Plus Jakarta Sans', system-ui, sans-serif;
  line-height: 1.72;
}

.subject-main-heading {
  color: var(--subj-main-heading);
  font-weight: 800;
  font-size: 1.32rem;
  margin-top: 1.4rem;
  margin-bottom: 0.45rem;
  border-bottom: 2px solid color-mix(in srgb, var(--subj-main-heading) 25%, transparent);
  padding-bottom: 4px;
}

.subject-main-explanation {
  color: var(--subj-main-explanation);
  font-size: 0.98rem;
  margin-bottom: 0.65rem;
}

.subject-points-list {
  list-style: none;
  padding-left: 0.5rem;
  margin: 0.5rem 0 0.9rem;
}
.subject-points-list li {
  color: var(--subj-bullet-point);
  font-size: 0.95rem;
  margin-bottom: 0.35rem;
}
.subject-points-list li::before {
  content: '• ';
  font-weight: 800;
  color: var(--subj-bullet-point);
}

.subject-sub-heading {
  color: var(--subj-sub-heading);
  font-weight: 700;
  font-size: 1.08rem;
  margin-top: 1rem;
  margin-bottom: 0.35rem;
}

.subject-sub-explanation {
  color: var(--subj-sub-explanation);
  font-size: 0.95rem;
  margin-bottom: 0.65rem;
}

/* SEE ANSWER Button: Dim Blue Background + Red Edge */
.subject-see-answer-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 5px 13px;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.4px;
  color: #E2E8F0;
  background-color: rgba(30, 58, 138, 0.25);
  border: 1.5px solid #EF4444;
  border-radius: 7px;
  cursor: pointer;
  transition: background-color 0.2s ease, transform 0.15s ease;
}
.subject-see-answer-btn:hover {
  background-color: rgba(30, 58, 138, 0.45);
}

```

## 5. Module 4 — TypeScript Components: `SEE ANSWER` + Google-Style Instant Quiz (`src/components/SubjectQuestionsSection.tsx`)

*Scoped STRICTLY to `SUBJECTS` (`Important_Questions` & `Predicted_Questions`) — leaves normal `QuizRunner` untouched.*

```
import React, { useState } from 'react';
import type { InstantMcqItem, InstantMcqOption, SubjectiveQAItem } from '../types/subjectsV3';

export function SubjectiveQuestionCard({
  index,
  item,
}: {
  index: number;
  item: SubjectiveQAItem;
}) {
  const [showAnswer, setShowAnswer] = useState(false);

  return (
    <div className="mb-4 rounded-xl border border-slate-700/45 bg-slate-900/45 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-base font-semibold text-slate-100">
          Q{index + 1}. {item.q}
        </p>
        {item.marks ? (
          <span className="shrink-0 rounded-md bg-blue-500/20 px-2 py-0.5 text-xs font-bold text-blue-300">
            {item.marks} Marks
          </span>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => setShowAnswer((prev) => !prev)}
        className="subject-see-answer-btn"
      >
        {showAnswer ? 'HIDE ANSWER' : 'SEE ANSWER'}
      </button>

      {showAnswer && (
        <div className="mt-3 rounded-lg border-l-4 border-blue-500 bg-slate-800/75 p-3 text-sm leading-relaxed text-emerald-300">
          {item.answer}
        </div>
      )}
    </div>
  );
}

/**
 * Google-style Instant Objective Quiz — ONLY inside SUBJECTS Important & Predicted Questions.
 */
export function SubjectInstantQuiz({ questions }: { questions: InstantMcqItem[] }) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedMap, setSelectedMap] = useState<Record<number, Array<InstantMcqOption['id']>>>({});
  const [statusMap, setStatusMap] = useState<Record<number, 'correct' | 'wrong'>>({});
  const [showHint, setShowHint] = useState(false);

  const q = questions[currentIdx];
  if (!q) return null;

  const clickedIds = selectedMap[currentIdx] ?? [];

  const handleOptionClick = (opt: InstantMcqOption) => {
    if (clickedIds.includes(opt.id)) return;
    setSelectedMap((prev) => ({
      ...prev,
      [currentIdx]: [...(prev[currentIdx] ?? []), opt.id],
    }));

    setStatusMap((prev) =>
      prev[currentIdx]
        ? prev
        : { ...prev, [currentIdx]: opt.isCorrect ? 'correct' : 'wrong' }
    );
  };

  return (
    <div className="mt-7 rounded-2xl border border-slate-700/80 bg-[#181A1F] p-4 text-white shadow-xl">
      {/* Top Progress Bar with ✓ / ✕ */}
      <div className="mb-4 flex items-center gap-2">
        <div className="flex flex-1 gap-1.5">
          {questions.map((_, idx) => {
            const st = statusMap[idx];
            return (
              <div key={idx} className="flex flex-1 flex-col items-center">
                <span
                  className={`mb-1 h-4 text-xs font-bold ${
                    st === 'correct' ? 'text-emerald-400' : st === 'wrong' ? 'text-rose-400' : ''
                  }`}
                >
                  {st === 'correct' ? '✓' : st === 'wrong' ? '✕' : ''}
                </span>
                <div
                  className={`h-1.5 w-full rounded-full transition-colors ${
                    idx === currentIdx
                      ? 'bg-blue-500'
                      : st === 'correct'
                        ? 'bg-emerald-500'
                        : st === 'wrong'
                          ? 'bg-rose-400'
                          : 'bg-slate-600'
                  }`}
                />
              </div>
            );
          })}
        </div>
        <span className="ml-2 text-xs font-semibold text-slate-300">
          {currentIdx + 1} / {questions.length}
        </span>
      </div>

      {/* Question */}
      <h3 className="mb-4 text-base font-bold leading-snug sm:text-lg">
        {currentIdx + 1}. {q.q}
      </h3>

      {/* Instant-Feedback Options (Retryable until correct option is found) */}
      <div className="space-y-2.5">
        {q.options.map((opt) => {
          const isClicked = clickedIds.includes(opt.id);
          let cardClass = 'bg-[#262930] text-slate-100 hover:bg-[#2F333C]';
          if (isClicked && opt.isCorrect) {
            cardClass = 'bg-[#86EFAC] text-[#052E16]';
          } else if (isClicked && !opt.isCorrect) {
            cardClass = 'bg-[#FCA5A5] text-[#450A0A]';
          }

          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleOptionClick(opt)}
              className={`w-full rounded-xl p-3.5 text-left transition-all ${cardClass}`}
            >
              <div className="font-semibold">
                {opt.id}. {opt.text}
              </div>
              {isClicked && (
                <div className="mt-1.5 text-sm leading-snug opacity-95">{opt.feedback}</div>
              )}
            </button>
          );
        })}
      </div>

      {/* Hint Toggle */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => setShowHint((prev) => !prev)}
          className="text-sm font-medium text-slate-300 hover:text-white"
        >
          Show hint {showHint ? '▴' : '▾'}
        </button>
        {showHint && (
          <p className="mt-2 rounded-lg bg-amber-950/45 p-2.5 text-sm text-amber-300">
            {q.hint}
          </p>
        )}
      </div>

      {/* Navigation */}
      <div className="mt-5 flex justify-end gap-3">
        <button
          type="button"
          disabled={currentIdx === 0}
          onClick={() => {
            setCurrentIdx((i) => Math.max(0, i - 1));
            setShowHint(false);
          }}
          className="rounded-full bg-slate-700 px-5 py-2 text-sm font-medium disabled:opacity-40"
        >
          Back
        </button>
        <button
          type="button"
          disabled={currentIdx === questions.length - 1}
          onClick={() => {
            setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
            setShowHint(false);
          }}
          className="rounded-full bg-blue-600 px-5 py-2 text-sm font-medium disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}

```

## 6. Module 5 — PDF Canvas Print Palette & Answer-Key Section (`src/utils/chapterPdfZipExport.ts`)

Use the exact white-paper print palette in `chapterPdfZipExport.ts`:

```
export const PDF_SUBJECT_PRINT_COLORS = {
  mainHeading: '#1D4ED8',      // Deep Royal Blue — प्रकाश [LIGHT]
  mainExplanation: '#1E293B',  // Dark Slate
  bulletPoint: '#047857',      // Deep Emerald
  subHeading: '#6488EA',       // Dim/Soft Royal Blue — फोटोन [PHOTON]
  subExplanation: '#6B21A8',   // Deep Plum (All Sub-Topic Explanations)
} as const;

// For Important_Questions.pdf & Predicted_Questions.pdf:
// 1) Render all Subjective Q1..Qn cleanly WITHOUT inline answers.
// 2) Render all Objective MCQ 1..Nn with options A–D cleanly.
// 3) Start a clean "उत्तर कुंजी (Answer Key)" block at the end of the section PDF
//    listing every Subjective Answer and MCQ Correct Option + Explanation.

```