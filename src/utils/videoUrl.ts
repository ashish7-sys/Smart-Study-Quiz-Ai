/**
 * Robust video link extraction & canonicalization utilities for both Web browsers
 * and Android WebView (handles manual pastes, keyboard clipboard chips, YouTube
 * mobile Share text with titles/stripped newlines, glued URLs when pasting into a
 * non-empty box, protocol-less URLs, shorts/live/embed/attribution links, and
 * invisible clipboard characters).
 */

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function cleanTrailingPunctuation(url: string): string {
  return url.replace(/[),.;\]}'"`]+$/, '').trim();
}

/**
 * Splits a string so glued URLs like "Titlehttps://youtu.be/AAAhttps://youtu.be/BBB"
 * become separate candidate tokens cleanly.
 */
function findAllHttpUrls(text: string): string[] {
  const normalized = text
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/(https?:\/\/)/gi, ' $1')
    .trim();
  if (!normalized) return [];

  const matches = normalized.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const results: string[] = [];
  for (const m of matches) {
    const cleaned = cleanTrailingPunctuation(m);
    if (cleaned) results.push(cleaned);
  }
  return results;
}

function findAllBareYouTubeUrls(text: string): string[] {
  const normalized = text
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/(https?:\/\/)/gi, ' $1')
    .replace(/https?:\/\/[^\s<>"'`]+/gi, ' ')
    .replace(/((?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/)/gi, ' $1')
    .trim();
  if (!normalized) return [];

  const matches =
    normalized.match(
      /(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"'`]+/gi
    ) ?? [];
  return matches.map((m) => `https://${cleanTrailingPunctuation(m)}`).filter(Boolean);
}

/**
 * Extracts a clean http(s) or YouTube URL from arbitrary pasted/shared/typed text.
 * When multiple URLs exist (for example, a user manually pasted a new link into an
 * input box that already had an old link), prefers the LAST valid YouTube / http(s) URL.
 */
export function extractVideoUrlFromText(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!cleaned) return '';

  // 1. Direct http(s) URLs anywhere inside pasted/shared text (handles glued URLs!)
  const httpUrls = findAllHttpUrls(cleaned);
  if (httpUrls.length > 0) {
    // Prefer the LAST YouTube URL if multiple exist (newly pasted link)
    for (let i = httpUrls.length - 1; i >= 0; i -= 1) {
      if (extractYouTubeIdFromSingleCandidate(httpUrls[i])) {
        return httpUrls[i];
      }
    }
    return httpUrls[httpUrls.length - 1];
  }

  // 2. Protocol-less YouTube links anywhere inside shared text
  const bareYtUrls = findAllBareYouTubeUrls(cleaned);
  if (bareYtUrls.length > 0) {
    return bareYtUrls[bareYtUrls.length - 1];
  }

  // 3. Protocol-less www. link
  const wwwMatch = cleaned.match(/www\.[^\s<>"'`]+\.[a-z]{2,}[^\s<>"'`]*/i);
  if (wwwMatch && wwwMatch[0]) {
    return `https://${cleanTrailingPunctuation(wwwMatch[0])}`;
  }

  // 4. Bare single-token domain/path like "lecture.example.com/video"
  if (!/\s/.test(cleaned) && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(cleaned)) {
    return `https://${cleaned}`;
  }

  return cleaned;
}

/**
 * Resolves manual paste / IME commit / typing inside the video link input box.
 * - If the user manually pastes a new link while an old link was already in the box
 *   (causing glued text like "oldUrlnewUrl" or "newUrloldUrl"), automatically isolates
 *   and returns ONLY the newly pasted link!
 * - If the user pastes YouTube mobile Share text ("Title https://youtu.be/..."),
 *   automatically extracts the clean URL so the lecture preview appears immediately!
 * - If the user is simply typing or deleting characters, preserves their exact edit.
 */
export function resolveManualVideoInputChange(nextRaw: string, prevRaw: string): string {
  if (!nextRaw) return '';
  const prevClean = (prevRaw || '').trim();
  const nextClean = nextRaw.trim();
  if (!nextClean) return nextRaw;

  const httpUrls = findAllHttpUrls(nextClean);
  const bareYtUrls = findAllBareYouTubeUrls(nextClean);
  const allUrls = [...httpUrls, ...bareYtUrls];

  // Case 1: Multiple URLs present (user pasted a new link without clearing the old one!)
  if (allUrls.length >= 2) {
    const prevExtracted = extractVideoUrlFromText(prevClean);
    const prevYtId = prevExtracted ? extractYouTubeIdFromSingleCandidate(prevExtracted) : null;

    // Pick the URL that is DIFFERENT from the previous one
    for (let i = allUrls.length - 1; i >= 0; i -= 1) {
      const candidate = allUrls[i];
      const candYtId = extractYouTubeIdFromSingleCandidate(candidate);
      if (prevYtId && candYtId && candYtId !== prevYtId) {
        return candidate;
      }
      if (prevExtracted && candidate.toLowerCase() !== prevExtracted.toLowerCase()) {
        return candidate;
      }
    }
    return allUrls[allUrls.length - 1];
  }

  // Case 2: Pasted YouTube Share text with extra title/emojis/text around a valid URL
  const charJump = nextRaw.length - (prevRaw || '').length;
  if (allUrls.length === 1 && charJump >= 6) {
    const onlyUrl = allUrls[0];
    if (onlyUrl !== nextClean && isValidVideoHttpUrl(onlyUrl)) {
      return onlyUrl;
    }
  }

  // Case 3: Single URL pasted with leading/trailing spaces or invisible characters
  if (charJump >= 8) {
    const extracted = extractVideoUrlFromText(nextRaw);
    if (extracted && isValidVideoHttpUrl(extracted) && extracted !== nextRaw) {
      return extracted;
    }
  }

  return nextRaw;
}

function extractYouTubeIdFromSingleCandidate(candidate: string): string | null {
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

      // Handle youtube.com/attribution_link?u=%2Fwatch%3Fv%3DVIDEO_ID...
      const uParam = parsed.searchParams.get('u');
      if (uParam) {
        try {
          const decoded = decodeURIComponent(uParam);
          const nested = new URL(decoded, 'https://www.youtube.com');
          const nestedV = nested.searchParams.get('v')?.trim() ?? '';
          if (YOUTUBE_ID_REGEX.test(nestedV)) return nestedV;
        } catch {
          // ignore malformed attribution param
        }
      }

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

  const regexFallback = candidate.match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|v\/))([a-zA-Z0-9_-]{11})/i
  );
  if (regexFallback && regexFallback[1] && YOUTUBE_ID_REGEX.test(regexFallback[1])) {
    return regexFallback[1];
  }

  return null;
}

export function extractYouTubeVideoId(rawInput: string): string | null {
  const candidate = extractVideoUrlFromText(rawInput);
  if (!candidate) return null;
  return extractYouTubeIdFromSingleCandidate(candidate);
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
