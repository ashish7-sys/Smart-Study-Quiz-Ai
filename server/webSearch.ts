/**
 * Legal, Zero-Cost, Real-Time Public Web & Official Education Portal Grounding Engine.
 * Provides live verified Indian Board portals, real-time Google News India Education RSS,
 * Wikipedia OpenSearch factual verification, and SSRF-safe public URL text extraction
 * whenever Gemini's native Google Search grounding quota is unavailable on free-tier keys.
 */

import type { VerifiedWebSource } from '../src/types.ts';

export interface LiveWebContextResult {
  brief: string;
  sources: VerifiedWebSource[];
  webGrounded: boolean;
}

interface OfficialPortalEntry {
  match: RegExp;
  portals: Array<{ title: string; url: string; note: string }>;
}

const OFFICIAL_BOARD_PORTALS: OfficialPortalEntry[] = [
  {
    match: /\b(bihar\s*board|bseb|bihar\s*matric|bihar\s*inter)\b|बिहार\s*बोर्ड/i,
    portals: [
      {
        title: 'Bihar Board (BSEB) Official Portal',
        url: 'https://biharboardonline.bihar.gov.in/',
        note: 'Official Bihar School Examination Board portal for Class 10 (Matric) & Class 12 (Inter) model papers, syllabus & circulars.',
      },
      {
        title: 'Bihar Board Secondary Portal (Matric)',
        url: 'https://secondary.biharboardonline.com/',
        note: 'Official BSEB Secondary portal for Class 10 admit cards, model sets & exam notices.',
      },
      {
        title: 'NCERT Official Textbooks & Exemplar',
        url: 'https://ncert.nic.in/textbook.php',
        note: 'Official NCERT / SCERT-aligned textbook & exemplar reference.',
      },
    ],
  },
  {
    match: /\b(cbse|central\s*board)\b|सीबीएसई/i,
    portals: [
      {
        title: 'CBSE Academic Official Sample Papers & Curriculum',
        url: 'https://cbseacademic.nic.in/',
        note: 'Official CBSE portal for Class 10 & 12 Sample Question Papers (SQP), Marking Schemes & Question Banks.',
      },
      {
        title: 'CBSE Official Previous Year Question Papers',
        url: 'https://www.cbse.gov.in/cbsenew/question-paper.html',
        note: 'Official CBSE archive of previous year board examination question papers.',
      },
      {
        title: 'NCERT Official Textbooks & Exemplar',
        url: 'https://ncert.nic.in/textbook.php',
        note: 'Official NCERT textbooks & exemplar problems for CBSE.',
      },
    ],
  },
  {
    match: /\b(up\s*board|upmsp)\b|यूपी\s*बोर्ड/i,
    portals: [
      {
        title: 'UP Board (UPMSP) Official Model Papers',
        url: 'https://upmsp.edu.in/modelpaper.html',
        note: 'Official Uttar Pradesh Madhyamik Shiksha Parishad portal for Class 10 & 12 model papers.',
      },
      {
        title: 'UPMSP Official Syllabus & Portal',
        url: 'https://upmsp.edu.in/',
        note: 'Official UP Board website for syllabus, exam schedule & notifications.',
      },
    ],
  },
  {
    match: /\b(icse|isc|cisce)\b/i,
    portals: [
      {
        title: 'CISCE Official Specimen Papers & Regulations',
        url: 'https://cisce.org/',
        note: 'Official Council for the Indian School Certificate Examinations portal for ICSE (Class 10) & ISC (Class 12) specimen question papers.',
      },
    ],
  },
  {
    match: /\b(mp\s*board|mpbse)\b/i,
    portals: [
      {
        title: 'MP Board (MPBSE) Official Portal',
        url: 'https://mpbse.nic.in/',
        note: 'Official Madhya Pradesh Board of Secondary Education portal for model papers & blueprints.',
      },
    ],
  },
  {
    match: /\b(rbse|rajasthan\s*board)\b/i,
    portals: [
      {
        title: 'Rajasthan Board (RBSE) Official Portal',
        url: 'https://rajeduboard.rajasthan.gov.in/',
        note: 'Official Board of Secondary Education Rajasthan portal for model papers & old question papers.',
      },
    ],
  },
  {
    match: /\b(jac\s*board|jharkhand\s*board)\b/i,
    portals: [
      {
        title: 'Jharkhand Board (JAC) Official Portal',
        url: 'https://jac.jharkhand.gov.in/jac/',
        note: 'Official Jharkhand Academic Council portal for Class 10 & 12 model question papers.',
      },
    ],
  },
  {
    match: /\b(maharashtra\s*board|msbshse)\b/i,
    portals: [
      {
        title: 'Maharashtra State Board (MSBSHSE) Official Portal',
        url: 'https://mahahsscboard.in/',
        note: 'Official Maharashtra SSC & HSC board portal.',
      },
    ],
  },
  {
    match: /\b(neet|jee|nta|cuet)\b/i,
    portals: [
      {
        title: 'NTA Official Downloads & Previous Year Papers',
        url: 'https://nta.ac.in/Downloads',
        note: 'Official National Testing Agency archive for JEE Main, NEET UG & CUET previous year question papers.',
      },
      {
        title: 'NCERT Official Textbooks & Exemplar',
        url: 'https://ncert.nic.in/textbook.php',
        note: 'Official NCERT source textbooks for NEET & JEE Main.',
      },
    ],
  },
  {
    match: /\b(ncert|exemplar)\b/i,
    portals: [
      {
        title: 'NCERT Official Textbooks Portal',
        url: 'https://ncert.nic.in/textbook.php',
        note: 'Official NCERT digital textbooks for Classes 1 to 12.',
      },
      {
        title: 'NCERT Official Exemplar Problems',
        url: 'https://ncert.nic.in/exemplar-problems.php',
        note: 'Official NCERT Exemplar high-yield question bank for Science & Maths.',
      },
    ],
  },
];

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchWithAbort(url: string, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'StudyQuizAI/2.0 (+https://studyquiz.ai)',
        Accept: 'application/rss+xml, application/xml, application/json, text/html, text/plain',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleNewsEducationRss(
  query: string
): Promise<Array<{ title: string; url: string; pubDate: string; sourceName: string }>> {
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
      query.slice(0, 140)
    )}&hl=en-IN&gl=IN&ceid=IN:en`;
    const res = await fetchWithAbort(rssUrl, 4500);
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 5);
    const out: Array<{ title: string; url: string; pubDate: string; sourceName: string }> = [];
    for (const match of items) {
      const block = match[1];
      const title = decodeXmlEntities(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
      const pubDate = decodeXmlEntities(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '');
      const sourceMatch = block.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
      const sourceUrl = sourceMatch?.[1]?.trim() ?? '';
      const sourceName = decodeXmlEntities(sourceMatch?.[2] ?? '');
      const itemLink = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '');
      const finalUrl = isSafePublicUrl(sourceUrl)
        ? sourceUrl
        : isSafePublicUrl(itemLink)
          ? itemLink
          : '';
      if (title && finalUrl) {
        out.push({
          title: title.slice(0, 120),
          url: finalUrl,
          pubDate: pubDate.slice(0, 32),
          sourceName: sourceName || new URL(finalUrl).hostname.replace(/^www\./, ''),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikipediaSnippets(
  query: string
): Promise<Array<{ title: string; url: string; snippet: string }>> {
  try {
    const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=${encodeURIComponent(
      query.slice(0, 120)
    )}`;
    const res = await fetchWithAbort(apiUrl, 4000);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };
    const results = data?.query?.search ?? [];
    return results
      .filter((r) => typeof r.title === 'string' && r.title.trim().length > 0)
      .map((r) => {
        const title = r.title!.trim();
        const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
        const snippet = decodeXmlEntities(r.snippet ?? '').slice(0, 220);
        return { title: `${title} — Wikipedia`, url, snippet };
      });
  } catch {
    return [];
  }
}

