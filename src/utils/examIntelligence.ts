/**
 * Pure, deterministic Exam Intelligence & Legal Web Grounding Classifier.
 * Decides when Gemini should activate official Google Search / URL Context grounding,
 * detects Board Model / Exam Prediction / PYQ intent, extracts verified web source links
 * from Gemini groundingMetadata (preventing hallucinated/fake URLs), and rotates
 * prediction variation lenses so repeated quizzes never print identical questions.
 */

export type QuizExamMode = 'normal' | 'board_prediction' | 'pyq_official';

export interface VerifiedWebSource {
  title: string;
  url: string;
}

export interface WebAndExamIntent {
  needsWebSearch: boolean;
  hasDirectUrl: boolean;
  examMode: QuizExamMode;
  detectedBoard: string | null;
  asksForLinks: boolean;
}

const BOARD_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(bihar\s*board|bseb|bihar\s*matric|bihar\s*inter)\b|बिहार\s*बोर्ड/i, label: 'Bihar Board (BSEB)' },
  { pattern: /\b(cbse|central\s*board)\b|सीबीएसई/i, label: 'CBSE' },
  { pattern: /\b(up\s*board|upmsp)\b|यूपी\s*बोर्ड/i, label: 'UP Board (UPMSP)' },
  { pattern: /\b(icse|isc|cisce)\b/i, label: 'ICSE / ISC' },
  { pattern: /\b(mp\s*board|mpbse)\b/i, label: 'MP Board (MPBSE)' },
  { pattern: /\b(rbse|rajasthan\s*board)\b/i, label: 'Rajasthan Board (RBSE)' },
  { pattern: /\b(jac\s*board|jharkhand\s*board)\b/i, label: 'Jharkhand Board (JAC)' },
  { pattern: /\b(maharashtra\s*board|msbshse|hsc|ssc\s*maharashtra)\b/i, label: 'Maharashtra Board' },
  { pattern: /\b(neet|nta\s*neet)\b/i, label: 'NEET (NTA)' },
  { pattern: /\b(jee\s*main|jee\s*advanced|jee|iit)\b/i, label: 'JEE (NTA)' },
  { pattern: /\b(ssc\s*cgl|ssc\s*chsl|ssc\s*gd|railway|rrb|upsc|bpsc|cuet)\b/i, label: 'Competitive Exam' },
];

const PREDICTION_REGEX =
  /\b(predict|prediction|predicted|guess\s*paper|vvi|most\s*important|board\s*model|model\s*paper|model\s*set|probable|expected\s*question|important\s*for\s*(board|exam)|exam\s*me\s*aane\s*wala|viral\s*question|sure\s*shot|high\s*yield)\b|अनुमानित|संभावित|मॉडल\s*पेपर|गेस\s*पेपर|परीक्षा\s*में\s*आने/i;

const PYQ_REGEX =
  /\b(previous\s*year|pyq|pyqs|past\s*year|past\s*paper|official\s*sample\s*paper|sample\s*paper|last\s*\d+\s*years?|pichle\s*saal|गत\s*वर्ष|पिछले\s*साल|सैंपल\s*पेपर|आधिकारिक\s*पेपर)\b/i;

const WEB_LINK_OR_LIVE_INFO_REGEX =
  /\b(link|links|url|website|official\s*site|download|pdf|internet|google|search|latest|recent|current|news|date\s*sheet|time\s*table|exam\s*date|result|admit\s*card|syllabus\s*202\d|2024|2025|2026|2027|notification|kahan\s*milega|वेबसाइट|लिंक|डाउनलोड|ताजा|नया)\b/i;

