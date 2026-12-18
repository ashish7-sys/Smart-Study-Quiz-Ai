import type {
  HighlightElementCommand,
  WhiteboardDrawCommand,
  WhiteboardLineKind,
  WhiteboardPreparedSolution,
} from '../types/whiteboardTutor';

export interface LiveNotebookLine {
  id: string;
  /** Additional lookup keys (e.g. step-1, line-1) so highlight_element commands always resolve cleanly */
  aliasIds: string[];
  kind: WhiteboardLineKind;
  text: string;
  color?: string;
  speakKeywords?: string[];
}

export interface ActiveVoiceHighlight {
  lineId: string;
  style: 'underline' | 'circle' | 'box' | 'pulse';
  color: string;
  label?: string;
  /** True only for the single line currently being referenced by teacher voice */
  isPrimaryFocus: boolean;
}

export interface SolutionBlock {
  kind: 'heading' | 'step-heading' | 'equation' | 'bullet' | 'conclusion' | 'paragraph';
  text: string;
  accent?: 'cyan' | 'amber' | 'pink' | 'emerald' | 'violet';
}

/**
 * Strips any `data:<mime>;base64,` prefix and normalizes MIME type so Gemini Vision & Live API
 * never reject image payloads with 400 INVALID_ARGUMENT.
 */
export function sanitizeInlineImage(img?: {
  data?: string;
  mimeType?: string;
} | null): { data: string; mimeType: string } | null {
  if (!img || typeof img.data !== 'string') return null;
  let raw = img.data.trim();
  if (!raw) return null;
  let mimeType = typeof img.mimeType === 'string' && img.mimeType.trim() ? img.mimeType.trim() : 'image/jpeg';

  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(raw);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].trim() || mimeType;
    raw = dataUrlMatch[2].trim();
  }

  raw = raw.replace(/\s+/g, '');
  if (!raw) return null;

  if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(mimeType)) {
    mimeType = 'image/jpeg';
  } else if (mimeType.toLowerCase() === 'image/jpg') {
    mimeType = 'image/jpeg';
  }

  return { data: raw, mimeType };
}

/**
 * Converts Live board commands (`write_board_line`, `write_formula_step`, `write_text` when no diagram)
 * into clean, natural notebook-style lines for the Live Solution view (no rigid rectangle cards!).
 */
export function buildLiveNotebookLines(
  commands: WhiteboardDrawCommand[],
  hasGeometricDiagram: boolean
): LiveNotebookLine[] {
  const lines: LiveNotebookLine[] = [];
  const lineIndexById = new Map<string, number>();

  const upsert = (line: LiveNotebookLine) => {
    const existingIdx = lineIndexById.get(line.id);
    if (existingIdx !== undefined) {
      lines[existingIdx] = line;
    } else {
      lineIndexById.set(line.id, lines.length);
      lines.push(line);
    }
  };

  let autoCounter = 1;

  for (const cmd of commands) {
    if (cmd.type === 'write_board_line') {
      const id = (cmd.id || `line-${cmd.lineNumber || autoCounter}`).trim().toLowerCase();
      const num = cmd.lineNumber || autoCounter;
      autoCounter += 1;
      upsert({
        id,
        aliasIds: [id, `line-${num}`, `step-${num}`, String(num)],
        kind: cmd.kind || 'text',
        text: cmd.text.trim(),
        color: cmd.color,
        speakKeywords: cmd.speakKeywords,
      });
    } else if (cmd.type === 'write_formula_step') {
      // Backward-compatible conversion of step commands into natural notebook lines (no boxed cards!)
      const stepNum = cmd.stepNumber || autoCounter;
      const baseId = (cmd.id || `step-${stepNum}`).trim().toLowerCase();
      autoCounter += 1;
      const aliases = [baseId, `step-${stepNum}`, `line-${stepNum}`, String(stepNum)];

      if (cmd.explanation && cmd.explanation.trim()) {
        upsert({
          id: `${baseId}-intro`,
          aliasIds: aliases,
          kind: 'text',
          text: cmd.explanation.trim(),
          color: cmd.color,
        });
      }
      if (cmd.formula && cmd.formula.trim()) {
        upsert({
          id: baseId,
          aliasIds: aliases,
          kind: 'equation',
          text: cmd.formula.trim(),
          color: cmd.color,
        });
      } else if (!cmd.explanation && cmd.title) {
        upsert({
          id: baseId,
          aliasIds: aliases,
          kind: 'heading',
          text: cmd.title.trim(),
          color: cmd.color,
        });
      }
    } else if (cmd.type === 'write_text' && !hasGeometricDiagram && cmd.text.trim()) {
      const id = (cmd.id || `note-${autoCounter}`).trim().toLowerCase();
      autoCounter += 1;
      upsert({
        id,
        aliasIds: [id],
        kind: cmd.bold ? 'heading' : 'text',
        text: cmd.text.trim(),
        color: cmd.color,
      });
    }
  }

  return lines.filter((l) => Boolean(l.text));
}

