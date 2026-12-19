import { getActiveApiBaseUrl } from './api';
import { buildSmartboardHeaders, resolveSmartboardBackendHttpUrl } from '../utils/apiBase';
import { getPersonalGeminiKey } from '../utils/userApiKeyStore';
import { directSmartboardAnimate, directSmartboardSolve } from './directUserGemini';
import type {
  WhiteboardInitialImage,
  WhiteboardLineKind,
  WhiteboardLiveBoardLine,
  WhiteboardPreparedSolution,
  WhiteboardStudentContext,
} from '../types/whiteboardTutor';

export interface SmartboardBoardLine {
  id: number;
  type: 'given' | 'formula' | 'calculation' | 'highlight' | 'answer';
  text: string;
  spokenNote: string;
}

export interface SmartboardStep {
  stepNumber: number;
  title: string;
  explanation: string;
  mathExpression?: string;
}

export interface SmartboardSolveResponse {
  questionClean: string;
  subject: string;
  boardLines: SmartboardBoardLine[];
  steps: SmartboardStep[];
  solution: string;
  finalAnswer: string;
  narrationScript: string;
  modelUsed: string;
}

export interface SmartboardAnimateResponse {
  title: string;
  stepCount: number;
  html: string;
  modelUsed: string;
}

export interface FetchSmartboardSolveOptions {
  images?: WhiteboardInitialImage[];
  userInstruction?: string;
  studentContext?: WhiteboardStudentContext;
  isEmbeddedOverlay?: boolean;
}

function getSmartboardApiBase(isEmbeddedOverlay?: boolean): string {
  return resolveSmartboardBackendHttpUrl({
    isEmbeddedOverlay,
    activeApiBase: getActiveApiBaseUrl(),
  }).replace(/\/$/, '');
}

export async function fetchSmartboardSolution(
  question: string,
  language: 'hi' | 'hinglish' | 'en' = 'hinglish',
  signal?: AbortSignal,
  options?: FetchSmartboardSolveOptions
): Promise<SmartboardSolveResponse> {
  const userKey = getPersonalGeminiKey();
  if (userKey) {
    return directSmartboardSolve(
      userKey,
      {
        question,
        language,
        userInstruction: options?.userInstruction,
        images: options?.images,
      },
      signal
    );
  }

  const apiBase = getSmartboardApiBase(options?.isEmbeddedOverlay);
  const firstImg = options?.images?.[0];

  const res = await fetch(`${apiBase}/api/smartboard/solve`, {
    method: 'POST',
    headers: buildSmartboardHeaders(),
    body: JSON.stringify({
      question,
      language,
      userInstruction: options?.userInstruction || undefined,
      images: options?.images && options.images.length > 0 ? options.images : undefined,
      imageBase64: firstImg?.data || undefined,
      imageMimeType: firstImg?.mimeType || undefined,
      studentContext: options?.studentContext || undefined,
    }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as Partial<SmartboardSolveResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data?.error || `Solve failed (${res.status})`);
  }
  return data as SmartboardSolveResponse;
}

export async function fetchSmartboardAnimation(
  question: string,
  stepsSummary?: string,
  signal?: AbortSignal,
  isEmbeddedOverlay?: boolean
): Promise<SmartboardAnimateResponse> {
  const userKey = getPersonalGeminiKey();
  if (userKey) {
    return directSmartboardAnimate(userKey, { question, stepsSummary }, signal);
  }

  const apiBase = getSmartboardApiBase(isEmbeddedOverlay);

  const res = await fetch(`${apiBase}/api/smartboard/animate`, {
    method: 'POST',
    headers: buildSmartboardHeaders(),
    body: JSON.stringify({ question, stepsSummary }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as Partial<SmartboardAnimateResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data?.error || `Animation failed (${res.status})`);
  }
  return data as SmartboardAnimateResponse;
}

function mapBoardLineTypeToKind(type: SmartboardBoardLine['type']): WhiteboardLineKind {
  switch (type) {
    case 'given':
      return 'heading';
    case 'formula':
    case 'calculation':
      return 'equation';
    case 'highlight':
      return 'note';
    case 'answer':
      return 'conclusion';
    default:
      return 'text';
  }
}

function mapBoardLineTypeToColor(type: SmartboardBoardLine['type']): string {
  switch (type) {
    case 'given':
      return '#22d3ee';
    case 'formula':
      return '#facc15';
    case 'calculation':
      return '#f8fafc';
    case 'highlight':
      return '#e879f9';
    case 'answer':
      return '#34d399';
    default:
      return '#38bdf8';
  }
}

const STEP_PALETTE = ['#22d3ee', '#facc15', '#e879f9', '#34d399', '#38bdf8', '#fb923c'];

export function mapSolveResultToPreparedSolution(
  result: SmartboardSolveResponse
): WhiteboardPreparedSolution {
  const liveBoardLines: WhiteboardLiveBoardLine[] = (result.boardLines || []).map((line, idx) => ({
    id: `line-${line.id || idx + 1}`,
    lineNumber: idx + 1,
    kind: mapBoardLineTypeToKind(line.type),
    text: line.text,
    color: mapBoardLineTypeToColor(line.type),
    speakKeywords: line.spokenNote
      ? line.spokenNote
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .slice(0, 4)
      : undefined,
    highlightStyle: line.type === 'highlight' || line.type === 'answer' ? 'underline' : 'none',
    highlightColor: mapBoardLineTypeToColor(line.type),
  }));

  return {
    extractedQuestion: result.questionClean,
    highlightedQuestion: result.questionClean,
    subjectTag: result.subject || 'General',
    boardTitle: result.questionClean.slice(0, 72) || 'AI Smartboard',
    needsDiagram: false,
    liveBoardLines,
    steps: (result.steps || []).map((s, idx) => ({
      stepNumber: s.stepNumber || idx + 1,
      title: s.title || `Step ${idx + 1}`,
      formula: s.mathExpression || '',
      explanation: s.explanation || '',
      color: STEP_PALETTE[idx % STEP_PALETTE.length],
    })),
    fullExplanationIntro: result.narrationScript || undefined,
    fullSolutionMarkdown: result.solution || '',
    finalAnswer: result.finalAnswer || '',
  };
}
