import JSZip from 'jszip';
import {
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  sanitizePathSegment,
} from '../data/subjectsSyllabus';
import { exportFileCrossPlatform } from '../services/nativeFileExporter';
import type { ChapterLearningBundle, ChapterSectionRecord, LearningSectionType } from '../types';
import {
  decodeV3SectionPayload,
  stripV3MetadataComment,
  type QuestionBankSectionData,
  type ShortNotesItem,
  type SubjectMainTopicBlock,
} from '../types/subjectsV3';
import { formatMathAndChemistry } from './mathChemistryFormat';
import {
  parseSvgViewBox,
  sanitizeInlineSvg,
  splitContentWithSvgBlocks,
} from './svgDiagramUtils';

export const PDF_SUBJECT_PRINT_COLORS = {
  mainHeading: '#1D4ED8',      // Deep Royal Blue — प्रकाश [LIGHT]
  mainExplanation: '#1E293B',  // Dark Slate
  bulletPoint: '#047857',      // Deep Emerald
  subHeading: '#6488EA',       // Dim/Soft Royal Blue — फोटोन [PHOTON]
  subExplanation: '#6B21A8',   // Deep Plum (All Sub-Topic Explanations)
} as const;

const PAGE_W = 1240; // A4 @ 150 DPI
const PAGE_H = 1754;
const MARGIN_X = 76;
const MARGIN_TOP = 92;
const MARGIN_BOTTOM = 86;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const MAX_Y = PAGE_H - MARGIN_BOTTOM;

const FONT_STACK =
  '"Noto Sans Devanagari", "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
const MONO_STACK = '"JetBrains Mono", "Fira Code", "Consolas", monospace';

interface PageBuffer {
  encodedPages: string[];
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  y: number;
  pageNumber: number;
  runningHeader: string;
}

type MarkdownBlock =
  | { kind: 'h1' | 'h2' | 'h3' | 'h4'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullet'; text: string; indent: number }
  | { kind: 'numbered'; num: string; text: string }
  | { kind: 'blockquote'; text: string }
  | { kind: 'code'; lines: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'svg'; svg: string }
  | { kind: 'hr' };

function stripInlineMarkdown(raw: string): string {
  let text = String(raw || '');
  // Convert raw HTML <br>, <br/>, <br /> tags into clean newlines before stripping markdown
  text = text.replace(/<br\s*\/?>/gi, '\n');

  // Unwrap StudyQuiz rich color/formula/quote tags ({{gold:...}}, {{formula:...}}, etc.)
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text.replace(
      /\{\{(?:gold|cyan|green|pink|purple|formula|quote):([^}]*)\}\}/gi,
      '$1'
    );
    if (next === text) break;
    text = next;
  }
  return formatMathAndChemistry(
    text
      .replace(/\[\[([a-zA-Z0-9_-]+):([\s\S]*?)\]\]/g, '$2')
      .replace(/==([^=\n]+)==/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
  ).trim();
}

function parseMarkdownLinesToBlocks(rawMarkdown: string): MarkdownBlock[] {
  const lines = rawMarkdown.replace(/\r/g, '').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / ASCII schematic diagram block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      if (codeLines.length > 0) {
        blocks.push({ kind: 'code', lines: codeLines });
      }
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const kind =
        level === 1 ? 'h1' : level === 2 ? 'h2' : level === 3 ? 'h3' : ('h4' as const);
      blocks.push({ kind, text: stripInlineMarkdown(headingMatch[2]) });
      i += 1;
      continue;
    }

    // Blockquote / Callout
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'blockquote', text: stripInlineMarkdown(quoteLines.join(' ')) });
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const parseRow = (rowStr: string): string[] =>
        rowStr
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => stripInlineMarkdown(cell.trim()));

      const headers = parseRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 1) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      if (headers.length > 0) {
        blocks.push({ kind: 'table', headers, rows });
      }
      continue;
    }

    // Bullet list
    const bulletMatch = rawLine.match(/^(\s*)[-*•+]\s+(.+)$/);
    if (bulletMatch) {
      const indent = Math.min(2, Math.floor(bulletMatch[1].length / 2));
      blocks.push({ kind: 'bullet', indent, text: stripInlineMarkdown(bulletMatch[2]) });
      i += 1;
      continue;
    }

    // Numbered list
    const numMatch = trimmed.match(/^(\d{1,3})[.)]\s+(.+)$/);
    if (numMatch) {
      blocks.push({ kind: 'numbered', num: `${numMatch[1]}.`, text: stripInlineMarkdown(numMatch[2]) });
      i += 1;
      continue;
    }

    // Paragraph (accumulate consecutive plain lines)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('#') ||
        next.startsWith('>') ||
        next.startsWith('```') ||
        /^[-*•+]\s+/.test(next) ||
        /^\d{1,3}[.)]\s+/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        (next.includes('|') &&
          i + 1 < lines.length &&
          /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: stripInlineMarkdown(paraLines.join(' ')) });
  }

  return blocks;
}

function parseMarkdownBlocks(rawMarkdown: string): MarkdownBlock[] {
  const segments = splitContentWithSvgBlocks(rawMarkdown);
  const blocks: MarkdownBlock[] = [];
  for (const seg of segments) {
    if (seg.kind === 'svg') {
      const cleaned = sanitizeInlineSvg(seg.content);
      if (cleaned) {
        blocks.push({ kind: 'svg', svg: cleaned });
      }
    } else if (seg.content.trim()) {
      blocks.push(...parseMarkdownLinesToBlocks(seg.content));
    }
  }
  return blocks;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return [];

  const paragraphs = clean.split('\n');
  const allLines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) allLines.push(current);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) allLines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) allLines.push(current);
  }

  return allLines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createContentCanvas(pageNumber: number, runningHeader: string): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  // Subtle top brand bar
  const topGrad = ctx.createLinearGradient(0, 0, PAGE_W, 0);
  topGrad.addColorStop(0, '#581c87');
  topGrad.addColorStop(0.55, '#be185d');
  topGrad.addColorStop(1, '#7c3aed');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, PAGE_W, 10);

  // Running header
  ctx.font = `600 17px ${FONT_STACK}`;
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'left';
  const shortHeader =
    runningHeader.length > 78 ? `${runningHeader.slice(0, 75)}...` : runningHeader;
  ctx.fillText(shortHeader, MARGIN_X, 48);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, 62);
  ctx.lineTo(PAGE_W - MARGIN_X, 62);
  ctx.stroke();

  // Footer rule
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, PAGE_H - 56);
  ctx.lineTo(PAGE_W - MARGIN_X, PAGE_H - 56);
  ctx.stroke();

  ctx.font = `500 16px ${FONT_STACK}`;
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'left';
  ctx.fillText('StudyQuiz AI · Verified Syllabus Study Package', MARGIN_X, PAGE_H - 28);
  ctx.textAlign = 'right';
  ctx.fillText(`Page ${pageNumber}`, PAGE_W - MARGIN_X, PAGE_H - 28);
  ctx.textAlign = 'left';

  return { canvas, ctx };
}

