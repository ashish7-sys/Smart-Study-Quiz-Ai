import React from 'react';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import {
  parseSvgViewBox,
  sanitizeInlineSvg,
  splitContentWithSvgBlocks,
  stripSvgBlocks,
} from '../utils/svgDiagramUtils';

/**
 * Converts stray raw HTML formatting tags (<mark>, <u>, <b>, <strong>, <br>)
 * into safe native RichAiText tokens so raw tags NEVER appear on screen.
 */
export function normalizeStrayHtmlFormatting(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, '==$1==')
    .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '__$1__')
    .replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:span|font|div|p)\b[^>]*>/gi, '');
}

const LEAD_TERM_COLOR_CYCLE = [
  'cyan',
  'gold',
  'green',
  'purple',
  'orange',
  'pink',
] as const;

/**
 * Automatically enriches plain Markdown bold labels, answers, formulas, exam tips,
 * warnings, and bullet/numbered lead-ins with rich multi-color & glow tokens so
 * Subject Section content (including all 600+ pre-seeded sections), Full Explain,
 * Ask Specific Doubt, AI Chat, and Device Assistant Popup all render with rich
 * color combinations.
 */
export function enrichMarkdownWithSemanticColors(raw: string): string {
  if (!raw) return '';
  let cycleIdx = 0;

  // 1. Enrich semantic bold labels like **Correct Answer:**, **Answer:**, **Formula:**, **Exam Tip:**, **Exception:**
  const withSemanticLabels = raw.replace(
    /\*\*([^*\n]{2,72}?)\*\*/g,
    (full, innerRaw: string) => {
      const inner = innerRaw.trim();
      if (!inner || inner.includes('{{') || inner.includes('}}')) {
        return full;
      }
      if (
        /^(?:correct\s+answer|verified\s+answer|final\s+answer|right\s+option|सही\s+उत्तर|उत्तर)\b/i.test(
          inner
        )
      ) {
        return `{{glow-green:${inner}}}`;
      }
      if (
        /^(?:ans(?:wer)?|solution|conclusion|result|advantage|merit|महत्व|निष्कर्ष|लाभ)\s*[:：-]?$/i.test(
          inner
        )
      ) {
        return `{{green:${inner}}}`;
      }
      if (
        /^(?:formula|equation|si\s+unit|unit|reaction|chemical\s+equation|derivation|सूत्र|मात्रक|समीकरण)\b/i.test(
          inner
        )
      ) {
        return `{{cyan:${inner}}}`;
      }
      if (
        /^(?:exam\s+tip|board\s+tip|memory\s+trick|shortcut|note|remember|key\s+takeaway|परीक्षा\s+टिप|विशेष\s+नोट|याद\s+रखें)\b/i.test(
          inner
        )
      ) {
        return `{{purple:${inner}}}`;
      }
      if (
        /^(?:common\s+mistake|mistake|warning|exception|trap|limitation|disadvantage|caution|सावधानी|अपवाद|गलती|सीमाएं)\b/i.test(
          inner
        )
      ) {
        return `{{pink:${inner}}}`;
      }
      if (
        /^(?:definition|law|theorem|principle|rule|concept|परिभाषा|नियम|सिद्धांत)\b/i.test(
          inner
        )
      ) {
        return `{{gold:${inner}}}`;
      }
      return full;
    }
  );

  // 2. Enrich bullet/numbered list lead-in terms (- **Term:** or 1. **Term:**) with a balanced multi-color cycle
  return withSemanticLabels.replace(
    /^(\s*(?:[-*•]|\d+[.)])\s+)\*\*([^*\n{}]{2,55}?)\*\*/gm,
    (_full, prefix: string, term: string) => {
      const color = LEAD_TERM_COLOR_CYCLE[cycleIdx % LEAD_TERM_COLOR_CYCLE.length];
      cycleIdx += 1;
      return `${prefix}{{${color}:${term.trim()}}}`;
    }
  );
}

/**
 * Full semantic color + glowing color allowlist (100% pure React classes, zero dangerouslySetInnerHTML).
 */
