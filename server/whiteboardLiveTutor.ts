import type http from 'node:http';
import {
  Behavior,
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  HighlightAnnotationStyle,
  QuestionHighlightStyle,
  WhiteboardDrawCommand,
  WhiteboardFallbackLesson,
  WhiteboardLineKind,
  WhiteboardLiveBoardLine,
  WhiteboardPremadeStep,
  WhiteboardPreparedSolution,
  WhiteboardStudentContext,
} from '../src/types/whiteboardTutor.ts';
import { sanitizeInlineImage } from '../src/utils/whiteboardSync.ts';
import { normalizeDiagramBox } from '../src/utils/diagramImageProcessor.ts';
import {
  extractQuestionsViaLiveVision,
  LIVE_ONE_SHOT_MODELS,
  LIVE_TUTOR_VOICE_MODELS,
} from './liveOneShotHelper.ts';
import {
  buildAdaptivePedagogyInstruction,
  detectStudentDepthMode,
  isRepeatConfusionSignal,
} from './tutorPedagogyEngine.ts';

export { sanitizeInlineImage };

export const WHITEBOARD_LIVE_MODELS = LIVE_TUTOR_VOICE_MODELS;

export const WHITEBOARD_STEPS_LIVE_MODELS = LIVE_ONE_SHOT_MODELS;

export const WHITEBOARD_VISION_OCR_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
] as const;

const SETUP_HANDSHAKE_TIMEOUT_MS = 5_500;
const MAX_CONCURRENT_WHITEBOARD_SESSIONS = 16;
const IDLE_TIMEOUT_MS = 4 * 60 * 1000;
const KEEPALIVE_INTERVAL_MS = 25_000;
const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

const NAMED_NEON_COLOR_MAP: Record<string, string> = {
  cyan: '#38bdf8',
  amber: '#fbbf24',
  fuchsia: '#f472b6',
  emerald: '#34d399',
  purple: '#c084fc',
  orange: '#fb923c',
};

function normalizeMarkerColor(raw: unknown, fallback = '#fbbf24'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return fallback;
  return NAMED_NEON_COLOR_MAP[cleaned] || raw.trim();
}

let cachedLiveClient: GoogleGenAI | null = null;
let cachedLiveApiKey = '';

function getWhiteboardLiveClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedLiveClient || cachedLiveApiKey !== apiKey) {
    cachedLiveApiKey = apiKey;
    cachedLiveClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveClient;
}

