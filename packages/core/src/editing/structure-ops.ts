import * as t from '@babel/types';
import { parseSource, walkJsx } from './babel-walk.ts';
import {
  buildStyleSplice,
  findEnclosingMapCallback,
  isJsxChild,
  planAssetImport,
  type Splice,
} from './edit-ops.ts';

export type StructureOp =
  | { kind: 'duplicate-element'; style?: Record<string, string> }
  | { kind: 'insert-element'; jsx: string; assetPath?: string }
  | { kind: 'copy-element' };

// An inserted snippet names its imported asset with this identifier; the
// server swaps in the real import binding.
export const ASSET_TOKEN = '__asset';

const SNIPPET_MAX_LENGTH = 200_000;

export type StructurePlan =
  | { ok: true; splices: Splice[]; created?: number; jsx?: string }
  | { ok: false; status: number; error: string };

type JsxContainer = t.JSXElement | t.JSXFragment;

export function isStructureOp(op: { kind: string }): op is StructureOp {
  return (
    op.kind === 'duplicate-element' || op.kind === 'insert-element' || op.kind === 'copy-element'
  );
}

function fail(error: string): StructurePlan {
  return { ok: false, status: 422, error };
}

function findJsxAt(ast: t.Node, offset: number): JsxContainer | null {
  let hit: JsxContainer | null = null;
  walkJsx(ast, (node) => {
    if (node.start !== offset || (!t.isJSXElement(node) && !t.isJSXFragment(node))) return;
    hit = node;
    return 'stop';
  });
  return hit;
}

const SKIPPED_KEYS = new Set([
  'loc',
  'start',
  'end',
  'type',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'typeAnnotation',
  'typeParameters',
  'typeArguments',
  'returnType',
]);

const VALUE_GLOBALS = new Set([
  'undefined',
  'NaN',
  'Infinity',
  'Math',
  'JSON',
  'Number',
  'String',
  'Boolean',
  'Array',
  'Object',
  'Date',
  'Intl',
  'Symbol',
  'Map',
  'Set',
  'RegExp',
  'Error',
  'Promise',
  'console',
  'window',
  'document',
  'navigator',
  'globalThis',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'encodeURIComponent',
  'decodeURIComponent',
  'encodeURI',
  'decodeURI',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
]);

function patternNames(pattern: t.Node | null | undefined, out: Set<string>): void {
  if (!pattern) return;
  if (t.isIdentifier(pattern)) out.add(pattern.name);
  else if (t.isObjectPattern(pattern)) {
    for (const prop of pattern.properties) {
      patternNames(t.isRestElement(prop) ? prop.argument : prop.value, out);
    }
  } else if (t.isArrayPattern(pattern)) {
    for (const element of pattern.elements) patternNames(element, out);
  } else if (t.isAssignmentPattern(pattern)) patternNames(pattern.left, out);
  else if (t.isRestElement(pattern)) patternNames(pattern.argument, out);
}

// Names a snippet reads from outside itself. Bindings made anywhere inside it
// count as bound throughout, which is looser than real scoping but never
// reports a name the snippet declares.
export function freeIdentifiers(root: t.Node): Set<string> {
  const used = new Set<string>();
  const bound = new Set<string>();
  const visit = (node: unknown, parent: t.Node | null, key: string): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parent, key);
      return;
    }
    const n = node as t.Node;
    if (typeof n.type !== 'string') return;
    if (
      t.isTSAsExpression(n) ||
      t.isTSSatisfiesExpression(n) ||
      t.isTSNonNullExpression(n) ||
      t.isTSTypeAssertion(n)
    ) {
      visit(n.expression, n, 'expression');
      return;
    }
    if (n.type.startsWith('TS')) return;
    if (t.isIdentifier(n)) {
      const property =
        (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) &&
        key === 'property' &&
        !parent.computed;
      const objectKey =
        (t.isObjectProperty(parent) || t.isObjectMethod(parent)) &&
        key === 'key' &&
        !parent.computed;
      if (!property && !objectKey && key !== 'label') used.add(n.name);
      return;
    }
    if (t.isJSXIdentifier(n)) {
      const tagName =
        (t.isJSXOpeningElement(parent) || t.isJSXClosingElement(parent)) && key === 'name';
      const memberRoot = t.isJSXMemberExpression(parent) && key === 'object';
      if ((tagName && /^[A-Z_$]/.test(n.name)) || memberRoot) used.add(n.name);
      return;
    }
    if (t.isFunction(n)) {
      for (const param of n.params) patternNames(param, bound);
      if ((t.isFunctionExpression(n) || t.isFunctionDeclaration(n)) && n.id) bound.add(n.id.name);
    } else if (t.isVariableDeclarator(n)) patternNames(n.id, bound);
    else if (t.isCatchClause(n)) patternNames(n.param, bound);
    else if (t.isClassDeclaration(n) && n.id) bound.add(n.id.name);
    for (const childKey of Object.keys(n)) {
      if (SKIPPED_KEYS.has(childKey)) continue;
      visit((n as unknown as Record<string, unknown>)[childKey], n, childKey);
    }
  };
  visit(root, null, '');
  for (const name of bound) used.delete(name);
  return used;
}

