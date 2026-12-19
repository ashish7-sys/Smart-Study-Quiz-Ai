import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpenText,
  Eraser,
  ListOrdered,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  PenTool,
  Play,
  Radio,
  RotateCcw,
  Scan,
  Send,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api, getActiveApiBaseUrl } from '../services/api';
import {
  fetchSmartboardSolution,
  mapSolveResultToPreparedSolution,
} from '../services/smartboardApi';
import { saveWhiteboardSolution } from '../services/whiteboardSolutionsStore';
import {
  resolveSmartboardBackendHttpUrl,
  resolveSmartboardWsUrl,
  wakeBackendHealth,
} from '../utils/apiBase';
import { compressImageForAi } from '../utils/imageCompress';
import { getPersonalGeminiKey } from '../utils/userApiKeyStore';
import { separateImagePromptInstruction } from '../utils/smartboardInstruction';
import { VoicePacedBoardQueue, type QueuedBoardActionType } from '../utils/whiteboardActionQueue';
import { useSmartboardController } from '../hooks/useSmartboardController';
import { AnimateActionButton, SmartboardAnimationPlayer } from './SmartboardAnimationPlayer';
import { WhiteboardTutorCanvas } from './WhiteboardTutorCanvas';
import { WhiteboardMathText } from './WhiteboardMathText';
import type {
  SavedWhiteboardSolution,
  SmartboardBoardAction,
  SmartboardTeachingBeat,
  WhiteboardAudioChunkRecord,
  WhiteboardDrawCommand,
  WhiteboardInitialImage,
  WhiteboardPreparedSolution,
  WhiteboardStudentContext,
  WhiteboardTimelineEvent,
  WhiteboardViewMode,
} from '../types/whiteboardTutor';

export interface WhiteboardTutorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPrompt?: string;
  initialImages?: WhiteboardInitialImage[];
  studentContext?: WhiteboardStudentContext;
  triggerReason?: string;
  /** When provided, opens a previously saved video-like whiteboard recording for replay + follow-up doubts */
  savedSolution?: SavedWhiteboardSolution | null;
  /** Optional callback fired whenever this whiteboard recording is saved/updated */
  onSolutionSaved?: (solution: SavedWhiteboardSolution) => void;
  /** Optional Device Assistant actions rendered cleanly above the 90% Whiteboard panel */
  onTalkLive?: () => void;
  talkLiveActive?: boolean;
  onSelectFromScreen?: () => void;
  onAskInApp?: (prompt: string) => void;
  onMinimize?: () => void;
  /** True when mounted full-bleed inside the native Android overlay WebView */
  embeddedInNativeOverlay?: boolean;
}

// WebSocket & HTTP backend resolution is handled cleanly by ../utils/apiBase.ts

