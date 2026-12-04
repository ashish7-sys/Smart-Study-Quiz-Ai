/**
 * Robust video link extraction & canonicalization utilities for both Web browsers
 * and Android WebView (handles YouTube mobile Share text with titles, protocol-less
 * URLs, shorts/live/embed/m.youtube links, and invisible clipboard characters).
 */

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Extracts the first http(s) or YouTube URL from arbitrary pasted/shared text.
 * Examples handled:
 * - "https://youtu.be/abc123def45?si=xyz"
 * - "Class 12 Physics One Shot 🔥 https://youtu.be/abc123def45?si=xyz"
 * - "youtu.be/abc123def45"
 * - "m.youtube.com/watch?v=abc123def45&feature=shared"
 */
export function extractVideoUrlFromText(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!cleaned) return '';

  // 1. Direct http(s) URL anywhere inside shared text
  const httpMatch = cleaned.match(/https?:\/\/[^\s<>"'`]+/i);
  if (httpMatch && httpMatch[0]) {
    return httpMatch[0].replace(/[),.;\]}'"]+$/, '');
  }

  // 2. Protocol-less YouTube or www link anywhere inside shared text
  const bareMatch = cleaned.match(
    /(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"'`]+|www\.[^\s<>"'`]+\.[a-z]{2,}[^\s<>"'`]*/i
  );
  if (bareMatch && bareMatch[0]) {
    const bare = bareMatch[0].replace(/[),.;\]}'"]+$/, '');
    return `https://${bare}`;
  }

  // 3. Bare single-token domain/path like "lecture.example.com/video"
  if (!/\s/.test(cleaned) && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(cleaned)) {
    return `https://${cleaned}`;
  }

  return cleaned;
}

export function extractYouTubeVideoId(rawInput: string): string | null {
  const candidate = extractVideoUrlFromText(rawInput);
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      if (YOUTUBE_ID_REGEX.test(id)) return id;
    }
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const v = parsed.searchParams.get('v')?.trim() ?? '';
      if (YOUTUBE_ID_REGEX.test(v)) return v;

      const segs = parsed.pathname.split('/').filter(Boolean);
      if (
        segs.length >= 2 &&
        ['shorts', 'live', 'embed', 'v', 'e'].includes(segs[0].toLowerCase()) &&
        YOUTUBE_ID_REGEX.test(segs[1])
      ) {
        return segs[1];
      }
    }
  } catch {
    // Fallback regex checks below
  }

  const regexFallback =
    candidate.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|v\/))([a-zA-Z0-9_-]{11})/i);
  if (regexFallback && regexFallback[1] && YOUTUBE_ID_REGEX.test(regexFallback[1])) {
    return regexFallback[1];
  }

  return null;
}

export function isValidVideoHttpUrl(rawInput: string): boolean {
  const candidate = extractVideoUrlFromText(rawInput);
  if (!candidate) return false;
  try {
    const u = new URL(candidate);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function normalizeCanonicalVideoUrl(rawInput: string): string | null {
  const ytId = extractYouTubeVideoId(rawInput);
  if (ytId) {
    return `https://www.youtube.com/watch?v=${ytId}`;
  }
  const candidate = extractVideoUrlFromText(rawInput);
  if (!candidate) return null;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Computes a deterministic Firestore-safe document ID matching ^[a-zA-Z0-9_-]+$
 * so any variation of the same video link maps to the exact same Cloud record.
 */
export function computeVideoCacheKey(rawInput: string): string | null {
  const ytId = extractYouTubeVideoId(rawInput);
  if (ytId) {
    return `yt_${ytId}`;
  }

  const canonical = normalizeCanonicalVideoUrl(rawInput);
  if (!canonical) return null;

  try {
    const u = new URL(canonical);
    const sortedParams = new URLSearchParams();
    Array.from(u.searchParams.entries())
      .filter(([k]) => !/^utm_|^si$|^feature$|^t$|^fbclid$|^gclid$/i.test(k))
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([k, v]) => sortedParams.append(k, v));
    const normalizedForHash = `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${
      sortedParams.toString() ? `?${sortedParams.toString()}` : ''
    }`;

    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < normalizedForHash.length; i += 1) {
      const ch = normalizedForHash.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const hex = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
    return `url_${hex}`;
  } catch {
    return null;
  }
}
