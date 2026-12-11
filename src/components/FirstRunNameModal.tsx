import React, { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Check, GraduationCap, Pencil, Sparkles } from 'lucide-react';
import {
  CLASS_DEFINITIONS,
  doesClassRequireBoard,
  formatProfileClassAndBoard,
  parseProfileClassAndBoard,
  PROFILE_BOARD_PRESETS,
} from '../data/subjectsSyllabus';
import { api } from '../services/api';
import { StudyQuizLogoMark } from './MascotAndIcons';

export const STUDENT_CLASS_PRESETS = CLASS_DEFINITIONS.map((c) => c.label);

interface FirstRunNameModalProps {
  open: boolean;
  initialName?: string;
  initialClass?: string;
  onSubmitProfile: (name: string, studentClass: string) => Promise<void>;
}

export function FirstRunNameModal({
  open,
  initialName = '',
  initialClass = '',
  onSubmitProfile,
}: FirstRunNameModalProps) {
  const initialParsed = parseProfileClassAndBoard(initialClass);
  const [name, setName] = useState(initialName);
  const [selectedClassId, setSelectedClassId] = useState(initialParsed.classId || 'class-10');
  const [customClassInput, setCustomClassInput] = useState(initialParsed.customClassInput);
  const [selectedBoardKey, setSelectedBoardKey] = useState(initialParsed.boardKey || 'bseb');
  const [customBoardInput, setCustomBoardInput] = useState(initialParsed.customBoardInput);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (initialName && !name) {
        setName(initialName);
      }
      if (initialClass) {
        const parsed = parseProfileClassAndBoard(initialClass);
        setSelectedClassId(parsed.classId);
        setCustomClassInput(parsed.customClassInput);
        setSelectedBoardKey(parsed.boardKey);
        setCustomBoardInput(parsed.customBoardInput);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialName, initialClass]);

  if (!open) return null;

  const activeClassDef = CLASS_DEFINITIONS.find((c) => c.id === selectedClassId);
  const requiresBoard = doesClassRequireBoard(
    selectedClassId,
    selectedClassId === 'other' ? customClassInput : activeClassDef?.label
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (selectedClassId === 'other' && customClassInput.trim().length < 2) {
      setError('Please enter your custom class or exam name.');
      return;
    }
    if (requiresBoard && selectedBoardKey === 'other' && customBoardInput.trim().length < 2) {
      setError('Please enter your custom board name.');
      return;
    }

    const formatted = formatProfileClassAndBoard({
      classId: selectedClassId,
      customClassInput,
      boardKey: selectedBoardKey,
      customBoardInput,
    });

    setError(null);
    setSubmitting(true);
    try {
      void api.saveSubjectsPreference({
        classId: formatted.resolvedClassId,
        classLabel: formatted.resolvedClassLabel,
        boardId: formatted.resolvedBoardId,
      });
      await onSubmitProfile(trimmedName, formatted.formattedStudentClass);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your profile.');
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-name-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div className="my-auto w-full max-w-md rounded-3xl border border-purple-500/35 bg-white p-6 shadow-2xl dark:bg-[#110d32]">
        <div className="flex items-center gap-3">
          <StudyQuizLogoMark className="h-11 w-11 shrink-0" />
          <div>
            <h2
              id="welcome-name-title"
              className="font-display text-xl font-bold text-slate-900 dark:text-white"
            >
              Complete Your Profile
            </h2>
            <p className="text-xs text-slate-500 dark:text-indigo-200/75">
              One-time setup · Editable anytime in Settings
            </p>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-indigo-100/85">
          Select your Name, Class, and Board so StudyQuiz AI automatically knows your syllabus everywhere in the app.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="first-run-user-name"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-indigo-200"
            >
              Your Name
            </label>
            <input
              id="first-run-user-name"
              type="text"
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Ashish Kumar"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#09071f] dark:text-white"
            />
          </div>

          {/* Separate Class / Target Exam Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-indigo-200">
                <GraduationCap className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" />
                <span>Select Class / Exam Track</span>
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {CLASS_DEFINITIONS.map((cls) => {
                const active = selectedClassId === cls.id;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => {
                      setSelectedClassId(cls.id);
                      setError(null);
                    }}
                    className={`rounded-xl px-2 py-2 text-center text-[11px] font-bold transition-all ${
                      active
                        ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-[0_4px_14px_rgba(168,85,247,0.45)]'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#09071f] dark:text-indigo-200'
                    }`}
                  >
                    {cls.shortLabel}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setSelectedClassId('other');
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-bold transition-all ${
                  selectedClassId === 'other'
                    ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-[0_4px_14px_rgba(168,85,247,0.45)]'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#09071f] dark:text-indigo-200'
                }`}
              >
                <Pencil className="h-3 w-3" />
                <span>Other</span>
              </button>
            </div>

            {selectedClassId === 'other' && (
              <input
                type="text"
                maxLength={48}
                value={customClassInput}
                onChange={(e) => setCustomClassInput(e.target.value)}
                placeholder="Enter custom class / exam (e.g., NEET UG, B.Sc, Diploma)"
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#09071f] dark:text-white"
              />
            )}
          </div>

          {/* Separate Board Selector — Automatically Hidden when JEE / Competitive Track is Selected */}
          {requiresBoard ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-indigo-200">
                  <BookOpen className="h-3.5 w-3.5 text-fuchsia-500" aria-hidden="true" />
                  <span>Select Education Board</span>
                </span>
                <span className="text-[10px] font-semibold text-fuchsia-600 dark:text-fuchsia-300">
                  No typing needed
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {PROFILE_BOARD_PRESETS.map((b) => {
                  const active = selectedBoardKey === b.key;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => {
                        setSelectedBoardKey(b.key);
                        setError(null);
                      }}
                      className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-all ${
                        active
                          ? 'bg-gradient-to-r from-fuchsia-600 to-purple-600 text-white shadow-[0_4px_14px_rgba(217,70,239,0.4)]'
                          : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#09071f] dark:text-indigo-200'
                      }`}
                    >
                      <span className="truncate">{b.label}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {selectedBoardKey === 'other' && (
                <input
                  type="text"
                  maxLength={40}
                  value={customBoardInput}
                  onChange={(e) => setCustomBoardInput(e.target.value)}
                  placeholder="Enter your Board name (e.g., MP Board, RBSE, JAC)"
                  className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-500/35 dark:bg-[#09071f] dark:text-white"
                />
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200">
              <Sparkles className="h-4 w-4 shrink-0 text-cyan-500" />
              <span>
                <strong>IIT-JEE Bilingual Mode:</strong> Board selection is not needed for JEE tracks (Hindi + English together).
              </span>
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="start-studying-card flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            <span>{submitting ? 'Saving...' : 'Start Learning Smarter'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