export const SEMANTIC_STYLE_MAP: Record<string, string> = {
  // Standard crisp colors
  green: 'font-display font-bold text-emerald-700 dark:text-emerald-400 tracking-tight',
  emerald: 'font-display font-bold text-emerald-700 dark:text-emerald-400 tracking-tight',
  blue: 'font-display font-bold text-blue-700 dark:text-sky-400 tracking-tight',
  cyan: 'font-display font-bold text-cyan-700 dark:text-cyan-300 tracking-tight',
  red: 'font-display font-bold text-red-700 dark:text-rose-400 tracking-tight',
  pink: 'font-display font-bold text-pink-700 dark:text-pink-400 tracking-tight',
  rose: 'font-display font-bold text-rose-700 dark:text-rose-400 tracking-tight',
  purple: 'font-display font-bold text-purple-700 dark:text-fuchsia-400 tracking-tight',
  violet: 'font-display font-bold text-violet-700 dark:text-violet-300 tracking-tight',
  orange: 'font-display font-bold text-orange-600 dark:text-orange-400 tracking-tight',
  amber: 'font-display font-bold text-amber-700 dark:text-amber-300 tracking-tight',
  gold: 'font-display font-bold text-amber-600 dark:text-yellow-300 tracking-tight',
  neon: 'font-display font-extrabold text-lime-600 dark:text-lime-300 tracking-tight',
  white: 'font-display font-bold text-slate-900 dark:text-white tracking-tight',
  black:
    'font-display font-extrabold text-black dark:text-slate-100 bg-slate-200/80 dark:bg-slate-800/90 px-1 rounded',
  bold: 'font-display font-extrabold text-slate-950 dark:text-white',
  highlight:
    'rounded-md bg-amber-300/45 px-1.5 py-0.5 font-bold text-slate-950 ring-1 ring-amber-400/50 dark:bg-amber-400/25 dark:text-amber-100',

  // Glowing variants (every core color with soft neon text glow)
  'glow-green':
    'font-display font-extrabold text-emerald-600 dark:text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.75)]',
  'glow-blue':
    'font-display font-extrabold text-blue-600 dark:text-sky-300 drop-shadow-[0_0_8px_rgba(56,189,248,0.75)]',
  'glow-cyan':
    'font-display font-extrabold text-cyan-600 dark:text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.8)]',
  'glow-red':
    'font-display font-extrabold text-red-600 dark:text-rose-400 drop-shadow-[0_0_8px_rgba(251,113,133,0.8)]',
  'glow-pink':
    'font-display font-extrabold text-pink-600 dark:text-pink-300 drop-shadow-[0_0_8px_rgba(244,114,182,0.8)]',
  'glow-purple':
    'font-display font-extrabold text-purple-600 dark:text-fuchsia-300 drop-shadow-[0_0_8px_rgba(217,70,239,0.8)]',
  'glow-orange':
    'font-display font-extrabold text-orange-600 dark:text-orange-300 drop-shadow-[0_0_8px_rgba(251,146,60,0.8)]',
  'glow-gold':
    'font-display font-extrabold text-amber-600 dark:text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.8)]',
  'glow-neon':
    'font-display font-extrabold text-lime-600 dark:text-lime-300 drop-shadow-[0_0_10px_rgba(163,230,53,0.85)]',
  'glow-white':
    'font-display font-extrabold text-slate-900 dark:text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.8)]',

  // Formula & Quote
  formula:
    'inline-block rounded-md border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[0.92em] font-semibold text-cyan-800 dark:border-cyan-400/35 dark:bg-cyan-500/15 dark:text-cyan-200',
  quote:
    'font-serif italic font-semibold text-indigo-800 dark:text-amber-200/95 tracking-normal',
};

function toSafeExternalUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function formatLinkLabel(label: string, safeUrl: string): string {
  const cleanLabel = label.trim();
  const normalizedLabel = cleanLabel.replace(/\/+$/, '');
  const normalizedUrl = safeUrl.replace(/\/+$/, '');
  if (!cleanLabel || normalizedLabel === normalizedUrl || /^https?:\/\//i.test(cleanLabel)) {
    try {
      const parsed = new URL(safeUrl);
      const host = parsed.hostname.replace(/^www\./i, '');
      const path = parsed.pathname.replace(/\/+$/, '');
      if (!path || path === '/') return host;
      const shortPath = path.length > 28 ? `${path.slice(0, 26)}…` : path;
      return `${host}${shortPath}`;
    } catch {
      return cleanLabel || safeUrl;
    }
  }
  return cleanLabel;
}

