import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { Request } from 'express';

const userGeminiKeyStorage = new AsyncLocalStorage<string>();

export function extractValidUserGeminiKey(raw: unknown): string | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw || '';
  if (typeof value !== 'string') return undefined;
  const trimmed = value
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/^[\s\u00A0\u202F]+|[\s\u00A0\u202F]+$/g, '');
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  if (
    /^AQ\.[A-Za-z0-9._-]{35,140}$/.test(trimmed) ||
    /^AIza[A-Za-z0-9_-]{35}$/.test(trimmed)
  ) {
    return trimmed;
  }
  return undefined;
}

export function getUserGeminiKeyFromRequest(req: Request): string | undefined {
  return extractValidUserGeminiKey(req.headers['x-user-gemini-key']);
}

/**
 * Returns true if the request included a non-empty `x-user-gemini-key` header
 * that failed validation — callers must reject with 401 rather than silently
 * falling back to the server owner's GEMINI_API_KEY.
 */
export function hasInvalidUserGeminiKeyHeader(req: Request): boolean {
  const raw = req.headers['x-user-gemini-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !value.trim()) return false;
  return extractValidUserGeminiKey(value) === undefined;
}

/**
 * Returns a non-reversible SHA-256 scope ID for per-key cooldown isolation
 * without ever storing the raw API key in memory maps.
 */
export function getUserKeyCooldownScope(userKey?: string): string {
  if (!userKey) return 'server';
  const digest = crypto.createHash('sha256').update(userKey).digest('hex').slice(0, 12);
  return `user:${digest}`;
}

export function getRequestUserGeminiKey(): string | undefined {
  return userGeminiKeyStorage.getStore();
}

export function runWithUserGeminiKey<T>(key: string | undefined, fn: () => T): T {
  if (!key) return fn();
  return userGeminiKeyStorage.run(key, fn);
}
