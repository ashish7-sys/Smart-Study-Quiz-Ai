import React from 'react';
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
 * Wraps a dynamic component loader with a synchronous resolved cache so once
 * `load()` settles during the portal transition, mounting `Component` never
 * triggers React `<Suspense>` fallback spinners after the animation completes.
 */
export function createPreloadableLazy<P extends object>(
  loader: () => Promise<{ default: React.ComponentType<P> }>
) {
  let Resolved: React.ComponentType<P> | null = null;
  let pending: Promise<{ default: React.ComponentType<P> }> | null = null;

  const loadModule = (): Promise<{ default: React.ComponentType<P> }> => {
    if (Resolved) {
      return Promise.resolve({ default: Resolved });
    }
    if (!pending) {
      pending = loader()
        .then((mod) => {
          Resolved = mod.default;
          return mod;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };

  const LazyInner = React.lazy(loadModule);

  const Component: React.FC<P> = (props) => {
    if (Resolved) {
      return React.createElement(Resolved, props);
    }
    return React.createElement(LazyInner, props);
  };

  return {
    load: async () => {
      await loadModule();
    },
    Component,
    isLoaded: () => Resolved !== null,
  };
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