/**
 * Removes rich semantic markers so TTS audio read-aloud and plain-text copy sound completely natural.
 */
export function stripRichAiMarkup(raw: string): string {
  if (!raw) return '';
  let text = formatMathAndChemistry(
    normalizeStrayHtmlFormatting(stripSvgBlocks(raw, ' '))
  );
  // Iteratively unwrap {{tag:content}} safely up to 3 nesting levels
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/\{\{([a-zA-Z-]+):([\s\S]*?)\}\}/g, '$2');
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
      const cleanLabel = label.trim().replace(/\/+$/, '');
      const cleanUrl = url.trim().replace(/\/+$/, '');
      return cleanLabel === cleanUrl ? url : `${label} (${url})`;
    });
    text = text.replace(/==([\s\S]*?)==/g, '$1');
    text = text.replace(/__([\s\S]*?)__/g, '$1');
    text = text.replace(/\*\*([\s\S]*?)\*\*/g, '$1');
    text = text.replace(/`([^`]+)`/g, '$1');
  }
  return text
    .replace(/^([-*_])\1{2,}$/gm, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses inline semantic formatting safely into React elements (supports nesting up to depth 3):
 * - {{gold:text}} / {{cyan:text}} / {{green:text}} / {{glow-green:text}} / {{formula:text}} / {{quote:text}}
 * - [label](https://...) Markdown links & bare https:// URLs
 * - ==highlighted text==
 * - __underlined text__
 * - **bold text**
 * - `monospace code/formula`
 */
function parseInlineNodes(text: string, depth = 0, keyPrefix = 'n'): React.ReactNode[] {
  if (!text) return [];
  if (depth > 3) return [text];

  // Match the earliest valid token among our allowlisted semantic markers (including glow-* hyphenated keys) & safe http/https links
  const tokenRegex =
    /\{\{([a-zA-Z-]+):([^}]+)\}\}|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|==([^=\n]+)==|__([^_\n]+)__|\*\*([^*\n]+)\*\*|`([^`\n]+)`|(https?:\/\/[^\s<>()[\]]+)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${depth}-${idx++}`;

    if (match[1] && match[2] !== undefined) {
      const styleKey = match[1].toLowerCase();
      const cls = SEMANTIC_STYLE_MAP[styleKey];
      const inner = parseInlineNodes(match[2], depth + 1, key);
      if (cls) {
        nodes.push(
          <span key={key} className={cls}>
            {inner}
          </span>
        );
      } else {
        nodes.push(<React.Fragment key={key}>{inner}</React.Fragment>);
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      // [Label](https://...)
      const safeUrl = toSafeExternalUrl(match[4]);
      if (safeUrl) {
        const displayLabel = formatLinkLabel(match[3], safeUrl);
        nodes.push(
          <a
            key={key}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline font-semibold text-cyan-700 underline decoration-cyan-500/60 underline-offset-2 transition-colors hover:text-cyan-500 dark:text-cyan-300 dark:decoration-cyan-400/60 dark:hover:text-cyan-200 break-words"
          >
            {displayLabel}
          </a>
        );
      } else {
        nodes.push(match[3]);
      }
    } else if (match[5] !== undefined) {
      // ==Highlight==
      nodes.push(
        <mark
          key={key}
          className="rounded-md bg-amber-300/45 px-1.5 py-0.5 font-semibold text-slate-950 ring-1 ring-amber-400/40 dark:bg-amber-400/25 dark:text-amber-100 dark:ring-amber-300/35"
        >
          {parseInlineNodes(match[5], depth + 1, key)}
        </mark>
      );
    } else if (match[6] !== undefined) {
      // __Underline__
      nodes.push(
        <span
          key={key}
          className="font-medium underline decoration-fuchsia-500 decoration-2 underline-offset-4 dark:decoration-cyan-400"
        >
          {parseInlineNodes(match[6], depth + 1, key)}
        </span>
      );
    } else if (match[7] !== undefined) {
      // **Bold**
      nodes.push(
        <strong key={key} className="font-display font-bold text-slate-950 dark:text-white">
          {parseInlineNodes(match[7], depth + 1, key)}
        </strong>
      );
    } else if (match[8] !== undefined) {
      // `Code / Formula`
      nodes.push(
        <code
          key={key}
          className="rounded-md bg-slate-200/85 px-1.5 py-0.5 font-mono text-[0.9em] font-semibold text-purple-800 dark:bg-purple-950/85 dark:text-cyan-300"
        >
          {match[8]}
        </code>
      );
    } else if (match[9] !== undefined) {
      // Bare https://... URL (preserve trailing sentence punctuation outside the anchor)
      const rawMatched = match[9];
      const trailingMatch = rawMatched.match(/[.,;:!?]+$/);
      const trailing = trailingMatch ? trailingMatch[0] : '';
      const cleanRaw = trailing ? rawMatched.slice(0, -trailing.length) : rawMatched;
      const safeUrl = toSafeExternalUrl(cleanRaw);
      if (safeUrl) {
        nodes.push(
          <React.Fragment key={key}>
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline font-semibold text-cyan-700 underline decoration-cyan-500/60 underline-offset-2 transition-colors hover:text-cyan-500 dark:text-cyan-300 dark:decoration-cyan-400/60 dark:hover:text-cyan-200 break-words"
            >
              {formatLinkLabel(cleanRaw, safeUrl)}
            </a>
            {trailing}
          </React.Fragment>
        );
      } else {
        nodes.push(rawMatched);
      }
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

interface RichAiTextProps {
  content: string;
  className?: string;
  compact?: boolean;
}

/**
 * Responsive dark-theme card wrapper for a sanitized inline <svg> diagram.
 * Renders via a Blob object URL inside <img> OR strictly allowlist-sanitized SVG DOM so
 * scripts/event handlers can never execute in the page context while scaling crisply on mobile.
 */
function InlineSvgDiagramCard({ rawSvg }: { rawSvg: string }) {
  const { safeSvg, ariaLabel, width, height, imgDataUri } = React.useMemo(() => {
    const cleaned = sanitizeInlineSvg(rawSvg);
    if (!cleaned) {
      return { safeSvg: '', ariaLabel: 'Chapter diagram', width: 600, height: 350, imgDataUri: '' };
    }
    const vb = parseSvgViewBox(cleaned);
    const labelMatch = cleaned.match(/\baria-label\s*=\s*["']([^"']+)["']/i);
    const label = labelMatch?.[1]?.trim() || 'Chapter diagram';

    // Explicit numeric width/height on root <svg> guarantees exact intrinsic aspect ratio in <img>
    // across Chromium, Safari, and Android WebView (unlike height="auto" which can collapse to 0px).
    const sizedSvg = cleaned.replace(/<svg\b([^>]*)>/i, (_full, attrsRaw: string) => {
      const stripped = attrsRaw
        .replace(/\s*\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\s*\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return `<svg${stripped} width="${vb.width}" height="${vb.height}">`;
    });

    const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg)}`;
    return {
      safeSvg: cleaned,
      ariaLabel: label,
      width: vb.width,
      height: vb.height,
      imgDataUri: uri,
    };
  }, [rawSvg]);

  if (!safeSvg || !imgDataUri) return null;

  return (
    <figure className="my-3 w-full overflow-hidden rounded-2xl border border-purple-500/35 bg-[#0f172a] p-2.5 shadow-lg shadow-purple-950/30 dark:border-cyan-400/25">
      <img
        src={imgDataUri}
        alt={ariaLabel}
        width={width}
        height={height}
        decoding="async"
        className="block h-auto max-h-[440px] w-full max-w-full rounded-xl object-contain"
      />
    </figure>
  );
}

