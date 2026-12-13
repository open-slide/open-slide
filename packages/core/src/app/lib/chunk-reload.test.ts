import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, reloadForChunkError, resetChunkReloadForTests } from './chunk-reload';

const STALE = new TypeError(
  'Failed to fetch dynamically imported module: https://example.com/assets/index-DrrqFCw_.js',
);

function stubWindow() {
  const reload = vi.fn();
  const store = new Map<string, string>();
  vi.stubGlobal('window', {
    location: { reload },
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
  });
  return reload;
}

describe('chunk reload', () => {
  beforeEach(() => resetChunkReloadForTests());
  afterEach(() => vi.unstubAllGlobals());

  it('recognizes dynamic import and preload failures', () => {
    expect(isChunkLoadError(STALE)).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/index.css'))).toBe(true);
    expect(isChunkLoadError('error loading dynamically imported module')).toBe(true);
    expect(isChunkLoadError(new Error('Unexpected token'))).toBe(false);
  });

  it('reloads once, then waits out the cooldown', () => {
    const reload = stubWindow();
    expect(reloadForChunkError(STALE, 1_000_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    resetChunkReloadForTests();
    expect(reloadForChunkError(STALE, 1_005_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(reloadForChunkError(STALE, 1_020_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('leaves other errors alone', () => {
    const reload = stubWindow();
    expect(reloadForChunkError(new Error('Unexpected token'), 1_000_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
