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
  /* Chromium serializes box-shadow and translucent CSS gradients as PDF
     transparency groups / soft masks. macOS Preview re-composites those on
     every page turn, causing 0.5–2s per-page lag. Strip shadows and
     pseudo-element backgrounds via CSS (DOM walk can't reach pseudos), and
     translucent gradient layers via neutralizeGradientBackgrounds() below. */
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
  document.body.appendChild(root);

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

// Strip translucent gradients from background-image so Chromium does not emit
// them as PDF soft masks. Opaque gradients (pure PDF axial/radial shadings
// without /SMask) and url(...) backgrounds are preserved.
function neutralizeGradientBackgrounds(root: HTMLElement): void {
  const elements = root.querySelectorAll<HTMLElement>('*');
  for (const el of elements) {
    const styles = getComputedStyle(el);
    const bg = styles.backgroundImage;
    if (!bg?.includes('gradient(')) continue;

    const result = removeGradientBackgroundLayers(bg);
    if (result.keptIndices.length === result.layerCount) continue;

    const size = styles.backgroundSize;
    const position = styles.backgroundPosition;
    const repeat = styles.backgroundRepeat;

    el.style.backgroundImage = result.backgroundImage;
    if (result.keptIndices.length === 0) continue;

    el.style.backgroundSize = reindexBackgroundLayerValues(size, result.keptIndices);
    el.style.backgroundPosition = reindexBackgroundLayerValues(position, result.keptIndices);
    el.style.backgroundRepeat = reindexBackgroundLayerValues(repeat, result.keptIndices);
  }
}

const GRADIENT_FUNC_RE = /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i;
const COLOR_FUNC_START_RE = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
const HEX_ALPHA_RE = /#([0-9a-f]{4}|[0-9a-f]{8})\b/gi;

function parseAlphaToken(token: string): number {
  const trimmed = token.trim();
  if (trimmed.endsWith('%')) return Number.parseFloat(trimmed.slice(0, -1)) / 100;
  return Number.parseFloat(trimmed);
}

function readBalancedArgs(input: string, openParenIndex: number): string | null {
  let depth = 0;
  for (let i = openParenIndex; i < input.length; i++) {
    if (input[i] === '(') depth++;
    else if (input[i] === ')') {
      depth--;
      if (depth === 0) return input.slice(openParenIndex + 1, i);
    }
  }
  return null;
}

function findTopLevelChar(input: string, target: string): number {
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '(') depth++;
    else if (input[i] === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && input[i] === target) return i;
  }
  return -1;
}

function hasTranslucentColor(layer: string): boolean {
  if (/\btransparent\b/i.test(layer) || /\bcolor-mix\(/i.test(layer)) return true;

  for (const match of layer.matchAll(HEX_ALPHA_RE)) {
    const hex = match[1];
    if (!hex) continue;
    const alphaHex = hex.length === 4 ? `${hex[3]}${hex[3]}` : hex.slice(6, 8);
    if (Number.parseInt(alphaHex, 16) < 255) return true;
  }

  for (const match of layer.matchAll(COLOR_FUNC_START_RE)) {
    const name = match[1]?.toLowerCase();
    const openParen = (match.index ?? 0) + match[0].length - 1;
    const args = readBalancedArgs(layer, openParen);
    if (args === null) return true;

    const slashIdx = findTopLevelChar(args, '/');
    if (slashIdx !== -1) {
      const alpha = parseAlphaToken(args.slice(slashIdx + 1));
      if (Number.isNaN(alpha) || alpha < 1) return true;
      continue;
    }

    if (name === 'rgba' || name === 'hsla') {
      const parts = splitBackgroundImageLayers(args);
      if (parts.length >= 4 && parts[3] !== undefined) {
        const alpha = parseAlphaToken(parts[3]);
        if (Number.isNaN(alpha) || alpha < 1) return true;
      }
    }
  }

  return false;
}

export function isOpaqueGradientLayer(layer: string): boolean {
  if (!GRADIENT_FUNC_RE.test(layer)) return false;
  return !hasTranslucentColor(layer);
}

export function removeGradientBackgroundLayers(backgroundImage: string): {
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
    const isRasterUrl = value.startsWith('url(') && !value.includes('gradient(');
    if (isRasterUrl || isOpaqueGradientLayer(value)) {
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
