import { Type, type FunctionDeclaration } from '@google/genai';
import { getGeminiClient } from './gemini.ts';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';
import { runLiveOneShotTool } from './liveOneShotHelper.ts';
import {
  isJeeAdvancedTrack,
  isJeeBilingualTrack,
} from '../src/data/subjectsSyllabus.ts';
import {
  encodeV3QuestionBankContent,
  encodeV3ShortNotesContent,
  encodeV3TopicBlocksContent,
  enrichV3TextWithGlowingColors,
  repairTopicBlockStructure,
  SUBJECTS_SCHEMA_VERSION,
  synthesizeCompleteChapterV3,
  type InstantMcqItem,
  type InstantMcqOption,
  type QuestionBankSectionData,
  type ShortNotesItem,
  type StructuredChapterV3,
  type SubjectMainTopicBlock,
  type SubjectiveQAItem,
} from '../src/types/subjectsV3.ts';
import type { LearningSectionType } from '../src/types.ts';
import { sanitizeInlineSvg } from '../src/utils/svgDiagramUtils.ts';

const V3_AI_CHAT_GLOW_AND_LIGHT_SVG_DIRECTIVE = [
  'AI CHAT-STYLE GLOWING & MULTI-COLOR TEXT FORMATTING (MANDATORY — CHOOSE & COMBINE ALL COLORS FREELY):',
  '- Write all `explanation`, `points`, `answer`, `q`, `hint`, and `microPoints` strings using the same vibrant glowing and multi-color markers as AI Chat!',
  '- You have the FULL palette available — choose colors smartly yourself and use ALL of them across every topic so the text looks lively, glowing, and easy to scan:',
  '  * Glowing neon tags: `{{glow-cyan:text}}`, `{{glow-gold:text}}`, `{{glow-green:text}}`, `{{glow-purple:text}}`, `{{glow-pink:text}}`, `{{glow-orange:text}}`, `{{glow-blue:text}}`, `{{glow-red:text}}`, `{{glow-neon:text}}`',
  '  * Rich semantic color tags: `{{cyan:text}}`, `{{gold:text}}`, `{{green:text}}`, `{{purple:text}}`, `{{pink:text}}`, `{{orange:text}}`, `{{blue:text}}`, `{{red:text}}`',
  '  * Formula, Quote, Highlight & Underline tags: `{{formula:V = I × R}}`, `{{quote:law or statement}}`, `==highlighted rule==`, `__underlined definition__`, `**bold term**`',
  '- Do NOT use only 1 or 2 colors! Mix cyan, gold, green, purple, pink, orange, blue, red, and their `glow-*` variants across definitions, laws, formulas, units, examples, exceptions, and conclusions.',
  'SVG DIAGRAM LIGHT BACKGROUND RULE (CRITICAL — NEVER USE BLACK BACKGROUND):',
  '- Every inline `<svg viewBox="0 0 600 350" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">` MUST have a clean, bright light textbook canvas `<rect width="100%" height="100%" rx="12" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>` (NEVER use a black `#000` or dark `#0f172a` background!).',
  '- Use crisp, high-contrast dark & vibrant strokes and text on the `#F8FAFC` light canvas: deep navy `#0F172A` for primary text/labels, royal blue `#1D4ED8` / `#0284C7`, crimson `#DC2626`, emerald `#047857`, purple `#7C3AED`, and amber `#D97706` for rays, vectors, circuits, and highlights.',
].join('\n');

// High-Throughput Multi-Model Pool for Continuous Autonomous Generation
const FREE_PASS_MODELS = [
  process.env.FREE_MODEL_PASS_1 || 'gemini-3.5-flash-lite', // Pass 1: Deep Master Content (500 RPD)
  process.env.FREE_MODEL_PASS_2 || 'gemini-3.1-flash-lite', // Pass 2: Structured Splitter & SVGs (500 RPD)
  process.env.FREE_MODEL_PASS_3 || 'gemini-3.5-flash-lite', // Pass 3: Subjective + Instant MCQs (500 RPD)
  process.env.FREE_MODEL_PASS_4 || 'gemini-3.1-flash-lite', // Pass 4: Strict QA & Proofread (500 RPD)
] as const;

const FREE_TIER_FALLBACK_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
] as const;

const LIVE_OVERFLOW_MODELS = [
  'gemini-4-live',
  'gemini-3.8-live',
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-preview-12-2025',
] as const;

const LIVE_OVERFLOW_COOLDOWN_MS = 3 * 60_000;

const INTER_PASS_DELAY_MS = 800;
const pipelineModelCooldownUntil = new Map<string, number>();
const FOREIGN_SCRIPT_BLEED_REGEX = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u4E00-\u9FFF]/;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface SubjectPedagogyProfile {
  role: string;
  isJeeBilingual: boolean;
  isJeeAdv: boolean;
  languageRule: string;
  visualRule: string;
  questionRule: string;
}