function downsampleTo16kPcmBase64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const pcm16 = new Int16Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, input[idx]));
    pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodePcm24kToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function compressImageForLiveSocket(
  img: WhiteboardInitialImage,
  maxSide = 1024,
  quality = 0.72
): Promise<WhiteboardInitialImage> {
  if (!img?.data || typeof document === 'undefined') return img;
  try {
    const dataUrl = img.data.startsWith('data:')
      ? img.data
      : `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
    const compressed = await compressImageForAi(dataUrl, maxSide, quality);
    if (!compressed.base64) return img;
    return { data: compressed.base64, mimeType: compressed.mimeType };
  } catch {
    return img;
  }
}

interface LivePromptBlueprint {
  extractedQuestion?: string;
  userInstruction?: string;
  diagramDescription?: string;
  diagramBox?: [number, number, number, number] | null;
  hasPhotoDiagram?: boolean;
  plannedLines?: Array<{
    id?: string;
    lineNumber?: number;
    kind?: 'heading' | 'text' | 'equation' | 'note' | 'conclusion';
    text: string;
  }>;
  finalAnswer?: string;
  isContinuation?: boolean;
}

function countWrittenSolutionLines(evts: WhiteboardTimelineEvent[]): number {
  let count = 0;
  for (const e of evts) {
    if (
      e.kind === 'draw_command' &&
      (e.command.type === 'write_board_line' || e.command.type === 'write_formula_step')
    ) {
      count += 1;
    }
  }
  return count;
}

function getPlannedLinesFromPrepared(
  sol: WhiteboardPreparedSolution | null
): Array<{
  id: string;
  lineNumber: number;
  kind: 'heading' | 'text' | 'equation' | 'note' | 'conclusion';
  text: string;
  color?: string;
  speakKeywords?: string[];
  highlightStyle?: 'none' | 'underline' | 'circle' | 'box' | 'pulse';
  highlightColor?: string;
}> {
  if (!sol) return [];
  if (Array.isArray(sol.liveBoardLines) && sol.liveBoardLines.length > 0) {
    return sol.liveBoardLines
      .filter((l) => Boolean(l?.text?.trim()))
      .map((l, idx) => ({
        id: l.id || `line-${idx + 1}`,
        lineNumber: l.lineNumber || idx + 1,
        kind: l.kind || 'text',
        text: l.text.trim(),
        color: l.color,
        speakKeywords: l.speakKeywords,
        highlightStyle: l.highlightStyle,
        highlightColor: l.highlightColor,
      }));
  }
  if (Array.isArray(sol.steps) && sol.steps.length > 0) {
    const derived: Array<{
      id: string;
      lineNumber: number;
      kind: 'heading' | 'text' | 'equation' | 'note' | 'conclusion';
      text: string;
      color?: string;
    }> = [];
    let num = 1;
    for (const st of sol.steps) {
      if (st.title?.trim()) {
        derived.push({
          id: `line-${num}`,
          lineNumber: num,
          kind: 'heading',
          text: st.title.trim(),
          color: st.color,
        });
        num += 1;
      }
      if (st.explanation?.trim()) {
        derived.push({
          id: `line-${num}`,
          lineNumber: num,
          kind: 'text',
          text: st.explanation.trim(),
        });
        num += 1;
      }
      if (st.formula?.trim()) {
        derived.push({
          id: `line-${num}`,
          lineNumber: num,
          kind: 'equation',
          text: st.formula.trim(),
          color: st.color,
        });
        num += 1;
      }
    }
    if (sol.finalAnswer?.trim()) {
      derived.push({
        id: `line-${num}`,
        lineNumber: num,
        kind: 'conclusion',
        text: `Final Answer: ${sol.finalAnswer.trim()}`,
        color: '#34d399',
      });
    }
    return derived;
  }
  return [];
}

function convertRestBoardActionToCommands(
  action: SmartboardBoardAction,
  state: { lineCounter: number; shapeIdx: number; hasPhotoDiagram: boolean }
): WhiteboardDrawCommand[] {
  const p = (action?.payload || {}) as Record<string, unknown>;
  switch (action.type) {
    case 'highlight_question_part': {
      const targetText = String(p.targetText || p.text || '').trim();
      if (!targetText) return [];
      const rawStyle = String(p.style || '').toLowerCase();
      const style =
        rawStyle === 'circle' || rawStyle === 'underline' ? rawStyle : 'highlight';
      return [
        {
          type: 'highlight_question_part',
          id: `hq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          targetText,
          style,
          color: typeof p.color === 'string' && p.color ? p.color : '#fbbf24',
        },
      ];
    }
    case 'write_formula_step': {
      const stepNum =
        typeof p.stepNumber === 'number' && p.stepNumber > 0
          ? Math.round(p.stepNumber)
          : state.lineCounter + 1;
      state.lineCounter = Math.max(state.lineCounter + 1, stepNum);
      const formula = String(p.formula || p.text || '').trim();
      const explanation = typeof p.explanation === 'string' ? p.explanation.trim() : '';
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      if (!formula && !explanation && !title) return [];
      return [
        {
          type: 'write_formula_step',
          id: `step-${stepNum}`,
          stepNumber: stepNum,
          title: title || undefined,
          formula: formula || explanation || title,
          explanation: formula && explanation ? explanation : undefined,
          color: typeof p.color === 'string' && p.color ? p.color : '#38bdf8',
        },
      ];
    }
    case 'highlight_element': {
      const targetId = String(p.targetId || p.targetText || p.label || p.text || '').trim();
      if (!targetId) return [];
      const rawStyle = String(p.style || '').toLowerCase();
      const style =
        rawStyle === 'underline' || rawStyle === 'box' || rawStyle === 'pulse'
          ? rawStyle
          : 'circle';
      return [
        {
          type: 'highlight_element',
          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          targetId,
          style,
          color: typeof p.color === 'string' && p.color ? p.color : '#fbbf24',
          label: typeof p.targetText === 'string' ? p.targetText : typeof p.label === 'string' ? p.label : undefined,
        },
      ];
    }
    case 'draw_arrow': {
      const fromLabel = String(p.fromLabel || p.from || 'Given').trim();
      const toLabel = String(p.toLabel || p.to || 'Result').trim();
      return [
        {
          type: 'draw_arrow',
          id: `arr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          fromLabel,
          toLabel,
          color: typeof p.color === 'string' && p.color ? p.color : '#38bdf8',
        },
      ];
    }
    case 'draw_triangle': {
      if (state.hasPhotoDiagram) return [];
      const p1Obj = p.p1 as { x?: number; y?: number } | undefined;
      const p2Obj = p.p2 as { x?: number; y?: number } | undefined;
      const p3Obj = p.p3 as { x?: number; y?: number } | undefined;
      const p1 =
        typeof p1Obj?.x === 'number' && typeof p1Obj?.y === 'number'
          ? { x: p1Obj.x, y: p1Obj.y }
          : { x: 240, y: 110 };
      const p2 =
        typeof p2Obj?.x === 'number' && typeof p2Obj?.y === 'number'
          ? { x: p2Obj.x, y: p2Obj.y }
          : { x: 240, y: 340 };
      const p3 =
        typeof p3Obj?.x === 'number' && typeof p3Obj?.y === 'number'
          ? { x: p3Obj.x, y: p3Obj.y }
          : { x: 540, y: 340 };
      const labelsRaw = (p.labels || {}) as Record<string, unknown>;
      return [
        {
          type: 'draw_triangle',
          id: `tri-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          p1,
          p2,
          p3,
          labels: {
            p1: typeof labelsRaw.p1 === 'string' ? labelsRaw.p1 : 'A',
            p2: typeof labelsRaw.p2 === 'string' ? labelsRaw.p2 : 'B',
            p3: typeof labelsRaw.p3 === 'string' ? labelsRaw.p3 : 'C',
          },
          rightAngleAt:
            p.rightAngleAt === 'p1' || p.rightAngleAt === 'p2' || p.rightAngleAt === 'p3'
              ? p.rightAngleAt
              : 'p2',
          color: typeof p.color === 'string' && p.color ? p.color : '#22d3ee',
        },
      ];
    }
    case 'draw_shape': {
      if (state.hasPhotoDiagram) return [];
      state.shapeIdx += 1;
      const rawShape = String(p.shape || 'circle').toLowerCase();
      const shape =
        rawShape === 'line' ||
        rawShape === 'arrow' ||
        rawShape === 'circle' ||
        rawShape === 'rect' ||
        rawShape === 'ellipse' ||
        rawShape === 'arc' ||
        rawShape === 'curve' ||
        rawShape === 'axes' ||
        rawShape === 'polygon'
          ? rawShape
          : 'circle';
      const offset = (state.shapeIdx - 1) * 70;
      const x1 = typeof p.x1 === 'number' ? p.x1 : Math.min(580, 260 + offset);
      const y1 = typeof p.y1 === 'number' ? p.y1 : 210;
      const x2 = typeof p.x2 === 'number' ? p.x2 : x1 + 160;
      const y2 = typeof p.y2 === 'number' ? p.y2 : y1 + 110;
      const radius = typeof p.radius === 'number' ? p.radius : 72;
      return [
        {
          type: 'draw_shape',
          id: `shp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          shape,
          x1,
          y1,
          x2,
          y2,
          radius,
          label: typeof p.label === 'string' ? p.label : typeof p.text === 'string' ? p.text : undefined,
          color: typeof p.color === 'string' && p.color ? p.color : '#a78bfa',
        },
      ];
    }
    default:
      return [];
  }
}

export const WhiteboardTutorModal: React.FC<WhiteboardTutorModalProps> = ({
  isOpen,
  onClose,
  initialPrompt = '',
  initialImages = [],
  studentContext,
  triggerReason,
  savedSolution = null,
  onSolutionSaved,
  onTalkLive,
  talkLiveActive = false,
  onSelectFromScreen,
  onAskInApp,
  onMinimize,
  embeddedInNativeOverlay = false,
}) => {
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'ready' | 'error'>(
    'idle'
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<WhiteboardViewMode>('live');

  // Recorded timeline state (drives BOTH live board & video-like scrubber playback)
  const [events, setEvents] = useState<WhiteboardTimelineEvent[]>([]);
  const [durationMs, setDurationMs] = useState(0);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isAtLiveEdge, setIsAtLiveEdge] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);

  // Question & Pre-made Steps / Solution
  const [activeQuestion, setActiveQuestion] = useState('');
  const [subjectTag, setSubjectTag] = useState('');
  const [questionImageUrl, setQuestionImageUrl] = useState<string | null>(null);
  const [preparedSolution, setPreparedSolution] = useState<WhiteboardPreparedSolution | null>(null);
  const [isPreparingSolution, setIsPreparingSolution] = useState(false);

  const [replaySeed, setReplaySeed] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isDrawingTurn, setIsDrawingTurn] = useState(false);
  const [isRecordingStarted, setIsRecordingStarted] = useState(false);
  const [usingFallbackLesson, setUsingFallbackLesson] = useState(false);
  const [followUpInput, setFollowUpInput] = useState('');
  const [micActive, setMicActive] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Refs to prevent unstable props/callbacks from EVER tearing down the WebSocket!
  const wsRef = useRef<WebSocket | null>(null);
  const lastLiveErrorDetailRef = useRef<string | null>(null);
  const studentContextRef = useRef<WhiteboardStudentContext | undefined>(studentContext);
  const initialPromptRef = useRef(initialPrompt);
  const initialImagesRef = useRef(initialImages);
  const savedSolutionRef = useRef(savedSolution);
  const onSolutionSavedRef = useRef(onSolutionSaved);

  const speakerMutedRef = useRef(false);
  const micActiveRef = useRef(false);
  const isPausedRef = useRef(false);
  const isAtLiveEdgeRef = useRef(true);
  const viewModeRef = useRef<WhiteboardViewMode>('live');
  const playheadMsRef = useRef<number>(0);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micProcessorRef = useRef<ScriptProcessorNode | null>(null);

  const sessionIdRef = useRef<string>('');
  const recordingStartedRef = useRef<boolean>(false);
  const recordStartPerfRef = useRef<number>(0);
  const recordedElapsedMsRef = useRef<number>(0);
  const eventsRef = useRef<WhiteboardTimelineEvent[]>([]);
  const audioChunksRef = useRef<WhiteboardAudioChunkRecord[]>([]);
  const pendingLiveAudioRef = useRef<string[]>([]);
  const replayAudioPlayedIdxRef = useRef<number>(0);
  const preparedSolutionRef = useRef<WhiteboardPreparedSolution | null>(null);
  const activeQuestionRef = useRef<string>('');
  const questionImageUrlRef = useRef<string | null>(null);
  const liveConnectedForSessionRef = useRef(false);
  const fallbackTriggeredRef = useRef(false);
  const fallbackTimersRef = useRef<number[]>([]);
  const completionTimersRef = useRef<number[]>([]);
  const turnIdleTimerRef = useRef<number | null>(null);
  const firstResponseWatchdogRef = useRef<number | null>(null);
  const completionTriggeredRef = useRef(false);
  const autoContinueCountRef = useRef(0);
  const wsRetryCountRef = useRef(0);
  const wsAttemptEpochRef = useRef(0);
  const wakeAbortRef = useRef<AbortController | null>(null);
  const wsRetryTimerRef = useRef<number | null>(null);
  const retryScheduledRef = useRef(false);
  const initialPromptDispatchedRef = useRef(false);
  const initialPromptSocketsRef = useRef<WeakSet<WebSocket>>(new WeakSet());
  const connectionPhaseRef = useRef<'idle' | 'connecting' | 'ready' | 'error'>('idle');
  const embeddedInNativeOverlayRef = useRef(embeddedInNativeOverlay);
  const latestBlueprintRef = useRef<LivePromptBlueprint | undefined>(undefined);
  const initialPromptSpecRef = useRef<{
    text: string;
    images: WhiteboardInitialImage[];
    blueprint?: LivePromptBlueprint;
  } | null>(null);
  const captionsEndRef = useRef<HTMLDivElement | null>(null);
  const boardActionQueueRef = useRef<VoicePacedBoardQueue | null>(null);
  const restPlaybackAbortRef = useRef<AbortController | null>(null);
  const ttsAudioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioUrlRef = useRef<string | null>(null);
  const restBeatsRef = useRef<SmartboardTeachingBeat[]>([]);
  const restReplayTimersRef = useRef<number[]>([]);
  const restLessonFailedRef = useRef(false);
  const narrationWsRef = useRef<WebSocket | null>(null);

  // Keep latest prop refs synced without triggering WebSocket reconnects!
  studentContextRef.current = studentContext;
  initialPromptRef.current = initialPrompt;
  initialImagesRef.current = initialImages;
  savedSolutionRef.current = savedSolution;
  onSolutionSavedRef.current = onSolutionSaved;
  embeddedInNativeOverlayRef.current = embeddedInNativeOverlay;
  playheadMsRef.current = playheadMs;

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    isAtLiveEdgeRef.current = isAtLiveEdge;
  }, [isAtLiveEdge]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  useEffect(() => {
    boardActionQueueRef.current?.setAudioSpeaking(isSpeaking);
  }, [isSpeaking]);

  useEffect(() => {
    preparedSolutionRef.current = preparedSolution;
  }, [preparedSolution]);

  useEffect(() => {
    activeQuestionRef.current = activeQuestion;
  }, [activeQuestion]);

  useEffect(() => {
    questionImageUrlRef.current = questionImageUrl;
  }, [questionImageUrl]);

  const startExplanationRecordingIfNeeded = useCallback(() => {
    if (recordingStartedRef.current) return;
    recordingStartedRef.current = true;
    recordStartPerfRef.current = performance.now();
    recordedElapsedMsRef.current = 0;
    setIsRecordingStarted(true);
    setIsDrawingTurn(true);
    setIsPreparingSolution(false);
  }, []);

  const getCurrentRecordTimestamp = useCallback((): number => {
    // Do NOT start the recording clock while question is still being extracted or AI teacher is preparing!
    if (!recordingStartedRef.current || recordStartPerfRef.current <= 0) {
      return recordedElapsedMsRef.current;
    }
    const nowElapsed = Math.max(
      recordedElapsedMsRef.current,
      Math.round(performance.now() - recordStartPerfRef.current)
    );
    recordedElapsedMsRef.current = nowElapsed;
    return nowElapsed;
  }, []);

  const cancelTurnWatchdogs = useCallback(() => {
    if (turnIdleTimerRef.current !== null) {
      window.clearTimeout(turnIdleTimerRef.current);
      turnIdleTimerRef.current = null;
    }
    if (firstResponseWatchdogRef.current !== null) {
      window.clearTimeout(firstResponseWatchdogRef.current);
      firstResponseWatchdogRef.current = null;
    }
  }, []);

  const stopAudioPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
    if (ttsAudioElRef.current) {
      try {
        ttsAudioElRef.current.pause();
        ttsAudioElRef.current.onended = null;
        ttsAudioElRef.current.onerror = null;
      } catch {
        // ignore
      }
      ttsAudioElRef.current = null;
    }
    if (ttsAudioUrlRef.current) {
      try {
        URL.revokeObjectURL(ttsAudioUrlRef.current);
      } catch {
        // ignore
      }
      ttsAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsSpeaking(false);
  }, []);

  const clearFallbackTimers = useCallback(() => {
    cancelTurnWatchdogs();
    boardActionQueueRef.current?.clear();
    for (const t of fallbackTimersRef.current) {
      window.clearTimeout(t);
    }
    fallbackTimersRef.current = [];
    for (const t of completionTimersRef.current) {
      window.clearTimeout(t);
    }
    completionTimersRef.current = [];
    for (const t of restReplayTimersRef.current) {
      window.clearTimeout(t);
    }
    restReplayTimersRef.current = [];
  }, [cancelTurnWatchdogs]);

  const commitLiveDrawCommand = useCallback(
    (cmd: WhiteboardDrawCommand) => {
      if (cmd.type === 'clear_board') return;
      startExplanationRecordingIfNeeded();
      const tMs = getCurrentRecordTimestamp();
      const drawEvt: WhiteboardTimelineEvent = {
        id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tMs,
        kind: 'draw_command',
        command: cmd,
      };
      setEvents((prev) => [...prev, drawEvt]);
      setDurationMs((d) => Math.max(d, tMs + 600));
      if (isAtLiveEdgeRef.current && !isPausedRef.current && viewModeRef.current === 'live') {
        setPlayheadMs(tMs);
      }
    },
    [getCurrentRecordTimestamp, startExplanationRecordingIfNeeded]
  );

  const commitLiveDrawCommandRef = useRef(commitLiveDrawCommand);
  commitLiveDrawCommandRef.current = commitLiveDrawCommand;

  const getBoardActionQueue = useCallback((): VoicePacedBoardQueue => {
    if (!boardActionQueueRef.current) {
      boardActionQueueRef.current = new VoicePacedBoardQueue(
        (action) => {
          if (action.command) {
            commitLiveDrawCommandRef.current(action.command);
          }
        },
        { stepDelayMs: 560, ignoreClearBoard: true }
      );
    }
    return boardActionQueueRef.current;
  }, []);

  const ensurePlaybackCtx = useCallback((): AudioContext | null => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        playbackCtxRef.current = new AudioCtx({ sampleRate: 24000 });
        nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
      }
      return playbackCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playPcm24kNow = useCallback(
    (base64Pcm: string) => {
      if (speakerMutedRef.current) return;
      try {
        const ctx = ensurePlaybackCtx();
        if (!ctx) return;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        const floats = decodePcm24kToFloat32(base64Pcm);
        if (floats.length === 0) return;

        const buffer = ctx.createBuffer(1, floats.length, 24000);
        buffer.getChannelData(0).set(floats);

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);

        // Use an 85ms initial jitter cushion when starting from silence so minor WS jitter never chops voice audio
        const now = ctx.currentTime;
        const isStartingFromSilence = nextPlayTimeRef.current <= now + 0.006;
        const startAt = isStartingFromSilence
          ? now + 0.085
          : Math.max(now + 0.015, nextPlayTimeRef.current);
        src.start(startAt);
        nextPlayTimeRef.current = startAt + buffer.duration;
        activeSourcesRef.current.push(src);
        setIsSpeaking(true);

        src.onended = () => {
          activeSourcesRef.current = activeSourcesRef.current.filter((n) => n !== src);
          if (activeSourcesRef.current.length === 0) {
            setIsSpeaking(false);
          }
        };
      } catch {
        // Ignore restricted audio playback errors
      }
    },
    [ensurePlaybackCtx]
  );

  const stopMicrophone = useCallback(() => {
    if (micProcessorRef.current) {
      try {
        micProcessorRef.current.disconnect();
      } catch {
        // ignore
      }
      micProcessorRef.current = null;
    }
    if (micCtxRef.current) {
      try {
        void micCtxRef.current.close();
      } catch {
        // ignore
      }
      micCtxRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      micStreamRef.current = null;
    }
    setMicActive(false);
  }, []);

  const persistCurrentSolution = useCallback((showBadge = false) => {
    const q = activeQuestionRef.current.trim();
    const evts = eventsRef.current;
    const prep = preparedSolutionRef.current;
    const hasDrawOrPrep =
      evts.some((e) => e.kind === 'draw_command') ||
      Boolean(prep && (prep.steps.length > 0 || prep.fullSolutionMarkdown));
    if (!q && !hasDrawOrPrep) return;
    if (!hasDrawOrPrep) return;

    const maxEvtTime = evts.reduce((m, e) => Math.max(m, e.tMs), 0);
    const totalDur = Math.max(recordedElapsedMsRef.current, maxEvtTime, 4000);
    const nowIso = new Date().toISOString();
    const id = sessionIdRef.current || `wbsol_${Date.now().toString(36)}`;
    sessionIdRef.current = id;

    const record: SavedWhiteboardSolution = {
      id,
      title: (prep?.boardTitle || q || 'Whiteboard Solution').slice(0, 76),
      question: q || prep?.highlightedQuestion || 'Image Question',
      highlightedQuestion: prep?.highlightedQuestion || q || 'Image Question',
      imageDataUrl: questionImageUrlRef.current,
      durationMs: totalDur,
      events: evts.slice(-260),
      preparedSolution: prep,
      studentContext: studentContextRef.current,
      createdAt: savedSolutionRef.current?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    saveWhiteboardSolution(record);
    onSolutionSavedRef.current?.(record);
    if (showBadge) {
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2800);
    }
  }, []);

  const closeNarrationSocket = useCallback(() => {
    const nws = narrationWsRef.current;
    narrationWsRef.current = null;
    if (nws && (nws.readyState === WebSocket.OPEN || nws.readyState === WebSocket.CONNECTING)) {
      try {
        nws.close();
      } catch {
        // ignore
      }
    }
  }, []);

  const closeSocketOnly = useCallback(() => {
    closeNarrationSocket();
    wsAttemptEpochRef.current += 1;
    if (wakeAbortRef.current) {
      wakeAbortRef.current.abort();
      wakeAbortRef.current = null;
    }
    if (wsRetryTimerRef.current !== null) {
      window.clearTimeout(wsRetryTimerRef.current);
      wsRetryTimerRef.current = null;
    }
    retryScheduledRef.current = false;
    const ws = wsRef.current;
    wsRef.current = null;
    liveConnectedForSessionRef.current = false;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }, [closeNarrationSocket]);

  const completeRemainingLinesFromPrepared = useCallback(
    (speakIfSilent = false): boolean => {
      const sol = preparedSolutionRef.current;
      const planned = getPlannedLinesFromPrepared(sol);
      if (planned.length === 0) return false;

      const alreadyWritten = countWrittenSolutionLines(eventsRef.current);
      const remaining = planned.slice(alreadyWritten);
      if (remaining.length === 0) {
        setIsDrawingTurn(false);
        window.setTimeout(() => persistCurrentSolution(true), 250);
        return false;
      }

      if (completionTriggeredRef.current) return true;
      completionTriggeredRef.current = true;
      cancelTurnWatchdogs();
      startExplanationRecordingIfNeeded();
      setIsDrawingTurn(true);
      setStatusError(null);
      connectionPhaseRef.current = 'ready';
      setConnectionState('ready');

      for (const t of completionTimersRef.current) {
        window.clearTimeout(t);
      }
      completionTimersRef.current = [];

      // If Live voice never arrived, speak a warm narration alongside progressive line writing
      if (
        speakIfSilent &&
        audioChunksRef.current.length === 0 &&
        !speakerMutedRef.current &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window
      ) {
        const narration = [
          sol?.fullExplanationIntro,
          ...remaining.map((l) => l.text.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 upon $2')),
        ]
          .filter(Boolean)
          .join('. ')
          .slice(0, 1400);
        if (narration) {
          try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(narration);
            utter.lang = /[\u0900-\u097F]/.test(narration) ? 'hi-IN' : 'en-IN';
            utter.rate = 1.0;
            utter.onstart = () => setIsSpeaking(true);
            utter.onend = () => setIsSpeaking(false);
            utter.onerror = () => setIsSpeaking(false);
            window.speechSynthesis.speak(utter);
          } catch {
            // ignore speech synthesis restrictions
          }
        }
      }

      remaining.forEach((line, idx) => {
        const tid = window.setTimeout(() => {
          const tMs = getCurrentRecordTimestamp();
          const lineEvt: WhiteboardTimelineEvent = {
            id: `comp-${Date.now()}-${idx}`,
            tMs,
            kind: 'draw_command',
            command: {
              type: 'write_board_line',
              id: line.id,
              lineNumber: alreadyWritten + idx + 1,
              kind: line.kind,
              text: line.text,
              color: line.color,
              speakKeywords: line.speakKeywords,
            },
          };
          setEvents((prev) => [...prev, lineEvt]);
          setDurationMs((d) => Math.max(d, tMs + 500));
          if (isAtLiveEdgeRef.current && !isPausedRef.current && viewModeRef.current === 'live') {
            setPlayheadMs(tMs);
          }
          if (idx === remaining.length - 1) {
            setIsDrawingTurn(false);
            window.setTimeout(() => persistCurrentSolution(true), 250);
          }
        }, idx * 520);
        completionTimersRef.current.push(tid);
      });

      return true;
    },
    [cancelTurnWatchdogs, getCurrentRecordTimestamp, persistCurrentSolution, startExplanationRecordingIfNeeded]
  );

  const runRestFallbackLessonRef = useRef<
    ((promptText: string, images?: WhiteboardInitialImage[]) => Promise<void>) | null
  >(null);

  const sendPromptOverSocket = useCallback(
    async (
      ws: WebSocket,
      text: string,
      images?: WhiteboardInitialImage[],
      blueprint?: LivePromptBlueprint,
      options?: { isInitialSessionPrompt?: boolean }
    ) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (options?.isInitialSessionPrompt) {
        if (initialPromptSocketsRef.current.has(ws) || initialPromptDispatchedRef.current) {
          return;
        }
        initialPromptDispatchedRef.current = true;
        initialPromptSocketsRef.current.add(ws);
      }
      const trimmed = text.trim();
      const rawImages = (images || []).filter((i) => i?.data).slice(0, 4);
      if (!trimmed && rawImages.length === 0 && !blueprint?.extractedQuestion) return;

      // Compress images to max 1024px JPEG (0.78) so oversized photos never drop the Live WS (code 1007)
      const safeImages = await Promise.all(
        rawImages.map((img) => compressImageForLiveSocket(img, 1024, 0.78))
      );
      if (ws.readyState !== WebSocket.OPEN) return;

      if (!blueprint?.isContinuation) {
        stopAudioPlayback();
        pendingLiveAudioRef.current = [];
      }
      // Only mark isDrawingTurn true once explanation recording has started (never start timeline clock while preparing!)
      if (recordingStartedRef.current) {
        setIsDrawingTurn(true);
      }
      const cleanedUserInstruction = (blueprint?.userInstruction || '').trim();
      const captionText = trimmed || cleanedUserInstruction;
      if (captionText && !blueprint?.isContinuation) {
        const tMs = recordingStartedRef.current ? getCurrentRecordTimestamp() : 0;
        const capEvt: WhiteboardTimelineEvent = {
          id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          tMs,
          kind: 'caption',
          role: 'user',
          text: captionText,
        };
        setEvents((prev) => [...prev, capEvt]);
        if (recordingStartedRef.current) {
          setDurationMs((d) => Math.max(d, tMs));
          if (isAtLiveEdgeRef.current && !isPausedRef.current) {
            setPlayheadMs(tMs);
          }
        }
      }
      ws.send(
        JSON.stringify({
          type: 'prompt',
          text: trimmed,
          userInstruction: cleanedUserInstruction || undefined,
          images: safeImages,
          imageBase64: safeImages[0]?.data || undefined,
          extractedQuestion: blueprint?.extractedQuestion,
          diagramDescription: blueprint?.diagramDescription,
          diagramBox: blueprint?.diagramBox,
          hasPhotoDiagram: blueprint?.hasPhotoDiagram,
          plannedLines: blueprint?.plannedLines,
          finalAnswer: blueprint?.finalAnswer,
          isContinuation: blueprint?.isContinuation,
          studentContext: studentContextRef.current,
        })
      );

      // Watchdog: if Live AI does not begin explaining (audio or draw_command) within 13s, auto-complete cleanly
      if (!blueprint?.isContinuation && !recordingStartedRef.current) {
        if (firstResponseWatchdogRef.current !== null) {
          window.clearTimeout(firstResponseWatchdogRef.current);
        }
        firstResponseWatchdogRef.current = window.setTimeout(() => {
          firstResponseWatchdogRef.current = null;
          if (!recordingStartedRef.current && countWrittenSolutionLines(eventsRef.current) === 0) {
            if (!completeRemainingLinesFromPrepared(true)) {
              const spec = initialPromptSpecRef.current;
              if (spec && !fallbackTriggeredRef.current) {
                void runRestFallbackLessonRef.current?.(spec.text, spec.images);
              }
            }
          }
        }, 13_000);
      }
    },
    [completeRemainingLinesFromPrepared, getCurrentRecordTimestamp, stopAudioPlayback]
  );

  const runRestFallbackLesson = useCallback(
    async (promptText: string, images?: WhiteboardInitialImage[]) => {
      if (fallbackTriggeredRef.current) return;
      // Only skip fallback if actual solution lines are already written on the board!
      if (countWrittenSolutionLines(eventsRef.current) > 0) return;
      fallbackTriggeredRef.current = true;
      setUsingFallbackLesson(true);
      setStatusError(null);

      try {
        const safeImgs = await Promise.all(
          (images || [])
            .filter((i) => i?.data)
            .slice(0, 4)
            .map((img) => compressImageForLiveSocket(img, 1024, 0.78))
        );
        const bp = latestBlueprintRef.current;
        const effectiveFallbackPrompt =
          promptText.trim() || bp?.extractedQuestion || bp?.userInstruction || '';
        const lesson = await api.generateWhiteboardFallback({
          prompt:
            bp?.userInstruction && effectiveFallbackPrompt !== bp.userInstruction
              ? `${effectiveFallbackPrompt}\nPreferred Style/Language: ${bp.userInstruction}`
              : effectiveFallbackPrompt,
          images: safeImgs,
          studentContext: studentContextRef.current,
        });
        if (!lesson) {
          if (completeRemainingLinesFromPrepared()) {
            setIsPreparingSolution(false);
            setConnectionState('ready');
            setStatusError(null);
            return;
          }
          setIsPreparingSolution(false);
          setConnectionState('ready');
          setIsDrawingTurn(false);
          setStatusError(null);
          return;
        }

        if (lesson.extractedQuestion) {
          setActiveQuestion(lesson.extractedQuestion);
        }
        if (lesson.subjectTag) {
          setSubjectTag(lesson.subjectTag);
        }
        setPreparedSolution((prev) => ({
          extractedQuestion: lesson.extractedQuestion || prev?.extractedQuestion,
          diagramDescription: lesson.diagramDescription || prev?.diagramDescription,
          diagramBox: lesson.diagramBox ?? prev?.diagramBox ?? null,
          subjectTag: lesson.subjectTag || prev?.subjectTag,
          highlightedQuestion: lesson.highlightedQuestion || prev?.highlightedQuestion || '',
          boardTitle: lesson.boardTitle || prev?.boardTitle || 'Smartboard Solution',
          needsDiagram: lesson.needsDiagram || Boolean(lesson.diagramBox ?? prev?.diagramBox),
          liveBoardLines:
            lesson.liveBoardLines && lesson.liveBoardLines.length > 0
              ? lesson.liveBoardLines
              : prev?.liveBoardLines,
          steps: lesson.steps.length > 0 ? lesson.steps : prev?.steps || [],
          fullExplanationIntro: lesson.fullExplanationIntro || prev?.fullExplanationIntro,
          fullSolutionMarkdown: lesson.fullSolutionMarkdown || prev?.fullSolutionMarkdown || '',
          finalAnswer: lesson.finalAnswer || prev?.finalAnswer || '',
        }));
        setIsPreparingSolution(false);
        setConnectionState('ready');
        setStatusError(null);

        // Animate commands progressively onto the Smartboard so it feels live & smooth!
        clearFallbackTimers();
        const cmds = lesson.commands || [];
        if (cmds.length > 0 || lesson.narrationText) {
          startExplanationRecordingIfNeeded();
        }
        cmds.forEach((cmd, idx) => {
          const tid = window.setTimeout(() => {
            const tMs = getCurrentRecordTimestamp();
            const evt: WhiteboardTimelineEvent = {
              id: `fb-${Date.now()}-${idx}`,
              tMs,
              kind: 'draw_command',
              command: cmd,
            };
            setEvents((prev) => [...prev, evt]);
            setDurationMs((d) => Math.max(d, tMs + 700));
            if (isAtLiveEdgeRef.current && !isPausedRef.current && viewModeRef.current === 'live') {
              setPlayheadMs(tMs);
            }
            if (idx === cmds.length - 1) {
              setIsDrawingTurn(false);
              window.setTimeout(() => persistCurrentSolution(true), 300);
            }
          }, idx * 520);
          fallbackTimersRef.current.push(tid);
        });

        if (cmds.length === 0) {
          setIsDrawingTurn(false);
        }

        if (lesson.narrationText) {
          const capT = getCurrentRecordTimestamp();
          setEvents((prev) => [
            ...prev,
            {
              id: `fb-cap-${Date.now()}`,
              tMs: capT,
              kind: 'caption',
              role: 'assistant',
              text: lesson.narrationText,
            },
          ]);
          if (!speakerMutedRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
            try {
              window.speechSynthesis.cancel();
              const utter = new SpeechSynthesisUtterance(lesson.narrationText);
              utter.lang = /[\u0900-\u097F]/.test(lesson.narrationText) ? 'hi-IN' : 'en-IN';
              utter.rate = 1.02;
              utter.onstart = () => setIsSpeaking(true);
              utter.onend = () => setIsSpeaking(false);
              utter.onerror = () => setIsSpeaking(false);
              window.speechSynthesis.speak(utter);
            } catch {
              // ignore speech synthesis restrictions
            }
          }
        }
      } catch {
        if (completeRemainingLinesFromPrepared()) {
          setIsPreparingSolution(false);
          setConnectionState('ready');
          setStatusError(null);
          return;
        }
        setIsPreparingSolution(false);
        setConnectionState('ready');
        setIsDrawingTurn(false);
        setStatusError(null);
      }
    },
    [
      clearFallbackTimers,
      completeRemainingLinesFromPrepared,
      getCurrentRecordTimestamp,
      persistCurrentSolution,
      startExplanationRecordingIfNeeded,
    ]
  );
  runRestFallbackLessonRef.current = runRestFallbackLesson;

  const waitWhilePaused = useCallback(async (signal: AbortSignal) => {
    while (isPausedRef.current && !signal.aborted) {
      await new Promise((r) => window.setTimeout(r, 120));
    }
  }, []);

  const speakBeatAudio = useCallback(
    async (text: string, signal: AbortSignal) => {
      const cleaned = text.trim();
      if (!cleaned || signal.aborted) return;

      const wordCount = Math.max(1, cleaned.split(/\s+/).length);
      const fallbackPauseMs = Math.min(2800, Math.max(900, wordCount * 150));

      if (speakerMutedRef.current) {
        await new Promise((r) => window.setTimeout(r, fallbackPauseMs));
        return;
      }

      // Try short-timeout /api/tts/speak first, else fall back cleanly to window.speechSynthesis
      let playedRemoteAudio = false;
      try {
        const ttsPromise = api.speakHindiAudio(cleaned.slice(0, 500));
        const res = await Promise.race([
          ttsPromise,
          new Promise<null>((r) => window.setTimeout(() => r(null), 2800)),
        ]);
        if (signal.aborted) return;
        if (res?.audioBase64 && !speakerMutedRef.current) {
          const binary = atob(res.audioBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
          const url = URL.createObjectURL(blob);
          ttsAudioUrlRef.current = url;
          const audio = new Audio(url);
          ttsAudioElRef.current = audio;

          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              if (ttsAudioElRef.current === audio) ttsAudioElRef.current = null;
              if (ttsAudioUrlRef.current === url) {
                URL.revokeObjectURL(url);
                ttsAudioUrlRef.current = null;
              }
              resolve();
            };
            const maxTimer = window.setTimeout(finish, Math.max(4500, wordCount * 480));
            const onAbort = () => {
              window.clearTimeout(maxTimer);
              try {
                audio.pause();
              } catch {
                // ignore
              }
              finish();
            };
            signal.addEventListener('abort', onAbort, { once: true });
            audio.onended = () => {
              window.clearTimeout(maxTimer);
              signal.removeEventListener('abort', onAbort);
              finish();
            };
            audio.onerror = () => {
              window.clearTimeout(maxTimer);
              signal.removeEventListener('abort', onAbort);
              finish();
            };
            void audio.play().catch(() => {
              window.clearTimeout(maxTimer);
              signal.removeEventListener('abort', onAbort);
              finish();
            });
          });
          playedRemoteAudio = true;
        }
      } catch {
        // Silent fallthrough to instant browser speechSynthesis
      }

      if (playedRemoteAudio || signal.aborted) return;

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          const safetyMs = Math.min(5200, Math.max(1100, wordCount * 280));
          const timer = window.setTimeout(finish, safetyMs);
          try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(cleaned);
            utter.lang = /[\u0900-\u097F]/.test(cleaned) ? 'hi-IN' : 'en-IN';
            utter.rate = 1.04;
            utter.onend = () => {
              window.clearTimeout(timer);
              finish();
            };
            utter.onerror = () => {
              window.clearTimeout(timer);
              finish();
            };
            window.speechSynthesis.speak(utter);
          } catch {
            window.clearTimeout(timer);
            finish();
          }
        });
      } else {
        await new Promise((r) => window.setTimeout(r, fallbackPauseMs));
      }
    },
    []
  );

  const playRestBeatsSequentially = useCallback(
    async (
      beats: SmartboardTeachingBeat[],
      hasPhotoDiagram: boolean,
      signal: AbortSignal
    ) => {
      restBeatsRef.current = beats;
      startExplanationRecordingIfNeeded();
      connectionPhaseRef.current = 'ready';
      setConnectionState('ready');
      setStatusError(null);
      setIsPreparingSolution(false);
      setIsDrawingTurn(true);

      const actionState = { lineCounter: 0, shapeIdx: 0, hasPhotoDiagram };

      for (const beat of beats) {
        if (signal.aborted) return;
        await waitWhilePaused(signal);
        if (signal.aborted) return;

        // 1) Reveal this beat's board actions in sync
        const actions = Array.isArray(beat.boardActions) ? beat.boardActions : [];
        for (let aIdx = 0; aIdx < actions.length; aIdx += 1) {
          if (signal.aborted) return;
          const cmds = convertRestBoardActionToCommands(actions[aIdx], actionState);
          for (const cmd of cmds) {
            commitLiveDrawCommand(cmd);
          }
          if (aIdx < actions.length - 1) {
            await new Promise((r) => window.setTimeout(r, 180));
          }
        }

        // 2) Record caption & speak voice synced with this beat
        if (beat.speechText?.trim()) {
          const capT = getCurrentRecordTimestamp();
          setEvents((prev) => [
            ...prev,
            {
              id: `beat-cap-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              tMs: capT,
              kind: 'caption',
              role: 'assistant',
              text: beat.speechText.trim(),
            },
          ]);
          setDurationMs((d) => Math.max(d, capT + 600));
          if (isAtLiveEdgeRef.current && !isPausedRef.current && viewModeRef.current === 'live') {
            setPlayheadMs(capT);
          }

          setIsSpeaking(true);
          await speakBeatAudio(beat.speechText, signal);
          if (!signal.aborted) {
            setIsSpeaking(false);
          }
        }
      }

      if (!signal.aborted) {
        setIsSpeaking(false);
        setIsDrawingTurn(false);
        window.setTimeout(() => persistCurrentSolution(true), 250);
      }
    },
    [
      commitLiveDrawCommand,
      getCurrentRecordTimestamp,
      persistCurrentSolution,
      speakBeatAudio,
      startExplanationRecordingIfNeeded,
      waitWhilePaused,
    ]
  );

  const connectLiveVoiceForNarration = useCallback(
    (narrationScript: string, voiceSignal: AbortSignal): Promise<void> => {
      return new Promise<void>((resolve, reject) => {
        if (voiceSignal.aborted || speakerMutedRef.current) {
          reject(new Error('Voice narration cancelled'));
          return;
        }
        closeNarrationSocket();

        const wsUrl = resolveSmartboardWsUrl({
          isEmbeddedOverlay: embeddedInNativeOverlayRef.current,
          activeApiBase: getActiveApiBaseUrl(),
        });

        let ws: WebSocket;
        try {
          ws = new WebSocket(wsUrl);
          narrationWsRef.current = ws;
        } catch (err) {
          reject(err instanceof Error ? err : new Error('WebSocket unavailable'));
          return;
        }

        let settled = false;

        const fail = (reason: string) => {
          if (narrationWsRef.current === ws) {
            narrationWsRef.current = null;
          }
          try {
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close();
            }
          } catch {
            // ignore
          }
          if (!settled) {
            settled = true;
            reject(new Error(reason));
          }
        };

        const onAbort = () => fail('Voice connection timed out');
        voiceSignal.addEventListener('abort', onAbort, { once: true });

        ws.onopen = () => {
          if (voiceSignal.aborted || narrationWsRef.current !== ws) {
            fail('Aborted');
            return;
          }
          ws.send(
            JSON.stringify({
              type: 'config',
              studentContext: studentContextRef.current,
              voiceName: 'Puck',
            })
          );
        };

        ws.onmessage = (evt) => {
          if (narrationWsRef.current !== ws) return;
          try {
            const msg = JSON.parse(String(evt.data || '{}')) as {
              type?: string;
              data?: string;
              message?: string;
            };
            if (msg.type === 'ready') {
              ws.send(JSON.stringify({ type: 'narrate', text: narrationScript }));
            } else if (msg.type === 'audio' && msg.data) {
              if (!settled) {
                settled = true;
                voiceSignal.removeEventListener('abort', onAbort);
                resolve();
              }
              if (!isPausedRef.current && viewModeRef.current === 'live' && !speakerMutedRef.current) {
                playPcm24kNow(msg.data);
              }
            } else if (msg.type === 'turn_complete') {
              voiceSignal.removeEventListener('abort', onAbort);
              if (narrationWsRef.current === ws) {
                narrationWsRef.current = null;
              }
              try {
                ws.close();
              } catch {
                // ignore
              }
            } else if (msg.type === 'error' || msg.type === 'closed') {
              voiceSignal.removeEventListener('abort', onAbort);
              fail(msg.message || 'Live voice unavailable');
            }
          } catch {
            // ignore malformed narration packets
          }
        };

        ws.onerror = () => {
          voiceSignal.removeEventListener('abort', onAbort);
          fail('Live voice connection error');
        };

        ws.onclose = () => {
          voiceSignal.removeEventListener('abort', onAbort);
          if (!settled) {
            fail('Live voice socket closed');
          }
        };
      });
    },
    [closeNarrationSocket, playPcm24kNow]
  );

  const {
    animateStatus,
    animationData,
    showAnimationView,
    setShowAnimationView,
    resetAnimationState,
    syncCachedAnimationForQuestion,
    startVoiceForNarration,
    handleAnimateButtonClick,
    regenerateAnimation,
  } = useSmartboardController(connectLiveVoiceForNarration);

  const runRestSmartboardSolve = useCallback(
    async (
      questionText: string,
      userInstructionText: string,
      safeImgs: WhiteboardInitialImage[],
      signal: AbortSignal
    ) => {
      connectionPhaseRef.current = 'connecting';
      setConnectionState('connecting');
      setStatusError(null);
      setIsPreparingSolution(true);
      restLessonFailedRef.current = false;

      const langHint = `${userInstructionText} ${studentContextRef.current?.language || ''}`.toLowerCase();
      const language: 'hi' | 'hinglish' | 'en' = /\benglish\b|^en$/i.test(langHint.trim())
        ? 'en'
        : /\bhindi\b|^hi$/i.test(langHint.trim())
          ? 'hi'
          : 'hinglish';

      try {
        const result = await fetchSmartboardSolution(questionText, language, signal, {
          images: safeImgs,
          userInstruction: userInstructionText || undefined,
          studentContext: studentContextRef.current,
          isEmbeddedOverlay: embeddedInNativeOverlayRef.current,
        });
        if (signal.aborted) return;

        const cleanQ = (result.questionClean || questionText || 'Image Question').trim();
        setActiveQuestion(cleanQ);
        syncCachedAnimationForQuestion(cleanQ);
        setSubjectTag(result.subject || studentContextRef.current?.subject || 'General');

        const prep = mapSolveResultToPreparedSolution(result);
        preparedSolutionRef.current = prep;
        setPreparedSolution(prep);
        setIsPreparingSolution(false);
        connectionPhaseRef.current = 'ready';
        setConnectionState('ready');
        setStatusError(null);

        clearFallbackTimers();
        startExplanationRecordingIfNeeded();
        setIsDrawingTurn(true);

        commitLiveDrawCommand({
          type: 'set_question_text',
          questionText: cleanQ,
          subjectTag: result.subject || undefined,
        });

        const plannedLines = getPlannedLinesFromPrepared(prep);
        if (plannedLines.length > 0) {
          plannedLines.forEach((line, idx) => {
            const tid = window.setTimeout(() => {
              if (signal.aborted) return;
              commitLiveDrawCommand({
                type: 'write_board_line',
                id: line.id,
                lineNumber: idx + 1,
                kind: line.kind,
                text: line.text,
                color: line.color,
                speakKeywords: line.speakKeywords,
              });
              if (idx === plannedLines.length - 1) {
                setIsDrawingTurn(false);
                if (result.narrationScript) {
                  const capT = getCurrentRecordTimestamp();
                  setEvents((prev) => [
                    ...prev,
                    {
                      id: `solve-cap-${Date.now()}`,
                      tMs: capT,
                      kind: 'caption',
                      role: 'assistant',
                      text: result.narrationScript,
                    },
                  ]);
                  setDurationMs((d) => Math.max(d, capT + 600));
                }
                window.setTimeout(() => persistCurrentSolution(true), 200);
              }
            }, idx * 240);
            fallbackTimersRef.current.push(tid);
          });
        } else {
          setIsDrawingTurn(false);
          window.setTimeout(() => persistCurrentSolution(true), 200);
        }

        // Decoupled optional voice narration (12s WS timeout -> browser TTS fallback; never blocks text/board)
        if (!speakerMutedRef.current && result.narrationScript) {
          startVoiceForNarration(result.narrationScript, true);
        }
      } catch (err: unknown) {
        if (signal.aborted || (err as { name?: string })?.name === 'AbortError') return;
        restLessonFailedRef.current = true;
        setIsPreparingSolution(false);
        setIsDrawingTurn(false);
        connectionPhaseRef.current = 'error';
        setConnectionState('error');
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Solution generate karne me problem aayi. Kripya Retry karein.';
        setStatusError(msg);
      }
    },
    [
      clearFallbackTimers,
      commitLiveDrawCommand,
      getCurrentRecordTimestamp,
      persistCurrentSolution,
      startExplanationRecordingIfNeeded,
      startVoiceForNarration,
      syncCachedAnimationForQuestion,
    ]
  );

  const handleRetrySolve = useCallback(() => {
    fallbackTriggeredRef.current = false;
    completionTriggeredRef.current = false;
    setStatusError(null);
    const imgs = (initialImagesRef.current || []).filter((i) => i?.data).slice(0, 4);
    const retrySep = separateImagePromptInstruction(initialPromptRef.current, imgs.length > 0);
    const retryPrompt = activeQuestionRef.current.trim() || retrySep.questionCardFallback;
    restPlaybackAbortRef.current?.abort();
    const retryCtrl = new AbortController();
    restPlaybackAbortRef.current = retryCtrl;
    void (
      imgs.length > 0
        ? Promise.all(imgs.map((img) => compressImageForLiveSocket(img, 1024, 0.72)))
        : Promise.resolve<WhiteboardInitialImage[]>([])
    ).then((safeImgs) => {
      if (retryCtrl.signal.aborted) return;
      void runRestSmartboardSolve(retryPrompt, retrySep.userInstruction, safeImgs, retryCtrl.signal);
    });
  }, [runRestSmartboardSolve]);

  const launchRestLiveLesson = runRestSmartboardSolve;

  const connectLiveSocket = useCallback(
    (
      promptOnReady?: {
        text: string;
        images?: WhiteboardInitialImage[];
        blueprint?: LivePromptBlueprint;
      },
      onSocketReady?: (ws: WebSocket) => void
    ) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        onSocketReady?.(wsRef.current);
        if (promptOnReady) {
          void sendPromptOverSocket(
            wsRef.current,
            promptOnReady.text,
            promptOnReady.images,
            promptOnReady.blueprint,
            { isInitialSessionPrompt: true }
          );
        }
        return;
      }

      closeSocketOnly();
      const attemptEpoch = wsAttemptEpochRef.current;
      const wakeController = new AbortController();
      wakeAbortRef.current = wakeController;
      connectionPhaseRef.current = 'connecting';
      setConnectionState('connecting');
      setStatusError(null);

      const openAfterWake = async () => {
        const envOverrides = {
          isEmbeddedOverlay: embeddedInNativeOverlayRef.current,
          activeApiBase: getActiveApiBaseUrl(),
        };
        const backendHttpUrl = resolveSmartboardBackendHttpUrl(envOverrides);

        // Pre-wake Render Free Tier /api/health (up to 2 automatic retries over 15s) before opening WS
        await wakeBackendHealth(backendHttpUrl, {
          maxRetries: 2,
          totalBudgetMs: 15_000,
          retryDelayMs: 1500,
          signal: wakeController.signal,
        });
        if (wakeAbortRef.current === wakeController) {
          wakeAbortRef.current = null;
        }

        if (wakeController.signal.aborted || wsAttemptEpochRef.current !== attemptEpoch) {
          return;
        }

        const wsUrl = resolveSmartboardWsUrl(envOverrides);
        let ws: WebSocket;
        try {
          ws = new WebSocket(wsUrl);
          wsRef.current = ws;
        } catch {
          connectionPhaseRef.current = 'ready';
          setConnectionState('ready');
          setStatusError(null);
          return;
        }

        let sentInitial = false;
        let retryQueuedForThisWs = false;

        const scheduleSingleWsRetry = (): boolean => {
          if (retryQueuedForThisWs) return true;
          const writtenLines = countWrittenSolutionLines(eventsRef.current);
          const spec = promptOnReady || initialPromptSpecRef.current;
          if (writtenLines === 0 && spec && wsRetryCountRef.current < 1) {
            wsRetryCountRef.current += 1;
            retryQueuedForThisWs = true;
            retryScheduledRef.current = true;
            connectionPhaseRef.current = 'connecting';
            setConnectionState('connecting');
            setStatusError(null);
            if (wsRetryTimerRef.current !== null) {
              window.clearTimeout(wsRetryTimerRef.current);
            }
            wsRetryTimerRef.current = window.setTimeout(() => {
              wsRetryTimerRef.current = null;
              retryScheduledRef.current = false;
              if (wsAttemptEpochRef.current !== attemptEpoch) return;
              const hadAlreadyDispatched = initialPromptDispatchedRef.current;
              initialPromptDispatchedRef.current = false;
              if (onSocketReady && !hadAlreadyDispatched) {
                connectLiveSocket(undefined, onSocketReady);
              } else {
                const latestSpec = initialPromptSpecRef.current || spec;
                connectLiveSocket({
                  text: latestSpec.text,
                  images: latestSpec.images,
                  blueprint: latestBlueprintRef.current || latestSpec.blueprint,
                });
              }
            }, 1500);
            return true;
          }
          return false;
        };

        ws.onopen = () => {
          if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
          const userKey = getPersonalGeminiKey();
          ws.send(
            JSON.stringify({
              type: 'config',
              studentContext: studentContextRef.current,
              voiceName: 'Puck',
              ...(userKey ? { userApiKey: userKey } : {}),
            })
          );
        };

        ws.onmessage = (evt) => {
          if (wsRef.current !== ws) return;
          try {
            const msg = JSON.parse(String(evt.data || '{}')) as {
              type?: string;
              command?: WhiteboardDrawCommand;
              data?: string;
              role?: 'user' | 'assistant';
              text?: string;
              message?: string;
              model?: string;
              code?: number | string | null;
              reason?: string;
              fallbackSuggested?: boolean;
            };

            if (msg.type === 'ready') {
              lastLiveErrorDetailRef.current = null;
              retryScheduledRef.current = false;
              connectionPhaseRef.current = 'ready';
              setConnectionState('ready');
              setStatusError(null);
              liveConnectedForSessionRef.current = true;
              onSocketReady?.(ws);
              if (!sentInitial && promptOnReady) {
                sentInitial = true;
                void sendPromptOverSocket(
                  ws,
                  promptOnReady.text,
                  promptOnReady.images,
                  promptOnReady.blueprint,
                  { isInitialSessionPrompt: true }
                );
              }
            } else if (msg.type === 'draw_command' && msg.command) {
              const cmd = msg.command;
              // ANTI-GLITCH GUARD: NEVER wipe the board mid-solution when commands already exist!
              if (cmd.type === 'clear_board') {
                return;
              }
              setStatusError(null);
              if (cmd.type === 'set_question_text') {
                // Extracting/setting the question header must NOT start the explanation recording clock!
                if (cmd.questionText) setActiveQuestion(cmd.questionText);
                if (cmd.subjectTag) setSubjectTag(cmd.subjectTag);
                const tMs = recordingStartedRef.current ? getCurrentRecordTimestamp() : 0;
                const drawEvt: WhiteboardTimelineEvent = {
                  id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  tMs,
                  kind: 'draw_command',
                  command: cmd,
                };
                setEvents((prev) => [...prev, drawEvt]);
                return;
              }
              // Real explanation drawing/writing started — route through VoicePacedBoardQueue so strokes pace with voice!
              cancelTurnWatchdogs();
              startExplanationRecordingIfNeeded();
              const queue = getBoardActionQueue();
              queue.enqueue({
                id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                type: cmd.type as QueuedBoardActionType,
                payload: cmd as unknown as Record<string, unknown>,
                command: cmd,
              });
            } else if (msg.type === 'audio' && msg.data) {
              setStatusError(null);
              cancelTurnWatchdogs();
              startExplanationRecordingIfNeeded();
              const tMs = getCurrentRecordTimestamp();
              // Estimate duration of 24kHz PCM16 mono chunk
              const approxBytes = Math.floor((msg.data.length * 3) / 4);
              const chunkDurMs = Math.max(20, Math.round((approxBytes / 2 / 24000) * 1000));
              audioChunksRef.current.push({
                tMs,
                durationMs: chunkDurMs,
                pcmBase64: msg.data,
              });
              setDurationMs((d) => Math.max(d, tMs + chunkDurMs));

              if (isPausedRef.current || viewModeRef.current !== 'live' || !isAtLiveEdgeRef.current) {
                // Buffer live audio while paused or viewing Steps/Solution so resuming plays cleanly
                if (pendingLiveAudioRef.current.length < 240) {
                  pendingLiveAudioRef.current.push(msg.data);
                }
              } else {
                setPlayheadMs(tMs);
                playPcm24kNow(msg.data);
              }
            } else if (msg.type === 'interrupted') {
              // ONLY cut off playback when the student's microphone is actually ON!
              // Prevents spurious VAD/background interruptions from stopping the solution halfway.
              if (micActiveRef.current) {
                stopAudioPlayback();
                setIsDrawingTurn(false);
              }
            } else if (msg.type === 'transcript' && msg.text) {
              const role = msg.role === 'user' ? 'user' : 'assistant';
              const chunk = msg.text;
              if (role === 'assistant') {
                cancelTurnWatchdogs();
                startExplanationRecordingIfNeeded();
              }
              const tMs = recordingStartedRef.current ? getCurrentRecordTimestamp() : 0;
              setEvents((prev) => {
                const last = prev[prev.length - 1];
                if (last && last.kind === 'caption' && last.role === role && tMs - last.tMs < 2400) {
                  return [
                    ...prev.slice(0, -1),
                    { ...last, text: `${last.text}${chunk}` },
                  ];
                }
                return [
                  ...prev,
                  {
                    id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    tMs,
                    kind: 'caption',
                    role,
                    text: chunk,
                  },
                ];
              });
              if (recordingStartedRef.current) {
                setDurationMs((d) => Math.max(d, tMs + 400));
                if (isAtLiveEdgeRef.current && !isPausedRef.current && viewModeRef.current === 'live') {
                  setPlayheadMs(tMs);
                }
              }
            } else if (msg.type === 'turn_complete') {
              // IMPORTANT: Gemini 4 Live with NON_BLOCKING tools emits intermediate turn_complete
              // packets after each tool call BEFORE speaking or moving to the next step!
              // Debounce turn completion until audio finishes + 3.8s of genuine silence so we NEVER
              // interrupt the teacher mid-explanation!
              if (turnIdleTimerRef.current !== null) {
                window.clearTimeout(turnIdleTimerRef.current);
              }
              const audioTailMs =
                playbackCtxRef.current && playbackCtxRef.current.state !== 'closed'
                  ? Math.max(
                      0,
                      Math.round((nextPlayTimeRef.current - playbackCtxRef.current.currentTime) * 1000)
                    )
                  : 0;
              const waitMs = Math.min(9000, audioTailMs + 3800);

              turnIdleTimerRef.current = window.setTimeout(() => {
                turnIdleTimerRef.current = null;
                if (wsRef.current !== ws) return;

                if (recordingStartedRef.current) {
                  const finalT = getCurrentRecordTimestamp();
                  setDurationMs((d) => Math.max(d, finalT));
                  if (isAtLiveEdgeRef.current && !isPausedRef.current) {
                    setPlayheadMs(finalT);
                  }
                }

                // Flush any queued board actions before counting written lines
                boardActionQueueRef.current?.flush();
                const writtenLines = countWrittenSolutionLines(eventsRef.current);
                const plannedLines = getPlannedLinesFromPrepared(preparedSolutionRef.current);

                if (plannedLines.length > 0 && writtenLines < plannedLines.length) {
                  if (
                    autoContinueCountRef.current < 2 &&
                    ws.readyState === WebSocket.OPEN &&
                    !completionTriggeredRef.current &&
                    !micActiveRef.current
                  ) {
                    autoContinueCountRef.current += 1;
                    const remainingPlanned = plannedLines.slice(writtenLines);
                    const nextLineNum = writtenLines + 1;
                    void sendPromptOverSocket(
                      ws,
                      `Continue solving immediately from line ${nextLineNum}. Call write_board_line for each remaining step through the final answer while speaking smoothly.`,
                      [],
                      {
                        isContinuation: true,
                        hasPhotoDiagram: Boolean(questionImageUrlRef.current),
                        plannedLines: remainingPlanned.map((l, i) => ({
                          id: l.id,
                          lineNumber: nextLineNum + i,
                          kind: l.kind,
                          text: l.text,
                        })),
                        finalAnswer: preparedSolutionRef.current?.finalAnswer,
                      }
                    );
                    return;
                  }
                  completeRemainingLinesFromPrepared(audioChunksRef.current.length === 0);
                  return;
                }

                if (writtenLines === 0 && plannedLines.length === 0) {
                  const spec = promptOnReady || initialPromptSpecRef.current;
                  if (spec && !fallbackTriggeredRef.current) {
                    void runRestFallbackLesson(spec.text, spec.images);
                    return;
                  }
                }

                setIsDrawingTurn(false);
                window.setTimeout(() => persistCurrentSolution(true), 250);
              }, waitMs);
            } else if (msg.type === 'live_error') {
              const parts: string[] = [];
              if (msg.code !== undefined && msg.code !== null && String(msg.code).trim()) {
                parts.push(String(msg.code));
              }
              if (msg.reason && String(msg.reason).trim()) {
                parts.push(String(msg.reason).trim());
              } else if (msg.model) {
                parts.push(`${msg.model} failed`);
              }
              const detail = parts.join(': ').slice(0, 120);
              if (detail) {
                lastLiveErrorDetailRef.current = detail;
              }
              console.warn('[Smartboard Live Error]', {
                model: msg.model,
                code: msg.code,
                reason: msg.reason,
              });
            } else if (msg.type === 'closed') {
              // Upstream Gemini Live session closed cleanly or unexpectedly — finish any remaining steps!
              cancelTurnWatchdogs();
              liveConnectedForSessionRef.current = false;
              if (!lastLiveErrorDetailRef.current && (msg.code || msg.reason)) {
                const info = [msg.code, msg.reason].filter(Boolean).join(': ').slice(0, 120);
                if (info) lastLiveErrorDetailRef.current = info;
              }
              if (scheduleSingleWsRetry()) return;
              connectionPhaseRef.current = 'error';
              const writtenLines = countWrittenSolutionLines(eventsRef.current);
              const spec = promptOnReady || initialPromptSpecRef.current;
              const completedFromPrep = completeRemainingLinesFromPrepared(
                audioChunksRef.current.length === 0
              );
              if (completedFromPrep) return;
              if (writtenLines === 0 && spec && !fallbackTriggeredRef.current) {
                void runRestFallbackLesson(spec.text, spec.images);
                return;
              }
              setIsDrawingTurn(false);
            } else if (msg.type === 'error') {
              cancelTurnWatchdogs();
              const errDetail =
                lastLiveErrorDetailRef.current ||
                [msg.code, msg.message].filter(Boolean).join(': ').slice(0, 120) ||
                'Backend waking up...';
              lastLiveErrorDetailRef.current = errDetail;
              if (scheduleSingleWsRetry()) return;
              connectionPhaseRef.current = 'error';
              const writtenLines = countWrittenSolutionLines(eventsRef.current);
              const spec = promptOnReady || initialPromptSpecRef.current;
              const completedFromPrep = completeRemainingLinesFromPrepared(
                audioChunksRef.current.length === 0
              );
              if (completedFromPrep) {
                return;
              }
              if (writtenLines === 0 && spec && !fallbackTriggeredRef.current) {
                void runRestFallbackLesson(spec.text, spec.images);
              } else {
                setConnectionState('ready');
                setIsDrawingTurn(false);
                setStatusError(null);
              }
            }
          } catch {
            // ignore malformed packets
          }
        };

        ws.onerror = () => {
          if (wsRef.current !== ws) return;
          cancelTurnWatchdogs();
          if (!lastLiveErrorDetailRef.current) {
            lastLiveErrorDetailRef.current = 'Backend waking up...';
          }
          if (scheduleSingleWsRetry()) return;
          connectionPhaseRef.current = 'error';
          const writtenLines = countWrittenSolutionLines(eventsRef.current);
          const spec = promptOnReady || initialPromptSpecRef.current;
          const completedFromPrep = completeRemainingLinesFromPrepared(
            audioChunksRef.current.length === 0
          );
          if (completedFromPrep) return;
          if (writtenLines === 0 && spec && !fallbackTriggeredRef.current) {
            void runRestFallbackLesson(spec.text, spec.images);
            return;
          }
          setConnectionState('ready');
          setIsDrawingTurn(false);
          setStatusError(null);
        };

        ws.onclose = (closeEv) => {
          if (wsRef.current !== ws) return;
          cancelTurnWatchdogs();
          liveConnectedForSessionRef.current = false;
          if (!lastLiveErrorDetailRef.current && closeEv && closeEv.code !== 1000) {
            lastLiveErrorDetailRef.current =
              closeEv.code === 1006
                ? '1006: Backend waking up...'
                : `${closeEv.code}${closeEv.reason ? `: ${closeEv.reason}` : ''}`.slice(0, 120);
          }
          if (scheduleSingleWsRetry() || retryScheduledRef.current) return;
          connectionPhaseRef.current = 'error';
          const writtenLines = countWrittenSolutionLines(eventsRef.current);
          const spec = promptOnReady || initialPromptSpecRef.current;
          const completedFromPrep = completeRemainingLinesFromPrepared(
            audioChunksRef.current.length === 0
          );
          if (completedFromPrep) return;
          if (writtenLines === 0 && spec && !fallbackTriggeredRef.current) {
            void runRestFallbackLesson(spec.text, spec.images);
            return;
          }
          setIsDrawingTurn(false);
        };
      };

      void openAfterWake();
    },
    [
      cancelTurnWatchdogs,
      closeSocketOnly,
      completeRemainingLinesFromPrepared,
      getBoardActionQueue,
      getCurrentRecordTimestamp,
      persistCurrentSolution,
      playPcm24kNow,
      runRestFallbackLesson,
      sendPromptOverSocket,
      startExplanationRecordingIfNeeded,
      stopAudioPlayback,
    ]
  );

  // Stable session key: changes ONLY when modal opens for a genuinely new question or saved solution!
  const sessionOpenKey = useMemo(() => {
    if (!isOpen) return '';
    if (savedSolution?.id) return `saved:${savedSolution.id}`;
    const firstImgSig = initialImages[0]?.data ? initialImages[0].data.slice(0, 32) : '';
    return `live:${initialPrompt.trim()}|${firstImgSig}`;
  }, [isOpen, savedSolution?.id, initialPrompt, initialImages]);

  // Master Session Lifecycle — strictly keyed ONLY on [isOpen, sessionOpenKey] so parent re-renders NEVER glitch!
  useEffect(() => {
    if (!isOpen || !sessionOpenKey) return;

    let cancelled = false;
    const restController = new AbortController();
    restPlaybackAbortRef.current = restController;
    const saved = savedSolutionRef.current;
    const prompt = initialPromptRef.current.trim();
    const imgs = (initialImagesRef.current || []).filter((i) => i?.data).slice(0, 4);

    // Reset clean session state & abort any in-flight animation request from prior question
    resetAnimationState();
    setStatusError(null);
    lastLiveErrorDetailRef.current = null;
    setViewMode('live');
    setIsPaused(false);
    setIsScrubbing(false);
    setSavedNotice(false);
    setUsingFallbackLesson(false);
    setSubjectTag(studentContextRef.current?.subject || '');
    fallbackTriggeredRef.current = false;
    completionTriggeredRef.current = false;
    autoContinueCountRef.current = 0;
    wsRetryCountRef.current = 0;
    initialPromptDispatchedRef.current = false;
    initialPromptSocketsRef.current = new WeakSet();
    connectionPhaseRef.current = 'idle';
    latestBlueprintRef.current = undefined;
    initialPromptSpecRef.current = null;
    restBeatsRef.current = [];
    restLessonFailedRef.current = false;
    clearFallbackTimers();
    audioChunksRef.current = [];
    pendingLiveAudioRef.current = [];
    replayAudioPlayedIdxRef.current = 0;

    if (saved) {
      // SAVED VIDEO REPLAY MODE: load recording & play smoothly from 00:00 like a classroom video!
      sessionIdRef.current = saved.id;
      const totalDur = Math.max(saved.durationMs || 4000, 1000);
      recordingStartedRef.current = true;
      setIsRecordingStarted(true);
      recordStartPerfRef.current = performance.now() - totalDur;
      recordedElapsedMsRef.current = totalDur;
      setActiveQuestion(saved.question);
      setQuestionImageUrl(saved.imageDataUrl || null);
      setPreparedSolution(saved.preparedSolution);
      setSubjectTag(saved.preparedSolution?.subjectTag || saved.studentContext?.subject || '');
      setIsPreparingSolution(false);
      setEvents(saved.events || []);
      setDurationMs(totalDur);
      setPlayheadMs(0);
      setIsAtLiveEdge(false);
      setConnectionState('idle');
      setIsDrawingTurn(false);
      setReplaySeed((s) => s + 1);
    } else {
      // FRESH CLASSROOM SESSION — Single Fast 6-Model REST Waterfall (/api/smartboard/solve)
      // + Decoupled Optional Voice Narration (12s WS timeout -> browser TTS fallback)
      sessionIdRef.current = `wbsol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      recordingStartedRef.current = false;
      setIsRecordingStarted(false);
      recordStartPerfRef.current = 0;
      recordedElapsedMsRef.current = 0;
      const rawFirstImg = imgs[0];
      const imgUrl = rawFirstImg
        ? rawFirstImg.data.startsWith('data:')
          ? rawFirstImg.data
          : `data:${rawFirstImg.mimeType || 'image/jpeg'};base64,${rawFirstImg.data}`
        : null;
      const sep = separateImagePromptInstruction(prompt, imgs.length > 0);
      setActiveQuestion(sep.questionCardFallback);
      setQuestionImageUrl(imgUrl);
      setPreparedSolution(null);
      preparedSolutionRef.current = null;
      setEvents([]);
      setDurationMs(0);
      setPlayheadMs(0);
      setIsAtLiveEdge(true);
      setIsDrawingTurn(false);

      const preparedImgsPromise =
        imgs.length > 0
          ? Promise.all(imgs.map((img) => compressImageForLiveSocket(img, 1024, 0.72)))
          : Promise.resolve<WhiteboardInitialImage[]>([]);

      if (prompt || imgs.length > 0) {
        setIsPreparingSolution(true);
        initialPromptSpecRef.current = {
          text: sep.questionCardFallback,
          images: imgs,
          blueprint: sep.userInstruction
            ? { userInstruction: sep.userInstruction, hasPhotoDiagram: imgs.length > 0 }
            : { hasPhotoDiagram: imgs.length > 0 },
        };

        void preparedImgsPromise.then((safeImgs) => {
          if (cancelled || restController.signal.aborted) return;
          void runRestSmartboardSolve(
            sep.questionCardFallback || prompt,
            sep.userInstruction,
            safeImgs,
            restController.signal
          );
        });
      }
    }

    return () => {
      cancelled = true;
      restController.abort();
      if (restPlaybackAbortRef.current === restController) {
        restPlaybackAbortRef.current = null;
      }
      resetAnimationState();
      clearFallbackTimers();
      persistCurrentSolution(false);
      stopMicrophone();
      stopAudioPlayback();
      closeSocketOnly();
      if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
        try {
          void playbackCtxRef.current.close();
        } catch {
          // ignore
        }
        playbackCtxRef.current = null;
      }
    };
  }, [
    isOpen,
    sessionOpenKey,
    clearFallbackTimers,
    closeSocketOnly,
    persistCurrentSolution,
    resetAnimationState,
    runRestSmartboardSolve,
    stopAudioPlayback,
    stopMicrophone,
  ]);

  // Smooth Video-Like Timeline Playback Clock (advances playhead when watching scrubbed replay or saved video!)
  useEffect(() => {
    if (!isOpen || viewMode !== 'live' || isPaused || isScrubbing) return;

    // When live-recording at the live edge, tick duration/playhead ONLY AFTER explanation recording starts!
    if (isAtLiveEdge) {
      if (!isRecordingStarted || (!isDrawingTurn && !isSpeaking)) return;
      const timer = window.setInterval(() => {
        const nowT = getCurrentRecordTimestamp();
        setDurationMs((d) => Math.max(d, nowT));
        setPlayheadMs(nowT);
      }, 250);
      return () => window.clearInterval(timer);
    }

    // Video replay mode (scrubbed back OR playing a saved recording): advance smoothly at 1x speed (~8Hz UI tick)
    let lastTick = performance.now();

    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(350, Math.max(0, now - lastTick));
      lastTick = now;

      const prev = playheadMsRef.current;
      const next = prev + dt;

      // Play synchronized recorded PCM audio chunks whose timestamp falls within [prev, next]
      const chunks = audioChunksRef.current;
      while (
        replayAudioPlayedIdxRef.current < chunks.length &&
        chunks[replayAudioPlayedIdxRef.current].tMs <= next
      ) {
        const ch = chunks[replayAudioPlayedIdxRef.current];
        replayAudioPlayedIdxRef.current += 1;
        if (ch.tMs >= prev - 180) {
          playPcm24kNow(ch.pcmBase64);
        }
      }

      if (next >= durationMs) {
        playheadMsRef.current = durationMs;
        setPlayheadMs(durationMs);
        if (liveConnectedForSessionRef.current) {
          setIsAtLiveEdge(true);
        } else {
          setIsPaused(true);
        }
        window.clearInterval(timer);
        return;
      }

      playheadMsRef.current = next;
      setPlayheadMs(next);
    }, 120);

    return () => window.clearInterval(timer);
  }, [
    isOpen,
    viewMode,
    isPaused,
    isScrubbing,
    isAtLiveEdge,
    isRecordingStarted,
    isDrawingTurn,
    isSpeaking,
    durationMs,
    getCurrentRecordTimestamp,
    playPcm24kNow,
  ]);

  // Reconstruct exact visible commands, captions, and voice-sync speech state at current timeline `playheadMs`!
  const { visibleCommands, visibleCaptions, stepMarkers, assistantSpeechText, recentSpeechChunk } =
    useMemo(() => {
      const cutoff = isAtLiveEdge && !isScrubbing ? Number.MAX_SAFE_INTEGER : playheadMs;
      const cmds: WhiteboardDrawCommand[] = [];
      const caps: Array<{ role: 'user' | 'assistant'; text: string }> = [];
      const assistantChunks: string[] = [];
      const markers: number[] = [];

      for (const evt of events) {
        if (evt.kind === 'draw_command') {
          markers.push(evt.tMs);
          if (evt.tMs <= cutoff) {
            cmds.push(evt.command);
          }
        } else if (evt.kind === 'caption' && evt.tMs <= cutoff) {
          caps.push({ role: evt.role, text: evt.text });
          if (evt.role === 'assistant') {
            assistantChunks.push(evt.text);
          }
        }
      }
      return {
        visibleCommands: cmds,
        visibleCaptions: caps,
        stepMarkers: markers,
        assistantSpeechText: assistantChunks.join(' '),
        recentSpeechChunk: assistantChunks.slice(-2).join(' '),
      };
    }, [events, playheadMs, isAtLiveEdge, isScrubbing]);

  useEffect(() => {
    captionsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleCaptions.length]);

  // ========================================================================
  // PAUSE / RESUME & TOP MODE TOGGLE HANDLERS (Steps / Solution / Live)
  // ========================================================================
  const pausePlaybackAndLive = useCallback(() => {
    setIsPaused(true);
    if (playbackCtxRef.current && playbackCtxRef.current.state === 'running') {
      void playbackCtxRef.current.suspend();
    }
    if (ttsAudioElRef.current && !ttsAudioElRef.current.paused) {
      try {
        ttsAudioElRef.current.pause();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore
      }
    }
  }, []);

  const resumePlaybackAndLive = useCallback(() => {
    setIsPaused(false);
    if (playbackCtxRef.current && playbackCtxRef.current.state === 'suspended') {
      void playbackCtxRef.current.resume();
    }
    if (ttsAudioElRef.current && ttsAudioElRef.current.paused) {
      try {
        void ttsAudioElRef.current.play();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }
    }
    if (isAtLiveEdgeRef.current && pendingLiveAudioRef.current.length > 0) {
      const queued = pendingLiveAudioRef.current.splice(0, 60);
      for (const chunk of queued) {
        playPcm24kNow(chunk);
      }
    }
  }, [playPcm24kNow]);

  const handleSwitchMode = (target: WhiteboardViewMode) => {
    // Switching tabs always exits animation view cleanly without discarding cached animation
    setShowAnimationView(false);
    if (target === 'steps' || target === 'solution') {
      pausePlaybackAndLive();
      setViewMode(target);
      return;
    }
    // Switching back to Live Solution -> resume paused live session!
    setViewMode('live');
    resumePlaybackAndLive();
  };

  const handleTogglePlayPause = () => {
    if (viewMode !== 'live') {
      handleSwitchMode('live');
      return;
    }
    if (isPaused) {
      if (!isAtLiveEdge && playheadMs >= durationMs - 80 && durationMs > 0) {
        // Restart from 00:00 if video reached the end
        seekTimelineTo(0, false);
      }
      resumePlaybackAndLive();
    } else {
      pausePlaybackAndLive();
    }
  };

  const seekTimelineTo = useCallback(
    (targetMs: number, keepPaused?: boolean) => {
      const clamped = Math.max(0, Math.min(durationMs, Math.round(targetMs)));
      stopAudioPlayback();
      setPlayheadMs(clamped);
      const nearEnd = durationMs > 0 && durationMs - clamped <= 350 && liveConnectedForSessionRef.current;
      setIsAtLiveEdge(nearEnd);
      // Reposition replay audio pointer to first chunk >= clamped
      const idx = audioChunksRef.current.findIndex((c) => c.tMs >= clamped);
      replayAudioPlayedIdxRef.current = idx >= 0 ? idx : audioChunksRef.current.length;
      if (typeof keepPaused === 'boolean') {
        setIsPaused(keepPaused);
      }
    },
    [durationMs, stopAudioPlayback]
  );

  const toggleMic = async () => {
    if (micActive) {
      stopMicrophone();
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'end_turn' }));
      }
      return;
    }

    try {
      // Explicit Mic tap stops REST beat player & opens Live Voice WS for real-time voice barge-in!
      restPlaybackAbortRef.current?.abort();
      if (!liveConnectedForSessionRef.current) {
        connectLiveSocket();
      }
      setViewMode('live');
      setIsAtLiveEdge(true);
      setIsPaused(false);
      stopAudioPlayback();

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      micCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      micProcessorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        const channel = ev.inputBuffer.getChannelData(0);
        const pcmB64 = downsampleTo16kPcmBase64(channel, ctx.sampleRate);
        wsRef.current.send(JSON.stringify({ type: 'audio', audio: pcmB64 }));
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setMicActive(true);
    } catch {
      setStatusError('Microphone permission is required for live voice tutoring.');
    }
  };

  const handleFollowUpSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = followUpInput.trim();
    if (!text) return;
    setFollowUpInput('');
    setViewMode('live');
    setIsPaused(false);
    setIsAtLiveEdge(true);
    resetAnimationState();

    const contextualFollowUp = activeQuestionRef.current
      ? `Regarding this question ("${activeQuestionRef.current}"), the student asks: ${text}`
      : text;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      sendPromptOverSocket(wsRef.current, contextualFollowUp);
    } else {
      restPlaybackAbortRef.current?.abort();
      stopAudioPlayback();
      closeNarrationSocket();
      const ctrl = new AbortController();
      restPlaybackAbortRef.current = ctrl;
      setPreparedSolution(null);
      preparedSolutionRef.current = null;
      setEvents([]);
      setDurationMs(0);
      setPlayheadMs(0);
      void runRestSmartboardSolve(contextualFollowUp, '', [], ctrl.signal);
    }
  };

  const handleCloseClean = () => {
    persistCurrentSolution(false);
    onClose();
  };

  if (!isOpen) return null;

  const hasAssistantTopBar = Boolean(onTalkLive || onSelectFromScreen || onAskInApp || onMinimize);
  const safeSliderMax = Math.max(durationMs, 1000);
  const safeSliderVal = Math.min(safeSliderMax, playheadMs);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Interactive AI Whiteboard Tutor"
      data-testid="whiteboard-tutor-modal"
      className={
        embeddedInNativeOverlay
          ? 'fixed inset-0 z-[75] flex flex-col bg-transparent p-0'
          : 'fixed inset-0 z-[75] flex flex-col justify-end bg-[#040210]/75 p-1 backdrop-blur-md sm:items-center sm:justify-center sm:p-3'
      }
      onClick={(e) => {
        if (!embeddedInNativeOverlay && e.target === e.currentTarget) handleCloseClean();
      }}
    >
      <div
        className={
          embeddedInNativeOverlay
            ? 'flex h-full w-full flex-col'
            : 'flex w-full max-w-5xl flex-col gap-1.5'
        }
      >
        {/* Floating Device Assistant Pop-Up Top Bar (Soft Red-Pink / Crimson Glass matching Android pop-up!) */}
        {hasAssistantTopBar && !embeddedInNativeOverlay && (
          <div
            data-testid="whiteboard-assistant-topbar"
            className="flex w-full items-center gap-1.5 rounded-2xl border border-rose-400/40 bg-[#230917]/95 px-2 py-1.5 shadow-[0_8px_28px_rgba(12,2,10,0.82)] backdrop-blur-xl"
          >
            {onTalkLive && (
              <button
                type="button"
                onClick={onTalkLive}
                aria-label="Talk Live"
                className={`flex shrink-0 items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-extrabold transition ${
                  talkLiveActive
                    ? 'border-rose-300 bg-gradient-to-r from-[#e11d48] to-[#db2777] text-white shadow-[0_0_14px_rgba(244,63,94,0.55)]'
                    : 'border-rose-400/40 bg-[#361024]/90 text-rose-100 hover:bg-[#4a1431]'
                }`}
              >
                <Mic className="h-3.5 w-3.5 shrink-0 text-rose-200" />
                <span className="hidden xs:inline sm:inline">Live</span>
              </button>
            )}
            {onSelectFromScreen && (
              <button
                type="button"
                onClick={onSelectFromScreen}
                className="flex min-w-0 flex-[1.25] items-center justify-center gap-1 rounded-xl border border-rose-400/45 bg-[#381026]/92 px-2 py-2 text-[11px] font-extrabold text-rose-50 transition hover:bg-[#4b1633] sm:text-xs"
              >
                <Scan className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                <span className="truncate">Select from Screen</span>
              </button>
            )}
            {onAskInApp && (
              <button
                type="button"
                onClick={() => onAskInApp(followUpInput.trim() || activeQuestion || initialPrompt)}
                className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-xl border border-pink-400/55 bg-gradient-to-r from-[#be185d]/90 to-[#e11d48]/90 px-2 py-2 text-[11px] font-extrabold text-white shadow-[0_0_14px_rgba(225,29,72,0.35)] transition hover:brightness-110 sm:text-xs"
              >
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">ASK IN APP</span>
              </button>
            )}
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                aria-label="Minimise"
                className="flex shrink-0 items-center justify-center gap-1 rounded-xl border border-rose-400/40 bg-[#2d0c1f]/90 px-2.5 py-2 text-[11px] font-bold text-rose-100 transition hover:bg-[#44132e]"
              >
                <Minimize2 className="h-3.5 w-3.5 text-rose-200" />
                <span className="hidden sm:inline">Minimise</span>
              </button>
            )}
          </div>
        )}

        {/* 90%-Height Dark Purple/Navy Classroom Smartboard Container (preserves board palette!) */}
        <div
          data-testid="whiteboard-tutor-panel"
          className={`flex w-full flex-col overflow-hidden border border-fuchsia-400/40 bg-gradient-to-b from-[#130d38] via-[#0c0826] to-[#070518] text-white shadow-[0_20px_64px_rgba(6,3,22,0.92)] ${
            embeddedInNativeOverlay
              ? 'h-full rounded-[24px]'
              : hasAssistantTopBar
                ? 'h-[calc(90dvh-52px)] rounded-t-[26px] rounded-b-2xl sm:h-[90dvh] sm:rounded-3xl'
                : 'h-[90dvh] rounded-t-[26px] rounded-b-2xl sm:rounded-3xl'
          }`}
        >
          {/* Header Bar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-purple-400/20 bg-[#120b30]/95 px-2.5 py-2 sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden sm:gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-fuchsia-400/45 bg-gradient-to-br from-[#7c3aed] to-[#db2777] shadow-[0_0_16px_rgba(217,70,239,0.45)] sm:h-8 sm:w-8">
                <PenTool className="h-3.5 w-3.5 text-white sm:h-4 sm:w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h2 className="truncate font-display text-[13px] font-extrabold text-white sm:text-base">
                    AI Smartboard
                  </h2>
                  {connectionState === 'connecting' && (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      Connecting
                    </span>
                  )}
                  {connectionState === 'ready' && (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                      <span
                        className={`h-1.5 w-1.5 rounded-full bg-emerald-400 ${
                          !isPaused && (isSpeaking || isDrawingTurn) ? 'animate-ping' : ''
                        }`}
                      />
                      {isPaused ? 'Paused' : isSpeaking ? 'Teaching' : isDrawingTurn ? 'Writing' : 'Live'}
                    </span>
                  )}
                  {savedSolution && connectionState === 'idle' && (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      Saved<span className="hidden sm:inline">&nbsp;Replay</span>
                    </span>
                  )}
                  {savedNotice && (
                    <span className="hidden shrink-0 whitespace-nowrap rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200 sm:inline">
                      Saved in Solutions
                    </span>
                  )}
                </div>
                {triggerReason === 'repeated_confusion' && (
                  <p className="truncate text-[10px] font-semibold text-amber-300">
                    Switched to visual classroom board for extra clarity
                  </p>
                )}
              </div>
            </div>

            {/* Utility Controls */}
            <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowAnimationView(false);
                  setViewMode('live');
                  setReplaySeed((s) => s + 1);
                  seekTimelineTo(0, false);
                }}
                title="Replay from start"
                className="inline-flex h-8 items-center justify-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-2 text-[11px] font-bold text-cyan-200 transition hover:bg-cyan-500/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Replay</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  restPlaybackAbortRef.current?.abort();
                  resetAnimationState();
                  closeNarrationSocket();
                  stopAudioPlayback();
                  clearFallbackTimers();
                  setEvents([]);
                  setDurationMs(0);
                  setPlayheadMs(0);
                  setStatusError(null);
                  setPreparedSolution(null);
                  preparedSolutionRef.current = null;
                }}
                title="Clear Whiteboard"
                className="inline-flex h-8 items-center justify-center gap-1 rounded-xl border border-purple-400/30 bg-purple-500/15 px-2 text-[11px] font-bold text-purple-200 transition hover:bg-purple-500/25"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!speakerMuted) stopAudioPlayback();
                  setSpeakerMuted((m) => !m);
                }}
                aria-label={speakerMuted ? 'Unmute Tutor Voice' : 'Mute Tutor Voice'}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-purple-400/30 bg-white/5 text-indigo-200 transition hover:bg-white/10"
              >
                {speakerMuted ? (
                  <VolumeX className="h-4 w-4 text-rose-300" />
                ) : (
                  <Volume2 className="h-4 w-4 text-emerald-300" />
                )}
              </button>
              <button
                type="button"
                onClick={handleCloseClean}
                aria-label="Close Whiteboard Tutor"
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-400/35 bg-rose-500/15 text-rose-200 transition hover:bg-rose-500/30"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* ================================================================ */}
          {/* TOP BOARD 3-BUTTON MODE BAR (Live Solution | Steps | Solution)   */}
          {/* Always shows all 3 tabs in fixed order so there is zero confusion */}
          {/* ================================================================ */}
          <div
            role="tablist"
            aria-label="Smartboard view modes"
            data-testid="whiteboard-mode-bar"
            className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-purple-400/20 bg-[#0e0829]/95 px-2.5 py-2 sm:gap-2 sm:px-5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!showAnimationView && viewMode === 'live'}
              data-testid="whiteboard-btn-live"
              onClick={() => handleSwitchMode('live')}
              className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2 text-[11px] font-extrabold transition sm:px-3 sm:text-xs ${
                !showAnimationView && viewMode === 'live'
                  ? 'border-fuchsia-400/75 bg-gradient-to-r from-[#7c3aed] to-[#db2777] text-white shadow-[0_0_16px_rgba(217,70,239,0.4)]'
                  : 'border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-100/85 hover:bg-fuchsia-500/20 hover:text-white'
              }`}
            >
              <Radio className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Live Solution</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showAnimationView && viewMode === 'steps'}
              data-testid="whiteboard-btn-steps"
              onClick={() => handleSwitchMode('steps')}
              className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2 text-[11px] font-extrabold transition sm:px-3 sm:text-xs ${
                !showAnimationView && viewMode === 'steps'
                  ? 'border-cyan-300/80 bg-cyan-500/30 text-white shadow-[0_0_14px_rgba(34,211,238,0.32)]'
                  : 'border-cyan-400/30 bg-cyan-500/10 text-cyan-100/85 hover:bg-cyan-500/20 hover:text-white'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <span className="truncate">Steps</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showAnimationView && viewMode === 'solution'}
              data-testid="whiteboard-btn-solution"
              onClick={() => handleSwitchMode('solution')}
              className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2 text-[11px] font-extrabold transition sm:px-3 sm:text-xs ${
                !showAnimationView && viewMode === 'solution'
                  ? 'border-emerald-300/80 bg-emerald-500/30 text-white shadow-[0_0_14px_rgba(52,211,153,0.32)]'
                  : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100/85 hover:bg-emerald-500/20 hover:text-white'
              }`}
            >
              <BookOpenText className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span className="truncate">Solution</span>
            </button>
          </div>

          {/* Error Banner with instant Retry action if any */}
          {statusError && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-400/30 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold text-rose-200 sm:px-5">
              <span className="min-w-0 flex-1">{statusError}</span>
              <button
                type="button"
                onClick={handleRetrySolve}
                className="shrink-0 rounded-lg border border-rose-300/45 bg-rose-500/25 px-2.5 py-1 text-[11px] font-extrabold text-white transition hover:bg-rose-500/40"
              >
                Retry
              </button>
            </div>
          )}

          {/* Main Classroom Board Area */}
          <div className="min-h-0 flex-1 p-2 sm:p-3">
            {showAnimationView && animationData ? (
              <SmartboardAnimationPlayer
                html={animationData.html}
                title={animationData.title}
                onBack={() => setShowAnimationView(false)}
                onRetry={() => {
                  const stepsSummary = preparedSolution
                    ? `${preparedSolution.steps
                        .map((s) => `${s.stepNumber}. ${s.title}: ${s.explanation}`)
                        .join('\n')}\nFinal Answer: ${preparedSolution.finalAnswer}`
                    : undefined;
                  void regenerateAnimation(
                    activeQuestion,
                    stepsSummary,
                    embeddedInNativeOverlay
                  );
                }}
              />
            ) : (
              <WhiteboardTutorCanvas
                commands={visibleCommands}
                viewMode={viewMode}
                questionText={activeQuestion}
                highlightedQuestion={preparedSolution?.highlightedQuestion}
                subjectTag={subjectTag || preparedSolution?.subjectTag}
                questionImageUrl={questionImageUrl}
                preparedSolution={preparedSolution}
                isPreparingSolution={isPreparingSolution}
                isLiveDrawing={
                  connectionState === 'connecting' ||
                  isPreparingSolution ||
                  isDrawingTurn ||
                  (usingFallbackLesson && isDrawingTurn)
                }
                isSpeaking={isSpeaking}
                assistantSpeechText={assistantSpeechText}
                recentSpeechChunk={recentSpeechChunk}
                isScrubbing={isScrubbing || !isAtLiveEdge}
                replaySeed={replaySeed}
                solveError={statusError}
                onRetrySolve={handleRetrySolve}
                questionHeaderActions={
                  <AnimateActionButton
                    status={animateStatus}
                    disabled={!activeQuestion.trim()}
                    onClick={() => {
                      const stepsSummary = preparedSolution
                        ? `${preparedSolution.steps
                            .map((s) => `${s.stepNumber}. ${s.title}: ${s.explanation}`)
                            .join('\n')}\nFinal Answer: ${preparedSolution.finalAnswer}`
                        : undefined;
                      void handleAnimateButtonClick(
                        activeQuestion,
                        stepsSummary,
                        embeddedInNativeOverlay
                      );
                    }}
                  />
                }
              />
            )}
          </div>

          {/* Synchronized Video-Style Captions Strip */}
          {!showAnimationView && viewMode === 'live' && visibleCaptions.length > 0 && (
            <div className="max-h-20 shrink-0 overflow-y-auto border-t border-purple-400/20 bg-[#0b0722]/92 px-3.5 py-2 text-xs sm:px-5">
              {visibleCaptions.slice(-2).map((cap, idx) => (
                <p
                  key={idx}
                  className={
                    cap.role === 'user'
                      ? 'font-semibold text-cyan-300'
                      : 'mt-0.5 leading-snug text-indigo-100'
                  }
                >
                  <span className="mr-1.5 text-[10px] font-black uppercase opacity-75">
                    {cap.role === 'user' ? 'You:' : 'Teacher:'}
                  </span>
                  <WhiteboardMathText text={cap.text} />
                </p>
              ))}
              <div ref={captionsEndRef} />
            </div>
          )}

          {/* ================================================================ */}
          {/* VIDEO-LIKE RECORDING TIMELINE BAR (PAUSE / RESUME / SCRUB)       */}
          {/* ================================================================ */}
          <div
            data-testid="whiteboard-timeline-bar"
            className="flex shrink-0 items-center gap-2 border-t border-purple-400/25 bg-[#0f092c]/95 px-3 py-2 sm:px-4"
          >
            <button
              type="button"
              data-testid="whiteboard-play-pause"
              onClick={handleTogglePlayPause}
              aria-label={isPaused || viewMode !== 'live' ? 'Resume playback' : 'Pause playback'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-fuchsia-400/50 bg-gradient-to-br from-[#7c3aed] to-[#ec4899] text-white shadow-[0_0_12px_rgba(217,70,239,0.4)] transition hover:brightness-110"
            >
              {isPaused || viewMode !== 'live' ? (
                <Play className="h-3.5 w-3.5 translate-x-[1px]" />
              ) : (
                <Pause className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setViewMode('live');
                seekTimelineTo(playheadMs - 5000);
              }}
              title="Back 5 seconds"
              aria-label="Rewind 5 seconds"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-purple-400/25 bg-white/5 text-indigo-200 hover:bg-white/10"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>

            {/* Scrubber Track with Event Markers */}
            <div className="relative flex min-w-0 flex-1 items-center">
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-purple-950/90">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300"
                  style={{ width: `${Math.min(100, (safeSliderVal / safeSliderMax) * 100)}%` }}
                />
              </div>
              {stepMarkers.slice(0, 24).map((mTs, i) => (
                <span
                  key={i}
                  className="pointer-events-none absolute top-1/2 h-2 w-1 -translate-y-1/2 rounded-full bg-amber-300/80"
                  style={{ left: `${Math.min(99, (mTs / safeSliderMax) * 100)}%` }}
                />
              ))}
              <input
                type="range"
                data-testid="whiteboard-timeline-slider"
                min={0}
                max={safeSliderMax}
                step={100}
                value={safeSliderVal}
                aria-label="Lesson timeline scrubber"
                onPointerDown={() => setIsScrubbing(true)}
                onPointerUp={() => setIsScrubbing(false)}
                onChange={(e) => {
                  setViewMode('live');
                  seekTimelineTo(Number(e.target.value));
                }}
                className="relative z-10 h-5 w-full cursor-pointer appearance-none bg-transparent accent-fuchsia-400"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setViewMode('live');
                seekTimelineTo(playheadMs + 5000);
              }}
              title="Forward 5 seconds"
              aria-label="Forward 5 seconds"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-purple-400/25 bg-white/5 text-indigo-200 hover:bg-white/10"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>

            <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-indigo-200 sm:text-[11px]">
              {formatClock(playheadMs)} / {formatClock(durationMs)}
            </span>

            {liveConnectedForSessionRef.current && !isAtLiveEdge && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('live');
                  setIsAtLiveEdge(true);
                  setPlayheadMs(durationMs);
                  resumePlaybackAndLive();
                }}
                className="shrink-0 rounded-md border border-rose-400/55 bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-black text-rose-200 hover:bg-rose-500/35"
              >
                LIVE
              </button>
            )}
          </div>

          {/* Voice + Text Interactive Doubt Bar */}
          <form
            onSubmit={handleFollowUpSubmit}
            className="flex shrink-0 items-center gap-2 border-t border-purple-400/20 bg-[#120b30]/95 px-3 py-2 sm:px-4"
          >
            <button
              type="button"
              onClick={() => void toggleMic()}
              aria-label={micActive ? 'Stop speaking' : 'Speak doubt live'}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
                micActive
                  ? 'animate-pulse border-rose-300 bg-rose-600 text-white shadow-[0_0_18px_rgba(244,63,94,0.65)]'
                  : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
              }`}
            >
              {micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <input
              type="text"
              value={followUpInput}
              onChange={(e) => setFollowUpInput(e.target.value)}
              placeholder="Ask a doubt on this board or tap mic to speak..."
              className="min-w-0 flex-1 rounded-xl border border-purple-400/30 bg-[#0a061d] px-3 py-2 text-xs text-white placeholder-indigo-300/55 focus:border-fuchsia-400 focus:outline-none sm:text-sm"
            />

            <button
              type="submit"
              disabled={!followUpInput.trim()}
              aria-label="Send whiteboard doubt"
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#a855f7] to-[#ec4899] px-3.5 text-xs font-extrabold text-white shadow-[0_4px_16px_rgba(168,85,247,0.45)] transition hover:brightness-110 disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
