# StudyQuiz AI — Chapter Content Depth, 7-Section Blueprint & Quality Upgrade (Prompt + TypeScript Code)

> **Goal:** Transform StudyQuiz AI's generated chapter study packages from shallow, repetitive, Flash-Lite-style notes into **topper-mentor grade, exam-smart, zero-repetition study material** (without copying a textbook word-for-word), while fixing raw `<br>` tags, corrupted Hindi/Arabic script glitches, clipped SVG labels, and cramped Q&A/MCQ formatting.

---

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

Paste or attach this file in Google AI Studio:

```text
Upgrade StudyQuiz AI's chapter content generation prompts, model routing, quality validation, and PDF table formatting (100% TypeScript) so all 7 sections of every chapter feel like an elite board-exam topper & teacher guide — deeply conceptual, crystal-clear, distinct per section, and never a shallow summary or textbook copy-paste.

Flexible Integration Rules:
- Automatically locate the matching files in this repo (`server/subjectsAi.ts`, `server/subjectsStore.ts`, `server/subjectsAutoGenerator.ts`, `src/utils/chapterPdfZipExport.ts`, `src/components/RichAiText.tsx`, etc.) and adapt all imports, model IDs, and types to the live codebase. Do NOT blindly overwrite unrelated features.

Apply these 4 core upgrades:

1. Stop Using Flash Lite as Primary for Deep Content:
- Route deep/high-value sections (`full_explanation`, `important_questions`, `predicted_questions`, `key_points`) to stronger primary models already configured in the repo (e.g., `gemini-4-hydrogen` / `gemini-3.8-flash` / `gemini-3-flash-preview`), keeping `gemini-3.5-flash-lite` ONLY as a last-resort fallback.

2. Enforce Distinct, Non-Repetitive Blueprints for All 7 Sections (Teacher-Style "Why & How", NOT Textbook Copy-Paste):
- Replace generic prompts with the 7 distinct section blueprints in Module 1 below:
  • Section 1 (Full Explanation): Explain mechanisms ("WHY & HOW it works") with daily-life intuition, step-by-step pathways, clean inline SVGs (with safe margins so labels never clip), and "Board Examiner Trap" callouts — NOT dry 2-line definitions.
  • Section 2 (Key Points): Ultra-scannable 1-line rules, pathways, values, and exam scoring pointers — do NOT repeat Section 1's long paragraphs.
  • Section 3 (Main Topic): True syllabus mastery map with an inline SVG chapter roadmap (NO ASCII box!), marks weightage (`1M MCQ`, `2M`, `5M`, `Diagram VVI`), and topic dependency connections.
  • Section 4 (Important Questions): Strict clean formatting — every question on its own heading/line, `Answer:` on a new line with marking-scheme bullet points, and `> Exam Tip:` in a blockquote (never jammed into one paragraph). Diagram questions must include a practice inline SVG.
  • Section 5 (Predicted Questions): Fresh, high-probability VVI questions (avoid cloning Section 4 verbatim). Put MCQ options `(A)`, `(B)`, `(C)`, `(D)` on SEPARATE lines, never jammed on one line.
  • Section 6 (Less Important But Recognisable): STRICTLY BAN repeating core headline topics already covered in Sections 1–2. Cover ONLY genuine secondary/overlooked textbook terms, side-boxes, exceptions, and 1-mark trap facts.
  • Section 7 (Short Notes & Quick Revision): True 5-minute last-minute cheat sheet — compact comparison tables, 1-line pathways, master matrix, spell-checked mnemonics, and Top 5 Exam Mistakes.

3. Strict Formatting, Script-Integrity & SVG Safety Guard (`server/chapterContentQualityGuard.ts`):
- Ban raw HTML `<br>` tags in Markdown tables and auto-clean them if generated.
- Detect corrupted foreign-script bleed inside Hindi/English text (e.g., Arabic/Urdu characters accidentally injected inside Devanagari words like `प्याس` or `सूरجमुखी`) and trigger an automatic repair pass.
- Enforce safe SVG text padding (keep labels inside `x="24"` to `x="576"` with proper `text-anchor` so Hindi/English labels never clip at the right edge).

4. PDF Table Multi-Line Fix (`src/utils/chapterPdfZipExport.ts`):
- Convert `<br>`, `<br/>`, `<br />` inside Markdown table cells into clean line breaks (`\n`) during PDF rendering so raw `<br>` never appears in exported PDFs.
- After integrating, run TypeScript typecheck and existing tests.
```

