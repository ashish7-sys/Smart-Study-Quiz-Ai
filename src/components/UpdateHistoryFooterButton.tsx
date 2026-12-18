import React, { useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, History, X, Package, Zap } from 'lucide-react';
import {
  formatRelativeTimeAgo,
  getUpdateHistory,
  UpdateHistoryEntry,
} from '../utils/updateHistoryStore';

interface Props {
  currentApkVersion?: string;
  currentOtaVersion?: string;
  onManualCheckUpdates: () => Promise<{ foundUpdate?: boolean; message?: string } | void>;
}

export const UpdateHistoryFooterButton: React.FC<Props> = ({
  currentApkVersion = '1.3.2',
  currentOtaVersion,
  onManualCheckUpdates,
}) => {
  const [history, setHistory] = useState<UpdateHistoryEntry[]>(() =>
    getUpdateHistory(currentApkVersion, currentOtaVersion)
  );
  const [, setTick] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setHistory(getUpdateHistory(currentApkVersion, currentOtaVersion));
    window.addEventListener('studyquiz:update-history-changed', refresh);
    const interval = setInterval(() => setTick((t) => t + 1), 15000);
    return () => {
      window.removeEventListener('studyquiz:update-history-changed', refresh);
      clearInterval(interval);
    };
  }, [currentApkVersion, currentOtaVersion]);

  const latest = history[0];
  const latestAgo = latest ? formatRelativeTimeAgo(latest.timestamp) : 'just now';

  const handleOpenAndRecheck = async () => {
    setModalOpen(true);
    setChecking(true);
    setStatusMsg('Checking GitHub Releases for OTA & APK updates...');
    try {
      const res = await onManualCheckUpdates();
      setHistory(getUpdateHistory(currentApkVersion, currentOtaVersion));
      setStatusMsg(res?.message || (res?.foundUpdate ? 'New update found!' : 'App is up to date'));
    } catch {
      setStatusMsg('Could not reach update server');
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <div className="pt-4 pb-6 flex flex-col items-center">
        <button
          type="button"
          onClick={handleOpenAndRecheck}
          className="w-full max-w-md py-3 px-4 rounded-2xl bg-[#130d38]/80 hover:bg-[#1b134d] border border-cyan-400/25 text-center transition active:scale-[0.99] flex items-center justify-center gap-2.5 text-xs font-medium text-slate-300 shadow-md hover:shadow-cyan-500/10"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
          </span>
          <span>
            Latest update <span className="text-cyan-300 mx-1.5">•</span>{' '}
            <span className="text-white font-semibold">{latestAgo}</span>
          </span>
        </button>
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-modal-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
        >
          <div className="w-full max-w-md bg-[#0d0926] border border-purple-500/30 rounded-3xl p-5 shadow-2xl backdrop-blur-md relative flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5 border-b border-purple-500/20">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-purple-600/20 border border-purple-400/30 text-purple-300">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <h3 id="history-modal-title" className="text-sm font-bold text-white tracking-wide">
                    App Build &amp; Update History
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    APK v{currentApkVersion} {currentOtaVersion ? `• OTA v${currentOtaVersion}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition"
                aria-label="Close build history modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Live Recheck Banner */}
            <div className="my-3.5 p-3 rounded-2xl bg-[#140f35] border border-cyan-400/20 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 overflow-hidden">
                {checking ? (
                  <RefreshCw className="h-4 w-4 text-cyan-400 animate-spin shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                )}
                <span className="truncate text-slate-300 font-medium">
                  {statusMsg || 'App build history is synchronized'}
                </span>
              </div>
              <button
                type="button"
                disabled={checking}
                onClick={handleOpenAndRecheck}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/30 font-semibold text-[11px] transition disabled:opacity-50"
              >
                {checking ? 'Checking...' : 'Re-check'}
              </button>
            </div>

            {/* Chronological History List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 py-1 max-h-[48vh]">
              {history.map((item) => {
                const isApk = item.type === 'APK';
                const timeAgo = formatRelativeTimeAgo(item.timestamp);
                const dateStr = new Date(item.timestamp).toLocaleString();
                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-2xl bg-[#17113e]/80 border border-purple-500/15 hover:border-cyan-400/30 transition flex items-start gap-3"
                  >
                    <div
                      className={`p-2 rounded-xl shrink-0 mt-0.5 border ${
                        isApk
                          ? 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'
                          : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                      }`}
                    >
                      {isApk ? <Package className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-bold text-white tracking-wide">
                          {item.type}-{item.version}
                        </span>
                        <span className="text-[11px] font-medium text-cyan-300/90 shrink-0">
                          • {timeAgo}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {item.notes || (isApk ? 'Android APK installed' : 'OTA Web Bundle')}
                      </p>
                      <span className="text-[10px] text-slate-500 font-mono mt-1 block">
                        {dateStr}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Bottom Footer */}
            <div className="pt-3 mt-2 border-t border-purple-500/20">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-300 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