function normalizeForSpeechMatch(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/\{\{[a-z-]+:/gi, ' ')
    .replace(/\}\}/g, ' ')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '$1 $2')
    .replace(/\\sqrt\{([^}]*)\}/g, 'root $1')
    .replace(/√\s*(\d+|[a-z])/gi, 'root $1')
    .replace(/[²]/g, ' square')
    .replace(/\^2\b/g, ' square')
    .replace(/[=]/g, ' equals ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMatchTokens(text: string): string[] {
  const norm = normalizeForSpeechMatch(text);
  if (!norm) return [];
  const stop = new Set([
    'the', 'is', 'are', 'and', 'or', 'of', 'to', 'in', 'a', 'an', 'for', 'that', 'this', 'we', 'so',
    'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'par', 'pe', 'aur', 'ek', 'yaha', 'yahan',
    'है', 'हैं', 'का', 'की', 'के', 'को', 'से', 'में', 'पर', 'और', 'एक', 'यह', 'हम', 'कि', 'तो',
  ]);
  return norm
    .split(' ')
    .filter((tok) => tok.length >= 2 && !stop.has(tok));
}

/**
 * STRICT VOICE-SYNCHRONIZED HIGHLIGHT ENGINE:
 * Prevents premature "ghera" / underlines before the teacher actually speaks!
 *
 * Rules:
 * 1. If the teacher has NOT started speaking yet (`assistantSpeechText` is empty AND `!isSpeaking`),
 *    return an empty map — NEVER pre-circle or pre-underline lines before voice starts!
 * 2. When explicit `highlight_element` commands exist in the visible timeline:
 *    - Activate only once speech has started (`hasSpoken`) or during timeline replay when the
 *      highlight command timestamp is already reached AND at least one teacher caption exists.
 *    - Prefer highlighting the MOST RECENTLY triggered target as primary focus so the board stays
 *      clean and uncluttered.
 * 3. When the teacher is actively speaking (`recentSpeechChunk`), also allow gentle voice-timed
 *    matching against `speakKeywords` / equation tokens so saying "yaha root 3 barabar p/q hai"
 *    timely highlights the `√3 = p/q` line at the exact moment it is spoken!
 */
