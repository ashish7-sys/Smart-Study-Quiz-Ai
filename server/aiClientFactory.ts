import { GoogleGenAI } from '@google/genai';
import { extractValidUserGeminiKey } from './requestGeminiContext.ts';

export function extractUserGeminiKey(headers: Record<string, unknown>): string {
  const raw = headers?.['x-user-gemini-key'] ?? headers?.['X-User-Gemini-Key'] ?? '';
  return extractValidUserGeminiKey(raw) ?? '';
}

export function maskGeminiKey(apiKey?: string): string {
  const clean = (apiKey || '').trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 6)}••••${clean.slice(-2)}`;
}

/**
 * Creates a GoogleGenAI client for a single request.
 * For Google's new `AQ.` authorization keys, installs a custom fetch wrapper that
 * strips any `?key=` query parameter and `Authorization` header and sends ONLY the
 * `x-goog-api-key` header cleanly.
 *
 * Security invariant: if a caller explicitly passes a personal key, we NEVER fall back
 * silently to the server owner's `process.env.GEMINI_API_KEY`.
 */
export function createGeminiClientForRequest(
  userApiKey?: string,
  options?: { apiVersion?: string; headers?: Record<string, string> }
): { ai: GoogleGenAI; isPersonalKey: boolean } {
  const cleanUserKey = extractValidUserGeminiKey(userApiKey) ?? '';
  const activeKey = cleanUserKey || (process.env.GEMINI_API_KEY || '').trim();
  const isPersonalKey = Boolean(cleanUserKey);

  if (!activeKey || activeKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your free Gemini API key in Settings > Secrets to enable AI features.'
    );
  }

  const isAqKey = activeKey.startsWith('AQ.');
  const customFetch: typeof fetch | undefined = isAqKey
    ? async (input, init) => {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const urlObj = new URL(rawUrl);
        urlObj.searchParams.delete('key');
        const nextHeaders = new Headers(init?.headers || {});
        nextHeaders.set('x-goog-api-key', activeKey);
        nextHeaders.delete('authorization');
        return fetch(urlObj.toString(), { ...init, headers: nextHeaders });
      }
    : undefined;

  const mergedHeaders: Record<string, string> = {
    'User-Agent': 'aistudio-build',
    ...(options?.headers ?? {}),
  };

  const apiVersion = options?.apiVersion ?? 'v1beta';
  const httpOptions: {
    apiVersion?: string;
    headers: Record<string, string>;
    fetch?: typeof fetch;
  } = {
    apiVersion,
    headers: mergedHeaders,
    ...(customFetch ? { fetch: customFetch } : {}),
  };

  const ai = new GoogleGenAI({
    apiKey: activeKey,
    apiVersion,
    httpOptions: httpOptions as never,
  });

  return { ai, isPersonalKey };
}
