import { describe, expect, it } from 'vitest';
import { clampPane, PANE_MAX, PANE_MIN, parsePane } from './pane-split.ts';

describe('pane split', () => {
  it('keeps fractions inside the usable range', () => {
    expect(clampPane(0.5)).toBe(0.5);
    expect(clampPane(-1)).toBe(PANE_MIN);
    expect(clampPane(2)).toBe(PANE_MAX);
  });

  it('treats missing or garbled storage as the automatic layout', () => {
    expect(parsePane(null)).toBeNull();
    expect(parsePane('')).toBeNull();
    expect(parsePane('wide')).toBeNull();
    expect(parsePane('0.6')).toBe(0.6);
    expect(parsePane('5')).toBe(PANE_MAX);
  });
});
