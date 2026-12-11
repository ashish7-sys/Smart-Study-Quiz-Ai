import React, { useState } from 'react';
import { Check, GraduationCap, Pencil, Sparkles, X } from 'lucide-react';
import {
  CLASS_DEFINITIONS,
  doesClassRequireBoard,
  EDUCATION_BOARDS,
} from '../data/subjectsSyllabus';
import type { BoardId } from '../types';

interface ClassBoardSelectModalProps {
  initialClassId?: string | null;
  initialClassLabel?: string | null;
  initialBoardId?: BoardId;
  embedded?: boolean;
  onClose?: () => void;
  onConfirm: (selection: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    customClassLabel?: string;
  }) => void;
}

export function ClassBoardSelectModal({
  initialClassId,
  initialClassLabel,
  initialBoardId = 'bseb',
  embedded = false,
  onClose,
  onConfirm,
}: ClassBoardSelectModalProps) {
  const isInitialCustom = Boolean(
    initialClassId && !CLASS_DEFINITIONS.some((c) => c.id === initialClassId)
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(
    isInitialCustom ? 'other' : initialClassId || 'class-10'
  );
  const [customClassName, setCustomClassName] = useState<string>(
    isInitialCustom && initialClassLabel ? initialClassLabel : ''
  );
  const [selectedBoardId, setSelectedBoardId] = useState<BoardId>(initialBoardId);
  const [customBoardName, setCustomBoardName] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeClassDef = CLASS_DEFINITIONS.find((c) => c.id === selectedClassId);
  const requiresBoard = doesClassRequireBoard(
    selectedClassId,
    selectedClassId === 'other' ? customClassName : activeClassDef?.label
  );

  const handleConfirm = () => {
    const effectiveBoardId: BoardId = requiresBoard ? selectedBoardId : 'bseb';

    if (selectedClassId === 'other') {
      const cleaned = customClassName.trim();
      if (cleaned.length < 2) {
        setErrorMsg('Please enter your custom class or course name.');
        return;
      }
      const slug = cleaned
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      const customBoardNote =
        requiresBoard && effectiveBoardId === 'other' && customBoardName.trim()
          ? ` (${customBoardName.trim().slice(0, 28)})`
          : '';
      onConfirm({
        classId: `custom-${slug || 'other'}`,
        classLabel: `${cleaned.slice(0, 40)}${customBoardNote}`,
        boardId: effectiveBoardId,
        customClassLabel: cleaned.slice(0, 48),
      });
      return;
    }

    const found = CLASS_DEFINITIONS.find((c) => c.id === selectedClassId) ?? CLASS_DEFINITIONS[0];
    const resolvedLabel =
      found.id === 'class-10' && effectiveBoardId !== 'bseb' ? 'Class 10th' : found.label;
    onConfirm({
      classId: found.id,
      classLabel: resolvedLabel,
      boardId: effectiveBoardId,
    });
  };

  const cardBody = (
    <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-fuchsia-500/35 bg-gradient-to-b from-[#170e33] via-[#120b29] to-[#0c0720] p-6 text-white shadow-[0_24px_80px_-12px_rgba(168,85,247,0.45)]">
      {/* Subtle radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-fuchsia-600/20 blur-3xl"
      />

      {onClose && !embedded && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close class selector"
          className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-xl text-indigo-200/75 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      {/* Header */}
      <div className="relative flex flex-col items-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-600/30 to-purple-700/40 shadow-[0_0_24px_rgba(217,70,239,0.35)]">
          <GraduationCap className="h-6 w-6 text-white" />
        </div>
        <h2 className="mt-3 font-display text-xl font-extrabold tracking-tight text-white">
          SELECT CLASS {requiresBoard ? '& BOARD' : '/ EXAM TRACK'}
        </h2>
        <p className="mt-1 text-xs text-indigo-200/75">
          {requiresBoard
            ? 'Choose your Class and Education Board (Bihar Board / CBSE / ICSE / Other)'
            : 'IIT-JEE & JEE Advance tracks include both Hindi + English at the same place (No Board Needed)'}
        </p>
      </div>

      {/* Class Grid (6th - 12th + JEE + Other) */}
      <div className="relative mt-5 grid grid-cols-3 gap-2.5">
        {CLASS_DEFINITIONS.map((cls) => {
          const active = selectedClassId === cls.id;
          const isJeeTrack = cls.id.includes('jee');
          const subTag =
            cls.id === 'class-10'
              ? 'हिन्दी + [ENG]'
              : isJeeTrack
                ? 'Hindi → Eng IIT'
                : cls.fullSupport
                  ? 'Full Syllabus'
                  : '';
          return (
            <button
              key={cls.id}
              type="button"
              onClick={() => {
                setSelectedClassId(cls.id);
                if (cls.id === 'class-10' || isJeeTrack) {
                  setSelectedBoardId('bseb');
                }
                setErrorMsg(null);
              }}
              className={`relative flex flex-col items-center justify-center rounded-2xl border px-2.5 py-3 text-xs sm:text-sm font-bold transition-all ${
                active
                  ? 'border-rose-300/75 bg-gradient-to-r from-[#d81b60] via-[#e11d48] to-[#9333ea] text-white shadow-[0_0_22px_rgba(236,72,153,0.55)]'
                  : 'border-purple-400/20 bg-[#1d153f]/90 text-indigo-100 hover:border-fuchsia-400/45 hover:bg-[#261b50]'
              }`}
            >
              <span className="text-center leading-tight">{cls.shortLabel}</span>
              {subTag && (
                <span
                  className={`mt-0.5 text-[9px] font-semibold tracking-wide uppercase ${
                    active ? 'text-rose-100' : 'text-fuchsia-300/80'
                  }`}
                >
                  {subTag}
                </span>
              )}
            </button>
          );
        })}

        {/* Other button spanning 2 columns */}
        <button
          type="button"
          onClick={() => {
            setSelectedClassId('other');
            setErrorMsg(null);
          }}
          className={`col-span-2 flex items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-sm font-bold transition-all ${
            selectedClassId === 'other'
              ? 'border-rose-300/75 bg-gradient-to-r from-[#d81b60] via-[#e11d48] to-[#9333ea] text-white shadow-[0_0_22px_rgba(236,72,153,0.55)]'
              : 'border-purple-400/20 bg-[#1d153f]/90 text-indigo-100 hover:border-fuchsia-400/45 hover:bg-[#261b50]'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" />
          <span>Other</span>
        </button>
      </div>

      {/* Custom Class Name Input */}
      {selectedClassId === 'other' && (
        <div className="mt-3">
          <label
            htmlFor="custom-class-input"
            className="mb-1.5 block text-[11px] font-semibold text-indigo-200/85"
          >
            Enter Custom Class / Course Name
          </label>
          <input
            id="custom-class-input"
            type="text"
            value={customClassName}
            onChange={(e) => {
              setCustomClassName(e.target.value);
              setErrorMsg(null);
            }}
            placeholder="e.g., Diploma, B.Sc, NEET UG, Class 10 Foundation"
            maxLength={48}
            className="w-full rounded-xl border border-fuchsia-400/35 bg-[#120b2c] px-3.5 py-2.5 text-sm text-white placeholder:text-indigo-300/45 focus:border-fuchsia-400 focus:outline-none"
          />
        </div>
      )}

      {/* Education Board Selector — Hidden automatically when JEE / competitive track is chosen */}
      {requiresBoard ? (
        <div className="relative mt-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold tracking-wider text-indigo-200/80 uppercase">
              Select Education Board
            </p>
            <span className="text-[10px] font-semibold text-fuchsia-300/90">
              Bihar Board (BSEB) Auto-Priority
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {EDUCATION_BOARDS.map((board) => {
              const active = selectedBoardId === board.id;
              return (
                <button
                  key={board.id}
                  type="button"
                  onClick={() => setSelectedBoardId(board.id)}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-all ${
                    active
                      ? 'border-fuchsia-400/75 bg-fuchsia-500/22 text-white shadow-[0_0_16px_rgba(217,70,239,0.32)]'
                      : 'border-purple-400/20 bg-[#191238]/85 text-indigo-100/85 hover:border-purple-400/45'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold">{board.shortName}</p>
                    <p className="truncate text-[10px] text-indigo-200/65">
                      {board.id === 'bseb'
                        ? 'BSEB · Bihar Board'
                        : board.id === 'cbse'
                          ? 'CBSE · On-Demand AI'
                          : board.id === 'icse'
                            ? 'CISCE · On-Demand AI'
                            : 'UP / State / Custom'}
                    </p>
                  </div>
                  {active && <Check className="h-4 w-4 shrink-0 text-fuchsia-300" />}
                </button>
              );
            })}
          </div>

          {selectedBoardId === 'other' && (
            <div className="mt-2.5">
              <label
                htmlFor="custom-board-modal-input"
                className="mb-1 block text-[11px] font-semibold text-indigo-200/85"
              >
                Specify Your Board Name (Optional)
              </label>
              <input
                id="custom-board-modal-input"
                type="text"
                value={customBoardName}
                onChange={(e) => setCustomBoardName(e.target.value)}
                placeholder="e.g., UP Board, MP Board, RBSE, JAC"
                maxLength={36}
                className="w-full rounded-xl border border-fuchsia-400/35 bg-[#120b2c] px-3 py-2 text-xs text-white placeholder:text-indigo-300/45 focus:border-fuchsia-400 focus:outline-none"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="mt-5 flex items-center gap-2.5 rounded-2xl border border-cyan-400/35 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-200">
          <Sparkles className="h-4 w-4 shrink-0 text-cyan-300" />
          <span>
            <strong>Bilingual IIT-JEE Track:</strong> Board selection is not needed for JEE Main &amp; JEE Advance — all content is in Hindi + English at the same place.
          </span>
        </div>
      )}

      {errorMsg && (
        <p className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </p>
      )}

      {/* Confirm Button */}
      <button
        type="button"
        onClick={handleConfirm}
        className="mt-6 w-full rounded-2xl bg-gradient-to-r from-[#ff2a5f] via-[#e11d48] to-[#8b5cf6] py-3.5 text-sm font-extrabold tracking-wide text-white shadow-[0_8px_30px_rgba(236,72,153,0.45)] transition hover:brightness-110 active:scale-[0.99]"
      >
        Confirm
      </button>
    </div>
  );

  if (embedded) {
    return (
      <div className="mx-auto flex min-h-[72vh] w-full max-w-2xl items-center justify-center px-4 py-8">
        {cardBody}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select Your Class and Board"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      {cardBody}
    </div>
  );
}
