export interface ContentSegment {
  kind: 'markdown' | 'svg';
  content: string;
}

const SVG_FONT_FAMILY =
  '"Noto Sans Devanagari", "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif';

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'defs',
  'marker',
  'lineargradient',
  'radialgradient',
  'stop',
  'g',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'title',
  'desc',
  'clippath',
  'mask',
  'pattern',
  'style',
  'use',
]);

/**
 * Extracts raw <svg>...</svg> blocks AND accidental fenced ```svg / ```xml code blocks
 * containing an <svg>, returning ordered markdown and svg segments.
 */
export function splitContentWithSvgBlocks(rawContent: string): ContentSegment[] {
  if (!rawContent) return [];

  // Normalize fenced ```svg or ```xml blocks that wrap an <svg>...</svg>
  const normalized = rawContent.replace(
    /```(?:svg|xml|html)?\s*\r?\n([\s\S]*?<svg\b[\s\S]*?<\/svg>[\s\S]*?)\r?\n```/gi,
    (_full, inner: string) => `\n${inner.trim()}\n`
  );

  const svgRegex = /<svg\b[^>]*>[\s\S]*?<\/svg>/gi;
  const segments: ContentSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = svgRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      const md = normalized.slice(lastIndex, match.index);
      if (md.trim()) {
        segments.push({ kind: 'markdown', content: md });
      }
    }
    segments.push({ kind: 'svg', content: match[0] });
    lastIndex = svgRegex.lastIndex;
  }

  if (lastIndex < normalized.length) {
    const tail = normalized.slice(lastIndex);
    if (tail.trim()) {
      segments.push({ kind: 'markdown', content: tail });
    }
  }

  return segments.length > 0 ? segments : [{ kind: 'markdown', content: rawContent }];
}

/**
 * Strips inline <svg>...</svg> blocks for plain-text copy or TTS read-aloud.
 */
export function stripSvgBlocks(rawContent: string, replacement = ''): string {
  if (!rawContent) return '';
  return rawContent
    .replace(/```(?:svg|xml|html)?\s*\r?\n[\s\S]*?<svg\b[\s\S]*?<\/svg>[\s\S]*?\r?\n```/gi, replacement)
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, replacement);
}

/**
 * Sanitizes CSS inside inline SVG <style> blocks to prevent @import / external URL / expression injection.
 */
function sanitizeSvgStyleBlock(css: string): string {
  return css
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:)[^)]*\)/gi, 'none');
}

/**
 * Security-first sanitizer & responsive normalizer for AI-generated inline <svg>.
 * Uses strict tag allowlisting, event-handler stripping, and URI scheme filtering.
 * Safe to run in both browser and Node.js environments.
 */
