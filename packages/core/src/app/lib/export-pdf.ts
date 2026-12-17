import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { designToCssVars } from './design';
import { desktopHost } from './desktop';
import { nextPaint, sleep } from './dom';
import { SlidePageProvider } from './page-context';
import { isFrameAnimationSettled, waitForDataWaitfor, waitForFonts } from './print-ready';
import { CANVAS_HEIGHT, CANVAS_WIDTH, type SlideModule } from './sdk';

const PRINT_ROOT_ID = 'os-print-root';
const PRINT_STYLE_ID = 'os-print-style';

const PRINT_STYLES = `
@page { size: ${CANVAS_WIDTH}px ${CANVAS_HEIGHT}px; margin: 0; }

@media screen {
  #${PRINT_ROOT_ID} {
    position: fixed !important;
    left: -99999px !important;
    top: 0 !important;
    pointer-events: none !important;
  }
}

@media print {
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
  }
  body > *:not(#${PRINT_ROOT_ID}) { display: none !important; }
  #${PRINT_ROOT_ID} {
    position: static !important;
    left: 0 !important;
    top: 0 !important;
    pointer-events: auto !important;
    display: block !important;
    background: #fff !important;
  }
  #${PRINT_ROOT_ID} .os-print-frame {
    width: ${CANVAS_WIDTH}px !important;
    height: ${CANVAS_HEIGHT}px !important;
    background: #fff;
    color: #000;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  #${PRINT_ROOT_ID} .os-print-frame:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  /* Supersample: Chrome rasterizes filtered/composited layers (e.g. filter:
     blur, mix-blend-mode) at the layer's CSS-pixel size, so a blurred
     gradient on a 1920×1080 page bakes in at ~1× DPI and bands when the PDF
     is viewed scaled up. zoom:2 doubles the layer raster size; scale(0.5)
     composites it back to 1920×1080. Vector content (text, plain CSS
     gradients, SVG) stays vector through both transforms. */
  #${PRINT_ROOT_ID} .os-print-supersample {
    width: ${CANVAS_WIDTH}px !important;
    height: ${CANVAS_HEIGHT}px !important;
    zoom: 2;
    transform: scale(0.5);
    transform-origin: top left;
  }
  /* Chromium serializes box-shadow and CSS gradients as PDF transparency
     groups / soft masks. macOS Preview re-composites those on every page
     turn, causing 0.5–2s per-page lag. Strip them in the print container
     only — gradients on pseudo-elements via CSS (DOM walk can't reach them),
     inline-style gradients via neutralizeGradientBackgrounds() below. */
  #${PRINT_ROOT_ID} *,
  #${PRINT_ROOT_ID} *::before,
  #${PRINT_ROOT_ID} *::after {
    box-shadow: none !important;
  }
  #${PRINT_ROOT_ID} *::before,
  #${PRINT_ROOT_ID} *::after {
    background-image: none !important;
  }
}
`;

export function isSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua);
}

export type PdfExportProgress = {
  phase: 'processing' | 'printing' | 'saving' | 'done';
  /** Number of pages whose intro animations have finished (0..total). */
  current: number;
  total: number;
  /** 0–99 while processing, 99 during printing or saving, 100 when done. */
  percent: number;
};

const ANIMATION_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 100;

