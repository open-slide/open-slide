import { isImportFailure } from './slide-errors';

const PRELOAD_FAILURE_RE = /Unable to preload CSS|Loading (?:CSS )?chunk [\w-]+ failed/i;
const RELOADED_AT_KEY = 'open-slide:chunk-reload-at';
// A chunk that is really gone (not just replaced by a redeploy) must not
// trap the tab in a reload loop.
const COOLDOWN_MS = 15_000;

let reloading = false;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return isImportFailure(new Error(message)) || PRELOAD_FAILURE_RE.test(message);
}

// After a redeploy the hashed chunks this tab was built against are gone.
// Reloading picks up the new build instead of showing a load error.
export function reloadForChunkError(error: unknown, now = Date.now()): boolean {
  if (reloading) return true;
  if (import.meta.hot || typeof window === 'undefined' || !isChunkLoadError(error)) return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOADED_AT_KEY));
    if (now - last < COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(now));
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