export function sanitizeInlineSvg(rawSvg: string): string {
  if (!rawSvg || !/<svg\b/i.test(rawSvg)) return '';

  let svg = rawSvg.trim();

  // 1. Strip dangerous paired & self-closing elements completely (including contents)
  svg = svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(
      /<(?:iframe|object|embed|link|meta|base|audio|video|animate|animateTransform|animateMotion|set|handler|listener|image|a)\b[^>]*>[\s\S]*?<\/(?:iframe|object|embed|link|meta|base|audio|video|animate|animateTransform|animateMotion|set|handler|listener|image|a)>/gi,
      ''
    )
    .replace(
      /<(?:iframe|object|embed|link|meta|base|animate|animateTransform|animateMotion|set|handler|listener|image)\b[^>]*\/?>/gi,
      ''
    );

  // 2. Sanitize any <style> contents to disallow @import / remote url() / expression()
  svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
    const cleanCss = sanitizeSvgStyleBlock(css || '');
    return `<style>${cleanCss}</style>`;
  });

  // 3. Enforce strict SVG element tag allowlist (drop unknown/HTML tags safely)
  svg = svg.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)([^>]*)>/g, (full, slash: string, tag: string, rawAttrs: string) => {
    const lowerTag = tag.toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(lowerTag)) {
      return '';
    }
    if (slash === '/') {
      return `</${tag}>`;
    }

    // Strip all on* event handlers (quoted or unquoted), unsafe hrefs, and unsafe style/url values
    let attrs = (rawAttrs || '')
      .replace(/\s+on[a-zA-Z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+style\s*=\s*(?:"[^"]*(?:javascript:|vbscript:|data:|expression\(|url\s*\(\s*['"]?\s*https?:)[^"]*"|'[^']*(?:javascript:|vbscript:|data:|expression\(|url\s*\(\s*['"]?\s*https?:)[^']*')/gi, '')
      .replace(
        /\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        (hrefFull, dq: string | undefined, sq: string | undefined, uq: string | undefined) => {
          const val = (dq ?? sq ?? uq ?? '').trim();
          // Allow ONLY local SVG fragment references (#id) — never external URLs or javascript:/data:
          if (/^#[a-zA-Z0-9_-]+$/.test(val)) {
            return hrefFull;
          }
          return '';
        }
      )
      .replace(/url\(\s*['"]?\s*(?:javascript:|vbscript:|data:|https?:)[^)]+\)/gi, 'none');

    return `<${tag}${attrs}>`;
  });

  // Confirm root <svg> survived sanitization
  if (!/^<svg\b/i.test(svg.trim()) || !/<\/svg>\s*$/i.test(svg.trim())) {
    const match = svg.match(/<svg\b[^>]*>[\s\S]*?<\/svg>/i);
    if (!match) return '';
    svg = match[0];
  }

  // 4. Normalize root <svg ...> attributes for mobile responsiveness & XML validity
  svg = svg.replace(/<svg\b([^>]*)>/i, (_full, attrsRaw: string) => {
    let attrs = attrsRaw || '';

    if (!/\bxmlns\s*=/i.test(attrs)) {
      attrs += ' xmlns="http://www.w3.org/2000/svg"';
    }

    if (!/\bviewBox\s*=/i.test(attrs)) {
      const wMatch = attrs.match(/\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const hMatch = attrs.match(/\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const w = wMatch ? Math.max(200, Math.round(Number(wMatch[1]))) : 600;
      const h = hMatch ? Math.max(140, Math.round(Number(hMatch[1]))) : 350;
      attrs += ` viewBox="0 0 ${w} ${h}"`;
    }

    attrs = attrs
      .replace(/\s*\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bpreserveAspectRatio\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

    attrs += ' width="100%" height="auto" preserveAspectRatio="xMidYMid meet"';

    if (!/\brole\s*=/i.test(attrs)) {
      attrs += ' role="img"';
    }

    return `<svg${attrs}>`;
  });

  // 5. Inject crisp Devanagari + Latin font fallback if no <style> exists
  if (!/<style\b/i.test(svg)) {
    svg = svg.replace(
      /(<svg\b[^>]*>)/i,
      `$1<style>text{font-family:${SVG_FONT_FAMILY};}</style>`
    );
  }

  // 6. Escape stray unescaped ampersands (& -> &amp;) so strict image/svg+xml parsers never fail
  svg = svg.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');

  return svg;
}

/**
 * Parses viewBox aspect ratio (width / height) from an SVG string for PDF layout sizing.
 */
export function parseSvgViewBox(svg: string): { width: number; height: number } {
  const vbMatch = svg.match(
    /\bviewBox\s*=\s*["']\s*[-+]?\d*\.?\d+[\s,]+[-+]?\d*\.?\d+[\s,]+(\d*\.?\d+)[\s,]+(\d*\.?\d+)\s*["']/i
  );
  if (vbMatch) {
    const width = Math.max(100, Number(vbMatch[1]) || 600);
    const height = Math.max(80, Number(vbMatch[2]) || 350);
    return { width, height };
  }
  return { width: 600, height: 350 };
}

function isLikelyAsciiArtLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;

  // Classic physics/mirror/circuit/flowchart ASCII primitives
  if (
    /\\\|\/|\/\|\\/.test(trimmed) ||
    /\/{4,}|\\{4,}/.test(trimmed) ||
    /={5,}/.test(trimmed) ||
    /\*{4,}/.test(trimmed) ||
    /\+[-=]{3,}\+/.test(trimmed) ||
    /[-=]{3,}>|<[-=]{3,}/.test(trimmed) ||
    /[\/\\]\s{2,}[\/\\]/.test(trimmed) ||
    /\|\s{3,}\|/.test(trimmed) ||
    /\(\s*---\s*\)|---\[.*\]---/.test(trimmed)
  ) {
    return true;
  }

  // High ratio of box/ray drawing punctuation characters
  const drawingChars = (trimmed.match(/[\\/|_\-=+^v<>┌┐└┘─│┬┴┼═║]/g) || []).length;
  return drawingChars >= 6 && drawingChars / trimmed.length >= 0.45;
}

function hasAsciiArtSignature(block: string): boolean {
  const lines = block.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return false;
  let artLineCount = 0;
  for (const line of lines) {
    if (isLikelyAsciiArtLine(line)) {
      artLineCount += 1;
    }
  }
  return artLineCount >= 2 || /\\\|\/|\/{4,}|\\{4,}|\+[-=]{3,}\+/.test(block);
}

/**
 * Detects whether a chapter section contains broken ASCII text-art diagrams
 * while avoiding false positives on Markdown tables, horizontal rules, or valid inline <svg>.
 */
export function containsAsciiDiagram(rawContent: string): boolean {
  if (!rawContent || rawContent.trim().length < 20) return false;

  // Ignore valid inline SVG blocks when scanning for ASCII art
  const withoutSvg = stripSvgBlocks(rawContent, '\n');

  // 1. Check fenced code blocks (non-svg) for ASCII art patterns
  const fencedRegex = /```([a-zA-Z0-9_-]*)\s*\r?\n([\s\S]*?)```/g;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fencedRegex.exec(withoutSvg)) !== null) {
    const lang = (fenceMatch[1] || '').toLowerCase();
    const block = fenceMatch[2] || '';
    if (lang === 'svg' || lang === 'xml') continue;

    if (hasAsciiArtSignature(block)) {
      return true;
    }
  }

  // 2. Check outside code fences for multi-line ASCII diagram clusters or explicit box borders
  const nonFenceLines = withoutSvg.replace(/```[\s\S]*?```/g, '\n').split(/\r?\n/);
  let consecutiveArtLines = 0;

  for (const line of nonFenceLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      consecutiveArtLines = 0;
      continue;
    }

    // Explicit ASCII box borders (+---+) or ray crossbars (\|/) never occur in normal prose/Markdown
    if (/\+[-=]{3,}\+/.test(trimmed) || /\\\|\/|\/\|\\/.test(trimmed)) {
      return true;
    }

    // Skip standard Markdown horizontal rules and standard Markdown table rows/separators
    // (but do NOT skip rows containing ASCII arrows like -----> or <-----)
    const isAsciiArrowLine = /[-=]{3,}>|<[-=]{3,}/.test(trimmed);
    if (
      /^([-*_])\1{2,}$/.test(trimmed) ||
      (!isAsciiArrowLine && /^\|.*\|$/.test(trimmed)) ||
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(trimmed)
    ) {
      consecutiveArtLines = 0;
      continue;
    }

    if (isLikelyAsciiArtLine(line)) {
      consecutiveArtLines += 1;
      if (consecutiveArtLines >= 2) {
        return true;
      }
    } else {
      consecutiveArtLines = 0;
    }
  }

  return false;
}
