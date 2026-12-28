import path from 'node:path';
import * as t from '@babel/types';
import type { Plugin } from 'vite';
import { tryParse, walkJsx } from '../editing/babel-walk.ts';

// Inject `data-slide-loc="<line>:<col>"` onto every host JSX element in
// slide source files so the inspector can map a click straight to a
// source location, sidestepping HMR-stale `_debugSource` on fibers.
// Call sites of components the file declares get `data-slide-site`, which
// tells the inspector which `<Card />` a rendered element came from.

// Capitalized components that explicitly forward `data-slide-loc` to a
// host root, so the inspector can target them like a host element.
const FORWARDING_COMPONENTS = new Set(['ImagePlaceholder']);

function isTaggableJsxName(name: t.JSXOpeningElement['name']): boolean {
  if (!t.isJSXIdentifier(name)) return false;
  return /^[a-z]/.test(name.name) || FORWARDING_COMPONENTS.has(name.name);
}

function hasAttribute(opening: t.JSXOpeningElement, name: string): boolean {
  return opening.attributes.some(
    (attr) => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name) && attr.name.name === name,
  );
}

function localComponentNames(ast: t.File): Set<string> {
  const names = new Set<string>();
  const add = (id: t.Node | null | undefined) => {
    if (t.isIdentifier(id) && /^[A-Z]/.test(id.name)) names.add(id.name);
  };
  for (const statement of ast.program.body) {
    const decl =
      (t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) &&
      statement.declaration
        ? statement.declaration
        : statement;
    if (t.isFunctionDeclaration(decl) || t.isClassDeclaration(decl)) add(decl.id);
    else if (t.isVariableDeclaration(decl)) {
      for (const d of decl.declarations) {
        if (t.isFunction(d.init) || t.isCallExpression(d.init)) add(d.id);
      }
    }
  }
  return names;
}

export function injectLocTags(code: string): string | null {
  const ast = tryParse(code);
  if (!ast) return null;

  const insertions: { offset: number; text: string }[] = [];
  const components = localComponentNames(ast);
  walkJsx(ast, (node) => {
    if (!t.isJSXElement(node) || !node.loc) return;
    const opening = node.openingElement;
    const name = opening.name;
    const loc = `${node.loc.start.line}:${node.loc.start.column}`;
    if (isTaggableJsxName(name)) {
      if (hasAttribute(opening, 'data-slide-loc')) return;
      insertions.push({ offset: name.end ?? 0, text: ` data-slide-loc="${loc}"` });
    } else if (t.isJSXIdentifier(name) && components.has(name.name)) {
      if (hasAttribute(opening, 'data-slide-site')) return;
      // Last, so a `{...rest}` spread carrying an outer call site can't replace it.
      const last = opening.attributes[opening.attributes.length - 1];
      insertions.push({
        offset: last?.end ?? opening.typeParameters?.end ?? name.end ?? 0,
        text: ` data-slide-site="${loc}"`,
      });
    }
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