export function computeVoiceSyncedHighlights(params: {
  lines: LiveNotebookLine[];
  highlightCommands: HighlightElementCommand[];
  assistantSpeechText: string;
  recentSpeechChunk: string;
  isSpeaking: boolean;
  isReplayMode?: boolean;
}): Map<string, ActiveVoiceHighlight> {
  const result = new Map<string, ActiveVoiceHighlight>();
  const { lines, highlightCommands, assistantSpeechText, recentSpeechChunk, isSpeaking, isReplayMode } =
    params;

  if (lines.length === 0) return result;

  const fullSpeech = assistantSpeechText.trim();
  const recentSpeech = recentSpeechChunk.trim();
  const hasVoiceActivity = Boolean(fullSpeech || recentSpeech || isSpeaking);

  // HARD GUARD: Never draw circles/underlines before the teacher has even started explaining!
  if (!hasVoiceActivity) {
    return result;
  }

  // Map aliasId -> preferred lineId (prefer equation line over intro text when sharing step alias)
  const aliasToLine = new Map<string, LiveNotebookLine>();
  for (const line of lines) {
    for (const alias of line.aliasIds) {
      const existing = aliasToLine.get(alias);
      if (!existing || line.kind === 'equation' || line.kind === 'conclusion') {
        aliasToLine.set(alias, line);
      }
    }
  }

  // 1. Resolve explicit highlight_element commands (only if speech matches triggerPhrase or voice is active)
  const normFullSpeech = normalizeForSpeechMatch(fullSpeech || recentSpeech);
  const normRecentSpeech = normalizeForSpeechMatch(recentSpeech || fullSpeech.slice(-220));
  let primaryLineId: string | null = null;

  for (let i = 0; i < highlightCommands.length; i += 1) {
    const cmd = highlightCommands[i];
    const tid = (cmd.targetId || cmd.label || '').trim().toLowerCase();
    if (!tid) continue;

    let targetLine = aliasToLine.get(tid);
    if (!targetLine) {
      const numMatch = tid.match(/(\d+)/);
      if (numMatch) {
        targetLine = aliasToLine.get(`line-${numMatch[1]}`) || aliasToLine.get(`step-${numMatch[1]}`);
      }
    }
    if (!targetLine) {
      const normTarget = normalizeForSpeechMatch(tid);
      const targetTokens = extractMatchTokens(tid);
      let bestMatch: LiveNotebookLine | undefined;
      let bestMatchScore = 0;
      for (const line of lines) {
        const normLine = normalizeForSpeechMatch(line.text);
        if (normTarget && normLine.includes(normTarget)) {
          bestMatch = line;
          bestMatchScore = 99;
          break;
        }
        if (targetTokens.length > 0) {
          let hits = 0;
          for (const tok of targetTokens) {
            if (normLine.includes(tok)) hits += 1;
          }
          if (hits > bestMatchScore) {
            bestMatchScore = hits;
            bestMatch = line;
          }
        }
      }
      if (bestMatch && bestMatchScore >= 1) {
        targetLine = bestMatch;
      } else {
        targetLine =
          [...lines].reverse().find((l) => l.kind === 'equation' || l.kind === 'conclusion') ||
          lines[lines.length - 1];
      }
    }
    if (!targetLine) continue;

    // If a triggerPhrase was specified and we're live (not scrubbing past it), wait until spoken
    if (cmd.triggerPhrase && !isReplayMode) {
      const phraseTokens = extractMatchTokens(cmd.triggerPhrase);
      const matched =
        phraseTokens.length === 0 ||
        phraseTokens.some((tok) => normFullSpeech.includes(tok));
      if (!matched) continue;
    }

    const style = cmd.style || 'underline';
    result.set(targetLine.id, {
      lineId: targetLine.id,
      style,
      color: cmd.color || '#fbbf24',
      label: cmd.label,
      isPrimaryFocus: false,
    });
    primaryLineId = targetLine.id;
  }

  // 2. Voice-timed keyword match against recent spoken utterance (e.g. "yaha root 3 barabar p/q")
  if (normRecentSpeech && (isSpeaking || Boolean(recentSpeech))) {
    const recentTokens = new Set(extractMatchTokens(normRecentSpeech));
    let bestLine: LiveNotebookLine | null = null;
    let bestScore = 0;

    for (const line of lines) {
      if (line.kind !== 'equation' && line.kind !== 'conclusion' && !(line.speakKeywords?.length)) {
        continue;
      }
      const keywords =
        line.speakKeywords && line.speakKeywords.length > 0
          ? line.speakKeywords.flatMap((k) => extractMatchTokens(k))
          : extractMatchTokens(line.text);
      if (keywords.length === 0) continue;

      let hits = 0;
      for (const kw of keywords) {
        if (recentTokens.has(kw) || normRecentSpeech.includes(kw)) {
          hits += 1;
        }
      }
      const ratio = hits / Math.max(1, Math.min(keywords.length, 4));
      if (hits >= 2 || (hits >= 1 && ratio >= 0.5 && line.speakKeywords && line.speakKeywords.length > 0)) {
        const score = hits + ratio;
        if (score >= bestScore) {
          bestScore = score;
          bestLine = line;
        }
      }
    }

    if (bestLine) {
      const existing = result.get(bestLine.id);
      result.set(bestLine.id, {
        lineId: bestLine.id,
        style: existing?.style || (bestLine.kind === 'conclusion' ? 'circle' : 'underline'),
        color: existing?.color || (bestLine.kind === 'conclusion' ? '#34d399' : '#fbbf24'),
        label: existing?.label,
        isPrimaryFocus: true,
      });
      primaryLineId = bestLine.id;
    }
  }

  // Mark only the latest active line as primary focus so the board never feels overcrowded
  if (primaryLineId && result.has(primaryLineId)) {
    const entry = result.get(primaryLineId)!;
    result.set(primaryLineId, { ...entry, isPrimaryFocus: true });
  }

  return result;
}

