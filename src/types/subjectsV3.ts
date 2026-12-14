export const SUBJECTS_SCHEMA_VERSION = 3;

export interface SubjectSubTopicBlock {
  titlePrimary: string;   // e.g. "फोटोन" (or bilingual/English title)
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
  marks?: number; // 2, 3, 4, or 5
  answer: string;
}

export interface InstantMcqOption {
  id: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
  feedback: string; // e.g. "सही! ..." or "गलत। ..." (or bilingual for JEE)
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

export type DecodedV3SectionPayload =
  | {
      schemaVersion: 3;
      kind: 'topic_blocks';
      blocks: SubjectMainTopicBlock[];
    }
  | {
      schemaVersion: 3;
      kind: 'question_bank';
      bank: QuestionBankSectionData;
    }
  | {
      schemaVersion: 3;
      kind: 'short_notes';
      notes: ShortNotesItem[];
    };

export const SQ_V3_COMMENT_START = '<!-- SQ_SCHEMA_V3_JSON:';
export const SQ_V3_COMMENT_END = ':SQ_SCHEMA_V3_END -->';

export function isV3SectionContent(content: string | null | undefined): boolean {
  if (typeof content !== 'string') return false;
  return content.includes(SQ_V3_COMMENT_START) && content.includes(SQ_V3_COMMENT_END);
}

export function isV3SectionRecord(
  rec: { id?: string; content?: string; version?: number } | null | undefined
): boolean {
  if (!rec || typeof rec.id !== 'string' || typeof rec.content !== 'string') return false;
  if (!rec.id.startsWith('v3__')) return false;
  return isV3SectionContent(rec.content);
}

/**
 * Checks whether a section's stored content actually contains real educational material
 * rather than an empty 130-byte V3 skeleton (`subjective: []`, `objectiveQuiz: []`, etc.).
 */
export function isMeaningfulV3SectionContent(content: string | null | undefined): boolean {
  if (typeof content !== 'string') return false;
  const trimmed = content.trim();
  if (trimmed.length < 40) return false;
  if (!isV3SectionContent(trimmed)) {
    return trimmed.length >= 40;
  }
  const decoded = decodeV3SectionPayload(trimmed);
  if (decoded) {
    if (decoded.kind === 'question_bank') {
      const subjCount = Array.isArray(decoded.bank?.subjective)
        ? decoded.bank.subjective.length
        : 0;
      const objCount = Array.isArray(decoded.bank?.objectiveQuiz)
        ? decoded.bank.objectiveQuiz.length
        : 0;
      return subjCount > 0 || objCount > 0;
    }
    if (decoded.kind === 'topic_blocks') {
      return Array.isArray(decoded.blocks) && decoded.blocks.length > 0;
    }
    if (decoded.kind === 'short_notes') {
      return Array.isArray(decoded.notes) && decoded.notes.length > 0;
    }
    return false;
  }
  const startIdx = trimmed.indexOf(SQ_V3_COMMENT_START);
  const endIdx = trimmed.indexOf(SQ_V3_COMMENT_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    try {
      const parsed = JSON.parse(
        trimmed.slice(startIdx + SQ_V3_COMMENT_START.length, endIdx).trim()
      ) as Record<string, unknown>;
      if (Array.isArray(parsed.blocks)) return parsed.blocks.length > 0;
      if (typeof parsed.gz === 'string' && parsed.gz.length > 0) return true;
    } catch {
      return false;
    }
    return false;
  }
  return false;
}

export function stripV3MetadataComment(content: string | null | undefined): string {
  if (typeof content !== 'string') return '';
  const startIdx = content.indexOf(SQ_V3_COMMENT_START);
  const endIdx = content.indexOf(SQ_V3_COMMENT_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = content.slice(0, startIdx).trim();
    const after = content.slice(endIdx + SQ_V3_COMMENT_END.length).trim();
    return [before, after].filter(Boolean).join('\n\n').trim();
  }
  return content.trim();
}

export function decodeV3SectionPayload(
  content: string | null | undefined
): DecodedV3SectionPayload | null {
  if (typeof content !== 'string') return null;
  const startIdx = content.indexOf(SQ_V3_COMMENT_START);
  const endIdx = content.indexOf(SQ_V3_COMMENT_END);
  if (startIdx < 0 || endIdx <= startIdx) return null;
  const rawJson = content.slice(startIdx + SQ_V3_COMMENT_START.length, endIdx).trim();
  try {
    const parsed = JSON.parse(rawJson) as DecodedV3SectionPayload;
    if (parsed && parsed.schemaVersion === 3 && typeof parsed.kind === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatTopicBlocksToMarkdown(
  blocks: SubjectMainTopicBlock[],
  sectionHeading?: string
): string {
  const lines: string[] = [];
  if (sectionHeading) {
    lines.push(`# ${sectionHeading}`, '');
  }
  for (const block of blocks) {
    const bracket = block.titleBracket ? ` [${block.titleBracket}]` : '';
    const weight = block.examWeightage ? ` — (${block.examWeightage})` : '';
    lines.push(`## ${block.titlePrimary}${bracket}${weight}`);
    if (block.explanation) {
      lines.push(block.explanation);
    }
    if (Array.isArray(block.points) && block.points.length > 0) {
      for (const pt of block.points) {
        lines.push(`- ${pt.replace(/^[•\-*]\s*/, '')}`);
      }
    }
    if (block.svgDiagram) {
      lines.push('', block.svgDiagram, '');
    }
    if (Array.isArray(block.subTopics) && block.subTopics.length > 0) {
      for (const st of block.subTopics) {
        const stBracket = st.titleBracket ? ` [${st.titleBracket}]` : '';
        lines.push(`### ${st.titlePrimary}${stBracket}`);
        if (st.explanation) {
          lines.push(st.explanation);
        }
        if (Array.isArray(st.points) && st.points.length > 0) {
          for (const pt of st.points) {
            lines.push(`- ${pt.replace(/^[•\-*]\s*/, '')}`);
          }
        }
        if (st.svgDiagram) {
          lines.push('', st.svgDiagram, '');
        }
      }
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export function formatQuestionBankToMarkdown(
  bank: QuestionBankSectionData,
  sectionHeading?: string
): string {
  const lines: string[] = [];
  if (sectionHeading) {
    lines.push(`# ${sectionHeading}`, '');
  }
  lines.push('## Subjective Questions (दीर्घ एवं लघु उत्तरीय प्रश्न)', '');
  (bank.subjective ?? []).forEach((item, idx) => {
    const marksBadge = item.marks ? ` [${item.marks} Marks]` : '';
    lines.push(`### Q${idx + 1}. ${item.q}${marksBadge}`);
    lines.push(`**Answer / उत्तर:** ${item.answer}`, '');
  });

  lines.push('## Objective Instant Quiz (वस्तुनिष्ठ प्रश्न)', '');
  (bank.objectiveQuiz ?? []).forEach((q, idx) => {
    lines.push(`### ${idx + 1}. ${q.q}`);
    for (const opt of q.options ?? []) {
      lines.push(`- (${opt.id}) ${opt.text}`);
    }
    const correctOpt = (q.options ?? []).find((o) => o.isCorrect);
    if (correctOpt) {
      lines.push(`**Correct:** (${correctOpt.id}) — ${correctOpt.feedback}`);
    }
    lines.push('');
  });

  return lines.join('\n').trim();
}

export function formatShortNotesToMarkdown(
  notes: ShortNotesItem[],
  sectionHeading?: string
): string {
  const lines: string[] = [];
  if (sectionHeading) {
    lines.push(`# ${sectionHeading}`, '');
  }
  for (const item of notes) {
    lines.push(`## ${item.heading}`);
    for (const mp of item.microPoints ?? []) {
      lines.push(`- ${mp.replace(/^[•\-*]\s*/, '')}`);
    }
    if (item.miniSvg) {
      lines.push('', item.miniSvg, '');
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export function encodeV3TopicBlocksContent(
  blocks: SubjectMainTopicBlock[],
  sectionHeading?: string
): string {
  const payload: DecodedV3SectionPayload = {
    schemaVersion: 3,
    kind: 'topic_blocks',
    blocks,
  };
  const md = formatTopicBlocksToMarkdown(blocks, sectionHeading);
  return `${SQ_V3_COMMENT_START}${JSON.stringify(payload)}${SQ_V3_COMMENT_END}\n\n${md}`;
}

export function encodeV3QuestionBankContent(
  bank: QuestionBankSectionData,
  sectionHeading?: string
): string {
  const payload: DecodedV3SectionPayload = {
    schemaVersion: 3,
    kind: 'question_bank',
    bank,
  };
  const md = formatQuestionBankToMarkdown(bank, sectionHeading);
  return `${SQ_V3_COMMENT_START}${JSON.stringify(payload)}${SQ_V3_COMMENT_END}\n\n${md}`;
}

export function encodeV3ShortNotesContent(
  notes: ShortNotesItem[],
  sectionHeading?: string
): string {
  const payload: DecodedV3SectionPayload = {
    schemaVersion: 3,
    kind: 'short_notes',
    notes,
  };
  const md = formatShortNotesToMarkdown(notes, sectionHeading);
  return `${SQ_V3_COMMENT_START}${JSON.stringify(payload)}${SQ_V3_COMMENT_END}\n\n${md}`;
}

const V3_GLOW_PALETTE_CYCLE = [
  'glow-cyan',
  'glow-gold',
  'glow-green',
  'glow-purple',
  'glow-pink',
  'glow-orange',
  'glow-blue',
  'glow-neon',
  'cyan',
  'gold',
  'green',
  'purple',
  'pink',
  'orange',
  'blue',
] as const;

export function normalizeV3ColorKey(rawKey: string): string {
  const k = (rawKey || '').trim().toLowerCase().replace(/_/g, '-');
  const ALIASES: Record<string, string> = {
    glowcyan: 'glow-cyan',
    'glow-cyan': 'glow-cyan',
    glowsky: 'glow-blue',
    'glow-sky': 'glow-blue',
    glowteal: 'glow-cyan',
    'glow-teal': 'glow-cyan',
    glowgold: 'glow-gold',
    'glow-gold': 'glow-gold',
    glowyellow: 'glow-gold',
    'glow-yellow': 'glow-gold',
    glowamber: 'glow-orange',
    'glow-amber': 'glow-orange',
    glowgreen: 'glow-green',
    'glow-green': 'glow-green',
    glowemerald: 'glow-green',
    'glow-emerald': 'glow-green',
    glowpurple: 'glow-purple',
    'glow-purple': 'glow-purple',
    glowfuchsia: 'glow-purple',
    'glow-fuchsia': 'glow-purple',
    glowviolet: 'glow-purple',
    'glow-violet': 'glow-purple',
    glowindigo: 'glow-blue',
    'glow-indigo': 'glow-blue',
    glowpink: 'glow-pink',
    'glow-pink': 'glow-pink',
    glowrose: 'glow-pink',
    'glow-rose': 'glow-pink',
    gloworange: 'glow-orange',
    'glow-orange': 'glow-orange',
    glowblue: 'glow-blue',
    'glow-blue': 'glow-blue',
    glowred: 'glow-red',
    'glow-red': 'glow-red',
    glowcrimson: 'glow-red',
    'glow-crimson': 'glow-red',
    glowneon: 'glow-neon',
    'glow-neon': 'glow-neon',
    glowlime: 'glow-neon',
    'glow-lime': 'glow-neon',
    glowwhite: 'glow-white',
    'glow-white': 'glow-white',
    glow: 'glow-cyan',
    yellow: 'gold',
    sky: 'blue',
    teal: 'cyan',
    fuchsia: 'purple',
    lime: 'neon',
    indigo: 'blue',
    crimson: 'red',
  };
  if (ALIASES[k]) return ALIASES[k];
  if (k.startsWith('glow-') || k.startsWith('glow')) {
    const colorPart = k.replace(/^glow-?/, '');
    if (ALIASES[`glow-${colorPart}`]) return ALIASES[`glow-${colorPart}`];
    return 'glow-cyan';
  }
  return k;
}

export function repairV3ColorTokens(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/⟪\s*([a-zA-Z0-9_-]+)\s*:/g, '{{$1:')
    .replace(/(\{\{[a-zA-Z0-9_-]+:[^\n⟪⟫]+?)⟫/g, '$1}}');

  // Repair legacy markdown headings wrapped inside {{color:# Heading}}
  text = text.replace(
    /\{\{([a-zA-Z0-9_-]+):(#{1,6}\s+)([^}\n]+)\}\}/g,
    (_m, color: string, hashes: string, headingText: string) =>
      `${hashes}{{${normalizeV3ColorKey(color)}:${headingText.trim()}}}`
  );
  // Repair legacy formula tag with a trailing unmatched '('
  text = text.replace(
    /\{\{formula:([^}\n]+?)\s*\(\s*\}\}/g,
    (_m, inner: string) => `{{formula:${inner.trim()}}} (`
  );

  // Repair broken/split formula fragments
  text = text
    .replace(/∠\s*\{\{formula:\s*i\s*=\s*(?:∠\s*)?\}\}\s*(?:∠\s*)?r/g, '{{formula:∠i = ∠r}}')
    .replace(
      /1\/v\s*([+-])\s*1\/\{\{formula:\s*u\s*=\s*1\/f\s*\}\}/g,
      '{{formula:1/v $1 1/u = 1/f}}'
    )
    .replace(
      /\{\{formula:\s*m\s*=\s*h\s*\}\}['\u2032]\s*(?:\{\{formula:\s*)?\/\s*(?:\{\{formula:\s*)?h\s*=\s*(-?v)(?:\}\})?\/u\s*\(?(\}\})?/g,
      "{{formula:m = h'/h = $1/u}}"
    )
    .replace(
      /\{\{formula:\s*sin\s+i\s*\/\s*sin\s+r\s*=\s*\}\}\s*(स्थिरांक|constant)/gi,
      '{{formula:sin i / sin r = $1}}'
    )
    .replace(/\{\{formula:([^}\n]+?)\}\}(\.\d+)/g, '{{formula:$1$2}}')
    .replace(/\{\{formula:\s*\(\s*\{\{formula:([^}\n]+?)\}\}\s*\)\s*\}\}/g, '({{formula:$1}})')
    .replace(
      /\{\{formula:([^}\n]*?)\{\{formula:([^}\n]+?)\}\}([^}\n]*?)\}\}/g,
      (_m, a: string, b: string, c: string) =>
        `{{formula:${(a + b + c).replace(/\($/, '').trim()}}}`
    );

  // Unwrap multiline {{tag:...\n...}}
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text.replace(
      /\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[\s\S])*?\n(?:(?!\{\{|\}\})[\s\S])*?)\}\}/g,
      '$2'
    );
    if (next === text) break;
    text = next;
  }

  // Flatten nested single-line {{outer:pre{{inner:in}}suf}}
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text.replace(
      /\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[^\n])*?)\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[^\n])+?)\}\}((?:(?!\{\{|\}\})[^\n])*?)\}\}/g,
      (_m, outerRaw: string, pre: string, innerRaw: string, inner: string, suf: string) => {
        const outerKey = normalizeV3ColorKey(outerRaw);
        const innerKey = normalizeV3ColorKey(innerRaw);
        if (outerKey === 'formula' && innerKey === 'formula') {
          return `{{formula:${(pre + inner + suf).trim()}}}`;
        }
        const prePart = pre.trim() ? `{{${outerKey}:${pre}}}` : pre;
        const inPart = `{{${innerKey}:${inner}}}`;
        const sufPart = suf.trim() ? `{{${outerKey}:${suf}}}` : suf;
        return `${prePart}${inPart}${sufPart}`;
      }
    );
    if (next === text) break;
    text = next;
  }

  // Clean each line so no unclosed or orphaned {{tag: or }} ever remains
  const lines = text.split('\n').map((line) => {
    let working = line.replace(
      /\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[^\n{}])+)\}(?!\})/g,
      (_m, k: string, v: string) => `{{${normalizeV3ColorKey(k)}:${v}}}`
    );

    const tokens: string[] = [];
    working = working.replace(
      /\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[^\n])+?)\}\}/g,
      (_m, k: string, v: string) => {
        const normKey = normalizeV3ColorKey(k);
        const cleanVal = v.replace(/^\*\*([\s\S]+)\*\*$/, '$1').trim();
        if (!cleanVal) return '';
        const idx = tokens.length;
        tokens.push(`{{${normKey}:${cleanVal}}}`);
        return `\uE000TOK_${idx}\uE001`;
      }
    );

    working = working.replace(/\{\{[a-zA-Z0-9_-]+:\s*(?=\uE000|$)/g, '');
    working = working.replace(
      /\{\{([a-zA-Z0-9_-]+):([^\n\uE000\uE001]+?)(?=\uE000|$)/g,
      (_m, k: string, v: string) => {
        const cleanVal = v.replace(/^\*\*|\*\*$/g, '').trim();
        if (!cleanVal) return '';
        const idx = tokens.length;
        tokens.push(`{{${normalizeV3ColorKey(k)}:${cleanVal}}}`);
        return `\uE000TOK_${idx}\uE001`;
      }
    );
    working = working.replace(/\{\{[a-zA-Z0-9_-]+:/g, '').replace(/\}\}/g, '');

    if (tokens.length > 0) {
      working = working.replace(/\uE000TOK_(\d+)\uE001/g, (_m, i: string) => tokens[Number(i)] || '');
    }
    return working;
  });

  return lines.join('\n');
}

/**
 * Enriches plain or minimally formatted V3 text in-place with AI Chat-style
 * glowing & multi-color tokens across the full color palette while keeping
 * 100% of the educational content intact and NEVER double-wrapping existing tokens.
 */
export function enrichV3TextWithGlowingColors(rawText: string, seedIdx = 0): string {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = repairV3ColorTokens(rawText.trim());
  if (!text) return '';

  let colorIdx = seedIdx;
  const nextGlowColor = () => {
    const c = V3_GLOW_PALETTE_CYCLE[colorIdx % V3_GLOW_PALETTE_CYCLE.length];
    colorIdx += 1;
    return c;
  };

  // Protect all existing {{...}} tokens with placeholders before running enrichment steps
  const protectedTokens: string[] = [];
  const protectToken = (tokenStr: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(tokenStr);
    return `\uE000V3P_${idx}\uE001`;
  };

  text = text.replace(
    /\{\{([a-zA-Z0-9_-]+):((?:(?!\{\{|\}\})[^\n])+?)\}\}/g,
    (full) => protectToken(full)
  );

  // 1. Enrich [BRACKETED TERMS] that are not already wrapped in {{...}}
  text = text.replace(
    /\[([^\]\n{}\uE000\uE001]{2,64})\](?!\()/g,
    (full, innerRaw: string) => {
      const inner = innerRaw.trim();
      if (!inner || /^\d+$/.test(inner)) return full;
      if (/हिन्दी/i.test(inner)) {
        return protectToken(`{{glow-gold:[${inner}]}}`);
      }
      return protectToken(`{{${nextGlowColor()}:[${inner}]}}`);
    }
  );

  // 2. Enrich lead-in concept phrases before colons, em-dashes, or arrows (keeping # headings outside)
  text = text.replace(
    /^(\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)?)([^:\n{}[\]*#—→\uE000\uE001]{2,44}?)\s*([:：]|—|→)/gm,
    (full, prefix: string, termRaw: string, sep: string) => {
      const term = termRaw.trim();
      if (
        !term ||
        term.length < 2 ||
        /^(?:https?|q\d+|प्रश्न|step|स्टेप)/i.test(term) ||
        term.includes('{{')
      ) {
        return full;
      }
      if (/^(?:सही|correct)/i.test(term)) {
        return `${prefix}${protectToken(`{{glow-green:${term}}}`)} ${sep}`;
      }
      if (/^(?:गलत|incorrect|सावधानी|अपवाद|trap)/i.test(term)) {
        return `${prefix}${protectToken(`{{glow-red:${term}}}`)} ${sep}`;
      }
      return `${prefix}${protectToken(`{{${nextGlowColor()}:${term}}}`)} ${sep}`;
    }
  );

  // 3. Enrich standalone equations/formulas containing '=' or '∝' inside sentences/points
  text = text.replace(
    /(?<![a-zA-Z0-9_{}:/\uE000\uE001])((?:1\/[A-Za-z]\s*[+-]\s*)?[∠A-Za-zα-ωΑ-ΩΔθπμλρσϵ₀₁₂₃₄²³⁻⁺'\s/+-]{1,22}=\s*[∠A-Za-z0-9α-ωΑ-ΩΔθπμλρσϵ₀₁₂₃₄²³⁻⁺'.,\s/*+-]{1,28})(?![a-zA-Z0-9_}:/\uE000\uE001])/g,
    (full, eqRaw: string) => {
      const eq = eqRaw.replace(/[(\s,.;]+$/, '').trim();
      if (
        eq.length < 3 ||
        eq.includes('{{') ||
        /http|class|style|width|height|viewBox/i.test(eq)
      ) {
        return full;
      }
      return protectToken(`{{formula:${eq}}}`);
    }
  );

  // 4. If a single-line sentence still has zero {{...}} color tokens, highlight its opening key concept phrase in a glowing color
  if (protectedTokens.length === 0 && !text.includes('\n')) {
    const firstClauseMatch = text.match(
      /^([^\n,.।;!?#>*]{3,38})([,।—:-]|\s+का\s+|\s+के\s+|\s+की\s+|\s+को\s+|\s+में\s+|\s+is\s+|\s+are\s+)/i
    );
    if (firstClauseMatch && firstClauseMatch[1].trim().length >= 2) {
      const lead = firstClauseMatch[1].trim();
      const connector = firstClauseMatch[2];
      const rest = text.slice(firstClauseMatch[0].length);
      text = `${protectToken(`{{${nextGlowColor()}:${lead}}}`)}${connector}${rest}`;
    } else if (text.length <= 64 && !text.startsWith('#') && !text.startsWith('>')) {
      text = protectToken(`{{${nextGlowColor()}:${text}}}`);
    }
  }

  // Restore protected tokens
  if (protectedTokens.length > 0) {
    text = text.replace(
      /\uE000V3P_(\d+)\uE001/g,
      (_m, idxStr: string) => protectedTokens[Number(idxStr)] || ''
    );
  }

  return text;
}

function stripColorTags(text: string): string {
  return (text || '')
    .replace(/\{\{[a-zA-Z0-9_-]+:((?:(?!\{\{)[\s\S])*?)\}\}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

function splitTitleAndBracket(rawHeading: string): {
  titlePrimary: string;
  titleBracket?: string;
} {
  const cleaned = stripColorTags(rawHeading)
    .replace(/^#{1,6}\s*/, '')
    .replace(/^(?:खंड|section|भाग|part)\s*\d+\s*[:—-]\s*/i, '')
    .replace(/^\d+(?:\.\d+)?\s*[.):-]?\s*/, '')
    .trim();
  const bracketMatch = cleaned.match(/^(.*?)\s*[\[(]([A-Za-z0-9\s,&/·._-]{3,70})[\])]\s*$/);
  if (bracketMatch && bracketMatch[1].trim().length >= 2) {
    return {
      titlePrimary: bracketMatch[1].trim(),
      titleBracket: bracketMatch[2].trim().toUpperCase(),
    };
  }
  return { titlePrimary: cleaned || 'मुख्य विषय' };
}

/**
 * Unpacks a multi-heading Markdown document (`## ...`, `### ...`, bullet lists, SVGs)
 * into clean, structured V3 `SubjectMainTopicBlock[]`.
 */
export function parseRawMarkdownToTopicBlocks(
  rawMarkdown: string,
  svgNormalizer?: (rawSvg: string) => string
): SubjectMainTopicBlock[] {
  const cleanSvg = svgNormalizer ?? ((s: string) => s);
  let md = (rawMarkdown || '').trim();
  if (!md) return [];

  // Unwrap any {{color:# Heading}} so line-start heading splitters match reliably
  md = md.replace(
    /\{\{([a-zA-Z-]+):(#{1,6}\s+)([^}\n]+)\}\}/g,
    (_m, _c: string, hashes: string, rest: string) => `${hashes}${rest}`
  );

  // Split by level-2 headings (`## `) or level-3 headings if no level-2 headings exist
  const hasH2 = /^##\s+/m.test(md);
  const splitRegex = hasH2 ? /\n(?=##\s+)/ : /\n(?=###\s+)/;
  const rawSections = md
    .replace(/^#\s+[^\n]+\n*/m, '')
    .split(splitRegex)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);

  if (rawSections.length <= 1 && !hasH2 && !/^###\s+/m.test(md)) {
    return [];
  }

  const parseChunkBody = (
    bodyText: string,
    seed: number
  ): { explanation: string; points: string[]; svgDiagram: string | null } => {
    let working = bodyText;
    let svgDiagram: string | null = null;
    const svgMatch = working.match(/<svg[\s\S]*?<\/svg>/i);
    if (svgMatch) {
      svgDiagram = cleanSvg(svgMatch[0]);
      working = working.replace(svgMatch[0], '').trim();
    }
    working = working.replace(/```svg[\s\S]*?```/gi, '').trim();

    const lines = working
      .split('\n')
      .map((l) => l.replace(/^---+\s*$/, '').trim())
      .filter(Boolean);

    const points: string[] = [];
    const paragraphs: string[] = [];

    for (const line of lines) {
      if (/^(?:[-*•]|\d+[.)])\s+/.test(line)) {
        const pt = line.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
        if (pt.length >= 4) {
          points.push(enrichV3TextWithGlowingColors(pt, seed + points.length));
        }
      } else {
        paragraphs.push(line);
      }
    }

    const explanationRaw = paragraphs.join('\n\n').trim();
    return {
      explanation: enrichV3TextWithGlowingColors(explanationRaw, seed),
      points,
      svgDiagram,
    };
  };

  const blocks: SubjectMainTopicBlock[] = [];

  rawSections.forEach((secText, idx) => {
    const firstNewline = secText.indexOf('\n');
    const firstLine = firstNewline >= 0 ? secText.slice(0, firstNewline).trim() : secText.trim();
    const restBody = firstNewline >= 0 ? secText.slice(firstNewline + 1).trim() : '';

    const isHeadingLine = /^#{2,4}\s+/.test(firstLine);
    const { titlePrimary, titleBracket } = isHeadingLine
      ? splitTitleAndBracket(firstLine)
      : { titlePrimary: `मुख्य विषय ${idx + 1}`, titleBracket: undefined };

    const fullBody = isHeadingLine ? restBody : secText;

    // Split sub-topics by `### ` if main split was `## `
    const subSplits = hasH2 ? fullBody.split(/\n(?=###\s+)/) : [fullBody];
    const mainBody = subSplits[0] || '';
    const parsedMain = parseChunkBody(mainBody, idx * 5);

    const subTopics: SubjectSubTopicBlock[] = [];
    for (let sIdx = 1; sIdx < subSplits.length; sIdx += 1) {
      const subRaw = subSplits[sIdx].trim();
      const nl = subRaw.indexOf('\n');
      const subHead = nl >= 0 ? subRaw.slice(0, nl).trim() : subRaw;
      const subBody = nl >= 0 ? subRaw.slice(nl + 1).trim() : '';
      const subTitle = splitTitleAndBracket(subHead);
      const parsedSub = parseChunkBody(subBody, idx * 7 + sIdx);
      if (parsedSub.explanation || parsedSub.points.length > 0) {
        subTopics.push({
          titlePrimary: subTitle.titlePrimary,
          titleBracket: subTitle.titleBracket,
          explanation: parsedSub.explanation,
          points: parsedSub.points,
          svgDiagram: parsedSub.svgDiagram,
        });
      }
    }

    if (
      parsedMain.explanation ||
      parsedMain.points.length > 0 ||
      subTopics.length > 0 ||
      parsedMain.svgDiagram
    ) {
      blocks.push({
        titlePrimary,
        titleBracket,
        explanation: parsedMain.explanation,
        points: parsedMain.points,
        svgDiagram: parsedMain.svgDiagram,
        subTopics,
      });
    }
  });

  return blocks;
}

/**
 * Unpacks raw Q&A Markdown (`#### Q1. ... **Answer:** ...`) into a structured V3 `QuestionBankSectionData`.
 */
export function parseRawMarkdownToQuestionBank(
  rawMarkdown: string,
  prefix = 'qbank'
): QuestionBankSectionData {
  let md = (rawMarkdown || '').trim();
  md = md.replace(
    /\{\{([a-zA-Z-]+):(#{1,6}\s+)([^}\n]+)\}\}/g,
    (_m, _c: string, hashes: string, rest: string) => `${hashes}${rest}`
  );

  const subjective: SubjectiveQAItem[] = [];
  const objectiveQuiz: InstantMcqItem[] = [];

  // Match Q&A blocks starting with `#### Q...` or `### Q...` or `**Q...`
  const qBlocks = md.split(/\n(?=#{3,5}\s*(?:Q|प्रश्न)\s*\d+|\*\*(?:Q|प्रश्न)\s*\d+)/i);
  for (const chunk of qBlocks) {
    const qMatch = chunk.match(
      /^(?:#{3,5}\s*|\*\*)?(?:Q|प्रश्न)\s*\d+\s*[.:)-]\s*([^\n*]+)\*?[\s\S]*?(?:\*\*(?:Answer|उत्तर|मॉडल उत्तर)[^*]*\*\*[:：-]?\s*)([\s\S]+)$/i
    );
    if (!qMatch) continue;
    const qText = stripColorTags(qMatch[1]).trim();
    const ansRaw = qMatch[2]
      .replace(/\n#{2,4}\s+[^\n]+[\s\S]*$/, '')
      .trim();

    // Check if it looks like an MCQ with options (A), (B), (C), (D)
    const hasOptions = /\([A-D]\)|^[A-D][.)]\s+/m.test(chunk);
    if (hasOptions && objectiveQuiz.length < 15) {
      const optMatches = Array.from(
        chunk.matchAll(/(?:^|\n)\s*[-*]?\s*\(?([A-D])[).]\s*([^\n]+)/g)
      );
      if (optMatches.length >= 4) {
        const correctLetterMatch = ansRaw.match(/\b([A-D])\b/);
        const correctLetter = (correctLetterMatch?.[1] || 'A') as 'A' | 'B' | 'C' | 'D';
        const options = (['A', 'B', 'C', 'D'] as const).map((id, oIdx) => {
          const found = optMatches[oIdx];
          const isCorrect = id === correctLetter;
          return {
            id,
            text: stripColorTags(found?.[2] || `विकल्प ${id}`),
            isCorrect,
            feedback: isCorrect
              ? `सही! ${stripColorTags(ansRaw).slice(0, 220)}`
              : 'गलत। यह विकल्प सही नियम या सूत्र से मेल नहीं खाता है।',
          };
        }) as [InstantMcqOption, InstantMcqOption, InstantMcqOption, InstantMcqOption];

        objectiveQuiz.push({
          id: `${prefix}-mcq-${objectiveQuiz.length + 1}`,
          q: enrichV3TextWithGlowingColors(qText, objectiveQuiz.length * 2),
          hint: 'अध्याय के मुख्य नियम एवं सूत्र को ध्यान में रखें।',
          options,
        });
        continue;
      }
    }

    const marks = ansRaw.length > 450 ? 5 : 2;
    subjective.push({
      id: `${prefix}-subj-${subjective.length + 1}`,
      q: enrichV3TextWithGlowingColors(qText, subjective.length * 2),
      marks,
      answer: enrichV3TextWithGlowingColors(ansRaw, subjective.length * 2 + 1),
    });
  }

  // If no objectiveQuiz items were parsed separately, convert the first 6 concise subjective Q&As into interactive Instant Quiz MCQs too
  if (objectiveQuiz.length === 0 && subjective.length >= 4) {
    const pool = subjective.slice(0, Math.min(8, subjective.length));
    pool.forEach((item, idx) => {
      const cleanAnswer = stripColorTags(item.answer)
        .split(/[।.\n]/)[0]
        ?.trim()
        .slice(0, 110) || 'उपरोक्त नियम के अनुसार सही मान';
      const other1 = stripColorTags(pool[(idx + 1) % pool.length].answer)
        .split(/[।.\n]/)[0]
        ?.trim()
        .slice(0, 95) || 'विपरीत स्थिति में प्राप्त मान';
      const other2 = stripColorTags(pool[(idx + 2) % pool.length].answer)
        .split(/[।.\n]/)[0]
        ?.trim()
        .slice(0, 95) || 'शून्य या अपरिवर्तित रहता है';
      const other3 = 'इनमें से कोई नहीं (उपरोक्त शर्त लागू नहीं होती)';

      const rawChoices = [
        { text: cleanAnswer, isCorrect: true },
        { text: other1 !== cleanAnswer ? other1 : 'मान दोगुना हो जाता है', isCorrect: false },
        { text: other2 !== cleanAnswer ? other2 : 'मान आधा हो जाता है', isCorrect: false },
        { text: other3, isCorrect: false },
      ];
      // Rotate correct option position deterministically
      const rot = idx % 3;
      if (rot > 0) {
        const tmp = rawChoices[0];
        rawChoices[0] = rawChoices[rot];
        rawChoices[rot] = tmp;
      }
      const ids: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];
      const options = rawChoices.map((c, oIdx) => ({
        id: ids[oIdx],
        text: c.text,
        isCorrect: c.isCorrect,
        feedback: c.isCorrect
          ? `सही! ${stripColorTags(item.answer).slice(0, 220)}`
          : 'गलत। सही सिद्धांत और सूत्र के अनुसार यह विकल्प उचित नहीं है।',
      })) as [InstantMcqOption, InstantMcqOption, InstantMcqOption, InstantMcqOption];

      objectiveQuiz.push({
        id: `${prefix}-auto-mcq-${idx + 1}`,
        q: item.q,
        hint: 'सही परिभाषा एवं मुख्य समीकरण का प्रयोग करें।',
        options,
      });
    });
  }

  return { subjective, objectiveQuiz };
}

/**
 * Unpacks raw revision Markdown into structured V3 `ShortNotesItem[]`.
 */
export function parseRawMarkdownToShortNotes(
  rawMarkdown: string,
  svgNormalizer?: (rawSvg: string) => string
): ShortNotesItem[] {
  const blocks = parseRawMarkdownToTopicBlocks(rawMarkdown, svgNormalizer);
  const notes: ShortNotesItem[] = [];
  for (const b of blocks) {
    const microPoints: string[] = [...(b.points ?? [])];
    if (b.explanation) {
      const sentences = b.explanation
        .split(/\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 6 && s.length <= 260);
      for (const s of sentences.slice(0, 5)) {
        if (!microPoints.includes(s)) microPoints.push(s);
      }
    }
    for (const st of b.subTopics ?? []) {
      for (const pt of st.points ?? []) {
        microPoints.push(pt);
      }
    }
    if (microPoints.length > 0) {
      notes.push({
        heading: b.titleBracket ? `${b.titlePrimary} [${b.titleBracket}]` : b.titlePrimary,
        microPoints: microPoints.slice(0, 8),
        miniSvg: b.svgDiagram ?? null,
      });
    }
  }
  return notes;
}

/**
 * Repairs any topic block that has a generic placeholder title ("मुख्य अवधारणा")
 * or numbered list items packed inside `explanation` with an empty `points` array.
 */
export function repairTopicBlockStructure(
  block: SubjectMainTopicBlock,
  idx: number,
  fallbackSyllabusTopic?: string,
  svgNormalizer?: (rawSvg: string) => string
): SubjectMainTopicBlock {
  const cleanSvgFn = svgNormalizer ?? ((s: string) => s);
  let titlePrimary = (block.titlePrimary || '').trim();
  let titleBracket = block.titleBracket?.trim();
  let explanation = (block.explanation || '').trim();
  const points = Array.isArray(block.points) ? [...block.points.filter(Boolean)] : [];

  // Extract inline numbered points like "1. ... 2. ..." if points[] was left empty
  if (points.length === 0 && /\b1\.\s+.+\b2\.\s+/.test(explanation)) {
    const splitItems = explanation
      .split(/\s*(?=\b\d+\.\s+)/)
      .map((s) => s.replace(/^\d+\.\s*/, '').trim())
      .filter((s) => s.length >= 5);
    if (splitItems.length >= 2) {
      for (const item of splitItems) {
        points.push(enrichV3TextWithGlowingColors(item, idx * 4 + points.length));
      }
    }
  }

  // If points[] is still empty, extract key sentences from explanation as high-yield points
  if (points.length === 0 && explanation.length > 40) {
    const sentences = explanation
      .split(/(?<=[।.!])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    for (const s of sentences) {
      points.push(enrichV3TextWithGlowingColors(s, idx * 3 + points.length));
    }
  }

  // Replace generic placeholder title "मुख्य अवधारणा" with a meaningful topic title
  if (!titlePrimary || titlePrimary === 'मुख्य अवधारणा' || titlePrimary === 'उप-विषय') {
    if (fallbackSyllabusTopic) {
      const split = splitTitleAndBracket(fallbackSyllabusTopic);
      titlePrimary = split.titlePrimary;
      if (!titleBracket && split.titleBracket) titleBracket = split.titleBracket;
    } else {
      const bracketInExpl = stripColorTags(explanation).match(/\[([A-Za-z0-9\s,&/·._-]{3,45})\]/);
      if (bracketInExpl && !titleBracket) {
        titleBracket = bracketInExpl[1].trim().toUpperCase();
      }
      const firstSentence = stripColorTags(explanation).split(/[।.:!\n]/)[0]?.trim() || '';
      titlePrimary =
        firstSentence.length >= 4 && firstSentence.length <= 65
          ? firstSentence
          : titleBracket
            ? `मुख्य सिद्धांत — ${titleBracket}`
            : `परीक्षा उपयोगी मुख्य सिद्धांत ${idx + 1}`;
    }
  }

  return {
    ...block,
    titlePrimary,
    titleBracket,
    explanation: enrichV3TextWithGlowingColors(explanation, idx * 3),
    points: points.map((pt, pIdx) => enrichV3TextWithGlowingColors(pt, idx * 5 + pIdx + 1)),
    svgDiagram: block.svgDiagram ? cleanSvgFn(block.svgDiagram) : block.svgDiagram,
    subTopics: (block.subTopics ?? []).map((sub, sIdx) => ({
      ...sub,
      titlePrimary:
        !sub.titlePrimary || sub.titlePrimary === 'उप-विषय'
          ? `महत्वपूर्ण बिंदु ${sIdx + 1}`
          : sub.titlePrimary,
      explanation: enrichV3TextWithGlowingColors(sub.explanation, idx * 4 + sIdx + 2),
      points: (sub.points ?? []).map((pt, spIdx) =>
        enrichV3TextWithGlowingColors(pt, idx * 6 + sIdx + spIdx + 3)
      ),
      svgDiagram: sub.svgDiagram ? cleanSvgFn(sub.svgDiagram) : sub.svgDiagram,
    })),
  };
}

/**
 * Upgrades any existing V3 section record content in-place:
 * 1) Unpacks any single-block raw Markdown fallback into structured multi-topic V3 blocks,
 *    Question Bank (SEE ANSWER + Instant Objective Quiz), or Short Notes cards.
 * 2) Repairs placeholder titles ("मुख्य अवधारणा") and empty bullet arrays.
 * 3) Enriches all explanations, bullet points, sub-topics, questions, answers, and short notes
 *    with AI Chat-style glowing & multi-color tokens across the full palette.
 * 4) Normalizes every inline SVG diagram to a crystal-clear light canvas (#F8FAFC) with high-contrast labels/strokes.
 */
export function upgradeV3SectionColorsAndSvgsInPlace(
  rawContent: string,
  svgNormalizer?: (rawSvg: string) => string,
  sectionTypeHint?: string,
  syllabusTopics?: string[]
): string {
  const decoded = decodeV3SectionPayload(rawContent);
  if (!decoded) return rawContent;

  const cleanSvgFn = svgNormalizer ?? ((s: string) => s);
  const headingMatch = stripV3MetadataComment(rawContent).match(/^#\s+(.+)$/m);
  const sectionHeading = headingMatch?.[1]?.trim();

  if (decoded.kind === 'topic_blocks') {
    // Check if this is a single-block raw Markdown fallback that needs unpacking
    if (
      decoded.blocks.length === 1 &&
      (decoded.blocks[0]?.explanation?.length ?? 0) > 650 &&
      /(?:^|\n)\s*(?:\{\{[a-zA-Z-]+:)?#{1,5}\s+/m.test(decoded.blocks[0].explanation)
    ) {
      const rawMd = decoded.blocks[0].explanation;
      const isQuestionSection =
        sectionTypeHint === 'important_questions' ||
        sectionTypeHint === 'predicted_questions' ||
        /(?:महत्वपूर्ण प्रश्न|संभावित प्रश्न|Important.*Questions|Predicted.*Questions)/i.test(
          sectionHeading || ''
        ) ||
        /(?:^|\n)#{3,5}\s*Q\d+\./m.test(rawMd);

      const isShortNotesSection =
        sectionTypeHint === 'short_notes_quick_revision' ||
        /(?:शॉर्ट नोट्स|संक्षिप्त नोट्स|Short Notes|Quick Revision)/i.test(sectionHeading || '');

      if (isQuestionSection) {
        const parsedBank = parseRawMarkdownToQuestionBank(
          rawMd,
          sectionTypeHint === 'predicted_questions' ? 'pred' : 'imp'
        );
        if (parsedBank.subjective.length > 0 || parsedBank.objectiveQuiz.length > 0) {
          return encodeV3QuestionBankContent(parsedBank, sectionHeading);
        }
      }

      if (isShortNotesSection) {
        const parsedNotes = parseRawMarkdownToShortNotes(rawMd, cleanSvgFn);
        if (parsedNotes.length > 0) {
          return encodeV3ShortNotesContent(parsedNotes, sectionHeading);
        }
      }

      const unpackedBlocks = parseRawMarkdownToTopicBlocks(rawMd, cleanSvgFn);
      if (unpackedBlocks.length > 1) {
        return encodeV3TopicBlocksContent(unpackedBlocks, sectionHeading);
      }
    }

    const unpackedAll = decoded.blocks.flatMap((block) => {
      if (
        (block?.explanation?.length ?? 0) > 650 &&
        /(?:^|\n)\s*(?:\{\{[a-zA-Z-]+:)?#{2,5}\s+/m.test(block.explanation)
      ) {
        const subBlocks = parseRawMarkdownToTopicBlocks(block.explanation, cleanSvgFn);
        if (subBlocks.length > 1) return subBlocks;
      }
      return [block];
    });

    const upgradedBlocks: SubjectMainTopicBlock[] = unpackedAll.map((block, bIdx) =>
      repairTopicBlockStructure(block, bIdx, syllabusTopics?.[bIdx], cleanSvgFn)
    );
    return encodeV3TopicBlocksContent(upgradedBlocks, sectionHeading);
  }

  if (decoded.kind === 'question_bank') {
    const upgradedBank: QuestionBankSectionData = {
      subjective: (decoded.bank.subjective ?? []).map((item, idx) => ({
        ...item,
        q: enrichV3TextWithGlowingColors(item.q, idx * 2),
        answer: enrichV3TextWithGlowingColors(item.answer, idx * 2 + 1),
      })),
      objectiveQuiz: (decoded.bank.objectiveQuiz ?? []).map((q, idx) => ({
        ...q,
        q: enrichV3TextWithGlowingColors(q.q, idx * 3),
        hint: enrichV3TextWithGlowingColors(q.hint, idx * 3 + 1),
        options: q.options.map((opt) => ({
          ...opt,
          feedback: opt.feedback,
        })) as [InstantMcqOption, InstantMcqOption, InstantMcqOption, InstantMcqOption],
      })),
    };
    return encodeV3QuestionBankContent(upgradedBank, sectionHeading);
  }

  if (decoded.kind === 'short_notes') {
    const upgradedNotes: ShortNotesItem[] = decoded.notes.map((note, nIdx) => ({
      ...note,
      microPoints: (note.microPoints ?? []).map((mp, mIdx) =>
        enrichV3TextWithGlowingColors(mp, nIdx * 4 + mIdx)
      ),
      miniSvg: note.miniSvg ? cleanSvgFn(note.miniSvg) : note.miniSvg,
    }));
    return encodeV3ShortNotesContent(upgradedNotes, sectionHeading);
  }

  return rawContent;
}

/**
 * Synthesizes and cross-enriches all 7 sections of a chapter so that:
 * 1) Every single official syllabus topic in `syllabusTopics` is covered.
 * 2) No section ever has 0, 1, or 2 topics when the chapter has more topics.
 * 3) `fullExplanation` (Section 1: Full Explanation) arranges and integrates:
 *    - Complete topic-by-topic deep explanation of 100% of syllabus topics
 *    - Section 3 (Main Exam Topics & VVI Weightage)
 *    - Section 2 (Key Points, Formulas & Rules)
 *    - Section 6 (Less Important / Secondary Recognisable Textbook Facts)
 *    - Section 7 (Quick Revision Short Notes & Cheat Sheet)
 *    - Sections 4 & 5 (Complete Board Exam Important & Predicted Q&A Mastery Digest)
 *    so that NOT A SINGLE EXAM QUESTION can ever fall outside Full Explanation!
 */
export function synthesizeCompleteChapterV3(params: {
  chapterName: string;
  syllabusTopics: string[];
  fullExplanation: SubjectMainTopicBlock[];
  keyPoints: SubjectMainTopicBlock[];
  mainTopics: SubjectMainTopicBlock[];
  importantQuestions: QuestionBankSectionData;
  predictedQuestions: QuestionBankSectionData;
  lessImportantTopics: SubjectMainTopicBlock[];
  shortNotesQuickRevision: ShortNotesItem[];
  svgNormalizer?: (rawSvg: string) => string;
}): {
  fullExplanation: SubjectMainTopicBlock[];
  keyPoints: SubjectMainTopicBlock[];
  mainTopics: SubjectMainTopicBlock[];
  importantQuestions: QuestionBankSectionData;
  predictedQuestions: QuestionBankSectionData;
  lessImportantTopics: SubjectMainTopicBlock[];
  shortNotesQuickRevision: ShortNotesItem[];
} {
  const cleanSvgFn = params.svgNormalizer ?? ((s: string) => s);
  const syllabusTopics = (params.syllabusTopics ?? []).filter(Boolean);

  const isSyntheticDigestBlock = (title?: string, bracket?: string): boolean => {
    const cleanT = stripColorTags(title || '').trim();
    const cleanB = stripColorTags(bracket || '').trim().toUpperCase();
    return (
      cleanT.startsWith('पूरक एवं पहचान योग्य पाठ्यपुस्तक विषय') ||
      cleanT.startsWith('संपूर्ण अध्याय त्वरित रिवीजन सार') ||
      cleanT.startsWith('बोर्ड परीक्षा महत्वपूर्ण एवं संभावित प्रश्नोत्तर सार') ||
      cleanB === 'COMPLETE TEXTBOOK CORNER FACTS & EXCEPTIONS' ||
      cleanB === 'MASTER QUICK REVISION & FORMULA COMPENDIUM' ||
      cleanB === 'COMPLETE EXAM Q&A & NUMERICAL MASTERY'
    );
  };

  const stripSyntheticSuffixes = (title: string): string =>
    stripColorTags(title || '')
      .replace(
        /(?:\s*[—-]\s*(?:मुख्य बिंदु एवं सूत्र|विशेष शर्तें,\s*अपवाद एवं व्यावहारिक तथ्य))+$/gi,
        ''
      )
      .trim();

  const rawNorm = (title: string): string =>
    stripColorTags(title || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

  const rootNorm = (title: string): string =>
    stripSyntheticSuffixes(title)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

  const isSimilarNorm = (a: string, b: string): boolean => {
    if (!a || !b) return false;
    if (a === b) return true;
    const minLen = Math.min(a.length, b.length);
    const maxLen = Math.max(a.length, b.length);
    return minLen >= 10 && minLen / maxLen >= 0.8 && (a.startsWith(b) || b.startsWith(a));
  };

  const hasSimilarBlock = (
    list: SubjectMainTopicBlock[],
    title: string,
    useRoot = false
  ): boolean => {
    const norm = useRoot ? rootNorm(title) : rawNorm(title);
    if (!norm) return false;
    return list.some((item) => {
      const t = useRoot ? rootNorm(item.titlePrimary) : rawNorm(item.titlePrimary);
      return isSimilarNorm(t, norm);
    });
  };

  const dedupeStrings = (arr: string[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const s of arr) {
      const clean = stripColorTags(s || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase().slice(0, 60);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
    return out;
  };

  const dedupeTopicBlocks = (
    list: SubjectMainTopicBlock[],
    options?: { stripDigests?: boolean; useRootKey?: boolean; cleanSyntheticDerivatives?: boolean }
  ): SubjectMainTopicBlock[] => {
    const out: SubjectMainTopicBlock[] = [];
    for (const block of list) {
      if (!block) continue;
      if (options?.stripDigests && isSyntheticDigestBlock(block.titlePrimary, block.titleBracket)) {
        continue;
      }
      if (options?.cleanSyntheticDerivatives) {
        const cleanTitle = stripColorTags(block.titlePrimary || '');
        if (
          /—\s*(?:विशेष शर्तें,\s*अपवाद एवं व्यावहारिक तथ्य|मुख्य बिंदु एवं सूत्र)/i.test(cleanTitle) &&
          hasSimilarBlock(out, cleanTitle, true)
        ) {
          continue;
        }
      }
      const normalizedTitle = options?.useRootKey
        ? stripSyntheticSuffixes(block.titlePrimary)
        : block.titlePrimary;
      const candidate: SubjectMainTopicBlock = {
        ...block,
        titlePrimary: normalizedTitle || block.titlePrimary,
        points: dedupeStrings(block.points ?? []),
        subTopics: (block.subTopics ?? []).map((st) => ({
          ...st,
          points: dedupeStrings(st.points ?? []),
        })),
      };
      if (!hasSimilarBlock(out, candidate.titlePrimary, Boolean(options?.useRootKey))) {
        out.push(candidate);
      }
    }
    return out;
  };

  // 1. Repair & clean-deduplicate all incoming topic block arrays so repeated synthesis is strictly idempotent
  const baseFull = dedupeTopicBlocks(
    (params.fullExplanation ?? []).map((b, i) =>
      repairTopicBlockStructure(b, i, syllabusTopics[i], cleanSvgFn)
    ),
    { stripDigests: true, useRootKey: false, cleanSyntheticDerivatives: true }
  );
  let keyPoints = dedupeTopicBlocks(
    (params.keyPoints ?? []).map((b, i) =>
      repairTopicBlockStructure(b, i + 2, syllabusTopics[i], cleanSvgFn)
    ),
    { stripDigests: true, useRootKey: true }
  ).map((b) => {
    const cleanBase = stripSyntheticSuffixes(b.titlePrimary);
    return {
      ...b,
      titlePrimary: cleanBase.endsWith('— मुख्य बिंदु एवं सूत्र')
        ? cleanBase
        : `${cleanBase} — मुख्य बिंदु एवं सूत्र`,
    };
  });
  let mainTopics = dedupeTopicBlocks(
    (params.mainTopics ?? []).map((b, i) =>
      repairTopicBlockStructure(b, i + 4, syllabusTopics[i], cleanSvgFn)
    ),
    { stripDigests: true, useRootKey: true }
  );
  let lessImportantTopics = dedupeTopicBlocks(
    (params.lessImportantTopics ?? []).map((b, i) =>
      repairTopicBlockStructure(b, i + 6, undefined, cleanSvgFn)
    ),
    { stripDigests: true, useRootKey: false }
  );

  const shortHeadingKey = (heading: string): string => {
    const withoutBracket = stripColorTags(heading || '')
      .replace(/\s*\[[^[\]]+\]\s*$/, '')
      .trim();
    return rootNorm(withoutBracket) || rawNorm(heading);
  };

  // Deduplicate shortNotes and drop any accidental compendium notes
  let shortNotes: ShortNotesItem[] = [];
  const seenShortKeys = new Set<string>();
  for (const n of params.shortNotesQuickRevision ?? []) {
    if (!n || !n.heading || isSyntheticDigestBlock(n.heading)) continue;
    const key = shortHeadingKey(n.heading);
    if (!key) continue;
    if (seenShortKeys.has(key)) continue;
    seenShortKeys.add(key);
    shortNotes.push({
      ...n,
      microPoints: dedupeStrings(n.microPoints ?? []),
    });
  }

  const impQ = params.importantQuestions ?? { subjective: [], objectiveQuiz: [] };
  const predQ = params.predictedQuestions ?? { subjective: [], objectiveQuiz: [] };

  // Collect all unique core topic blocks cleanly from baseFull
  const masterCoreBlocks: SubjectMainTopicBlock[] = [...baseFull];

  // Ensure every official syllabusTopic has a dedicated block in masterCoreBlocks
  syllabusTopics.forEach((rawTopic, sIdx) => {
    const parsedTitle = splitTitleAndBracket(rawTopic);
    if (!hasSimilarBlock(masterCoreBlocks, parsedTitle.titlePrimary, true)) {
      const matchingQA = [...(impQ.subjective ?? []), ...(predQ.subjective ?? [])].filter((qa) =>
        stripColorTags(`${qa.q} ${qa.answer}`)
          .toLowerCase()
          .includes(parsedTitle.titlePrimary.toLowerCase().slice(0, 8))
      );
      const synthesizedPoints =
        matchingQA.length > 0
          ? matchingQA.slice(0, 4).map((qa, qIdx) =>
              enrichV3TextWithGlowingColors(
                `${stripColorTags(qa.q)} → ${stripColorTags(qa.answer).slice(0, 240)}`,
                sIdx * 4 + qIdx
              )
            )
          : [
              enrichV3TextWithGlowingColors(
                `पाठ्यक्रम का अनिवार्य विषय: ${rawTopic} — बोर्ड परीक्षा के वस्तुनिष्ठ एवं दीर्घ उत्तरीय प्रश्नों के लिए अत्यंत महत्वपूर्ण।`,
                sIdx * 3 + 1
              ),
            ];

      masterCoreBlocks.push({
        titlePrimary: parsedTitle.titlePrimary,
        titleBracket: parsedTitle.titleBracket || 'SYLLABUS CORE TOPIC',
        examWeightage: 'Board Exam High-Yield Topic',
        explanation: enrichV3TextWithGlowingColors(
          matchingQA[0]?.answer
            ? stripColorTags(matchingQA[0].answer)
            : `${params.chapterName} के अंतर्गत "${rawTopic}" एक अत्यंत महत्वपूर्ण पाठ्यक्रम बिंदु है। इसके सभी नियम, सूत्र, कारण और अनुप्रयोग नीचे व्यवस्थित किए गए हैं।`,
          sIdx * 3
        ),
        points: synthesizedPoints,
        svgDiagram: null,
        subTopics: [],
      });
    }
  });

  // 2. Ensure `keyPoints` covers ALL core topics (never 0, 1, or 2 blocks!)
  if (keyPoints.length < Math.max(4, masterCoreBlocks.length)) {
    const existingKp = [...keyPoints];
    masterCoreBlocks.forEach((coreBlock, idx) => {
      if (!hasSimilarBlock(existingKp, coreBlock.titlePrimary, true)) {
        const cleanRootTitle = stripSyntheticSuffixes(coreBlock.titlePrimary);
        const kpPoints =
          coreBlock.points.length > 0
            ? coreBlock.points
            : [
                enrichV3TextWithGlowingColors(
                  stripColorTags(coreBlock.explanation).slice(0, 260),
                  idx * 3
                ),
              ];
        existingKp.push({
          titlePrimary: `${cleanRootTitle} — मुख्य बिंदु एवं सूत्र`,
          titleBracket: coreBlock.titleBracket || 'KEY POINTS & FORMULAS',
          explanation: enrichV3TextWithGlowingColors(
            stripColorTags(coreBlock.explanation).split(/[।.\n]/).slice(0, 2).join('। '),
            idx * 3 + 1
          ),
          points: kpPoints,
          svgDiagram: coreBlock.svgDiagram ?? null,
          subTopics: (coreBlock.subTopics ?? []).map((st) => ({
            ...st,
            points: st.points,
          })),
        });
      }
    });
    keyPoints = existingKp;
  }

  // 3. Ensure `mainTopics` covers ALL major high-weightage topics (never 0, 1, or 2 blocks!)
  if (mainTopics.length < Math.max(4, Math.ceil(masterCoreBlocks.length * 0.85))) {
    const existingMt = [...mainTopics];
    masterCoreBlocks.forEach((coreBlock, idx) => {
      if (!hasSimilarBlock(existingMt, coreBlock.titlePrimary, true)) {
        existingMt.push({
          titlePrimary: stripSyntheticSuffixes(coreBlock.titlePrimary),
          titleBracket: coreBlock.titleBracket || 'HIGH-WEIGHTAGE EXAM TOPIC',
          examWeightage:
            coreBlock.examWeightage || (idx % 2 === 0 ? '5 Marks VVI + Diagram' : '3-5 Marks Board VVI'),
          explanation: coreBlock.explanation,
          points: coreBlock.points,
          svgDiagram: coreBlock.svgDiagram ?? null,
          subTopics: coreBlock.subTopics ?? [],
        });
      }
    });
    mainTopics = existingMt;
  }

  // 4. Ensure `lessImportantTopics` has at least 4 rich secondary/edge-case blocks
  if (lessImportantTopics.length < 4) {
    const existingLi = [...lessImportantTopics];
    masterCoreBlocks.forEach((coreBlock) => {
      if (existingLi.length >= 5) return;
      for (const st of coreBlock.subTopics ?? []) {
        if (!hasSimilarBlock(existingLi, st.titlePrimary, false)) {
          existingLi.push({
            titlePrimary: st.titlePrimary,
            titleBracket: st.titleBracket || 'SUPPLEMENTARY TEXTBOOK CONCEPT',
            explanation: st.explanation || coreBlock.explanation,
            points: st.points.length > 0 ? st.points : coreBlock.points.slice(-2),
            svgDiagram: st.svgDiagram ?? null,
            subTopics: [],
          });
        }
      }
    });
    if (existingLi.length < 4) {
      masterCoreBlocks.forEach((coreBlock) => {
        if (existingLi.length >= 4) return;
        const secTitle = `${stripSyntheticSuffixes(coreBlock.titlePrimary)} — विशेष शर्तें, अपवाद एवं व्यावहारिक तथ्य`;
        if (!hasSimilarBlock(existingLi, secTitle, false)) {
          existingLi.push({
            titlePrimary: secTitle,
            titleBracket: 'SPECIAL CASES & TEXTBOOK FACTS',
            explanation: coreBlock.explanation,
            points: coreBlock.points,
            svgDiagram: null,
            subTopics: [],
          });
        }
      });
    }
    lessImportantTopics = existingLi;
  }

  // 5. Ensure `shortNotesQuickRevision` covers every topic (at least 5-7 cards)
  if (shortNotes.length < Math.max(5, masterCoreBlocks.length)) {
    const existingHeadings = shortNotes.map((n) => shortHeadingKey(n.heading)).filter(Boolean);
    masterCoreBlocks.forEach((coreBlock, idx) => {
      const key = shortHeadingKey(coreBlock.titlePrimary);
      if (key && !existingHeadings.some((existingKey) => isSimilarNorm(existingKey, key))) {
        existingHeadings.push(key);
        const microPts =
          coreBlock.points.length > 0
            ? coreBlock.points.map((p, pIdx) =>
                enrichV3TextWithGlowingColors(`→ ${stripColorTags(p)}`, idx * 4 + pIdx)
              )
            : [
                enrichV3TextWithGlowingColors(
                  `→ ${stripColorTags(coreBlock.explanation).slice(0, 180)}`,
                  idx * 4
                ),
              ];
        shortNotes.push({
          heading: coreBlock.titleBracket
            ? `${stripSyntheticSuffixes(coreBlock.titlePrimary)} [${coreBlock.titleBracket}]`
            : stripSyntheticSuffixes(coreBlock.titlePrimary),
          microPoints: dedupeStrings(microPts),
          miniSvg: coreBlock.svgDiagram ?? null,
        });
      }
    });
  }

  // 6. Build the COMPLETE ARRANGED `Full Explanation` Master Compendium (strictly idempotent):
  const arrangedFullExplanation: SubjectMainTopicBlock[] = masterCoreBlocks.map((core, idx) => {
    const matchingMt = mainTopics.find((m) => hasSimilarBlock([core], m.titlePrimary, true));
    const matchingKp = keyPoints.find((k) => hasSimilarBlock([core], k.titlePrimary, true));

    const mergedPoints: string[] = [...core.points];
    const addUniquePoint = (pt: string) => {
      const clean = stripColorTags(pt).trim();
      if (!clean) return;
      const already = mergedPoints.some(
        (existing) => stripColorTags(existing).trim().slice(0, 45) === clean.slice(0, 45)
      );
      if (!already) mergedPoints.push(pt);
    };

    (matchingMt?.points ?? []).forEach(addUniquePoint);
    (matchingKp?.points ?? []).forEach(addUniquePoint);

    let mergedExplanation = core.explanation;
    const mtClean = stripColorTags(matchingMt?.explanation || '').trim();
    const coreClean = stripColorTags(core.explanation || '').trim();
    if (mtClean && mtClean.length >= 25 && !coreClean.includes(mtClean.slice(0, 50))) {
      mergedExplanation = `${mergedExplanation}\n\n${matchingMt!.explanation}`;
    }

    return {
      ...core,
      examWeightage: core.examWeightage || matchingMt?.examWeightage || 'Complete Syllabus Topic',
      explanation: enrichV3TextWithGlowingColors(mergedExplanation, idx * 3),
      points: dedupeStrings(mergedPoints).map((p, pIdx) =>
        enrichV3TextWithGlowingColors(p, idx * 5 + pIdx)
      ),
      svgDiagram: core.svgDiagram || matchingMt?.svgDiagram || matchingKp?.svgDiagram || null,
      subTopics:
        (core.subTopics?.length ?? 0) > 0
          ? core.subTopics
          : matchingMt?.subTopics ?? [],
    };
  });

  // Append genuinely separate core topics from `mainTopics` or `keyPoints` not covered by root topic
  for (const extraBlock of [...mainTopics, ...keyPoints]) {
    if (isSyntheticDigestBlock(extraBlock.titlePrimary, extraBlock.titleBracket)) continue;
    if (!hasSimilarBlock(arrangedFullExplanation, extraBlock.titlePrimary, true)) {
      arrangedFullExplanation.push({
        ...extraBlock,
        titlePrimary: stripSyntheticSuffixes(extraBlock.titlePrimary),
        examWeightage: extraBlock.examWeightage || 'मुख्य परीक्षा बिंदु (Key Exam Topic)',
      });
    }
  }

  // Append arranged block for Section 6 (`Less Important But Recognisable`) once
  if (lessImportantTopics.length > 0) {
    const nonDuplicateLessImp = lessImportantTopics.filter(
      (b) =>
        !isSyntheticDigestBlock(b.titlePrimary, b.titleBracket) &&
        !hasSimilarBlock(arrangedFullExplanation, b.titlePrimary, false)
    );
    if (
      nonDuplicateLessImp.length > 0 &&
      !arrangedFullExplanation.some((b) =>
        stripColorTags(b.titlePrimary).startsWith('पूरक एवं पहचान योग्य पाठ्यपुस्तक विषय')
      )
    ) {
      arrangedFullExplanation.push({
        titlePrimary: 'पूरक एवं पहचान योग्य पाठ्यपुस्तक विषय (अध्याय के सूक्ष्म तथ्य)',
        titleBracket: 'COMPLETE TEXTBOOK CORNER FACTS & EXCEPTIONS',
        examWeightage: '1-2 Marks Objective & Corner Facts',
        explanation: enrichV3TextWithGlowingColors(
          'इस खंड में अध्याय के वे सभी सूक्ष्म तथ्य, अपवाद, प्रयोग और पूरक बिंदु व्यवस्थित किए गए हैं जिनसे बोर्ड एवं प्रतियोगी परीक्षाओं में सीधे वस्तुनिष्ठ (MCQ) या 2-अंक के प्रश्न पूछे जाते हैं:',
          20
        ),
        points: dedupeStrings(nonDuplicateLessImp.flatMap((b) => b.points)).slice(0, 12),
        svgDiagram: nonDuplicateLessImp.find((b) => b.svgDiagram)?.svgDiagram ?? null,
        subTopics: nonDuplicateLessImp.map((b) => ({
          titlePrimary: b.titlePrimary,
          titleBracket: b.titleBracket,
          explanation: b.explanation,
          points: b.points,
          svgDiagram: b.svgDiagram ?? null,
        })),
      });
    }
  }

  // Append arranged block for Section 7 (`Short Notes & Quick Revision Summary`) once
  if (
    shortNotes.length > 0 &&
    !arrangedFullExplanation.some((b) =>
      stripColorTags(b.titlePrimary).startsWith('संपूर्ण अध्याय त्वरित रिवीजन सार')
    )
  ) {
    arrangedFullExplanation.push({
      titlePrimary: 'संपूर्ण अध्याय त्वरित रिवीजन सार एवं सूत्र-संकलन',
      titleBracket: 'MASTER QUICK REVISION & FORMULA COMPENDIUM',
      examWeightage: 'Full Chapter One-Glance Revision',
      explanation: enrichV3TextWithGlowingColors(
        'पूरे अध्याय के सभी नियमों, सूत्रों, मात्रकों और मुख्य निष्कर्षों का एकीकृत त्वरित रिवीजन संकलन नीचे क्रमबद्ध है ताकि एक भी बिंदु परीक्षा में न छूटे:',
        25
      ),
      points: dedupeStrings(
        shortNotes.flatMap((n) =>
          (n.microPoints ?? []).slice(0, 2).map((mp) => `${n.heading}: ${stripColorTags(mp)}`)
        )
      ).map((pt, idx) => enrichV3TextWithGlowingColors(pt, 26 + idx)),
      svgDiagram: shortNotes.find((n) => n.miniSvg)?.miniSvg ?? null,
      subTopics: shortNotes.map((n, nIdx) => ({
        titlePrimary: n.heading,
        titleBracket: `REVISION CARD ${nIdx + 1}`,
        explanation: '',
        points: n.microPoints,
        svgDiagram: n.miniSvg ?? null,
      })),
    });
  }

  // Append arranged block for Sections 4 & 5 (`Important & Predicted Questions Concept Mastery`) once
  const allSubjectiveQA = [...(impQ.subjective ?? []), ...(predQ.subjective ?? [])];
  const allObjectiveMcqs = [...(impQ.objectiveQuiz ?? []), ...(predQ.objectiveQuiz ?? [])];
  if (
    (allSubjectiveQA.length > 0 || allObjectiveMcqs.length > 0) &&
    !arrangedFullExplanation.some((b) =>
      stripColorTags(b.titlePrimary).startsWith('बोर्ड परीक्षा महत्वपूर्ण एवं संभावित प्रश्नोत्तर सार')
    )
  ) {
    const mcqFactPoints = allObjectiveMcqs.slice(0, 14).map((mcq, mIdx) => {
      const rightOpt = (mcq.options ?? []).find((o) => o.isCorrect) ?? mcq.options?.[0];
      return enrichV3TextWithGlowingColors(
        `${stripColorTags(mcq.q)} → सही उत्तर: ${rightOpt ? stripColorTags(rightOpt.text) : ''} (${rightOpt ? stripColorTags(rightOpt.feedback).replace(/^सही!\s*/i, '') : ''})`,
        35 + mIdx
      );
    });

    arrangedFullExplanation.push({
      titlePrimary: 'बोर्ड परीक्षा महत्वपूर्ण एवं संभावित प्रश्नोत्तर सार-संकलन',
      titleBracket: 'COMPLETE EXAM Q&A & NUMERICAL MASTERY',
      examWeightage: '100% Exam Question Coverage',
      explanation: enrichV3TextWithGlowingColors(
        'यहाँ इस अध्याय के सभी महत्वपूर्ण (Important) और संभावित (Predicted) दीर्घ उत्तरीय, लघु उत्तरीय एवं वस्तुनिष्ठ प्रश्नों का संपूर्ण निचोड़ और मॉडल हल एक साथ व्यवस्थित किया गया है ताकि परीक्षा का कोई भी प्रश्न इस व्याख्या से बाहर न जाए:',
        32
      ),
      points: mcqFactPoints,
      svgDiagram: null,
      subTopics: allSubjectiveQA.slice(0, 12).map((qa, qIdx) => ({
        titlePrimary: `प्रश्न ${qIdx + 1}: ${stripColorTags(qa.q)}`,
        titleBracket: qa.marks ? `${qa.marks} MARKS MODEL SOLUTION` : 'EXAM SOLUTION',
        explanation: enrichV3TextWithGlowingColors(qa.answer, 40 + qIdx),
        points: [],
        svgDiagram: null,
      })),
    });
  }

  return {
    fullExplanation: arrangedFullExplanation,
    keyPoints,
    mainTopics,
    importantQuestions: impQ,
    predictedQuestions: predQ,
    lessImportantTopics,
    shortNotesQuickRevision: shortNotes,
  };
}