export const WHITEBOARD_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'set_question_text',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Sets the clean extracted text of the student question (including ALL MCQ options A/B/C/D if present) in the top QUESTION card. ALWAYS call this FIRST when an image/photo is provided so the student sees clean readable text instead of a raw photo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question_text: {
          type: Type.STRING,
          description: 'Complete untruncated extracted question text (and ALL options A/B/C/D if MCQ) in the original language.',
        },
        subject_tag: {
          type: Type.STRING,
          description: 'Optional short subject tag (e.g., "Physics", "Maths", "Chemistry", "Biology", "Hindi").',
        },
      },
      required: ['question_text'],
    },
  },
  {
    name: 'clear_board',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Clears the interactive dark whiteboard canvas before starting a fresh problem or diagram.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Optional short header title for the fresh whiteboard canvas.',
        },
      },
    },
  },
  {
    name: 'draw_triangle',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Draws a crisp labeled triangle with progressive pen animation on the 800x500 whiteboard coordinate system (x: 0..800, y: 0..500). ONLY use for text-only questions without an attached photo diagram.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional unique element id for later highlighting.' },
        x1: { type: Type.NUMBER, description: 'Vertex 1 X (0-800)' },
        y1: { type: Type.NUMBER, description: 'Vertex 1 Y (0-500)' },
        x2: { type: Type.NUMBER, description: 'Vertex 2 X (0-800)' },
        y2: { type: Type.NUMBER, description: 'Vertex 2 Y (0-500)' },
        x3: { type: Type.NUMBER, description: 'Vertex 3 X (0-800)' },
        y3: { type: Type.NUMBER, description: 'Vertex 3 Y (0-500)' },
        label1: { type: Type.STRING, description: 'Vertex 1 label e.g. A' },
        label2: { type: Type.STRING, description: 'Vertex 2 label e.g. B' },
        label3: { type: Type.STRING, description: 'Vertex 3 label e.g. C' },
        side12: { type: Type.STRING, description: 'Label along side p1-p2 e.g. 3 cm' },
        side23: { type: Type.STRING, description: 'Label along side p2-p3 e.g. 4 cm' },
        side31: { type: Type.STRING, description: 'Label along side p3-p1 e.g. 5 cm' },
        rightAngleAt: {
          type: Type.STRING,
          description: "Optional right-angle marker at 'p1', 'p2', 'p3', or 'none'.",
        },
        color: {
          type: Type.STRING,
          description:
            'Vibrant bright hex color for dark navy/purple board (e.g. #38bdf8, #f472b6, #fbbf24, #34d399, #c084fc).',
        },
      },
      required: ['x1', 'y1', 'x2', 'y2', 'x3', 'y3'],
    },
  },
  {
    name: 'draw_shape',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Draws geometric shapes, vectors, rays, curves, circles, rectangles, coordinate axes, or polygons on the 800x500 whiteboard. ONLY use for text-only questions without an attached photo diagram.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional unique element id.' },
        shape: {
          type: Type.STRING,
          description:
            "Shape kind: 'line' | 'arrow' | 'circle' | 'rect' | 'ellipse' | 'arc' | 'curve' | 'axes' | 'polygon'.",
        },
        x1: { type: Type.NUMBER, description: 'Start/Center X (0-800)' },
        y1: { type: Type.NUMBER, description: 'Start/Center Y (0-500)' },
        x2: { type: Type.NUMBER, description: 'End X or Width (0-800)' },
        y2: { type: Type.NUMBER, description: 'End Y or Height (0-500)' },
        radius: { type: Type.NUMBER, description: 'Radius for circle/arc.' },
        points: {
          type: Type.ARRAY,
          description: 'Optional list of {x, y} points for polygon or curve.',
          items: {
            type: Type.OBJECT,
            properties: {
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
            },
          },
        },
        label: { type: Type.STRING, description: 'Optional bright text label near the shape.' },
        color: {
          type: Type.STRING,
          description: 'Vibrant bright hex color (#38bdf8, #f472b6, #fbbf24, #34d399, #c084fc, #ffffff).',
        },
        fill: { type: Type.STRING, description: 'Optional subtle translucent rgba fill.' },
        dashed: { type: Type.STRING, description: 'Optional "true" or "false" for dashed stroke.' },
      },
      required: ['shape', 'x1', 'y1'],
    },
  },
  {
    name: 'write_text',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Writes clear colored pen annotations directly on the 800x500 whiteboard canvas.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        x: { type: Type.NUMBER, description: 'X coordinate (20-760)' },
        y: { type: Type.NUMBER, description: 'Y coordinate (30-480)' },
        text: { type: Type.STRING, description: 'Short readable annotation text.' },
        color: {
          type: Type.STRING,
          description: 'Vibrant bright hex color (#ffffff, #38bdf8, #fbbf24, #f472b6, #34d399).',
        },
        size: { type: Type.STRING, description: "'sm' | 'md' | 'lg' | 'xl'" },
        bold: { type: Type.STRING, description: 'Optional "true" or "false".' },
        underline: { type: Type.STRING, description: 'Optional "true" or "false".' },
      },
      required: ['x', 'y', 'text'],
    },
  },
  {
    name: 'write_board_line',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Writes ONE small atomic line of the Answer directly onto the Live Solution board (like a real teacher writing line by line — NO boxed step cards and NEVER dump the full answer in one call). Call this ONCE PER LINE right as you speak that step!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Unique line id like "line-1", "line-2", "line-3".' },
        lineNumber: { type: Type.NUMBER, description: 'Sequential line number starting from 1.' },
        kind: {
          type: Type.STRING,
          description: "'heading' | 'text' | 'equation' | 'note' | 'conclusion'",
        },
        text: {
          type: Type.STRING,
          description:
            'Single concise line matching ONLY the student’s problem (e.g. "<given statement>", "<single equation step>", "(<brief transition note>)", or "<final verified result>"). NEVER pack multiple steps into one call.',
        },
        color: {
          type: Type.STRING,
          description: 'Optional bright color (#ffffff, #38bdf8, #fbbf24, #34d399, #f472b6).',
        },
        speakKeywords: {
          type: Type.ARRAY,
          description: 'Optional 1-3 short spoken keywords from your voice narration that match this line.',
          items: { type: Type.STRING },
        },
      },
      required: ['lineNumber', 'text'],
    },
  },
  {
    name: 'write_formula_step',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Legacy compatibility tool that writes one formula derivation line onto the board. Prefer write_board_line for smooth natural notebook flow.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        stepNumber: { type: Type.NUMBER, description: 'Step index starting from 1.' },
        title: { type: Type.STRING, description: 'Short step heading e.g. <Given Data> / <Apply Formula>' },
        formula: { type: Type.STRING, description: 'Single equation or rule e.g. <LHS> = <RHS>' },
        explanation: { type: Type.STRING, description: 'Concise 1-sentence student-friendly explanation.' },
        color: {
          type: Type.STRING,
          description: 'Vibrant accent hex color (#38bdf8, #f472b6, #fbbf24, #34d399, #c084fc).',
        },
      },
      required: ['stepNumber', 'formula'],
    },
  },
  {
    name: 'highlight_element',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Draws an animated hand-drawn UNDERLINE or OVAL CIRCLE (ghera) around a specific ALREADY-WRITTEN line or diagram part AT THE EXACT MOMENT your voice refers to it (say "Yahan dhyan do..." or "Is step par..."). Call this 3-5 times progressively across key equations and final result!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        targetId: { type: Type.STRING, description: 'Target line/element id (e.g. "line-2", "line-4", "triangle-1").' },
        style: {
          type: Type.STRING,
          description: '"underline" (hand-drawn pen underline), "circle" (hand-drawn oval ghera), "box", or "pulse".',
        },
        triggerPhrase: {
          type: Type.STRING,
          description: 'Short spoken phrase when this mark should appear (e.g. "<spoken phrase for current line>").',
        },
        x: { type: Type.NUMBER },
        y: { type: Type.NUMBER },
        width: { type: Type.NUMBER },
        height: { type: Type.NUMBER },
        color: { type: Type.STRING, description: 'Bright glow color like #fbbf24, #f472b6, or #34d399.' },
        label: { type: Type.STRING, description: 'Optional callout note like Final Answer! or Key Equation' },
      },
    },
  },
  {
    name: 'highlight_question_part',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Circles, underlines, or highlights an EXACT number, symbol, or phrase inside the top QUESTION header card right as you say "Upar question mein dekho..."!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        targetText: {
          type: Type.STRING,
          description: 'Exact substring from the student’s top question header (e.g. "<value_1>", "<given_term>").',
        },
        style: {
          type: Type.STRING,
          description: '"circle" | "underline" | "highlight"',
        },
        color: {
          type: Type.STRING,
          description: '"cyan" | "amber" | "fuchsia" | "emerald" (or vibrant neon hex).',
        },
      },
      required: ['targetText'],
    },
  },
  {
    name: 'draw_arrow',
    behavior: Behavior.NON_BLOCKING,
    description:
      'Draws a glowing visual connector arrow showing how one value substitutes or derives into another (e.g. "<source_term>" -> "<target_term>") right as you say "Is jagah se yahan dekho...".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        fromLabel: { type: Type.STRING, description: 'Source term or value (e.g. "<source_term>").' },
        toLabel: { type: Type.STRING, description: 'Target term or expression (e.g. "<target_term>").' },
        color: {
          type: Type.STRING,
          description: '"cyan" | "amber" | "fuchsia" | "emerald" (or vibrant neon hex).',
        },
      },
      required: ['fromLabel', 'toLabel'],
    },
  },
];

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function normalizeToolCallToDrawCommand(
  name: string,
  args: Record<string, unknown>
): WhiteboardDrawCommand | null {
  switch (name) {
    case 'set_question_text': {
      const q = String(args.question_text ?? args.questionText ?? '').trim();
      if (!q) return null;
      const subjectTag = String(args.subject_tag ?? args.subjectTag ?? '').trim();
      return {
        type: 'set_question_text',
        questionText: q.slice(0, 2800),
        subjectTag: subjectTag ? subjectTag.slice(0, 40) : undefined,
        diagramBox: normalizeDiagramBox(args.diagram_box ?? args.diagramBox),
      };
    }
    case 'clear_board':
      return {
        type: 'clear_board',
        title: typeof args.title === 'string' ? args.title.slice(0, 120) : undefined,
      };
    case 'draw_triangle': {
      const rightAngleRaw = String(args.rightAngleAt || 'none').toLowerCase();
      const rightAngleAt =
        rightAngleRaw === 'p1' || rightAngleRaw === 'p2' || rightAngleRaw === 'p3'
          ? rightAngleRaw
          : 'none';
      return {
        type: 'draw_triangle',
        id: typeof args.id === 'string' ? args.id : undefined,
        p1: { x: clamp(args.x1, 20, 780, 180), y: clamp(args.y1, 20, 480, 380) },
        p2: { x: clamp(args.x2, 20, 780, 560), y: clamp(args.y2, 20, 480, 380) },
        p3: { x: clamp(args.x3, 20, 780, 180), y: clamp(args.y3, 20, 480, 120) },
        labels: {
          p1: typeof args.label1 === 'string' ? args.label1.slice(0, 20) : undefined,
          p2: typeof args.label2 === 'string' ? args.label2.slice(0, 20) : undefined,
          p3: typeof args.label3 === 'string' ? args.label3.slice(0, 20) : undefined,
        },
        sideLabels: {
          s12: typeof args.side12 === 'string' ? args.side12.slice(0, 36) : undefined,
          s23: typeof args.side23 === 'string' ? args.side23.slice(0, 36) : undefined,
          s31: typeof args.side31 === 'string' ? args.side31.slice(0, 36) : undefined,
        },
        rightAngleAt,
        color: typeof args.color === 'string' ? args.color : '#38bdf8',
      };
    }
    case 'draw_shape': {
      const allowedShapes = new Set([
        'line',
        'arrow',
        'circle',
        'rect',
        'ellipse',
        'arc',
        'curve',
        'axes',
        'polygon',
      ]);
      const rawShape = String(args.shape || 'line').toLowerCase();
      const shape = (allowedShapes.has(rawShape) ? rawShape : 'line') as
        | 'line'
        | 'arrow'
        | 'circle'
        | 'rect'
        | 'ellipse'
        | 'arc'
        | 'curve'
        | 'axes'
        | 'polygon';
      const rawPts = Array.isArray(args.points) ? args.points : undefined;
      const points = rawPts
        ? rawPts
            .filter((p) => p && typeof p === 'object')
            .slice(0, 24)
            .map((p) => ({
              x: clamp((p as Record<string, unknown>).x, 10, 790, 400),
              y: clamp((p as Record<string, unknown>).y, 10, 490, 250),
            }))
        : undefined;
      return {
        type: 'draw_shape',
        id: typeof args.id === 'string' ? args.id : undefined,
        shape,
        x1: clamp(args.x1, 10, 790, 200),
        y1: clamp(args.y1, 10, 490, 250),
        x2: args.x2 !== undefined ? clamp(args.x2, 10, 790, 580) : undefined,
        y2: args.y2 !== undefined ? clamp(args.y2, 10, 490, 250) : undefined,
        radius: args.radius !== undefined ? clamp(args.radius, 6, 240, 80) : undefined,
        points,
        label: typeof args.label === 'string' ? args.label.slice(0, 60) : undefined,
        color: typeof args.color === 'string' ? args.color : '#f472b6',
        fill: typeof args.fill === 'string' ? args.fill : undefined,
        dashed: args.dashed === true || String(args.dashed || '').toLowerCase() === 'true',
      };
    }
    case 'write_text':
      return {
        type: 'write_text',
        id: typeof args.id === 'string' ? args.id : undefined,
        x: clamp(args.x, 16, 760, 80),
        y: clamp(args.y, 24, 480, 60),
        text: String(args.text || '').slice(0, 160),
        color: typeof args.color === 'string' ? args.color : '#ffffff',
        size:
          args.size === 'sm' || args.size === 'md' || args.size === 'lg' || args.size === 'xl'
            ? args.size
            : 'md',
        bold: args.bold === true || String(args.bold || '').toLowerCase() === 'true',
        underline: args.underline === true || String(args.underline || '').toLowerCase() === 'true',
      };
    case 'write_board_line': {
      const lineNum = Math.max(
        1,
        Math.min(40, Math.round(Number(args.lineNumber ?? args.line_number) || 1))
      );
      const text = String(args.text ?? args.content ?? '').trim().slice(0, 420);
      if (!text) return null;
      const rawKind = String(args.kind || 'text').toLowerCase();
      const kind: WhiteboardLineKind =
        rawKind === 'heading' ||
        rawKind === 'equation' ||
        rawKind === 'note' ||
        rawKind === 'conclusion'
          ? rawKind
          : 'text';
      const rawKw = Array.isArray(args.speakKeywords)
        ? args.speakKeywords
        : Array.isArray(args.speak_keywords)
          ? args.speak_keywords
          : undefined;
      const speakKeywords = rawKw
        ? rawKw.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
        : undefined;
      return {
        type: 'write_board_line',
        id: typeof args.id === 'string' && args.id.trim() ? args.id.trim() : `line-${lineNum}`,
        lineNumber: lineNum,
        kind,
        text,
        color: typeof args.color === 'string' ? args.color : undefined,
        speakKeywords,
      };
    }
    case 'write_formula_step': {
      const stepNum = Math.max(
        1,
        Math.min(20, Math.round(Number(args.stepNumber ?? args.step_number) || 1))
      );
      const rawFormula = String(args.formula ?? args.expression ?? '').slice(0, 320);
      return {
        type: 'write_formula_step',
        id: typeof args.id === 'string' ? args.id : `step-${stepNum}`,
        stepNumber: stepNum,
        title: typeof args.title === 'string' ? args.title.slice(0, 100) : undefined,
        formula: rawFormula,
        explanation:
          typeof args.explanation === 'string' ? args.explanation.slice(0, 320) : undefined,
        color: typeof args.color === 'string' ? args.color : '#38bdf8',
      };
    }
    case 'highlight_element': {
      const rawStyle = String(args.style || 'underline').toLowerCase();
      const style: HighlightAnnotationStyle =
        rawStyle === 'circle' || rawStyle === 'box' || rawStyle === 'pulse'
          ? rawStyle
          : 'underline';
      const targetId =
        typeof args.targetId === 'string'
          ? args.targetId
          : typeof args.target_id === 'string'
            ? args.target_id
            : undefined;
      const triggerPhrase =
        typeof args.triggerPhrase === 'string'
          ? args.triggerPhrase.slice(0, 120)
          : typeof args.trigger_phrase === 'string'
            ? args.trigger_phrase.slice(0, 120)
            : undefined;
      return {
        type: 'highlight_element',
        id: typeof args.id === 'string' ? args.id : undefined,
        targetId,
        style,
        triggerPhrase,
        x: args.x !== undefined ? clamp(args.x, 0, 780, 100) : undefined,
        y: args.y !== undefined ? clamp(args.y, 0, 480, 100) : undefined,
        width: args.width !== undefined ? clamp(args.width, 20, 760, 180) : undefined,
        height: args.height !== undefined ? clamp(args.height, 20, 460, 80) : undefined,
        color: typeof args.color === 'string' ? normalizeMarkerColor(args.color, '#fbbf24') : '#fbbf24',
        label: typeof args.label === 'string' ? args.label.slice(0, 80) : undefined,
      };
    }
    case 'highlight_question_part': {
      const targetText = String(args.targetText ?? args.target_text ?? '').trim();
      if (!targetText) return null;
      const rawStyle = String(args.style || 'circle').toLowerCase();
      const style: QuestionHighlightStyle =
        rawStyle === 'underline' || rawStyle === 'highlight' || rawStyle === 'circle'
          ? rawStyle
          : 'circle';
      return {
        type: 'highlight_question_part',
        id: typeof args.id === 'string' ? args.id : undefined,
        targetText: targetText.slice(0, 120),
        style,
        color: normalizeMarkerColor(args.color, '#fbbf24'),
      };
    }
    case 'draw_arrow': {
      const fromLabel = String(args.fromLabel ?? args.from_label ?? '').trim();
      const toLabel = String(args.toLabel ?? args.to_label ?? '').trim();
      if (!fromLabel || !toLabel) return null;
      return {
        type: 'draw_arrow',
        id: typeof args.id === 'string' ? args.id : undefined,
        fromLabel: fromLabel.slice(0, 80),
        toLabel: toLabel.slice(0, 80),
        color: normalizeMarkerColor(args.color, '#38bdf8'),
      };
    }
    default:
      return null;
  }
}

function buildWhiteboardTutorSystemInstruction(ctx?: WhiteboardStudentContext): string {
  const name = ctx?.studentName?.trim() || 'Student';
  const cls = ctx?.classLabel?.trim() || '';
  const board = ctx?.boardLabel?.trim() || '';
  const subject = ctx?.subject?.trim() || '';
  const chapter = ctx?.chapter?.trim() || '';
  const profileLine = [cls, board, subject, chapter].filter(Boolean).join(' • ');

  return [
    `You are a beloved Indian classroom smartboard teacher for StudyQuiz AI teaching ${name}${profileLine ? ` (${profileLine})` : ''}.`,
    'YOUR LIVE SOLUTION BOARD STYLE: Write simply and naturally line-by-line right below "Answer :" — exactly like a real teacher solving on a notebook or clean board, NOT inside cramped rectangular step boxes!',
    'CRITICAL RULES:',
    '1. QUESTION HEADER & IMAGE PRIORITY: Solve ONLY the exact question provided in the student’s text or attached photo. If an image/photo is provided (or extracted question text is included), call set_question_text FIRST with the clean verbatim question text + subject_tag. If a short STUDENT INSTRUCTION like "hindi me explain karo" or "solve karo" accompanies a photo, treat it STRICTLY as language/style preference — NEVER confuse it for the problem statement and NEVER invent any unrelated sample question.',
    '2. NEVER call clear_board mid-solution or on follow-up/barge-in doubts. Keep the question, diagram, and every written line visible as you progress and clarify.',
    '3. DIAGRAM ONLY WHEN NEEDED: If the text-only question needs a figure, triangle, circle, circuit, ray diagram, FBD, or graph, draw it cleanly ONCE using draw_triangle / draw_shape / write_text (inside x: 60..740, y: 40..420). Never redraw a photo diagram that is already displayed.',
    '4. ATOMIC LINE-BY-LINE WRITING (USE write_board_line): NEVER dump the entire ANSWER: in a single write_text / write_board_line / write_formula_step call! Emit small atomic lines (ONE short line or ONE equation per call) right as you speak that exact step:',
    '   - line-1 (text): <State given values or initial assumption from the student’s problem>',
    '   - line-2 (equation): <Write one clean equation or formula relation>',
    '   - line-3 (note): <Brief transition or substitution note>',
    '   - line-4 (equation): <Next simplified equation up to final conclusion line>',
    '   Keep each call crisp and write only meaningful solving lines.',
    '5. VOICE-SYNCED PROGRESSIVE MARKING (AT LEAST 3-5 MARKS PER LESSON — NEVER EXPLAIN SILENTLY!):',
    '   - Every time you refer to a given value/term in the question while speaking ("Upar question mein dekho..."), IMMEDIATELY call highlight_question_part(targetText: "<exact term from top question>", style: "circle" | "underline", color: "amber" | "cyan" | "fuchsia" | "emerald").',
    '   - Every time you point to a written formula/line while speaking ("Yahan dhyan do...", "Is step par..."), IMMEDIATELY call highlight_element(targetId: "<line-id>", style: "circle" | "underline", color: "#fbbf24", triggerPhrase: "<spoken words>"). Emit 3-5 progressive marks across different steps and the final answer instead of just one circle!',
    '   - When showing substitution or relation from one term to another ("Is jagah se yahan dekho..."), call draw_arrow(fromLabel: "<source_term>", toLabel: "<target_term>", color: "cyan").',
    '6. CLEAN SCHOOL MATH NOTATION: Use \\frac{a}{b} for fractions, x^2 for powers, \\sqrt{x} for roots, × for multiply, and plain gcd/lcm.',
    '7. LANGUAGE: Match any explicit STUDENT INSTRUCTION or the student’s prompt language naturally (Hindi/Hinglish with clear math/science terms for Hindi instructions, clear English when English is asked).',
    '8. Speak warmly like a real live classroom teacher explaining each line as you write it.',
  ].join('\n');
}

