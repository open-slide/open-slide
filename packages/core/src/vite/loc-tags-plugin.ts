import path from 'node:path';
import * as t from '@babel/types';
import type { Plugin } from 'vite';
import { tryParse, walkJsx } from '../editing/babel-walk.ts';
import { componentCallSites } from '../editing/instance-values.ts';
import { sourceRevision } from '../editing/source-revision.ts';

// Inject `data-slide-loc="<line>:<col>"` onto every host JSX element in
// slide source files so the inspector can map a click straight to a
// source location, sidestepping HMR-stale `_debugSource` on fibers.
// Call sites of the file's own components get `data-slide-call` the same
// way, so the inspector can tell apart the instances a reused component
// renders from one piece of JSX. Host elements also carry `data-slide-rev`,
// naming the source they were rendered from, so an edit saved before the
// client hears of a change is still checked against what it showed.

// Capitalized components that explicitly forward `data-slide-loc` to a
// host root, so the inspector can target them like a host element.
const FORWARDING_COMPONENTS = new Set(['ImagePlaceholder']);

function rendersHostElement(name: t.JSXIdentifier): boolean {
  return /^[a-z]/.test(name.name) || FORWARDING_COMPONENTS.has(name.name);
}

function hasAttribute(opening: t.JSXOpeningElement, name: string): boolean {
  return opening.attributes.some(
    (attr) => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name) && attr.name.name === name,
  );
}

export function injectLocTags(code: string): string | null {
  const ast = tryParse(code);
  if (!ast) return null;

  // Only calls of the slide's own components get `data-slide-call`: an imported
  // one may validate or forward props we know nothing about, and the editor
  // cannot follow text into another file. A tag a parameter or local binding
  // shadows is not one of those calls.
  const calls = componentCallSites(ast);
  const revision = sourceRevision(code);
  const insertions: { offset: number; text: string }[] = [];
  walkJsx(ast, (node) => {
    if (!t.isJSXElement(node) || !node.loc) return;
    const opening = node.openingElement;
    const name = opening.name;
    if (!t.isJSXIdentifier(name)) return;
    const attribute = rendersHostElement(name)
      ? 'data-slide-loc'
      : calls.has(node)
        ? 'data-slide-call'
        : null;
    if (!attribute || hasAttribute(opening, attribute)) return;
    // The call marker goes last: a component that forwards `{...props}` would
    // otherwise overwrite the inner call site with its own.
    const last = attribute === 'data-slide-call' ? opening.attributes.at(-1) : undefined;
    const stamp = /^[a-z]/.test(name.name) ? ` data-slide-rev="${revision}"` : '';
    insertions.push({
      offset: last?.end ?? opening.typeParameters?.end ?? name.end ?? 0,
      text: ` ${attribute}="${node.loc.start.line}:${node.loc.start.column}"${stamp}`,
    });
  });

  if (insertions.length === 0) return null;
  insertions.sort((a, b) => b.offset - a.offset);
  let next = code;
  for (const ins of insertions) {
    next = next.slice(0, ins.offset) + ins.text + next.slice(ins.offset);
  }
  return next;
}

export type LocTagsPluginOptions = {
  userCwd: string;
  slidesDir?: string;
};

// Vite normally hands `id` to plugins with forward slashes, but other
// plugins or virtual modules can pass through Windows-style paths.
// Compare both sides in POSIX shape so the match doesn't depend on
// which separator the caller happened to use.
function isSlideSourceFile(id: string, slidesRootPosix: string): boolean {
  const filePath = id.split(/[?#]/)[0].replace(/\\/g, '/');
  if (!filePath.startsWith(`${slidesRootPosix}/`)) return false;
  if (!filePath.endsWith('.tsx')) return false;
  if (filePath.endsWith('.d.ts') || filePath.endsWith('.test.tsx')) return false;
  const rel = filePath.slice(slidesRootPosix.length + 1);
  return rel.includes('/');
}

export function locTagsPlugin(opts: LocTagsPluginOptions): Plugin {
  const slidesRoot = path.resolve(opts.userCwd, opts.slidesDir ?? 'slides').replace(/\\/g, '/');
  return {
    name: 'open-slide:loc-tags',
    apply: 'serve',
    // Must run before @vitejs/plugin-react so the JSX transform
    // sees our injected attributes.
    enforce: 'pre',
    transform(code, id) {
      if (!isSlideSourceFile(id, slidesRoot)) return null;
      const next = injectLocTags(code);
      if (next === null) return null;
      return { code: next, map: null };
    },
  };
}