export async function exportSlideAsPdf(
  slide: SlideModule,
  slideId: string,
  onProgress?: (progress: PdfExportProgress) => void,
): Promise<void> {
  const pages = slide.default ?? [];
  if (pages.length === 0) return;

  const total = pages.length;

  const style = document.createElement('style');
  style.id = PRINT_STYLE_ID;
  style.textContent = PRINT_STYLES;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = PRINT_ROOT_ID;
  root.setAttribute('aria-hidden', 'true');
  // Prepend so document-order id lookups (including external CSS url(#id))
  // resolve inside the visible print root instead of the hidden app DOM.
  document.body.prepend(root);

  onProgress?.({ phase: 'processing', current: 0, total, percent: 0 });

  const designVars = slide.design ? designToCssVars(slide.design) : null;

  const reactRoots: Root[] = [];
  const frames: HTMLElement[] = [];
  for (let i = 0; i < pages.length; i++) {
    const Page = pages[i];
    if (!Page) continue;
    const host = document.createElement('div');
    host.className = 'os-print-frame';
    host.setAttribute('data-osd-canvas', '');
    host.style.width = `${CANVAS_WIDTH}px`;
    host.style.height = `${CANVAS_HEIGHT}px`;
    if (designVars) {
      for (const [k, v] of Object.entries(designVars)) host.style.setProperty(k, v);
    }
    const inner = document.createElement('div');
    inner.className = 'os-print-supersample';
    inner.style.width = `${CANVAS_WIDTH}px`;
    inner.style.height = `${CANVAS_HEIGHT}px`;
    host.appendChild(inner);
    root.appendChild(host);
    frames.push(host);
    const r = createRoot(inner);
    r.render(
      createElement(SlidePageProvider, { index: i, total: pages.length }, createElement(Page)),
    );
    reactRoots.push(r);
  }
  // Yield once so React commits all pages and CSS animations actually start
  // (queued via Web Animations API on the first paint after mount).
  await nextPaint();

  const previousTitle = document.title;
  document.title = slide.meta?.title ?? slideId;
  let finished = false;

  try {
    await waitForFonts();

    // Poll per-page animation completion. The bar tracks how many pages have
    // settled, which matches "page X of N is being processed" mental model.
    const deadline = performance.now() + ANIMATION_TIMEOUT_MS;
    while (performance.now() < deadline) {
      const settled = frames.reduce((n, frame) => (isFrameAnimationSettled(frame) ? n + 1 : n), 0);
      onProgress?.({
        phase: 'processing',
        current: settled,
        total,
        percent: Math.min(99, (settled / total) * 99),
      });
      if (settled === total) break;
      await sleep(POLL_INTERVAL_MS);
    }

    await waitForDataWaitfor(root);
    scopePrintSvgIds(frames);
    neutralizeGradientBackgrounds(root);
    await sleep(100); // flush layout

    if (desktopHost?.printToPdf) {
      onProgress?.({ phase: 'saving', current: total, total, percent: 99 });
      finished = await desktopHost.printToPdf(`${document.title}.pdf`);
    } else {
      onProgress?.({ phase: 'printing', current: total, total, percent: 99 });
      const printDone = waitForAfterPrint();
      window.print();
      await printDone;
      finished = true;
    }
  } finally {
    if (finished) onProgress?.({ phase: 'done', current: total, total, percent: 100 });
    document.title = previousTitle;
    for (const r of reactRoots) r.unmount();
    root.remove();
    style.remove();
  }
}

// Strip inline-style gradients from background-image so Chromium does not
// emit them as PDF soft masks. url(...) backgrounds are preserved.
function neutralizeGradientBackgrounds(root: HTMLElement): void {
  const elements = root.querySelectorAll<HTMLElement>('*');
  for (const el of elements) {
    const styles = getComputedStyle(el);
    const bg = styles.backgroundImage;
    if (!bg?.includes('gradient(')) continue;

    const result = removeGradientBackgroundLayers(bg);
    const size = styles.backgroundSize;
    const position = styles.backgroundPosition;
    const repeat = styles.backgroundRepeat;

    el.style.backgroundImage = result.backgroundImage;
    if (result.keptIndices.length === 0 || result.keptIndices.length === result.layerCount)
      continue;

    el.style.backgroundSize = reindexBackgroundLayerValues(size, result.keptIndices);
    el.style.backgroundPosition = reindexBackgroundLayerValues(position, result.keptIndices);
    el.style.backgroundRepeat = reindexBackgroundLayerValues(repeat, result.keptIndices);
  }
}

function removeGradientBackgroundLayers(backgroundImage: string): {
  backgroundImage: string;
  keptIndices: number[];
  layerCount: number;
} {
  const layers = splitBackgroundImageLayers(backgroundImage);
  const keptLayers: string[] = [];
  const keptIndices: number[] = [];

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer) continue;
    const value = layer.trim();
    if (value.startsWith('url(') && !value.includes('gradient(')) {
      keptLayers.push(value);
      keptIndices.push(i);
    }
  }

  return {
    backgroundImage: keptLayers.length > 0 ? keptLayers.join(', ') : 'none',
    keptIndices,
    layerCount: layers.length,
  };
}

