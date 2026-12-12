import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Image as ImageIcon, Loader2, Sparkles, X } from 'lucide-react';
import { autoHighlightQuestionForBoard, WhiteboardMathText } from './WhiteboardMathText';
import type {
  DrawShapeCommand,
  DrawTriangleCommand,
  HighlightElementCommand,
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

export interface WhiteboardTutorCanvasProps {
  commands: WhiteboardDrawCommand[];
  viewMode: WhiteboardViewMode;
  questionText: string;
  highlightedQuestion?: string;
  questionImageUrl?: string | null;
  preparedSolution?: WhiteboardPreparedSolution | null;
  isPreparingSolution?: boolean;
  isLiveDrawing?: boolean;
  isScrubbing?: boolean;
  replaySeed?: number;
}

export const WhiteboardTutorCanvas: React.FC<WhiteboardTutorCanvasProps> = ({
  commands,
  viewMode,
  questionText,
  highlightedQuestion,
  questionImageUrl,
  preparedSolution,
  isPreparingSolution = false,
  isLiveDrawing = false,
  isScrubbing = false,
  replaySeed = 0,
}) => {
  const [zoomedImg, setZoomedImg] = useState(false);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);

  const { diagramCommands, boardNotes, formulaSteps, highlightBadges } = useMemo(() => {
    const diagrams: Array<DrawTriangleCommand | DrawShapeCommand | WriteTextCommand | HighlightElementCommand> = [];
    const notes: WriteTextCommand[] = [];
    const steps: WriteFormulaStepCommand[] = [];
    const badges: HighlightElementCommand[] = [];

    let hasGeometricDiagram = false;
    for (const cmd of commands) {
      if (cmd.type === 'draw_triangle' || cmd.type === 'draw_shape') {
        hasGeometricDiagram = true;
        break;
      }
    }

    for (const cmd of commands) {
      if (cmd.type === 'clear_board') continue;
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
        if (hasGeometricDiagram) {
          diagrams.push(cmd);
        } else {
          // Pure text/equation call when no geometric diagram exists -> render cleanly with real stacked fractions!
          notes.push(cmd);
        }
      } else if (cmd.type === 'highlight_element') {
        if (hasGeometricDiagram) {
          diagrams.push(cmd);
        }
        if (cmd.label) {
          badges.push(cmd);
        }
      }
    }
    steps.sort((a, b) => a.stepNumber - b.stepNumber);
    return {
      diagramCommands: hasGeometricDiagram ? diagrams : [],
      boardNotes: notes,
      formulaSteps: steps,
      highlightBadges: badges,
    };
  }, [commands]);

  // Gently scroll the classroom board downward only when a new live step is added (never during scrubbing)
  useEffect(() => {
    if (viewMode === 'live' && !isScrubbing && formulaSteps.length > 0 && boardScrollRef.current) {
      const el = boardScrollRef.current;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [formulaSteps.length, boardNotes.length, viewMode, isScrubbing]);

  const effectiveHighlightedQuestion = useMemo(() => {
    const raw = (highlightedQuestion || preparedSolution?.highlightedQuestion || questionText || '').trim();
    if (!raw) return '';
    return autoHighlightQuestionForBoard(raw);
  }, [highlightedQuestion, preparedSolution?.highlightedQuestion, questionText]);

  // Decide smart image alignment (left if question is short/image-only, right side when text is longer)
  const imageOnRight = effectiveHighlightedQuestion.length >= 24;

  // Steps list used in `steps` and `solution` modes (pre-made first, seamlessly supplemented by live steps)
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

  const hasLiveBoardContent =
    diagramCommands.length > 0 || boardNotes.length > 0 || formulaSteps.length > 0 || highlightBadges.length > 0;

  return (
    <div
      ref={boardScrollRef}
      data-testid="whiteboard-classroom-surface"
      className="relative flex h-full w-full flex-col overflow-y-auto overscroll-y-contain rounded-2xl border border-purple-400/25 bg-[radial-gradient(circle_at_15%_10%,rgba(124,58,237,0.18),transparent_42%),radial-gradient(circle_at_85%_90%,rgba(56,189,248,0.12),transparent_42%),linear-gradient(160deg,#120b34_0%,#0b0722_52%,#060414_100%)] p-3 shadow-[inset_0_0_48px_rgba(124,58,237,0.16)] sm:p-4"
      style={{
        backgroundImage:
          'radial-gradient(rgba(167, 139, 250, 0.14) 1px, transparent 1px), linear-gradient(160deg, #120b34 0%, #0b0722 52%, #060414 100%)',
        backgroundSize: '26px 26px, 100% 100%',
      }}
    >
      {/* ================================================================== */}
      {/* TOP CLASSROOM ZONE: PINNED QUESTION + SMART LEFT/RIGHT IMAGE       */}
      {/* ================================================================== */}
      {(effectiveHighlightedQuestion || questionImageUrl) && (
        <div
          data-testid="whiteboard-question-header"
          className="mb-3 shrink-0 rounded-2xl border border-fuchsia-400/30 bg-[#170f42]/88 px-3.5 py-2.5 shadow-[0_6px_22px_rgba(5,2,18,0.55)]"
        >
          <div
            className={`flex flex-col gap-2.5 sm:flex-row sm:items-start ${
              imageOnRight ? 'sm:flex-row' : 'sm:flex-row-reverse'
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2">
                <span className="rounded-md border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-black tracking-wider text-amber-300 uppercase">
                  Question
                </span>
                {viewMode === 'steps' && (
                  <span className="rounded-md border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-cyan-200">
                    Pre-made Steps (Live Paused)
                  </span>
                )}
                {viewMode === 'solution' && (
                  <span className="rounded-md border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-200">
                    Complete Solution (Live Paused)
                  </span>
                )}
              </div>
              {effectiveHighlightedQuestion && (
                <div className="text-sm font-bold text-white sm:text-[15px]">
                  <WhiteboardMathText text={effectiveHighlightedQuestion} />
                </div>
              )}
            </div>

            {questionImageUrl && (
              <button
                type="button"
                onClick={() => setZoomedImg(true)}
                title="Tap to zoom question image"
                className="group relative shrink-0 overflow-hidden rounded-xl border border-cyan-400/45 bg-[#09051a] transition hover:border-fuchsia-400"
              >
                <img
                  src={questionImageUrl}
                  alt="Question reference"
                  className="h-20 w-28 object-cover sm:h-24 sm:w-36"
                />
                <span className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200">
                  <ImageIcon className="h-2.5 w-2.5" />
                  Zoom
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 1: LIVE CLASSROOM SMARTBOARD (DIAGRAM + CONTINUOUS FLOW) */}
      {/* ================================================================== */}
      {viewMode === 'live' && (
        <div className="flex flex-1 flex-col gap-3">
          {/* Persistent Diagram Area — NEVER cleared when moving Step 1 -> Step 2 -> Step 3 */}
          {diagramCommands.length > 0 && (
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

                {diagramCommands.map((cmd, idx) => {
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

                  if (cmd.type === 'highlight_element') {
                    const glow = ensureVibrantDarkBoardColor(cmd.color || '#fbbf24', idx);
                    const x = cmd.x ?? 80;
                    const y = cmd.y ?? 340;
                    const w = cmd.width ?? 220;
                    const h = cmd.height ?? 56;
                    return (
                      <g key={key} filter="url(#neon-soft-glow)">
                        <rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          rx="14"
                          fill={`${glow}1c`}
                          stroke={glow}
                          strokeWidth="2.4"
                          strokeDasharray="6 4"
                        />
                        {cmd.label && (
                          <text x={x + 12} y={y - 8} fill={glow} fontSize="13.5" fontWeight="800">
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

          {/* Continuous Classroom Board Solution Flow (written right below diagram — NEVER wipes!) */}
          {(boardNotes.length > 0 || formulaSteps.length > 0 || highlightBadges.length > 0) && (
            <div className="flex flex-col gap-3 pb-2">
              {boardNotes.map((note, idx) => {
                const color = ensureVibrantDarkBoardColor(note.color || '#e0e7ff', idx);
                return (
                  <div
                    key={`note-${note.id || idx}`}
                    className="rounded-xl border border-purple-400/20 bg-[#140d38]/75 px-3.5 py-2 text-sm font-semibold"
                    style={{ color }}
                  >
                    <WhiteboardMathText text={note.text} />
                  </div>
                );
              })}

              {formulaSteps.map((step, idx) => {
                const accent = ensureVibrantDarkBoardColor(step.color || step.accent, idx);
                const isLatest = idx === formulaSteps.length - 1 && isLiveDrawing;
                return (
                  <div
                    key={`live-step-${step.stepNumber}-${idx}`}
                    data-testid={`whiteboard-step-${step.stepNumber}`}
                    className={`rounded-2xl border-l-4 bg-[#140d3a]/82 px-3.5 py-3 transition-all ${
                      isLatest ? 'ring-1 ring-fuchsia-400/50' : ''
                    }`}
                    style={{
                      borderLeftColor: accent,
                      boxShadow: `0 4px 20px ${accent}18`,
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex h-5 items-center justify-center rounded-md px-2 text-[11px] font-black text-[#080416]"
                        style={{ backgroundColor: accent }}
                      >
                        Step {step.stepNumber}
                      </span>
                      {step.title && (
                        <span className="text-xs font-extrabold tracking-wide" style={{ color: accent }}>
                          <WhiteboardMathText text={step.title} />
                        </span>
                      )}
                    </div>

                    {step.formula && (
                      <div className="mt-2 pl-1 text-[15px] font-bold text-white sm:text-base">
                        <WhiteboardMathText text={step.formula} />
                      </div>
                    )}

                    {step.explanation && (
                      <div className="mt-1.5 pl-1 text-xs leading-relaxed text-indigo-100/85 sm:text-[13px]">
                        <WhiteboardMathText text={step.explanation} />
                      </div>
                    )}
                  </div>
                );
              })}

              {highlightBadges.map((hl, idx) => {
                const glow = ensureVibrantDarkBoardColor(hl.color || '#34d399', idx);
                return (
                  <div
                    key={`hl-badge-${hl.id || idx}`}
                    className="flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-sm font-extrabold"
                    style={{
                      borderColor: `${glow}88`,
                      backgroundColor: `${glow}1a`,
                      color: glow,
                    }}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <WhiteboardMathText text={hl.label || ''} />
                  </div>
                );
              })}
            </div>
          )}

          {/* Friendly waiting state ONLY when genuinely 0 board content yet */}
          {!hasLiveBoardContent && (
            <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-fuchsia-400/40 bg-fuchsia-500/15 shadow-[0_0_24px_rgba(217,70,239,0.28)]">
                <Sparkles className={`h-6 w-6 text-fuchsia-300 ${isLiveDrawing ? 'animate-pulse' : ''}`} />
              </div>
              <p className="mt-3 text-sm font-bold text-indigo-100">
                {isLiveDrawing
                  ? 'Teacher is writing on the board...'
                  : 'Classroom Smartboard Ready'}
              </p>
              <p className="mt-1 max-w-xs text-xs text-indigo-200/70">
                Diagrams and step-by-step math with real fractions &amp; powers will appear smoothly here.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 2: PRE-MADE STEPS VIEW (LIVE PAUSED)                     */}
      {/* ================================================================== */}
      {viewMode === 'steps' && (
        <div data-testid="whiteboard-steps-view" className="flex flex-1 flex-col gap-2.5 pb-2">
          {isPreparingSolution && effectiveSteps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
              <p className="text-xs font-bold text-cyan-100">Preparing clean step-by-step math...</p>
            </div>
          ) : effectiveSteps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-10 text-center text-xs text-indigo-200/75">
              Steps will appear here as soon as the question is analyzed.
            </div>
          ) : (
            <>
              {effectiveSteps.map((step, idx) => {
                const accent = ensureVibrantDarkBoardColor(step.color, idx);
                return (
                  <div
                    key={`pre-step-${step.stepNumber}-${idx}`}
                    className="rounded-2xl border border-purple-400/25 bg-[#150e3d]/88 px-3.5 py-3"
                    style={{ borderLeft: `4px solid ${accent}` }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex h-5 items-center justify-center rounded-md px-2 text-[11px] font-black text-[#080416]"
                        style={{ backgroundColor: accent }}
                      >
                        Step {step.stepNumber}
                      </span>
                      <span className="text-xs font-extrabold" style={{ color: accent }}>
                        <WhiteboardMathText text={step.title} />
                      </span>
                    </div>
                    {step.formula && (
                      <div className="mt-2 pl-1 text-[15px] font-bold text-white sm:text-base">
                        <WhiteboardMathText text={step.formula} />
                      </div>
                    )}
                  </div>
                );
              })}

              {preparedSolution?.finalAnswer && (
                <div className="mt-1 rounded-2xl border border-emerald-400/55 bg-emerald-500/12 px-4 py-3">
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
      {/* VIEW MODE 3: COMPLETE SOLUTION VIEW (STEPS + FULL EXPLANATION)     */}
      {/* ================================================================== */}
      {viewMode === 'solution' && (
        <div data-testid="whiteboard-solution-view" className="flex flex-1 flex-col gap-3 pb-2">
          {isPreparingSolution && effectiveSteps.length === 0 && !preparedSolution?.fullSolutionMarkdown ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-300" />
              <p className="text-xs font-bold text-emerald-100">
                Preparing full written solution &amp; explanation...
              </p>
            </div>
          ) : (
            <>
              {preparedSolution?.fullExplanationIntro && (
                <div className="rounded-2xl border border-cyan-400/30 bg-cyan-500/10 px-4 py-3 text-xs leading-relaxed text-cyan-50 sm:text-sm">
                  <p className="mb-1 text-[10px] font-black tracking-wider text-cyan-300 uppercase">
                    Concept Overview
                  </p>
                  <WhiteboardMathText text={preparedSolution.fullExplanationIntro} />
                </div>
              )}

              {effectiveSteps.map((step, idx) => {
                const accent = ensureVibrantDarkBoardColor(step.color, idx);
                return (
                  <div
                    key={`sol-step-${step.stepNumber}-${idx}`}
                    className="rounded-2xl border border-purple-400/25 bg-[#150e3d]/90 px-4 py-3"
                    style={{ borderLeft: `4px solid ${accent}` }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex h-5 items-center justify-center rounded-md px-2 text-[11px] font-black text-[#080416]"
                        style={{ backgroundColor: accent }}
                      >
                        Step {step.stepNumber}
                      </span>
                      <span className="text-xs font-extrabold" style={{ color: accent }}>
                        <WhiteboardMathText text={step.title} />
                      </span>
                    </div>
                    {step.formula && (
                      <div className="mt-2 pl-1 text-[15px] font-bold text-white sm:text-base">
                        <WhiteboardMathText text={step.formula} />
                      </div>
                    )}
                    {step.explanation && (
                      <div className="mt-1.5 pl-1 text-xs leading-relaxed text-indigo-100/90 sm:text-[13px]">
                        <WhiteboardMathText text={step.explanation} />
                      </div>
                    )}
                  </div>
                );
              })}

              {preparedSolution?.fullSolutionMarkdown && (
                <div className="rounded-2xl border border-fuchsia-400/30 bg-[#180f42]/88 px-4 py-3.5 text-xs leading-relaxed text-indigo-50 sm:text-sm">
                  <p className="mb-1.5 text-[10px] font-black tracking-wider text-fuchsia-300 uppercase">
                    Detailed Written Explanation
                  </p>
                  <WhiteboardMathText text={preparedSolution.fullSolutionMarkdown} />
                </div>
              )}

              {preparedSolution?.finalAnswer && (
                <div className="rounded-2xl border border-emerald-400/60 bg-emerald-500/14 px-4 py-3 shadow-[0_0_24px_rgba(52,211,153,0.18)]">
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
            className="max-h-[85vh] max-w-[92vw] rounded-2xl border border-purple-400/40 object-contain"
          />
        </div>
      )}
    </div>
  );
};
