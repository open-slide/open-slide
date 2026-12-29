import path from 'node:path';
import * as t from '@babel/types';
import type { Plugin } from 'vite';
import { tryParse, walkJsx } from '../editing/babel-walk.ts';

// Inject `data-slide-loc="<line>:<col>"` onto every host JSX element in
// slide source files so the inspector can map a click straight to a
// source location, sidestepping HMR-stale `_debugSource` on fibers.

// Capitalized components that explicitly forward `data-slide-loc` to a
// host root, so the inspector can target them like a host element.
const FORWARDING_COMPONENTS = new Set(['ImagePlaceholder']);
const REACT_MODULES = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime']);

type FragmentBindings = {
  ids: Set<string>;
  namespaces: Set<string>;
};

function isTaggableJsxName(name: t.JSXOpeningElement['name']): name is t.JSXIdentifier {
  if (!t.isJSXIdentifier(name)) return false;
  return /^[a-z]/.test(name.name) || FORWARDING_COMPONENTS.has(name.name);
}

function jsxComponentRoot(name: t.JSXOpeningElement['name']): string | null {
  if (t.isJSXIdentifier(name)) return name.name;
  if (t.isJSXMemberExpression(name)) {
    let current: t.JSXMemberExpression | t.JSXIdentifier = name;
    while (t.isJSXMemberExpression(current)) current = current.object;
    return t.isJSXIdentifier(current) ? current.name : null;
  }
  return null;
}

function collectReactFragmentBindings(ast: t.File): FragmentBindings {
  const ids = new Set(['Fragment']);
  const namespaces = new Set(['React']);
  for (const stmt of ast.program.body) {
    if (!t.isImportDeclaration(stmt) || !REACT_MODULES.has(stmt.source.value)) continue;
    for (const spec of stmt.specifiers) {
      if (t.isImportDefaultSpecifier(spec) || t.isImportNamespaceSpecifier(spec)) {
        namespaces.add(spec.local.name);
        continue;
      }
      if (!t.isImportSpecifier(spec)) continue;
      const imported = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
      if (imported === 'Fragment') ids.add(spec.local.name);
    }
  }
  return { ids, namespaces };
}

function isReactFragmentJsx(
  name: t.JSXOpeningElement['name'],
  fragments: FragmentBindings,
): boolean {
  if (t.isJSXIdentifier(name)) return fragments.ids.has(name.name);
  if (!t.isJSXMemberExpression(name) || !t.isJSXIdentifier(name.property)) return false;
  if (name.property.name !== 'Fragment') return false;
  const root = jsxComponentRoot(name);
  return root != null && fragments.namespaces.has(root);
}

function isStampableComponentName(
  name: t.JSXOpeningElement['name'],
  fragments: FragmentBindings,
): boolean {
  if (isReactFragmentJsx(name, fragments)) return false;
  // Member expressions are components even when the root is lowercase,
  // as in `<shared.Heading />`. Host elements are bare lowercase identifiers.
  if (t.isJSXMemberExpression(name)) return jsxComponentRoot(name) != null;
  const root = jsxComponentRoot(name);
  if (!root) return false;
  return /^[A-Z]/.test(root) && !FORWARDING_COMPONENTS.has(root);
}

function alreadyTagged(opening: t.JSXOpeningElement): boolean {
  return opening.attributes.some(
    (attr) =>
      t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name) && attr.name.name === 'data-slide-loc',
  );
}

export function injectLocTags(code: string, stampComponentCalls = false): string | null {
  const ast = tryParse(code);
  if (!ast) return null;
  const fragments = collectReactFragmentBindings(ast);

  const insertions: { offset: number; text: string }[] = [];
  walkJsx(ast, (node) => {
    if (!t.isJSXElement(node) || !node.loc) return;
    const opening = node.openingElement;
    const name = opening.name;
    const taggable =
      isTaggableJsxName(name) || (stampComponentCalls && isStampableComponentName(name, fragments));
    if (!taggable || alreadyTagged(opening)) return;
    insertions.push({
      offset: name.end ?? 0,
      text: ` data-slide-loc="${node.loc.start.line}:${node.loc.start.column}"`,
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

function isSlideEntryFile(id: string, slidesRootPosix: string): boolean {
  if (!isSlideSourceFile(id, slidesRootPosix)) return false;
  const filePath = id.split(/[?#]/)[0].replace(/\\/g, '/');
  const rel = filePath.slice(slidesRootPosix.length + 1);
  return /^[^/]+\/index\.tsx$/.test(rel);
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
      const next = injectLocTags(code, isSlideEntryFile(id, slidesRoot));
      if (next === null) return null;
      return { code: next, map: null };
    },
  };
}
