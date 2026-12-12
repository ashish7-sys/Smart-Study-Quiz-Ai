import type http from 'node:http';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  WhiteboardDrawCommand,
  WhiteboardPremadeStep,
  WhiteboardPreparedSolution,
  WhiteboardStudentContext,
} from '../src/types/whiteboardTutor.ts';

export const WHITEBOARD_LIVE_MODELS = [
  'models/gemini-4-live',
  'models/gemini-3.8-live',
  'models/gemini-3.8-live-extended-thinking',
  'models/gemini-3.1-flash-live-preview',
] as const;

const MAX_CONCURRENT_WHITEBOARD_SESSIONS = 16;
const IDLE_TIMEOUT_MS = 4 * 60 * 1000;
const KEEPALIVE_INTERVAL_MS = 25_000;
const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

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
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveClient;
}

const WHITEBOARD_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'clear_board',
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
    description:
      'Draws a crisp labeled triangle with progressive pen animation on the 800x500 whiteboard coordinate system (x: 0..800, y: 0..500).',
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
    description:
      'Draws geometric shapes, vectors, rays, curves, circles, rectangles, coordinate axes, or polygons on the 800x500 whiteboard.',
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
        dashed: { type: Type.BOOLEAN, description: 'Draw dashed stroke if true.' },
      },
      required: ['shape', 'x1', 'y1'],
    },
  },
  {
    name: 'write_text',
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
        bold: { type: Type.BOOLEAN },
        underline: { type: Type.BOOLEAN },
      },
      required: ['x', 'y', 'text'],
    },
  },
  {
    name: 'write_formula_step',
    description:
      'Adds a color-coded numbered mathematical or conceptual step to the synchronized Step-by-Step Solution board panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        stepNumber: { type: Type.NUMBER, description: 'Step index starting from 1.' },
        title: { type: Type.STRING, description: 'Short step heading e.g. Given Values / Apply Pythagoras' },
        formula: { type: Type.STRING, description: 'Key equation, reaction, or rule e.g. AC² = AB² + BC² = 3² + 4² = 25' },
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
    description:
      'Draws a glowing neon highlight callout around an important part of the board or previously drawn element.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        targetId: { type: Type.STRING, description: 'Optional id of previously drawn element.' },
        x: { type: Type.NUMBER },
        y: { type: Type.NUMBER },
        width: { type: Type.NUMBER },
        height: { type: Type.NUMBER },
        color: { type: Type.STRING, description: 'Bright glow color like #fbbf24 or #f472b6.' },
        label: { type: Type.STRING, description: 'Optional callout note like Final Answer!' },
      },
    },
  },
];

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeToolCallToDrawCommand(
  name: string,
  args: Record<string, unknown>
): WhiteboardDrawCommand | null {
  switch (name) {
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
        dashed: Boolean(args.dashed),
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
        bold: Boolean(args.bold),
        underline: Boolean(args.underline),
      };
    case 'write_formula_step':
      return {
        type: 'write_formula_step',
        id: typeof args.id === 'string' ? args.id : undefined,
        stepNumber: Math.max(1, Math.min(20, Math.round(Number(args.stepNumber) || 1))),
        title: typeof args.title === 'string' ? args.title.slice(0, 100) : undefined,
        formula: String(args.formula || '').slice(0, 260),
        explanation:
          typeof args.explanation === 'string' ? args.explanation.slice(0, 260) : undefined,
        color: typeof args.color === 'string' ? args.color : '#38bdf8',
      };
    case 'highlight_element':
      return {
        type: 'highlight_element',
        id: typeof args.id === 'string' ? args.id : undefined,
        targetId: typeof args.targetId === 'string' ? args.targetId : undefined,
        x: args.x !== undefined ? clamp(args.x, 0, 780, 100) : undefined,
        y: args.y !== undefined ? clamp(args.y, 0, 480, 100) : undefined,
        width: args.width !== undefined ? clamp(args.width, 20, 760, 180) : undefined,
        height: args.height !== undefined ? clamp(args.height, 20, 460, 80) : undefined,
        color: typeof args.color === 'string' ? args.color : '#fbbf24',
        label: typeof args.label === 'string' ? args.label.slice(0, 80) : undefined,
      };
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
    `You are an elite Indian classroom smartboard teacher for StudyQuiz AI teaching ${name}${profileLine ? ` (${profileLine})` : ''}.`,
    'YOUR CLASSROOM BOARD STYLE: Teach exactly like a beloved school/coaching teacher writing smoothly on a dark smartboard in one unbroken flow!',
    'CRITICAL CLASSROOM STRUCTURE & ANTI-GLITCH RULES:',
    '1. NEVER call clear_board in the middle of solving a question! When going from Step 1 to Step 2 to Step 3, NEVER erase the question, diagram, or earlier steps — build the entire solution continuously in ONE smooth classroom sequence.',
    '2. The student’s question is already pinned cleanly at the top of the board. If the problem needs a geometric figure, ray diagram, circuit, FBD, graph, or biological sketch, draw it ONCE cleanly in the diagram canvas using draw_triangle / draw_shape / write_text (inside x: 60..740, y: 50..450) and keep it visible while you solve.',
    '3. For pure algebra / matrices / determinants / equations / numerical calculations where no picture is needed, skip drawing random boxes and write crisp, step-by-step derivations directly using write_formula_step (stepNumber 1, 2, 3, ...).',
    '4. PROPER SCHOOL MATH NOTATION (MANDATORY):',
    '   - Always format fractions using \\frac{numerator}{denominator} (e.g. \\frac{3}{4} = \\frac{x}{12} ⇒ 3 = \\frac{x}{12} × 4) so the board renders a real vertical fraction with a horizontal bar!',
    '   - Always write powers using x^2, 3^2, 10^{-5} so the board renders proper raised superscripts (3²)!',
    '   - Always write roots using \\sqrt{25}, determinants using \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}, and multiplication using × (never raw *).',
    '   - Use vibrant multi-color focus tags like {{gold:...}}, {{cyan:...}}, {{pink:...}}, {{green:...}} inside formulas/explanations to highlight the exact term the student must pay attention to.',
    '5. DARK BOARD COLORS: Board background is deep dark purple/navy (#0c0826). NEVER use black or dark ink! Use bright neon colors: #38bdf8 (cyan), #f472b6 (pink), #fbbf24 (gold), #34d399 (emerald), #c084fc (violet), #ffffff (white).',
    '6. LANGUAGE: Match the student’s language seamlessly (Hindi/Hinglish with exact English technical terms for Class 10 BSEB or Hindi prompts; clear bilingual Hindi+English for JEE/Adv).',
    '7. Speak warmly in natural, clear teacher sentences synchronized with each step you write. Never restart your greeting mid-explanation.',
  ].join('\n');
}

