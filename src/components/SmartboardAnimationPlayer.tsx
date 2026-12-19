import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';

export type AnimateStatus = 'idle' | 'generating' | 'ready' | 'error';

export const AnimateActionButton: React.FC<{
  status: AnimateStatus;
  disabled?: boolean;
  onClick: () => void;
}> = ({ status, disabled, onClick }) => {
  if (status === 'generating') {
    return (
      <button
        type="button"
        disabled
        data-testid="smartboard-animate-btn"
        data-animate-status="generating"
        className="inline-flex shrink-0 animate-pulse items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300"
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>Generating...</span>
      </button>
    );
  }

  if (status === 'ready') {
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid="smartboard-animate-btn"
        data-animate-status="ready"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-cyan-400/55 bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 px-2.5 py-0.5 text-[11px] font-extrabold text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.28)] transition hover:brightness-110"
      >
        <Play className="h-3 w-3 fill-cyan-300 text-cyan-300" />
        <span>View</span>
      </button>
    );
  }

  if (status === 'error') {
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid="smartboard-animate-btn"
        data-animate-status="error"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-300 transition hover:bg-rose-500/25"
      >
        <RotateCcw className="h-3 w-3" />
        <span>Retry</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      data-testid="smartboard-animate-btn"
      data-animate-status="idle"
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-fuchsia-400/40 bg-fuchsia-500/20 px-2.5 py-0.5 text-[11px] font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/30 disabled:opacity-40"
    >
      <Sparkles className="h-3 w-3 text-fuchsia-300" />
      <span>Animate</span>
    </button>
  );
};

interface SmartboardAnimationPlayerProps {
  html: string;
  title?: string;
  onBack: () => void;
  onRetry: () => void;
}

export const SmartboardAnimationPlayer: React.FC<SmartboardAnimationPlayerProps> = ({
  html,
  title,
  onBack,
  onRetry,
}) => {
  const [replayKey, setReplayKey] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  useEffect(() => {
    setRuntimeError(null);
  }, [html, replayKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SMARTBOARD_ANIM_ERROR') {
        setRuntimeError(String(event.data.message || 'Animation render error'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const containerClass = expanded
    ? 'fixed inset-3 z-[9999] flex flex-col overflow-hidden rounded-2xl border border-cyan-400/40 bg-[#0b081a] shadow-2xl'
    : 'relative flex h-full min-h-[340px] w-full flex-col overflow-hidden rounded-2xl border border-cyan-400/30 bg-[#0b081a]';

  return (
    <div data-testid="smartboard-animation-player" className={containerClass}>
      {/* Compact Player Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-purple-500/25 bg-[#140e2e]/90 px-3 py-2">
        <button
          type="button"
          data-testid="smartboard-animation-back"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-purple-400/30 bg-purple-900/60 px-2.5 py-1 text-xs font-medium text-purple-100 transition hover:bg-purple-800/80"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>

        <span className="min-w-0 flex-1 truncate text-center text-xs font-semibold text-cyan-300">
          {title ? '2D Visual Animation' : '2D Visual Animation'}
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="smartboard-animation-replay"
            onClick={() => setReplayKey((k) => k + 1)}
            title="Replay animation"
            aria-label="Replay animation"
            className="rounded-full border border-cyan-400/25 bg-purple-900/50 p-1.5 text-cyan-300 transition hover:bg-purple-800/70"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="smartboard-animation-expand"
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? 'Exit fullscreen' : 'Expand animation'}
            aria-label={expanded ? 'Exit fullscreen' : 'Expand animation'}
            className="rounded-full border border-purple-400/25 bg-purple-900/50 p-1.5 text-purple-200 transition hover:bg-purple-800/70"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Sandboxed Canvas/SVG Viewport */}
      {runtimeError ? (
        <div
          data-testid="smartboard-animation-error"
          className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <AlertTriangle className="h-8 w-8 text-amber-400" />
          <p className="text-sm font-medium text-purple-100">
            Animation play hone me chhota sa glitch aaya.
          </p>
          <p className="max-w-xs text-xs text-purple-300/70">{runtimeError}</p>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="rounded-full border border-cyan-400/40 bg-cyan-500/20 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
            >
              ↻ Regenerate
            </button>
            <button
              type="button"
              onClick={onBack}
              className="rounded-full border border-purple-400/30 bg-purple-900/60 px-3.5 py-1.5 text-xs font-medium text-purple-200"
            >
              Back to Board
            </button>
          </div>
        </div>
      ) : (
        <iframe
          key={replayKey}
          data-testid="smartboard-animation-iframe"
          title="AI Smartboard 2D Animation"
          sandbox="allow-scripts"
          srcDoc={html}
          className="w-full flex-1 border-0 bg-[#0b081a]"
        />
      )}
    </div>
  );
};
