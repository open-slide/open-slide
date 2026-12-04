import { useState } from 'react';

export const PANE_MIN = 0.2;
export const PANE_MAX = 0.85;

export function clampPane(fraction: number): number {
  return Math.min(PANE_MAX, Math.max(PANE_MIN, fraction));
}

// null means the pane follows the automatic layout.
export function parsePane(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? clampPane(n) : null;
}

export function useStoredPane(key: string) {
  const [value, setValue] = useState<number | null>(() => {
    try {
      return parsePane(window.localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  const set = (next: number | null) => {
    const v = next === null ? null : clampPane(next);
    setValue(v);
    try {
      if (v === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, String(v));
    } catch {}
  };
  return [value, set] as const;
}