export function moduleBindings(ast: t.File): Set<string> {
  const names = new Set<string>();
  for (const statement of ast.program.body) {
    if (t.isImportDeclaration(statement)) {
      if (statement.importKind === 'type') continue;
      for (const specifier of statement.specifiers) {
        if (t.isImportSpecifier(specifier) && specifier.importKind === 'type') continue;
        names.add(specifier.local.name);
      }
      continue;
    }
    const declaration =
      t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)
        ? statement.declaration
        : statement;
    if (t.isVariableDeclaration(declaration)) {
      for (const declarator of declaration.declarations) patternNames(declarator.id, names);
    } else if (
      (t.isFunctionDeclaration(declaration) ||
        t.isClassDeclaration(declaration) ||
        t.isTSEnumDeclaration(declaration)) &&
      declaration.id
    ) {
      names.add(declaration.id.name);
    }
  }
  return names;
}

export function unresolvedNames(ast: t.File, node: t.Node, extra?: Iterable<string>): string[] {
  const known = moduleBindings(ast);
  for (const name of extra ?? []) known.add(name);
  return [...freeIdentifiers(node)].filter((name) => !known.has(name) && !VALUE_GLOBALS.has(name));
}

function unwrapExpression(node: t.Node | null | undefined): t.Node | null {
  let current = node ?? null;
  while (
    current &&
    (t.isTSAsExpression(current) ||
      t.isTSSatisfiesExpression(current) ||
      t.isTSNonNullExpression(current) ||
      t.isParenthesizedExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

export type PageComponent = {
  name: string;
  // The whole top-level statement declaring the component.
  statement: t.Statement;
  fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration;
  root: JsxContainer | null;
};

export function defaultExportArray(ast: t.File): t.ArrayExpression | null {
  for (const statement of ast.program.body) {
    if (!t.isExportDefaultDeclaration(statement)) continue;
    const inner = unwrapExpression(statement.declaration);
    return t.isArrayExpression(inner) ? inner : null;
  }
  return null;
}

function returnedJsx(fn: PageComponent['fn']): JsxContainer | null {
  const body = unwrapExpression(fn.body);
  if (t.isJSXElement(body) || t.isJSXFragment(body)) return body;
  if (!t.isBlockStatement(body)) return null;
  let root: JsxContainer | null = null;
  for (const statement of body.body) {
    if (!t.isReturnStatement(statement)) continue;
    const argument = unwrapExpression(statement.argument);
    if (t.isJSXElement(argument) || t.isJSXFragment(argument)) root = argument;
  }
  return root;
}

export function findPageComponent(ast: t.File, pageIndex: number): PageComponent | null {
  const entry = defaultExportArray(ast)?.elements[pageIndex];
  if (!t.isIdentifier(entry)) return null;
  const name = entry.name;
  for (const statement of ast.program.body) {
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isFunctionDeclaration(declaration) && declaration.id?.name === name) {
      return { name, statement, fn: declaration, root: returnedJsx(declaration) };
    }
    if (!t.isVariableDeclaration(declaration) || declaration.declarations.length !== 1) continue;
    const declarator = declaration.declarations[0];
    if (!t.isIdentifier(declarator.id) || declarator.id.name !== name) continue;
    const init = unwrapExpression(declarator.init);
    if (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init)) return null;
    return { name, statement, fn: init, root: returnedJsx(init) };
  }
  return null;
}

// Where an element dropped onto a page goes: the JSX the page component returns.
export function pageRootOffset(ast: t.File, pageIndex: number): number | null {
  return findPageComponent(ast, pageIndex)?.root?.start ?? null;
}

function lineIndent(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  return source.slice(lineStart).match(/^[ \t]*/)?.[0] ?? '';
}

function restIndent(lines: string[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    min = Math.min(min, line.match(/^[ \t]*/)?.[0].length ?? 0);
  }
  return Number.isFinite(min) ? min : 0;
}

function reindent(text: string, indent: string): string {
  const lines = text.split('\n');
  const strip = restIndent(lines);
  return lines
    .map((line, index) => (index === 0 || !line.trim() ? line.trim() : indent + line.slice(strip)))
    .join('\n');
}

function spansLines(node: t.Node): boolean {
  return !!node.loc && node.loc.start.line !== node.loc.end.line;
}

function hasMultilineLiteral(root: t.Node): boolean {
  let found = false;
  const visit = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    const n = node as t.Node;
    if (typeof n.type !== 'string') return;
    if ((t.isTemplateLiteral(n) || t.isStringLiteral(n)) && spansLines(n)) {
      found = true;
      return;
    }
    for (const key of Object.keys(n)) {
      if (!SKIPPED_KEYS.has(key)) visit((n as unknown as Record<string, unknown>)[key]);
    }
  };
  visit(root);
  return found;
}

