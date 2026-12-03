import React from 'react';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';

/**
 * Strict allowlist of semantic rich-text style tokens that AI can use via {{token:text}}.
 * Rendered purely via React nodes (ZERO dangerouslySetInnerHTML / raw HTML) for complete safety.
 */
const SEMANTIC_STYLE_MAP: Record<string, string> = {
  gold: 'font-display font-bold text-amber-700 dark:text-amber-300 tracking-tight',
  amber: 'font-display font-bold text-amber-700 dark:text-amber-300 tracking-tight',
  cyan: 'font-display font-bold text-cyan-700 dark:text-cyan-300 tracking-tight',
  blue: 'font-display font-bold text-blue-700 dark:text-sky-300 tracking-tight',
  green: 'font-display font-bold text-emerald-700 dark:text-emerald-300 tracking-tight',
  emerald: 'font-display font-bold text-emerald-700 dark:text-emerald-300 tracking-tight',
  pink: 'font-display font-bold text-rose-700 dark:text-rose-300 tracking-tight',
  rose: 'font-display font-bold text-rose-700 dark:text-rose-300 tracking-tight',
  red: 'font-display font-bold text-red-700 dark:text-rose-300 tracking-tight',
  purple: 'font-display font-bold text-purple-700 dark:text-fuchsia-300 tracking-tight',
  violet: 'font-display font-bold text-violet-700 dark:text-violet-300 tracking-tight',
  formula:
    'inline-block rounded-md border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[0.92em] font-semibold text-cyan-800 dark:border-cyan-400/35 dark:bg-cyan-500/15 dark:text-cyan-200',
  quote:
    'font-serif italic font-semibold text-indigo-800 dark:text-amber-200/95 tracking-normal',
};

/**
 * Removes rich semantic markers so TTS audio read-aloud and plain-text copy sound completely natural.
 */
export function stripRichAiMarkup(raw: string): string {
  if (!raw) return '';
  let text = formatMathAndChemistry(raw);
  // Iteratively unwrap {{tag:content}} safely up to 3 nesting levels
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/\{\{([a-zA-Z]+):([\s\S]*?)\}\}/g, '$2');
    text = text.replace(/==([\s\S]*?)==/g, '$1');
    text = text.replace(/__([\s\S]*?)__/g, '$1');
    text = text.replace(/\*\*([\s\S]*?)\*\*/g, '$1');
    text = text.replace(/`([^`]+)`/g, '$1');
  }
  return text.replace(/^#{1,4}\s+/gm, '').replace(/^>\s?/gm, '').trim();
}

/**
 * Parses inline semantic formatting safely into React elements (supports nesting up to depth 3):
 * - {{gold:text}} / {{cyan:text}} / {{green:text}} / {{pink:text}} / {{purple:text}} / {{formula:text}} / {{quote:text}}
 * - ==highlighted text==
 * - __underlined text__
 * - **bold text**
 * - `monospace code/formula`
 */
function parseInlineNodes(text: string, depth = 0, keyPrefix = 'n'): React.ReactNode[] {
  if (!text) return [];
  if (depth > 3) return [text];

  // Match the earliest valid token among our allowlisted semantic markers
  const tokenRegex =
    /\{\{(gold|amber|cyan|blue|green|emerald|pink|rose|red|purple|violet|formula|quote):([^}]+)\}\}|==([^=\n]+)==|__([^_\n]+)__|\*\*([^*\n]+)\*\*|`([^`\n]+)`/g;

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
    } else if (match[3] !== undefined) {
      // ==Highlight==
      nodes.push(
        <mark
          key={key}
          className="rounded-md bg-amber-300/45 px-1.5 py-0.5 font-semibold text-slate-950 ring-1 ring-amber-400/40 dark:bg-amber-400/25 dark:text-amber-100 dark:ring-amber-300/35"
        >
          {parseInlineNodes(match[3], depth + 1, key)}
        </mark>
      );
    } else if (match[4] !== undefined) {
      // __Underline__
      nodes.push(
        <span
          key={key}
          className="font-medium underline decoration-fuchsia-500 decoration-2 underline-offset-4 dark:decoration-cyan-400"
        >
          {parseInlineNodes(match[4], depth + 1, key)}
        </span>
      );
    } else if (match[5] !== undefined) {
      // **Bold**
      nodes.push(
        <strong key={key} className="font-display font-bold text-slate-950 dark:text-white">
          {parseInlineNodes(match[5], depth + 1, key)}
        </strong>
      );
    } else if (match[6] !== undefined) {
      // `Code / Formula`
      nodes.push(
        <code
          key={key}
          className="rounded-md bg-slate-200/85 px-1.5 py-0.5 font-mono text-[0.9em] font-semibold text-purple-800 dark:bg-purple-950/85 dark:text-cyan-300"
        >
          {match[6]}
        </code>
      );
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

export function RichAiText({ content, className = '', compact = false }: RichAiTextProps) {
  const formatted = formatMathAndChemistry(content || '');
  const lines = formatted.split(/\r?\n/);

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}>
      {lines.map((rawLine, lineIdx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={lineIdx} className={compact ? 'h-1' : 'h-1.5'} />;
        }

        // Heading 3 (###)
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={lineIdx}
              className="pt-1.5 font-display text-[0.95rem] font-bold tracking-tight text-purple-700 dark:text-fuchsia-300"
            >
              {parseInlineNodes(trimmed.slice(4), 0, `h3-${lineIdx}`)}
            </h4>
          );
        }

        // Heading 1 & 2 (# / ##)
        if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
          const text = trimmed.replace(/^#{1,2}\s+/, '');
          return (
            <h3
              key={lineIdx}
              className="mt-2.5 border-b border-purple-500/20 pb-1 font-display text-base font-extrabold tracking-tight text-slate-950 dark:border-cyan-400/25 dark:text-cyan-200"
            >
              {parseInlineNodes(text, 0, `h2-${lineIdx}`)}
            </h3>
          );
        }

        // Callout / Tip blockquote (> ...)
        if (trimmed.startsWith('> ')) {
          return (
            <div
              key={lineIdx}
              className="my-1.5 rounded-r-xl border-l-3 border-amber-500 bg-amber-500/10 px-3 py-2 text-[0.94em] leading-relaxed text-slate-800 dark:border-amber-400 dark:bg-amber-400/10 dark:text-amber-100"
            >
              {parseInlineNodes(trimmed.slice(2), 0, `bq-${lineIdx}`)}
            </div>
          );
        }

        // Bullet list (- / * / •)
        if (/^[-*•]\s+/.test(trimmed)) {
          const body = trimmed.replace(/^[-*•]\s+/, '');
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-purple-500 dark:bg-fuchsia-400" />
              <p className="min-w-0 flex-1 leading-relaxed">
                {parseInlineNodes(body, 0, `ul-${lineIdx}`)}
              </p>
            </div>
          );
        }

        // Numbered list (1. / 1))
        if (/^\d+[.)]\s+/.test(trimmed)) {
          const m = trimmed.match(/^(\d+[.)])\s+(.*)$/);
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-1">
              <span className="mt-0.5 shrink-0 font-mono text-xs font-bold text-purple-700 dark:text-cyan-300">
                {m?.[1]}
              </span>
              <p className="min-w-0 flex-1 leading-relaxed">
                {parseInlineNodes(m?.[2] ?? trimmed, 0, `ol-${lineIdx}`)}
              </p>
            </div>
          );
        }

        return (
          <p key={lineIdx} className="leading-relaxed">
            {parseInlineNodes(rawLine, 0, `p-${lineIdx}`)}
          </p>
        );
      })}
    </div>
  );
}
