# StudyQuiz AI — Inline SVG Chapter Diagrams Upgrade (Prompt + TypeScript Reference Code)

> **How to use in Google AI Studio:** Paste this entire file (or upload it) into AI Studio with a lightweight model (e.g., Gemini Flash). The prompt at the top gives flexible integration instructions, and the TypeScript modules below provide the complete implementation logic so the model does not waste quota designing from scratch.

---

## AI Studio Implementation Prompt (Copy & Paste)

You are updating the **StudyQuiz AI** repository to completely replace broken ASCII text-art diagrams (`\|/`, `////`, `====`, `---`, `***`, `+---+`) in chapter study content with clean, responsive, dark-theme inline `<svg>` diagrams across the backend generator, frontend renderer, PDF exporter, and shared cloud database.

### Flexible Integration Rules
1. **Locate files automatically in the live repo:** The file paths mentioned in the reference modules below are suggestions based on the current codebase structure. Search the repository to find the exact matching files (backend chapter AI prompts, auto-generator/store, `RichAiText`, chapter PDF exporter, Firestore sync, and `SubjectsWorkspace`) and adapt all imports, types, and function signatures to match the live codebase.
2. **Adapt instead of blind copy-paste:** Do NOT treat the reference code as a rigid 100% copy-paste lock. Merge cleanly with existing code, preserve all existing working features, styling, and tests, and adjust variable/type names wherever the live repo differs.
3. **Implement all 5 parts cleanly:**
   - **Part 1 (Shared SVG & ASCII Utility):** Add ASCII-art detection (`containsAsciiDiagram`), safe inline SVG sanitization (`sanitizeInlineSvg`), and markdown/SVG block extraction (`splitContentWithSvgBlocks`) usable on both frontend and backend.
   - **Part 2 (Backend Prompts & Auto-Regeneration):** Update chapter content-generation system prompts to strictly ban ASCII diagrams and emit dark-theme responsive inline `<svg>` diagrams with Hindi/English labels matching the chapter language. Add a post-generation guard (max 1 repair retry if ASCII art appears) and a background/startup check to auto-regenerate saved sections that still contain ASCII diagrams (including Physics Chapter 1: Reflection of Light).
   - **Part 3 (Frontend Mobile & Dark-Theme Rendering):** Update `RichAiText` so inline `<svg>` blocks (and accidental fenced ` ```svg ` blocks) render as crisp, responsive, dark-purple/navy diagram cards (`width="100%"`, `height="auto"`), while `stripRichAiMarkup` strips `<svg>` markup so TTS read-aloud stays natural.
   - **Part 4 (PDF Export):** Upgrade the chapter PDF generator so both **Complete Chapter PDF** and **Individual Section PDFs** (and ZIP packages) rasterize inline `<svg>` blocks cleanly onto the A4 canvas with proper page-break spacing.
   - **Part 5 (Cloud Sync & Auto-Upgrade):** Update Firestore cloud sync (`/subjectChapterSections`) and `SubjectsWorkspace` so SVG-upgraded sections replace older ASCII-containing sections in the shared global database (even if previously marked `VERIFIED`), and automatically queue regeneration when a user opens an existing chapter containing ASCII diagrams (with a deduplication guard so it never loops).
4. **Verify build:** Run TypeScript typecheck / existing tests after integrating and fix any import or type mismatches.

---

## Reference TypeScript Implementation Modules

### Module 1: Shared SVG Sanitizer, Extractor & ASCII Diagram Detector
*Suggested location: `src/utils/svgDiagramUtils.ts` (can also be imported or mirrored by backend files under `server/`)*

```ts
export interface ContentSegment {
  kind: 'markdown' | 'svg';
  content: string;
}

const DEFAULT_SVG_VIEWBOX = '0 0 600 350';
const SVG_FONT_FAMILY =
  '"Noto Sans Devanagari", "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif';

/**
 * Extracts raw <svg>...</svg> blocks AND accidental fenced ```svg / ```xml code blocks
 * containing an <svg>, returning ordered markdown and svg segments.
 */
export function splitContentWithSvgBlocks(rawContent: string): ContentSegment[] {
  if (!rawContent) return [];

  // Normalize fenced ```svg or ```xml blocks that wrap a single <svg>...</svg>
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
 * Security-first sanitizer & responsive normalizer for AI-generated inline <svg>.
 * Safe to run in both browser and Node.js environments (pure regex/string sanitization).
 */
export function sanitizeInlineSvg(rawSvg: string): string {
  if (!rawSvg || !/<svg\b/i.test(rawSvg)) return '';

  let svg = rawSvg.trim();

  // 1. Strip dangerous tags completely
  svg = svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(?:iframe|object|embed|link|meta|base|audio|video)\b[^>]*>[\s\S]*?<\/(?:iframe|object|embed|link|meta|base|audio|video)>/gi, '')
    .replace(/<(?:iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '');

  // 2. Strip inline event handlers (onload, onclick, onerror, etc.) and javascript:/data: URIs
  svg = svg
    .replace(/\s+on[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi, '')
    .replace(/url\(\s*['"]?\s*(?:javascript|data):[^)]+\)/gi, 'none');

  // 3. Normalize root <svg ...> attributes for mobile responsiveness & XML validity
  svg = svg.replace(/<svg\b([^>]*)>/i, (_full, attrsRaw: string) => {
    let attrs = attrsRaw || '';

    // Ensure XML namespace (required for Blob/Image rasterization in PDF export)
    if (!/\bxmlns\s*=/i.test(attrs)) {
      attrs += ' xmlns="http://www.w3.org/2000/svg"';
    }

    // Ensure viewBox exists (infer from numeric width/height if present, else default 0 0 600 350)
    if (!/\bviewBox\s*=/i.test(attrs)) {
      const wMatch = attrs.match(/\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const hMatch = attrs.match(/\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const w = wMatch ? Math.max(200, Math.round(Number(wMatch[1]))) : 600;
      const h = hMatch ? Math.max(140, Math.round(Number(hMatch[1]))) : 350;
      attrs += ` viewBox="0 0 ${w} ${h}"`;
    }

    // Force responsive sizing for mobile screens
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

  // 4. Inject crisp Devanagari + Latin font fallback if no <style> exists
  if (!/<style\b/i.test(svg)) {
    svg = svg.replace(
      /(<svg\b[^>]*>)/i,
      `$1<style>text{font-family:${SVG_FONT_FAMILY};}</style>`
    );
  }

  return svg;
}

/**
 * Parses viewBox aspect ratio (width / height) from an SVG string for PDF layout sizing.
 */
export function parseSvgViewBox(svg: string): { width: number; height: number } {
  const vbMatch = svg.match(/\bviewBox\s*=\s*["']\s*[-+]?\d*\.?\d+[\s,]+[-+]?\d*\.?\d+[\s,]+(\d*\.?\d+)[\s,]+(\d*\.?\d+)\s*["']/i);
  if (vbMatch) {
    const width = Math.max(100, Number(vbMatch[1]) || 600);
    const height = Math.max(80, Number(vbMatch[2]) || 350);
    return { width, height };
  }
  return { width: 600, height: 350 };
}

/**
 * Detects whether a chapter section contains broken ASCII text-art diagrams
 * (e.g. ray diagrams, mirrors, circuits, flowcharts drawn with \|/, ////, ====, +---+, etc.)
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

  // 2. Check outside code fences for multi-line ASCII diagram clusters
  const nonFenceLines = withoutSvg.replace(/```[\s\S]*?```/g, '\n').split(/\r?\n/);
  let consecutiveArtLines = 0;

  for (const line of nonFenceLines) {
    const trimmed = line.trim();
    // Skip blank lines, standard Markdown horizontal rules, and standard Markdown table rows/separators
    if (
      !trimmed ||
      /^([-*_])\1{2,}$/.test(trimmed) ||
      /^\|.*\|$/.test(trimmed) ||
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

function isLikelyAsciiArtLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;

  // Classic physics/mirror/circuit ASCII primitives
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
```

---

### Module 2: Backend Prompt Directive, Post-Generation Guard & Auto-Regeneration Scanner
*Suggested locations: `server/subjectsAi.ts` and `server/subjectsAutoGenerator.ts` (adapt to your live backend chapter generation & background worker files)*

```ts
import { containsAsciiDiagram, sanitizeInlineSvg, splitContentWithSvgBlocks } from '../src/utils/svgDiagramUtils';

/**
 * Append this directive to ALL chapter/section content-generation system prompts
 * (especially full_explanation, main_topic, key_points, important_questions, short_notes_quick_revision).
 */
export const INLINE_SVG_DIAGRAM_PROMPT_RULES = `
STRICT DIAGRAM & VISUALIZATION RULES (INLINE SVG ONLY — ZERO ASCII ART):
1. STRICTLY BAN ASCII DIAGRAMS:
   - NEVER output ASCII art, text drawings, or monospace schematics (such as \\|/, ////, \\\\\\\\, ====, ---->, +---+, |   |, ***, or code-fenced text diagrams) for mirrors, lenses, ray diagrams, circuits, magnetic fields, biology structures, geometry figures, or flowcharts.
2. USE CLEAN RESPONSIVE INLINE <svg> BLOCKS:
   - Whenever a concept benefits from a visual (Ray diagrams, Reflection/Refraction, Spherical Mirrors & Lenses, Electric Circuits, Magnetic Field Lines, Biology diagrams, Geometry figures, Flowcharts), embed a clean, accurate, self-contained inline <svg>...</svg> block directly inside the Markdown content (do NOT wrap it inside \`\`\` code fences).
3. MOBILE & DARK-THEME SVG STYLING (StudyQuiz AI Theme):
   - Always include: xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 350" width="100%" height="auto"
   - Draw a dark-navy/purple rounded backdrop rect: <rect x="0" y="0" width="600" height="350" rx="16" fill="#0f172a" stroke="#6d28d9" stroke-width="1.5"/>
   - Use high-contrast strokes & fills that pop on dark purple/navy backgrounds:
     • Primary rays / axes / circuit wires: Bright Cyan (#38bdf8)
     • Reflected / refracted rays / highlights / current arrows: Bright Yellow (#facc15)
     • Mirrors / lenses / main outlines / labels: Crisp White (#f8fafc)
     • Angles / normal lines / focal points / key callouts: Magenta (#f472b6)
     • Secondary accents / positive results / biology highlights: Emerald (#34d399)
   - Include <defs><marker> arrowheads for all light rays, current directions, and field lines.
   - Use readable labels (font-size="14" to "16") in the EXACT chapter language (Hindi Devanagari for Hindi-medium/BSEB chapters, English for English-medium chapters, or concise bilingual labels where helpful) with generous spacing so text NEVER overlaps lines or other labels.

REFERENCE INLINE SVG EXAMPLE (Physics — Reflection of Light / प्रकाश का परावर्तन):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 350" width="100%" height="auto" role="img" aria-label="प्रकाश का परावर्तन (Reflection of Light)">
  <defs>
    <marker id="arrow-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8"/>
    </marker>
    <marker id="arrow-yellow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#facc15"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="600" height="350" rx="16" fill="#0f172a" stroke="#6d28d9" stroke-width="1.5"/>
  <text x="300" y="34" text-anchor="middle" fill="#f8fafc" font-size="17" font-weight="700">प्रकाश का परावर्तन (Reflection of Light)</text>
  <!-- Plane Mirror -->
  <line x1="90" y1="270" x2="510" y2="270" stroke="#f8fafc" stroke-width="4"/>
  <path d="M105 270 L95 284 M135 270 L125 284 M165 270 L155 284 M195 270 L185 284 M225 270 L215 284 M255 270 L245 284 M285 270 L275 284 M315 270 L305 284 M345 270 L335 284 M375 270 L365 284 M405 270 L395 284 M435 270 L425 284 M465 270 L455 284 M495 270 L485 284" stroke="#94a3b8" stroke-width="1.8"/>
  <!-- Normal -->
  <line x1="300" y1="70" x2="300" y2="270" stroke="#f472b6" stroke-width="2" stroke-dasharray="6,6"/>
  <text x="310" y="84" fill="#f472b6" font-size="14" font-weight="600">अभिलंब (Normal)</text>
  <!-- Incident Ray -->
  <line x1="140" y1="110" x2="296" y2="266" stroke="#38bdf8" stroke-width="3" marker-end="url(#arrow-cyan)"/>
  <text x="125" y="100" fill="#38bdf8" font-size="14" font-weight="600">आपतित किरण</text>
  <!-- Reflected Ray -->
  <line x1="300" y1="270" x2="458" y2="112" stroke="#facc15" stroke-width="3" marker-end="url(#arrow-yellow)"/>
  <text x="415" y="100" fill="#facc15" font-size="14" font-weight="600">परावर्तित किरण</text>
  <!-- Angle Arcs -->
  <path d="M 265 235 A 50 50 0 0 1 300 220" fill="none" stroke="#38bdf8" stroke-width="2"/>
  <text x="266" y="214" fill="#38bdf8" font-size="14" font-weight="700">∠i</text>
  <path d="M 300 220 A 50 50 0 0 1 335 235" fill="none" stroke="#facc15" stroke-width="2"/>
  <text x="316" y="214" fill="#facc15" font-size="14" font-weight="700">∠r</text>
  <circle cx="300" cy="270" r="4.5" fill="#f472b6"/>
  <text x="300" y="314" text-anchor="middle" fill="#cbd5e1" font-size="14">समतल दर्पण (Plane Mirror) · आपतन बिंदु (O) · ∠i = ∠r</text>
</svg>
`;

/**
 * Post-processes generated chapter markdown:
 * 1) Sanitizes every inline <svg> block and unwraps accidental ```svg fences.
 * 2) Returns `hasAsciiFallback: true` if ASCII art still slipped through so the caller
 *    can run a single targeted repair pass.
 */
export function postProcessChapterSvgContent(rawMarkdown: string): {
  content: string;
  hasAsciiFallback: boolean;
} {
  const segments = splitContentWithSvgBlocks(rawMarkdown);
  const rebuilt = segments
    .map((seg) => (seg.kind === 'svg' ? sanitizeInlineSvg(seg.content) : seg.content))
    .join('\n\n')
    .trim();

  return {
    content: rebuilt,
    hasAsciiFallback: containsAsciiDiagram(rebuilt),
  };
}

/**
 * Prompt helper for a single lightweight repair pass if the primary generation
 * accidentally emitted ASCII art instead of inline <svg>.
 */
export function buildAsciiToSvgRepairPrompt(badMarkdown: string, chapterTitle: string): string {
  return [
    `The following chapter notes for "${chapterTitle}" still contain ASCII text-art diagrams.`,
    'Rewrite the notes preserving ALL headings, formulas, tables, and explanations verbatim,',
    'EXCEPT replace EVERY ASCII diagram / code-fenced drawing with a clean, labeled, responsive inline <svg viewBox="0 0 600 350" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg"> diagram',
    'using the StudyQuiz AI dark theme (#0f172a background, #38bdf8 cyan, #facc15 yellow, #f8fafc white, #f472b6 magenta strokes).',
    'Output ONLY the repaired Markdown (no commentary).',
    '',
    badMarkdown,
  ].join('\n');
}

/**
 * Background auto-upgrade helper (for SubjectsAutoGenerator / server startup):
 * Scans saved ChapterSectionRecord items in SubjectsContentStore and returns those
 * containing legacy ASCII diagrams so they can be automatically queued with forceRegenerate: true.
 */
export function findSavedSectionsWithAsciiDiagrams<
  T extends { id: string; status: string; content: string; subjectId: string; chapterId: string }
>(allSavedSections: T[]): T[] {
  return allSavedSections.filter(
    (rec) =>
      (rec.status === 'SAVED' || rec.status === 'VERIFIED' || rec.status === 'NEEDS_REVIEW') &&
      containsAsciiDiagram(rec.content)
  );
}
```

---

### Module 3: Frontend Responsive Dark-Theme Inline SVG Renderer
*Suggested location: `src/components/RichAiText.tsx`*

Update `stripRichAiMarkup` and `RichAiText` so:
- `stripRichAiMarkup` strips `<svg>...</svg>` blocks before TTS read-aloud.
- `RichAiText` splits `content` via `splitContentWithSvgBlocks`, renders markdown segments with the existing safe React node parser, and renders each sanitized `<svg>` inside a responsive dark-purple/navy card.

```tsx
import React from 'react';
import { formatMathAndChemistry } from '../utils/mathChemistryFormat';
import {
  sanitizeInlineSvg,
  splitContentWithSvgBlocks,
  stripSvgBlocks,
} from '../utils/svgDiagramUtils';

// Inside stripRichAiMarkup(raw: string):
// Strip inline SVG blocks first so TTS audio read-aloud never reads raw XML markup:
export function stripRichAiMarkupWithSvgSupport(raw: string, existingStripper: (s: string) => string): string {
  if (!raw) return '';
  const withoutSvg = stripSvgBlocks(raw, ' ');
  return existingStripper(withoutSvg);
}

/**
 * Responsive dark-theme card wrapper for a sanitized inline <svg> diagram.
 * Mobile-safe: scales cleanly to 100% width with preserved aspect ratio and zero overflow.
 */
export function InlineSvgDiagramCard({ rawSvg }: { rawSvg: string }) {
  const safeSvg = React.useMemo(() => sanitizeInlineSvg(rawSvg), [rawSvg]);
  if (!safeSvg) return null;

  return (
    <figure className="my-3 w-full overflow-hidden rounded-2xl border border-purple-500/35 bg-[#0f172a] p-2.5 shadow-lg shadow-purple-950/30 dark:border-cyan-400/25">
      <div
        className="w-full overflow-x-auto [&_svg]:block [&_svg]:h-auto [&_svg]:max-h-[420px] [&_svg]:w-full [&_svg]:max-w-full"
        // Safe: safeSvg is strictly allowlist-sanitized by sanitizeInlineSvg()
        dangerouslySetInnerHTML={{ __html: safeSvg }}
      />
    </figure>
  );
}

/**
 * Drop-in wrapper pattern inside RichAiText({ content, className, compact }):
 * 1. Split `content` using splitContentWithSvgBlocks(content)
 * 2. For `seg.kind === 'svg'` -> render <InlineSvgDiagramCard rawSvg={seg.content} />
 * 3. For `seg.kind === 'markdown'` -> run the existing formatMathAndChemistry + line-by-line renderer
 */
export function renderRichContentSegments(
  content: string,
  renderMarkdownChunk: (markdownChunk: string, segmentKey: string) => React.ReactNode
): React.ReactNode {
  const segments = splitContentWithSvgBlocks(content || '');
  return segments.map((seg, idx) => {
    if (seg.kind === 'svg') {
      return <InlineSvgDiagramCard key={`svg-${idx}`} rawSvg={seg.content} />;
    }
    return (
      <React.Fragment key={`md-${idx}`}>
        {renderMarkdownChunk(seg.content, `seg-${idx}`)}
      </React.Fragment>
    );
  });
}
```

---

### Module 4: PDF Export — High-DPI Inline SVG Rendering (Complete Chapter & Section PDFs)
*Suggested location: `src/utils/chapterPdfZipExport.ts`*

The existing PDF exporter renders Markdown blocks onto an A4 HTML5 `<canvas>` (`1240 × 1754`). Make these 3 targeted updates:
1. Add `{ kind: 'svg'; svg: string }` to `MarkdownBlock` and detect inline `<svg>` / ` ```svg ` blocks in `parseMarkdownBlocks`.
2. Add `rasterizeSvgToImage(rawSvg)` to load the sanitized `<svg>` into an `HTMLImageElement` at crisp 2× resolution.
3. Make `renderMarkdownBlocksToBuffer` `async` and `await` it in both `buildSingleSectionPdfBlob` and `buildCompleteChapterPdfBlob` (note: replace `LEARNING_SECTIONS_ORDER.forEach(...)` in `buildCompleteChapterPdfBlob` with `for (let idx = 0; idx < LEARNING_SECTIONS_ORDER.length; idx++)` so `await` works sequentially!).

```ts
import {
  parseSvgViewBox,
  sanitizeInlineSvg,
  splitContentWithSvgBlocks,
} from './svgDiagramUtils';

// 1. Add to MarkdownBlock union:
// | { kind: 'svg'; svg: string }

/**
 * Helper to split raw markdown into SVG blocks + existing Markdown blocks
 * without rewriting the entire line parser.
 */
export function parseMarkdownBlocksWithSvg<TBlock>(
  rawMarkdown: string,
  parsePlainMarkdownBlocks: (md: string) => TBlock[]
): Array<TBlock | { kind: 'svg'; svg: string }> {
  const segments = splitContentWithSvgBlocks(rawMarkdown);
  const allBlocks: Array<TBlock | { kind: 'svg'; svg: string }> = [];

  for (const seg of segments) {
    if (seg.kind === 'svg') {
      allBlocks.push({ kind: 'svg', svg: sanitizeInlineSvg(seg.content) });
    } else {
      allBlocks.push(...parsePlainMarkdownBlocks(seg.content));
    }
  }
  return allBlocks;
}

/**
 * Rasterizes a sanitized inline <svg> string into a loaded HTMLImageElement
 * for crisp drawing onto the A4 PDF canvas.
 */
export async function rasterizeSvgToImage(
  sanitizedSvg: string,
  targetPixelWidth: number
): Promise<{ img: HTMLImageElement; aspectRatio: number } | null> {
  if (!sanitizedSvg) return null;
  const { width: vbW, height: vbH } = parseSvgViewBox(sanitizedSvg);
  const aspectRatio = vbH / vbW;
  const renderW = Math.round(targetPixelWidth * 2); // 2x supersampling for sharp PDF lines/text
  const renderH = Math.max(120, Math.round(renderW * aspectRatio));

  // Inject explicit pixel width/height on a clone for deterministic canvas rasterization
  const sizedSvg = sanitizedSvg.replace(/<svg\b([^>]*)>/i, (_m, attrs: string) => {
    const cleaned = attrs
      .replace(/\s*\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<svg${cleaned} width="${renderW}" height="${renderH}">`;
  });

  const svgBlob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'sync';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG rasterization failed'));
      image.src = blobUrl;
    });
    return { img, aspectRatio };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * Draws an inline SVG diagram block cleanly inside the A4 PDF canvas buffer
 * on a rounded dark-navy/purple card so the high-contrast strokes stay crisp on white PDF pages.
 */
export async function drawSvgBlockToPdfBuffer(
  buf: {
    ctx: CanvasRenderingContext2D;
    y: number;
  },
  rawSvg: string,
  layout: {
    marginX: number;
    contentW: number;
    ensureSpace: (neededHeight: number) => void;
    drawRoundedRect: (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number
    ) => void;
  }
): Promise<void> {
  const pad = 18;
  const maxDrawW = layout.contentW - pad * 2;
  const raster = await rasterizeSvgToImage(rawSvg, maxDrawW);
  if (!raster) return;

  // Cap height so tall diagrams always fit comfortably on a single A4 page
  const maxCardInnerH = 680;
  let drawW = maxDrawW;
  let drawH = Math.round(drawW * raster.aspectRatio);
  if (drawH > maxCardInnerH) {
    drawH = maxCardInnerH;
    drawW = Math.round(drawH / raster.aspectRatio);
  }

  const cardH = drawH + pad * 2;
  layout.ensureSpace(cardH + 22);

  const { ctx } = buf;
  layout.drawRoundedRect(ctx, layout.marginX, buf.y, layout.contentW, cardH, 16);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.strokeStyle = '#6d28d9';
  ctx.lineWidth = 2;
  ctx.stroke();

  const imgX = layout.marginX + Math.round((layout.contentW - drawW) / 2);
  const imgY = buf.y + pad;
  ctx.drawImage(raster.img, imgX, imgY, drawW, drawH);

  buf.y += cardH + 22;
}
```

---

### Module 5: Shared Global Cloud Sync & Auto-Regeneration of Legacy ASCII Sections
*Suggested locations: `src/services/firestoreSync.ts` and `src/components/SubjectsWorkspace.tsx`*

#### 5A. Firestore Shared Global DB (`src/services/firestoreSync.ts`)
Allow an SVG-upgraded section to cleanly overwrite an existing saved section in `/subjectChapterSections` if the existing cloud record still contains ASCII text-art diagrams, incrementing `version` so all users automatically receive the updated diagrams:

```ts
import { containsAsciiDiagram } from '../utils/svgDiagramUtils';

// Inside syncCloudChapterSection(user, section) when snap.exists():
const existing = snap.data();
const existingVer = typeof existing.version === 'number' ? existing.version : 1;
const isContributor = existing.contributorId === uid;
const existingHasAscii =
  typeof existing.content === 'string' && containsAsciiDiagram(existing.content);
const incomingIsSvgClean = !containsAsciiDiagram(section.content);
const isAsciiToSvgUpgrade = existingHasAscii && incomingIsSvgClean;

// Protect VERIFIED records from random overwrites, EXCEPT when upgrading legacy ASCII art -> clean SVG
if (existing.status === 'VERIFIED' && !isContributor && !isAsciiToSvgUpgrade) {
  return false;
}

await updateDoc(ref, {
  ...sharedFields,
  version: isAsciiToSvgUpgrade
    ? Math.max(existingVer + 1, sharedFields.version)
    : Math.max(existingVer, sharedFields.version),
});
return true;
```

#### 5B. Auto-Regenerate Legacy ASCII Sections on Load (`src/components/SubjectsWorkspace.tsx`)
When a chapter bundle loads (such as Physics Chapter 1: Reflection of Light):
1. During cloud merge, prefer the SVG-clean version over an ASCII-art version.
2. If any saved section in the opened chapter still contains ASCII diagrams, automatically trigger a one-time background regeneration (`forceRegenerate: true`) and sync the updated SVG section to Firestore. Use a `useRef<Set<string>>` guard so each section is auto-upgraded at most once per session (zero infinite loops).

```ts
import { containsAsciiDiagram } from '../utils/svgDiagramUtils';

// Add inside SubjectsWorkspace component:
const autoUpgradedAsciiIdsRef = useRef<Set<string>>(new Set());

/**
 * Call after `setBundle(nextBundle)` in `loadChapterBundle` (when `!silent`):
 * Detects any already-saved section containing legacy ASCII art and upgrades it to inline SVG automatically.
 */
const autoUpgradeAsciiSectionsInBundle = useCallback(
  async (
    loadedBundle: ChapterLearningBundle,
    target: { subjectId: string; partId: string | null; chapterId: string }
  ) => {
    const staleSections = LEARNING_SECTIONS_ORDER.filter((secType) => {
      const rec = loadedBundle.sections[secType];
      if (!rec?.content?.trim()) return false;
      if (rec.status !== 'SAVED' && rec.status !== 'VERIFIED' && rec.status !== 'NEEDS_REVIEW') {
        return false;
      }
      if (autoUpgradedAsciiIdsRef.current.has(rec.id)) return false;
      return containsAsciiDiagram(rec.content);
    });

    if (staleSections.length === 0) return;

    staleSections.forEach((secType) => {
      const id = loadedBundle.sections[secType]?.id;
      if (id) autoUpgradedAsciiIdsRef.current.add(id);
    });

    showToast(
      `Upgrading ${staleSections.length} section(s) from ASCII art to clean SVG diagrams...`
    );

    // Regenerate sequentially to stay friendly to API quotas & avoid rate-limit errors
    for (const secType of staleSections) {
      try {
        const res = await api.generateChapterSection({
          classId,
          classLabel,
          boardId,
          subjectId: target.subjectId,
          partId: target.partId,
          chapterId: target.chapterId,
          sectionType: secType,
          forceRegenerate: true,
        });
        setBundle(res.bundle);
        setChapterProgressMap((prev) => ({
          ...prev,
          [target.chapterId]: res.bundle.progress,
        }));
        if (firebaseUser && res.section?.content?.trim() && !containsAsciiDiagram(res.section.content)) {
          void syncCloudChapterSection(firebaseUser, res.section);
        }
      } catch {
        // Non-blocking: user can still read existing content or manually tap Regenerate
      }
    }
  },
  [classId, classLabel, boardId, firebaseUser, showToast]
);
```

And in the Firestore merge loop inside `loadChapterBundle`, update the hydration condition so an SVG-clean cloud record wins over a local ASCII record (and an ASCII cloud record never overwrites an already-upgraded local SVG record):

```ts
const cloudHasAscii = containsAsciiDiagram(cloudRec.content);
const localHasAscii = Boolean(localRec?.content && containsAsciiDiagram(localRec.content));

const shouldHydrateFromCloud =
  cloudRec &&
  cloudRec.content.trim().length > 20 &&
  (!localRec?.content?.trim() ||
    (localHasAscii && !cloudHasAscii) ||
    (!cloudHasAscii && cloudRec.version > localRec.version));
```