function reindexBackgroundLayerValues(value: string, keptIndices: number[]): string {
  const layers = splitBackgroundImageLayers(value);
  if (layers.length === 0) return value;

  return keptIndices.map((index) => layers[index % layers.length]).join(', ');
}

function splitBackgroundImageLayers(backgroundImage: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let layerStart = 0;

  for (let i = 0; i < backgroundImage.length; i++) {
    const char = backgroundImage[i];
    if (char === '(') depth++;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      layers.push(backgroundImage.slice(layerStart, i).trim());
      layerStart = i + 1;
    }
  }

  layers.push(backgroundImage.slice(layerStart).trim());
  return layers;
}

function waitForAfterPrint(timeoutMs = 60_000): Promise<void> {
  return new Promise((resolve) => {
    const cleanup = () => {
      window.removeEventListener('afterprint', onAfter);
      clearTimeout(timer);
      resolve();
    };
    const onAfter = () => cleanup();
    const timer = setTimeout(cleanup, timeoutMs);
    window.addEventListener('afterprint', onAfter, { once: true });
  });
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const URL_HASH_RE = /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/gi;
const URL_HASH_AT_START_RE = /^url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/i;
const URL_FN_AT_START_RE = /^url\(/i;
const HASH_REF_RE = /^#([^\s#]+)$/;
let printIdExportSeq = 0;

// Namespace locally referenced SVG ids per print frame so Chromium never
// resolves url(#id) / href="#id" to a hidden app copy or another page's defs.
export function scopePrintSvgIds(
  frames: Iterable<Element>,
  prefix = `os-print-${++printIdExportSeq}`,
): void {
  const frameList = Array.from(frames);
  const externalReferencedIds = collectExternalCssReferencedIds(frameList);
  let frameIndex = 0;
  for (const frame of frameList) {
    scopeFrameSvgIds(frame, `${prefix}-p${frameIndex++}`, externalReferencedIds);
  }
}

function scopeFrameSvgIds(
  frame: Element,
  frameScopeId: string,
  externalReferencedIds: ReadonlySet<string>,
): void {
  const prefix = `${frameScopeId}-`;
  const svgIdElements = new Map<string, Element[]>();
  for (const el of frame.querySelectorAll('svg[id], svg [id]')) {
    const id = el.getAttribute('id');
    if (!id) continue;
    const list = svgIdElements.get(id);
    if (list) list.push(el);
    else svgIdElements.set(id, [el]);
  }
  if (svgIdElements.size === 0) return;

  const allElements = Array.from(frame.querySelectorAll('*'));
  const styleElements = Array.from(frame.querySelectorAll('style'));
  const referencedIds = new Set<string>();

  for (const el of allElements) {
    const isSvg = el.namespaceURI === SVG_NAMESPACE;
    for (const attr of Array.from(el.attributes)) {
      if (!attr.value.includes('#')) continue;
      if (isSvg && isHrefAttribute(attr)) {
        const match = HASH_REF_RE.exec(attr.value.trim());
        if (match?.[1] && svgIdElements.has(match[1])) referencedIds.add(match[1]);
        continue;
      }
      for (const match of attr.value.matchAll(URL_HASH_RE)) {
        if (match[2] && svgIdElements.has(match[2])) referencedIds.add(match[2]);
      }
    }
  }

  for (const styleEl of styleElements) {
    const css = styleEl.textContent;
    if (!css?.includes('#')) continue;
    const urlIds = new Set<string>();
    processCssBlock(css, 0, css.length, { collectUrlIds: urlIds });
    for (const id of urlIds) {
      if (svgIdElements.has(id)) referencedIds.add(id);
    }
  }

  if (referencedIds.size === 0) return;

  const idMap = new Map<string, string>();
  for (const id of referencedIds) {
    if (externalReferencedIds.has(id)) continue;
    idMap.set(id, `${prefix}${id}`);
  }
  if (idMap.size === 0) return;

  for (const [id, nextId] of idMap) {
    for (const el of svgIdElements.get(id) ?? []) {
      el.setAttribute('id', nextId);
    }
  }

  for (const el of allElements) {
    const isSvg = el.namespaceURI === SVG_NAMESPACE;
    for (const attr of Array.from(el.attributes)) {
      if (!attr.value.includes('#')) continue;
      if (isSvg && isHrefAttribute(attr)) {
        const match = HASH_REF_RE.exec(attr.value.trim());
        const nextId = match?.[1] ? idMap.get(match[1]) : undefined;
        if (nextId) setAttributePreservingNamespace(el, attr, `#${nextId}`);
        continue;
      }
      const nextValue = rewriteUrlHashRefs(attr.value, idMap);
      if (nextValue !== attr.value) {
        setAttributePreservingNamespace(el, attr, nextValue);
      }
    }
  }

  let scopedStyle = false;
  for (const styleEl of styleElements) {
    const css = styleEl.textContent;
    if (!css?.includes('#')) continue;
    const nextCss = rewriteStyleBlockIds(css, idMap);
    if (nextCss !== css) {
      scopedStyle = true;
      // Wrap rewritten rules in @scope so shared selectors (e.g. `.edge`) stay
      // isolated to their owning page without altering selector specificity.
      // Keep leading @charset/@import/@namespace/@layer statements at the top
      // level (CSS requires them before any block rule) and rewrite `:root` to
      // `:scope` so root custom properties still apply inside the print frame.
      const { preamble, body } = splitLeadingCssPreamble(nextCss);
      const scopedBody = rewriteRootSelectorsToScope(body);
      const scopedBlock = `@scope ([data-os-print-frame="${frameScopeId}"]) {\n${scopedBody}\n}`;
      styleEl.textContent = preamble ? `${preamble}\n${scopedBlock}` : scopedBlock;
    }
  }
  if (scopedStyle) {
    frame.setAttribute('data-os-print-frame', frameScopeId);
  }
}

interface NodeLike {
  parentNode?: NodeLike | null;
  parent?: NodeLike | null;
  tagName?: string;
  id?: string;
  getAttribute?: (name: string) => string | null;
  textContent?: string | null;
}

interface CssRuleLike {
  cssText?: string;
  styleSheet?: StyleSheetLike | null;
}

interface StyleSheetLike {
  ownerNode?: NodeLike | null;
  cssRules?: ArrayLike<CssRuleLike>;
}

interface DocumentLike {
  head?: { querySelectorAll?: (selector: string) => Iterable<NodeLike> } | null;
  body?: { querySelectorAll?: (selector: string) => Iterable<NodeLike> } | null;
  querySelectorAll?: (selector: string) => Iterable<NodeLike>;
  styleSheets?: ArrayLike<StyleSheetLike>;
  adoptedStyleSheets?: ArrayLike<StyleSheetLike>;
}

// Keep ids referenced by document-level stylesheets unrenamed so external
// url(#id) / #id rules still resolve to the prepended print DOM.
function collectExternalCssReferencedIds(frames: readonly Element[]): Set<string> {
  const doc = (frames[0]?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null)) as DocumentLike | null;
  const ids = new Set<string>();
  if (!doc) return ids;

  const isIgnoredStyleNode = (node: NodeLike | null | undefined): boolean => {
    if (!node) return false;
    const ownId = node.getAttribute?.('id') ?? node.id;
    if (ownId === PRINT_STYLE_ID) return true;
    let cur: NodeLike | null | undefined = node;
    while (cur) {
      if (frames.some((frame) => (frame as unknown) === cur)) return true;
      const curId = cur.getAttribute?.('id') ?? cur.id;
      if (curId === 'root') return true;
      if (cur.tagName?.toLowerCase() === 'svg') return true;
      cur = cur.parentNode ?? cur.parent ?? null;
    }
    return false;
  };

  const collectCss = (css: string | null | undefined): void => {
    if (!css?.includes('#')) return;
    processCssBlock(css, 0, css.length, { collectUrlIds: ids, collectSelectorIds: ids });
  };

  const styleNodes =
    typeof doc.querySelectorAll === 'function'
      ? Array.from(doc.querySelectorAll('style'))
      : [
          ...Array.from(doc.head?.querySelectorAll?.('style') ?? []),
          ...Array.from(doc.body?.querySelectorAll?.('style') ?? []),
        ];
  for (const styleEl of styleNodes) {
    if (isIgnoredStyleNode(styleEl)) continue;
    collectCss(styleEl.textContent);
  }

  const visitedSheets = new Set<StyleSheetLike>();
  const collectSheet = (sheet: StyleSheetLike): void => {
    if (visitedSheets.has(sheet)) return;
    visitedSheets.add(sheet);
    if (sheet.ownerNode && isIgnoredStyleNode(sheet.ownerNode)) return;
    try {
      const rules = sheet.cssRules;
      if (!rules) return;
      for (const rule of Array.from(rules)) {
        if (rule.styleSheet) collectSheet(rule.styleSheet);
        collectCss(rule.cssText);
      }
    } catch {
      // Cross-origin stylesheets throw SecurityError on cssRules access.
    }
  };

  if (doc.styleSheets) {
    for (const sheet of Array.from(doc.styleSheets)) {
      collectSheet(sheet);
    }
  }
  if (doc.adoptedStyleSheets) {
    for (const sheet of Array.from(doc.adoptedStyleSheets)) {
      collectSheet(sheet);
    }
  }

  return ids;
}

function isHrefAttribute(attr: Attr): boolean {
  return attr.localName === 'href' || attr.name === 'href' || attr.name === 'xlink:href';
}

function setAttributePreservingNamespace(el: Element, attr: Attr, value: string): void {
  if (attr.namespaceURI) {
    el.setAttributeNS(attr.namespaceURI, attr.name, value);
  } else {
    el.setAttribute(attr.name, value);
  }
}

function rewriteUrlHashRefs(value: string, idMap: ReadonlyMap<string, string>): string {
  return value.replace(URL_HASH_RE, (full, quote: string, id: string) => {
    const nextId = idMap.get(id);
    return nextId ? `url(${quote}#${nextId}${quote})` : full;
  });
}

const NESTED_AT_RULE_RE = /^@(?:media|supports|layer|container|scope|starting-style|document)\b/i;
const TOP_LEVEL_PREAMBLE_AT_RULE_RE = /^@(?:charset|import|namespace|layer)\b/i;
const CUSTOM_PROP_DECL_RE = /^--[a-zA-Z0-9_-]+\s*:/;
const CSS_SELECTOR_ID_STOP_RE = /[\s.,:>~+[\](){};'"/]/;
const CSS_IDENT_CHAR_RE = /[a-zA-Z0-9_-]/;
const SELECTOR_FN_SUFFIX_RE = /(?:^|[^a-zA-Z0-9_-])selector$/i;

function splitLeadingCssPreamble(css: string): { preamble: string; body: string } {
  let i = 0;
  let splitAt = 0;

  while (i < css.length) {
    while (i < css.length) {
      if (/\s/.test(css[i] ?? '')) {
        i++;
        continue;
      }
      if (css[i] === '/' && css[i + 1] === '*') {
        i = skipCssComment(css, i, css.length);
        continue;
      }
      break;
    }

    if (css[i] !== '@' || !TOP_LEVEL_PREAMBLE_AT_RULE_RE.test(css.slice(i))) {
      break;
    }

    let j = i;
    let parenDepth = 0;
    let foundSemicolon = false;
    while (j < css.length) {
      const ch = css[j];
      if (ch === '/' && css[j + 1] === '*') {
        j = skipCssComment(css, j, css.length);
        continue;
      }
      if (ch === '"' || ch === "'") {
        j = skipCssString(css, j, css.length);
        continue;
      }
      if (ch === '\\' && j + 1 < css.length) {
        j += 2;
        continue;
      }
      if (ch === '(') {
        parenDepth++;
        j++;
        continue;
      }
      if (ch === ')') {
        if (parenDepth > 0) parenDepth--;
        j++;
        continue;
      }
      if (parenDepth === 0 && ch === '{') {
        break;
      }
      if (parenDepth === 0 && ch === ';') {
        j++;
        foundSemicolon = true;
        break;
      }
      j++;
    }
    if (!foundSemicolon) {
      break;
    }
    splitAt = j;
    i = j;
  }

  return {
    preamble: css.slice(0, splitAt).trim(),
    body: css.slice(splitAt).trimStart(),
  };
}

interface CssTransformOptions {
  idMap?: ReadonlyMap<string, string>;
  rewriteRootToScope?: boolean;
  collectUrlIds?: Set<string>;
  collectSelectorIds?: Set<string>;
}

function rewriteStyleBlockIds(css: string, idMap: ReadonlyMap<string, string>): string {
  return processCssBlock(css, 0, css.length, { idMap });
}

function rewriteRootSelectorsToScope(css: string): string {
  return processCssBlock(css, 0, css.length, { rewriteRootToScope: true });
}

function skipCssComment(css: string, start: number, end: number): number {
  const close = css.indexOf('*/', start + 2);
  return close === -1 || close + 2 > end ? end : close + 2;
}

function skipCssString(css: string, start: number, end: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < end && css[i] !== quote) {
    if (css[i] === '\\' && i + 1 < end) i++;
    i++;
  }
  return Math.min(end, i + 1);
}

function isUrlFnStart(css: string, i: number, end: number): boolean {
  return (
    URL_FN_AT_START_RE.test(css.slice(i, Math.min(end, i + 4))) &&
    (i === 0 || !CSS_IDENT_CHAR_RE.test(css[i - 1] ?? ''))
  );
}

function skipCssUrl(css: string, start: number, end: number): number {
  let i = start + 4;
  let depth = 1;
  while (i < end && depth > 0) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i, end);
      continue;
    }
    if (ch === '\\' && i + 1 < end) {
      i += 2;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  return i;
}

