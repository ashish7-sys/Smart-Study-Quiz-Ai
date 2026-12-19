import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, Contrast, Image as ImageIcon, Loader2, RotateCcw, Sparkles, X, ZoomIn } from 'lucide-react';
import { autoHighlightQuestionForBoard, WhiteboardMathText } from './WhiteboardMathText';
import {
  buildLiveNotebookLines,
  computeVoiceSyncedHighlights,
  parseSolutionToRichBlocks,
  tokenizeBoardLineForReveal,
  type LiveNotebookLine,
  type SolutionBlock,
} from '../utils/whiteboardSync';
import {
  cropAndEnhanceDiagramFromImage,
  type EnhancedDiagramResult,
} from '../utils/diagramImageProcessor';
import type {
  DrawArrowCommand,
  DrawShapeCommand,
  DrawTriangleCommand,
  HighlightAnnotationStyle,
  HighlightElementCommand,
  HighlightQuestionPartCommand,
  WhiteboardDrawCommand,
  WhiteboardPreparedSolution,
  WhiteboardViewMode,
  WriteFormulaStepCommand,
  WriteTextCommand,
} from '../types/whiteboardTutor';

const VIBRANT_PALETTE = ['#38bdf8', '#f472b6', '#fbbf24', '#34d399', '#c084fc', '#fb923c'];

/**
 * Ensures every pen stroke is vividly legible on StudyQuiz AI's dark purple/navy board.
 * Converts dark/black ink automatically to bright neon colors.
 */
export function ensureVibrantDarkBoardColor(raw?: string, index = 0): string {
  const fallback = VIBRANT_PALETTE[index % VIBRANT_PALETTE.length];
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (
    trimmed === 'black' ||
    trimmed === '#000' ||
    trimmed === '#000000' ||
    trimmed === 'navy' ||
    trimmed === 'darkblue' ||
    trimmed === 'darkslategray' ||
    trimmed === 'charcoal'
  ) {
    return fallback;
  }

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (luminance < 0.36) {
      return fallback;
    }
    return `#${hex}`;
  }
  return raw;
}

const QUESTION_MARKER_COLORS: Record<string, string> = {
  cyan: '#38bdf8',
  amber: '#fbbf24',
  fuchsia: '#f472b6',
  emerald: '#34d399',
  purple: '#c084fc',
  orange: '#fb923c',
};

function resolveNeonMarkerColor(raw?: string, idx = 0): string {
  if (!raw) return VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
  const lower = raw.trim().toLowerCase();
  if (QUESTION_MARKER_COLORS[lower]) return QUESTION_MARKER_COLORS[lower];
  return ensureVibrantDarkBoardColor(raw, idx);
}

interface QuestionOverlayResult {
  matchedTargets: Set<string>;
  nodes: React.ReactNode;
}

function normalizeSuperscriptsForSearch(raw: string): string {
  return raw
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/¹/g, '^1')
    .replace(/⁰/g, '^0');
}

function stripFocusColorTags(raw: string): string {
  return raw.replace(/\{\{(?:glow-)?[a-z]+:([\s\S]*?)\}\}/gi, '$1');
}

function renderQuestionWithNeonMarkers(
  questionText: string,
  markers: HighlightQuestionPartCommand[]
): QuestionOverlayResult {
  const matchedTargets = new Set<string>();
  if (!questionText || markers.length === 0) {
    return { matchedTargets, nodes: <WhiteboardMathText text={questionText} /> };
  }

  // Work on clean plain question text (without synthetic {{color:...}} tags) when AI places targeted markers
  const plainQuestion = stripFocusColorTags(questionText);

  // Prefer the latest markers first (limit to 4 distinct active targets so header stays crisp)
  const deduped: HighlightQuestionPartCommand[] = [];
  const seen = new Set<string>();
  for (let i = markers.length - 1; i >= 0; i -= 1) {
    const m = markers[i];
    const key = m.targetText.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(m);
    if (deduped.length >= 4) break;
  }

  // Find non-overlapping matches in plainQuestion (supporting both ² and ^2 notation)
  const lowerQ = plainQuestion.toLowerCase();
  const normalizedQ = normalizeSuperscriptsForSearch(lowerQ);
  const spans: Array<{
    start: number;
    end: number;
    marker: HighlightQuestionPartCommand;
    color: string;
  }> = [];

  deduped.forEach((marker, idx) => {
    const target = marker.targetText.trim();
    if (!target) return;
    let pos = lowerQ.indexOf(target.toLowerCase());
    let matchLen = target.length;
    if (pos < 0) {
      const normTarget = normalizeSuperscriptsForSearch(target.toLowerCase());
      const normPos = normalizedQ.indexOf(normTarget);
      if (normPos >= 0 && normalizedQ.length === lowerQ.length) {
        pos = normPos;
        matchLen = normTarget.length;
      } else if (normPos >= 0) {
        // Re-try directly against plainQuestion after mapping ^2 -> ² or ² -> ^2
        const altTarget = target.replace(/²/g, '^2').replace(/³/g, '^3');
        pos = lowerQ.indexOf(altTarget.toLowerCase());
        matchLen = altTarget.length;
      }
    }
    if (pos < 0) return;
    const end = pos + matchLen;
    const overlaps = spans.some((s) => !(end <= s.start || pos >= s.end));
    if (overlaps) return;
    matchedTargets.add(target.toLowerCase());
    spans.push({
      start: pos,
      end,
      marker,
      color: resolveNeonMarkerColor(marker.color, idx),
    });
  });

  if (spans.length === 0) {
    return { matchedTargets, nodes: <WhiteboardMathText text={questionText} /> };
  }

  spans.sort((a, b) => a.start - b.start);
  const parts: React.ReactNode[] = [];
  let cursor = 0;

  spans.forEach((span, idx) => {
    if (span.start > cursor) {
      parts.push(
        <React.Fragment key={`q-pre-${idx}`}>
          <WhiteboardMathText text={plainQuestion.slice(cursor, span.start)} />
        </React.Fragment>
      );
    }
    const snippet = plainQuestion.slice(span.start, span.end);
    const style = span.marker.style || 'circle';
    parts.push(
      <span
        key={`q-mark-${idx}`}
        data-testid="whiteboard-question-part-marker"
        data-marker-style={style}
        className={`relative mx-0.5 inline-flex items-center align-baseline font-extrabold transition-all duration-300 ${
          style === 'circle'
            ? 'rounded-full px-2 py-0.5'
            : style === 'highlight'
            ? 'rounded-md px-1.5 py-0.5'
            : 'pb-0.5'
        }`}
        style={
          style === 'circle'
            ? {
                border: `2px solid ${span.color}`,
                backgroundColor: `${span.color}22`,
                boxShadow: `0 0 12px ${span.color}55`,
                color: '#ffffff',
              }
            : style === 'highlight'
            ? {
                backgroundColor: `${span.color}33`,
                boxShadow: `inset 0 0 0 1px ${span.color}88`,
                color: '#ffffff',
              }
            : {
                borderBottom: `2.5px solid ${span.color}`,
                boxShadow: `0 4px 10px -4px ${span.color}`,
                color: span.color,
              }
        }
      >
        <WhiteboardMathText text={snippet} />
      </span>
    );
    cursor = span.end;
  });

  if (cursor < plainQuestion.length) {
    parts.push(
      <React.Fragment key="q-tail">
        <WhiteboardMathText text={plainQuestion.slice(cursor)} />
      </React.Fragment>
    );
  }

  return { matchedTargets, nodes: <>{parts}</> };
}

interface ProgressiveBoardLineProps {
  text: string;
  revealKey: string;
  animate: boolean;
  isSpeaking: boolean;
  alreadyRevealed: boolean;
  onRevealComplete: (key: string) => void;
}

