import type { WhiteboardDrawCommand } from '../types/whiteboardTutor';

export type QueuedBoardActionType =
  | 'clear_board'
  | 'draw_triangle'
  | 'draw_shape'
  | 'write_text'
  | 'write_formula_step'
  | 'write_board_line'
  | 'highlight_element'
  | 'highlight_question_part'
  | 'draw_arrow';

export interface QueuedBoardAction {
  id: string;
  type: QueuedBoardActionType;
  payload: Record<string, unknown>;
  command?: WhiteboardDrawCommand;
}

export interface VoicePacedBoardQueueOptions {
  stepDelayMs?: number;
  /** Keep existing board strokes intact on clear_board commands (prevents barge-in wipes) */
  ignoreClearBoard?: boolean;
}

export class VoicePacedBoardQueue {
  private queue: QueuedBoardAction[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isAudioSpeaking = false;
  private onExecute: (action: QueuedBoardAction) => void;
  private stepDelayMs: number;
  private ignoreClearBoard: boolean;

  constructor(
    onExecute: (action: QueuedBoardAction) => void,
    stepDelayMsOrOptions: number | VoicePacedBoardQueueOptions = 420
  ) {
    this.onExecute = onExecute;
    if (typeof stepDelayMsOrOptions === 'number') {
      this.stepDelayMs = stepDelayMsOrOptions;
      this.ignoreClearBoard = false;
    } else {
      this.stepDelayMs = stepDelayMsOrOptions.stepDelayMs ?? 420;
      this.ignoreClearBoard = Boolean(stepDelayMsOrOptions.ignoreClearBoard);
    }
  }

  setAudioSpeaking(speaking: boolean): void {
    this.isAudioSpeaking = speaking;
    if (speaking && this.queue.length > 0 && !this.timer) {
      this.scheduleNext(80);
    }
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  enqueue(action: QueuedBoardAction): void {
    if (action.type === 'clear_board') {
      if (this.ignoreClearBoard) {
        return;
      }
      this.clear();
      this.onExecute(action);
      return;
    }
    this.queue.push(action);
    if (!this.timer) {
      this.scheduleNext(this.isAudioSpeaking ? 100 : 220);
    }
  }

  private scheduleNext(delay: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      const next = this.queue.shift();
      if (!next) return;
      this.onExecute(next);
      if (this.queue.length > 0) {
        this.scheduleNext(this.isAudioSpeaking ? this.stepDelayMs : 320);
      }
    }, delay);
  }

  /** Flush any queued items immediately (e.g. when switching to replay or turn completes) */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) this.onExecute(next);
    }
  }

  clear(): void {
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