function collectIdentifiers(root: t.Node, name: string): t.Identifier[] {
  const hits: t.Identifier[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    const n = node as t.Node;
    if (typeof n.type !== 'string') return;
    if (t.isIdentifier(n) && n.name === name) hits.push(n);
    for (const key of Object.keys(n)) {
      if (!SKIPPED_KEYS.has(key)) visit((n as unknown as Record<string, unknown>)[key]);
    }
  };
  visit(root);
  return hits;
}

type Snippet = { text: string; element: t.JSXElement };

// Parsed inside parentheses, so node offsets are one past their place in `text`.
function parseSnippet(jsx: string): Snippet | null {
  const text = jsx.trim();
  if (!text || text.length > SNIPPET_MAX_LENGTH) return null;
  const ast = parseSource(`(${text});`);
  const statement = ast?.program.body.length === 1 ? ast.program.body[0] : null;
  if (!t.isExpressionStatement(statement)) return null;
  const element = unwrapExpression(statement.expression);
  if (!t.isJSXElement(element) || element.start !== 1 || element.end !== text.length + 1) {
    return null;
  }
  return { text, element };
}

function elementText(source: string, element: t.JSXElement): string {
  const lines = source.slice(element.start ?? 0, element.end ?? 0).split('\n');
  const strip = restIndent(lines);
  return lines.map((line, index) => (index === 0 ? line : line.slice(strip))).join('\n');
}

function planDuplicate(
  ast: t.File,
  source: string,
  element: t.JSXElement,
  style: Record<string, string> | undefined,
): StructurePlan {
  if (!isJsxChild(ast, element)) return fail('this element has no siblings to duplicate beside');
  if (findEnclosingMapCallback(ast, element)) {
    return fail('a repeated element is generated from data and cannot be duplicated');
  }
  const start = element.start ?? 0;
  const end = element.end ?? 0;
  let clone = source.slice(start, end);
  const styleOps = Object.entries(style ?? {}).map(([key, value]) => ({ key, value }));
  if (styleOps.length) {
    const splice = buildStyleSplice(source, element, styleOps);
    if (splice && 'error' in splice) return fail(splice.error);
    if (splice) {
      clone = clone.slice(0, splice.from - start) + splice.text + clone.slice(splice.to - start);
    }
  }
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const newline = source.indexOf('\n', end);
  const lineEnd = newline === -1 ? source.length : newline;
  const ownLines = !source.slice(lineStart, start).trim() && !source.slice(end, lineEnd).trim();
  if (!ownLines) return { ok: true, splices: [{ from: end, to: end, text: clone }], created: end };
  const indent = source.slice(lineStart, start);
  return {
    ok: true,
    splices: [{ from: end, to: end, text: `\n${indent}${clone}` }],
    created: end + 1 + indent.length,
  };
}

