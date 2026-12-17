import type { WorkspaceTab } from '../types';

export type TabLoaderFn = () => Promise<unknown>;

const preloadedPromises = new Map<string, Promise<void>>();

export function createTabPreloader(loaders: Partial<Record<WorkspaceTab, TabLoaderFn>>) {
  const preloadTab = (tab: WorkspaceTab): Promise<void> => {
    const loader = loaders[tab];
    if (!loader) return Promise.resolve();
    const existing = preloadedPromises.get(tab);
    if (existing) return existing;

    const promise = Promise.resolve()
      .then(() => loader())
      .then(() => undefined)
      .catch(() => {
        // Allow retry on transient network failure
        preloadedPromises.delete(tab);
      });

    preloadedPromises.set(tab, promise);
    return promise;
  };

  const resetCacheForTests = () => {
    preloadedPromises.clear();
  };

  return { preloadTab, resetCacheForTests };
}

/**
 * Waits for a preload promise up to `maxWaitMs` so a slow network never hangs
 * the screen transition indefinitely.
 */
export function awaitWithTimeout(promise: Promise<void>, maxWaitMs = 3500): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    promise.then(
      () => {
        clearTimeout(timer);
        finish();
      },
      () => {
        clearTimeout(timer);
        finish();
      }
    );
  });
}
