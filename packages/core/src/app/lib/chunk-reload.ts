import { isImportFailure } from './slide-errors';

const PRELOAD_FAILURE_RE = /Unable to preload CSS|Loading (?:CSS )?chunk [\w-]+ failed/i;
const RELOADED_BUILD_KEY = 'open-slide:chunk-reload-build';

let reloading = false;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return isImportFailure(new Error(message)) || PRELOAD_FAILURE_RE.test(message);
}

function entryScript(): string {
  return document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '';
}

// After a redeploy the hashed chunks this tab was built against are gone.
// Reloading picks up the new build instead of showing a load error.
export function reloadForChunkError(error: unknown, build?: string): boolean {
  if (reloading) return true;
  if (import.meta.hot || typeof window === 'undefined' || !isChunkLoadError(error)) return false;
  try {
    // At most one reload per build: if a chunk still fails after reloading
    // into the same build, it is really missing, however long it took to fail.
    const current = build ?? entryScript();
    if (window.sessionStorage.getItem(RELOADED_BUILD_KEY) === current) return false;
    window.sessionStorage.setItem(RELOADED_BUILD_KEY, current);
  } catch {
    return false;
  }
  reloading = true;
  window.location.reload();
  return true;
}

export function resetChunkReloadForTests() {
  reloading = false;
}

export function installChunkReload() {
  if (import.meta.hot) return;
  window.addEventListener('vite:preloadError', (event) => {
    const { payload } = event as Event & { payload?: unknown };
    if (reloadForChunkError(payload ?? 'Unable to preload CSS')) event.preventDefault();
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (reloadForChunkError(event.reason)) event.preventDefault();
  });
}
