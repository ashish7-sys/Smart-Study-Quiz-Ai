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
 * (a common glitch from small models, e.g. "प्याس", "सूरجमुखी", "विद्युوت").
 */
export const FOREIGN_SCRIPT_BLEED_REGEX = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u4E00-\u9FFF]/;

/**
 * Prevents right-edge text clipping in inline SVGs (e.g. "तंत्रिका अंत:ग्रथन (Axon" getting cut off).
 * If a <text> element has x >= 445 without text-anchor, shifts it to text-anchor="end" at x <= 576.
 */
export function clampSvgRightEdgeText(svg: string): string {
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

  let text = String(rawMarkdown).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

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

    // Put "Exam Tip:" / "Marking Tip:" / "AI Study Tip:" into its own clean blockquote line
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
