import React, { useMemo } from 'react';
import {
  Crown,
  Medal,
  RefreshCw,
  Share2,
  Clock,
  Users,
  Sparkles,
  Trophy,
  Smartphone,
  Globe,
} from 'lucide-react';
import {
  ChallengeLeaderboardEntry,
  sortChallengeLeaderboard,
} from '../types/challenge';

interface ChallengeLeaderboardProps {
  challengeCode: string;
  challengeTitle?: string;
  challengerName: string;
  entries: ChallengeLeaderboardEntry[];
  currentPlayerName?: string;
  isRefreshing?: boolean;
  onRefresh?: () => void | Promise<void>;
  onChallengeMore?: () => void;
}

const ROW_DELAY_CLASSES = [
  'delay-[40ms]',
  'delay-[90ms]',
  'delay-[140ms]',
  'delay-[190ms]',
  'delay-[240ms]',
  'delay-[290ms]',
  'delay-[340ms]',
  'delay-[390ms]',
];

function formatTimeTaken(seconds: number): string {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

function getInitials(name: string): string {
  const clean = String(name || 'S').trim();
  if (!clean) return 'S';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const ChallengeLeaderboard: React.FC<ChallengeLeaderboardProps> = ({
  challengeCode,
  challengeTitle,
  challengerName,
  entries,
  currentPlayerName,
  isRefreshing = false,
  onRefresh,
  onChallengeMore,
}) => {
  const sortedEntries = useMemo(
    () => sortChallengeLeaderboard(entries || []),
    [entries]
  );

  const normalizedCurrentName = (currentPlayerName || '').trim().toLowerCase();

  const currentPlayerRankIndex = useMemo(() => {
    if (!normalizedCurrentName) return -1;
    return sortedEntries.findIndex(
      (entry) => entry.playerName.trim().toLowerCase() === normalizedCurrentName
    );
  }, [sortedEntries, normalizedCurrentName]);

  const currentPlayerEntry =
    currentPlayerRankIndex >= 0 ? sortedEntries[currentPlayerRankIndex] : null;
  const challengerEntry = sortedEntries.find(
    (e) =>
      e.isChallenger ||
      e.playerName.trim().toLowerCase() === challengerName.trim().toLowerCase()
  );

  const beatChallenger = Boolean(
    currentPlayerEntry &&
      challengerEntry &&
      currentPlayerEntry.id !== challengerEntry.id &&
      (currentPlayerEntry.scorePercent > challengerEntry.scorePercent ||
        (currentPlayerEntry.scorePercent === challengerEntry.scorePercent &&
          currentPlayerEntry.score > challengerEntry.score))
  );

  const isTopThree = currentPlayerRankIndex >= 0 && currentPlayerRankIndex < 3;

  const first = sortedEntries[0];
  const second = sortedEntries[1];
  const third = sortedEntries[2];

  const isCurrentPlayer = (entry: ChallengeLeaderboardEntry) =>
    Boolean(
      normalizedCurrentName &&
        entry.playerName.trim().toLowerCase() === normalizedCurrentName
    );

  return (
    <section
      aria-label="Challenge Leaderboard"
      className="relative overflow-hidden rounded-3xl border border-indigo-300/30 bg-gradient-to-b from-[#11162B] via-[#0F1426] to-[#0B0F1F] p-5 text-slate-100 shadow-2xl shadow-indigo-950/30 sm:p-6"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Trophy className="h-3 w-3" />
            Live Ranking Leaderboard
          </div>
          <h3 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
            {challengeTitle ? `${challengeTitle} — Rankings` : 'Friend Challenge Rankings'}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-mono font-bold text-indigo-300">{challengeCode}</span>
            <span>•</span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5 text-indigo-400" />
              {sortedEntries.length}{' '}
              {sortedEntries.length === 1 ? 'Participant' : 'Participants'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-slate-100 transition hover:border-indigo-400/50 hover:bg-white/10 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          )}
          {onChallengeMore && (
            <button
              type="button"
              onClick={onChallengeMore}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-md shadow-indigo-600/30 transition hover:brightness-110"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Challenge Another Friend</span>
            </button>
          )}
        </div>
      </div>

      {(beatChallenger || isTopThree) && currentPlayerEntry && (
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-emerald-400/30 bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-indigo-500/15 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-emerald-200 sm:text-sm">
              {currentPlayerRankIndex === 0
                ? `Champion! You took #1 with ${currentPlayerEntry.scorePercent}%!`
                : beatChallenger
                  ? `Awesome! You beat ${challengerName} and ranked #${currentPlayerRankIndex + 1}!`
                  : `Podium Finish! You placed #${currentPlayerRankIndex + 1} with ${currentPlayerEntry.scorePercent}%!`}
            </p>
            <p className="text-[11px] text-slate-300">
              Share this challenge to see if your friends can top your score.
            </p>
          </div>
        </div>
      )}

      {sortedEntries.length > 0 && (
        <div className="mb-6 grid grid-cols-3 items-end gap-2.5 pt-4 sm:gap-4">
          <div className="flex flex-col items-center">
            {second ? (
              <div className="animate-podium-rise delay-[140ms] flex w-full flex-col items-center">
                <div className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-full border-2 border-slate-300 bg-slate-700/80 text-xs font-extrabold text-slate-100 shadow-md sm:h-11 sm:w-11">
                  {getInitials(second.playerName)}
                </div>
                <p className="max-w-full truncate text-center text-xs font-bold text-slate-100">
                  {second.playerName}
                </p>
                {isCurrentPlayer(second) && (
                  <span className="mt-0.5 rounded-full bg-indigo-500 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">
                    YOU
                  </span>
                )}
                <div className="mt-2 flex h-24 w-full flex-col items-center justify-center rounded-t-2xl border border-b-0 border-slate-300/30 bg-gradient-to-b from-slate-300/25 to-slate-700/20 px-2 text-center">
                  <Medal className="mb-1 h-4 w-4 text-slate-200" />
                  <span className="text-xs font-black text-slate-200">#2</span>
                  <span className="text-sm font-extrabold text-white">
                    {second.scorePercent}%
                  </span>
                  <span className="text-[10px] text-slate-300">
                    {formatTimeTaken(second.timeTakenSeconds)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex h-20 w-full flex-col items-center justify-center rounded-t-2xl border border-dashed border-white/10 bg-white/[0.02] px-2 text-center text-[11px] text-slate-500">
                <span>#2 Open</span>
              </div>
            )}
          </div>

          <div className="flex flex-col items-center">
            {first && (
              <div className="animate-podium-rise flex w-full flex-col items-center">
                <Crown className="animate-crown-bounce mb-1 h-6 w-6 text-amber-400 drop-shadow" />
                <div className="mb-1.5 flex h-12 w-12 items-center justify-center rounded-full border-2 border-amber-300 bg-gradient-to-br from-amber-500 to-yellow-600 text-sm font-black text-slate-950 shadow-lg shadow-amber-500/30 sm:h-14 sm:w-14">
                  {getInitials(first.playerName)}
                </div>
                <p className="max-w-full truncate text-center text-xs font-extrabold text-amber-200 sm:text-sm">
                  {first.playerName}
                </p>
                {isCurrentPlayer(first) && (
                  <span className="mt-0.5 rounded-full bg-amber-400 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-950">
                    YOU
                  </span>
                )}
                <div className="mt-2 flex h-32 w-full flex-col items-center justify-center rounded-t-2xl border border-b-0 border-amber-400/50 bg-gradient-to-b from-amber-400/30 via-amber-500/15 to-amber-900/10 px-2 text-center shadow-inner">
                  <span className="text-xs font-black text-amber-300">#1</span>
                  <span className="text-lg font-black text-white">
                    {first.scorePercent}%
                  </span>
                  <span className="text-[10px] font-semibold text-amber-200/90">
                    {first.score}/{first.total} • {formatTimeTaken(first.timeTakenSeconds)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col items-center">
            {third ? (
              <div className="animate-podium-rise delay-[240ms] flex w-full flex-col items-center">
                <div className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-full border-2 border-orange-400/80 bg-orange-950/80 text-xs font-extrabold text-orange-200 shadow-md sm:h-11 sm:w-11">
                  {getInitials(third.playerName)}
                </div>
                <p className="max-w-full truncate text-center text-xs font-bold text-slate-100">
                  {third.playerName}
                </p>
                {isCurrentPlayer(third) && (
                  <span className="mt-0.5 rounded-full bg-indigo-500 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">
                    YOU
                  </span>
                )}
                <div className="mt-2 flex h-20 w-full flex-col items-center justify-center rounded-t-2xl border border-b-0 border-orange-400/30 bg-gradient-to-b from-orange-500/20 to-orange-950/20 px-2 text-center">
                  <Medal className="mb-0.5 h-4 w-4 text-orange-300" />
                  <span className="text-xs font-black text-orange-300">#3</span>
                  <span className="text-sm font-extrabold text-white">
                    {third.scorePercent}%
                  </span>
                  <span className="text-[10px] text-slate-300">
                    {formatTimeTaken(third.timeTakenSeconds)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex h-16 w-full flex-col items-center justify-center rounded-t-2xl border border-dashed border-white/10 bg-white/[0.02] px-2 text-center text-[11px] text-slate-500">
                <span>#3 Open</span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {sortedEntries.map((entry, index) => {
          const rank = index + 1;
          const isMe = isCurrentPlayer(entry);
          const isHost =
            Boolean(entry.isChallenger) ||
            entry.playerName.trim().toLowerCase() === challengerName.trim().toLowerCase();
          const delayClass =
            ROW_DELAY_CLASSES[Math.min(index, ROW_DELAY_CLASSES.length - 1)];

          return (
            <div
              key={entry.id || `${entry.playerName}-${index}`}
              className={`animate-row-slide ${delayClass} flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 transition ${
                isMe
                  ? 'border-indigo-400/70 bg-indigo-500/20 shadow-lg shadow-indigo-500/15 ring-1 ring-indigo-400/40'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${
                    rank === 1
                      ? 'bg-amber-400/20 text-amber-300'
                      : rank === 2
                        ? 'bg-slate-300/20 text-slate-200'
                        : rank === 3
                          ? 'bg-orange-400/20 text-orange-300'
                          : 'bg-white/5 text-slate-400'
                  }`}
                >
                  #{rank}
                </div>

                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                    isMe
                      ? 'bg-indigo-500 text-white'
                      : 'bg-slate-800 text-slate-200'
                  }`}
                >
                  {getInitials(entry.playerName)}
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-white">
                      {entry.playerName}
                    </span>
                    {isMe && (
                      <span className="rounded-full bg-indigo-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white shadow shadow-indigo-500/50">
                        YOU
                      </span>
                    )}
                    {isHost && (
                      <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                        Host
                      </span>
                    )}
                  </div>

                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatTimeTaken(entry.timeTakenSeconds)}
                    </span>
                    {entry.platform && (
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        {entry.platform === 'app' ? (
                          <Smartphone className="h-3 w-3" />
                        ) : (
                          <Globe className="h-3 w-3" />
                        )}
                        {entry.platform === 'app' ? 'App' : 'Browser'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-right">
                <div className="text-base font-black text-white">
                  {entry.scorePercent}%
                </div>
                <div className="text-[11px] font-semibold text-slate-400">
                  {typeof entry.marks === 'number' && typeof entry.maxMarks === 'number'
                    ? `${entry.marks}/${entry.maxMarks} pts`
                    : `${entry.score}/${entry.total}`}
                </div>
              </div>
            </div>
          );
        })}

        {sortedEntries.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center text-xs text-slate-400">
            No scores submitted yet. Finish the quiz to claim the #1 spot!
          </div>
        )}
      </div>
    </section>
  );
};
