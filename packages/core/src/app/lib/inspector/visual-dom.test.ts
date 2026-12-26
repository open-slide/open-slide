import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Canvas } from './visual-dom.ts';
import { canTransform, locInstanceCount } from './visual-dom.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('locInstanceCount', () => {
  it('selects a sibling file and keeps an entry loc as line:column', () => {
    const selectors: string[] = [];
    const root = {
      querySelectorAll(selector: string) {
        selectors.push(selector);
        return { length: selector.includes('pages.tsx') ? 2 : 1 };
      },
    };
    expect(locInstanceCount(root, { file: 'pages.tsx', line: 12, column: 4 })).toBe(2);
    expect(locInstanceCount(root, { file: null, line: 12, column: 4 })).toBe(1);
    expect(selectors).toEqual(['[data-slide-loc="pages.tsx:12:4"]', '[data-slide-loc="12:4"]']);
  });
});

describe('canTransform', () => {
  it('requires a unique file-aware loc before a sibling element can move', () => {
    vi.stubGlobal('getComputedStyle', () => ({ display: 'block' }));
    const anchor = {
      isConnected: true,
      getBoundingClientRect: () => ({ width: 20, height: 20 }),
    };
    const selectors: string[] = [];
    const canvas = {
      root: {
        contains: () => true,
        querySelectorAll(selector: string) {
          selectors.push(selector);
          return selector === '[data-slide-loc="components/Card.tsx:3:4"]' ? [] : [anchor];
        },
      },
    } as unknown as Canvas;
    const sibling = {
      file: 'components/Card.tsx',
      line: 3,
      column: 4,
      anchor: anchor as unknown as HTMLElement,
    };
    expect(canTransform(sibling, canvas)).toBe(false);
    expect(canTransform({ ...sibling, file: null }, canvas)).toBe(true);
    expect(selectors).toEqual([
      '[data-slide-loc="components/Card.tsx:3:4"]',
      '[data-slide-loc="3:4"]',
    ]);
  });
});
