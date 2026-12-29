import { describe, expect, it } from 'vitest';
import { isSlideModule, stampSlideCall } from './stamp-slide-call.ts';

const Heading = () => null;

describe('stampSlideCall', () => {
  it('writes a 0-based column for a slide component call', () => {
    const props = stampSlideCall(
      Heading,
      { children: 'Shared heading click target' },
      {
        fileName: '/repo/slides/shared-select/index.tsx',
        lineNumber: 11,
        columnNumber: 5,
      },
    );
    expect(props).toEqual({
      children: 'Shared heading click target',
      'data-slide-loc': '11:4',
    });
  });

  it('leaves host elements and non-slide modules alone', () => {
    const props = { children: 'x' };
    expect(
      stampSlideCall('div', props, {
        fileName: '/repo/slides/shared-select/index.tsx',
        lineNumber: 2,
        columnNumber: 3,
      }),
    ).toBe(props);
    expect(
      stampSlideCall(Heading, props, {
        fileName: '/repo/components/shared.tsx',
        lineNumber: 4,
        columnNumber: 3,
      }),
    ).toBe(props);
    expect(
      stampSlideCall(Heading, props, {
        fileName: '/repo/slides/cover/helper.tsx',
        lineNumber: 4,
        columnNumber: 5,
      }),
    ).toBe(props);
    expect(
      stampSlideCall(Heading, props, {
        fileName: '/repo/slides/cover/helper/index.tsx',
        lineNumber: 4,
        columnNumber: 5,
      }),
    ).toBe(props);
  });

  it('keeps a location the component already declared', () => {
    const props = { 'data-slide-loc': '2:2', children: 'x' };
    expect(
      stampSlideCall(Heading, props, {
        fileName: 'slides/shared-select/index.tsx',
        lineNumber: 9,
        columnNumber: 4,
      }),
    ).toBe(props);
  });
});

describe('isSlideModule', () => {
  it('accepts a deck module and rejects a file sitting directly in slides', () => {
    expect(isSlideModule('C:\\repo\\slides\\shared-select\\index.tsx?t=1')).toBe(true);
    expect(isSlideModule('slides/root.tsx')).toBe(false);
    expect(isSlideModule('/repo/slides/shared-select/index.test.tsx')).toBe(false);
    expect(isSlideModule('/repo/slides/cover/helper.tsx')).toBe(false);
    expect(isSlideModule('/repo/slides/cover/helper/index.tsx')).toBe(false);
  });
});