function unescapeCssIdent(raw: string): string {
  return raw.replace(/\\(.)/g, '$1');
}

function escapeCssIdent(id: string): string {
  return id.replace(/([^\x80-\uFFFF\w-])/g, '\\$1');
}

function findStatementDelimiter(
  css: string,
  start: number,
  end: number,
): { delim: '{' | ';' | '}' | 'eof'; pos: number } {
  const isCustomProp = CUSTOM_PROP_DECL_RE.test(css.slice(start, end));
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let i = start;

  while (i < end) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      i = skipCssComment(css, i, end);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i, end);
      continue;
    }
    if (isUrlFnStart(css, i, end)) {
      i = skipCssUrl(css, i, end);
      continue;
    }
    if (ch === '\\' && i + 1 < end) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
    } else if (parenDepth === 0 && bracketDepth === 0) {
      if (isCustomProp) {
        if (ch === '{') {
          braceDepth++;
        } else if (ch === '}') {
          if (braceDepth > 0) braceDepth--;
          else return { delim: '}', pos: i };
        } else if (ch === ';' && braceDepth === 0) {
          return { delim: ';', pos: i };
        }
      } else if (ch === '{' || ch === ';' || ch === '}') {
        return { delim: ch, pos: i };
      }
    }
    i++;
  }

  return { delim: 'eof', pos: end };
}

