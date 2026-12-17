import { afterEach, describe, expect, it, vi } from 'vitest';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

interface FakeAttr {
  name: string;
  localName: string;
  namespaceURI: string | null;
  value: string;
}

class FakeElement {
  readonly tagName: string;
  readonly namespaceURI: string;
  parent: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attributes: FakeAttr[] = [];
  textContent = '';
  readonly style: Record<string, unknown> = {
    setProperty(name: string, value: string) {
      this[name] = value;
    },
  };

  constructor(tagName: string, namespaceURI = HTML_NS) {
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
  }

  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  set id(value: string) {
    this.setAttribute('id', value);
  }

  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  getAttribute(name: string): string | null {
    return this.attributes.find((a) => a.name === name)?.value ?? null;
  }

  getAttributeNS(namespaceURI: string | null, localName: string): string | null {
    return (
      this.attributes.find((a) => a.namespaceURI === namespaceURI && a.localName === localName)
        ?.value ?? null
    );
  }

  setAttribute(name: string, value: string): void {
    const existing = this.attributes.find((a) => a.name === name && a.namespaceURI === null);
    if (existing) {
      existing.value = value;
      return;
    }
    this.attributes.push({ name, localName: name, namespaceURI: null, value });
  }

  setAttributeNS(namespaceURI: string | null, qualifiedName: string, value: string): void {
    const localName = qualifiedName.includes(':')
      ? (qualifiedName.split(':')[1] ?? qualifiedName)
      : qualifiedName;
    const existing = this.attributes.find(
      (a) => a.namespaceURI === namespaceURI && a.localName === localName,
    );
    if (existing) {
      existing.name = qualifiedName;
      existing.value = value;
      return;
    }
    this.attributes.push({ name: qualifiedName, localName, namespaceURI, value });
  }

  appendChild(child: FakeElement): FakeElement {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }

  prepend(...nodes: FakeElement[]): void {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node) continue;
      node.remove();
      node.parent = this;
      this.children.unshift(node);
    }
  }

  remove(): void {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }

  contains(other: FakeElement): boolean {
    let cur: FakeElement | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parent;
    }
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const walk = (node: FakeElement, insideSvg: boolean) => {
      for (const child of node.children) {
        const tag = child.tagName.toLowerCase();
        const isSvgRoot = tag === 'svg';
        const nowInsideSvg = insideSvg || isSvgRoot;

        if (selector === '*') {
          results.push(child);
        } else if (selector === 'style') {
          if (tag === 'style') results.push(child);
        } else if (selector === 'svg[id], svg [id]') {
          if (nowInsideSvg && child.getAttribute('id') !== null) {
            results.push(child);
          }
        } else if (selector === '[data-waitfor]') {
          if (child.getAttribute('data-waitfor') !== null) {
            results.push(child);
          }
        }

        walk(child, nowInsideSvg);
      }
    };
    walk(this, this.tagName.toLowerCase() === 'svg');
    return results;
  }
}

function el(
  tagName: string,
  attrs: Record<string, string> = {},
  children: FakeElement[] = [],
  namespaceURI = HTML_NS,
): FakeElement {
  const node = new FakeElement(tagName, namespaceURI);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'xlink:href') {
      node.setAttributeNS(XLINK_NS, 'xlink:href', value);
    } else {
      node.setAttribute(key, value);
    }
  }
  for (const child of children) {
    node.appendChild(child);
  }
  return node;
}

function svgEl(
  tagName: string,
  attrs: Record<string, string> = {},
  children: FakeElement[] = [],
): FakeElement {
  return el(tagName, attrs, children, SVG_NS);
}

function findFirstById(root: FakeElement, id: string): FakeElement | null {
  for (const node of root.querySelectorAll('*')) {
    if (node.getAttribute('id') === id) return node;
  }
  return null;
}

const renderPageMock = vi.fn<(container: FakeElement, pageIndex: number) => void>();

vi.mock('react-dom/client', () => ({
  createRoot: (container: FakeElement) => ({
    render: (element: { props?: { index?: number } }) => {
      renderPageMock(container, element?.props?.index ?? 0);
    },
    unmount: () => {
      for (const child of [...container.children]) child.remove();
    },
  }),
}));

vi.mock('./desktop', () => ({
  desktopHost: null,
}));

