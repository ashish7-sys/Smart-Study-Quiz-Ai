import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request } from 'express';

const userGeminiKeyStorage = new AsyncLocalStorage<string>();

export function extractValidUserGeminiKey(raw: unknown): string | undefined {
  const value = (Array.isArray(raw) ? raw[0] : raw || '');
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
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

export function getRequestUserGeminiKey(): string | undefined {
  return userGeminiKeyStorage.getStore();
}

export function runWithUserGeminiKey<T>(key: string | undefined, fn: () => T): T {
  if (!key) return fn();
  return userGeminiKeyStorage.run(key, fn);
}