function findMatchingBrace(css: string, openBracePos: number, end: number): number {
  let depth = 1;
  let i = openBracePos + 1;
  while (i < end) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      i = skipCssComment(css, i, end);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i, end);
      continue;
    }
    if (isUrlFnStart(css, i, end)) {
      i = skipCssUrl(css, i, end);
      continue;
    }
    if (ch === '\\' && i + 1 < end) {
      i += 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return end;
}

function processCssSegment(
  css: string,
  start: number,
  end: number,
  context: 'selector' | 'at-prelude' | 'declaration',
  options: CssTransformOptions,
  isScopeAtRule = false,
): string {
  const { idMap, rewriteRootToScope = false, collectUrlIds, collectSelectorIds } = options;
  let parenDepth = 0;
  let bracketDepth = 0;
  const selectorParenDepths: number[] = [];
  let out = '';
  let i = start;

  while (i < end) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const next = skipCssComment(css, i, end);
      out += css.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const next = skipCssString(css, i, end);
      out += css.slice(i, next);
      i = next;
      continue;
    }
    if (isUrlFnStart(css, i, end)) {
      const match = URL_HASH_AT_START_RE.exec(css.slice(i, end));
      if (match) {
        const [full, quote = '', id = ''] = match;
        if (id) collectUrlIds?.add(id);
        const nextId = idMap?.get(id);
        out += nextId ? `url(${quote}#${nextId}${quote})` : full;
        i += full.length;
        continue;
      }
      const next = skipCssUrl(css, i, end);
      out += css.slice(i, next);
      i = next;
      continue;
    }

    if (ch === '[') {
      bracketDepth++;
      out += ch;
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
      out += ch;
      i++;
      continue;
    }
    if (context === 'at-prelude') {
      if (ch === '(') {
        const isSelectorFn = SELECTOR_FN_SUFFIX_RE.test(out);
        parenDepth++;
        if (isSelectorFn) selectorParenDepths.push(parenDepth);
        out += ch;
        i++;
        continue;
      }
      if (ch === ')') {
        if (selectorParenDepths[selectorParenDepths.length - 1] === parenDepth) {
          selectorParenDepths.pop();
        }
        if (parenDepth > 0) parenDepth--;
        out += ch;
        i++;
        continue;
      }
    }

    const inSelectorPosition =
      bracketDepth === 0 &&
      (context === 'selector' ||
        (context === 'at-prelude' &&
          (selectorParenDepths.length > 0 || (isScopeAtRule && parenDepth > 0))));

    if (ch === '#' && inSelectorPosition && (idMap || collectSelectorIds)) {
      let j = i + 1;
      while (j < end) {
        if (css[j] === '\\' && j + 1 < end) {
          j += 2;
          continue;
        }
        if (CSS_SELECTOR_ID_STOP_RE.test(css[j] ?? '')) break;
        j++;
      }
      const rawId = css.slice(i + 1, j);
      const unescapedId = unescapeCssIdent(rawId);
      if (unescapedId) collectSelectorIds?.add(unescapedId);
      const nextId = idMap?.get(unescapedId);
      out += nextId ? `#${escapeCssIdent(nextId)}` : `#${rawId}`;
      i = j;
      continue;
    }

    if (
      rewriteRootToScope &&
      context === 'selector' &&
      bracketDepth === 0 &&
      ch === ':' &&
      css.slice(i, i + 5).toLowerCase() === ':root' &&
      (i === start || (!CSS_IDENT_CHAR_RE.test(css[i - 1] ?? '') && css[i - 1] !== ':')) &&
      !CSS_IDENT_CHAR_RE.test(css[i + 5] ?? '')
    ) {
      out += ':scope';
      i += 5;
      continue;
    }

    if (ch === '\\' && i + 1 < end) {
      out += css.slice(i, i + 2);
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function processCssBlock(
  css: string,
  start: number,
  end: number,
  options: CssTransformOptions,
): string {
  let out = '';
  let i = start;

  while (i < end) {
    const wsStart = i;
    while (i < end) {
      if (/\s/.test(css[i] ?? '')) {
        i++;
        continue;
      }
      if (css[i] === '/' && css[i + 1] === '*') {
        i = skipCssComment(css, i, end);
        continue;
      }
      break;
    }
    if (i > wsStart) out += css.slice(wsStart, i);
    if (i >= end) break;

    if (css[i] === '}') {
      out += '}';
      i++;
      continue;
    }

    const { delim, pos } = findStatementDelimiter(css, i, end);

    if (css[i] === '@') {
      const tail = css.slice(i, end);
      const isNestedAtRule = NESTED_AT_RULE_RE.test(tail);
      const isScopeAtRule = /^@scope\b/i.test(tail);
      out += processCssSegment(css, i, pos, 'at-prelude', options, isScopeAtRule);
      if (delim === '{') {
        const closePos = findMatchingBrace(css, pos, end);
        out += '{';
        out += isNestedAtRule
          ? processCssBlock(css, pos + 1, closePos, options)
          : processCssSegment(css, pos + 1, closePos, 'declaration', options);
        if (closePos < end) {
          out += '}';
          i = closePos + 1;
        } else {
          i = end;
        }
      } else if (delim === ';') {
        out += ';';
        i = pos + 1;
      } else {
        i = pos;
      }
      continue;
    }

    if (delim === '{') {
      const closePos = findMatchingBrace(css, pos, end);
      out += processCssSegment(css, i, pos, 'selector', options);
      out += '{';
      out += processCssBlock(css, pos + 1, closePos, options);
      if (closePos < end) {
        out += '}';
        i = closePos + 1;
      } else {
        i = end;
      }
      continue;
    }

    out += processCssSegment(css, i, pos, 'declaration', options);
    if (delim === ';') {
      out += ';';
      i = pos + 1;
    } else {
      i = pos;
    }
  }

  return out;
}