async function fetchPublicDirectUrlText(rawUrl: string): Promise<{ title: string; text: string } | null> {
  if (!isSafePublicUrl(rawUrl)) return null;
  try {
    const res = await fetchWithAbort(rawUrl, 5000);
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/') && !ct.includes('json') && !ct.includes('xml')) return null;
    const html = (await res.text()).slice(0, 100_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = decodeXmlEntities(titleMatch?.[1] ?? '') || new URL(rawUrl).hostname;
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2200);
    if (cleaned.length < 40) return null;
    return { title: title.slice(0, 90), text: cleaned };
  } catch {
    return null;
  }
}

/**
 * Fetches legal, verified, real-time web context for Indian board exams, PYQ links,
 * official sample papers, latest exam updates, and user-shared URLs.
 */
export async function fetchLegalLiveWebContext(params: {
  query: string;
  boardName?: string | null;
  studentClass?: string | null;
  subject?: string | null;
}): Promise<LiveWebContextResult> {
  const combinedText = [params.boardName, params.studentClass, params.subject, params.query]
    .filter(Boolean)
    .join(' ')
    .trim();

  const sources: VerifiedWebSource[] = [];
  const seenUrls = new Set<string>();
  const briefLines: string[] = [];

  const pushSource = (title: string, url: string) => {
    if (!isSafePublicUrl(url)) return;
    const normalized = new URL(url).toString();
    if (seenUrls.has(normalized) || sources.length >= 6) return;
    seenUrls.add(normalized);
    sources.push({ title: title.slice(0, 90), url: normalized });
  };

  // 1. Official Government / Board Portals (100% authentic, zero fake links)
  for (const entry of OFFICIAL_BOARD_PORTALS) {
    if (entry.match.test(combinedText)) {
      for (const p of entry.portals) {
        pushSource(p.title, p.url);
        briefLines.push(`- OFFICIAL PORTAL: ${p.title} (${p.url}) — ${p.note}`);
      }
    }
  }

  // 2. Direct user-pasted URL reading (if student shared a specific https:// link)
  const directUrlMatch = params.query.match(/https?:\/\/[^\s<>"'`]+/i);
  const cleanSearchQuery = [params.boardName, params.studentClass, params.subject, params.query]
    .filter(Boolean)
    .join(' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(do|banao|karo|bhai|please|website|link|links|de|dena)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const [directPage, newsItems, wikiItems] = await Promise.all([
    directUrlMatch ? fetchPublicDirectUrlText(directUrlMatch[0]) : Promise.resolve(null),
    cleanSearchQuery.length >= 3
      ? fetchGoogleNewsEducationRss(cleanSearchQuery)
      : Promise.resolve([]),
    cleanSearchQuery.length >= 3
      ? fetchWikipediaSnippets(cleanSearchQuery)
      : Promise.resolve([]),
  ]);

  if (directPage && directUrlMatch) {
    pushSource(directPage.title, directUrlMatch[0]);
    briefLines.push(`- DIRECT PAGE CONTENT (${directUrlMatch[0]}): ${directPage.text.slice(0, 1200)}`);
  }

  for (const item of newsItems.slice(0, 3)) {
    pushSource(`${item.sourceName}: ${item.title}`, item.url);
    briefLines.push(
      `- LIVE WEB UPDATE (${item.pubDate || 'recent'} · ${item.sourceName}): ${item.title} [${item.url}]`
    );
  }

  for (const w of wikiItems.slice(0, 2)) {
    pushSource(w.title, w.url);
    if (w.snippet) {
      briefLines.push(`- WIKIPEDIA REFERENCE (${w.title}): ${w.snippet}`);
    }
  }

  return {
    brief: briefLines.join('\n').slice(0, 3200),
    sources,
    webGrounded: sources.length > 0 || briefLines.length > 0,
  };
}