function hasMeaningfulChildren(container: JsxContainer): boolean {
  return container.children.some((child) => !t.isJSXText(child) || child.value.trim() !== '');
}

function planInsert(
  ast: t.File,
  source: string,
  container: JsxContainer,
  op: Extract<StructureOp, { kind: 'insert-element' }>,
): StructurePlan {
  if (typeof op.jsx !== 'string') return fail('missing jsx');
  const snippet = parseSnippet(op.jsx);
  if (!snippet) return fail('the pasted content is not a single JSX element');

  let importSplice: Splice | null = null;
  let text = snippet.text;
  const known: string[] = [];
  if (op.assetPath !== undefined) {
    if (
      typeof op.assetPath !== 'string' ||
      (!op.assetPath.startsWith('./assets/') && !op.assetPath.startsWith('@assets/'))
    ) {
      return fail('asset path must start with ./assets/ or @assets/');
    }
    const tokens = collectIdentifiers(snippet.element, ASSET_TOKEN);
    if (!tokens.length) return fail('snippet does not reference its asset');
    const planned = planAssetImport(ast, op.assetPath);
    importSplice = planned.importSplice;
    for (const token of tokens.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))) {
      text =
        text.slice(0, (token.start ?? 0) - 1) +
        planned.identifier +
        text.slice((token.end ?? 0) - 1);
    }
    known.push(ASSET_TOKEN);
  }
  const missing = unresolvedNames(ast, snippet.element, known);
  if (missing.length) {
    return fail(
      `cannot paste here: it uses values that only exist where it was copied (${missing.join(', ')})`,
    );
  }

  const indent = lineIndent(source, container.start ?? 0);
  const childIndent = `${indent}${indent.includes('\t') ? '\t' : '  '}`;
  const body = hasMultilineLiteral(snippet.element) ? text : reindent(text, childIndent);
  const shift = importSplice ? importSplice.text.length : 0;
  const done = (splice: Splice, inner: number): StructurePlan => ({
    ok: true,
    splices: importSplice ? [importSplice, splice] : [splice],
    created: splice.from + inner + shift,
  });

  if (t.isJSXElement(container) && container.openingElement.selfClosing) {
    const opening = container.openingElement;
    if (!t.isJSXIdentifier(opening.name) || !/^[a-z]/.test(opening.name.name)) {
      return fail('this page has no container to add elements to');
    }
    const openingEnd = opening.end ?? 0;
    let from = source.lastIndexOf('/', openingEnd - 1);
    while (from > 0 && /[ \t]/.test(source[from - 1])) from -= 1;
    return done(
      {
        from,
        to: openingEnd,
        text: `>\n${childIndent}${body}\n${indent}</${opening.name.name}>`,
      },
      2 + childIndent.length,
    );
  }

  const closing = t.isJSXElement(container) ? container.closingElement : container.closingFragment;
  const openingEnd = t.isJSXElement(container)
    ? (container.openingElement.end ?? 0)
    : (container.openingFragment.end ?? 0);
  if (!closing) return fail('this page has no container to add elements to');
  const closeStart = closing.start ?? 0;
  const lineStart = source.lastIndexOf('\n', closeStart - 1) + 1;
  if (!source.slice(lineStart, closeStart).trim() && lineStart > openingEnd) {
    return done(
      { from: lineStart, to: lineStart, text: `${childIndent}${body}\n` },
      childIndent.length,
    );
  }
  if (!hasMeaningfulChildren(container)) {
    return done(
      { from: openingEnd, to: closeStart, text: `\n${childIndent}${body}\n${indent}` },
      1 + childIndent.length,
    );
  }
  return done({ from: closeStart, to: closeStart, text: body }, 0);
}

export function planStructure(source: string, offset: number, op: StructureOp): StructurePlan {
  const ast = parseSource(source);
  if (!ast) return fail('could not parse source');
  const node = findJsxAt(ast, offset);
  if (!node) return fail('no JSX element at location');
  if (op.kind === 'insert-element') return planInsert(ast, source, node, op);
  if (!t.isJSXElement(node)) return fail('no JSX element at location');
  if (op.kind === 'copy-element') return { ok: true, splices: [], jsx: elementText(source, node) };
  return planDuplicate(ast, source, node, op.style);
}