function flushCanvas(buf: PageBuffer): void {
  const dataUrl = buf.canvas.toDataURL('image/jpeg', 0.9);
  buf.encodedPages.push(dataUrl);
  buf.canvas.width = 0;
  buf.canvas.height = 0;
}

function nextContentPage(buf: PageBuffer): void {
  flushCanvas(buf);
  buf.pageNumber += 1;
  const created = createContentCanvas(buf.pageNumber, buf.runningHeader);
  buf.canvas = created.canvas;
  buf.ctx = created.ctx;
  buf.y = MARGIN_TOP;
}

function ensureSpace(buf: PageBuffer, neededHeight: number): void {
  if (buf.y + neededHeight > MAX_Y) {
    nextContentPage(buf);
  }
}

function renderCoverPageToJpeg(
  bundle: ChapterLearningBundle,
  subtitleLabel: string,
  sectionMetaTitle?: string
): string {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;

  // Soft crisp white paper
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  // Rich header hero band
  const heroGrad = ctx.createLinearGradient(0, 0, PAGE_W, 540);
  heroGrad.addColorStop(0, '#1e0b36');
  heroGrad.addColorStop(0.55, '#4c0b3a');
  heroGrad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = heroGrad;
  ctx.fillRect(0, 0, PAGE_W, 560);

  // Decorative diagonal accent stripe
  const stripeGrad = ctx.createLinearGradient(0, 540, PAGE_W, 570);
  stripeGrad.addColorStop(0, '#ec4899');
  stripeGrad.addColorStop(0.5, '#a855f7');
  stripeGrad.addColorStop(1, '#06b6d4');
  ctx.fillStyle = stripeGrad;
  ctx.fillRect(0, 554, PAGE_W, 12);

  // Brand badge
  drawRoundedRect(ctx, MARGIN_X, 82, 260, 44, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill();
  ctx.font = `700 19px ${FONT_STACK}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('STUDYQUIZ AI  ·  SUBJECTS', MARGIN_X + 20, 111);

  // Subtitle chip
  ctx.font = `600 22px ${FONT_STACK}`;
  ctx.fillStyle = '#f9a8d4';
  ctx.fillText(subtitleLabel.toUpperCase(), MARGIN_X, 185);

  // Chapter Title
  ctx.font = `800 50px ${FONT_STACK}`;
  ctx.fillStyle = '#ffffff';
  const titleLines = wrapText(
    ctx,
    `Chapter ${bundle.chapter.chapterNumber}: ${bundle.chapter.name}`,
    CONTENT_W
  );
  let y = 250;
  for (const line of titleLines.slice(0, 3)) {
    ctx.fillText(line, MARGIN_X, y);
    y += 64;
  }

  if (sectionMetaTitle) {
    ctx.font = `700 28px ${FONT_STACK}`;
    ctx.fillStyle = '#e0e7ff';
    ctx.fillText(sectionMetaTitle, MARGIN_X, y + 18);
  } else if (bundle.chapter.hindiName) {
    ctx.font = `600 26px ${FONT_STACK}`;
    ctx.fillStyle = '#e0e7ff';
    ctx.fillText(bundle.chapter.hindiName, MARGIN_X, y + 16);
  }

  // Metadata card
  let cardY = 635;
  drawRoundedRect(ctx, MARGIN_X, cardY, CONTENT_W, 380, 20);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  const metaRows: Array<[string, string]> = [
    ['CLASS', bundle.classLabel],
    ['EDUCATION BOARD', bundle.board.name],
    [
      'SUBJECT',
      bundle.part
        ? `${bundle.subject.displayName} → ${bundle.part.displayName}`
        : bundle.subject.displayName,
    ],
    ['CHAPTER', `Chapter ${bundle.chapter.chapterNumber} — ${bundle.chapter.name}`],
    ['OFFICIAL TEXTBOOK', bundle.chapter.textbookReference],
    [
      'CONTENT STATUS',
      `${bundle.progress.savedSections}/7 Sections Saved · ${bundle.progress.verifiedSections}/7 Independently Verified`,
    ],
    ['GENERATED ON', new Date().toLocaleDateString('en-IN', { dateStyle: 'long' })],
  ];

  let rowY = cardY + 52;
  for (const [label, value] of metaRows) {
    ctx.font = `700 16px ${FONT_STACK}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(label, MARGIN_X + 34, rowY);

    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.fillStyle = '#0f172a';
    const valClipped = value.length > 68 ? `${value.slice(0, 65)}...` : value;
    ctx.fillText(valClipped, MARGIN_X + 270, rowY);
    rowY += 48;
  }

  // Official Syllabus Topics box
  const topicsY = cardY + 420;
  ctx.font = `800 22px ${FONT_STACK}`;
  ctx.fillStyle = '#3b0764';
  ctx.fillText('VERIFIED SYLLABUS COVERAGE', MARGIN_X, topicsY);

  let ty = topicsY + 38;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillStyle = '#334155';
  const topics = bundle.chapter.syllabusTopics.slice(0, 8);
  for (let idx = 0; idx < topics.length; idx++) {
    const lines = wrapText(ctx, `${idx + 1}. ${topics[idx]}`, CONTENT_W - 24);
    for (const line of lines.slice(0, 2)) {
      if (ty > PAGE_H - 180) break;
      ctx.fillText(line, MARGIN_X + 12, ty);
      ty += 31;
    }
    ty += 6;
  }

  // Disclaimer footer
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, PAGE_H - 110);
  ctx.lineTo(PAGE_W - MARGIN_X, PAGE_H - 110);
  ctx.stroke();

  ctx.font = `500 16px ${FONT_STACK}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText(
    'StudyQuiz AI · Educational content grounded in official board syllabus. Predicted questions are AI practice aids, not guaranteed exam questions.',
    MARGIN_X,
    PAGE_H - 72
  );

  const img = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 0;
  canvas.height = 0;
  return img;
}

function renderTocPageToJpeg(
  bundle: ChapterLearningBundle,
  tocEntries: Array<{
    order: number;
    title: string;
    subtitle: string;
    status: string;
    startPage: number;
  }>
): string {
  const { canvas, ctx } = createContentCanvas(
    2,
    `${bundle.classLabel} (${bundle.board.shortName}) · ${bundle.subject.displayName} · Chapter ${bundle.chapter.chapterNumber}`
  );

  let y = MARGIN_TOP + 12;
  ctx.font = `800 34px ${FONT_STACK}`;
  ctx.fillStyle = '#1e1b4b';
  ctx.fillText('Table of Contents', MARGIN_X, y);
  y += 22;

  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText(
    `All 7 Complete Learning Sections · Chapter ${bundle.chapter.chapterNumber}: ${bundle.chapter.name}`,
    MARGIN_X,
    y + 18
  );
  y += 58;

  for (const entry of tocEntries) {
    drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, 114, 16);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Number circle
    drawRoundedRect(ctx, MARGIN_X + 22, y + 26, 56, 56, 14);
    ctx.fillStyle = '#581c87';
    ctx.fill();
    ctx.font = `800 24px ${FONT_STACK}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(String(entry.order), MARGIN_X + 50, y + 63);
    ctx.textAlign = 'left';

    // Section title & subtitle
    ctx.font = `700 24px ${FONT_STACK}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(entry.title, MARGIN_X + 98, y + 48);

    ctx.font = `500 17px ${FONT_STACK}`;
    ctx.fillStyle = '#475569';
    const subClip =
      entry.subtitle.length > 74 ? `${entry.subtitle.slice(0, 71)}...` : entry.subtitle;
    ctx.fillText(subClip, MARGIN_X + 98, y + 80);

    // Status + starting page number
    ctx.textAlign = 'right';
    ctx.font = `700 22px ${FONT_STACK}`;
    ctx.fillStyle = '#be185d';
    ctx.fillText(`Page ${entry.startPage}`, PAGE_W - MARGIN_X - 24, y + 50);

    ctx.font = `600 15px ${FONT_STACK}`;
    ctx.fillStyle = entry.status === 'VERIFIED' ? '#047857' : '#64748b';
    ctx.fillText(entry.status, PAGE_W - MARGIN_X - 24, y + 80);
    ctx.textAlign = 'left';

    y += 134;
  }

  // Official sources box at bottom
  if (y + 150 < MAX_Y) {
    y += 18;
    drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, 132, 16);
    ctx.fillStyle = '#faf5ff';
    ctx.fill();
    ctx.strokeStyle = '#d8b4fe';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `700 18px ${FONT_STACK}`;
    ctx.fillStyle = '#581c87';
    ctx.fillText('OFFICIAL SYLLABUS SOURCES', MARGIN_X + 24, y + 36);

    ctx.font = `500 17px ${FONT_STACK}`;
    ctx.fillStyle = '#3b0764';
    const sources = [bundle.chapter.textbookReference, ...bundle.board.officialSources].slice(0, 3);
    let sy = y + 66;
    for (const src of sources) {
      ctx.fillText(`• ${src.slice(0, 96)}`, MARGIN_X + 24, sy);
      sy += 24;
    }
  }

  const img = canvas.toDataURL('image/jpeg', 0.9);
  canvas.width = 0;
  canvas.height = 0;
  return img;
}

function drawSectionBanner(buf: PageBuffer, order: number, title: string, section: ChapterSectionRecord): void {
  ensureSpace(buf, 128);
  const { ctx } = buf;
  const x = MARGIN_X;
  const y = buf.y;

  drawRoundedRect(ctx, x, y, CONTENT_W, 96, 16);
  const grad = ctx.createLinearGradient(x, y, x + CONTENT_W, y);
  grad.addColorStop(0, '#3b0764');
  grad.addColorStop(0.65, '#831843');
  grad.addColorStop(1, '#312e81');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.font = `800 28px ${FONT_STACK}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${order}. ${title}`, x + 28, y + 44);

  const metaLine = [
    section.status === 'VERIFIED' ? '✓ Independently Verified' : `Status: ${section.status}`,
    section.modelLabel ? `Model: ${section.modelLabel}` : '',
    section.version ? `v${section.version}` : '',
  ]
    .filter(Boolean)
    .join('  ·  ');

  ctx.font = `500 17px ${FONT_STACK}`;
  ctx.fillStyle = '#fbcfe8';
  ctx.fillText(metaLine, x + 28, y + 76);

  buf.y += 120;
}

async function rasterizeSvgToImage(
  sanitizedSvg: string,
  targetPixelWidth: number
): Promise<{ img: HTMLImageElement; aspectRatio: number } | null> {
  const { width, height } = parseSvgViewBox(sanitizedSvg);
  const safeW = Math.max(120, width);
  const safeH = Math.max(80, height);
  const aspectRatio = safeH / safeW;
  const renderW = Math.round(targetPixelWidth);
  const renderH = Math.max(80, Math.round(renderW * aspectRatio));

  // Explicit pixel width/height on root <svg> ensures crisp 2x supersampled rasterization
  const sizedSvg = sanitizedSvg.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    const stripped = rawAttrs
      .replace(/\swidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\sheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    return `<svg${stripped} width="${renderW}" height="${renderH}">`;
  });

  const blob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('SVG rasterization failed'));
      el.src = objectUrl;
    });
    return { img, aspectRatio };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function drawSvgBlockToPdfBuffer(buf: PageBuffer, rawSvg: string): Promise<void> {
  const cleaned = sanitizeInlineSvg(rawSvg);
  if (!cleaned) return;

  const pad = 16;
  const maxCardW = CONTENT_W;
  const innerMaxW = maxCardW - pad * 2;
  const maxInnerH = 660;

  // Rasterize at 2x supersampling for crisp vector edges & Devanagari labels
  const raster = await rasterizeSvgToImage(cleaned, innerMaxW * 2);
  if (!raster) return;

  let drawW = innerMaxW;
  let drawH = Math.round(drawW * raster.aspectRatio);
  if (drawH > maxInnerH) {
    drawH = maxInnerH;
    drawW = Math.round(drawH / raster.aspectRatio);
  }

  const cardH = drawH + pad * 2;
  ensureSpace(buf, cardH + 22);

  // Dark rounded card container matching StudyQuiz AI theme
  drawRoundedRect(buf.ctx, MARGIN_X, buf.y, maxCardW, cardH, 16);
  buf.ctx.fillStyle = '#0f172a';
  buf.ctx.fill();
  buf.ctx.strokeStyle = '#6d28d9';
  buf.ctx.lineWidth = 2;
  buf.ctx.stroke();

  const imgX = MARGIN_X + Math.round((maxCardW - drawW) / 2);
  const imgY = buf.y + pad;
  buf.ctx.drawImage(raster.img, imgX, imgY, drawW, drawH);

  buf.y += cardH + 18;
}

async function renderMarkdownBlocksToBuffer(buf: PageBuffer, markdown: string): Promise<void> {
  const blocks = parseMarkdownBlocks(markdown);

  for (const block of blocks) {
    if (block.kind === 'svg') {
      await drawSvgBlockToPdfBuffer(buf, block.svg);
      continue;
    }

    if (block.kind === 'hr') {
      ensureSpace(buf, 26);
      buf.ctx.strokeStyle = '#cbd5e1';
      buf.ctx.lineWidth = 1.5;
      buf.ctx.beginPath();
      buf.ctx.moveTo(MARGIN_X, buf.y + 8);
      buf.ctx.lineTo(PAGE_W - MARGIN_X, buf.y + 8);
      buf.ctx.stroke();
      buf.y += 24;
      continue;
    }

    if (block.kind === 'h1' || block.kind === 'h2') {
      buf.ctx.font = `800 ${block.kind === 'h1' ? 28 : 24}px ${FONT_STACK}`;
      const lines = wrapText(buf.ctx, block.text, CONTENT_W);
      const lineH = block.kind === 'h1' ? 38 : 34;
      ensureSpace(buf, lines.length * lineH + 34);
      buf.y += 14;
      buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
      for (const line of lines) {
        buf.ctx.fillText(line, MARGIN_X, buf.y);
        buf.y += lineH;
      }
      buf.ctx.strokeStyle = '#bfdbfe';
      buf.ctx.lineWidth = 2;
      buf.ctx.beginPath();
      buf.ctx.moveTo(MARGIN_X, buf.y - 6);
      buf.ctx.lineTo(MARGIN_X + Math.min(CONTENT_W, 420), buf.y - 6);
      buf.ctx.stroke();
      buf.y += 12;
      continue;
    }

    if (block.kind === 'h3' || block.kind === 'h4') {
      buf.ctx.font = `700 ${block.kind === 'h3' ? 21 : 19}px ${FONT_STACK}`;
      const lines = wrapText(buf.ctx, block.text, CONTENT_W);
      const lineH = 30;
      ensureSpace(buf, lines.length * lineH + 22);
      buf.y += 10;
      buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.subHeading;
      for (const line of lines) {
        buf.ctx.fillText(line, MARGIN_X, buf.y);
        buf.y += lineH;
      }
      buf.y += 6;
      continue;
    }

    if (block.kind === 'blockquote') {
      buf.ctx.font = `600 19px ${FONT_STACK}`;
      const lines = wrapText(buf.ctx, block.text, CONTENT_W - 44);
      const boxH = lines.length * 29 + 28;
      ensureSpace(buf, boxH + 14);
      drawRoundedRect(buf.ctx, MARGIN_X, buf.y, CONTENT_W, boxH, 12);
      buf.ctx.fillStyle = '#fff1f2';
      buf.ctx.fill();
      buf.ctx.fillStyle = '#be123c';
      buf.ctx.fillRect(MARGIN_X, buf.y, 7, boxH);
      buf.ctx.fillStyle = '#881337';
      let qy = buf.y + 30;
      for (const line of lines) {
        buf.ctx.fillText(line, MARGIN_X + 24, qy);
        qy += 29;
      }
      buf.y += boxH + 16;
      continue;
    }

    if (block.kind === 'code') {
      buf.ctx.font = `500 16px ${MONO_STACK}`;
      const clippedLines = block.lines.slice(0, 40);
      const boxH = clippedLines.length * 24 + 28;
      ensureSpace(buf, Math.min(boxH + 16, 420));
      // Render line by line cleanly across pages if tall
      let idx = 0;
      while (idx < clippedLines.length) {
        const availLines = Math.max(3, Math.floor((MAX_Y - buf.y - 34) / 24));
        const chunk = clippedLines.slice(idx, idx + availLines);
        const h = chunk.length * 24 + 24;
        drawRoundedRect(buf.ctx, MARGIN_X, buf.y, CONTENT_W, h, 10);
        buf.ctx.fillStyle = '#0f172a';
        buf.ctx.fill();
        buf.ctx.fillStyle = '#e2e8f0';
        buf.ctx.font = `500 15px ${MONO_STACK}`;
        let cy = buf.y + 26;
        for (const cl of chunk) {
          buf.ctx.fillText(cl.slice(0, 96), MARGIN_X + 18, cy);
          cy += 24;
        }
        buf.y += h + 12;
        idx += chunk.length;
        if (idx < clippedLines.length) {
          nextContentPage(buf);
        }
      }
      continue;
    }

    if (block.kind === 'table') {
      const colCount = Math.max(1, block.headers.length);
      const colW = CONTENT_W / colCount;
      const cellPadX = 12;
      const cellPadY = 10;
      const drawTableRow = (cells: string[], isHeader: boolean, rowIndex: number) => {
        buf.ctx.font = isHeader ? `700 17px ${FONT_STACK}` : `500 17px ${FONT_STACK}`;
        const wrappedCells = Array.from({ length: colCount }, (_, cIdx) =>
          wrapText(buf.ctx, cells[cIdx] ?? '', Math.max(60, colW - cellPadX * 2))
        );
        const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
        const rowH = maxLines * 24 + cellPadY * 2;
        ensureSpace(buf, rowH + 6);

        buf.ctx.fillStyle = isHeader
          ? '#4c1d95'
          : rowIndex % 2 === 0
            ? '#f8fafc'
            : '#ffffff';
        buf.ctx.fillRect(MARGIN_X, buf.y, CONTENT_W, rowH);
        buf.ctx.strokeStyle = '#cbd5e1';
        buf.ctx.lineWidth = 1;
        buf.ctx.strokeRect(MARGIN_X, buf.y, CONTENT_W, rowH);

        for (let c = 0; c < colCount; c++) {
          const cx = MARGIN_X + c * colW;
          if (c > 0) {
            buf.ctx.beginPath();
            buf.ctx.moveTo(cx, buf.y);
            buf.ctx.lineTo(cx, buf.y + rowH);
            buf.ctx.stroke();
          }
          buf.ctx.fillStyle = isHeader ? '#ffffff' : '#1e293b';
          buf.ctx.font = isHeader ? `700 17px ${FONT_STACK}` : `500 17px ${FONT_STACK}`;
          let ty = buf.y + cellPadY + 18;
          for (const line of wrappedCells[c]) {
            buf.ctx.fillText(line, cx + cellPadX, ty);
            ty += 24;
          }
        }
        buf.y += rowH;
      };

      drawTableRow(block.headers, true, -1);
      block.rows.forEach((row, rIdx) => drawTableRow(row, false, rIdx));
      buf.y += 18;
      continue;
    }

    if (block.kind === 'bullet') {
      const leftOffset = 22 + block.indent * 22;
      buf.ctx.font = `500 19px ${FONT_STACK}`;
      const lines = wrapText(buf.ctx, block.text, CONTENT_W - leftOffset - 12);
      for (let idx = 0; idx < lines.length; idx++) {
        ensureSpace(buf, 30);
        if (idx === 0) {
          buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
          buf.ctx.fillText('•', MARGIN_X + leftOffset - 16, buf.y);
        }
        buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
        buf.ctx.font = `500 19px ${FONT_STACK}`;
        buf.ctx.fillText(lines[idx], MARGIN_X + leftOffset, buf.y);
        buf.y += 29;
      }
      buf.y += 5;
      continue;
    }

    if (block.kind === 'numbered') {
      const leftOffset = 38;
      buf.ctx.font = `500 19px ${FONT_STACK}`;
      const lines = wrapText(buf.ctx, block.text, CONTENT_W - leftOffset - 8);
      for (let idx = 0; idx < lines.length; idx++) {
        ensureSpace(buf, 30);
        if (idx === 0) {
          buf.ctx.font = `700 19px ${FONT_STACK}`;
          buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
          buf.ctx.fillText(block.num, MARGIN_X + 4, buf.y);
        }
        buf.ctx.font = `500 19px ${FONT_STACK}`;
        buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
        buf.ctx.fillText(lines[idx], MARGIN_X + leftOffset, buf.y);
        buf.y += 29;
      }
      buf.y += 6;
      continue;
    }

    // Plain paragraph
    buf.ctx.font = `500 19px ${FONT_STACK}`;
    const lines = wrapText(buf.ctx, block.text, CONTENT_W);
    for (const line of lines) {
      ensureSpace(buf, 30);
      buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
      buf.ctx.font = `500 19px ${FONT_STACK}`;
      buf.ctx.fillText(line, MARGIN_X, buf.y);
      buf.y += 29;
    }
    buf.y += 12;
  }
}

async function renderV3TopicBlocksToBuffer(
  buf: PageBuffer,
  blocks: SubjectMainTopicBlock[]
): Promise<void> {
  for (const block of blocks) {
    // 1) Main Topic Heading (#1D4ED8 Deep Royal Blue)
    const bracketStr = block.titleBracket ? ` [${block.titleBracket}]` : '';
    const weightStr = block.examWeightage ? ` (${block.examWeightage})` : '';
    const headingText = `${block.titlePrimary}${bracketStr}${weightStr}`;
    buf.ctx.font = `800 25px ${FONT_STACK}`;
    const hLines = wrapText(buf.ctx, headingText, CONTENT_W);
    ensureSpace(buf, hLines.length * 35 + 28);
    buf.y += 14;
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
    for (const hl of hLines) {
      buf.ctx.fillText(hl, MARGIN_X, buf.y);
      buf.y += 35;
    }
    buf.ctx.strokeStyle = '#bfdbfe';
    buf.ctx.lineWidth = 2;
    buf.ctx.beginPath();
    buf.ctx.moveTo(MARGIN_X, buf.y - 6);
    buf.ctx.lineTo(MARGIN_X + Math.min(CONTENT_W, 480), buf.y - 6);
    buf.ctx.stroke();
    buf.y += 12;

    // 2) Main Topic Explanation (#1E293B Dark Slate)
    if (block.explanation && block.explanation.trim()) {
      buf.ctx.font = `500 19px ${FONT_STACK}`;
      for (const para of block.explanation.split('\n').filter((p) => p.trim())) {
        const lines = wrapText(buf.ctx, para.trim(), CONTENT_W);
        for (const line of lines) {
          ensureSpace(buf, 30);
          buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
          buf.ctx.font = `500 19px ${FONT_STACK}`;
          buf.ctx.fillText(line, MARGIN_X, buf.y);
          buf.y += 29;
        }
        buf.y += 8;
      }
    }

    // 3) Bullet Points (#047857 Deep Emerald)
    if (Array.isArray(block.points) && block.points.length > 0) {
      for (const pt of block.points) {
        const cleanPt = pt.replace(/^[•\-*]\s*/, '').trim();
        if (!cleanPt) continue;
        buf.ctx.font = `500 18.5px ${FONT_STACK}`;
        const pLines = wrapText(buf.ctx, cleanPt, CONTENT_W - 28);
        for (let i = 0; i < pLines.length; i++) {
          ensureSpace(buf, 29);
          buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
          if (i === 0) {
            buf.ctx.font = `800 19px ${FONT_STACK}`;
            buf.ctx.fillText('•', MARGIN_X + 4, buf.y);
          }
          buf.ctx.font = `500 18.5px ${FONT_STACK}`;
          buf.ctx.fillText(pLines[i], MARGIN_X + 24, buf.y);
          buf.y += 28;
        }
        buf.y += 4;
      }
    }

    // 4) Main Topic SVG Diagram
    if (block.svgDiagram) {
      await drawSvgBlockToPdfBuffer(buf, block.svgDiagram);
    }

    // 5) Sub-Topics (#6488EA Soft Dim Blue heading + #6B21A8 Deep Plum explanation)
    if (Array.isArray(block.subTopics) && block.subTopics.length > 0) {
      for (const sub of block.subTopics) {
        const subBracket = sub.titleBracket ? ` [${sub.titleBracket}]` : '';
        const subHeadingText = `${sub.titlePrimary}${subBracket}`;
        buf.ctx.font = `700 21px ${FONT_STACK}`;
        const shLines = wrapText(buf.ctx, subHeadingText, CONTENT_W - 18);
        ensureSpace(buf, shLines.length * 31 + 20);
        buf.y += 10;
        buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.subHeading;
        for (const shl of shLines) {
          buf.ctx.fillText(shl, MARGIN_X + 14, buf.y);
          buf.y += 31;
        }
        buf.y += 4;

        // Sub-Topic Explanation (#6B21A8 Deep Plum for ALL sub-topics)
        if (sub.explanation && sub.explanation.trim()) {
          buf.ctx.font = `500 18.5px ${FONT_STACK}`;
          for (const para of sub.explanation.split('\n').filter((p) => p.trim())) {
            const sLines = wrapText(buf.ctx, para.trim(), CONTENT_W - 18);
            for (const sl of sLines) {
              ensureSpace(buf, 29);
              buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.subExplanation;
              buf.ctx.font = `500 18.5px ${FONT_STACK}`;
              buf.ctx.fillText(sl, MARGIN_X + 14, buf.y);
              buf.y += 28;
            }
            buf.y += 6;
          }
        }

        // Sub-Topic Bullets (#047857 Deep Emerald)
        if (Array.isArray(sub.points) && sub.points.length > 0) {
          for (const pt of sub.points) {
            const cleanPt = pt.replace(/^[•\-*]\s*/, '').trim();
            if (!cleanPt) continue;
            buf.ctx.font = `500 18px ${FONT_STACK}`;
            const spLines = wrapText(buf.ctx, cleanPt, CONTENT_W - 40);
            for (let i = 0; i < spLines.length; i++) {
              ensureSpace(buf, 28);
              buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
              if (i === 0) {
                buf.ctx.font = `800 18.5px ${FONT_STACK}`;
                buf.ctx.fillText('•', MARGIN_X + 18, buf.y);
              }
              buf.ctx.font = `500 18px ${FONT_STACK}`;
              buf.ctx.fillText(spLines[i], MARGIN_X + 36, buf.y);
              buf.y += 27;
            }
            buf.y += 4;
          }
        }

        if (sub.svgDiagram) {
          await drawSvgBlockToPdfBuffer(buf, sub.svgDiagram);
        }
      }
    }
    buf.y += 14;
  }
}

async function renderV3QuestionBankToBuffer(
  buf: PageBuffer,
  bank: QuestionBankSectionData
): Promise<void> {
  // PART 1: Render all Subjective Q1..Qn cleanly WITHOUT inline answers
  ensureSpace(buf, 54);
  buf.y += 12;
  buf.ctx.font = `800 24px ${FONT_STACK}`;
  buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
  buf.ctx.fillText('खंड A: दीर्घ एवं लघु उत्तरीय प्रश्न (Subjective Questions)', MARGIN_X, buf.y);
  buf.y += 36;

  (bank.subjective ?? []).forEach((item, idx) => {
    const marksTag = item.marks ? ` [${item.marks} Marks]` : '';
    const qText = `Q${idx + 1}. ${item.q}${marksTag}`;
    buf.ctx.font = `700 19px ${FONT_STACK}`;
    const qLines = wrapText(buf.ctx, qText, CONTENT_W);
    ensureSpace(buf, qLines.length * 29 + 14);
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
    for (const ql of qLines) {
      buf.ctx.fillText(ql, MARGIN_X, buf.y);
      buf.y += 29;
    }
    buf.y += 10;
  });

  // PART 2: Render all Objective MCQ 1..Nn with options A–D cleanly WITHOUT inline answers
  if ((bank.objectiveQuiz ?? []).length > 0) {
    ensureSpace(buf, 58);
    buf.y += 18;
    buf.ctx.font = `800 24px ${FONT_STACK}`;
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
    buf.ctx.fillText('खंड B: वस्तुनिष्ठ प्रश्न (Objective MCQs)', MARGIN_X, buf.y);
    buf.y += 36;

    bank.objectiveQuiz.forEach((mcq, idx) => {
      const qText = `${idx + 1}. ${mcq.q}`;
      buf.ctx.font = `700 19px ${FONT_STACK}`;
      const qLines = wrapText(buf.ctx, qText, CONTENT_W);
      ensureSpace(buf, qLines.length * 29 + 120);
      buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
      for (const ql of qLines) {
        buf.ctx.fillText(ql, MARGIN_X, buf.y);
        buf.y += 29;
      }
      for (const opt of mcq.options ?? []) {
        buf.ctx.font = `500 18px ${FONT_STACK}`;
        const optLines = wrapText(buf.ctx, `(${opt.id}) ${opt.text}`, CONTENT_W - 28);
        for (const ol of optLines) {
          ensureSpace(buf, 27);
          buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
          buf.ctx.fillText(ol, MARGIN_X + 24, buf.y);
          buf.y += 26;
        }
      }
      buf.y += 12;
    });
  }

  // PART 3: Dedicated "उत्तर कुंजी (Answer Key)" section at the end
  ensureSpace(buf, 90);
  buf.y += 22;
  drawRoundedRect(buf.ctx, MARGIN_X, buf.y, CONTENT_W, 56, 12);
  buf.ctx.fillStyle = '#eff6ff';
  buf.ctx.fill();
  buf.ctx.strokeStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
  buf.ctx.lineWidth = 2;
  buf.ctx.stroke();
  buf.ctx.font = `800 24px ${FONT_STACK}`;
  buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
  buf.ctx.fillText('उत्तर कुंजी (Answer Key)', MARGIN_X + 20, buf.y + 37);
  buf.y += 76;

  // Subjective Answers
  (bank.subjective ?? []).forEach((item, idx) => {
    ensureSpace(buf, 60);
    buf.ctx.font = `700 19px ${FONT_STACK}`;
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.subHeading;
    buf.ctx.fillText(`Q${idx + 1} उत्तर (Answer):`, MARGIN_X, buf.y);
    buf.y += 28;

    buf.ctx.font = `500 18.5px ${FONT_STACK}`;
    for (const para of item.answer.split('\n').filter((p) => p.trim())) {
      const aLines = wrapText(buf.ctx, para.trim(), CONTENT_W - 16);
      for (const al of aLines) {
        ensureSpace(buf, 28);
        buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainExplanation;
        buf.ctx.font = `500 18.5px ${FONT_STACK}`;
        buf.ctx.fillText(al, MARGIN_X + 12, buf.y);
        buf.y += 27;
      }
      buf.y += 6;
    }
    buf.y += 8;
  });

  // Objective MCQ Answers + Explanations
  if ((bank.objectiveQuiz ?? []).length > 0) {
    ensureSpace(buf, 48);
    buf.y += 10;
    buf.ctx.font = `800 21px ${FONT_STACK}`;
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
    buf.ctx.fillText('वस्तुनिष्ठ उत्तर एवं व्याख्या (Objective Answer Key):', MARGIN_X, buf.y);
    buf.y += 32;

    bank.objectiveQuiz.forEach((mcq, idx) => {
      const correctOpt = (mcq.options ?? []).find((o) => o.isCorrect) ?? mcq.options?.[0];
      if (!correctOpt) return;
      const ansLine = `MCQ ${idx + 1}: (${correctOpt.id}) ${correctOpt.text} — ${correctOpt.feedback}`;
      buf.ctx.font = `600 18px ${FONT_STACK}`;
      const mLines = wrapText(buf.ctx, ansLine, CONTENT_W - 12);
      for (let i = 0; i < mLines.length; i++) {
        ensureSpace(buf, 28);
        buf.ctx.fillStyle =
          i === 0 ? PDF_SUBJECT_PRINT_COLORS.bulletPoint : PDF_SUBJECT_PRINT_COLORS.subExplanation;
        buf.ctx.fillText(mLines[i], MARGIN_X + 8, buf.y);
        buf.y += 27;
      }
      buf.y += 6;
    });
  }
}

async function renderV3ShortNotesToBuffer(
  buf: PageBuffer,
  notes: ShortNotesItem[]
): Promise<void> {
  for (const note of notes) {
    buf.ctx.font = `800 22px ${FONT_STACK}`;
    const hLines = wrapText(buf.ctx, note.heading, CONTENT_W);
    ensureSpace(buf, hLines.length * 32 + 24);
    buf.y += 10;
    buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.mainHeading;
    for (const hl of hLines) {
      buf.ctx.fillText(hl, MARGIN_X, buf.y);
      buf.y += 32;
    }

    for (const mp of note.microPoints ?? []) {
      const cleanMp = mp.replace(/^[•\-*]\s*/, '').trim();
      if (!cleanMp) continue;
      buf.ctx.font = `600 18.5px ${FONT_STACK}`;
      const pLines = wrapText(buf.ctx, `• ${cleanMp}`, CONTENT_W - 16);
      for (const pl of pLines) {
        ensureSpace(buf, 28);
        buf.ctx.fillStyle = PDF_SUBJECT_PRINT_COLORS.bulletPoint;
        buf.ctx.fillText(pl, MARGIN_X + 12, buf.y);
        buf.y += 27;
      }
    }

    if (note.miniSvg) {
      await drawSvgBlockToPdfBuffer(buf, note.miniSvg);
    }
    buf.y += 10;
  }
}

async function renderSectionContentToBuffer(buf: PageBuffer, rawContent: string): Promise<void> {
  const decoded = decodeV3SectionPayload(rawContent);
  if (decoded) {
    if (decoded.kind === 'topic_blocks') {
      await renderV3TopicBlocksToBuffer(buf, decoded.blocks);
      return;
    }
    if (decoded.kind === 'question_bank') {
      await renderV3QuestionBankToBuffer(buf, decoded.bank);
      return;
    }
    if (decoded.kind === 'short_notes') {
      await renderV3ShortNotesToBuffer(buf, decoded.notes);
      return;
    }
  }
  await renderMarkdownBlocksToBuffer(buf, stripV3MetadataComment(rawContent));
}

async function encodeJpegPagesToPdfBlob(jpegPages: string[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  jpegPages.forEach((imgData, idx) => {
    if (idx > 0) pdf.addPage();
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  });

  return pdf.output('blob');
}

function getSectionContentForExport(
  bundle: ChapterLearningBundle,
  sectionType: LearningSectionType
): string {
  const rec = bundle.sections[sectionType];
  if (rec && rec.content && rec.content.trim().length > 0) {
    return rec.content.trim();
  }
  const meta = LEARNING_SECTION_META[sectionType];
  return [
    `> **Not Yet Generated:** Section ${meta.order} (${meta.title}) has not been generated yet in StudyQuiz AI.`,
    '',
    `Open **${bundle.classLabel} (${bundle.board.shortName}) → ${bundle.subject.displayName}${bundle.part ? ` → ${bundle.part.displayName}` : ''} → Chapter ${bundle.chapter.chapterNumber}: ${bundle.chapter.name}** inside StudyQuiz AI and tap **Generate** to populate this section from the verified syllabus.`,
  ].join('\n');
}

/**
 * Generates a single formatted PDF Blob for one of the 7 learning sections.
 */
export async function buildSingleSectionPdfBlob(
  bundle: ChapterLearningBundle,
  sectionType: LearningSectionType
): Promise<Blob> {
  const meta = LEARNING_SECTION_META[sectionType];
  const section = bundle.sections[sectionType];
  const runningHeader = `${bundle.classLabel} (${bundle.board.shortName}) · ${bundle.subject.displayName} · Ch ${bundle.chapter.chapterNumber} · ${meta.title}`;

  const coverImg = renderCoverPageToJpeg(
    bundle,
    `Section ${meta.order} of 7 · Study Guide`,
    `${meta.order}. ${meta.title}`
  );

  const created = createContentCanvas(2, runningHeader);
  const buf: PageBuffer = {
    encodedPages: [coverImg],
    canvas: created.canvas,
    ctx: created.ctx,
    y: MARGIN_TOP,
    pageNumber: 2,
    runningHeader,
  };

  drawSectionBanner(buf, meta.order, meta.title, section);
  await renderSectionContentToBuffer(buf, getSectionContentForExport(bundle, sectionType));
  flushCanvas(buf);

  return encodeJpegPagesToPdfBlob(buf.encodedPages);
}

/**
 * Generates the Complete Chapter Master PDF Blob containing:
 * - Page 1: Professional Cover Page
 * - Page 2: Table of Contents with accurate rendered starting page numbers
 * - Pages 3+: All 7 Learning Sections in strict order (1 through 7)
 */
export async function buildCompleteChapterPdfBlob(bundle: ChapterLearningBundle): Promise<Blob> {
  const runningHeader = `${bundle.classLabel} (${bundle.board.shortName}) · ${bundle.subject.displayName}${bundle.part ? ` (${bundle.part.displayName})` : ''} · Ch ${bundle.chapter.chapterNumber}: ${bundle.chapter.name}`;

  const coverImg = renderCoverPageToJpeg(bundle, 'Complete Chapter Study Package (All 7 Sections)');

  // Render sections starting at page 3 (Page 1 = Cover, Page 2 = Table of Contents)
  const firstPage = createContentCanvas(3, runningHeader);
  const buf: PageBuffer = {
    encodedPages: [],
    canvas: firstPage.canvas,
    ctx: firstPage.ctx,
    y: MARGIN_TOP,
    pageNumber: 3,
    runningHeader,
  };

  const tocEntries: Array<{
    order: number;
    title: string;
    subtitle: string;
    status: string;
    startPage: number;
  }> = [];

  for (let idx = 0; idx < LEARNING_SECTIONS_ORDER.length; idx += 1) {
    const sectionType = LEARNING_SECTIONS_ORDER[idx];
    if (idx > 0) {
      nextContentPage(buf);
    }
    const meta = LEARNING_SECTION_META[sectionType];
    const section = bundle.sections[sectionType];
    tocEntries.push({
      order: meta.order,
      title: meta.title,
      subtitle: meta.subtitle,
      status: section.status,
      startPage: buf.pageNumber,
    });
    drawSectionBanner(buf, meta.order, meta.title, section);
    await renderSectionContentToBuffer(buf, getSectionContentForExport(bundle, sectionType));
  }

  flushCanvas(buf);

  const tocImg = renderTocPageToJpeg(bundle, tocEntries);
  return encodeJpegPagesToPdfBlob([coverImg, tocImg, ...buf.encodedPages]);
}

export async function exportSingleSectionPdf(
  bundle: ChapterLearningBundle,
  sectionType: LearningSectionType
): Promise<{ filename: string; shared: boolean }> {
  const meta = LEARNING_SECTION_META[sectionType];
  const chNum = String(Math.max(1, bundle.chapter.chapterNumber)).padStart(2, '0');
  const chSlug = sanitizePathSegment(bundle.chapter.name, 'Chapter');
  const filename = `Ch${chNum}_${chSlug}_${meta.pdfFileName}`;
  const blob = await buildSingleSectionPdfBlob(bundle, sectionType);
  return exportFileCrossPlatform({
    filename,
    mimeType: 'application/pdf',
    data: blob,
    shareTitle: `${meta.title} — ${bundle.chapter.name}`,
    shareText: `${bundle.classLabel} (${bundle.board.shortName}) ${bundle.subject.displayName} · Chapter ${bundle.chapter.chapterNumber}`,
  });
}

export async function exportCompleteChapterPdf(
  bundle: ChapterLearningBundle
): Promise<{ filename: string; shared: boolean }> {
  const chNum = String(Math.max(1, bundle.chapter.chapterNumber)).padStart(2, '0');
  const chSlug = sanitizePathSegment(bundle.chapter.name, 'Chapter');
  const filename = `${sanitizePathSegment(bundle.classLabel, 'Class_10')}_${sanitizePathSegment(bundle.subject.displayName, 'Subject')}_Ch${chNum}_${chSlug}_Complete_Chapter.pdf`;
  const blob = await buildCompleteChapterPdfBlob(bundle);
  return exportFileCrossPlatform({
    filename,
    mimeType: 'application/pdf',
    data: blob,
    shareTitle: `Complete Chapter PDF — ${bundle.chapter.name}`,
    shareText: `${bundle.classLabel} (${bundle.board.shortName}) ${bundle.subject.displayName} · Complete 7-Section Study Package`,
  });
}

/**
 * Generates and downloads a structured ZIP Study Package containing:
 *   <exportFolderPath>/Complete_Chapter.pdf
 *   <exportFolderPath>/Full_Explanation.pdf
 *   <exportFolderPath>/Key_Points.pdf
 *   <exportFolderPath>/Main_Topics.pdf
 *   <exportFolderPath>/Important_Questions.pdf
 *   <exportFolderPath>/Predicted_Questions.pdf
 *   <exportFolderPath>/Less_Important_Topics.pdf
 *   <exportFolderPath>/Short_Notes_Quick_Revision.pdf
 */
export async function exportCompleteChapterZipPackage(
  bundle: ChapterLearningBundle,
  onProgress?: (step: number, total: number, label: string) => void
): Promise<{ filename: string; shared: boolean; filesCount: number; folderPath: string }> {
  const zip = new JSZip();
  const folder = zip.folder(bundle.exportFolderPath);
  if (!folder) {
    throw new Error('Could not initialize ZIP archive folder.');
  }

  const totalSteps = LEARNING_SECTIONS_ORDER.length + 2;

  onProgress?.(1, totalSteps, 'Building Complete_Chapter.pdf (Cover + TOC + 7 Sections)...');
  const masterBlob = await buildCompleteChapterPdfBlob(bundle);
  folder.file('Complete_Chapter.pdf', masterBlob);

  for (let i = 0; i < LEARNING_SECTIONS_ORDER.length; i++) {
    const sectionType = LEARNING_SECTIONS_ORDER[i];
    const meta = LEARNING_SECTION_META[sectionType];
    onProgress?.(i + 2, totalSteps, `Building ${meta.pdfFileName}...`);
    const secBlob = await buildSingleSectionPdfBlob(bundle, sectionType);
    folder.file(meta.pdfFileName, secBlob);
  }

  onProgress?.(totalSteps, totalSteps, 'Compressing ZIP study package...');
  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const chNum = String(Math.max(1, bundle.chapter.chapterNumber)).padStart(2, '0');
  const chSlug = sanitizePathSegment(bundle.chapter.name, 'Chapter');
  const filename = `${sanitizePathSegment(bundle.classLabel, 'Class_10')}_${sanitizePathSegment(bundle.subject.displayName, 'Subject')}_Ch${chNum}_${chSlug}_StudyPackage.zip`;

  const result = await exportFileCrossPlatform({
    filename,
    mimeType: 'application/zip',
    data: zipBlob,
    shareTitle: `${bundle.chapter.name} — Complete Study Package ZIP`,
    shareText: `${bundle.exportFolderPath} (Complete PDF + 7 Section PDFs)`,
  });

  return {
    ...result,
    filesCount: LEARNING_SECTIONS_ORDER.length + 1,
    folderPath: bundle.exportFolderPath,
  };
}