---

## 2. Module 1 — Elite 7-Section Pedagogical Prompt Blueprints (`server/subjectsPromptBlueprints.ts`)

*Suggested location: `server/subjectsPromptBlueprints.ts` (import into `server/subjectsAi.ts`)*

```typescript
import type { LearningSectionType } from '../src/types';

/**
 * Global writing & formatting discipline applied to ALL 7 chapter sections.
 */
export const GLOBAL_CHAPTER_QUALITY_RULES = `
ELITE TEACHER-MENTOR WRITING & FORMATTING RULES:
1. NEVER COPY-PASTE TEXTBOOK STYLE, NEVER WRITE SHALLOW KID-LEVEL NOTES:
   - Do NOT dump textbook paragraphs word-for-word (students already own the textbook).
   - Do NOT write lazy 1-line filler summaries either.
   - Write like a top Bihar Board / NCERT rank-holder's mentor: explain the exact MECHANISM ("क्यों और कैसे / Why & How"), connect concepts with sharp daily-life intuition, and highlight exactly what earns full marks in board exams.
2. STRICT FORMATTING HYGIENE (ZERO CONFUSING LAYOUTS):
   - NEVER output raw HTML tags like <br>, <br/>, <b>, or <i> inside Markdown text or Markdown tables. Use clean semicolons (;) or separate rows instead of <br> in tables.
   - For Q&A: ALWAYS put the Question as a bold line or ### heading, put **Answer:** on a NEW line with numbered/bulleted marking-scheme points, and put **Exam Tip** on a NEW line as a blockquote (> **Exam Tip:** ...). NEVER cram Question + Answer + Exam Tip into a single paragraph.
   - For MCQs: ALWAYS put options (A), (B), (C), (D) on SEPARATE bullet lines — NEVER cram all 4 options on one line.
   - Keep pure, accurate Hindi Devanagari + clean English scientific terms in brackets. DOUBLE-CHECK spelling of every scientific term (e.g., Auxin, Abscisic Acid, Cerebellum, Medulla) and NEVER mix Arabic/Urdu/foreign letters into Hindi words.
3. INLINE SVG DIAGRAM SAFETY:
   - Use ONLY clean responsive inline <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 350" width="100%" height="auto"> (ZERO ASCII art or monospace code-box flowcharts).
   - Keep ALL <text> labels strictly inside x = 24 to 576 and y = 28 to 332. For labels on the right side (x > 440), use text-anchor="end" so long Hindi/English labels NEVER clip outside the right border.
`;

/**
 * Distinct, non-overlapping pedagogical blueprint for each of the 7 sections.
 */
export const SECTION_PEDAGOGICAL_BLUEPRINTS: Record<LearningSectionType, string> = {
  full_explanation: `
SECTION 1 BLUEPRINT — FULL EXPLANATION (Deep Concept Mastery: "WHY & HOW"):
- Purpose: Make the student genuinely UNDERSTAND every concept so they never have to rote-memorize.
- Structure for EVERY major syllabus topic:
  1. **Intuition Hook (1–2 lines):** Start with a relatable real-life scenario/question.
  2. **Core Mechanism (Step-by-Step "How It Actually Works"):** Explain the actual scientific process (e.g., electrical impulse -> chemical neurotransmitter at synapse -> next dendrite; unequal auxin shift to shaded side -> cell elongation -> stem bends toward light; feedback loop regulating hormones).
  3. **Clean Inline <svg> Visual** wherever a diagram/pathway/circuit/ray diagram helps.
  4. **> Board Examiner Trap / Key Insight:** One sharp callout on what students confuse in exams.
- Cover EVERY core subtopic of the syllabus thoroughly (including protective mechanisms, feedback regulation, plant vs animal differences, etc.) without repeating generic fluff.
`,

  key_points: `
SECTION 2 BLUEPRINT — KEY POINTS (High-Density Exam Scoring Pointers):
- Purpose: Rapid, structured, fact-dense revision — NOT a copy-paste of Section 1's paragraphs!
- Rules:
  - Write crisp 1-line scannable bullets (max 2 lines per bullet).
  - Organize by topic using: **Core Rule/Mechanism**, **Exact Pathway / Formula**, **Exam Keyword**, and **1-Mark Fact**.
  - Include at least ONE clean comparison table (no <br> tags) contrasting commonly confused pairs.
  - Zero fluff introductions or repeated long explanations.