vi.mock('./dom', () => ({
  nextPaint: () => Promise.resolve(),
  sleep: () => Promise.resolve(),
}));

vi.mock('./print-ready', () => ({
  isFrameAnimationSettled: () => true,
  waitForDataWaitfor: () => Promise.resolve(true),
  waitForFonts: () => Promise.resolve(),
}));

import { exportSlideAsPdf, scopePrintSvgIds } from './export-pdf';

afterEach(() => {
  vi.unstubAllGlobals();
  renderPageMock.mockReset();
});

describe('exportSlideAsPdf', () => {
  it('prepends #os-print-root before the hidden app DOM and scopes SVG ids per page', async () => {
    const head = el('head');
    const appRoot = el('div', { id: 'root' }, [
      svgEl('svg', {}, [
        svgEl('defs', {}, [svgEl('marker', { id: 'arrow', 'data-source': 'hidden-app' })]),
        svgEl('path', { 'marker-end': 'url(#arrow)' }),
      ]),
    ]);
    const body = el('body', {}, [appRoot]);

    const listeners = new Map<string, Set<() => void>>();
    const doc = {
      head,
      body,
      title: 'Original',
      createElement: (tag: string) => new FakeElement(tag),
    };

    let printRootFirstChild = false;
    let page0MarkerSource: string | null = null;
    let page1MarkerSource: string | null = null;

    const win = {
      addEventListener: (event: string, fn: () => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      },
      removeEventListener: (event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      },
      print: () => {
        const printRoot = body.firstChild;
        printRootFirstChild = printRoot?.id === 'os-print-root';

        const paths =
          printRoot?.querySelectorAll('*').filter((node) => node.tagName === 'path') ?? [];
        const extractId = (value: string | null) => value?.match(/url\(#([^)]+)\)/)?.[1] ?? '';

        const p0Target = findFirstById(body, extractId(paths[0]?.getAttribute('marker-end') ?? ''));
        const p1Target = findFirstById(body, extractId(paths[1]?.getAttribute('marker-end') ?? ''));
        page0MarkerSource = p0Target?.getAttribute('data-source') ?? null;
        page1MarkerSource = p1Target?.getAttribute('data-source') ?? null;

        for (const fn of [...(listeners.get('afterprint') ?? [])]) fn();
      },
    };

    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('getComputedStyle', () => ({ backgroundImage: 'none' }));

    renderPageMock.mockImplementation((container, pageIndex) => {
      container.appendChild(
        svgEl('svg', {}, [
          svgEl('defs', {}, [svgEl('marker', { id: 'arrow', 'data-source': `page-${pageIndex}` })]),
          svgEl('path', { 'marker-end': 'url(#arrow)' }),
        ]),
      );
    });

    const Page = () => null;
    await exportSlideAsPdf({ default: [Page, Page], meta: { title: 'Deck' } }, 'deck-id');

    expect(printRootFirstChild).toBe(true);
    expect(page0MarkerSource).toBe('page-0');
    expect(page1MarkerSource).toBe('page-1');
    expect(body.children).toEqual([appRoot]);
    expect(head.children).toEqual([]);
  });
});

describe('scopePrintSvgIds', () => {
  it('rewrites url(#id), quoted url(), inline style, and <style> references per frame', () => {
    const marker0 = svgEl('marker', { id: 'arrow' });
    const grad0 = svgEl('linearGradient', { id: 'grad' });
    const clip0 = svgEl('clipPath', { id: 'clip' });
    const style0 = el('style');
    style0.textContent = '.edge { marker-end: url("#arrow"); fill: URL(#grad); }';
    const path0 = svgEl('path', {
      'marker-end': 'url(#arrow)',
      fill: "url('#grad')",
      filter: 'url(#external-filter)',
    });
    const htmlBox0 = el('div', { style: 'clip-path: url( #clip ); color: red;' });
    const frame0 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', { id: 'diagram-root' }, [
        svgEl('defs', {}, [marker0, grad0, clip0]),
        style0,
        path0,
      ]),
      htmlBox0,
    ]);

    const marker1 = svgEl('marker', { id: 'arrow' });
    const path1 = svgEl('path', { 'marker-start': 'url(#arrow)' });
    const frame1 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker1]), path1]),
    ]);

    scopePrintSvgIds([frame0 as unknown as Element, frame1 as unknown as Element], 'test-export');

    expect(marker0.getAttribute('id')).toBe('test-export-p0-arrow');
    expect(grad0.getAttribute('id')).toBe('test-export-p0-grad');
    expect(clip0.getAttribute('id')).toBe('test-export-p0-clip');
    expect(path0.getAttribute('marker-end')).toBe('url(#test-export-p0-arrow)');
    expect(path0.getAttribute('fill')).toBe("url('#test-export-p0-grad')");
    expect(path0.getAttribute('filter')).toBe('url(#external-filter)');
    expect(htmlBox0.getAttribute('style')).toBe(
      'clip-path: url(#test-export-p0-clip); color: red;',
    );
    expect(style0.textContent).toBe(
      '@scope ([data-os-print-frame="test-export-p0"]) {\n.edge { marker-end: url("#test-export-p0-arrow"); fill: url(#test-export-p0-grad); }\n}',
    );
    expect(frame0.getAttribute('data-os-print-frame')).toBe('test-export-p0');

    expect(marker1.getAttribute('id')).toBe('test-export-p1-arrow');
    expect(path1.getAttribute('marker-start')).toBe('url(#test-export-p1-arrow)');
    expect(frame0.children[0]?.getAttribute('id')).toBe('diagram-root');
  });

  it('rewrites matching CSS #id selectors without corrupting hex colors and scopes shared style rules per frame', () => {
    const shape0 = svgEl('rect', { id: 'abc' });
    const use0 = svgEl('use', { href: '#abc' });
    const style0 = el('style');
    style0.textContent =
      '#abc { fill: #abc; } #abc-other { fill: blue; } @media print { .edge { marker-end: url(#arrow); } }';
    const marker0 = svgEl('marker', { id: 'arrow' });
    const frame0 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker0]), style0, shape0, use0]),
    ]);

    const marker1 = svgEl('marker', { id: 'arrow' });
    const style1 = el('style');
    style1.textContent = '.edge { marker-end: url(#arrow); }';
    const frame1 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker1]), style1]),
    ]);

    scopePrintSvgIds([frame0 as unknown as Element, frame1 as unknown as Element], 'exp');

    expect(shape0.getAttribute('id')).toBe('exp-p0-abc');
    expect(use0.getAttribute('href')).toBe('#exp-p0-abc');
    expect(frame0.getAttribute('data-os-print-frame')).toBe('exp-p0');
    expect(style0.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p0"]) {\n#exp-p0-abc { fill: #abc; } #abc-other { fill: blue; } @media print { .edge { marker-end: url(#exp-p0-arrow); } }\n}',
    );
    expect(frame1.getAttribute('data-os-print-frame')).toBe('exp-p1');
    expect(style1.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p1"]) {\n.edge { marker-end: url(#exp-p1-arrow); }\n}',
    );
  });

  it('preserves hex colors in @supports feature queries while rewriting selector() and inner selectors', () => {
    const shape = svgEl('rect', { id: 'abc' });
    const useEl = svgEl('use', { href: '#abc' });
    const style = el('style');
    style.textContent =
      '@supports (color: #abc) { #abc { fill: red; } } @supports selector(#abc) and (color: #abc) { #abc { stroke: #abc; } }';
    const frame = el('div', { class: 'os-print-frame' }, [svgEl('svg', {}, [style, shape, useEl])]);

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    expect(shape.getAttribute('id')).toBe('exp-p0-abc');
    expect(style.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p0"]) {\n@supports (color: #abc) { #exp-p0-abc { fill: red; } } @supports selector(#exp-p0-abc) and (color: #abc) { #exp-p0-abc { stroke: #abc; } }\n}',
    );
  });

  it('rewrites :root declarations to :scope inside scoped print stylesheets while isolating them per frame', () => {
    const marker0 = svgEl('marker', { id: 'arrow' });
    const style0 = el('style');
    style0.textContent =
      ':root { --diagram-ink: red; } .edge { stroke: var(--diagram-ink); marker-end: url(#arrow); }';
    const frame0 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker0]), style0]),
    ]);

    const marker1 = svgEl('marker', { id: 'arrow' });
    const style1 = el('style');
    style1.textContent =
      ':root { --diagram-ink: blue; } .edge { stroke: var(--diagram-ink); marker-end: url(#arrow); }';
    const frame1 = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker1]), style1]),
    ]);

    scopePrintSvgIds([frame0 as unknown as Element, frame1 as unknown as Element], 'exp');

    expect(style0.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p0"]) {\n:scope { --diagram-ink: red; } .edge { stroke: var(--diagram-ink); marker-end: url(#exp-p0-arrow); }\n}',
    );
    expect(style1.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p1"]) {\n:scope { --diagram-ink: blue; } .edge { stroke: var(--diagram-ink); marker-end: url(#exp-p1-arrow); }\n}',
    );
  });

  it('keeps leading @import rules at the top level outside the @scope wrapper', () => {
    const marker = svgEl('marker', { id: 'arrow' });
    const style = el('style');
    style.textContent =
      '@import url("https://fonts.example.com/font.css");\n@import "theme.css" layer(base);\n:root { --ink: black; }\n.edge { marker-end: url(#arrow); }';
    const frame = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker]), style]),
    ]);

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    expect(style.textContent).toBe(
      '@import url("https://fonts.example.com/font.css");\n@import "theme.css" layer(base);\n@scope ([data-os-print-frame="exp-p0"]) {\n:scope { --ink: black; }\n.edge { marker-end: url(#exp-p0-arrow); }\n}',
    );
  });

  it('does not split unquoted data: URLs in @import and rewrites ID selectors in @scope preludes', () => {
    const group = svgEl('g', { id: 'shape' });
    const stop = svgEl('g', { id: 'limit' });
    const useEl = svgEl('use', { href: '#shape' });
    const useStop = svgEl('use', { href: '#limit' });
    const style = el('style');
    style.textContent =
      '@import url(data:text/css;charset=utf-8,.edge%7Bstroke:red%7D);\n@scope (#shape) to (#limit) { .edge { fill: red; } }';
    const frame = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [style, group, stop, useEl, useStop]),
    ]);

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    expect(style.textContent).toBe(
      '@import url(data:text/css;charset=utf-8,.edge%7Bstroke:red%7D);\n@scope ([data-os-print-frame="exp-p0"]) {\n@scope (#exp-p0-shape) to (#exp-p0-limit) { .edge { fill: red; } }\n}',
    );
  });

  it('rewrites SVG href and namespaced xlink:href without touching HTML anchors', () => {
    const baseGrad = svgEl('linearGradient', { id: 'base' });
    const derivedGrad = svgEl('linearGradient', { id: 'derived', 'xlink:href': '#base' });
    const symbol = svgEl('symbol', { id: 'icon' });
    const useEl = svgEl('use', { href: '#icon' });
    const externalUse = svgEl('use', { href: '#outside-doc' });
    const rect = svgEl('rect', { fill: 'url(#derived)' });
    const anchor = el('a', { href: '#icon' });
    const frame = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [
        svgEl('defs', {}, [baseGrad, derivedGrad, symbol]),
        useEl,
        externalUse,
        rect,
      ]),
      anchor,
    ]);

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    expect(baseGrad.getAttribute('id')).toBe('exp-p0-base');
    expect(derivedGrad.getAttribute('id')).toBe('exp-p0-derived');
    expect(derivedGrad.getAttributeNS(XLINK_NS, 'href')).toBe('#exp-p0-base');
    expect(derivedGrad.attributes.filter((a) => a.localName === 'href')).toHaveLength(1);
    expect(symbol.getAttribute('id')).toBe('exp-p0-icon');
    expect(useEl.getAttribute('href')).toBe('#exp-p0-icon');
    expect(externalUse.getAttribute('href')).toBe('#outside-doc');
    expect(rect.getAttribute('fill')).toBe('url(#exp-p0-derived)');
    expect(anchor.getAttribute('href')).toBe('#icon');
  });

  it('rewrites ID selectors inside nested CSS rules and nested at-rules without corrupting hex colors or custom properties', () => {
    const shape = svgEl('rect', { id: 'abc' });
    const useEl = svgEl('use', { href: '#abc' });
    const marker = svgEl('marker', { id: 'arrow' });
    const style = el('style');
    style.textContent =
      '.diagram { color: #abc; --tpl: { #abc }; & #abc { fill: #abc; } #abc { opacity: 0.5; } @media print { & #abc { marker-end: url(#arrow); } } }';
    const frame = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [svgEl('defs', {}, [marker]), style, shape, useEl]),
    ]);

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    expect(shape.getAttribute('id')).toBe('exp-p0-abc');
    expect(useEl.getAttribute('href')).toBe('#exp-p0-abc');
    expect(marker.getAttribute('id')).toBe('exp-p0-arrow');
    expect(style.textContent).toBe(
      '@scope ([data-os-print-frame="exp-p0"]) {\n.diagram { color: #abc; --tpl: { #abc }; & #exp-p0-abc { fill: #abc; } #exp-p0-abc { opacity: 0.5; } @media print { & #exp-p0-abc { marker-end: url(#exp-p0-arrow); } } }\n}',
    );
  });

  it('preserves print SVG ids referenced by document-level stylesheets while still scoping local-only ids', () => {
    const docStyle = el('style');
    docStyle.textContent =
      '.external-edge { marker-end: url(#arrow); color: #abc; content: "url(#grad)"; /* url(#grad) */ } .diagram { & #styled-shape { stroke: #abc; } }';
    const head = el('head', {}, [docStyle]);
    const appRoot = el('div', { id: 'root' }, [
      svgEl('svg', {}, [
        (() => {
          const liveSvgStyle = el('style');
          liveSvgStyle.textContent = '.edge { fill: url(#grad); }';
          return liveSvgStyle;
        })(),
        svgEl('defs', {}, [svgEl('linearGradient', { id: 'grad' })]),
      ]),
    ]);

    const marker = svgEl('marker', { id: 'arrow' });
    const grad = svgEl('linearGradient', { id: 'grad' });
    const styledShape = svgEl('rect', { id: 'styled-shape' });
    const localHexShape = svgEl('rect', { id: 'abc' });
    const path = svgEl('path', {
      class: 'external-edge',
      'marker-end': 'url(#arrow)',
      fill: 'url(#grad)',
    });
    const useStyled = svgEl('use', { href: '#styled-shape' });
    const useHex = svgEl('use', { href: '#abc' });
    const frame = el('div', { class: 'os-print-frame' }, [
      svgEl('svg', {}, [
        svgEl('defs', {}, [marker, grad]),
        path,
        styledShape,
        useStyled,
        localHexShape,
        useHex,
      ]),
    ]);
    const printRoot = el('div', { id: 'os-print-root' }, [frame]);
    const body = el('body', {}, [printRoot, appRoot]);

    const crossOriginSheet = {
      ownerNode: el('link'),
      get cssRules() {
        throw new Error('SecurityError');
      },
    };
    const linkedSheet = {
      ownerNode: el('link'),
      cssRules: [{ cssText: '.linked { clip-path: url(#linked-clip); }' }],
    };
    const linkedClip = svgEl('clipPath', { id: 'linked-clip' });
    const linkedRect = svgEl('rect', { 'clip-path': 'url(#linked-clip)' });
    frame.children[0]?.appendChild(linkedClip);
    frame.children[0]?.appendChild(linkedRect);

    vi.stubGlobal('document', {
      head,
      body,
      styleSheets: [crossOriginSheet, linkedSheet],
    });

    scopePrintSvgIds([frame as unknown as Element], 'exp');

    // Referenced by document-level <style> or <link> stylesheet -> stay unrenamed.
    expect(marker.getAttribute('id')).toBe('arrow');
    expect(path.getAttribute('marker-end')).toBe('url(#arrow)');
    expect(styledShape.getAttribute('id')).toBe('styled-shape');
    expect(useStyled.getAttribute('href')).toBe('#styled-shape');
    expect(linkedClip.getAttribute('id')).toBe('linked-clip');
    expect(linkedRect.getAttribute('clip-path')).toBe('url(#linked-clip)');

    // Not referenced by document-level rules (only hex color, string/comment, or hidden #root SVG style) -> still scoped.
    expect(grad.getAttribute('id')).toBe('exp-p0-grad');
    expect(path.getAttribute('fill')).toBe('url(#exp-p0-grad)');
    expect(localHexShape.getAttribute('id')).toBe('exp-p0-abc');
    expect(useHex.getAttribute('href')).toBe('#exp-p0-abc');
  });
});