const PREPARE_SOLUTION_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

export async function prepareWhiteboardSolution(params: {
  prompt: string;
  images?: Array<{ data: string; mimeType: string }>;
  studentContext?: WhiteboardStudentContext;
}): Promise<WhiteboardPreparedSolution> {
  const cleanPrompt = String(params.prompt || '').trim();
  const images = (params.images || []).filter((i) => i?.data).slice(0, 4);
  const ctx = params.studentContext;
  const profileLine = [ctx?.classLabel, ctx?.boardLabel, ctx?.subject, ctx?.chapter]
    .filter(Boolean)
    .join(' • ');

  const fallback: WhiteboardPreparedSolution = {
    highlightedQuestion: cleanPrompt || 'Attached Question',
    boardTitle: (cleanPrompt || 'Step-by-Step Solution').slice(0, 72),
    needsDiagram: /\b(triangle|circle|lens|mirror|ray|circuit|graph|vector|angle|prism|force|fbd|pythagoras|geometry|diagram)\b/i.test(
      cleanPrompt
    ),
    steps: [],
    fullExplanationIntro: '',
    fullSolutionMarkdown: '',
    finalAnswer: '',
  };

  if (!cleanPrompt && images.length === 0) return fallback;

  const ai = getWhiteboardLiveClient();
  const systemText = [
    `You are preparing a pre-made school classroom board solution for StudyQuiz AI${profileLine ? ` (${profileLine})` : ''}.`,
    'Return ONLY valid JSON matching this exact shape (no markdown code fence):',
    '{',
    '  "boardTitle": "Short topic title (max 60 chars)",',
    '  "highlightedQuestion": "Rewrite the exact question cleanly, wrapping the key focus terms/numbers/targets in {{gold:...}}, {{cyan:...}}, {{pink:...}}, or {{green:...}} so students instantly see what to focus on. If image-only, transcribe the exact question from the image.",',
    '  "needsDiagram": true or false,',
    '  "steps": [',
    '    { "stepNumber": 1, "title": "Short step label", "formula": "Exact algebraic/math equation line using \\\\frac{a}{b} for fractions, x^2 for powers, \\\\sqrt{...} for roots, \\\\begin{vmatrix}...\\\\end{vmatrix} for determinants, × for multiply", "explanation": "Clear 1-2 line teacher explanation of why we do this step", "color": "#38bdf8" }',
    '  ],',
    '  "fullExplanationIntro": "Warm 1-2 sentence concept overview before the steps (in student language: Hindi/Hinglish or English)",',
    '  "fullSolutionMarkdown": "Complete textbook-quality written explanation combining concept, every intermediate algebra line (using \\\\frac{a}{b}, powers x^2, roots \\\\sqrt{...}), and final conclusion in clear paragraphs & bullets.",',
    '  "finalAnswer": "Crisp boxed final answer with proper fractions/powers/units"',
    '}',
    'RULES: NEVER write raw slash fractions like 3/4 when \\\\frac{3}{4} can be used. Show EVERY intermediate algebraic rearrangement clearly (e.g. \\\\frac{3}{4} = \\\\frac{x}{12} ⇒ 3 = \\\\frac{x}{12} × 4). Match student language (Hindi/Hinglish if Hindi prompt or Class 10 BSEB; bilingual Hindi+English if JEE).',
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
  for (const img of images) {
    parts.push({
      inlineData: {
        data: img.data,
        mimeType: img.mimeType || 'image/jpeg',
      },
    });
  }
  parts.push({
    text:
      cleanPrompt ||
      'Read the exact question from the attached image carefully and prepare the complete classroom board solution JSON.',
  });

  for (const model of PREPARE_SOLUTION_MODELS) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: systemText,
          responseMimeType: 'application/json',
          temperature: 0.25,
          maxOutputTokens: 2800,
        },
      });
      const rawText = (resp.text || '').trim();
      if (!rawText) continue;
      const jsonStr = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(jsonStr) as Partial<WhiteboardPreparedSolution>;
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

      return {
        highlightedQuestion:
          typeof parsed.highlightedQuestion === 'string' && parsed.highlightedQuestion.trim()
            ? parsed.highlightedQuestion.trim()
            : fallback.highlightedQuestion,
        boardTitle:
          typeof parsed.boardTitle === 'string' && parsed.boardTitle.trim()
            ? parsed.boardTitle.trim().slice(0, 80)
            : fallback.boardTitle,
        needsDiagram:
          typeof parsed.needsDiagram === 'boolean' ? parsed.needsDiagram : fallback.needsDiagram,
        steps,
        fullExplanationIntro:
          typeof parsed.fullExplanationIntro === 'string' ? parsed.fullExplanationIntro.trim() : '',
        fullSolutionMarkdown:
          typeof parsed.fullSolutionMarkdown === 'string' ? parsed.fullSolutionMarkdown.trim() : '',
        finalAnswer: typeof parsed.finalAnswer === 'string' ? parsed.finalAnswer.trim() : '',
      };
    } catch (err) {
      console.warn(
        `[WhiteboardPrepareSolution] ${model} failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return fallback;
}

interface ClientWhiteboardPacket {
  type?: 'config' | 'prompt' | 'audio' | 'image' | 'end_turn';
  text?: string;
  audio?: string; // base64 16kHz PCM16 mono
  image?: string; // base64 JPEG
  mimeType?: string;
  images?: Array<{ data: string; mimeType: string }>;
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

      // 1. Handle interactive drawing tool calls immediately!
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
            safeSend(clientWs, { type: 'draw_command', command: cmd });
            functionResponses.push({
              id: fc.id,
              name,
              response: { ok: true, drawn: cmd.type },
            });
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
        safeSend(clientWs, { type: 'turn_complete' });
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
        opts?.voiceName && ALLOWED_VOICES.has(opts.voiceName) ? opts.voiceName : 'Kore';
      const systemInstruction = buildWhiteboardTutorSystemInstruction(opts?.studentContext);

      let lastErr: unknown = null;

      for (const modelName of WHITEBOARD_LIVE_MODELS) {
        if (closed) throw new Error('Client disconnected');
        try {
          safeSend(clientWs, {
            type: 'status',
            status: 'connecting',
            model: modelName,
          });

          const session = await ai.live.connect({
            model: modelName,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: chosenVoice },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
              tools: [{ functionDeclarations: WHITEBOARD_TOOL_DECLARATIONS }],
            },
            callbacks: {
              onopen: () => {
                if (!closed) {
                  activeModel = modelName;
                  safeSend(clientWs, {
                    type: 'ready',
                    model: modelName,
                    voice: chosenVoice,
                  });
                }
              },
              onmessage: handleLiveMessage,
              onerror: (err) => {
                if (!closed) {
                  safeSend(clientWs, {
                    type: 'error',
                    message:
                      (err as { message?: string })?.message ||
                      'Live whiteboard connection interrupted.',
                  });
                }
              },
              onclose: () => {
                if (!closed) {
                  safeSend(clientWs, { type: 'closed' });
                }
              },
            },
          });

          liveSession = session;
          activeModel = modelName;
          return { session, model: modelName };
        } catch (err) {
          lastErr = err;
          console.warn(
            `[WhiteboardLiveTutor] Model ${modelName} connect failed, trying next fallback:`,
            err instanceof Error ? err.message : String(err)
          );
        }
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
          session.sendRealtimeInput({
            video: {
              data: packet.image,
              mimeType: packet.mimeType || 'image/jpeg',
            },
          });
        } else if (packet.type === 'prompt') {
          const text = String(packet.text || '').trim();
          const imgs = Array.isArray(packet.images) ? packet.images.slice(0, 4) : [];
          for (const img of imgs) {
            if (img?.data) {
              session.sendRealtimeInput({
                video: {
                  data: img.data,
                  mimeType: img.mimeType || 'image/jpeg',
                },
              });
            }
          }
          const finalPrompt =
            text ||
            (imgs.length > 0
              ? 'Please carefully inspect the attached image and explain the problem step-by-step by drawing a colorful diagram and formula steps on the dark whiteboard!'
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
