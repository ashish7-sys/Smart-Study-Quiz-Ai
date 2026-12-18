export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface ClearBoardCommand {
  type: 'clear_board';
  title?: string;
}

export interface DrawTriangleCommand {
  type: 'draw_triangle';
  id?: string;
  p1: WhiteboardPoint;
  p2: WhiteboardPoint;
  p3: WhiteboardPoint;
  labels?: { p1?: string; p2?: string; p3?: string };
  sideLabels?: { s12?: string; s23?: string; s31?: string };
  rightAngleAt?: 'p1' | 'p2' | 'p3' | 'none';
  color?: string;
  strokeWidth?: number;
}

export interface DrawShapeCommand {
  type: 'draw_shape';
  id?: string;
  shape:
    | 'line'
    | 'arrow'
    | 'circle'
    | 'rect'
    | 'ellipse'
    | 'arc'
    | 'curve'
    | 'axes'
    | 'polygon';
  x1: number;
  y1: number;
  x2?: number;
  y2?: number;
  radius?: number;
  points?: WhiteboardPoint[];
  label?: string;
  color?: string;
  fill?: string;
  dashed?: boolean;
  strokeWidth?: number;
}

export interface WriteTextCommand {
  type: 'write_text';
  id?: string;
  x: number;
  y: number;
  text: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  bold?: boolean;
  underline?: boolean;
}

export interface WriteFormulaStepCommand {
  type: 'write_formula_step';
  id?: string;
  stepNumber: number;
  title?: string;
  formula: string;
  explanation?: string;
  color?: string;
  accent?: string;
}

export type WhiteboardLineKind = 'heading' | 'text' | 'equation' | 'note' | 'conclusion';

export interface WriteBoardLineCommand {
  type: 'write_board_line';
  id?: string;
  lineNumber: number;
  kind?: WhiteboardLineKind;
  text: string;
  color?: string;
  /** Optional short spoken keywords that trigger marking this line when heard in teacher voice */
  speakKeywords?: string[];
}

export interface SetQuestionTextCommand {
  type: 'set_question_text';
  questionText: string;
  subjectTag?: string;
  diagramBox?: [number, number, number, number] | null;
}

export type HighlightAnnotationStyle = 'underline' | 'circle' | 'box' | 'pulse';

export interface HighlightElementCommand {
  type: 'highlight_element';
  id?: string;
  targetId?: string;
  style?: HighlightAnnotationStyle;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: string;
  label?: string;
  /** Optional phrase from speech that confirms this highlight should activate now */
  triggerPhrase?: string;
}

export type QuestionHighlightStyle = 'circle' | 'underline' | 'highlight';

export interface HighlightQuestionPartCommand {
  type: 'highlight_question_part';
  id?: string;
  targetText: string;
  style?: QuestionHighlightStyle;
  color?: string;
}

export interface DrawArrowCommand {
  type: 'draw_arrow';
  id?: string;
  fromLabel: string;
  toLabel: string;
  color?: string;
}

export type WhiteboardDrawCommand =
  | ClearBoardCommand
  | SetQuestionTextCommand
  | DrawTriangleCommand
  | DrawShapeCommand
  | WriteTextCommand
  | WriteFormulaStepCommand
  | WriteBoardLineCommand
  | HighlightElementCommand
  | HighlightQuestionPartCommand
  | DrawArrowCommand;

export interface WhiteboardStudentContext {
  studentName?: string;
  classLabel?: string;
  boardLabel?: string;
  language?: string;
  subject?: string;
  chapter?: string;
}

export interface WhiteboardInitialImage {
  data: string;
  mimeType: string;
}

export type WhiteboardViewMode = 'live' | 'steps' | 'solution';

export interface WhiteboardPremadeStep {
  stepNumber: number;
  title: string;
  formula: string;
  explanation?: string;
  color?: string;
}

export interface WhiteboardLiveBoardLine {
  id: string;
  lineNumber: number;
  kind: WhiteboardLineKind;
  text: string;
  color?: string;
  speakKeywords?: string[];
  highlightStyle?: 'underline' | 'circle' | 'none';
  highlightColor?: string;
}

