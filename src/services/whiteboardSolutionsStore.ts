import type { SavedWhiteboardSolution } from '../types/whiteboardTutor';

const STORAGE_KEY = 'studyquiz_whiteboard_solutions_v1';
const MAX_SAVED_SOLUTIONS = 40;
const CHANGE_EVENT = 'studyquiz:whiteboard-solutions-changed';

function safeReadAll(): SavedWhiteboardSolution[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedWhiteboardSolution => Boolean(item && typeof item.id === 'string'))
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || '0') - Date.parse(a.updatedAt || a.createdAt || '0'));
  } catch {
    return [];
  }
}

function safeWriteAll(items: SavedWhiteboardSolution[]): void {
  if (typeof window === 'undefined') return;
  const bounded = items.slice(0, MAX_SAVED_SOLUTIONS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // If localStorage quota is tight due to image thumbnails, trim thumbnails on older entries and retry
    try {
      const compact = bounded.map((item, idx) =>
        idx >= 6 ? { ...item, imageDataUrl: null } : item
      );
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      try {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(bounded.slice(0, 12).map((i) => ({ ...i, imageDataUrl: null })))
        );
      } catch {
        // Ignore unrecoverable storage quota errors
      }
    }
  }
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // Ignore event errors
  }
}

export function listSavedWhiteboardSolutions(): SavedWhiteboardSolution[] {
  return safeReadAll();
}

export function saveWhiteboardSolution(solution: SavedWhiteboardSolution): SavedWhiteboardSolution[] {
  const existing = safeReadAll();
  const filtered = existing.filter((item) => item.id !== solution.id);
  const next = [solution, ...filtered].slice(0, MAX_SAVED_SOLUTIONS);
  safeWriteAll(next);
  return next;
}

export function deleteSavedWhiteboardSolution(solutionId: string): SavedWhiteboardSolution[] {
  const next = safeReadAll().filter((item) => item.id !== solutionId);
  safeWriteAll(next);
  return next;
}

export function subscribeSavedWhiteboardSolutions(
  listener: (items: SavedWhiteboardSolution[]) => void
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => {
    listener(safeReadAll());
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