const DIRECT_URL_REGEX = /https?:\/\/[^\s<>"'`]+/i;

export function detectBoardName(text: string): string | null {
  const cleaned = (text || '').trim();
  if (!cleaned) return null;
  for (const entry of BOARD_PATTERNS) {
    if (entry.pattern.test(cleaned)) {
      return entry.label;
    }
  }
  return null;
}

export function detectWebAndExamIntent(rawText: string): WebAndExamIntent {
  const text = (rawText || '').trim();
  const detectedBoard = detectBoardName(text);
  const hasDirectUrl = DIRECT_URL_REGEX.test(text);
  const isPrediction = PREDICTION_REGEX.test(text);
  const isPyq = PYQ_REGEX.test(text);
  const asksForLinks = /\b(link|links|url|website|official\s*site|pdf|download|लिंक|वेबसाइट)\b/i.test(text);
  const needsLiveWeb =
    hasDirectUrl ||
    isPyq ||
    isPrediction ||
    Boolean(detectedBoard && (isPyq || isPrediction || WEB_LINK_OR_LIVE_INFO_REGEX.test(text))) ||
    WEB_LINK_OR_LIVE_INFO_REGEX.test(text);

  let examMode: QuizExamMode = 'normal';
  if (isPrediction) {
    examMode = 'board_prediction';
  } else if (isPyq) {
    examMode = 'pyq_official';
  } else if (detectedBoard && /\b(board|model|exam|paper|set)\b/i.test(text)) {
    examMode = 'board_prediction';
  }

  return {
    needsWebSearch: needsLiveWeb,
    hasDirectUrl,
    examMode,
    detectedBoard,
    asksForLinks,
  };
}

/**
 * Extracts clean, safe, deduplicated https:// web sources returned directly by
 * Gemini's Google Search groundingMetadata.groundingChunks (never fabricated).
 */
export function extractVerifiedWebSourcesFromResponse(response: unknown): VerifiedWebSource[] {
  if (!response || typeof response !== 'object') return [];
  const candidates = (response as { candidates?: unknown[] }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const first = candidates[0] as {
    groundingMetadata?: {
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string };
      }>;
    };
  };
  const chunks = first?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seenUrls = new Set<string>();
  const sources: VerifiedWebSource[] = [];

  for (const chunk of chunks) {
    const uri = typeof chunk?.web?.uri === 'string' ? chunk.web.uri.trim() : '';
    if (!uri) continue;
    try {
      const parsed = new URL(uri);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const key = parsed.toString();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);

      const rawTitle = typeof chunk?.web?.title === 'string' ? chunk.web.title.trim() : '';
      const fallbackTitle = parsed.hostname.replace(/^www\./, '');
      sources.push({
        title: (rawTitle || fallbackTitle).slice(0, 90),
        url: key,
      });
      if (sources.length >= 6) break;
    } catch {
      // Skip malformed URLs
    }
  }

  return sources;
}

const PREDICTION_ANGLES = [
  'Blueprint Focus A: High-frequency 5-year board repeat concepts, core definitions, standard SI units, and direct textbook laws.',
  'Blueprint Focus B: Application, numerical/formula-based questions, chemical reactions/equations, and assertion-reason traps frequently tested in official sample papers.',
  'Blueprint Focus C: Diagram-based facts, named scientists/authors/dates, exceptions, comparisons, and tricky distractors from recent board model sets.',
  'Blueprint Focus D: Deep conceptual twists from NCERT / State Board back-exercises and boxed highlight points that examiners rotate into new papers.',
];

/**
 * Picks a rotating prediction lens based on timestamp + already-asked question count
 * so consecutive quizzes on the same chapter/board cover fresh VVI angles instead of repeating.
 */
export function pickPredictionVariationAngle(avoidCount: number, seedMs = Date.now()): string {
  const idx = Math.abs(Math.floor(avoidCount / 3) + Math.floor(seedMs / 1000)) % PREDICTION_ANGLES.length;
  return PREDICTION_ANGLES[idx];
}

/**
 * Formats a compact avoid-list directive so AI strictly skips previously generated questions.
 */
export function buildAntiRepetitionBlock(avoidQuestions?: string[]): string {
  if (!Array.isArray(avoidQuestions) || avoidQuestions.length === 0) return '';
  const cleaned = avoidQuestions
    .map((q) => String(q ?? '').replace(/\s+/g, ' ').trim())
    .filter((q) => q.length >= 12)
    .slice(0, 60);
  if (cleaned.length === 0) return '';

  return [
    'STRICT ANTI-REPETITION RULE (CRITICAL): The student has ALREADY practiced these questions below. Do NOT repeat, translate, or slightly reword ANY of them — generate 100% FRESH, distinct, high-probability questions covering different subtopics/formulas/facts:',
    ...cleaned.map((q, i) => `${i + 1}. ${q.slice(0, 140)}`),
  ].join('\n');
}