export interface WhiteboardPreparedSolution {
  extractedQuestion?: string;
  diagramDescription?: string;
  diagramBox?: [number, number, number, number] | null;
  subjectTag?: string;
  highlightedQuestion: string;
  boardTitle: string;
  needsDiagram: boolean;
  diagramCommands?: WhiteboardDrawCommand[];
  liveBoardLines?: WhiteboardLiveBoardLine[];
  steps: WhiteboardPremadeStep[];
  fullExplanationIntro?: string;
  fullSolutionMarkdown: string;
  finalAnswer: string;
}

export interface WhiteboardFallbackLesson extends WhiteboardPreparedSolution {
  commands: WhiteboardDrawCommand[];
  narrationText: string;
}

export interface SmartboardBoardAction {
  type:
    | 'highlight_question_part'
    | 'draw_triangle'
    | 'draw_shape'
    | 'write_formula_step'
    | 'highlight_element'
    | 'draw_arrow';
  payload: Record<string, unknown>;
}

export interface SmartboardTeachingBeat {
  beatId: string;
  speechText: string;
  boardActions: SmartboardBoardAction[];
}

export interface SmartboardLiveLessonResponse {
  extractedQuestion: string;
  subject: string;
  beats: SmartboardTeachingBeat[];
  modelUsed?: string;
}

export type WhiteboardTimelineEvent =
  | {
      id: string;
      tMs: number;
      kind: 'draw_command';
      command: WhiteboardDrawCommand;
    }
  | {
      id: string;
      tMs: number;
      kind: 'caption';
      role: 'user' | 'assistant';
      text: string;
    };

export interface WhiteboardAudioChunkRecord {
  tMs: number;
  durationMs: number;
  pcmBase64: string;
}

export interface SavedWhiteboardSolution {
  id: string;
  title: string;
  question: string;
  highlightedQuestion: string;
  imageDataUrl?: string | null;
  durationMs: number;
  events: WhiteboardTimelineEvent[];
  preparedSolution: WhiteboardPreparedSolution | null;
  studentContext?: WhiteboardStudentContext;
  createdAt: string;
  updatedAt: string;
}

export type WhiteboardAutoTriggerReason =
  | 'toggle_on'
  | 'explicit_visual_request'
  | 'repeated_confusion'
  | 'none';

export interface WhiteboardAutoTriggerResult {
  shouldOpen: boolean;
  reason: WhiteboardAutoTriggerReason;
}

const EXPLICIT_VISUAL_REGEX =
  /\b(draw|diagram|figure|sketch|whiteboard|blackboard|chalkboard|ray\s*diagram|circuit\s*diagram|venn\s*diagram|free\s*body\s*diagram|fbd|flowchart|graph\s+bana|plot\s+graph|geometry\s+figure|banakar|bana\s*kar|chitra|aakriti|naksha|board\s*par|board\s*pe|step\s*by\s*step\s*with\s*drawing|visual\s*explain|explain\s*visually|draw\s*and\s*explain)\b|चित्र|आरेख|डायग्राम|बनाकर|बोर्ड\s*पर|ड्रॉ\s*कर/i;

const CONFUSION_REGEX =
  /\b(samajh\s*nahi|samajh\s*nhi|nahi\s*samjha|nhi\s*samjha|samjh\s*nahi|samajh\s*mein?\s*nahi|not\s*clear|still\s*confused|didn'?t\s*understand|did\s*not\s*understand|don'?t\s*understand|do\s*not\s*understand|confused|again|fir\s*se|phir\s*se|dobara|doobara|aur\s*aasan|aur\s*easy|simple\s*me\s*batao|easy\s*way|explain\s*again|ek\s*baar\s*aur)\b|समझ\s*नहीं|नहीं\s*समझा|फिर\s*से|दोबारा|क्लियर\s*नहीं/i;