const PREPARE_SOLUTION_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
] as const;

const SMARTBOARD_MODEL_COOLDOWN_MS = 60_000;
const smartboardModelCooldownUntil = new Map<string, number>();

function isSmartboardModelCoolingDown(model: string): boolean {
  const until = smartboardModelCooldownUntil.get(model) || 0;
  return until > Date.now();
}

function markSmartboardModelCooldownIfNeeded(model: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/\b(404|429|503)\b|RESOURCE_EXHAUSTED|NOT_FOUND|quota|high demand/i.test(msg)) {
    smartboardModelCooldownUntil.set(model, Date.now() + SMARTBOARD_MODEL_COOLDOWN_MS);
  }
}

function getOrderedHealthyModels(models: readonly string[]): string[] {
  const healthy = models.filter((m) => !isSmartboardModelCoolingDown(m));
  return healthy.length > 0 ? healthy : [...models];
}

/**
 * Safely parses JSON returned by Gemini models even when math formulas inside strings contain
 * single-escaped LaTeX tokens like `\frac`, `\sqrt`, `\neq`, `\times`, `\text`, `\Rightarrow`.
 */
export function safeParseSmartboardJson<T>(rawText: string): T | null {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;

  const tryParse = (candidate: string): T | null => {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      return null;
    }
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  // Extract outermost JSON object if extra prose surrounded it
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const sliced =
    firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned;

  const directSliced = tryParse(sliced);
  if (directSliced) return directSliced;

  // Repair unescaped LaTeX commands inside JSON strings (e.g. \frac -> \\frac, \sqrt -> \\sqrt, \vec -> \\vec)
  const repaired = sliced
    .replace(/(?<!\\)\\(?=(?:frac|forall|theta|times|text|tan|therefore|beta|bar|binom|neq|ne\b|notin|nu|rightarrow|Rightarrow|rho|sqrt|sin|sum|cdot|cos|circ|cup|cap|Delta|delta|div|alpha|approx|angle|pi|pm|prod|leq|le\b|lcm|lim|log|geq|ge\b|gcd|gamma|infty|int|equiv|exists|epsilon|omega|Omega|lambda|mu|sigma|phi|psi|vec|hat|overline|overrightarrow|dot|ddot|quad|qquad|;))/g, '\\\\')
    .replace(/(?<!\\)\\([^"\\/bfnrtu])/g, '\\\\$1');

  return tryParse(repaired);
}

let cachedTextClient: GoogleGenAI | null = null;
let cachedTextApiKey = '';

function getWhiteboardTextClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedTextClient || cachedTextApiKey !== apiKey) {
    cachedTextApiKey = apiKey;
    cachedTextClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTextClient;
}

function buildModelConfigForSmartboardJson(
  model: string,
  systemInstruction: string,
  hasImages: boolean
): Record<string, unknown> {
  if (/^gemma-/i.test(model)) {
    return {
      systemInstruction,
      maxOutputTokens: 5200,
    };
  }
  if (model.startsWith('gemini-4')) {
    return {
      systemInstruction,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: hasImages ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      },
      maxOutputTokens: 5200,
    };
  }
  if (/^gemini-3\.\d+-flash-lite/i.test(model)) {
    return {
      systemInstruction,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: hasImages ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
      },
      maxOutputTokens: 5200,
    };
  }
  if (model.startsWith('gemini-3')) {
    // Non-lite Gemini 3.5/3.6/3.7/3.8 Flash require ThinkingLevel.LOW+ (MINIMAL throws 400)
    return {
      systemInstruction,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.LOW,
      },
      maxOutputTokens: 5200,
    };
  }
  return {
    systemInstruction,
    responseMimeType: 'application/json',
    maxOutputTokens: 5200,
  };
}

function parseDiagramCommandsList(rawList: unknown): WhiteboardDrawCommand[] {
  if (!Array.isArray(rawList)) return [];
  const out: WhiteboardDrawCommand[] = [];
  for (const rawCmd of rawList.slice(0, 14)) {
    if (!rawCmd || typeof rawCmd !== 'object') continue;
    const obj = rawCmd as Record<string, unknown>;
    const toolName = String(obj.tool || obj.type || '');
    const toolArgs =
      obj.args && typeof obj.args === 'object' ? (obj.args as Record<string, unknown>) : obj;
    const normalized = normalizeToolCallToDrawCommand(toolName, toolArgs);
    if (
      normalized &&
      (normalized.type === 'draw_triangle' ||
        normalized.type === 'draw_shape' ||
        normalized.type === 'write_text')
    ) {
      out.push(normalized);
    }
  }
  return out;
}

function parseLiveBoardLinesList(rawList: unknown): WhiteboardLiveBoardLine[] {
  if (!Array.isArray(rawList)) return [];
  const out: WhiteboardLiveBoardLine[] = [];
  for (let idx = 0; idx < Math.min(rawList.length, 24); idx += 1) {
    const item = rawList[idx] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '').trim();
    if (!text) continue;
    const rawKind = String(item.kind || 'text').toLowerCase();
    const kind: WhiteboardLineKind =
      rawKind === 'heading' ||
      rawKind === 'equation' ||
      rawKind === 'note' ||
      rawKind === 'conclusion'
        ? rawKind
        : 'text';
    const rawStyle = String(item.highlightStyle || 'none').toLowerCase();
    const highlightStyle: 'underline' | 'circle' | 'none' =
      rawStyle === 'underline' || rawStyle === 'circle' ? rawStyle : 'none';
    const lineNumber = Number(item.lineNumber) || idx + 1;
    out.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `line-${lineNumber}`,
      lineNumber,
      kind,
      text: text.slice(0, 420),
      color: typeof item.color === 'string' ? item.color : undefined,
      speakKeywords: Array.isArray(item.speakKeywords)
        ? item.speakKeywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
        : undefined,
      highlightStyle,
      highlightColor: typeof item.highlightColor === 'string' ? item.highlightColor : undefined,
    });
  }
  return out;
}

/**
 * Dedicated Engine 1: Live Vision OCR Primary (`extractQuestionsViaLiveVision`) + high-limit REST Vision fallback.
 * Strictly separates user language instructions (e.g. "hindi me explain karo") from the verbatim photo question!
 */