function renderMarkdownChunk(
  chunk: string,
  segmentKey: string,
  compact: boolean
): React.ReactNode[] {
  const formatted = formatMathAndChemistry(
    enrichMarkdownWithSemanticColors(normalizeStrayHtmlFormatting(chunk || ''))
  );
  const lines = formatted.split(/\r?\n/);
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const key = `${segmentKey}-${i}`;

    if (!trimmed) {
      nodes.push(<div key={key} className={compact ? 'h-1' : 'h-1.5'} />);
      i += 1;
      continue;
    }

    // Horizontal divider (--- / *** / ___)
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      nodes.push(
        <hr
          key={key}
          className="my-2.5 border-slate-200/80 dark:border-purple-500/25"
        />
      );
      i += 1;
      continue;
    }

    // Markdown table block (header | separator | rows)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (rowStr: string): string[] =>
        rowStr
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 1) {
        rows.push(parseCells(lines[i]));
        i += 1;
      }

      nodes.push(
        <div
          key={key}
          className="my-2.5 w-full overflow-x-auto rounded-xl border border-purple-400/25 bg-[#0f0a28]/70"
        >
          <table className="w-full min-w-[320px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-purple-400/25 bg-purple-900/45 text-cyan-200">
                {headers.map((h, hIdx) => (
                  <th key={`${key}-th-${hIdx}`} className="px-3 py-2 font-display font-bold">
                    {parseInlineNodes(h, 0, `${key}-th-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-purple-400/15">
              {rows.map((row, rIdx) => (
                <tr key={`${key}-tr-${rIdx}`} className="odd:bg-white/[0.02]">
                  {headers.map((_h, cIdx) => (
                    <td
                      key={`${key}-td-${rIdx}-${cIdx}`}
                      className="px-3 py-2 align-top leading-relaxed text-indigo-100/90"
                    >
                      {parseInlineNodes(row[cIdx] ?? '', 0, `${key}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Heading 3 (###)
    if (trimmed.startsWith('### ')) {
      nodes.push(
        <h4
          key={key}
          className="pt-1.5 font-display text-[0.95rem] font-bold tracking-tight text-purple-700 dark:text-fuchsia-300"
        >
          {parseInlineNodes(trimmed.slice(4), 0, `h3-${key}`)}
        </h4>
      );
      i += 1;
      continue;
    }

    // Heading 1 & 2 (# / ##)
    if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
      const text = trimmed.replace(/^#{1,2}\s+/, '');
      nodes.push(
        <h3
          key={key}
          className="mt-2.5 border-b border-purple-500/20 pb-1 font-display text-base font-extrabold tracking-tight text-slate-950 dark:border-cyan-400/25 dark:text-cyan-200"
        >
          {parseInlineNodes(text, 0, `h2-${key}`)}
        </h3>
      );
      i += 1;
      continue;
    }

    // Callout / Tip blockquote (> ...)
    if (trimmed.startsWith('> ')) {
      nodes.push(
        <div
          key={key}
          className="my-1.5 rounded-r-xl border-l-3 border-amber-500 bg-amber-500/10 px-3 py-2 text-[0.94em] leading-relaxed text-slate-800 dark:border-amber-400 dark:bg-amber-400/10 dark:text-amber-100"
        >
          {parseInlineNodes(trimmed.slice(2), 0, `bq-${key}`)}
        </div>
      );
      i += 1;
      continue;
    }

    // Bullet list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const body = trimmed.replace(/^[-*•]\s+/, '');
      nodes.push(
        <div key={key} className="flex items-start gap-2 pl-1">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-purple-500 dark:bg-fuchsia-400" />
          <p className="min-w-0 flex-1 leading-relaxed">
            {parseInlineNodes(body, 0, `ul-${key}`)}
          </p>
        </div>
      );
      i += 1;
      continue;
    }

    // Numbered list (1. / 1))
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+[.)])\s+(.*)$/);
      nodes.push(
        <div key={key} className="flex items-start gap-2 pl-1">
          <span className="mt-0.5 shrink-0 font-mono text-xs font-bold text-purple-700 dark:text-cyan-300">
            {m?.[1]}
          </span>
          <p className="min-w-0 flex-1 leading-relaxed">
            {parseInlineNodes(m?.[2] ?? trimmed, 0, `ol-${key}`)}
          </p>
        </div>
      );
      i += 1;
      continue;
    }

    nodes.push(
      <p key={key} className="leading-relaxed">
        {parseInlineNodes(rawLine, 0, `p-${key}`)}
      </p>
    );
    i += 1;
  }

  return nodes;
}

export function RichAiText({ content, className = '', compact = false }: RichAiTextProps) {
  const segments = React.useMemo(() => splitContentWithSvgBlocks(content || ''), [content]);

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}>
      {segments.map((seg, idx) =>
        seg.kind === 'svg' ? (
          <InlineSvgDiagramCard key={`svg-${idx}`} rawSvg={seg.content} />
        ) : (
          <React.Fragment key={`md-${idx}`}>
            {renderMarkdownChunk(seg.content, `seg-${idx}`, compact)}
          </React.Fragment>
        )
      )}
    </div>
  );
}