const STRONG_REPEATED_CONFUSION_REGEX =
  /\b(still\s*confused|still\s*don'?t\s*understand|abhi\s*bhi\s*samajh\s*nahi|abhi\s*bhi\s*nhi|phir\s*se\s*nahi\s*samjha|fir\s*se\s*nahi\s*samjha|phir\s*bhi\s*nahi\s*samjha|bilkul\s*samajh\s*nahi|still\s*not\s*clear)\b|अभी\s*भी\s*समझ\s*नहीं|फिर\s*भी\s*समझ\s*नहीं/i;

const STOP_WORDS = new Set([
  'the',
  'is',
  'are',
  'was',
  'were',
  'a',
  'an',
  'of',
  'in',
  'to',
  'for',
  'on',
  'with',
  'and',
  'or',
  'how',
  'what',
  'why',
  'please',
  'explain',
  'tell',
  'me',
  'this',
  'that',
  'kya',
  'hai',
  'hain',
  'kaise',
  'karo',
  'batao',
  'samjhao',
  'mujhe',
  'isko',
  'ye',
  'yeh',
  'wo',
  'ka',
  'ki',
  'ke',
  'se',
  'ko',
  'par',
  'pe',
]);

function extractMeaningfulTokens(text: string): Set<string> {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim();
  const tokens = cleaned.split(/\s+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(tokens);
}

function hasHighTopicOverlap(a: string, b: string): boolean {
  const tokA = extractMeaningfulTokens(a);
  const tokB = extractMeaningfulTokens(b);
  if (tokA.size < 2 || tokB.size < 2) return false;
  let shared = 0;
  for (const t of tokA) {
    if (tokB.has(t)) shared += 1;
  }
  const minSize = Math.min(tokA.size, tokB.size);
  return shared >= 2 && shared / minSize >= 0.5;
}

/**
 * Smart Whiteboard Auto-Trigger Engine:
 * 1. If the user explicitly toggled "Explain Step by step with drawing" ON -> ALWAYS open.
 * 2. Even when toggled OFF:
 *    a) If the prompt explicitly asks for a diagram/drawing/figure/graph -> open.
 *    b) If the student shows repeated confusion (e.g. 2nd+ retry / "still confused" /
 *       repeating the same topic/question after a previous attempt) -> auto-open Whiteboard!
 */
export function evaluateWhiteboardAutoTrigger(params: {
  toggleOn: boolean;
  userPrompt: string;
  recentUserMessages?: string[];
}): WhiteboardAutoTriggerResult {
  if (params.toggleOn) {
    return { shouldOpen: true, reason: 'toggle_on' };
  }

  const prompt = String(params.userPrompt || '').trim();
  if (!prompt) {
    return { shouldOpen: false, reason: 'none' };
  }

  if (EXPLICIT_VISUAL_REGEX.test(prompt)) {
    return { shouldOpen: true, reason: 'explicit_visual_request' };
  }

  const recent = (params.recentUserMessages || [])
    .map((m) => String(m || '').trim())
    .filter(Boolean)
    .slice(-6);

  if (STRONG_REPEATED_CONFUSION_REGEX.test(prompt) && recent.length >= 1) {
    return { shouldOpen: true, reason: 'repeated_confusion' };
  }

  const isCurrentConfused = CONFUSION_REGEX.test(prompt);
  if (isCurrentConfused) {
    const priorConfusionCount = recent.filter((m) => CONFUSION_REGEX.test(m)).length;
    // 2nd+ confusion message in the same session, or confusion after at least 2 prior user turns
    if (priorConfusionCount >= 1 || recent.length >= 2) {
      return { shouldOpen: true, reason: 'repeated_confusion' };
    }
  }

  // Repeatedly asking essentially the same question (2nd+ retry)
  if (recent.length >= 1) {
    const lastTwo = recent.slice(-2);
    const matchesSameQuestion = lastTwo.some((prev) => hasHighTopicOverlap(prompt, prev));
    if (matchesSameQuestion && (isCurrentConfused || recent.length >= 2)) {
      return { shouldOpen: true, reason: 'repeated_confusion' };
    }
  }

  return { shouldOpen: false, reason: 'none' };
}