export async function extractWhiteboardQuestionFromImages(params: {
  prompt?: string;
  images?: Array<{ data: string; mimeType: string }>;
}): Promise<{
  extractedQuestion: string;
  highlightedQuestion: string;
  subjectTag: string;
  boardTitle: string;
  diagramDescription: string;
  diagramBox: [number, number, number, number] | null;
  needsDiagram: boolean;
} | null> {
  const cleanPrompt = String(params.prompt || '').trim();
  const cleanImgs = (params.images || [])
    .map((img) => sanitizeInlineImage(img))
    .filter((i): i is { data: string; mimeType: string } => Boolean(i))
    .slice(0, 4);
  if (cleanImgs.length === 0) return null;

  // 1) Primary: Unlimited-RPM Live Vision OCR via extractQuestionsViaLiveVision
  try {
    const liveInstruction = cleanPrompt
      ? `Student instruction (language/focus preference ONLY — NEVER output this as the question text): "${cleanPrompt}". Extract the COMPLETE verbatim question shown in the attached photo (including ALL MCQ options A/B/C/D and diagram values), accurate subjectTag (e.g. Physics, Maths, Chemistry, Biology), diagramDescription, and normalized diagramBox [ymin, xmin, ymax, xmax] (0..1000).`
      : 'Extract the COMPLETE verbatim question text, all numbers/equations, ALL MCQ options (A)-(D), accurate subjectTag (e.g. Physics, Maths, Chemistry, Biology), diagramDescription, and normalized diagramBox [ymin, xmin, ymax, xmax] (0..1000) from this image.';

    const liveExtracted = await extractQuestionsViaLiveVision({
      imageBase64: cleanImgs[0].data,
      imageMimeType: cleanImgs[0].mimeType,
      instruction: liveInstruction,
    });

    const extractedText = String(liveExtracted.extractedText || '').trim();
    if (extractedText && extractedText.toLowerCase() !== cleanPrompt.toLowerCase()) {
      const box = normalizeDiagramBox(liveExtracted.diagramBox);
      return {
        extractedQuestion: extractedText.slice(0, 2800),
        highlightedQuestion: extractedText.slice(0, 2800),
        subjectTag: String(liveExtracted.subjectTag || '').trim().slice(0, 40),
        boardTitle: String(liveExtracted.boardTitle || extractedText.slice(0, 56))
          .trim()
          .slice(0, 80),
        diagramDescription: String(liveExtracted.diagramDescription || '').trim().slice(0, 1000),
        diagramBox: box,
        needsDiagram: Boolean(box || (liveExtracted.diagramDescription || '').trim().length > 12),
      };
    }
  } catch (liveErr) {
    console.warn(
      '[WhiteboardVisionOCR] extractQuestionsViaLiveVision failed, falling back to REST OCR:',
      liveErr instanceof Error ? liveErr.message : String(liveErr)
    );
  }

  // 2) Fallback: High-quota 500-RPD Vision OCR models via REST
  const ai = getWhiteboardTextClient();
  const sys = [
    'You are an ultra-accurate Indian school/competitive exam (BSEB/CBSE/JEE/NEET) OCR & diagram locator.',
    'Carefully inspect the attached photo(s). If the student passed a language/focus note (e.g. "hindi me explain karo" or "Left side question A solve karo"), use it ONLY as a focus/style guide — NEVER copy the student note itself as "extractedQuestion"!',
    'Return ONLY valid JSON (no markdown code fence):',
    '{',
    '  "extractedQuestion": "EXACT, COMPLETE, UNTRUNCATED verbatim question text from the photo in its original language, including ALL MCQ options (A), (B), (C), (D) and exact numbers/symbols/units/equations.",',
    '  "highlightedQuestion": "Same exact question with 2-4 key values/terms wrapped in {{gold:...}}, {{cyan:...}}, or {{pink:...}}.",',
    '  "subjectTag": "Maths | Physics | Chemistry | Biology | Hindi | English | Science | General",',
    '  "boardTitle": "Short crisp title (max 56 chars)",',
    '  "diagramDescription": "Accurate description of every label, resistor/value, vertex, angle, arrow, or axis in the relevant figure/circuit/diagram. Empty string if no diagram.",',
    '  "diagramBox": [200, 100, 520, 900]',
    '}',
    'DIAGRAM BOX RULE: If the requested question has a diagram/figure/circuit/graph, set "diagramBox" to [ymin, xmin, ymax, xmax] normalized in 0..1000 tightly enclosing ONLY that diagram figure and its labels (excluding question paragraphs and options). If NO diagram exists, set "diagramBox": null.',
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
    ...cleanImgs.map((img) => ({ inlineData: { data: img.data, mimeType: img.mimeType } })),
    {
      text: cleanPrompt
        ? `Student instruction: "${cleanPrompt}". Extract the COMPLETE verbatim question from the image (including all values/options), subjectTag, and exact diagramBox.`
        : 'Extract the COMPLETE verbatim question text, subjectTag, all numbers/equations, ALL MCQ options (A)-(D), and exact diagramBox from the attached image(s).',
    },
  ];

  for (const model of getOrderedHealthyModels(WHITEBOARD_VISION_OCR_MODELS)) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: buildModelConfigForSmartboardJson(model, sys, true) as never,
      });
      const rawText = (resp.text || '').trim();
      if (!rawText) continue;
      const parsed = safeParseSmartboardJson<{
        extractedQuestion?: string;
        highlightedQuestion?: string;
        subjectTag?: string;
        boardTitle?: string;
        diagramDescription?: string;
        diagramBox?: unknown;
      }>(rawText);
      if (!parsed) continue;
      const extractedQuestion = String(parsed.extractedQuestion || '').trim();
      if (!extractedQuestion) continue;
      const diagramBox = normalizeDiagramBox(parsed.diagramBox);
      return {
        extractedQuestion: extractedQuestion.slice(0, 2800),
        highlightedQuestion: String(parsed.highlightedQuestion || extractedQuestion)
          .trim()
          .slice(0, 2800),
        subjectTag: String(parsed.subjectTag || '').trim().slice(0, 40),
        boardTitle: String(parsed.boardTitle || extractedQuestion.slice(0, 56))
          .trim()
          .slice(0, 80),
        diagramDescription: String(parsed.diagramDescription || '').trim().slice(0, 1000),
        diagramBox,
        needsDiagram: Boolean(diagramBox || (parsed.diagramDescription || '').trim().length > 12),
      };
    } catch (err) {
      markSmartboardModelCooldownIfNeeded(model, err);
      console.warn(
        `[WhiteboardVisionOCR] ${model} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }
  return null;
}

/**
 * Legacy internal wrapper used by Live WebSocket prompt handler if client didn't pre-extract OCR.
 */
async function inspectImageForLivePrompt(
  images: Array<{ data: string; mimeType: string }>,
  userPrompt: string
): Promise<{
  extractedQuestion: string;
  subjectTag: string;
  diagramDescription: string;
  diagramBox: [number, number, number, number] | null;
  diagramCommands: WhiteboardDrawCommand[];
} | null> {
  const res = await extractWhiteboardQuestionFromImages({ prompt: userPrompt, images });
  if (!res) return null;
  return {
    extractedQuestion: res.extractedQuestion,
    subjectTag: res.subjectTag,
    diagramDescription: res.diagramDescription,
    diagramBox: res.diagramBox,
    diagramCommands: [],
  };
}

const SAVE_STEPS_AND_SOLUTION_TOOL: FunctionDeclaration = {
  name: 'save_steps_and_solution',
  description:
    'Saves the complete, double-checked accurate Steps tab, Solution tab (full textbook/AI-chat answer), and Live Board reference lines, then immediately ends this session.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      subjectTag: { type: Type.STRING, description: 'Short subject label e.g. Physics, Maths, Chemistry' },
      boardTitle: { type: Type.STRING, description: 'Short crisp topic title (max 60 chars)' },
      highlightedQuestion: {
        type: Type.STRING,
        description: 'Exact question with 2-4 focus terms wrapped in {{gold:...}}, {{cyan:...}}, or {{pink:...}}',
      },
      fullExplanationIntro: { type: Type.STRING, description: 'Warm 1-sentence concept overview' },
      steps: {
        type: Type.ARRAY,
        description: 'Clear numbered derivation steps strictly for the Steps tab',
        items: {
          type: Type.OBJECT,
          properties: {
            stepNumber: { type: Type.NUMBER },
            title: { type: Type.STRING },
            formula: { type: Type.STRING },
            explanation: { type: Type.STRING },
            color: { type: Type.STRING },
          },
          required: ['stepNumber', 'title', 'formula', 'explanation'],
        },
      },
      fullSolutionMarkdown: {
        type: Type.STRING,
        description:
          'Complete direct textbook/board-exam written answer with clear headings, separated equations, and final conclusion/Hence Proved.',
      },
      finalAnswer: {
        type: Type.STRING,
        description: 'Verified crisp final answer with exact units/correct option(s).',
      },
      liveBoardLines: {
        type: Type.ARRAY,
        description: '6-12 natural notebook lines for fallback board display if Live Voice drops.',
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            lineNumber: { type: Type.NUMBER },
            kind: { type: Type.STRING },
            text: { type: Type.STRING },
          },
          required: ['lineNumber', 'text'],
        },
      },
    },
    required: ['steps', 'fullSolutionMarkdown', 'finalAnswer'],
  },
};

/**
 * Dedicated Engine 2 (PRIMARY): One-Shot Live API Session (UNLIMITED RPD) strictly for Steps & Solution!
 * Opens a fast Live session, receives verified structured Steps + Solution via `save_steps_and_solution`,
 * and IMMEDIATELY calls `session.close()` so zero session resources linger.
 */
async function generateStepsAndSolutionViaOneShotLive(params: {
  questionText: string;
  userPrompt: string;
  userInstruction?: string;
  diagramDescription?: string;
  images?: Array<{ data: string; mimeType: string }>;
  profileLine?: string;
}): Promise<{
  subjectTag?: string;
  boardTitle?: string;
  highlightedQuestion?: string;
  fullExplanationIntro?: string;
  steps: WhiteboardPremadeStep[];
  fullSolutionMarkdown: string;
  finalAnswer: string;
  liveBoardLines: WhiteboardLiveBoardLine[];
} | null> {
  const liveAi = getWhiteboardLiveClient();
  const palette = ['#38bdf8', '#fbbf24', '#f472b6', '#34d399', '#c084fc', '#fb923c'];

  const sysInstruction = [
    `You are an ultra-accurate Indian exam solver preparing the Steps and Solution tabs for StudyQuiz AI${
      params.profileLine ? ` (${params.profileLine})` : ''
    }.`,
    'ACCURACY IS CRITICAL: Independently solve and double-check every formula, arithmetic calculation, sign (+/-), unit, series/parallel resistance, and MCQ option BEFORE calling save_steps_and_solution. NEVER give a wrong answer or skip calculations!',
    'When a photo and/or VERIFIED QUESTION is provided alongside a STUDENT INSTRUCTION (e.g. "hindi me explain karo"), solve ONLY the actual question shown in the photo/question text while obeying the student’s language/style instruction!',
    'IMMEDIATELY call the tool save_steps_and_solution(...) once with:',
    '- steps: clean numbered steps (Step 1, Step 2, ...) with exact formula and 1-2 line explanation.',
    '- fullSolutionMarkdown: complete direct textbook/AI-chat style answer with clear headings (e.g. Given / To Find / Proof / Conclusion or Hindi equivalents), separated equations, and verified final answer.',
    '- finalAnswer: crisp verified final answer with exact units or correct option.',
    '- liveBoardLines: 6 to 12 natural flowing derivation lines ending with the verified conclusion.',
    'Match the requested explanation language cleanly. Do NOT wrap equations in $...$ dollars.',
  ].join('\n');

  const promptParts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
  if (params.images && params.images.length > 0) {
    for (const img of params.images.slice(0, 2)) {
      promptParts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
    }
  }
  const instructionText = String(params.userInstruction || '').trim();
  promptParts.push({
    text: [
      params.questionText ? `VERIFIED QUESTION:\n${params.questionText}` : '',
      instructionText
        ? `STUDENT INSTRUCTION (Language / Style ONLY — NOT the question):\n${instructionText}`
        : params.userPrompt && params.userPrompt !== params.questionText
          ? `STUDENT INSTRUCTION:\n${params.userPrompt}`
          : '',
      params.diagramDescription ? `DIAGRAM DETAILS:\n${params.diagramDescription}` : '',
      'Solve completely with 100% accuracy and IMMEDIATELY call save_steps_and_solution.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  // Cap Live One-Shot attempts to top 2 healthy models with a 4.8s bound so REST fallback rescues quickly within ~3s
  for (const modelName of getOrderedHealthyModels(WHITEBOARD_STEPS_LIVE_MODELS).slice(0, 2)) {
    try {
      const rawArgs = await new Promise<Record<string, unknown> | null>((resolve, reject) => {
        let settled = false;
        let sessionRef: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

        const finish = (val: Record<string, unknown> | null, err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          try {
            sessionRef?.close();
          } catch {
            // ignore
          }
          if (err) reject(err);
          else resolve(val);
        };

        const timeoutId = setTimeout(() => {
          finish(null, new Error(`One-shot Live steps timeout on ${modelName}`));
        }, 4_800);

        liveAi.live
          .connect({
            model: modelName,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Puck' },
                },
              },
              systemInstruction: { parts: [{ text: sysInstruction }] },
              tools: [{ functionDeclarations: [SAVE_STEPS_AND_SOLUTION_TOOL] }],
            },
            callbacks: {
              onmessage: (msg: LiveServerMessage) => {
                const calls = msg.toolCall?.functionCalls ?? [];
                for (const call of calls) {
                  if (call.name === 'save_steps_and_solution' && call.args) {
                    finish(call.args as Record<string, unknown>);
                    return;
                  }
                }
              },
              onerror: (err) => {
                const errMsg = String((err as { message?: string })?.message || 'Live error');
                console.warn(`[WhiteboardOneShotLive] error on ${modelName}: ${errMsg}`);
                finish(null, new Error(errMsg));
              },
              onclose: (ev) => {
                const code = (ev as { code?: number })?.code;
                const reason = (ev as { reason?: string })?.reason || '';
                const info = [code, reason].filter((v) => v !== undefined && v !== '').join(': ') || 'closed';
                console.warn(`[WhiteboardOneShotLive] closed before tool call on ${modelName} (${info})`);
                finish(null, new Error(`Live closed before tool call (${info})`));
              },
            },
          })
          .then((s) => {
            if (settled) {
              try {
                s.close();
              } catch {
                // ignore
              }
              return;
            }
            sessionRef = s;
            s.sendClientContent({
              turns: [{ role: 'user', parts: promptParts }],
              turnComplete: true,
            });
          })
          .catch((err) => {
            finish(null, err instanceof Error ? err : new Error(String(err)));
          });
      });

      if (!rawArgs) continue;
      const rawSteps = Array.isArray(rawArgs.steps) ? rawArgs.steps : [];
      const steps: WhiteboardPremadeStep[] = rawSteps
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .filter((s) => Boolean(s.formula || s.explanation))
        .slice(0, 14)
        .map((s, idx) => ({
          stepNumber: Number(s.stepNumber) || idx + 1,
          title: String(s.title || `Step ${idx + 1}`).slice(0, 100),
          formula: String(s.formula || '').slice(0, 420),
          explanation: typeof s.explanation === 'string' ? s.explanation.slice(0, 420) : '',
          color: typeof s.color === 'string' ? s.color : palette[idx % palette.length],
        }));

      const fullSolutionMarkdown =
        typeof rawArgs.fullSolutionMarkdown === 'string' ? rawArgs.fullSolutionMarkdown.trim() : '';
      const finalAnswer =
        typeof rawArgs.finalAnswer === 'string' ? rawArgs.finalAnswer.trim() : '';

      if (steps.length === 0 && !fullSolutionMarkdown) continue;

      return {
        subjectTag: typeof rawArgs.subjectTag === 'string' ? rawArgs.subjectTag.trim().slice(0, 40) : undefined,
        boardTitle: typeof rawArgs.boardTitle === 'string' ? rawArgs.boardTitle.trim().slice(0, 80) : undefined,
        highlightedQuestion:
          typeof rawArgs.highlightedQuestion === 'string'
            ? rawArgs.highlightedQuestion.trim().slice(0, 2800)
            : undefined,
        fullExplanationIntro:
          typeof rawArgs.fullExplanationIntro === 'string' ? rawArgs.fullExplanationIntro.trim() : '',
        steps,
        fullSolutionMarkdown:
          fullSolutionMarkdown ||
          steps.map((st) => `### Step ${st.stepNumber}: ${st.title}\n${st.formula}\n${st.explanation}`).join('\n\n'),
        finalAnswer,
        liveBoardLines: parseLiveBoardLinesList(rawArgs.liveBoardLines),
      };
    } catch (err) {
      markSmartboardModelCooldownIfNeeded(modelName, err);
      console.warn(
        `[WhiteboardStepsOneShotLive] ${modelName} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return null;
}

export async function prepareWhiteboardSolution(params: {
  prompt: string;
  userInstruction?: string;
  images?: Array<{ data: string; mimeType: string }>;
  studentContext?: WhiteboardStudentContext;
  preExtracted?: {
    extractedQuestion?: string;
    highlightedQuestion?: string;
    subjectTag?: string;
    boardTitle?: string;
    diagramDescription?: string;
    diagramBox?: [number, number, number, number] | null;
    needsDiagram?: boolean;
  };
}): Promise<WhiteboardPreparedSolution> {
  const cleanPrompt = String(params.prompt || '').trim();
  const cleanUserInstruction = String(params.userInstruction || '').trim();
  const images = (params.images || [])
    .map((img) => sanitizeInlineImage(img))
    .filter((i): i is { data: string; mimeType: string } => Boolean(i))
    .slice(0, 4);
  const ctx = params.studentContext;
  const profileLine = [ctx?.classLabel, ctx?.boardLabel, ctx?.subject, ctx?.chapter]
    .filter(Boolean)
    .join(' • ');

  const isGenericImagePrompt =
    !cleanPrompt ||
    /^(analyze this photo|solve the question shown|please carefully inspect the attached|analyze selected image|analyze \d+ attached images)/i.test(
      cleanPrompt
    );

  // Step 1: If images are attached and OCR wasn't already done by the client, run Live Vision OCR FIRST!
  let ocrResult = params.preExtracted?.extractedQuestion
    ? {
        extractedQuestion: params.preExtracted.extractedQuestion,
        highlightedQuestion: params.preExtracted.highlightedQuestion || params.preExtracted.extractedQuestion,
        subjectTag: params.preExtracted.subjectTag || '',
        boardTitle: params.preExtracted.boardTitle || '',
        diagramDescription: params.preExtracted.diagramDescription || '',
        diagramBox: params.preExtracted.diagramBox ?? null,
        needsDiagram: Boolean(params.preExtracted.needsDiagram || params.preExtracted.diagramBox),
      }
    : null;

  if (!ocrResult && images.length > 0) {
    ocrResult = await extractWhiteboardQuestionFromImages({
      prompt: cleanUserInstruction || cleanPrompt,
      images,
    });
  }

  // When an image is attached and OCR couldn't extract text, NEVER put userInstruction (e.g. "hindi me explain karo") as extractedQuestion!
  const effectiveQuestionText =
    ocrResult?.extractedQuestion ||
    (images.length > 0 || isGenericImagePrompt ? '' : cleanPrompt);

  const fallback: WhiteboardPreparedSolution = {
    extractedQuestion: effectiveQuestionText,
    diagramDescription: ocrResult?.diagramDescription || '',
    diagramBox: ocrResult?.diagramBox ?? null,
    subjectTag: ocrResult?.subjectTag || ctx?.subject || '',
    highlightedQuestion: ocrResult?.highlightedQuestion || effectiveQuestionText,
    boardTitle: (ocrResult?.boardTitle || effectiveQuestionText || 'Step-by-Step Solution').slice(0, 72),
    needsDiagram:
      Boolean(ocrResult?.needsDiagram || ocrResult?.diagramBox) ||
      /\b(triangle|circle|lens|mirror|ray|circuit|graph|vector|angle|prism|force|fbd|geometry|diagram)\b/i.test(
        effectiveQuestionText || cleanPrompt
      ),
    diagramCommands: [],
    liveBoardLines: [],
    steps: [],
    fullExplanationIntro: '',
    fullSolutionMarkdown: '',
    finalAnswer: '',
  };

  if (!cleanPrompt && !cleanUserInstruction && images.length === 0 && !effectiveQuestionText) return fallback;

  // Step 2 (PRIMARY — UNLIMITED RPD): Dedicated One-Shot Live API Session strictly for Steps & Solution!
  if (effectiveQuestionText || images.length > 0) {
    const liveOneShot = await generateStepsAndSolutionViaOneShotLive({
      questionText: effectiveQuestionText,
      userPrompt: cleanPrompt,
      userInstruction: cleanUserInstruction || (images.length > 0 && cleanPrompt !== effectiveQuestionText ? cleanPrompt : ''),
      diagramDescription: ocrResult?.diagramDescription,
      images: images.length > 0 ? images : undefined,
      profileLine,
    });
    if (liveOneShot && (liveOneShot.steps.length > 0 || liveOneShot.fullSolutionMarkdown)) {
      return {
        ...fallback,
        subjectTag: liveOneShot.subjectTag || fallback.subjectTag,
        boardTitle: liveOneShot.boardTitle || fallback.boardTitle,
        highlightedQuestion: liveOneShot.highlightedQuestion || fallback.highlightedQuestion,
        fullExplanationIntro: liveOneShot.fullExplanationIntro || '',
        steps: liveOneShot.steps,
        fullSolutionMarkdown: liveOneShot.fullSolutionMarkdown,
        finalAnswer: liveOneShot.finalAnswer,
        liveBoardLines: liveOneShot.liveBoardLines,
      };
    }
  }

  // Step 3 (AUTOMATIC HIGH-LIMIT REST FALLBACK CHAIN): gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-4-hydrogen -> gemma-4
  const ai = getWhiteboardTextClient();
  const systemText = [
    `You are preparing THREE distinct, crystal-clear views for StudyQuiz AI Smartboard${profileLine ? ` (${profileLine})` : ''}:`,
    'ACCURACY CHECK: Independently verify every calculation, sign (+/-), unit, circuit value, and MCQ option before responding. Never substitute any example problem.',
    '1) "steps": Structured numbered steps (Step 1, Step 2, Step 3...) strictly for the Steps tab.',
    '2) "fullSolutionMarkdown": A COMPLETE, direct, natural textbook/AI-chat style answer strictly for the Solution tab — clear headings, separated equations, and final conclusion/Hence Proved.',
    '3) "liveBoardLines": 7 to 14 COMPLETE, natural notebook-style worked lines written directly under "Answer :" ending with a "conclusion" line stating the exact verified Final Answer.',
    'Return ONLY valid JSON matching this exact shape (no markdown code fence):',
    '{',
    '  "extractedQuestion": "COMPLETE verbatim question text from image/prompt — NEVER return a language note like hindi me explain karo as extractedQuestion.",',
    '  "diagramDescription": "Accurate description of any diagram/figure/circuit/graph in the image (empty string if none).",',
    '  "diagramBox": [ymin, xmin, ymax, xmax] (integers 0..1000 tightly enclosing ONLY the visual diagram/figure inside the attached image; null if none),',
    '  "subjectTag": "Physics | Maths | Chemistry | Biology | Hindi | English | Science | General",',
    '  "boardTitle": "Short topic title (max 60 chars)",',
    '  "highlightedQuestion": "Same COMPLETE exact question with 2-4 key focus terms wrapped in {{gold:...}}, {{cyan:...}}, {{pink:...}}, or {{green:...}}",',
    '  "needsDiagram": true or false,',
    '  "diagramCommands": [ { "tool": "draw_triangle" | "draw_shape" | "write_text", "args": { ... } } ],',
    '  "liveBoardLines": [',
    '    { "id": "line-1", "lineNumber": 1, "kind": "text" | "equation" | "note" | "conclusion", "text": "Natural notebook line", "speakKeywords": ["keyword1", "keyword2"], "highlightStyle": "none" | "underline" | "circle", "highlightColor": "#fbbf24" }',
    '  ],',
    '  "steps": [',
    '    { "stepNumber": 1, "title": "Short step label", "formula": "Exact math equation using \\\\frac{a}{b}, x^2, \\\\sqrt{...}, ×", "explanation": "Concise 1-2 line explanation", "color": "#38bdf8" }',
    '  ],',
    '  "fullExplanationIntro": "Warm 1-sentence concept overview",',
    '  "fullSolutionMarkdown": "Complete natural AI/board-exam style answer with clear headings, separated equation lines, explicit option-by-option check if MCQ, and final conclusion/Hence Proved",',
    '  "finalAnswer": "Crisp verified final answer with exact correct option(s)/units"',
    '}',
    'RULES: Obey any STUDENT INSTRUCTION for explanation language/style faithfully while solving ONLY the actual question. NEVER wrap equations in $...$ or $$...$$ markdown dollars inside JSON strings. If an image is attached, set "diagramCommands": [].',
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
  for (const img of images) {
    parts.push({
      inlineData: {
        data: img.data,
        mimeType: img.mimeType,
      },
    });
  }
  const effectiveInstruction =
    cleanUserInstruction || (images.length > 0 && cleanPrompt !== effectiveQuestionText ? cleanPrompt : '');
  parts.push({
    text: effectiveQuestionText
      ? [
          `QUESTION:\n${effectiveQuestionText}`,
          ocrResult?.diagramDescription ? `DIAGRAM DETAILS:\n${ocrResult.diagramDescription}` : '',
          effectiveInstruction ? `STUDENT INSTRUCTION (Language/Style preference ONLY):\n${effectiveInstruction}` : '',
          'Solve completely and return the JSON with steps, fullSolutionMarkdown, liveBoardLines, and finalAnswer.',
        ]
          .filter(Boolean)
          .join('\n\n')
      : [
          'Carefully read the COMPLETE verbatim question, subjectTag, all numbers/symbols, ALL MCQ options (A, B, C, D), and locate the exact diagramBox [ymin, xmin, ymax, xmax] (0..1000) of any figure in the attached image, then solve it completely and return the JSON.',
          effectiveInstruction ? `STUDENT INSTRUCTION (Language/Style preference ONLY — NOT the question): ${effectiveInstruction}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
  });

  for (const model of getOrderedHealthyModels(PREPARE_SOLUTION_MODELS)) {
    // Gemma models are text-only if images are attached without OCR text
    if (/^gemma-/i.test(model) && images.length > 0 && !effectiveQuestionText) continue;
    const modelParts =
      /^gemma-/i.test(model)
        ? parts.filter((p): p is { text: string } => 'text' in p)
        : parts;
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: modelParts }],
        config: buildModelConfigForSmartboardJson(model, systemText, images.length > 0) as never,
      });
      const rawText = (resp.text || '').trim();
      if (!rawText) continue;
      const parsed = safeParseSmartboardJson<
        Partial<WhiteboardPreparedSolution> & {
          diagramBox?: unknown;
          diagramCommands?: unknown;
          liveBoardLines?: unknown;
        }
      >(rawText);
      if (!parsed) continue;
      const palette = ['#38bdf8', '#fbbf24', '#f472b6', '#34d399', '#c084fc', '#fb923c'];
      const steps: WhiteboardPremadeStep[] = Array.isArray(parsed.steps)
        ? parsed.steps
            .filter((s) => s && (s.formula || s.explanation))
            .slice(0, 14)
            .map((s, idx) => ({
              stepNumber: Number(s.stepNumber) || idx + 1,
              title: String(s.title || `Step ${idx + 1}`).slice(0, 100),
              formula: String(s.formula || '').slice(0, 420),
              explanation: typeof s.explanation === 'string' ? s.explanation.slice(0, 420) : '',
              color: typeof s.color === 'string' ? s.color : palette[idx % palette.length],
            }))
        : [];

      const extractedQuestion = (
        typeof parsed.extractedQuestion === 'string' && parsed.extractedQuestion.trim()
          ? parsed.extractedQuestion.trim()
          : fallback.extractedQuestion || cleanPrompt
      ).slice(0, 2800);

      const diagramBox =
        ocrResult?.diagramBox ?? (images.length > 0 ? normalizeDiagramBox(parsed.diagramBox) : null);

      return {
        extractedQuestion,
        diagramDescription:
          (typeof parsed.diagramDescription === 'string' ? parsed.diagramDescription.trim() : '') ||
          fallback.diagramDescription,
        diagramBox,
        subjectTag:
          typeof parsed.subjectTag === 'string' && parsed.subjectTag.trim()
            ? parsed.subjectTag.trim().slice(0, 40)
            : fallback.subjectTag,
        highlightedQuestion: (
          typeof parsed.highlightedQuestion === 'string' && parsed.highlightedQuestion.trim()
            ? parsed.highlightedQuestion.trim()
            : fallback.highlightedQuestion || extractedQuestion
        ).slice(0, 2800),
        boardTitle:
          typeof parsed.boardTitle === 'string' && parsed.boardTitle.trim()
            ? parsed.boardTitle.trim().slice(0, 80)
            : fallback.boardTitle,
        needsDiagram: Boolean(
          (typeof parsed.needsDiagram === 'boolean' ? parsed.needsDiagram : fallback.needsDiagram) ||
            diagramBox
        ),
        diagramCommands: images.length > 0 ? [] : parseDiagramCommandsList(parsed.diagramCommands),
        liveBoardLines: parseLiveBoardLinesList(parsed.liveBoardLines),
        steps,
        fullExplanationIntro:
          typeof parsed.fullExplanationIntro === 'string' ? parsed.fullExplanationIntro.trim() : '',
        fullSolutionMarkdown:
          typeof parsed.fullSolutionMarkdown === 'string' ? parsed.fullSolutionMarkdown.trim() : '',
        finalAnswer: typeof parsed.finalAnswer === 'string' ? parsed.finalAnswer.trim() : '',
      };
    } catch (err) {
      markSmartboardModelCooldownIfNeeded(model, err);
      console.warn(
        `[WhiteboardPrepareSolution] ${model} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return fallback;
}

/**
 * Automatic REST fallback generator (`POST /api/whiteboard-fallback`):
 * Guarantees the Smartboard NEVER stays blank if all Live API WebSocket models drop or fail!
 */
export async function generateSmartboardFallbackLesson(params: {
  prompt?: string;
  images?: Array<{ data: string; mimeType: string }>;
  studentContext?: WhiteboardStudentContext;
}): Promise<WhiteboardFallbackLesson> {
  const cleanPrompt = String(params.prompt || '').trim();
  const images = (params.images || [])
    .map((img) => sanitizeInlineImage(img))
    .filter((i): i is { data: string; mimeType: string } => Boolean(i))
    .slice(0, 4);
  const ctx = params.studentContext;
  const profileLine = [ctx?.classLabel, ctx?.boardLabel, ctx?.subject, ctx?.chapter]
    .filter(Boolean)
    .join(' • ');

  const isGenericImagePrompt =
    !cleanPrompt ||
    /^(analyze this photo|solve the question shown|please carefully inspect the attached|analyze selected image|analyze \d+ attached images)/i.test(
      cleanPrompt
    );

  const ai = getWhiteboardTextClient();
  const systemText = [
    `You are StudyQuiz AI's Interactive Smartboard Teacher${profileLine ? ` (${profileLine})` : ''}.`,
    'Return ONLY valid JSON (no markdown fence) matching this exact schema:',
    '{',
    '  "extractedQuestion": "Exact verbatim question text (and options A/B/C/D if MCQ) extracted from image/prompt. NEVER say Analyze this photo.",',
    '  "diagramDescription": "Exact description of any diagram/figure in the image (empty string if none).",',
    '  "subjectTag": "Physics | Maths | Chemistry | Biology | Hindi | English | General",',
    '  "boardTitle": "Short title (max 60 chars)",',
    '  "highlightedQuestion": "Exact question text with 2-4 key focus terms wrapped in {{gold:...}}, {{cyan:...}}, {{pink:...}}",',
    '  "needsDiagram": true or false,',
    '  "liveBoardLines": [',
    '    { "id": "line-1", "lineNumber": 1, "kind": "text" | "equation" | "note" | "conclusion", "text": "Natural notebook line under Answer :", "speakKeywords": ["key1", "key2"], "highlightStyle": "none" | "underline" | "circle", "highlightColor": "#fbbf24" }',
    '  ],',
    '  "steps": [',
    '    { "stepNumber": 1, "title": "Step heading", "formula": "Math/equation using \\\\frac{a}{b}, x^2, \\\\sqrt{...}, ×", "explanation": "Clear 1-2 line note", "color": "#38bdf8" }',
    '  ],',
    '  "fullExplanationIntro": "Warm 1-2 sentence concept overview",',
    '  "fullSolutionMarkdown": "Complete natural board-exam / AI-chat style written answer with clear headings (e.g. सिद्ध करना है / उपपत्ति / चरण 1..4 / निष्कर्ष / इति सिद्धम् or English equivalents), equations on separate lines, and clear explanation.",',
    '  "finalAnswer": "Crisp final answer with option/units",',
    '  "commands": [',
    '    { "tool": "draw_triangle" | "draw_shape" | "write_text" | "write_board_line" | "highlight_element", "args": { ... } }',
    '  ],',
    '  "narrationText": "Warm natural teacher voice narration in the question language walking smoothly through each line."',
    '}',
    'COMMANDS RULES:',
    '- If needsDiagram is true, include 1-5 clean draw_triangle / draw_shape / write_text commands inside x: 60..740, y: 40..400 using bright colors (#38bdf8, #fbbf24, #f472b6, #34d399).',
    '- Include one write_board_line command per notebook line (id "line-1", "line-2", ...).',
    '- Include at most 1-2 highlight_element commands (style "underline" or "circle", with triggerPhrase matching narrationText) placed AFTER the line they emphasize.',
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
  for (const img of images) {
    parts.push({
      inlineData: {
        data: img.data,
        mimeType: img.mimeType,
      },
    });
  }
  parts.push({
    text: isGenericImagePrompt
      ? 'Carefully extract the exact question and any diagram from the attached image, then generate the full interactive Smartboard lesson JSON with diagram commands, natural notebook liveBoardLines, structured steps, and a complete direct AI-style fullSolutionMarkdown.'
      : cleanPrompt,
  });

  const palette = ['#38bdf8', '#fbbf24', '#f472b6', '#34d399', '#c084fc', '#fb923c'];

  for (const model of getOrderedHealthyModels(PREPARE_SOLUTION_MODELS)) {
    if (/^gemma-/i.test(model) && images.length > 0) continue;
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: buildModelConfigForSmartboardJson(model, systemText, images.length > 0) as never,
      });
      const rawText = (resp.text || '').trim();
      if (!rawText) continue;
      const parsed = safeParseSmartboardJson<
        Partial<WhiteboardFallbackLesson> & {
          commands?: Array<{ tool?: string; type?: string; args?: Record<string, unknown> }>;
          liveBoardLines?: unknown;
        }
      >(rawText);
      if (!parsed) continue;

      const steps: WhiteboardPremadeStep[] = Array.isArray(parsed.steps)
        ? parsed.steps
            .filter((s) => s && (s.formula || s.explanation))
            .slice(0, 14)
            .map((s, idx) => ({
              stepNumber: Number(s.stepNumber) || idx + 1,
              title: String(s.title || `Step ${idx + 1}`).slice(0, 100),
              formula: String(s.formula || '').slice(0, 420),
              explanation: typeof s.explanation === 'string' ? s.explanation.slice(0, 420) : '',
              color: typeof s.color === 'string' ? s.color : palette[idx % palette.length],
            }))
        : [];

      const liveBoardLines = parseLiveBoardLinesList(parsed.liveBoardLines);

      const commands: WhiteboardDrawCommand[] = [];
      if (Array.isArray(parsed.commands)) {
        for (const rawCmd of parsed.commands.slice(0, 36)) {
          if (!rawCmd || typeof rawCmd !== 'object') continue;
          const cmdObj = rawCmd as unknown as Record<string, unknown>;
          const toolName = String(cmdObj.tool || cmdObj.type || '');
          const toolArgs =
            cmdObj.args && typeof cmdObj.args === 'object'
              ? (cmdObj.args as Record<string, unknown>)
              : cmdObj;
          const normalized = normalizeToolCallToDrawCommand(toolName, toolArgs);
          if (normalized && normalized.type !== 'clear_board') {
            commands.push(normalized);
          }
        }
      }

      // Guarantee natural notebook lines exist on the Live Solution board
      const hasLineCmds = commands.some(
        (c) => c.type === 'write_board_line' || c.type === 'write_formula_step'
      );
      if (!hasLineCmds) {
        if (liveBoardLines.length > 0) {
          for (const line of liveBoardLines) {
            commands.push({
              type: 'write_board_line',
              id: line.id,
              lineNumber: line.lineNumber,
              kind: line.kind,
              text: line.text,
              color: line.color,
              speakKeywords: line.speakKeywords,
            });
            if (line.highlightStyle && line.highlightStyle !== 'none') {
              commands.push({
                type: 'highlight_element',
                id: `hl-${line.id}`,
                targetId: line.id,
                style: line.highlightStyle,
                color: line.highlightColor || (line.kind === 'conclusion' ? '#34d399' : '#fbbf24'),
                triggerPhrase: line.speakKeywords?.[0] || line.text.slice(0, 40),
              });
            }
          }
        } else if (steps.length > 0) {
          let lineCounter = 1;
          for (const st of steps) {
            if (st.explanation) {
              commands.push({
                type: 'write_board_line',
                id: `line-${lineCounter}`,
                lineNumber: lineCounter,
                kind: 'text',
                text: st.explanation,
              });
              lineCounter += 1;
            }
            if (st.formula) {
              commands.push({
                type: 'write_board_line',
                id: `line-${lineCounter}`,
                lineNumber: lineCounter,
                kind: 'equation',
                text: st.formula,
                color: st.color,
              });
              lineCounter += 1;
            }
          }
        }
      }

      const extractedQuestion =
        typeof parsed.extractedQuestion === 'string' && parsed.extractedQuestion.trim()
          ? parsed.extractedQuestion.trim()
          : typeof parsed.highlightedQuestion === 'string' && parsed.highlightedQuestion.trim()
            ? parsed.highlightedQuestion.trim()
            : cleanPrompt || 'Question from image';

      const diagramBox = images.length > 0 ? normalizeDiagramBox(parsed.diagramBox) : null;

      return {
        extractedQuestion,
        diagramDescription:
          typeof parsed.diagramDescription === 'string' ? parsed.diagramDescription.trim() : '',
        diagramBox,
        subjectTag:
          typeof parsed.subjectTag === 'string' && parsed.subjectTag.trim()
            ? parsed.subjectTag.trim().slice(0, 40)
            : ctx?.subject || '',
        highlightedQuestion:
          typeof parsed.highlightedQuestion === 'string' && parsed.highlightedQuestion.trim()
            ? parsed.highlightedQuestion.trim()
            : extractedQuestion,
        boardTitle:
          typeof parsed.boardTitle === 'string' && parsed.boardTitle.trim()
            ? parsed.boardTitle.trim().slice(0, 80)
            : extractedQuestion.slice(0, 72),
        needsDiagram: Boolean(parsed.needsDiagram || diagramBox),
        liveBoardLines,
        steps,
        fullExplanationIntro:
          typeof parsed.fullExplanationIntro === 'string' ? parsed.fullExplanationIntro.trim() : '',
        fullSolutionMarkdown:
          typeof parsed.fullSolutionMarkdown === 'string' ? parsed.fullSolutionMarkdown.trim() : '',
        finalAnswer: typeof parsed.finalAnswer === 'string' ? parsed.finalAnswer.trim() : '',
        commands:
          images.length > 0
            ? commands.filter(
                (c) =>
                  c.type !== 'draw_triangle' &&
                  c.type !== 'draw_shape' &&
                  c.type !== 'write_text'
              )
            : commands,
        narrationText:
          typeof parsed.narrationText === 'string' && parsed.narrationText.trim()
            ? parsed.narrationText.trim()
            : [parsed.fullExplanationIntro, ...steps.map((s) => `${s.title}. ${s.explanation || ''}`)]
                .filter(Boolean)
                .join(' '),
      };
    } catch (err) {
      console.warn(
        `[WhiteboardFallbackLesson] ${model} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  throw new Error('Could not generate Smartboard fallback lesson right now.');
}

interface ClientWhiteboardPacket {
  type?: 'config' | 'prompt' | 'audio' | 'image' | 'end_turn';
  text?: string;
  userInstruction?: string;
  audio?: string; // base64 16kHz PCM16 mono
  image?: string; // base64 JPEG
  imageBase64?: string;
  mimeType?: string;
  images?: Array<{ data: string; mimeType: string }>;
  extractedQuestion?: string;
  diagramDescription?: string;
  diagramBox?: [number, number, number, number] | null;
  hasPhotoDiagram?: boolean;
  plannedLines?: Array<{
    id?: string;
    lineNumber?: number;
    kind?: WhiteboardLineKind;
    text: string;
  }>;
  finalAnswer?: string;
  isContinuation?: boolean;
  studentContext?: WhiteboardStudentContext;
  voiceName?: string;
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket races
    }
  }
}

export function attachWhiteboardLiveTutorWebSocket(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024 * 1024,
  });

  let activeSessions = 0;

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws/whiteboard-tutor') {
      return;
    }
    if (activeSessions >= MAX_CONCURRENT_WHITEBOARD_SESSIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs) => {
    activeSessions += 1;
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let sessionPromise: Promise<{
      session: Awaited<ReturnType<GoogleGenAI['live']['connect']>>;
      model: string;
    }> | null = null;
    let closed = false;
    let lastActivityMs = Date.now();
    let activeModel = '';
    let sessionHasPhotoDiagram = false;
    let sessionQuestionText = '';
    let repeatDoubtCount = 0;

    const touch = () => {
      lastActivityMs = Date.now();
    };

    const closeAll = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepaliveTimer);
      activeSessions = Math.max(0, activeSessions - 1);
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
      if (clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.close();
        } catch {
          // ignore
        }
      }
    };

    const keepaliveTimer = setInterval(() => {
      if (closed) return;
      if (Date.now() - lastActivityMs > IDLE_TIMEOUT_MS) {
        safeSend(clientWs, { type: 'status', status: 'idle_timeout' });
        closeAll();
        return;
      }
      try {
        if (clientWs.readyState === clientWs.OPEN) {
          clientWs.ping();
        }
      } catch {
        // ignore
      }
    }, KEEPALIVE_INTERVAL_MS);
    keepaliveTimer.unref?.();

    const handleLiveMessage = (message: LiveServerMessage) => {
      if (closed) return;
      touch();

      // 1. Handle interactive drawing tool calls immediately WITHOUT SILENT scheduling so Gemini 4 Live continues speaking and drawing all steps smoothly!
      const functionCalls = message.toolCall?.functionCalls;
      if (Array.isArray(functionCalls) && functionCalls.length > 0) {
        const functionResponses: Array<{
          id?: string;
          name: string;
          response: Record<string, unknown>;
        }> = [];

        for (const fc of functionCalls) {
          const name = String(fc.name || '');
          const args =
            fc.args && typeof fc.args === 'object' ? (fc.args as Record<string, unknown>) : {};
          const cmd = normalizeToolCallToDrawCommand(name, args);
          if (cmd) {
            // Never allow synthetic SVG diagram lines when a real cropped photo diagram is already displayed!
            const isSyntheticDiagramCmd =
              cmd.type === 'draw_triangle' || cmd.type === 'draw_shape' || cmd.type === 'write_text';
            if (sessionHasPhotoDiagram && isSyntheticDiagramCmd) {
              functionResponses.push({
                id: fc.id,
                name,
                response: { ok: true, note: 'Photo diagram is already displayed directly on the board.' },
              });
            } else {
              safeSend(clientWs, { type: 'draw_command', command: cmd });
              functionResponses.push({
                id: fc.id,
                name,
                response: { ok: true, drawn: cmd.type },
              });
            }
          } else {
            functionResponses.push({
              id: fc.id,
              name,
              response: { ok: false, error: 'Unsupported drawing tool' },
            });
          }
        }

        if (liveSession && functionResponses.length > 0) {
          try {
            liveSession.sendToolResponse({ functionResponses });
          } catch (err) {
            console.warn('[WhiteboardLiveTutor] sendToolResponse error:', err);
          }
        }
      }

      const sc = message.serverContent;
      if (!sc) return;

      if (sc.interrupted) {
        safeSend(clientWs, { type: 'interrupted' });
      }

      if (sc.inputTranscription?.text) {
        safeSend(clientWs, {
          type: 'transcript',
          role: 'user',
          text: sc.inputTranscription.text,
        });
      }

      if (sc.outputTranscription?.text) {
        safeSend(clientWs, {
          type: 'transcript',
          role: 'assistant',
          text: sc.outputTranscription.text,
        });
      }

      const parts = sc.modelTurn?.parts || [];
      for (const part of parts) {
        if ((part as { thought?: boolean }).thought) {
          continue;
        }
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/')) {
          safeSend(clientWs, {
            type: 'audio',
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType,
          });
        } else if (typeof part.text === 'string' && part.text.trim()) {
          safeSend(clientWs, {
            type: 'transcript',
            role: 'assistant',
            text: part.text,
          });
        }
      }

      if (sc.turnComplete) {
        safeSend(clientWs, {
          type: 'turn_complete',
          interactionStatus: (sc as { interactionStatus?: string }).interactionStatus,
        });
      }
    };

    const connectWithFallback = async (opts?: {
      studentContext?: WhiteboardStudentContext;
      voiceName?: string;
    }): Promise<{
      session: Awaited<ReturnType<GoogleGenAI['live']['connect']>>;
      model: string;
    }> => {
      const ai = getWhiteboardLiveClient();
      const chosenVoice =
        opts?.voiceName && ALLOWED_VOICES.has(opts.voiceName) ? opts.voiceName : 'Puck';
      const systemInstruction = buildWhiteboardTutorSystemInstruction(opts?.studentContext);

      let lastErr: unknown = null;
      let lastFailureMeta: { model: string; code?: number; reason: string } | null = null;

      for (const modelName of WHITEBOARD_LIVE_MODELS) {
        if (closed) throw new Error('Client disconnected');
        try {
          safeSend(clientWs, {
            type: 'status',
            status: 'connecting',
            model: modelName,
          });

          // Wait for setupComplete handshake before accepting this model!
          // If Gemini rejects config or closes asynchronously right after open, fall back cleanly to the next model.
          const session = await new Promise<Awaited<ReturnType<GoogleGenAI['live']['connect']>>>(
            (resolve, reject) => {
              let settled = false;
              let setupCompleteSeen = false;
              let sessionRef: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
              let fallbackOpenTimer: ReturnType<typeof setTimeout> | null = null;

              const cleanupTimers = () => {
                clearTimeout(handshakeTimer);
                if (fallbackOpenTimer) {
                  clearTimeout(fallbackOpenTimer);
                  fallbackOpenTimer = null;
                }
              };

              const failEarly = (reason: string, code?: number) => {
                if (settled) return;
                settled = true;
                cleanupTimers();
                lastFailureMeta = { model: modelName, code, reason };
                try {
                  sessionRef?.close();
                } catch {
                  // ignore
                }
                const err = new Error(reason) as Error & { code?: number; model?: string };
                err.code = code;
                err.model = modelName;
                reject(err);
              };

              const acceptHealthy = () => {
                if (settled || !sessionRef) return;
                settled = true;
                cleanupTimers();
                resolve(sessionRef);
              };

              const handshakeTimer = setTimeout(() => {
                const msg = `Live setupComplete timeout (${SETUP_HANDSHAKE_TIMEOUT_MS}ms)`;
                console.warn(`[WhiteboardLiveTutor] ${modelName}: ${msg}`);
                failEarly(msg, 408);
              }, SETUP_HANDSHAKE_TIMEOUT_MS);

              // Strictly clean & minimal Live API setup config — NO thinkingConfig / thinkingLevel (prevents 1007)
              const liveConnectConfig = {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: chosenVoice },
                  },
                },
                systemInstruction: { parts: [{ text: systemInstruction }] },
                tools: [{ functionDeclarations: WHITEBOARD_TOOL_DECLARATIONS }],
              };

              ai.live
                .connect({
                  model: modelName,
                  config: liveConnectConfig,
                  callbacks: {
                    onmessage: (message: LiveServerMessage) => {
                      if (!settled && (message as { setupComplete?: unknown }).setupComplete) {
                        setupCompleteSeen = true;
                        acceptHealthy();
                        return;
                      }
                      if (settled) {
                        handleLiveMessage(message);
                      }
                    },
                    onerror: (err) => {
                      const errObj = err as { message?: string; code?: number; error?: { message?: string } };
                      const msgText =
                        errObj?.message ||
                        errObj?.error?.message ||
                        'Live whiteboard connection interrupted.';
                      const errCode = typeof errObj?.code === 'number' ? errObj.code : undefined;
                      console.error(
                        `[WhiteboardLiveTutor] Live WS error (model=${modelName}, code=${errCode ?? 'none'}, settled=${settled}): ${msgText}`
                      );
                      if (!settled) {
                        failEarly(msgText, errCode);
                      } else if (!closed) {
                        safeSend(clientWs, {
                          type: 'live_error',
                          model: modelName,
                          code: errCode ?? null,
                          reason: msgText,
                        });
                        safeSend(clientWs, {
                          type: 'error',
                          fallbackSuggested: true,
                          model: modelName,
                          code: errCode ?? null,
                          message: msgText,
                        });
                      }
                    },
                    onclose: (ev) => {
                      const closeEv = ev as { code?: number; reason?: string };
                      const closeCode = typeof closeEv?.code === 'number' ? closeEv.code : undefined;
                      const closeReason = String(closeEv?.reason || '').trim();
                      const formattedReason =
                        closeReason || (closeCode ? `WebSocket closed (${closeCode})` : 'WebSocket closed');
                      console.warn(
                        `[WhiteboardLiveTutor] Live WS closed (model=${modelName}, code=${closeCode ?? 'none'}, reason=${closeReason || 'none'}, settled=${settled})`
                      );
                      if (!settled) {
                        failEarly(formattedReason, closeCode);
                      } else if (!closed) {
                        if (closeCode && closeCode !== 1000) {
                          safeSend(clientWs, {
                            type: 'live_error',
                            model: modelName,
                            code: closeCode,
                            reason: formattedReason,
                          });
                        }
                        safeSend(clientWs, {
                          type: 'closed',
                          model: modelName,
                          code: closeCode ?? null,
                          reason: formattedReason,
                        });
                      }
                    },
                  },
                })
                .then((s) => {
                  if (settled) {
                    try {
                      s.close();
                    } catch {
                      // ignore
                    }
                    return;
                  }
                  sessionRef = s;
                  if (setupCompleteSeen) {
                    acceptHealthy();
                    return;
                  }
                  // Safety net: if SDK resolved cleanly and did not close within 1100ms, treat handshake ready
                  fallbackOpenTimer = setTimeout(() => {
                    acceptHealthy();
                  }, 1100);
                })
                .catch((err) => {
                  const errMsg = err instanceof Error ? err.message : String(err);
                  console.error(`[WhiteboardLiveTutor] ai.live.connect rejected on ${modelName}: ${errMsg}`);
                  failEarly(errMsg);
                });
            }
          );

          liveSession = session;
          activeModel = modelName;
          if (!closed) {
            safeSend(clientWs, {
              type: 'ready',
              model: modelName,
              voice: chosenVoice,
            });
          }
          return { session, model: modelName };
        } catch (err) {
          lastErr = err;
          const errObj = err as { code?: number; message?: string };
          const reason = errObj?.message || String(err);
          const code = typeof errObj?.code === 'number' ? errObj.code : undefined;
          lastFailureMeta = { model: modelName, code, reason };
          console.warn(
            `[WhiteboardLiveTutor] Model ${modelName} handshake failed (code=${code ?? 'none'}, reason=${reason}), trying next fallback...`
          );
          if (!closed) {
            safeSend(clientWs, {
              type: 'live_error',
              model: modelName,
              code: code ?? null,
              reason,
            });
          }
        }
      }

      if (!closed && lastFailureMeta) {
        safeSend(clientWs, {
          type: 'live_error',
          model: lastFailureMeta.model,
          code: lastFailureMeta.code ?? null,
          reason: lastFailureMeta.reason,
        });
      }

      throw lastErr instanceof Error
        ? lastErr
        : new Error('All Gemini Live Whiteboard models are currently unavailable.');
    };

    const ensureSession = (opts?: {
      studentContext?: WhiteboardStudentContext;
      voiceName?: string;
    }) => {
      if (sessionPromise) return sessionPromise;
      sessionPromise = connectWithFallback(opts).catch((err) => {
        sessionPromise = null;
        throw err;
      });
      return sessionPromise;
    };

    clientWs.on('pong', touch);

    clientWs.on('message', async (raw) => {
      if (closed) return;
      touch();
      let packet: ClientWhiteboardPacket;
      try {
        packet = JSON.parse(raw.toString()) as ClientWhiteboardPacket;
      } catch {
        return;
      }

      try {
        if (packet.type === 'config') {
          await ensureSession({
            studentContext: packet.studentContext,
            voiceName: packet.voiceName,
          });
          return;
        }

        const { session } = await ensureSession({
          studentContext: packet.studentContext,
          voiceName: packet.voiceName,
        });

        if (packet.type === 'audio' && packet.audio) {
          session.sendRealtimeInput({
            audio: {
              data: packet.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (packet.type === 'image' && packet.image) {
          const cleanSingle = sanitizeInlineImage({
            data: packet.image,
            mimeType: packet.mimeType || 'image/jpeg',
          });
          if (cleanSingle) {
            session.sendRealtimeInput({
              video: {
                data: cleanSingle.data,
                mimeType: cleanSingle.mimeType,
              },
            });
          }
        } else if (packet.type === 'prompt') {
          const text = String(packet.text || '').trim();
          const explicitInstruction = String(packet.userInstruction || '').trim();
          const rawImgs = Array.isArray(packet.images) ? packet.images.slice(0, 4) : [];
          if (rawImgs.length === 0 && typeof packet.imageBase64 === 'string' && packet.imageBase64.trim()) {
            rawImgs.push({
              data: packet.imageBase64,
              mimeType: packet.mimeType || 'image/jpeg',
            });
          }
          const cleanImgs = rawImgs
            .map((img) => sanitizeInlineImage(img))
            .filter((i): i is { data: string; mimeType: string } => Boolean(i));

          if (cleanImgs.length > 0 || packet.hasPhotoDiagram) {
            sessionHasPhotoDiagram = true;
          }

          let extractedQ = String(packet.extractedQuestion || '').trim();
          let diagramDesc = String(packet.diagramDescription || '').trim();
          let diagramBox = normalizeDiagramBox(packet.diagramBox);

          // Ensure extractedQ never holds a pure language/style directive when an image is attached
          if (
            cleanImgs.length > 0 &&
            explicitInstruction &&
            extractedQ.toLowerCase() === explicitInstruction.toLowerCase()
          ) {
            extractedQ = '';
          }

          // Vision-First Bridge: if client didn't already supply extractedQuestion/diagramBox, extract them right now via extractQuestionsViaLiveVision
          if (cleanImgs.length > 0 && !extractedQ && !packet.isContinuation) {
            const inspected = await inspectImageForLivePrompt(
              cleanImgs,
              explicitInstruction || text
            ).catch(() => null);
            if (inspected && !closed) {
              extractedQ = inspected.extractedQuestion;
              diagramDesc = inspected.diagramDescription;
              diagramBox = inspected.diagramBox;
              safeSend(clientWs, {
                type: 'draw_command',
                command: {
                  type: 'set_question_text',
                  questionText: inspected.extractedQuestion,
                  subjectTag: inspected.subjectTag || undefined,
                  diagramBox: inspected.diagramBox,
                },
              });
            }
          }

          if (closed) return;

          // Stream sanitized image frame(s) to Live session (skip on continuation turns)
          if (cleanImgs.length > 0 && !packet.isContinuation) {
            try {
              session.sendRealtimeInput({
                video: {
                  data: cleanImgs[0].data,
                  mimeType: cleanImgs[0].mimeType,
                },
              });
              await new Promise((r) => setTimeout(r, 150));
            } catch (frameErr) {
              console.warn('[WhiteboardLiveTutor] sendRealtimeInput video warning:', frameErr);
            }
          }

          if (closed) return;

          const plannedLines = Array.isArray(packet.plannedLines)
            ? packet.plannedLines.filter((l) => l && typeof l.text === 'string' && l.text.trim())
            : [];
          const finalAns = String(packet.finalAnswer || '').trim();

          if (extractedQ && !packet.isContinuation) {
            sessionQuestionText = extractedQ;
          } else if (text && cleanImgs.length === 0 && !sessionQuestionText && !packet.isContinuation) {
            sessionQuestionText = text;
          } else if (text && !packet.isContinuation && isRepeatConfusionSignal(text)) {
            repeatDoubtCount += 1;
          }

          const resolvedInstruction =
            explicitInstruction ||
            (cleanImgs.length > 0 && text && text.toLowerCase() !== extractedQ.toLowerCase() ? text : '');

          const adaptiveMode = detectStudentDepthMode(
            extractedQ || sessionQuestionText || (cleanImgs.length === 0 ? text : ''),
            resolvedInstruction || text,
            repeatDoubtCount
          );
          const adaptivePedagogyBlock = buildAdaptivePedagogyInstruction(adaptiveMode);

          const promptSections: string[] = [adaptivePedagogyBlock];
          if (packet.isContinuation) {
            promptSections.push(
              text ||
                'Continue solving smoothly from the next line. Call write_board_line one line at a time for each remaining step through the Final Answer while speaking clearly.'
            );
          } else {
            if (extractedQ) {
              promptSections.push(`EXACT COMPLETE QUESTION:\n${extractedQ}`);
            } else if (cleanImgs.length > 0) {
              promptSections.push(
                'READ THE EXACT QUESTION DIRECTLY FROM THE ATTACHED IMAGE (call set_question_text FIRST with the verbatim question & subject_tag — NEVER invent any other question!).'
              );
            } else if (text) {
              promptSections.push(`STUDENT QUESTION:\n${text}`);
            }
            if (diagramDesc) {
              promptSections.push(
                `DIAGRAM ALREADY DISPLAYED ON THE BOARD FROM STUDENT'S PHOTO:\n${diagramDesc}\n(Do NOT call draw_shape/draw_triangle/write_text — refer directly to the figure already visible on the board!)`
              );
            } else if (sessionHasPhotoDiagram) {
              promptSections.push(
                'NOTE: The student photo diagram is already displayed directly on the board. Do NOT call draw_shape/draw_triangle/write_text.'
              );
            }
            if (resolvedInstruction) {
              promptSections.push(
                `STUDENT INSTRUCTION (Language / Teaching Style ONLY — NOT the question): ${resolvedInstruction}`
              );
            }
          }

          if (plannedLines.length > 0) {
            const blueprintText = plannedLines
              .map(
                (l, i) =>
                  `${l.lineNumber ?? i + 1}. [${l.kind || 'text'}] ${l.text.trim()}`
              )
              .join('\n');
            promptSections.push(
              `VERIFIED STEP-BY-STEP SOLUTION BLUEPRINT TO TEACH & WRITE ONE LINE AT A TIME VIA write_board_line (do NOT dump all lines in one call — emit each line individually as you speak it through the Final Answer):\n${blueprintText}${
                finalAns ? `\nFINAL ANSWER: ${finalAns}` : ''
              }`
            );
          }

          if (promptSections.length > 1) {
            promptSections.push(
              'TEACHING RULES:\n' +
                '1. Start solving IMMEDIATELY! Call write_board_line ONE ATOMIC LINE AT A TIME (never dump full ANSWER: in a single call) progressively through the Final Answer while speaking warmly and continuously.\n' +
                '2. NEVER stop after just introducing the topic — ALWAYS finish writing and explaining the complete derivation and Final Answer in one smooth lesson.\n' +
                '3. Emit AT LEAST 3-5 progressive marks naturally during speech: use highlight_question_part ("Upar question mein dekho..."), highlight_element ("Yahan dhyan do...", "Is step par...") with style "circle" or "underline", and draw_arrow ("Is jagah se yahan dekho...") right as you speak about each key term.\n' +
                '4. On follow-up/barge-in doubts, NEVER call clear_board — keep previous steps visible and circle/point to the exact step being clarified.'
            );
          }

          const finalPrompt =
            promptSections.join('\n\n') ||
            (cleanImgs.length > 0
              ? 'Read the question in the attached image, call set_question_text first, and solve it step-by-step using atomic write_board_line calls on the Live Solution board.'
              : '');

          if (finalPrompt) {
            session.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: finalPrompt }] }],
              turnComplete: true,
            });
          }
        } else if (packet.type === 'end_turn') {
          session.sendRealtimeInput({ audioStreamEnd: true });
        }
      } catch (err) {
        safeSend(clientWs, {
          type: 'error',
          fallbackSuggested: true,
          model: activeModel || undefined,
          message:
            err instanceof Error
              ? err.message
              : 'Could not reach the Live Whiteboard Tutor right now.',
        });
      }
    });

    clientWs.on('close', closeAll);
    clientWs.on('error', closeAll);
  });

  return wss;
}