const HEADING_PREFIX_RE =
  /^(?:#{1,3}\s*|(?:\*\*)?(?:सिद्ध\s*करना\s*है|दिया\s*है|ज्ञात\s*करना\s*है|उपपत्ति|हल|उत्तर|प्रमाण|सूत्र|प्रमेय|विरोधाभास\s*और\s*निष्कर्ष|निष्कर्ष|To\s+Prove|Given|To\s+Find|Proof|Solution|Formula|Concept|Theorem|Conclusion|Exam\s+Tip)\s*(?:\([^)]*\))?\s*:?(?:\*\*)?)$/i;

const STEP_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:चरण|Step)\s*\d+\s*[:\-–.]?\s*.+/i;

const CONCLUSION_RE =
  /(?:इति\s*सिद्धम्|Hence\s+Proved|Q\.?E\.?D\.?|अतः\s*,?\s*(?:यह\s*)?सिद्ध\s*होता\s*है|Final\s+Answer\s*:)/i;

const EQUATION_LINE_RE =
  /^(?:\\frac|\\sqrt|√[^\n]*[=⇒⇔→<>≤≥≠+]|\(?[a-zA-Z0-9√πθΔαβγ()^²³]+\)?\s*[=⇒⇔→<>≤≥≠]|.*=.*(?:\.{2,}\s*\(?(?:समीकरण|Eq|Equation)\s*\d+\)?)$)/i;

/**
 * Parses a natural AI-style written solution (Hindi, Hinglish, or English) into structured
 * color-coded blocks for the dedicated Solution tab.
 */
