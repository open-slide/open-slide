import { afterEach, describe, expect, it, vi } from 'vitest';
import { inlineSvgStyles, normalizeLocalPaintUrl } from './raster';

const SVG_NS = 'http://www.w3.org/2000/svg';

type FakeSvgEl = {
  tagName: string;
  namespaceURI: string;
  attrs: Map<string, string>;
  styles: Map<string, string>;
  children: FakeSvgEl[];
  style: { setProperty: (prop: string, value: string) => void };
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  querySelectorAll: (selector: string) => FakeSvgEl[];
};

function makeFakeElement(
  tagName: string,
  namespaceURI: string,
  initialStyle?: string,
  children: FakeSvgEl[] = [],
): FakeSvgEl {
  const attrs = new Map<string, string>();
  if (initialStyle !== undefined) attrs.set('style', initialStyle);
  const styles = new Map<string, string>();
  return {
    tagName,
    namespaceURI,
    attrs,
    styles,
    children,
    style: {
      setProperty: (prop, value) => {
        styles.set(prop, value);
        attrs.set(
          'style',
          Array.from(styles.entries())
            .map(([k, v]) => `${k}: ${v}`)
            .join('; '),
        );
      },
    },
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      attrs.set(name, value);
    },
    removeAttribute: (name) => {
      attrs.delete(name);
    },
    querySelectorAll: (selector) => {
      const out: FakeSvgEl[] = [];
      const walk = (nodes: FakeSvgEl[]) => {
        for (const n of nodes) {
          if (selector === '*' || n.tagName.toLowerCase() === selector.toLowerCase()) {
            out.push(n);
          }
          walk(n.children);
        }
      };
      walk(children);
      return out;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('normalizeLocalPaintUrl', () => {
  it('rewrites same-document absolute url(#id) paint servers to local fragments', () => {
    expect(
      normalizeLocalPaintUrl(
        'url("http://localhost:5173/slides/demo#wave-grad")',
        'http://localhost:5173/slides/demo#slide-1',
      ),
    ).toBe('url("#wave-grad")');
    expect(normalizeLocalPaintUrl('url(#wave-grad)', 'http://localhost:5173/slides/demo')).toBe(
      'url(#wave-grad)',
    );
  });

  it('leaves external paint URLs untouched', () => {
    expect(
      normalizeLocalPaintUrl(
        'url("https://example.com/other.svg#grad")',
        'http://localhost:5173/slides/demo',
      ),
    ).toBe('url("https://example.com/other.svg#grad")');
  });
});

describe('inlineSvgStyles', () => {
  it('inlines computed presentation styles onto SVG descendants and restores prior style attributes', () => {
    const path = makeFakeElement('path', SVG_NS);
    const stop = makeFakeElement('stop', SVG_NS, 'opacity: 0.9');
    const htmlInsideForeign = makeFakeElement('div', 'http://www.w3.org/1999/xhtml');
    const svg = makeFakeElement('svg', SVG_NS, undefined, [path, stop, htmlInsideForeign]);

    const computed = new Map<unknown, Record<string, string>>([
      [
        path,
        {
          fill: 'none',
          stroke: 'url("http://localhost:5173/slides/demo#grad-1")',
          'stroke-width': '2px',
        },
      ],
      [stop, { 'stop-color': 'rgb(246, 166, 96)', 'stop-opacity': '1' }],
    ]);

    vi.stubGlobal('location', { href: 'http://localhost:5173/slides/demo' });
    vi.stubGlobal('getComputedStyle', (el: unknown) => ({
      getPropertyValue: (prop: string) => computed.get(el)?.[prop] ?? '',
    }));

    const restore = inlineSvgStyles([svg as unknown as Element]);

    expect(path.styles.get('fill')).toBe('none');
    expect(path.styles.get('stroke')).toBe('url("#grad-1")');
    expect(path.styles.get('stroke-width')).toBe('2px');
    expect(stop.styles.get('stop-color')).toBe('rgb(246, 166, 96)');
    expect(htmlInsideForeign.styles.size).toBe(0);

    restore();

    expect(path.getAttribute('style')).toBeNull();
    expect(stop.getAttribute('style')).toBe('opacity: 0.9');
  });
});
