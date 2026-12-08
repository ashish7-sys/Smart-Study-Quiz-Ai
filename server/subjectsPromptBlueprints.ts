import type { LearningSectionType } from '../src/types.ts';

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
  - Every question MUST be on its own heading/bold line (\`### Q1. ...\`).
  - \`**Answer:**\` MUST start on a NEW line.
  - \`> **Marking Tip:** ...\` MUST be on a NEW blockquote line.
`,

  predicted_questions: `
SECTION 5 BLUEPRINT — PREDICTED QUESTIONS (Fresh High-Probability VVI Practice Set):
- Purpose: Simulated board-exam practice set based on syllabus weightage & exam trends.
- Anti-Duplication Rule:
  - Do NOT copy-paste the exact same questions from Section 4! Test the same high-weightage concepts from FRESH angles (application, assertion-reasoning, match-the-following, "what happens if...", experimental setups).
- Strict Formatting:
  - **Part A — Predicted MCQs (6 Qs) + Assertion-Reasoning (2 Qs):** Put options \`(A)\`, \`(B)\`, \`(C)\`, \`(D)\` on **4 separate lines**! Put \`**Correct Answer:**\` and \`> **Why High-Value:**\` on new lines below.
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
  const specificBlueprint = SECTION_PEDAGOGICAL_BLUEPRINTS[sectionType] || '';
  return [
    GLOBAL_CHAPTER_QUALITY_RULES.trim(),
    '',
    specificBlueprint.trim(),
  ].join('\n');
}
