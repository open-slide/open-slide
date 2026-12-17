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

interface AnalyzedFrame {
  frame: Element;
  frameScopeId: string;
  svgIdElements: Map<string, Element[]>;
  allElements: Element[];
  styleEntries: Array<{ el: Element; css: string }>;
  localReferencedIds: Set<string>;
  unresolvedReferencedIds: Set<string>;
  renameMap: Map<string, string>;
}

// Namespace locally referenced SVG ids per print frame so Chromium never
// resolves url(#id) / href="#id" to a hidden app copy or another page's defs.
export function scopePrintSvgIds(
  frames: Iterable<Element>,
  prefix = `os-print-${++printIdExportSeq}`,
): void {
  const frameList = Array.from(frames);
  if (frameList.length === 0) return;

  const { referencedIds: externalReferencedIds, cssBlocks: externalCssBlocks } =
    collectExternalCssSources(frameList);

  const defFramesById = new Map<string, number[]>();
  const analyzedFrames: AnalyzedFrame[] = [];

  for (let i = 0; i < frameList.length; i++) {
    const frame = frameList[i];
    if (!frame) continue;
    const frameScopeId = `${prefix}-p${i}`;
    const svgIdElements = new Map<string, Element[]>();
    for (const el of frame.querySelectorAll('svg[id], svg [id]')) {
      const id = el.getAttribute('id');
      if (!id) continue;
      const list = svgIdElements.get(id);
      if (list) list.push(el);
      else svgIdElements.set(id, [el]);
    }
    for (const id of svgIdElements.keys()) {
      const list = defFramesById.get(id);
      if (list) list.push(i);
      else defFramesById.set(id, [i]);
    }

    const allElements = Array.from(frame.querySelectorAll('*'));
    const styleEntries = Array.from(frame.querySelectorAll('style')).map((el) => ({
      el,
      css: readStyleElementCss(el as unknown as NodeLike),
    }));
    const localReferencedIds = new Set<string>();
    const unresolvedReferencedIds = new Set<string>();

    const recordRef = (id: string): void => {
      if (svgIdElements.has(id)) localReferencedIds.add(id);
      else unresolvedReferencedIds.add(id);
    };

    for (const el of allElements) {
      const isSvg = el.namespaceURI === SVG_NAMESPACE;
      for (const attr of Array.from(el.attributes)) {
        if (!attr.value.includes('#')) continue;
        if (isSvg && isHrefAttribute(attr)) {
          const match = HASH_REF_RE.exec(attr.value.trim());
          if (match?.[1]) recordRef(match[1]);
          continue;
        }
        for (const match of attr.value.matchAll(URL_HASH_RE)) {
          if (match[2]) recordRef(match[2]);
        }
      }
    }

    for (const { css } of styleEntries) {
      if (!css.includes('#')) continue;
      const urlIds = new Set<string>();
      processCssBlock(css, 0, css.length, { collectUrlIds: urlIds });
      for (const id of urlIds) recordRef(id);
    }

    analyzedFrames.push({
      frame,
      frameScopeId,
      svgIdElements,
      allElements,
      styleEntries,
      localReferencedIds,
      unresolvedReferencedIds,
      renameMap: new Map(),
    });
  }

  for (const analyzed of analyzedFrames) {
    const idPrefix = `${analyzed.frameScopeId}-`;
    for (const id of analyzed.svgIdElements.keys()) {
      const defCount = defFramesById.get(id)?.length ?? 0;
      const isExternal = externalReferencedIds.has(id);
      if (isExternal && defCount === 1) continue;
      if (analyzed.localReferencedIds.has(id) || (isExternal && defCount > 1)) {
        analyzed.renameMap.set(id, `${idPrefix}${id}`);
      }
    }
  }

  const uniqueRenamedTargetById = new Map<string, string>();
  for (const [id, frameIndices] of defFramesById) {
    if (frameIndices.length !== 1) continue;
    const owner = analyzedFrames[frameIndices[0] ?? -1];
    const alias = owner?.renameMap.get(id);
    if (alias) uniqueRenamedTargetById.set(id, alias);
  }

  const doc = (frameList[0]?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null)) as DocumentLike | null;

  for (const analyzed of analyzedFrames) {
    const refRewriteMap = new Map<string, string>(analyzed.renameMap);
    for (const id of analyzed.unresolvedReferencedIds) {
      if (analyzed.svgIdElements.has(id)) continue;
      const sharedAlias = uniqueRenamedTargetById.get(id);
      if (sharedAlias) refRewriteMap.set(id, sharedAlias);
    }

    if (analyzed.renameMap.size === 0 && refRewriteMap.size === 0) continue;

    for (const [id, nextId] of analyzed.renameMap) {
      for (const el of analyzed.svgIdElements.get(id) ?? []) {
        el.setAttribute('id', nextId);
      }
    }

    for (const el of analyzed.allElements) {
      const isSvg = el.namespaceURI === SVG_NAMESPACE;
      for (const attr of Array.from(el.attributes)) {
        if (!attr.value.includes('#')) continue;
        if (isSvg && isHrefAttribute(attr)) {
          const match = HASH_REF_RE.exec(attr.value.trim());
          const nextId = match?.[1] ? refRewriteMap.get(match[1]) : undefined;
          if (nextId) setAttributePreservingNamespace(el, attr, `#${nextId}`);
          continue;
        }
        const nextValue = rewriteUrlHashRefs(attr.value, refRewriteMap);
        if (nextValue !== attr.value) {
          setAttributePreservingNamespace(el, attr, nextValue);
        }
      }
    }

    let scopedStyle = false;
    for (const { el: styleEl, css } of analyzed.styleEntries) {
      if (!css.includes('#')) continue;
      const nextCss = rewriteStyleBlockIds(css, refRewriteMap);
      if (nextCss !== css) {
        scopedStyle = true;
        // Qualify selectors with zero-specificity :where([data-os-print-frame=...])
        // instead of wrapping in @scope so source order, specificity, leading
        // @import rules, and Firefox < 146 compatibility are all preserved.
        styleEl.textContent = qualifyStyleBlockToFrame(nextCss, analyzed.frameScopeId);
      }
    }

    const multiDefExternalMap = new Map<string, string>();
    for (const [id, nextId] of analyzed.renameMap) {
      if (externalReferencedIds.has(id)) {
        multiDefExternalMap.set(id, nextId);
      }
    }
    if (multiDefExternalMap.size > 0 && typeof doc?.createElement === 'function') {
      const overrideParts: string[] = [];
      for (const css of externalCssBlocks) {
        const extracted = extractRewrittenExternalRules(
          css,
          multiDefExternalMap,
          analyzed.frameScopeId,
        );
        if (extracted) overrideParts.push(extracted);
      }
      if (overrideParts.length > 0) {
        const overrideStyle = doc.createElement('style');
        overrideStyle.setAttribute('data-os-print-external-scope', analyzed.frameScopeId);
        overrideStyle.textContent = overrideParts.join('\n');
        analyzed.frame.appendChild(overrideStyle as unknown as Node);
        scopedStyle = true;
      }
    }

    if (scopedStyle) {
      analyzed.frame.setAttribute('data-os-print-frame', analyzed.frameScopeId);
    }
  }
}

