export interface UpdateHistoryEntry {
  id: string;
  type: 'APK' | 'OTA';
  version: string;
  timestamp: number; // epoch ms
  notes?: string;
}

const STORAGE_KEY = 'studyquiz_update_history_v1';

export function formatRelativeTimeAgo(timestamp: number): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return `${diffSec} sec ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} day${diffDay > 1 ? 's' : ''} ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth} month${diffMonth > 1 ? 's' : ''} ago`;
  const diffYear = Math.floor(diffMonth / 12);
  return `${diffYear} yr ago`;
}

export function getUpdateHistory(
  defaultApkVersion = '1.3.2',
  defaultOtaVersion?: string
): UpdateHistoryEntry[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed: UpdateHistoryEntry[] = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.sort((a, b) => b.timestamp - a.timestamp);
      }
    }
  } catch {
    // ignore parse errors
  }

  const now = Date.now();
  const initial: UpdateHistoryEntry[] = [
    {
      id: `apk-${defaultApkVersion}`,
      type: 'APK',
      version: defaultApkVersion,
      timestamp: now,
      notes: 'Base Android APK installed',
    },
  ];

  if (defaultOtaVersion) {
    initial.unshift({
      id: `ota-${defaultOtaVersion}`,
      type: 'OTA',
      version: defaultOtaVersion,
      timestamp: now,
      notes: 'Active web bundle',
    });
  }

  saveUpdateHistory(initial);
  return initial;
}

export function saveUpdateHistory(entries: UpdateHistoryEntry[]) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, 30)));
    }
  } catch {
    // ignore storage quota / permission errors
  }
}

export function recordAppUpdate(entry: {
  type: 'APK' | 'OTA';
  version: string;
  timestamp?: number;
  notes?: string;
}): UpdateHistoryEntry[] {
  const existing = getUpdateHistory(entry.type === 'APK' ? entry.version : '1.3.2');
  const id = `${entry.type.toLowerCase()}-${entry.version}`;
  const filtered = existing.filter((item) => item.id !== id);
  const next: UpdateHistoryEntry[] = [
    {
      id,
      type: entry.type,
      version: entry.version,
      timestamp: entry.timestamp ?? Date.now(),
      notes: entry.notes,
    },
    ...filtered,
  ];

  saveUpdateHistory(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('studyquiz:update-history-changed'));
  }
  return next;
}