const ProgressiveBoardLine: React.FC<ProgressiveBoardLineProps> = ({
  text,
  revealKey,
  animate,
  isSpeaking,
  alreadyRevealed,
  onRevealComplete,
}) => {
  const tokens = useMemo(() => tokenizeBoardLineForReveal(text), [text]);
  const shouldAnimate = animate && !alreadyRevealed && tokens.length > 1;
  const [visibleCount, setVisibleCount] = useState<number>(() =>
    shouldAnimate ? 1 : tokens.length
  );
  const completedRef = useRef<boolean>(!shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate) {
      setVisibleCount(tokens.length);
      if (!completedRef.current) {
        completedRef.current = true;
        onRevealComplete(revealKey);
      }
      return;
    }

    if (visibleCount >= tokens.length) {
      if (!completedRef.current) {
        completedRef.current = true;
        onRevealComplete(revealKey);
      }
      return;
    }

    // Pace pen reveal cleanly with teacher voice while bounding max single-line draw time (~1.9s)
    const perTokenMs = Math.max(
      24,
      Math.min(isSpeaking ? 56 : 32, Math.floor(1900 / Math.max(1, tokens.length)))
    );
    const tid = window.setTimeout(() => {
      setVisibleCount((prev) => Math.min(tokens.length, prev + 1));
    }, perTokenMs);

    return () => window.clearTimeout(tid);
  }, [shouldAnimate, visibleCount, tokens.length, isSpeaking, revealKey, onRevealComplete]);

  const isRevealing = shouldAnimate && visibleCount < tokens.length;
  const displayText = isRevealing ? tokens.slice(0, visibleCount).join('') : text;

  return (
    <>
      <WhiteboardMathText text={displayText} />
      {isRevealing && (
        <span
          aria-hidden="true"
          data-testid="whiteboard-pen-cursor"
          className="ml-1 inline-block h-2 w-2 animate-pulse rounded-full bg-fuchsia-300 align-middle shadow-[0_0_8px_#e879f9]"
        />
      )}
    </>
  );
};

interface AnimatedPenPathProps {
  d: string;
  stroke: string;
  strokeWidth?: number;
  dashed?: boolean;
  fill?: string;
  durationMs?: number;
  replaySeed: number;
  instant?: boolean;
}

const AnimatedPenPath: React.FC<AnimatedPenPathProps> = ({
  d,
  stroke,
  strokeWidth = 3,
  dashed = false,
  fill = 'none',
  durationMs = 740,
  replaySeed,
  instant = false,
}) => {
  const pathRef = useRef<SVGPathElement | null>(null);
  const [totalLength, setTotalLength] = useState(0);
  const [progress, setProgress] = useState(instant ? 1 : 0);
  const [tipPoint, setTipPoint] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = pathRef.current;
    if (!el) return;
    let length = 0;
    try {
      length = el.getTotalLength();
    } catch {
      length = 0;
    }
    setTotalLength(length);
    if (instant || length <= 0) {
      setProgress(1);
      setTipPoint(null);
      return;
    }

    let rafId = 0;
    const startTs = performance.now();
    setProgress(0);

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setProgress(eased);
      if (t < 1) {
        try {
          const pt = el.getPointAtLength(Math.max(0, Math.min(length, length * eased)));
          setTipPoint({ x: pt.x, y: pt.y });
        } catch {
          setTipPoint(null);
        }
        rafId = requestAnimationFrame(tick);
      } else {
        setTipPoint(null);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [d, durationMs, replaySeed, instant]);

  const dashOffset = totalLength > 0 ? totalLength * (1 - progress) : 0;

  return (
    <g>
      <path
        ref={pathRef}
        d={d}
        fill={progress >= 0.95 ? fill : 'none'}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashed ? '9 7' : totalLength > 0 ? `${totalLength}` : undefined}
        strokeDashoffset={dashed ? 0 : dashOffset}
        style={{
          filter: `drop-shadow(0 0 6px ${stroke}88)`,
          opacity: dashed ? progress : 1,
        }}
      />
      {tipPoint && progress < 0.99 && (
        <g transform={`translate(${tipPoint.x}, ${tipPoint.y})`}>
          <circle r="7.5" fill={stroke} opacity="0.28" />
          <circle r="3.6" fill="#ffffff" stroke={stroke} strokeWidth="2" />
        </g>
      )}
    </g>
  );
};

function buildShapePath(cmd: DrawShapeCommand): { d: string; labelX: number; labelY: number } {
  const x1 = cmd.x1;
  const y1 = cmd.y1;
  const x2 = cmd.x2 ?? x1 + 140;
  const y2 = cmd.y2 ?? y1;
  const r = cmd.radius ?? Math.max(24, Math.hypot(x2 - x1, y2 - y1) / 2);

  switch (cmd.shape) {
    case 'circle': {
      const d = `M ${x1 - r} ${y1} A ${r} ${r} 0 1 0 ${x1 + r} ${y1} A ${r} ${r} 0 1 0 ${x1 - r} ${y1} Z`;
      return { d, labelX: x1, labelY: Math.max(26, y1 - r - 12) };
    }
    case 'ellipse': {
      const rx = Math.max(20, Math.abs(x2 - x1) / 2 || r);
      const ry = Math.max(16, Math.abs(y2 - y1) / 2 || r * 0.65);
      const d = `M ${x1 - rx} ${y1} A ${rx} ${ry} 0 1 0 ${x1 + rx} ${y1} A ${rx} ${ry} 0 1 0 ${x1 - rx} ${y1} Z`;
      return { d, labelX: x1, labelY: Math.max(26, y1 - ry - 12) };
    }
    case 'rect': {
      const w = x2 > x1 ? x2 - x1 : Math.max(40, x2);
      const h = y2 > y1 ? y2 - y1 : Math.max(30, y2);
      const d = `M ${x1} ${y1} L ${x1 + w} ${y1} L ${x1 + w} ${y1 + h} L ${x1} ${y1 + h} Z`;
      return { d, labelX: x1 + w / 2, labelY: Math.max(24, y1 - 10) };
    }
    case 'arrow': {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = 14;
      const hx1 = x2 - headLen * Math.cos(angle - Math.PI / 6);
      const hy1 = y2 - headLen * Math.sin(angle - Math.PI / 6);
      const hx2 = x2 - headLen * Math.cos(angle + Math.PI / 6);
      const hy2 = y2 - headLen * Math.sin(angle + Math.PI / 6);
      const d = `M ${x1} ${y1} L ${x2} ${y2} M ${hx1} ${hy1} L ${x2} ${y2} L ${hx2} ${hy2}`;
      return { d, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 12 };
    }
    case 'axes': {
      const xEnd = x2 > x1 ? x2 : 700;
      const yTop = y2 < y1 ? y2 : 70;
      const d = `M ${x1} ${yTop} L ${x1} ${y1} L ${xEnd} ${y1} M ${x1 - 7} ${yTop + 11} L ${x1} ${yTop} L ${x1 + 7} ${yTop + 11} M ${xEnd - 11} ${y1 - 7} L ${xEnd} ${y1} L ${xEnd - 11} ${y1 + 7}`;
      return { d, labelX: xEnd - 24, labelY: y1 + 22 };
    }
    case 'arc': {
      const d = `M ${x1 - r} ${y1} A ${r} ${r} 0 0 1 ${x1 + r} ${y1}`;
      return { d, labelX: x1, labelY: y1 - r - 10 };
    }
    case 'curve': {
      if (cmd.points && cmd.points.length >= 2) {
        const pts = cmd.points;
        let d = `M ${pts[0].x} ${pts[0].y}`;
        for (let i = 1; i < pts.length; i += 1) {
          d += ` L ${pts[i].x} ${pts[i].y}`;
        }
        const mid = pts[Math.floor(pts.length / 2)];
        return { d, labelX: mid.x, labelY: mid.y - 12 };
      }
      const cx = (x1 + x2) / 2;
      const cy = Math.min(y1, y2) - 70;
      const d = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
      return { d, labelX: cx, labelY: cy - 8 };
    }
    case 'polygon': {
      if (cmd.points && cmd.points.length >= 3) {
        const pts = cmd.points;
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';
        const avgX = pts.reduce((acc, p) => acc + p.x, 0) / pts.length;
        const minY = Math.min(...pts.map((p) => p.y));
        return { d, labelX: avgX, labelY: Math.max(24, minY - 12) };
      }
      return {
        d: `M ${x1} ${y1} L ${x2} ${y1} L ${(x1 + x2) / 2} ${y2} Z`,
        labelX: (x1 + x2) / 2,
        labelY: Math.min(y1, y2) - 12,
      };
    }
    case 'line':
    default: {
      const d = `M ${x1} ${y1} L ${x2} ${y2}`;
      return { d, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 10 };
    }
  }
}