interface NodeLike {
  parentNode?: NodeLike | null;
  parent?: NodeLike | null;
  tagName?: string;
  id?: string;
  sheet?: StyleSheetLike | null;
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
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
  createElement?: (tag: string) => Element;
  styleSheets?: ArrayLike<StyleSheetLike>;
  adoptedStyleSheets?: ArrayLike<StyleSheetLike>;
}

function readStyleElementCss(styleEl: NodeLike): string {
  const sheet = styleEl.sheet;
  if (sheet) {
    try {
      const rules = sheet.cssRules;
      if (rules && rules.length > 0) {
        return Array.from(rules, (rule) => rule.cssText ?? '').join('\n');
      }
    } catch {
      // Fall back to textContent when cssRules is inaccessible.
    }
  }
  return styleEl.textContent ?? '';
}

// Collect ids and CSS blocks from document-level stylesheets so single-definition
// targets stay unrenamed and multi-definition targets get per-frame rule overrides.
function collectExternalCssSources(frames: readonly Element[]): {
  referencedIds: Set<string>;
  cssBlocks: string[];
} {
  const doc = (frames[0]?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null)) as DocumentLike | null;
  const referencedIds = new Set<string>();
  const cssBlocks: string[] = [];
  if (!doc) return { referencedIds, cssBlocks };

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
    const beforeSize = referencedIds.size;
    const localIds = new Set<string>();
    processCssBlock(css, 0, css.length, { collectUrlIds: localIds, collectSelectorIds: localIds });
    for (const id of localIds) referencedIds.add(id);
    if (localIds.size > 0 || referencedIds.size > beforeSize) {
      cssBlocks.push(css);
    }
  };

  const visitedSheets = new Set<StyleSheetLike>();
  const visitedStyleNodes = new Set<NodeLike>();

  const collectSheet = (sheet: StyleSheetLike): void => {
    if (visitedSheets.has(sheet)) return;
    visitedSheets.add(sheet);
    if (sheet.ownerNode && isIgnoredStyleNode(sheet.ownerNode)) return;
    try {
      const rules = sheet.cssRules;
      if (!rules || rules.length === 0) return;
      if (sheet.ownerNode) visitedStyleNodes.add(sheet.ownerNode);
      const ruleTexts: string[] = [];
      for (const rule of Array.from(rules)) {
        if (rule.styleSheet) collectSheet(rule.styleSheet);
        if (rule.cssText) ruleTexts.push(rule.cssText);
      }
      if (ruleTexts.length > 0) collectCss(ruleTexts.join('\n'));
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

  const styleNodes =
    typeof doc.querySelectorAll === 'function'
      ? Array.from(doc.querySelectorAll('style'))
      : [
          ...Array.from(doc.head?.querySelectorAll?.('style') ?? []),
          ...Array.from(doc.body?.querySelectorAll?.('style') ?? []),
        ];
  for (const styleEl of styleNodes) {
    if (visitedStyleNodes.has(styleEl) || isIgnoredStyleNode(styleEl)) continue;
    collectCss(readStyleElementCss(styleEl));
  }

  return { referencedIds, cssBlocks };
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
const CUSTOM_PROP_DECL_RE = /^--[a-zA-Z0-9_-]+\s*:/;
const CSS_SELECTOR_ID_STOP_RE = /[\s.,:>~+[\](){};'"/]/;
const CSS_IDENT_CHAR_RE = /[a-zA-Z0-9_-]/;
const SELECTOR_FN_SUFFIX_RE = /(?:^|[^a-zA-Z0-9_-])selector$/i;

interface CssTransformOptions {
  idMap?: ReadonlyMap<string, string>;
  frameScopeId?: string;
  collectUrlIds?: Set<string>;
  collectSelectorIds?: Set<string>;
}

function rewriteStyleBlockIds(css: string, idMap: ReadonlyMap<string, string>): string {
  return processCssBlock(css, 0, css.length, { idMap });
}

function qualifyStyleBlockToFrame(css: string, frameScopeId: string): string {
  return processCssBlock(css, 0, css.length, { frameScopeId });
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

function readCssIdentToken(
  css: string,
  start: number,
  end: number,
): { raw: string; decoded: string; next: number } {
  let i = start;
  let decoded = '';
  while (i < end) {
    const ch = css[i];
    if (ch === '\\' && i + 1 < end) {
      const escStart = i + 1;
      let hexEnd = escStart;
      while (hexEnd < end && hexEnd - escStart < 6 && /[0-9a-fA-F]/.test(css[hexEnd] ?? '')) {
        hexEnd++;
      }
      if (hexEnd > escStart) {
        const codePoint = Number.parseInt(css.slice(escStart, hexEnd), 16);
        decoded +=
          codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)
            ? '\uFFFD'
            : String.fromCodePoint(codePoint);
        i = hexEnd;
        if (i < end) {
          if (css[i] === '\r' && css[i + 1] === '\n') i += 2;
          else if (/[ \t\n\r\f]/.test(css[i] ?? '')) i++;
        }
        continue;
      }
      decoded += css[escStart] ?? '';
      i += 2;
      continue;
    }
    if (CSS_SELECTOR_ID_STOP_RE.test(ch ?? '')) break;
    decoded += ch ?? '';
    i++;
  }
  return { raw: css.slice(start, i), decoded, next: i };
}

function escapeCssIdent(id: string): string {
  if (id === '-') return '\\-';
  const escaped = id.replace(/([^\x80-\uFFFF\w-])/g, '\\$1');
  if (/^[0-9]/.test(escaped)) return `\\3${escaped[0]} ${escaped.slice(1)}`;
  if (/^-[0-9]/.test(escaped)) return `-\\3${escaped[1]} ${escaped.slice(2)}`;
  return escaped;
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
    if (isUrlFnStart(css, i, end)) {
      i = skipCssUrl(css, i, end);
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      i = skipCssComment(css, i, end);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i, end);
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
    if (isUrlFnStart(css, i, end)) {
      i = skipCssUrl(css, i, end);
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      i = skipCssComment(css, i, end);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i, end);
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

function splitTopLevelSelectors(selectorList: string): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  let i = 0;

  while (i < selectorList.length) {
    const ch = selectorList[i];
    if (ch === '/' && selectorList[i + 1] === '*') {
      i = skipCssComment(selectorList, i, selectorList.length);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(selectorList, i, selectorList.length);
      continue;
    }
    if (ch === '\\' && i + 1 < selectorList.length) {
      i += 2;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selectorList.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(selectorList.slice(start));
  return parts;
}

function replaceRootSelectors(selector: string, replacement: string): string {
  let bracketDepth = 0;
  let out = '';
  let i = 0;
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '/' && selector[i + 1] === '*') {
      const next = skipCssComment(selector, i, selector.length);
      out += selector.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const next = skipCssString(selector, i, selector.length);
      out += selector.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '\\' && i + 1 < selector.length) {
      out += selector.slice(i, i + 2);
      i += 2;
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
    if (bracketDepth === 0) {
      const prev = i > 0 ? (selector[i - 1] ?? '') : '';
      if (
        selector.slice(i, i + 9).toLowerCase() === 'html:root' &&
        (i === 0 ||
          (!CSS_IDENT_CHAR_RE.test(prev) && prev !== '.' && prev !== '#' && prev !== ':')) &&
        !CSS_IDENT_CHAR_RE.test(selector[i + 9] ?? '')
      ) {
        out += replacement;
        i += 9;
        continue;
      }
      if (
        ch === ':' &&
        selector.slice(i, i + 5).toLowerCase() === ':root' &&
        (i === 0 || (!CSS_IDENT_CHAR_RE.test(prev) && prev !== ':')) &&
        !CSS_IDENT_CHAR_RE.test(selector[i + 5] ?? '')
      ) {
        out += replacement;
        i += 5;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function qualifySelectorList(
  selectorList: string,
  frameScopeId: string,
  prependFrame: boolean,
): string {
  const frameAttr = `[data-os-print-frame="${frameScopeId}"]`;
  const framePrefix = `:where(${frameAttr}) `;
  return splitTopLevelSelectors(selectorList)
    .map((part) => {
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(part);
      const leading = match?.[1] ?? '';
      const core = match?.[2] ?? part;
      const trailing = match?.[3] ?? '';
      if (!core) return part;
      const withRoot = replaceRootSelectors(core, frameAttr);
      if (!prependFrame || withRoot.startsWith(frameAttr)) {
        return `${leading}${withRoot}${trailing}`;
      }
      return `${leading}${framePrefix}${withRoot}${trailing}`;
    })
    .join(',');
}

function processCssSegment(
  css: string,
  start: number,
  end: number,
  context: 'selector' | 'at-prelude' | 'declaration',
  options: CssTransformOptions,
  isScopeAtRule = false,
): string {
  const { idMap, collectUrlIds, collectSelectorIds } = options;
  let parenDepth = 0;
  let bracketDepth = 0;
  const selectorParenDepths: number[] = [];
  let out = '';
  let i = start;

  while (i < end) {
    const ch = css[i];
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
      const { raw, decoded, next } = readCssIdentToken(css, i + 1, end);
      if (decoded) collectSelectorIds?.add(decoded);
      const nextId = idMap?.get(decoded);
      out += nextId ? `#${escapeCssIdent(nextId)}` : `#${raw}`;
      i = next;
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
  insideStyleRule = false,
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
          ? processCssBlock(css, pos + 1, closePos, options, insideStyleRule)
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
      const selectorText = processCssSegment(css, i, pos, 'selector', options);
      out += options.frameScopeId
        ? qualifySelectorList(selectorText, options.frameScopeId, !insideStyleRule)
        : selectorText;
      out += '{';
      out += processCssBlock(css, pos + 1, closePos, options, true);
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

function extractRewrittenExternalRules(
  css: string,
  idMap: ReadonlyMap<string, string>,
  frameScopeId: string,
  start = 0,
  end = css.length,
): string {
  const matched: string[] = [];
  let i = start;

  while (i < end) {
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
    if (i >= end) break;
    if (css[i] === '}') {
      i++;
      continue;
    }

    const { delim, pos } = findStatementDelimiter(css, i, end);

    if (css[i] === '@') {
      const tail = css.slice(i, end);
      const isNestedAtRule = NESTED_AT_RULE_RE.test(tail);
      const isScopeAtRule = /^@scope\b/i.test(tail);
      if (delim === '{') {
        const closePos = findMatchingBrace(css, pos, end);
        if (isNestedAtRule) {
          const origPrelude = css.slice(i, pos);
          const nextPrelude = processCssSegment(
            css,
            i,
            pos,
            'at-prelude',
            { idMap },
            isScopeAtRule,
          );
          const inner = extractRewrittenExternalRules(css, idMap, frameScopeId, pos + 1, closePos);
          if (inner || nextPrelude !== origPrelude) {
            const body = inner || processCssBlock(css, pos + 1, closePos, { idMap, frameScopeId });
            matched.push(`${nextPrelude.trimEnd()} { ${body.trim()} }`);
          }
        }
        i = closePos < end ? closePos + 1 : end;
      } else {
        i = delim === ';' ? pos + 1 : pos;
      }
      continue;
    }

    if (delim === '{') {
      const closePos = findMatchingBrace(css, pos, end);
      const ruleEnd = closePos < end ? closePos + 1 : end;
      const origRule = css.slice(i, ruleEnd);
      const nextRule = processCssBlock(css, i, ruleEnd, { idMap });
      if (nextRule !== origRule) {
        matched.push(qualifyStyleBlockToFrame(nextRule, frameScopeId).trim());
      }
      i = ruleEnd;
      continue;
    }

    i = delim === ';' ? pos + 1 : pos;
  }

  return matched.join('\n');
}