export function parseSolutionToRichBlocks(
  markdown: string,
  fallbackSolution?: WhiteboardPreparedSolution | null
): SolutionBlock[] {
  let source = String(markdown || '').trim();

  // Graceful synthesis for older saved recordings that lacked fullSolutionMarkdown
  if (!source && fallbackSolution) {
    const parts: string[] = [];
    if (fallbackSolution.fullExplanationIntro) {
      parts.push(fallbackSolution.fullExplanationIntro.trim());
    }
    for (const s of fallbackSolution.steps || []) {
      parts.push(`Step ${s.stepNumber}: ${s.title}`);
      if (s.formula) parts.push(s.formula);
      if (s.explanation) parts.push(s.explanation);
    }
    if (fallbackSolution.finalAnswer) {
      parts.push(`Final Answer: ${fallbackSolution.finalAnswer}`);
    }
    source = parts.join('\n');
  }

  if (!source) return [];

  const rawLines = source.split('\n');
  const blocks: SolutionBlock[] = [];
  const stepAccents: Array<'cyan' | 'amber' | 'pink' | 'emerald' | 'violet'> = [
    'cyan',
    'amber',
    'pink',
    'violet',
    'emerald',
  ];
  let stepIdx = 0;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Strip pure markdown bold wrappers around entire line for clean styling
    const cleanText = trimmed
      .replace(/^#{1,4}\s+/, '')
      .replace(/^\*\*([\s\S]+?)\*\*$/, '$1')
      .trim();
    const stripInlineBold = (val: string) => val.replace(/\*\*([^*\n]+)\*\*/g, '$1').trim();
    const goldInlineBold = (val: string) => val.replace(/\*\*([^*\n]+)\*\*/g, '{{gold:$1}}').trim();

    if (CONCLUSION_RE.test(cleanText)) {
      blocks.push({ kind: 'conclusion', text: goldInlineBold(cleanText), accent: 'emerald' });
    } else if (STEP_HEADING_RE.test(trimmed)) {
      const accent = stepAccents[stepIdx % stepAccents.length];
      stepIdx += 1;
      blocks.push({ kind: 'step-heading', text: stripInlineBold(cleanText), accent });
    } else if (HEADING_PREFIX_RE.test(trimmed) || /^#{1,3}\s+/.test(trimmed)) {
      const isProofOrGiven = /सिद्ध\s*करना|दिया\s*है|Given|To\s+Prove|To\s+Find/i.test(cleanText);
      const isHeadingProof = /उपपत्ति|Proof|Solution|हल/i.test(cleanText);
      blocks.push({
        kind: 'heading',
        text: stripInlineBold(cleanText),
        accent: isProofOrGiven ? 'cyan' : isHeadingProof ? 'amber' : 'violet',
      });
    } else if (/^[-*•]\s+/.test(trimmed)) {
      blocks.push({
        kind: 'bullet',
        text: goldInlineBold(cleanText.replace(/^[-*•]\s+/, '')),
      });
    } else if (
      EQUATION_LINE_RE.test(stripInlineBold(cleanText)) &&
      cleanText.length <= 120 &&
      !/^(?:यहाँ|अतः|परंतु|चूँकि|मान|अब|इसका|यह|Since|Therefore|Hence|Let|Here|Now|Because)\b/i.test(
        stripInlineBold(cleanText)
      )
    ) {
      blocks.push({ kind: 'equation', text: stripInlineBold(cleanText), accent: 'cyan' });
    } else {
      blocks.push({
        kind: 'paragraph',
        text: goldInlineBold(cleanText),
      });
    }
  }

  return blocks;
}

const PROGRESSIVE_TOKEN_RE =
  /\{\{(?:[^{}]|\{[^{}]*\})*\}\}|\\frac\{(?:[^{}]|\{[^{}]*\})*\}\{(?:[^{}]|\{[^{}]*\})*\}|\\sqrt\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:vec|hat|bar|overline|overrightarrow)\{(?:[^{}]|\{[^{}]*\})*\}|\\[a-zA-Z]+|[\p{L}\p{N}\p{M}_^²³⁴¹⁰√.]+|[=+\-*/⇒⇔→<>≤≥≠,():;]+|\s+|./gu;

/**
 * Splits a board line into safe atomic tokens for smooth typewriter/pen reveal
 * without ever slicing mid-LaTeX command (e.g. `\frac{p}{q}`) or mid-highlight tag (`{{gold:...}}`).
 */
export function tokenizeBoardLineForReveal(text: string): string[] {
  const cleaned = String(text || '');
  if (!cleaned) return [];
  const rawTokens = cleaned.match(PROGRESSIVE_TOKEN_RE);
  if (!rawTokens || rawTokens.length === 0) return [cleaned];

  // Merge whitespace tokens onto the preceding word token so every revealed step advances visible ink
  const merged: string[] = [];
  for (const tok of rawTokens) {
    if (/^\s+$/.test(tok) && merged.length > 0) {
      merged[merged.length - 1] += tok;
    } else {
      merged.push(tok);
    }
  }
  return merged;
}