function buildRightAngleSquarePath(cmd: DrawTriangleCommand): string | null {
  if (!cmd.rightAngleAt || cmd.rightAngleAt === 'none') return null;
  let v = cmd.p1;
  let a = cmd.p2;
  let b = cmd.p3;
  if (cmd.rightAngleAt === 'p2') {
    v = cmd.p2;
    a = cmd.p1;
    b = cmd.p3;
  } else if (cmd.rightAngleAt === 'p3') {
    v = cmd.p3;
    a = cmd.p1;
    b = cmd.p2;
  }
  const lenA = Math.hypot(a.x - v.x, a.y - v.y) || 1;
  const lenB = Math.hypot(b.x - v.x, b.y - v.y) || 1;
  const size = Math.min(22, lenA * 0.2, lenB * 0.2);
  const ux = ((a.x - v.x) / lenA) * size;
  const uy = ((a.y - v.y) / lenA) * size;
  const vx = ((b.x - v.x) / lenB) * size;
  const vy = ((b.y - v.y) / lenB) * size;

  return `M ${v.x + ux} ${v.y + uy} L ${v.x + ux + vx} ${v.y + uy + vy} L ${v.x + vx} ${v.y + vy}`;
}

/**
 * Generates animated hand-drawn SVG focus annotation paths for `underline` and oval `circle` (ghera).
 */