`,

  main_topic: `
SECTION 3 BLUEPRINT — MAIN TOPIC (Syllabus Blueprint, Weightage & Dependency Map):
- Purpose: A high-level chapter GPS showing WHAT to study, in WHAT order, and HOW MUCH weightage each topic carries in board exams.
- Rules:
  - Start with a clean inline <svg> **Chapter Study Roadmap / Mindmap** (NEVER use a monospace ASCII box!).
  - For each major topic, show ONLY:
    • **Exam Weightage Tag:** (e.g., \`5-Mark Long + Diagram VVI\`, \`2-Mark Short\`, \`1-Mark MCQ Hotspot\`)
    • **Prerequisite / Link:** How it connects to the previous/next topic.
    • **Must-Master Subtopics Checklist:** Crisp 3–5 bullet subtopics.
    • **Expected Board Question Type:** What format examiners ask from this topic.
  - Do NOT rewrite full definitions already covered in Sections 1 & 2.
`,

  important_questions: `
SECTION 4 BLUEPRINT — IMPORTANT QUESTIONS (Board Marking-Scheme Question Bank):
- Purpose: Teach students HOW to write full-marks answers in the board exam.
- Strict Categories & Formatting:
  1. **Very Short Answer (1 Mark — 6 to 8 Qs)**
  2. **Short Answer (2–3 Marks — 6 Qs)**
  3. **Long Answer (5 Marks — 3 Qs with structured subheadings)**
  4. **Conceptual / HOTS / "Why?" Questions (4 Qs)**
  5. **Case-Based / Passage Question (2 short passages, 3 crisp sub-questions each)**
  6. **Diagram-Based / Labelling Practice (2 Qs):** MUST include a clean inline <svg> with numbered markers (1, 2, 3...) for the student to identify, followed by the exact answer key!
- Formatting Lock:
  - Every question MUST be on its own heading/bold line (`### Q1. ...`).
  - `**Answer:**` MUST start on a NEW line.
  - `> **Marking Tip:** ...` MUST be on a NEW blockquote line.
`,

  predicted_questions: `
SECTION 5 BLUEPRINT — PREDICTED QUESTIONS (Fresh High-Probability VVI Practice Set):
- Purpose: Simulated board-exam practice set based on syllabus weightage & exam trends.
- Anti-Duplication Rule:
  - Do NOT copy-paste the exact same questions from Section 4! Test the same high-weightage concepts from FRESH angles (application, assertion-reasoning, match-the-following, "what happens if...", experimental setups).
- Strict Formatting:
  - **Part A — Predicted MCQs (6 Qs) + Assertion-Reasoning (2 Qs):** Put options `(A)`, `(B)`, `(C)`, `(D)` on **4 separate lines**! Put `**Correct Answer:**` and `> **Why High-Value:**` on new lines below.
  - **Part B — Predicted 2-Mark Short Questions (4 Qs)** with exact marking-scheme points.
  - **Part C — Predicted 5-Mark Long / Case-Study Questions (2 Qs)** with step-by-step full-marks answers.
`,

  less_important_recognisable: `
SECTION 6 BLUEPRINT — LESS IMPORTANT BUT RECOGNISABLE (Hidden 1-Mark Gems & Secondary Terms):
- Purpose: Cover ONLY the overlooked textbook terms, side-boxes, exceptions, and subtle distinctions that top scorers know and average students miss.
- STRICT EXCLUSION RULE:
  - Do NOT waste this section repeating basic headline definitions (e.g., do NOT re-define basic Neuron/Dendrite/Axon/Auxin/Insulin/Cerebrum in the checklist if they are already the main chapter topics!).
- What MUST be here instead:
  1. **Overlooked Textbook Terms & Side-Box Concepts** (e.g., Nissl's granules, Schwann cells, Nodes of Ranvier, Meninges & CSF, Gustatory vs Olfactory receptors, Cranial vs Spinal nerves, Feedback Mechanism / पुनर्भरण क्रियाविधि, Turgor pressure / स्फीति दाब, Mixed gland / मिश्रित ग्रंथि, Parathyroid / Thymus / Hypothalamus).
  2. **Subtle Exceptions & "Did You Know" Board Traps** (e.g., Ethylene is the only gaseous plant hormone; Reflex arc protects against delay; Pancreas is both exocrine & endocrine).
  3. **Quick Recognition Table (Hidden Term -> 1-Line Exam Clue)** — strictly secondary/trap terms only!
`,

  short_notes_quick_revision: `
SECTION 7 BLUEPRINT — SHORT NOTES & QUICK REVISION (5-Minute Last-Minute Cheat Sheet):
- Purpose: Ultra-compact exam-morning revision sheet (target ~2–3 clean pages max, zero bloated paragraphs).
- Exact Structure:
  1. **1-Line Pathways & Chains** (e.g., Impulse flow, Reflex arc, Hormone feedback loop).
  2. **Master Reference Matrix Table** (All hormones/glands/deficiencies OR formulas/SI units in ONE tight table — zero <br> tags).
  3. **High-Yield Comparison Tables** (max 3 crisp tables, 3 rows each).
  4. **Verified Accurate Mnemonics** (double-check EVERY letter & spelling — NEVER invent misspelled words like "Oxuxin"!).
  5. **Top 5 Silly Exam Mistakes to Avoid** (concise 1-line "Wrong vs Right" pairs).
`,
};

/**
 * Helper to build the combined section prompt instructions for server/subjectsAi.ts.
 */
export function buildSectionQualityDirective(sectionType: LearningSectionType): string {
  return [
    GLOBAL_CHAPTER_QUALITY_RULES.trim(),
    '',
    SECTION_PEDAGOGICAL_BLUEPRINTS[sectionType].trim(),
  ].join('\n');
}
```

---

## 3. Module 2 — Post-Generation Quality, Script-Bleed & Formatting Guard (`server/chapterContentQualityGuard.ts`)

*Suggested location: `server/chapterContentQualityGuard.ts` — call right after generating any chapter section in `server/subjectsAi.ts`.*

```typescript
export interface ContentQualityAudit {
  cleanedMarkdown: string;
  hasForeignScriptBleed: boolean;
  hasCrampedMcqs: boolean;
  hasCrampedQa: boolean;
  needsRepairPass: boolean;
  issues: string[];
}

/**
 * Detects accidental Arabic/Urdu/Cyrillic/CJK character bleed inside Hindi/English study notes
 * (a common glitch from tiny models like Flash Lite, e.g. "प्याس", "सूरجमुखी", "विद्युوت").
 */
const FOREIGN_SCRIPT_BLEED_REGEX = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u4E00-\u9FFF]/;

/**
 * Cleans mechanical formatting issues deterministically and flags deeper glitches
 * (like foreign-script corruption) for a lightweight repair pass.
 */
export function auditAndCleanChapterMarkdown(rawMarkdown: string): ContentQualityAudit {
  if (!rawMarkdown) {
    return {
      cleanedMarkdown: '',
      hasForeignScriptBleed: false,
      hasCrampedMcqs: false,
      hasCrampedQa: false,
      needsRepairPass: false,
      issues: [],
    };
  }

  let text = rawMarkdown.replace(/\r\n/g, '\n');

  // 1. Replace raw HTML <br> tags inside Markdown tables with clean separator " • "
  //    and outside tables with a real newline.
  text = text
    .split('\n')
    .map((line) => {
      if (line.trim().startsWith('|') && line.includes('|')) {
        return line.replace(/<br\s*\/?>/gi, ' • ');
      }
      return line.replace(/<br\s*\/?>/gi, '\n');
    })
    .join('\n');

  // 2. Auto-split cramped inline "Answer:" and "Exam Tip:" onto clean separate lines
  //    (only outside <svg> blocks)
  const parts = text.split(/(<svg\b[^>]*>[\s\S]*?<\/svg>)/gi);
  const fixedParts = parts.map((part) => {
    if (/^<svg\b/i.test(part)) {
      return clampSvgRightEdgeText(part);
    }

    let md = part;

    // Put "Answer:" / "उत्तर:" on a new line if jammed right after a question mark
    md = md.replace(/([?؟।])\s+(?:\*\*)?(Answer|उत्तर):(?:\*\*)?\s*/g, '$1\n\n**$2:** ');

    // Put "Exam Tip:" / "Marking Tip:" into its own clean blockquote line
    md = md.replace(
      /\s+(?:\*\*)?(Exam Tip|Marking Tip|AI Study Tip):(?:\*\*)?\s*/g,
      '\n\n> **$1:** '
    );

    // Auto-stack cramped inline MCQ options: "(A) ... (B) ... (C) ... (D) ..."
    md = md.replace(
      /\s+\(A\)\s+([^\n]+?)\s+\(B\)\s+([^\n]+?)\s+\(C\)\s+([^\n]+?)\s+\(D\)\s+([^\n]+)/g,
      '\n- **(A)** $1\n- **(B)** $2\n- **(C)** $3\n- **(D)** $4'
    );

    return md;
  });

  const cleanedMarkdown = fixedParts.join('').replace(/\n{3,}/g, '\n\n').trim();

  const issues: string[] = [];
  const hasForeignScriptBleed = FOREIGN_SCRIPT_BLEED_REGEX.test(cleanedMarkdown);
  if (hasForeignScriptBleed) {
    issues.push('Detected corrupted non-Devanagari/non-Latin characters mixed inside text.');
  }

  const hasCrampedMcqs = /\(A\)[^\n]+\(B\)[^\n]+\(C\)/.test(cleanedMarkdown);
  if (hasCrampedMcqs) {
    issues.push('Detected MCQ options jammed on a single line.');
  }

  const hasCrampedQa = /\?\s+Answer:/.test(cleanedMarkdown);
  if (hasCrampedQa) {
    issues.push('Detected Question and Answer jammed on the same line.');
  }

  return {
    cleanedMarkdown,
    hasForeignScriptBleed,
    hasCrampedMcqs,
    hasCrampedQa,
    needsRepairPass: hasForeignScriptBleed,
    issues,
  };
}

/**
 * Prevents right-edge text clipping in inline SVGs (e.g. "तंत्रिका अंत:ग्रथन (Axon" getting cut off).
 * If a <text> element has x >= 445 without text-anchor, shifts it to text-anchor="end" at x <= 576.
 */
function clampSvgRightEdgeText(svg: string): string {
  return svg.replace(/<text\b([^>]*)>/gi, (full, attrs: string) => {
    const xMatch = attrs.match(/\bx\s*=\s*["'](\d+(?:\.\d+)?)["']/i);
    if (!xMatch) return full;
    const xVal = Number(xMatch[1]);
    if (!Number.isFinite(xVal)) return full;

    if (xVal >= 445 && !/\btext-anchor\s*=/i.test(attrs)) {
      const clampedX = Math.min(576, Math.round(xVal));
      const updatedAttrs = attrs.replace(/\bx\s*=\s*["']\d+(?:\.\d+)?["']/i, `x="${clampedX}"`);
      return `<text${updatedAttrs} text-anchor="end">`;
    }
    if (xVal < 20 && !/\btext-anchor\s*=/i.test(attrs)) {
      const updatedAttrs = attrs.replace(/\bx\s*=\s*["']\d+(?:\.\d+)?["']/i, 'x="22"');
      return `<text${updatedAttrs}>`;
    }
    return full;
  });
}
```

---

## 4. Module 3 — PDF Exporter `<br>` & Multi-Line Table Cell Fix (`src/utils/chapterPdfZipExport.ts`)

*Update `stripInlineMarkdown` and `wrapText` in `src/utils/chapterPdfZipExport.ts` so `<br>` tags NEVER render literally inside PDF tables and instead create crisp line breaks:*

```typescript
// 1. Inside stripInlineMarkdown(raw: string):
// Convert <br>, <br/>, <br /> into explicit newline markers before stripping markdown
function stripInlineMarkdown(raw: string): string {
  return formatMathAndChemistry(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\[\[([a-zA-Z0-9_-]+):([\s\S]*?)\]\]/g, '$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
  ).trim();
}

// 2. Inside wrapText(ctx, text, maxWidth):
// Respect explicit '\n' line breaks (e.g. from converted <br> tags in table cells)
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return [];

  const paragraphs = clean.split('\n');
  const allLines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) allLines.push(current);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) allLines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) allLines.push(current);
  }

  return allLines;
}
```

---

## 5. Model Priority Upgrade (`server/subjectsAi.ts`)

In your Subjects model assignment config (`MODEL_B_EDUCATIONAL_CONTENT` / `MODEL_C_EXAM_QUESTIONS`), upgrade the primary model away from `gemini-3.5-flash-lite` so generated notes have topper-level clarity and zero Hindi/Arabic token corruption:

```typescript
// Recommended priority order for Subjects content generation (adapt to your available model IDs):
export const SUBJECTS_CONTENT_MODEL_PRIORITY = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite', // Last-resort fallback ONLY
] as const;
```