/**
 * Subject-aware AND Track-aware pedagogy profile:
 * 1) Class 10th BSEB: Pure Hindi (Devanagari) with specific English technical terms in [BRACKETS].
 * 2) Class 11/12 JEE & JEE Advance: Both languages (English + Hindi) AT THE SAME PLACE
 *    for students gradually shifting from Hindi medium to English medium for IIT-JEE Advanced.
 */
export function getSubjectPedagogyProfile(params: {
  classId?: string;
  boardName: string;
  classLabel: string;
  subjectId: string;
  subjectName: string;
  partName?: string | null;
}): SubjectPedagogyProfile {
  const sid = params.subjectId.toLowerCase();
  const isJee = isJeeBilingualTrack(params.classId || '', params.classLabel);
  const isAdv = isJeeAdvancedTrack(params.classId || '', params.classLabel);

  if (isJee) {
    const levelLabel = isAdv
      ? 'IIT-JEE Advanced (Multi-concept calculus, vector derivations, edge cases & IIT ranker traps)'
      : 'JEE Main + IIT Foundation (Concept mastery, derivations, standard + tricky JEE numericals)';
    return {
      role: `Senior Kota IIT-JEE Faculty for ${params.classLabel} ${params.subjectName}${params.partName ? ` (${params.partName})` : ''} [${levelLabel}]`,
      isJeeBilingual: true,
      isJeeAdv: isAdv,
      languageRule: [
        'BILINGUAL SAME-PLACE HINDI-TO-ENGLISH IIT-JEE BRIDGE FORMAT (MANDATORY):',
        '- This student is transitioning from Hindi medium (BSEB) to English medium for JEE Main & JEE Advanced (IIT).',
        '- Therefore, EVERY topic, sub-topic, bullet point, and question MUST contain BOTH English and Hindi AT THE EXACT SAME PLACE:',
        '  1. Topic Heading: `titlePrimary` in Hindi + English together (e.g., "गाउस का नियम एवं विद्युत फ्लक्स — Gauss Law & Electric Flux") and `titleBracket` with the uppercase English IIT-JEE term (e.g., "GAUSS LAW · ELECTROSTATICS").',
        '  2. `explanation`: First write the crisp, rigorous English IIT-JEE explanation & formula so the student masters English exam terminology, AND immediately in the same paragraph/block write `[हिन्दी में समझें]:` followed by crystal-clear Hindi (Devanagari) physical intuition, derivation logic, and IIT-JEE trap warning.',
        '  3. `points`: Write each bullet point in bilingual bridge style: `English formula/rule — [हिन्दी]: सरल हिन्दी में मुख्य बिंदु एवं शर्तें`.',
      ].join('\n'),
      visualRule:
        'Include accurate inline <svg viewBox="0 0 600 350" width="100%" height="auto"> diagrams (Free Body Diagrams, ray/circuit schematics, reaction mechanism flowcharts, or coordinate graphs) with bilingual English + Hindi labels. Keep all <text> inside x=24..576 so nothing clips.',
      questionRule: [
        `Generate authentic ${isAdv ? 'IIT-JEE Advanced' : 'JEE Main'} level questions in BOTH languages at the same place:`,
        '- Every question `q` MUST have the English JEE question followed immediately by `[हिन्दी में प्रश्न]: ...` in the same string.',
        '- Every subjective `answer` MUST show the step-by-step English JEE solution/derivation + `[हिन्दी व्याख्या]: ...` side-by-side.',
        '- Every MCQ option `text` MUST include both English & Hindi (or standard mathematical expression), and EVERY option `feedback` MUST start with `"Correct! [सही!] ..."` (for the 1 right option) or `"Incorrect. [गलत।] ..."` (explaining in English + Hindi why that specific distractor is a trap).',
      ].join('\n'),
    };
  }

  // Class 10th BSEB (and standard classes): Hindi (Devanagari) with specific English words in [BRACKETS]
  if (sid === 'english') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} English Literature & Grammar teacher`,
      isJeeBilingual: false,
      isJeeAdv: false,
      languageRule:
        'Write crystal-clear Hindi (Devanagari) explanations of every English prose/poem/grammar rule along with the specific English terms, quotes, and keywords in `[BRACKETS]` so Bihar Board Class 10th students understand 100% effortlessly.',
      visualRule:
        'Use clean inline <svg viewBox="0 0 600 320" width="100%" height="auto"> story/theme flowcharts or character-relation diagrams where helpful.',
      questionRule:
        'Include board exam questions with English + Hindi explanation and option feedback starting with "सही! ..." or "गलत। ...".',
    };
  }
  if (sid === 'sanskrit') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Sanskrit (Piyusham) & Vyakaran teacher`,
      isJeeBilingual: false,
      isJeeAdv: false,
      languageRule:
        'Include original Sanskrit shlokas/lines with exact Hindi सरलार्थ (भावार्थ), शब्दार्थ, सन्धि/समास notes, and headings in `हिन्दी [SANSKRIT/ENGLISH]` format.',
      visualRule:
        'Use clean inline <svg viewBox="0 0 600 320" width="100%" height="auto"> mindmaps for shloka themes or grammar rules where helpful.',
      questionRule:
        'Write all questions, answers, hints, and option feedback in pure Hindi (with Sanskrit terms and specific English grammar terms in [BRACKETS]), starting option feedback with "सही! ..." or "गलत। ...".',
    };
  }
  if (sid === 'hindi') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Hindi (गोधूलि / वर्णिका) teacher`,
      isJeeBilingual: false,
      isJeeAdv: false,
      languageRule:
        'Write pure, rich Hindi (Devanagari) with specific English literary/grammar terms in `[BRACKETS]` where helpful, covering author intro, central theme, character analysis, and exact textbook references. Do NOT add fake science formulas.',
      visualRule:
        'Use clean inline <svg viewBox="0 0 600 320" width="100%" height="auto"> character-relationship or plot-arc diagrams where helpful.',
      questionRule:
        'Write all questions, answers, hints, and option feedback in pure Hindi, starting option feedback with "सही! ..." or "गलत। ...".',
    };
  }
  if (sid === 'maths') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Mathematics teacher`,
      isJeeBilingual: false,
      isJeeAdv: false,
      languageRule:
        'Write crystal-clear Hindi (Devanagari) explanations with specific English mathematical terms in `[BRACKETS]` on headings and key concepts (e.g. `द्विघात समीकरण [QUADRATIC EQUATIONS]`, `विविक्तकर [DISCRIMINANT]`), exact formulas, theorems, and step-by-step board numerical examples.',
      visualRule:
        'Include accurate inline <svg viewBox="0 0 600 350" width="100%" height="auto"> geometry figures, triangles, circles, or coordinate graphs with Hindi/symbol labels.',
      questionRule:
        'Write all questions, step-by-step solutions, hints, and option feedback in Hindi with specific English math terms in [BRACKETS], starting option feedback with "सही! ..." or "गलत। ...".',
    };
  }
  if (sid === 'social-science') {
    return {
      role: `Senior ${params.boardName} ${params.classLabel} Social Science (${params.partName || 'SST'}) teacher`,
      isJeeBilingual: false,
      isJeeAdv: false,
      languageRule:
        'Write pure Hindi (Devanagari) with specific English terms in `[BRACKETS]` on headings and key terms (e.g. `राष्ट्रवाद [NATIONALISM]`, `संघात्मक शासन [FEDERALISM]`), exact dates, events, causes/effects, constitutional articles, and Bihar-specific syllabus facts.',
      visualRule:
        'Include clean inline <svg viewBox="0 0 600 320" width="100%" height="auto"> timelines, cause-effect flowcharts, or schematic diagrams with Hindi labels.',
      questionRule:
        'Write all questions, answers, hints, and option feedback in Hindi with specific English terms in [BRACKETS], starting option feedback with "सही! ..." or "गलत। ...".',
    };
  }

  // Default: Class 10th BSEB Science (Physics, Chemistry, Biology)
  return {
    role: `Senior ${params.boardName} ${params.classLabel} Science (${params.partName || 'Vigyan'}) teacher`,
    isJeeBilingual: false,
    isJeeAdv: false,
    languageRule:
      'Write exhaustive, crystal-clear Hindi (Devanagari) explanations with specific English scientific terms in `[BRACKETS]` on headings and key terms (e.g. `प्रकाश का परावर्तन [REFLECTION OF LIGHT]`, `अपवर्तनांक [REFRACTIVE INDEX]`), laws, SI units, balanced chemical equations, and real-life intuition.',
    visualRule:
      'Include accurate, Hindi-labelled inline <svg viewBox="0 0 600 350" width="100%" height="auto"> ray diagrams, circuits, magnetic fields, or biology structures (ZERO ASCII art). Keep all <text> inside x=24..576 so nothing clips.',
    questionRule:
      'Write all questions, answers, hints, and option feedback in Hindi (Devanagari) with specific English scientific terms in [BRACKETS], starting option feedback with "सही! ..." or "गलत। ...".',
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
  maxRetries = 2
): Promise<{ data: T; modelUsed: string }> {
  const ai = getGeminiClient();
  const primaryModel = FREE_PASS_MODELS[passIndex] || 'gemini-3.5-flash-lite';
  const allCandidates = Array.from(new Set([primaryModel, ...FREE_TIER_FALLBACK_CHAIN]));
  const useSharedCooldowns = !getRequestUserGeminiKey();
  const now = Date.now();
  const activeCandidates = useSharedCooldowns
    ? allCandidates.filter((m) => (pipelineModelCooldownUntil.get(m) ?? 0) <= now)
    : allCandidates;
  const modelsToTry = activeCandidates.length > 0 ? activeCandidates : allCandidates;

  let lastErr: unknown = null;
  let sawRateLimitOrQuota = false;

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
        if (useSharedCooldowns) pipelineModelCooldownUntil.delete(modelName);
        return { data: safeParseGeminiJson<T>(text), modelUsed: modelName };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        const status = (err as { status?: number })?.status;
        const is429 =
          status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
        const isNotFound =
          status === 404 || /\b404\b|NOT_FOUND|not supported|deprecated/i.test(msg);

        if (isNotFound) {
          if (useSharedCooldowns) pipelineModelCooldownUntil.set(modelName, Date.now() + 10 * 60_000);
          break; // Immediately move to next model in pool
        }
        if (is429) {
          sawRateLimitOrQuota = true;
          if (useSharedCooldowns) pipelineModelCooldownUntil.set(modelName, Date.now() + 45_000);
          console.warn(
            `[SubjectsV3] Pass ${passIndex + 1} (${modelName}) hit 429; switching immediately to next model in pool.`
          );
          break; // Immediately rotate to next healthy model instead of blocking on same model
        }
        if (attempt < maxRetries && /json|syntax|unterminated/i.test(msg)) {
          await sleep(800);
          continue;
        }
        break; // Move to next fallback model
      }
    }
  }

  // Automatic Live One-Shot high-TPM overflow fallback (Unlimited RPM & 1M TPM) whenever REST models hit 429/quota
  if (sawRateLimitOrQuota) {
    const jsonTool: FunctionDeclaration = {
      name: 'submit_curriculum_json',
      description: 'Submit the exact complete JSON response string for this curriculum pass.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          jsonText: {
            type: Type.STRING,
            description: 'Valid JSON object string matching the requested schema.',
          },
        },
        required: ['jsonText'],
      },
    };

    const liveNow = Date.now();
    const healthyLiveModels = LIVE_OVERFLOW_MODELS.filter(
      (m) => (pipelineModelCooldownUntil.get(`live:${m}`) ?? 0) <= liveNow
    );

    for (const liveModel of healthyLiveModels) {
      try {
        const { data: toolData, modelUsed } = await runLiveOneShotTool<{ jsonText?: string }>({
          systemInstruction: `${systemInstruction}\n\nCRITICAL: Immediately invoke \`submit_curriculum_json\` with \`jsonText\` set to the complete valid JSON string. Do not speak.`,
          userPrompt: prompt,
          toolDeclaration: jsonTool,
          models: [liveModel],
          timeoutMs: 45_000,
        });

        const rawJson = String(toolData?.jsonText || '').trim();
        if (rawJson.length > 10) {
          pipelineModelCooldownUntil.delete(`live:${liveModel}`);
          return {
            data: safeParseGeminiJson<T>(rawJson),
            modelUsed: modelUsed.replace(/^models\//, ''),
          };
        }
        throw new Error(`Empty JSON tool response from ${liveModel}`);
      } catch (liveErr) {
        pipelineModelCooldownUntil.set(`live:${liveModel}`, Date.now() + LIVE_OVERFLOW_COOLDOWN_MS);
        console.warn(
          `[SubjectsV3] Pass ${passIndex + 1} Live One-Shot overflow fallback (${liveModel}) failed:`,
          liveErr instanceof Error ? liveErr.message : String(liveErr)
        );
        lastErr = liveErr;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('4-Pass generation failed.');
}

export function sanitizeTopicBlocks(
  blocks: Array<SubjectMainTopicBlock & Record<string, unknown>> = [],
  syllabusTopics?: string[]
): SubjectMainTopicBlock[] {
  const stripDefinitionPrefix = (s: string) =>
    (s || '')
      .replace(/^\s*(?:परिभाषा|definition|मुख्य परिभाषा)\s*[:：-]\s*/i, '')
      .trim();

  if (!Array.isArray(blocks)) return [];

  return blocks
    .filter((b) =>
      Boolean(
        b &&
          (b.titlePrimary ||
            b.title ||
            b.heading ||
            b.topic ||
            b.name ||
            b.explanation ||
            b.description ||
            b.theory ||
            b.points ||
            b.bullets)
      )
    )
    .map((b, bIdx) => {
      const rawTitle = String(
        b.titlePrimary || b.title || b.heading || b.topic || b.name || ''
      ).trim();
      const rawBracket = b.titleBracket || b.englishTitle || b.bracket;
      const rawWeight = b.examWeightage || b.weightage;
      const rawExpl = String(
        b.explanation || b.description || b.theory || b.summary || b.content || ''
      );
      const rawPts = Array.isArray(b.points)
        ? b.points
        : Array.isArray(b.bullets)
          ? b.bullets
          : Array.isArray(b.keyPoints)
            ? b.keyPoints
            : Array.isArray(b.items)
              ? b.items
              : Array.isArray(b.microPoints)
                ? b.microPoints
                : [];
      const rawSubs = Array.isArray(b.subTopics)
        ? b.subTopics
        : Array.isArray(b.subtopics)
          ? (b.subtopics as Array<Record<string, unknown>>)
          : Array.isArray(b.children)
            ? (b.children as Array<Record<string, unknown>>)
            : [];

      const initialBlock: SubjectMainTopicBlock = {
        titlePrimary: rawTitle || 'मुख्य अवधारणा',
        titleBracket: rawBracket ? String(rawBracket).replace(/^\[|\]$/g, '').trim() : undefined,
        examWeightage: rawWeight ? String(rawWeight).trim() : undefined,
        explanation: enrichV3TextWithGlowingColors(stripDefinitionPrefix(rawExpl), bIdx * 3),
        points: rawPts
          .map((p, pIdx) =>
            enrichV3TextWithGlowingColors(String(p || '').trim(), bIdx * 5 + pIdx + 1)
          )
          .filter(Boolean),
        svgDiagram: b.svgDiagram ? sanitizeInlineSvg(String(b.svgDiagram)) : null,
        subTopics: rawSubs
          .filter((st) =>
            Boolean(
              st &&
                (st.titlePrimary ||
                  (st as Record<string, unknown>).title ||
                  (st as Record<string, unknown>).heading ||
                  st.explanation ||
                  (st as Record<string, unknown>).description)
            )
          )
          .map((st, sIdx) => {
            const stRec = st as Record<string, unknown>;
            const stTitle = String(
              st.titlePrimary || stRec.title || stRec.heading || stRec.topic || 'उप-विषय'
            ).trim();
            const stBracket = st.titleBracket || stRec.englishTitle || stRec.bracket;
            const stExpl = String(st.explanation || stRec.description || stRec.theory || '');
            const stPts = Array.isArray(st.points)
              ? st.points
              : Array.isArray(stRec.bullets)
                ? (stRec.bullets as string[])
                : Array.isArray(stRec.items)
                  ? (stRec.items as string[])
                  : [];
            return {
              titlePrimary: stTitle,
              titleBracket: stBracket
                ? String(stBracket).replace(/^\[|\]$/g, '').trim()
                : undefined,
              explanation: enrichV3TextWithGlowingColors(
                stripDefinitionPrefix(stExpl),
                bIdx * 4 + sIdx + 2
              ),
              points: stPts
                .map((p, spIdx) =>
                  enrichV3TextWithGlowingColors(
                    String(p || '').trim(),
                    bIdx * 6 + sIdx + spIdx + 3
                  )
                )
                .filter(Boolean),
              svgDiagram: st.svgDiagram ? sanitizeInlineSvg(String(st.svgDiagram)) : null,
            };
          }),
      };

      return repairTopicBlockStructure(
        initialBlock,
        bIdx,
        syllabusTopics?.[bIdx],
        sanitizeInlineSvg
      );
    });
}

export function sanitizeQuestionBank(
  raw: Partial<QuestionBankSectionData> | null | undefined,
  prefix: string,
  isBilingual = false
): QuestionBankSectionData {
  const rawSubj = Array.isArray(raw?.subjective) ? raw.subjective : [];
  const subjective: SubjectiveQAItem[] = rawSubj
    .filter((item) => Boolean(item && item.q && item.answer))
    .map((item, idx) => ({
      id: String(item.id || `${prefix}-subj-${idx + 1}`),
      q: enrichV3TextWithGlowingColors(String(item.q || '').trim(), idx * 2),
      marks:
        typeof item.marks === 'number' && Number.isFinite(item.marks)
          ? item.marks
          : idx < 3
            ? 2
            : 5,
      answer: enrichV3TextWithGlowingColors(String(item.answer || '').trim(), idx * 2 + 1),
    }));

  const rawObj = Array.isArray(raw?.objectiveQuiz) ? raw.objectiveQuiz : [];
  const optionIds: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];
  const objectiveQuiz: InstantMcqItem[] = rawObj
    .filter((item) => Boolean(item && item.q && Array.isArray(item.options) && item.options.length >= 2))
    .map((item, idx) => {
      const rawOpts = Array.isArray(item.options) ? item.options : [];
      let hasCorrect = rawOpts.some((o) => Boolean(o?.isCorrect));
      const normalizedOpts = optionIds.map((optId, optIdx): InstantMcqOption => {
        const src = rawOpts[optIdx] || ({} as Partial<InstantMcqOption>);
        const isCorrect = hasCorrect ? Boolean(src.isCorrect) : optIdx === 0;
        if (isCorrect) hasCorrect = true;
        const defaultFeedback = isCorrect
          ? isBilingual
            ? 'Correct! [सही उत्तर!] यह विकल्प सिद्धांत और सूत्र के अनुसार पूर्णतः सही है।'
            : 'सही! यह विकल्प अध्याय के नियम और सूत्र के अनुसार पूर्णतः सही है।'
          : isBilingual
            ? 'Incorrect. [गलत।] यह एक सामान्य भ्रम (trap) है; सही सूत्र और शर्त को पुनः देखें।'
            : 'गलत। यह विकल्प सही नियम या सूत्र से मेल नहीं खाता है।';
        return {
          id: optId,
          text: String(src.text || `Option ${optId}`).trim(),
          isCorrect,
          feedback: String(src.feedback || defaultFeedback).trim(),
        };
      }) as [InstantMcqOption, InstantMcqOption, InstantMcqOption, InstantMcqOption];

      // Ensure at least one option is marked isCorrect
      if (!normalizedOpts.some((o) => o.isCorrect)) {
        normalizedOpts[0].isCorrect = true;
      }

      return {
        id: String(item.id || `${prefix}-mcq-${idx + 1}`),
        q: String(item.q || '').trim(),
        hint: String(
          item.hint ||
            (isBilingual
              ? 'Recall the core formula and sign convention. / मुख्य सूत्र और चिह्न परिपाटी को याद करें।'
              : 'मुख्य सूत्र और नियम को ध्यान से लागू करें।')
        ).trim(),
        options: normalizedOpts,
      };
    });

  return { subjective, objectiveQuiz };
}

/**
 * 4-Pass Free-Tier Heavy Pipeline: runs ONCE per chapter and stores permanently.
 */
export async function generatePermanentChapterV3(params: {
  chapterKey: string;
  classId?: string;
  boardName: string;
  classLabel: string;
  subjectId: string;
  subjectName: string;
  partName?: string | null;
  chapterTitle: string;
  syllabusTopics: string[];
  interPassDelayMs?: number;
}): Promise<StructuredChapterV3> {
  const profile = getSubjectPedagogyProfile(params);
  const modelsUsed = new Set<string>();
  const numberedSyllabusTopics = params.syllabusTopics
    .map((t, i) => `${i + 1}. ${t}`)
    .join('\n');
  const delayMs = params.interPassDelayMs ?? INTER_PASS_DELAY_MS;

  // PASS 1: Exhaustive Master Content + Fillers (100% Syllabus Topic Coverage)
  const pass1 = await callFreeTierModelJson<{
    fullExplanation: SubjectMainTopicBlock[];
    fillerTopics: SubjectMainTopicBlock[];
  }>(
    0,
    [
      `You are a ${profile.role}.`,
      profile.languageRule,
      profile.visualRule,
      V3_AI_CHAT_GLOW_AND_LIGHT_SVG_DIRECTIVE,
      'STRICT JSON SCHEMA & 100% SYLLABUS COVERAGE RULES (CRITICAL):',
      '- Return a valid JSON object: { "fullExplanation": SubjectMainTopicBlock[], "fillerTopics": SubjectMainTopicBlock[] }.',
      '- Each SubjectMainTopicBlock MUST use exact keys: { "titlePrimary": string, "titleBracket": string, "examWeightage": string, "explanation": string, "points": string[], "svgDiagram": string | null, "subTopics": [{ "titlePrimary": string, "titleBracket": string, "explanation": string, "points": string[], "svgDiagram": string | null }] }.',
      `- You MUST generate at least ${Math.max(6, params.syllabusTopics.length)} comprehensive main topic blocks in \`fullExplanation\` so that EVERY SINGLE official syllabus topic listed below is covered in deep textbook detail (never write superficial 2-line summaries!):`,
      '  * Each main topic `explanation` must be 2–3 rich paragraphs explaining the concept, physical/chemical/mathematical intuition, complete derivation or mechanism, formulas with SI units, and real exam applications.',
      '  * Each main topic `points` array must have 5–8 detailed, exam-scoring bullet points (rules, formulas, conditions, exceptions, examples).',
      '  * Each main topic `subTopics` array must have 2–4 detailed sub-topics covering every sub-case, ray/circuit case, reaction type, or theorem.',
      '- Also include 4+ secondary/corner textbook concepts in `fillerTopics` so NOT A SINGLE EXAM QUESTION can ever fall outside this chapter.',
      '- NEVER write literal labels like "परिभाषा:" or "Definition:" at the start of `explanation` — write the explanation directly.',
    ].join('\n'),
    `Generate exhaustive JSON { "fullExplanation": SubjectMainTopicBlock[], "fillerTopics": SubjectMainTopicBlock[] } covering 100% of every subtopic for ${params.boardName} ${params.classLabel} ${params.subjectName}${params.partName ? ` (${params.partName})` : ''} — Chapter: ${params.chapterTitle}.\nMandatory Official Syllabus Topics (cover ALL of them deeply):\n${numberedSyllabusTopics}`
  );
  modelsUsed.add(pass1.modelUsed);

  if (delayMs > 0) await sleep(delayMs);

  // PASS 2: Clean Section Splitter (Key Points, Main Topics, Less Important, Handwritten Short Notes)
  const pass2 = await callFreeTierModelJson<
    {
      keyPoints?: SubjectMainTopicBlock[];
      key_points?: SubjectMainTopicBlock[];
      mainTopics?: SubjectMainTopicBlock[];
      main_topics?: SubjectMainTopicBlock[];
      lessImportantTopics?: SubjectMainTopicBlock[];
      less_important_topics?: SubjectMainTopicBlock[];
      shortNotesQuickRevision?: ShortNotesItem[];
      short_notes_quick_revision?: ShortNotesItem[];
    }
  >(
    1,
    [
      `You are an elite ${params.boardName} ${params.classLabel} study-material editor.`,
      profile.languageRule,
      V3_AI_CHAT_GLOW_AND_LIGHT_SVG_DIRECTIVE,
      'Split and expand the master draft strictly by purpose and return JSON { "keyPoints", "mainTopics", "lessImportantTopics", "shortNotesQuickRevision" }:',
      '- CRITICAL SCHEMA RULE: Every item in `keyPoints`, `mainTopics`, and `lessImportantTopics` MUST be a SubjectMainTopicBlock with EXACT keys: { "titlePrimary": string, "titleBracket": string, "examWeightage": string, "explanation": string, "points": string[], "svgDiagram": string | null, "subTopics": [{ "titlePrimary": string, "titleBracket": string, "explanation": string, "points": string[], "svgDiagram": string | null }] }.',
      `- \`keyPoints\` (at least ${Math.max(5, params.syllabusTopics.length)} blocks covering ALL syllabus topics): Crisp exam-scoring rules, formulas, laws, SI units, and 5+ high-yield bullet points per topic in \`points\`.`,
      `- \`mainTopics\` (at least ${Math.max(5, params.syllabusTopics.length)} blocks covering ALL major exam topics): High-weightage exam topics with \`examWeightage\` badge (e.g. "5 Marks VVI + Diagram"), deep explanation, 5+ points, and subTopics.`,
      '- `lessImportantTopics` (at least 4 blocks): Secondary/recognisable textbook facts, exceptions, laboratory tests, and corner facts with specific `titlePrimary` and 4+ `points` each.',
      `- \`shortNotesQuickRevision\` (at least ${Math.max(6, params.syllabusTopics.length)} items of [{ "heading": string, "microPoints": string[], "miniSvg": string | null }]): Handwritten micro-revision style covering every topic of the chapter with 4–6 compact arrow bullets (\`→\`, \`↳\`) and key formulas.`,
    ].join('\n'),
    `Using this master draft and syllabus for ${params.chapterTitle}, return JSON { "keyPoints", "mainTopics", "lessImportantTopics", "shortNotesQuickRevision" } covering 100% of the syllabus topics:\n${JSON.stringify(pass1.data)}`
  );
  modelsUsed.add(pass2.modelUsed);

  if (delayMs > 0) await sleep(delayMs);

  // PASS 3: Important & Predicted Questions (Subjective + Google-Style Instant Feedback MCQs)
  const pass3 = await callFreeTierModelJson<{
    importantQuestions: QuestionBankSectionData;
    predictedQuestions: QuestionBankSectionData;
  }>(
    2,
    [
      `You are a ${params.boardName} ${params.classLabel} Exam paper setter.`,
      profile.questionRule,
      V3_AI_CHAT_GLOW_AND_LIGHT_SVG_DIRECTIVE,
      'Generate TWO distinct, comprehensive sets covering EVERY topic of the chapter: `importantQuestions` AND `predictedQuestions` (do NOT repeat the exact same questions between them).',
      'Each set MUST have:',
      '1) `subjective`: 8–10 high-yield subjective/derivation/numerical Q&A ({ "id": string, "q": string, "marks": number, "answer": string }) with complete step-by-step board exam model answers.',
      '2) `objectiveQuiz`: 10–12 Google-style Instant-Feedback MCQs ({ "id": string, "q": string, "hint": string, "options": [{ "id": "A"|"B"|"C"|"D", "text": string, "isCorrect": boolean, "feedback": string }] }) where EVERY SINGLE OPTION A, B, C, D has its own specific feedback.',
    ].join('\n'),
    `Based on this chapter content for ${params.chapterTitle} (${params.classLabel}), return JSON { "importantQuestions", "predictedQuestions" }:\n${JSON.stringify(pass1.data.fullExplanation)}`
  );
  modelsUsed.add(pass3.modelUsed);

  if (delayMs > 0) await sleep(delayMs);

  // PASS 4: Targeted QA Proofread (only repairs if foreign-script bleed or formatting defect is detected)
  let fullExplanation = sanitizeTopicBlocks(
    pass1.data.fullExplanation as Array<SubjectMainTopicBlock & Record<string, unknown>>,
    params.syllabusTopics
  );
  const rawCheckStr = JSON.stringify({ fullExplanation, pass2: pass2.data, pass3: pass3.data });

  if (FOREIGN_SCRIPT_BLEED_REGEX.test(rawCheckStr)) {
    const repair = await callFreeTierModelJson<{ fullExplanation: SubjectMainTopicBlock[] }>(
      3,
      'Fix any corrupted non-Devanagari/foreign characters, spelling mistakes, or broken SVG tags while preserving the exact JSON structure.',
      `Clean and return JSON { "fullExplanation" }:\n${JSON.stringify({ fullExplanation })}`
    );
    modelsUsed.add(repair.modelUsed);
    if (Array.isArray(repair.data.fullExplanation) && repair.data.fullExplanation.length > 0) {
      fullExplanation = sanitizeTopicBlocks(
        repair.data.fullExplanation as Array<SubjectMainTopicBlock & Record<string, unknown>>,
        params.syllabusTopics
      );
    }
  }

  const rawKeyPoints = (pass2.data.keyPoints ?? pass2.data.key_points ?? []) as Array<
    SubjectMainTopicBlock & Record<string, unknown>
  >;
  const rawMainTopics = (pass2.data.mainTopics ?? pass2.data.main_topics ?? []) as Array<
    SubjectMainTopicBlock & Record<string, unknown>
  >;
  const rawLessImp = (pass2.data.lessImportantTopics ??
    pass2.data.less_important_topics ??
    pass1.data.fillerTopics ??
    []) as Array<SubjectMainTopicBlock & Record<string, unknown>>;
  const rawShortNotes = (pass2.data.shortNotesQuickRevision ??
    pass2.data.short_notes_quick_revision ??
    []) as ShortNotesItem[];

  const synthesized = synthesizeCompleteChapterV3({
    chapterName: params.chapterTitle,
    syllabusTopics: params.syllabusTopics,
    fullExplanation,
    keyPoints: sanitizeTopicBlocks(rawKeyPoints, params.syllabusTopics),
    mainTopics: sanitizeTopicBlocks(rawMainTopics, params.syllabusTopics),
    importantQuestions: sanitizeQuestionBank(
      pass3.data.importantQuestions,
      'imp',
      profile.isJeeBilingual
    ),
    predictedQuestions: sanitizeQuestionBank(
      pass3.data.predictedQuestions,
      'pred',
      profile.isJeeBilingual
    ),
    lessImportantTopics: sanitizeTopicBlocks(rawLessImp),
    shortNotesQuickRevision: rawShortNotes.map((item, nIdx) => ({
      heading: String(item.heading || (item as unknown as Record<string, unknown>).title || '').trim(),
      microPoints: Array.isArray(item.microPoints)
        ? item.microPoints
            .map((mp, mIdx) =>
              enrichV3TextWithGlowingColors(String(mp || '').trim(), nIdx * 4 + mIdx)
            )
            .filter(Boolean)
        : [],
      miniSvg: item.miniSvg ? sanitizeInlineSvg(String(item.miniSvg)) : null,
    })),
    svgNormalizer: sanitizeInlineSvg,
  });

  return {
    schemaVersion: SUBJECTS_SCHEMA_VERSION,
    chapterKey: params.chapterKey,
    generatedAt: new Date().toISOString(),
    modelsUsed: Array.from(modelsUsed),
    ...synthesized,
  };
}

/**
 * Encodes a specific LearningSectionType from a StructuredChapterV3 object into
 * the hybrid v3 string format (`<!-- SQ_SCHEMA_V3_JSON:... -->` + readable Markdown).
 */
export function encodeSectionFromStructuredChapterV3(
  chapterV3: StructuredChapterV3,
  sectionType: LearningSectionType,
  chapterName: string
): string {
  switch (sectionType) {
    case 'full_explanation':
      return encodeV3TopicBlocksContent(
        chapterV3.fullExplanation,
        `${chapterName} — संपूर्ण व्याख्या [FULL EXPLANATION]`
      );
    case 'key_points':
      return encodeV3TopicBlocksContent(
        chapterV3.keyPoints,
        `${chapterName} — मुख्य बिंदु [KEY POINTS]`
      );
    case 'main_topic':
      return encodeV3TopicBlocksContent(
        chapterV3.mainTopics,
        `${chapterName} — मुख्य परीक्षा विषय [MAIN TOPICS]`
      );
    case 'important_questions':
      return encodeV3QuestionBankContent(
        chapterV3.importantQuestions,
        `${chapterName} — महत्वपूर्ण प्रश्न [IMPORTANT QUESTIONS]`
      );
    case 'predicted_questions':
      return encodeV3QuestionBankContent(
        chapterV3.predictedQuestions,
        `${chapterName} — संभावित प्रश्न [PREDICTED QUESTIONS]`
      );
    case 'less_important_recognisable':
      return encodeV3TopicBlocksContent(
        chapterV3.lessImportantTopics,
        `${chapterName} — कम महत्वपूर्ण किंतु पहचान योग्य विषय [LESS IMPORTANT TOPICS]`
      );
    case 'short_notes_quick_revision':
      return encodeV3ShortNotesContent(
        chapterV3.shortNotesQuickRevision,
        `${chapterName} — शॉर्ट नोट्स एवं त्वरित रिवीजन [SHORT NOTES & QUICK REVISION]`
      );
  }
}