export function buildFocusAnnotationPath(
  style: HighlightAnnotationStyle,
  bounds: { x: number; y: number; w: number; h: number }
): string {
  const { x, y, w, h } = bounds;
  if (style === 'underline') {
    const yLine = y + h + 5;
    const midX = x + w / 2;
    return `M ${x - 4} ${yLine} Q ${midX} ${yLine + 5} ${x + w + 4} ${yLine - 1}`;
  }
  if (style === 'circle') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = Math.max(24, w / 2 + 14);
    const ry = Math.max(16, h / 2 + 10);
    return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy}`;
  }
  return `M ${x - 6} ${y - 6} L ${x + w + 6} ${y - 6} L ${x + w + 6} ${y + h + 6} L ${x - 6} ${y + h + 6} Z`;
}

const GENERIC_IMAGE_PLACEHOLDER_RE =
  /^(analyze this photo|solve the question shown|please carefully inspect the attached|analyze selected image|analyze \d+ attached images)/i;

const SOLUTION_ACCENT_STYLES: Record<
  NonNullable<SolutionBlock['accent']>,
  { heading: string; dot: string; border: string; bg: string }
> = {
  cyan: {
    heading: 'text-cyan-300',
    dot: 'bg-cyan-400',
    border: 'border-cyan-400/25',
    bg: 'bg-cyan-500/10',
  },
  amber: {
    heading: 'text-amber-300',
    dot: 'bg-amber-400',
    border: 'border-amber-400/25',
    bg: 'bg-amber-500/10',
  },
  pink: {
    heading: 'text-pink-300',
    dot: 'bg-pink-400',
    border: 'border-pink-400/25',
    bg: 'bg-pink-500/10',
  },
  violet: {
    heading: 'text-violet-300',
    dot: 'bg-violet-400',
    border: 'border-violet-400/25',
    bg: 'bg-violet-500/10',
  },
  emerald: {
    heading: 'text-emerald-300',
    dot: 'bg-emerald-400',
    border: 'border-emerald-400/35',
    bg: 'bg-emerald-500/12',
  },
};

export interface WhiteboardTutorCanvasProps {
  commands: WhiteboardDrawCommand[];
  viewMode: WhiteboardViewMode;
  questionText: string;
  highlightedQuestion?: string;
  subjectTag?: string;
  questionImageUrl?: string | null;
  preparedSolution?: WhiteboardPreparedSolution | null;
  isPreparingSolution?: boolean;
  isLiveDrawing?: boolean;
  isScrubbing?: boolean;
  replaySeed?: number;
  isSpeaking?: boolean;
  assistantSpeechText?: string;
  recentSpeechChunk?: string;
  questionHeaderActions?: React.ReactNode;
  solveError?: string | null;
  onRetrySolve?: () => void;
}

export const WhiteboardTutorCanvas: React.FC<WhiteboardTutorCanvasProps> = ({
  commands,
  viewMode,
  questionText,
  highlightedQuestion,
  subjectTag,
  questionImageUrl,
  preparedSolution,
  isPreparingSolution = false,
  isLiveDrawing = false,
  isScrubbing = false,
  replaySeed = 0,
  isSpeaking = false,
  assistantSpeechText = '',
  recentSpeechChunk = '',
  questionHeaderActions,
  solveError = null,
  onRetrySolve,
}) => {
  const [zoomedImg, setZoomedImg] = useState(false);
  const [userScrolledUp, setUserScrolledUp] = useState(false);
  const [diagramContrastMode, setDiagramContrastMode] = useState<'chalk' | 'original'>('chalk');
  const [enhancedDiagram, setEnhancedDiagram] = useState<EnhancedDiagramResult | null>(null);
  const [isCroppingDiagram, setIsCroppingDiagram] = useState(false);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);

  const hasVoiceActivity = Boolean(
    isSpeaking || assistantSpeechText.trim() || recentSpeechChunk.trim()
  );

  const {
    diagramCommands,
    formulaSteps,
    highlightCommands,
    questionHighlights,
    connectorArrows,
    hasGeometricDiagram,
    commandExtractedQuestion,
    commandSubjectTag,
    commandDiagramBox,
  } = useMemo(() => {
    const diagrams: Array<
      DrawTriangleCommand | DrawShapeCommand | WriteTextCommand | HighlightElementCommand
    > = [];
    const steps: WriteFormulaStepCommand[] = [];
    const highlights: HighlightElementCommand[] = [];
    const qHighlights: HighlightQuestionPartCommand[] = [];
    const arrows: DrawArrowCommand[] = [];
    let cmdQ = '';
    let cmdSubj = '';
    let cmdBox: [number, number, number, number] | null = null;

    let hasGeom = false;
    for (const cmd of commands) {
      if (cmd.type === 'draw_triangle' || cmd.type === 'draw_shape') {
        hasGeom = true;
        break;
      }
    }

    for (const cmd of commands) {
      if (cmd.type === 'clear_board') continue;
      if (cmd.type === 'set_question_text') {
        if (cmd.questionText?.trim()) cmdQ = cmd.questionText.trim();
        if (cmd.subjectTag?.trim()) cmdSubj = cmd.subjectTag.trim();
        if (cmd.diagramBox && cmd.diagramBox.length === 4) cmdBox = cmd.diagramBox;
        continue;
      }
      if (cmd.type === 'highlight_question_part') {
        qHighlights.push(cmd);
        continue;
      }
      if (cmd.type === 'draw_arrow') {
        arrows.push(cmd);
        continue;
      }
      if (cmd.type === 'write_formula_step') {
        const existingIdx = steps.findIndex((s) => s.stepNumber === cmd.stepNumber);
        if (existingIdx >= 0) {
          steps[existingIdx] = cmd;
        } else {
          steps.push(cmd);
        }
      } else if (cmd.type === 'draw_triangle' || cmd.type === 'draw_shape') {
        diagrams.push(cmd);
      } else if (cmd.type === 'write_text') {
        if (hasGeom) {
          diagrams.push(cmd);
        }
      } else if (cmd.type === 'highlight_element') {
        highlights.push(cmd);
        const tid = (cmd.targetId || '').trim().toLowerCase();
        if (
          hasGeom &&
          (cmd.x !== undefined ||
            cmd.y !== undefined ||
            (!tid.startsWith('step') && !tid.startsWith('line')))
        ) {
          diagrams.push(cmd);
        }
      }
    }
    steps.sort((a, b) => a.stepNumber - b.stepNumber);
    return {
      diagramCommands: hasGeom ? diagrams : [],
      formulaSteps: steps,
      highlightCommands: highlights,
      questionHighlights: qHighlights,
      connectorArrows: arrows,
      hasGeometricDiagram: hasGeom,
      commandExtractedQuestion: cmdQ,
      commandSubjectTag: cmdSubj,
      commandDiagramBox: cmdBox,
    };
  }, [commands]);

  const effectiveDiagramBox = commandDiagramBox || preparedSolution?.diagramBox || null;
  const diagramBoxKey = effectiveDiagramBox ? effectiveDiagramBox.join(',') : '';
  const shouldDisplayPhotoDiagram = Boolean(
    questionImageUrl && (effectiveDiagramBox || preparedSolution?.needsDiagram)
  );

  // Crop & high-contrast chalk-enhance the actual diagram figure from the attached photo so its edges NEVER blend into the dark board!
  useEffect(() => {
    if (!questionImageUrl || !shouldDisplayPhotoDiagram) {
      setEnhancedDiagram(null);
      setIsCroppingDiagram(false);
      return;
    }
    let cancelled = false;
    setIsCroppingDiagram(true);
    void cropAndEnhanceDiagramFromImage(questionImageUrl, effectiveDiagramBox)
      .then((res) => {
        if (cancelled) return;
        setEnhancedDiagram(res);
      })
      .finally(() => {
        if (!cancelled) setIsCroppingDiagram(false);
      });
    return () => {
      cancelled = true;
    };
  }, [questionImageUrl, shouldDisplayPhotoDiagram, diagramBoxKey]);

  // Fallback diagram from preparedSolution (ONLY when no photo diagram is shown — never render ugly 2-line SVGs over real photos!)
  const effectiveDiagramCommands = useMemo(() => {
    if (shouldDisplayPhotoDiagram || (questionImageUrl && isPreparingSolution)) return [];
    if (diagramCommands.length > 0) return diagramCommands;
    const preparedDiagrams = preparedSolution?.diagramCommands;
    if (!preparedDiagrams || preparedDiagrams.length === 0) return [];
    const filtered: Array<
      DrawTriangleCommand | DrawShapeCommand | WriteTextCommand | HighlightElementCommand
    > = [];
    for (const cmd of preparedDiagrams) {
      if (
        cmd.type === 'draw_triangle' ||
        cmd.type === 'draw_shape' ||
        cmd.type === 'write_text'
      ) {
        filtered.push(cmd);
      }
    }
    return filtered;
  }, [
    shouldDisplayPhotoDiagram,
    questionImageUrl,
    isPreparingSolution,
    diagramCommands,
    preparedSolution?.diagramCommands,
  ]);

  // Natural notebook lines for Live Solution (never boxed rectangle cards!)
  const liveNotebookLines = useMemo<LiveNotebookLine[]>(() => {
    const fromLive = buildLiveNotebookLines(commands, hasGeometricDiagram);
    if (fromLive.length > 0) return fromLive;
    if (!isLiveDrawing && preparedSolution?.liveBoardLines && preparedSolution.liveBoardLines.length > 0) {
      return preparedSolution.liveBoardLines
        .filter((l) => Boolean(l.text?.trim()))
        .map((l, idx) => {
          const id = (l.id || `line-${idx + 1}`).trim().toLowerCase();
          return {
            id,
            aliasIds: [id, `line-${idx + 1}`, `step-${idx + 1}`, String(idx + 1)],
            kind: l.kind || 'text',
            text: l.text.trim(),
            color: l.color,
            speakKeywords: l.speakKeywords,
          };
        });
    }
    return [];
  }, [commands, hasGeometricDiagram, isLiveDrawing, preparedSolution?.liveBoardLines]);

  // Strict voice-synchronized highlights: guaranteed empty before teacher speaks!
  const voiceHighlights = useMemo(
    () =>
      computeVoiceSyncedHighlights({
        lines: liveNotebookLines,
        highlightCommands,
        assistantSpeechText,
        recentSpeechChunk,
        isSpeaking,
        isReplayMode: isScrubbing,
      }),
    [
      liveNotebookLines,
      highlightCommands,
      assistantSpeechText,
      recentSpeechChunk,
      isSpeaking,
      isScrubbing,
    ]
  );

  const handleBoardScroll = () => {
    const el = boardScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setUserScrolledUp(distFromBottom > 90);
  };

  // Reset scroll to top when switching into Steps or Solution so the user sees the top of the tab immediately
  useEffect(() => {
    if (viewMode === 'steps' || viewMode === 'solution') {
      setUserScrolledUp(false);
      boardScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [viewMode]);

  const lineElementRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const completedLineKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    completedLineKeysRef.current.clear();
  }, [replaySeed]);

  useEffect(() => {
    if (liveNotebookLines.length === 0) {
      completedLineKeysRef.current.clear();
    }
  }, [liveNotebookLines.length]);

  const markLineRevealComplete = useMemo(
    () => (key: string) => {
      completedLineKeysRef.current.add(key);
    },
    []
  );

  const primaryHighlightedLineId = useMemo(() => {
    for (const [lineId, hl] of voiceHighlights.entries()) {
      if (hl.isPrimaryFocus) return lineId;
    }
    return null;
  }, [voiceHighlights]);

  // Smooth notebook auto-scroll: follow newly written lines and center the active highlighted line (ghera)
  useEffect(() => {
    if (viewMode !== 'live' || isScrubbing || userScrolledUp || !boardScrollRef.current) return;
    const rafId = window.requestAnimationFrame(() => {
      const container = boardScrollRef.current;
      if (!container) return;
      if (primaryHighlightedLineId) {
        const targetEl = lineElementRefs.current.get(primaryHighlightedLineId);
        if (targetEl) {
          const targetCenter =
            targetEl.offsetTop - container.clientHeight / 2 + targetEl.clientHeight / 2;
          container.scrollTo({ top: Math.max(0, targetCenter), behavior: 'smooth' });
          return;
        }
      }
      const lastLine = liveNotebookLines[liveNotebookLines.length - 1];
      if (lastLine) {
        const lastEl = lineElementRefs.current.get(lastLine.id);
        if (lastEl) {
          const targetBottom = lastEl.offsetTop + lastEl.clientHeight - container.clientHeight + 48;
          if (targetBottom > 0) {
            container.scrollTo({ top: targetBottom, behavior: 'smooth' });
            return;
          }
        }
      }
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    liveNotebookLines,
    effectiveDiagramCommands.length,
    connectorArrows.length,
    highlightCommands.length,
    questionHighlights.length,
    primaryHighlightedLineId,
    viewMode,
    isScrubbing,
    userScrolledUp,
  ]);

  const effectiveSubjectTag =
    commandSubjectTag || subjectTag || preparedSolution?.subjectTag || '';

  const effectiveHighlightedQuestion = useMemo(() => {
    const candidates = [
      commandExtractedQuestion,
      highlightedQuestion,
      preparedSolution?.highlightedQuestion,
      preparedSolution?.extractedQuestion,
      questionText,
    ];
    for (const c of candidates) {
      const cleaned = (c || '').trim();
      if (cleaned && !GENERIC_IMAGE_PLACEHOLDER_RE.test(cleaned)) {
        return autoHighlightQuestionForBoard(cleaned);
      }
    }
    return '';
  }, [
    commandExtractedQuestion,
    highlightedQuestion,
    preparedSolution?.highlightedQuestion,
    preparedSolution?.extractedQuestion,
    questionText,
  ]);

  const isExtractingImageQuestion = Boolean(
    questionImageUrl && !effectiveHighlightedQuestion && (isPreparingSolution || isLiveDrawing)
  );

  // Structured Steps list for the dedicated `Steps` tab ONLY
  const effectiveSteps = useMemo(() => {
    if (preparedSolution?.steps && preparedSolution.steps.length > 0) {
      return preparedSolution.steps;
    }
    return formulaSteps.map((s) => ({
      stepNumber: s.stepNumber,
      title: s.title || `Step ${s.stepNumber}`,
      formula: s.formula,
      explanation: s.explanation || '',
      color: s.color || s.accent,
    }));
  }, [preparedSolution, formulaSteps]);

  // Direct, color-coded AI-chat answer blocks for the dedicated `Solution` tab ONLY
  const solutionBlocks = useMemo(
    () => parseSolutionToRichBlocks(preparedSolution?.fullSolutionMarkdown || '', preparedSolution),
    [preparedSolution]
  );

  const hasConclusionInSolution = useMemo(
    () => solutionBlocks.some((b) => b.kind === 'conclusion'),
    [solutionBlocks]
  );

  const renderedQuestionHeader = useMemo(
    () => renderQuestionWithNeonMarkers(effectiveHighlightedQuestion, questionHighlights),
    [effectiveHighlightedQuestion, questionHighlights]
  );

  const unmatchedQuestionHighlights = useMemo(() => {
    if (questionHighlights.length === 0) return [];
    const seen = new Set<string>();
    const list: HighlightQuestionPartCommand[] = [];
    for (let i = questionHighlights.length - 1; i >= 0; i -= 1) {
      const m = questionHighlights[i];
      const key = m.targetText.trim().toLowerCase();
      if (!key || seen.has(key) || renderedQuestionHeader.matchedTargets.has(key)) continue;
      seen.add(key);
      list.push(m);
      if (list.length >= 3) break;
    }
    return list.reverse();
  }, [questionHighlights, renderedQuestionHeader.matchedTargets]);

  const hasLiveBoardContent =
    shouldDisplayPhotoDiagram ||
    effectiveDiagramCommands.length > 0 ||
    liveNotebookLines.length > 0 ||
    connectorArrows.length > 0;

  return (
    <div
      ref={boardScrollRef}
      onScroll={handleBoardScroll}
      data-testid="whiteboard-classroom-surface"
      className="relative flex h-full w-full flex-col overflow-y-auto overscroll-y-contain rounded-2xl border border-purple-400/25 bg-[radial-gradient(circle_at_15%_10%,rgba(124,58,237,0.18),transparent_42%),radial-gradient(circle_at_85%_90%,rgba(56,189,248,0.12),transparent_42%),linear-gradient(160deg,#120b34_0%,#0b0722_52%,#060414_100%)] p-3 shadow-[inset_0_0_48px_rgba(124,58,237,0.16)] sm:p-4"
      style={{
        backgroundImage:
          'radial-gradient(rgba(167, 139, 250, 0.14) 1px, transparent 1px), linear-gradient(160deg, #120b34 0%, #0b0722 52%, #060414 100%)',
        backgroundSize: '26px 26px, 100% 100%',
      }}
    >
      {/* ================================================================== */}
      {/* TOP CLASSROOM ZONE: CLEAN EXTRACTED QUESTION HEADER                */}
      {/* ================================================================== */}
      {(effectiveHighlightedQuestion || isExtractingImageQuestion || questionImageUrl) && (
        <div
          data-testid="whiteboard-question-header"
          className="mb-3 shrink-0 rounded-2xl border border-fuchsia-400/25 bg-[#170f42]/90 px-3.5 py-2.5 shadow-[0_6px_22px_rgba(5,2,18,0.5)]"
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-black tracking-wider text-amber-300 uppercase">
                Question
              </span>
              {effectiveSubjectTag && (
                <span className="rounded-md border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-cyan-200">
                  {effectiveSubjectTag}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {questionHeaderActions}
              {questionImageUrl && (
                <button
                  type="button"
                  data-testid="whiteboard-view-photo-btn"
                  onClick={() => setZoomedImg(true)}
                  title="View attached photo"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-200 transition hover:bg-cyan-500/25"
                >
                  <ImageIcon className="h-3 w-3" />
                  Photo
                </button>
              )}
            </div>
          </div>

          {effectiveHighlightedQuestion ? (
            <div className="whitespace-pre-wrap text-sm font-bold leading-relaxed text-white sm:text-[15px]">
              {renderedQuestionHeader.nodes}
              {unmatchedQuestionHighlights.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {unmatchedQuestionHighlights.map((m, i) => {
                    const c = resolveNeonMarkerColor(m.color, i);
                    return (
                      <span
                        key={`q-focus-pill-${i}`}
                        data-testid="whiteboard-question-part-marker"
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold text-white"
                        style={{
                          border: `1.5px solid ${c}`,
                          backgroundColor: `${c}20`,
                          boxShadow: `0 0 10px ${c}44`,
                        }}
                      >
                        <WhiteboardMathText text={m.targetText} />
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          ) : isExtractingImageQuestion ? (
            <div className="flex items-center gap-2 py-1 text-xs font-semibold text-indigo-200/85">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
              <span>Reading question &amp; diagram from image...</span>
            </div>
          ) : (
            <div className="text-xs font-semibold text-indigo-200/80">
              Question attached as photo (tap Photo above to preview).
            </div>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 1: LIVE SOLUTION (NATURAL NOTEBOOK FLOW + VOICE MARKS)   */}
      {/* ================================================================== */}
      {viewMode === 'live' && (
        <div className="flex flex-1 flex-col gap-3">
          {/* Cropped High-Contrast Photo Diagram Area (real textbook/question figure — edges enhanced so NEVER dark-on-dark!) */}
          {shouldDisplayPhotoDiagram && (
            <div
              data-testid="whiteboard-photo-diagram"
              className="relative w-full shrink-0 overflow-hidden rounded-2xl border border-cyan-400/35 bg-[#0a0620]/95 p-2.5 shadow-[inset_0_0_28px_rgba(56,189,248,0.12)] sm:p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-black tracking-wider text-cyan-200 uppercase">
                    Diagram
                  </span>
                  <span className="text-[10px] font-semibold text-indigo-200/70">
                    {diagramContrastMode === 'chalk' ? 'High-Contrast Chalk' : 'Original Light'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="whiteboard-diagram-contrast-toggle"
                    onClick={() =>
                      setDiagramContrastMode((m) => (m === 'chalk' ? 'original' : 'chalk'))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-purple-400/35 bg-purple-500/15 px-2 py-0.5 text-[10px] font-extrabold text-purple-100 transition hover:bg-purple-500/25"
                    title="Switch between Chalk dark-board mode and Original light mode"
                  >
                    <Contrast className="h-3 w-3 text-cyan-300" />
                    {diagramContrastMode === 'chalk' ? 'Original' : 'Chalk'}
                  </button>
                  <button
                    type="button"
                    data-testid="whiteboard-diagram-zoom-btn"
                    onClick={() => setZoomedImg(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100 transition hover:bg-cyan-500/25"
                    title="Zoom full question photo"
                  >
                    <ZoomIn className="h-3 w-3" />
                    Zoom
                  </button>
                </div>
              </div>

              {isCroppingDiagram && !enhancedDiagram ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-cyan-200/80">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                  <span>Enhancing diagram edges for smartboard...</span>
                </div>
              ) : (
                <div
                  className={
                    diagramContrastMode === 'chalk'
                      ? 'flex items-center justify-center rounded-xl border border-white/10 bg-[#0d0828] p-2.5'
                      : 'flex items-center justify-center rounded-xl border border-cyan-300/40 bg-white p-2.5 shadow-inner'
                  }
                >
                  <img
                    data-testid="whiteboard-photo-diagram-img"
                    src={
                      diagramContrastMode === 'chalk'
                        ? enhancedDiagram?.chalkDataUrl || questionImageUrl || ''
                        : enhancedDiagram?.originalCropDataUrl || questionImageUrl || ''
                    }
                    alt="Question diagram"
                    className="mx-auto max-h-[240px] w-auto max-w-full select-none object-contain sm:max-h-[280px]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Compact Extracting Diagram placeholder while analyzing attached photo */}
          {!shouldDisplayPhotoDiagram &&
            questionImageUrl &&
            isPreparingSolution &&
            effectiveDiagramCommands.length === 0 && (
              <div className="flex shrink-0 items-center justify-center gap-2 rounded-2xl border border-cyan-400/20 bg-[#0a0620]/80 py-6 text-xs font-semibold text-cyan-200/80">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                <span>Extracting diagram &amp; preparing complete solution...</span>
              </div>
            )}

          {/* Persistent SVG Diagram Area (only for text-based geometry/physics questions without a photo diagram) */}
          {!shouldDisplayPhotoDiagram && effectiveDiagramCommands.length > 0 && (
            <div
              data-testid="whiteboard-diagram-box"
              className="relative w-full shrink-0 overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#0a0620]/90 shadow-[inset_0_0_28px_rgba(56,189,248,0.1)]"
            >
              <svg
                viewBox="0 0 800 440"
                preserveAspectRatio="xMidYMid meet"
                className="max-h-[260px] w-full select-none sm:max-h-[300px]"
                role="img"
                aria-label="Classroom Board Diagram"
              >
                <defs>
                  <filter id="neon-soft-glow" x="-25%" y="-25%" width="150%" height="150%">
                    <feGaussianBlur stdDeviation="3.2" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                {effectiveDiagramCommands.map((cmd, idx) => {
                  const key = `${cmd.type}-${cmd.id || idx}-${replaySeed}`;

                  if (cmd.type === 'draw_triangle') {
                    const stroke = ensureVibrantDarkBoardColor(cmd.color, idx);
                    const { p1, p2, p3 } = cmd;
                    const d = `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y} L ${p3.x} ${p3.y} Z`;
                    const rightAnglePath = buildRightAngleSquarePath(cmd);
                    const cx = (p1.x + p2.x + p3.x) / 3;
                    const cy = (p1.y + p2.y + p3.y) / 3;
                    const nudgeOut = (pt: { x: number; y: number }) => {
                      const dx = pt.x - cx;
                      const dy = pt.y - cy;
                      const len = Math.hypot(dx, dy) || 1;
                      return { x: pt.x + (dx / len) * 20, y: pt.y + (dy / len) * 20 };
                    };
                    const l1 = nudgeOut(p1);
                    const l2 = nudgeOut(p2);
                    const l3 = nudgeOut(p3);

                    return (
                      <g key={key}>
                        <AnimatedPenPath
                          d={d}
                          stroke={stroke}
                          strokeWidth={cmd.strokeWidth || 3.2}
                          fill={`${stroke}14`}
                          durationMs={860}
                          replaySeed={replaySeed}
                          instant={isScrubbing}
                        />
                        {rightAnglePath && (
                          <AnimatedPenPath
                            d={rightAnglePath}
                            stroke="#fbbf24"
                            strokeWidth={2.4}
                            durationMs={380}
                            replaySeed={replaySeed}
                            instant={isScrubbing}
                          />
                        )}
                        {cmd.labels?.p1 && (
                          <text x={l1.x} y={l1.y} fill="#ffffff" fontSize="17" fontWeight="800" textAnchor="middle" dominantBaseline="middle">
                            {cmd.labels.p1}
                          </text>
                        )}
                        {cmd.labels?.p2 && (
                          <text x={l2.x} y={l2.y} fill="#ffffff" fontSize="17" fontWeight="800" textAnchor="middle" dominantBaseline="middle">
                            {cmd.labels.p2}
                          </text>
                        )}
                        {cmd.labels?.p3 && (
                          <text x={l3.x} y={l3.y} fill="#ffffff" fontSize="17" fontWeight="800" textAnchor="middle" dominantBaseline="middle">
                            {cmd.labels.p3}
                          </text>
                        )}
                        {cmd.sideLabels?.s12 && (
                          <text x={(p1.x + p2.x) / 2} y={(p1.y + p2.y) / 2 + 20} fill="#fbbf24" fontSize="15" fontWeight="700" textAnchor="middle">
                            {cmd.sideLabels.s12}
                          </text>
                        )}
                        {cmd.sideLabels?.s23 && (
                          <text x={(p2.x + p3.x) / 2 + 16} y={(p2.y + p3.y) / 2 - 8} fill="#f472b6" fontSize="15" fontWeight="700" textAnchor="middle">
                            {cmd.sideLabels.s23}
                          </text>
                        )}
                        {cmd.sideLabels?.s31 && (
                          <text x={(p3.x + p1.x) / 2 - 22} y={(p3.y + p1.y) / 2} fill="#34d399" fontSize="15" fontWeight="700" textAnchor="middle">
                            {cmd.sideLabels.s31}
                          </text>
                        )}
                      </g>
                    );
                  }

                  if (cmd.type === 'draw_shape') {
                    const stroke = ensureVibrantDarkBoardColor(cmd.color, idx);
                    const { d, labelX, labelY } = buildShapePath(cmd);
                    return (
                      <g key={key}>
                        <AnimatedPenPath
                          d={d}
                          stroke={stroke}
                          strokeWidth={cmd.strokeWidth || 3}
                          dashed={Boolean(cmd.dashed)}
                          fill={cmd.fill || 'none'}
                          durationMs={720}
                          replaySeed={replaySeed}
                          instant={isScrubbing}
                        />
                        {cmd.label && (
                          <text
                            x={labelX}
                            y={labelY}
                            fill={stroke}
                            fontSize="15"
                            fontWeight="700"
                            textAnchor="middle"
                            style={{ filter: 'drop-shadow(0 1px 4px rgba(0,0,0,0.8))' }}
                          >
                            {cmd.label}
                          </text>
                        )}
                      </g>
                    );
                  }

                  if (cmd.type === 'write_text') {
                    const fill = ensureVibrantDarkBoardColor(cmd.color || '#ffffff', idx);
                    const fontSize =
                      cmd.size === 'xl' ? 23 : cmd.size === 'lg' ? 18 : cmd.size === 'sm' ? 13 : 16;
                    return (
                      <text
                        key={key}
                        x={cmd.x}
                        y={cmd.y}
                        fill={fill}
                        fontSize={fontSize}
                        fontWeight={cmd.bold ? '800' : '600'}
                        textDecoration={cmd.underline ? 'underline' : undefined}
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        style={{ filter: `drop-shadow(0 0 8px ${fill}44)` }}
                      >
                        {cmd.text}
                      </text>
                    );
                  }

                  if (cmd.type === 'highlight_element' && hasVoiceActivity) {
                    const glow = ensureVibrantDarkBoardColor(cmd.color || '#fbbf24', idx);
                    const x = cmd.x ?? 80;
                    const y = cmd.y ?? 320;
                    const w = cmd.width ?? 220;
                    const h = cmd.height ?? 56;
                    const hlStyle = cmd.style || 'underline';
                    const pathD = buildFocusAnnotationPath(hlStyle, { x, y, w, h });
                    return (
                      <g key={key} filter="url(#neon-soft-glow)">
                        <AnimatedPenPath
                          d={pathD}
                          stroke={glow}
                          strokeWidth={hlStyle === 'underline' ? 4 : 3}
                          fill={hlStyle === 'box' || hlStyle === 'pulse' ? `${glow}1a` : 'none'}
                          durationMs={620}
                          replaySeed={replaySeed}
                          instant={isScrubbing}
                        />
                        {cmd.label && (
                          <text x={x + 8} y={Math.max(22, y - 10)} fill={glow} fontSize="13.5" fontWeight="800">
                            ★ {cmd.label}
                          </text>
                        )}
                      </g>
                    );
                  }

                  return null;
                })}
              </svg>
            </div>
          )}

          {/* Natural Open-Notebook Board Flow — NO rigid rectangle step cards! */}
          {liveNotebookLines.length > 0 && (
            <div
              data-testid="whiteboard-live-notebook"
              className="flex flex-col gap-2.5 rounded-2xl border border-purple-400/20 bg-[#100a2c]/72 px-4 py-4 pb-10 sm:px-5"
            >
              <div className="mb-0.5 flex items-center gap-2 border-b border-purple-400/15 pb-2">
                <span className="text-xs font-black tracking-wider text-emerald-300 uppercase">
                  Answer :
                </span>
                {isLiveDrawing && (
                  <span className="text-[11px] font-semibold text-fuchsia-300/85">
                    Writing live...
                  </span>
                )}
              </div>

              {liveNotebookLines.map((line, idx) => {
                const activeHl = voiceHighlights.get(line.id);
                const hlColor = activeHl
                  ? ensureVibrantDarkBoardColor(activeHl.color, idx)
                  : null;
                const hlStyle = activeHl?.style || 'underline';
                const lineColor =
                  line.color ? ensureVibrantDarkBoardColor(line.color, idx) : undefined;

                const isHeading = line.kind === 'heading';
                const isEquation = line.kind === 'equation';
                const isNote = line.kind === 'note';
                const isConclusion = line.kind === 'conclusion';

                return (
                  <div
                    key={`live-line-${line.id}-${idx}`}
                    ref={(el) => {
                      if (el) {
                        lineElementRefs.current.set(line.id, el);
                      } else {
                        lineElementRefs.current.delete(line.id);
                      }
                    }}
                    data-testid={`whiteboard-live-line-${idx + 1}`}
                    data-voice-highlighted={activeHl ? 'true' : 'false'}
                    className={`relative flex items-start gap-2 rounded-lg transition-colors duration-300 ${
                      isHeading ? 'mt-2' : ''
                    } ${isEquation ? 'pl-2 sm:pl-4' : ''} ${isNote ? 'pl-2 sm:pl-4' : ''} ${
                      isConclusion ? 'mt-1.5 border-t border-emerald-400/20 pt-2.5' : ''
                    } ${
                      activeHl?.isPrimaryFocus
                        ? 'bg-amber-400/[0.06] px-2 py-1 -mx-2'
                        : ''
                    }`}
                  >
                    {/* Subtle luminous voice pointer only when teacher is actively referring to this line */}
                    {activeHl?.isPrimaryFocus && hlColor && (
                      <span
                        aria-hidden="true"
                        className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: hlColor,
                          boxShadow: `0 0 10px ${hlColor}`,
                        }}
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div
                        className={`relative inline-block max-w-full ${
                          activeHl && hlColor && hlStyle === 'circle'
                            ? 'px-3.5 py-1'
                            : activeHl && hlColor && hlStyle === 'box'
                            ? 'rounded-lg px-2.5 py-1'
                            : ''
                        } ${
                          isHeading
                            ? 'text-sm font-extrabold tracking-wide text-cyan-300 sm:text-[15px]'
                            : isEquation
                            ? 'text-[15px] font-bold tracking-wide text-white sm:text-[17px]'
                            : isNote
                            ? 'text-xs font-semibold italic text-amber-200/90 sm:text-[13px]'
                            : isConclusion
                            ? 'text-sm font-extrabold text-emerald-200 sm:text-[15px]'
                            : 'text-sm font-medium leading-relaxed text-indigo-50/95 sm:text-[15px]'
                        }`}
                        style={{
                          ...(lineColor && (isHeading || isConclusion) ? { color: lineColor } : {}),
                          ...(activeHl && hlColor && hlStyle === 'box'
                            ? {
                                border: `1.5px solid ${hlColor}`,
                                backgroundColor: `${hlColor}14`,
                              }
                            : {}),
                        }}
                      >
                        <ProgressiveBoardLine
                          text={line.text}
                          revealKey={`${replaySeed}:${line.id}:${idx}:${line.text}`}
                          animate={isLiveDrawing && !isScrubbing}
                          isSpeaking={isSpeaking}
                          alreadyRevealed={completedLineKeysRef.current.has(
                            `${replaySeed}:${line.id}:${idx}:${line.text}`
                          )}
                          onRevealComplete={markLineRevealComplete}
                        />

                        {/* Voice-synced hand-drawn oval "ghera" — ONLY drawn when teacher's voice triggers it */}
                        {activeHl && hlColor && hlStyle === 'circle' && (
                          <svg
                            viewBox="0 0 220 72"
                            preserveAspectRatio="none"
                            data-testid={`whiteboard-highlight-circle-${idx + 1}`}
                            className="pointer-events-none absolute -inset-1 h-[calc(100%+8px)] w-[calc(100%+8px)] overflow-visible"
                            aria-hidden="true"
                          >
                            <AnimatedPenPath
                              d="M 10 36 C 10 6, 210 6, 210 36 C 210 66, 10 66, 10 36"
                              stroke={hlColor}
                              strokeWidth={2.6}
                              durationMs={540}
                              replaySeed={replaySeed}
                              instant={isScrubbing}
                            />
                          </svg>
                        )}

                        {/* Voice-synced hand-drawn wavy underline — ONLY drawn when teacher's voice triggers it */}
                        {activeHl && hlColor && (hlStyle === 'underline' || hlStyle === 'pulse') && (
                          <svg
                            viewBox="0 0 240 12"
                            preserveAspectRatio="none"
                            data-testid={`whiteboard-highlight-underline-${idx + 1}`}
                            className="mt-0.5 block h-2.5 w-full overflow-visible"
                            aria-hidden="true"
                          >
                            <AnimatedPenPath
                              d="M 2 6 Q 60 11 120 6 T 238 5"
                              stroke={hlColor}
                              strokeWidth={3}
                              durationMs={480}
                              replaySeed={replaySeed}
                              instant={isScrubbing}
                            />
                          </svg>
                        )}
                      </div>

                      {activeHl?.label && (
                        <span
                          className="ml-2 inline-block align-middle text-[11px] font-bold"
                          style={{ color: hlColor || '#fbbf24' }}
                        >
                          ← {activeHl.label}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {connectorArrows.length > 0 && (
                <div
                  data-testid="whiteboard-connector-arrows"
                  className="mt-2 flex flex-wrap items-center gap-2 border-t border-purple-400/15 pt-2.5"
                >
                  {connectorArrows.slice(-4).map((arrow, i) => {
                    const color = resolveNeonMarkerColor(arrow.color, i);
                    return (
                      <div
                        key={`arrow-${arrow.id || i}`}
                        data-testid="whiteboard-draw-arrow-pill"
                        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-extrabold text-white shadow-sm"
                        style={{
                          border: `1.5px solid ${color}88`,
                          backgroundColor: `${color}18`,
                          boxShadow: `0 0 12px ${color}33`,
                        }}
                      >
                        <WhiteboardMathText text={arrow.fromLabel} />
                        <span aria-hidden="true" style={{ color }} className="font-black">
                          →
                        </span>
                        <WhiteboardMathText text={arrow.toLabel} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Compact status when photo diagram is ready and teacher is starting to write Answer : */}
          {hasLiveBoardContent && liveNotebookLines.length === 0 && isLiveDrawing && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-purple-400/20 bg-[#100a2c]/72 px-4 py-3.5 text-xs font-semibold text-indigo-100/90">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-fuchsia-300" />
              <span>Teacher is writing the step-by-step solution below...</span>
            </div>
          )}

          {/* Friendly waiting or error+retry state ONLY when genuinely 0 board content yet */}
          {!hasLiveBoardContent && (
            <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
              {solveError ? (
                <div
                  data-testid="whiteboard-solve-error-card"
                  className="flex max-w-sm flex-col items-center gap-2.5 rounded-2xl border border-rose-400/35 bg-rose-500/10 px-5 py-4"
                >
                  <AlertTriangle className="h-6 w-6 text-amber-300" />
                  <p className="text-sm font-bold text-rose-100">{solveError}</p>
                  {onRetrySolve && (
                    <button
                      type="button"
                      onClick={onRetrySolve}
                      className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/20 px-4 py-1.5 text-xs font-extrabold text-cyan-100 transition hover:bg-cyan-500/30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-fuchsia-400/40 bg-fuchsia-500/15 shadow-[0_0_24px_rgba(217,70,239,0.28)]">
                    <Sparkles className={`h-6 w-6 text-fuchsia-300 ${isLiveDrawing ? 'animate-pulse' : ''}`} />
                  </div>
                  <p className="mt-3 text-sm font-bold text-indigo-100">
                    {isLiveDrawing
                      ? 'Teacher is writing on the board...'
                      : 'Classroom Smartboard Ready'}
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-indigo-200/70">
                    Clean line-by-line solution with diagrams and voice-synced marks will appear here.
                  </p>
                </>
              )}
            </div>
          )}

          {/* Floating "Follow Pen ↓" button when student manually scrolled up */}
          {userScrolledUp && hasLiveBoardContent && (
            <button
              type="button"
              data-testid="whiteboard-follow-pen-btn"
              onClick={() => {
                setUserScrolledUp(false);
                boardScrollRef.current?.scrollTo({
                  top: boardScrollRef.current.scrollHeight,
                  behavior: 'smooth',
                });
              }}
              className="sticky bottom-2 ml-auto inline-flex items-center gap-1 rounded-full border border-fuchsia-400/55 bg-[#1b0e44]/95 px-3 py-1.5 text-[11px] font-extrabold text-fuchsia-100 shadow-[0_6px_20px_rgba(168,85,247,0.45)] transition hover:brightness-110"
            >
              <span>Follow Pen</span>
              <ArrowDown className="h-3.5 w-3.5 text-cyan-300" />
            </button>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 2: DEDICATED STEPS TAB (Step 1, Step 2, Step 3...)       */}
      {/* ================================================================== */}
      {viewMode === 'steps' && (
        <div data-testid="whiteboard-steps-view" className="flex flex-1 flex-col gap-2.5 pb-6">
          {isPreparingSolution && effectiveSteps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
              <p className="text-xs font-bold text-cyan-100">Preparing Step 1, Step 2, Step 3...</p>
            </div>
          ) : effectiveSteps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-xs text-indigo-200/75">
              {solveError ? (
                <>
                  <p className="font-semibold text-rose-200">{solveError}</p>
                  {onRetrySolve && (
                    <button
                      type="button"
                      onClick={onRetrySolve}
                      className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/20 px-3.5 py-1.5 text-xs font-extrabold text-cyan-100 hover:bg-cyan-500/30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}
                </>
              ) : (
                'Steps are being prepared automatically for this question...'
              )}
            </div>
          ) : (
            <>
              {effectiveSteps.map((step, idx) => {
                const accent = ensureVibrantDarkBoardColor(step.color, idx);
                return (
                  <div
                    key={`pre-step-${step.stepNumber}-${idx}`}
                    data-testid={`whiteboard-step-card-${step.stepNumber}`}
                    className="rounded-2xl border border-purple-400/20 bg-[#140d3a]/88 px-4 py-3 shadow-[0_4px_18px_rgba(5,2,20,0.4)]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex h-5 items-center justify-center rounded-md px-2 text-[11px] font-black text-[#080416]"
                        style={{ backgroundColor: accent }}
                      >
                        Step {step.stepNumber}
                      </span>
                      <span className="text-xs font-extrabold sm:text-[13px]" style={{ color: accent }}>
                        <WhiteboardMathText text={step.title} />
                      </span>
                    </div>
                    {step.formula && (
                      <div className="mt-2.5 rounded-xl border border-white/10 bg-[#0b0624]/70 px-3 py-2 text-[15px] font-bold text-white sm:text-base">
                        <WhiteboardMathText text={step.formula} />
                      </div>
                    )}
                    {step.explanation && (
                      <div className="mt-2 text-xs leading-relaxed text-indigo-100/85 sm:text-[13px]">
                        <WhiteboardMathText text={step.explanation} />
                      </div>
                    )}
                  </div>
                );
              })}

              {preparedSolution?.finalAnswer && (
                <div className="mt-1 rounded-2xl border border-emerald-400/45 bg-emerald-500/12 px-4 py-3">
                  <p className="text-[10px] font-black tracking-wider text-emerald-300 uppercase">
                    Final Answer
                  </p>
                  <div className="mt-1 text-base font-extrabold text-emerald-100">
                    <WhiteboardMathText text={preparedSolution.finalAnswer} />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 3: DEDICATED DIRECT AI SOLUTION VIEW (COLOR-CODED)       */}
      {/* ================================================================== */}
      {viewMode === 'solution' && (
        <div data-testid="whiteboard-solution-view" className="flex flex-1 flex-col gap-3 pb-6">
          {isPreparingSolution && solutionBlocks.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-300" />
              <p className="text-xs font-bold text-emerald-100">
                Preparing complete written solution...
              </p>
            </div>
          ) : solutionBlocks.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-xs text-indigo-200/75">
              {solveError ? (
                <>
                  <p className="font-semibold text-rose-200">{solveError}</p>
                  {onRetrySolve && (
                    <button
                      type="button"
                      onClick={onRetrySolve}
                      className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/20 px-3.5 py-1.5 text-xs font-extrabold text-cyan-100 hover:bg-cyan-500/30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}
                </>
              ) : (
                'Complete written solution is being generated for this question...'
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-purple-400/20 bg-[#130c36]/88 px-4 py-4 shadow-[0_8px_28px_rgba(4,2,16,0.5)] sm:px-5 sm:py-5">
              {solutionBlocks.map((block, idx) => {
                const palette = SOLUTION_ACCENT_STYLES[block.accent || 'cyan'];

                if (block.kind === 'heading') {
                  return (
                    <h3
                      key={`sol-blk-${idx}`}
                      className={`mt-2 border-b border-white/10 pb-1 text-sm font-black tracking-wide sm:text-[15px] ${palette.heading}`}
                    >
                      <WhiteboardMathText text={block.text} />
                    </h3>
                  );
                }

                if (block.kind === 'step-heading') {
                  return (
                    <div
                      key={`sol-blk-${idx}`}
                      className={`mt-2.5 flex items-center gap-2 rounded-xl border px-3 py-1.5 ${palette.border} ${palette.bg}`}
                    >
                      <span className={`h-2 w-2 shrink-0 rounded-full ${palette.dot}`} />
                      <h4 className={`text-xs font-extrabold sm:text-sm ${palette.heading}`}>
                        <WhiteboardMathText text={block.text} />
                      </h4>
                    </div>
                  );
                }

                if (block.kind === 'equation') {
                  return (
                    <div
                      key={`sol-blk-${idx}`}
                      className="my-0.5 rounded-xl border border-cyan-400/20 bg-[#0b0622]/85 px-3.5 py-2 text-[15px] font-bold text-white sm:text-base"
                    >
                      <WhiteboardMathText text={block.text} />
                    </div>
                  );
                }

                if (block.kind === 'bullet') {
                  return (
                    <div
                      key={`sol-blk-${idx}`}
                      className="flex items-start gap-2.5 pl-1 text-sm leading-7 text-indigo-50/92"
                    >
                      <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-fuchsia-400" />
                      <div className="min-w-0 flex-1">
                        <WhiteboardMathText text={block.text} />
                      </div>
                    </div>
                  );
                }

                if (block.kind === 'conclusion') {
                  return (
                    <div
                      key={`sol-blk-${idx}`}
                      className="mt-2 rounded-xl border border-emerald-400/45 bg-emerald-500/12 px-4 py-3 text-sm font-extrabold leading-relaxed text-emerald-200 sm:text-[15px]"
                    >
                      <WhiteboardMathText text={block.text} />
                    </div>
                  );
                }

                return (
                  <p
                    key={`sol-blk-${idx}`}
                    className="text-sm leading-7 text-indigo-50/92 sm:text-[15px]"
                  >
                    <WhiteboardMathText text={block.text} />
                  </p>
                );
              })}

              {preparedSolution?.finalAnswer && !hasConclusionInSolution && (
                <div className="mt-2 rounded-xl border border-emerald-400/50 bg-emerald-500/14 px-4 py-3">
                  <p className="text-[10px] font-black tracking-wider text-emerald-300 uppercase">
                    Final Answer
                  </p>
                  <div className="mt-1 text-base font-extrabold text-emerald-100">
                    <WhiteboardMathText text={preparedSolution.finalAnswer} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Question Image Zoom Modal */}
      {zoomedImg && questionImageUrl && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setZoomedImg(false)}
        >
          <button
            type="button"
            onClick={() => setZoomedImg(false)}
            aria-label="Close zoomed image"
            className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={questionImageUrl}
            alt="Zoomed question"
            className={`max-h-[85vh] max-w-[92vw] rounded-2xl border border-purple-400/40 object-contain ${
              enhancedDiagram?.wasLightPaper ? 'bg-white p-2' : ''
            }`}
          />
        </div>
      )}
    </div>
  );
};
