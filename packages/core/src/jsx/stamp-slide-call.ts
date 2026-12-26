import type { JSXSource } from 'react/jsx-dev-runtime';

// Oxc reports a 1-based column. Babel's `loc.start.column`, which
// `data-slide-loc` and the editor both use, is 0-based.
const OXC_COLUMN_BASE = 1;

export function stampSlideCall(
  type: unknown,
  props: unknown,
  source: JSXSource | null | undefined,
): unknown {
  if (!source || !isSlideComponentCall(type, source)) return props;
  if (props == null || typeof props !== 'object' || Array.isArray(props)) return props;
  const record = props as Record<string, unknown>;
  if (record['data-slide-loc'] != null) return props;
  const line = source.lineNumber;
  const column = source.columnNumber;
  if (line == null || column == null || line <= 0) return props;
  const babelColumn = column - OXC_COLUMN_BASE;
  if (babelColumn < 0) return props;
  return { ...record, 'data-slide-loc': `${line}:${babelColumn}` };
}

function isSlideComponentCall(type: unknown, source: JSXSource): boolean {
  if (!isComponentType(type) || !source.fileName) return false;
  return isSlideModule(source.fileName);
}

function isComponentType(type: unknown): boolean {
  if (typeof type === 'function') return true;
  return typeof type === 'object' && type !== null && '$$typeof' in type;
}

export function isSlideModule(fileName: string): boolean {
  const file = fileName.split(/[?#]/)[0].replace(/\\/g, '/');
  const marker = '/slides/';
  const at = file.lastIndexOf(marker);
  const rel =
    at >= 0 ? file.slice(at + marker.length) : file.startsWith('slides/') ? file.slice(7) : '';
  if (!rel.endsWith('.tsx') && !rel.endsWith('.jsx')) return false;
  if (rel.endsWith('.test.tsx') || rel.endsWith('.test.jsx')) return false;
  return rel.includes('/');
}
