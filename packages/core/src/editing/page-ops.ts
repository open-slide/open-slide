import * as t from '@babel/types';
import { parseSource } from './babel-walk.ts';
import { applySplices, type Splice } from './edit-ops.ts';
import {
  duplicatePageAlignedElementInSource,
  duplicatePageInDefaultExportInSource,
  insertPageAlignedElementInSource,
  PAGE_ALIGNED_EXPORTS,
  type PageAlignedExport,
} from './slide-ops.ts';
import {
  defaultExportArray,
  findPageComponent,
  moduleBindings,
  type PageComponent,
  unresolvedNames,
} from './structure-ops.ts';

const BLANK_ROOT =
  "<div style={{ width: '100%', height: '100%', background: 'var(--osd-bg, #ffffff)', color: 'var(--osd-text, #111111)' }} />";

function alignPageExports(
  source: string,
  align: (source: string, exportName: PageAlignedExport) => string | null,
): string | null {
  let next: string | null = source;
  for (const exportName of PAGE_ALIGNED_EXPORTS) {
    if (next === null) return null;
    next = align(next, exportName);
  }
  return next;
}

function uniqueName(taken: Set<string>, base: string, first: number): string {
  for (let suffix = first; ; suffix++) {
    const name = suffix === 1 ? base : `${base}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

function importsPageType(ast: t.File): boolean {
  return ast.program.body.some(
    (statement) =>
      t.isImportDeclaration(statement) &&
      statement.specifiers.some((specifier) => specifier.local.name === 'Page'),
  );
}

function arrayInsertSplice(source: string, array: t.ArrayExpression, index: number, name: string) {
  const elements = array.elements;
  const at = elements[index]?.end ?? 0;
  const between =
    elements.length > 1
      ? source.slice(elements[0]?.end ?? 0, elements[1]?.start ?? 0)
      : source.slice(array.start ?? 0, elements[0]?.start ?? 0).includes('\n')
        ? `,${source.slice((array.start ?? 0) + 1, elements[0]?.start ?? 0)}`
        : ', ';
  const separator = between.includes(',') ? between : ', ';
  return { from: at, to: at, text: `${separator}${name}` };
}

// A new page keeps the look of the one it follows: the same root wrapper, emptied.
function blankRoot(ast: t.File, source: string, page: PageComponent | null): string {
  const root = page?.root;
  if (!t.isJSXElement(root)) return BLANK_ROOT;
  const opening = root.openingElement;
  if (!t.isJSXIdentifier(opening.name)) return BLANK_ROOT;
  if (unresolvedNames(ast, opening).length) return BLANK_ROOT;
  const name = opening.name.name;
  const host = /^[a-z]/.test(name);
  if (!host && opening.selfClosing) return BLANK_ROOT;
  const attributes = opening.attributes.length
    ? ` ${source.slice(opening.attributes[0].start ?? 0, opening.attributes.at(-1)?.end ?? 0)}`
    : '';
  return host ? `<${name}${attributes} />` : `<${name}${attributes}></${name}>`;
}

// Static assignments such as `Cover.transition = …` belong to the component.
function staticAssignments(ast: t.File, name: string): t.ExpressionStatement[] {
  return ast.program.body.filter(
    (statement): statement is t.ExpressionStatement =>
      t.isExpressionStatement(statement) &&
      t.isAssignmentExpression(statement.expression) &&
      t.isMemberExpression(statement.expression.left) &&
      t.isIdentifier(statement.expression.left.object, { name }),
  );
}

function exportStart(ast: t.File): number {
  const statement = ast.program.body.find((s) => t.isExportDefaultDeclaration(s));
  return statement?.start ?? Number.POSITIVE_INFINITY;
}

// The array in the default export reads each page as the module evaluates, so a
// new `const` page has to land above it, even when the page it follows has
// static assignments further down.
function splitAssignments(ast: t.File, name: string) {
  const limit = exportStart(ast);
  const all = staticAssignments(ast, name);
  return {
    before: all.filter((statement) => (statement.end ?? 0) <= limit),
    after: all.filter((statement) => (statement.end ?? 0) > limit),
  };
}

/**
 * Add an empty page after the page at `index`, declared as its own component
 * that reuses that page's root wrapper. Returns `null` when the default export
 * isn't an array literal or `index` is out of range.
 */
export function addPageInSource(source: string, index: number): string | null {
  const ast = parseSource(source);
  const array = ast && defaultExportArray(ast);
  if (!ast || !array || !Number.isInteger(index) || index < 0 || index >= array.elements.length) {
    return null;
  }
  const page = findPageComponent(ast, index);
  const name = uniqueName(moduleBindings(ast), 'Page', array.elements.length + 1);
  const annotation = importsPageType(ast) ? ': Page' : '';
  const declaration = `const ${name}${annotation} = () => ${blankRoot(ast, source, page)};`;
  const limit = exportStart(ast);
  const after =
    page && (page.statement.end ?? 0) <= limit
      ? Math.max(
          page.statement.end ?? 0,
          ...splitAssignments(ast, page.name).before.map((statement) => statement.end ?? 0),
        )
      : null;
  const splices: Splice[] = [
    after === null
      ? { from: limit, to: limit, text: `${declaration}\n\n` }
      : { from: after, to: after, text: `\n\n${declaration}` },
    arrayInsertSplice(source, array, index, name),
  ];
  const result = applySplices(source, splices);
  return result.ok
    ? alignPageExports(result.source, (src, exportName) =>
        insertPageAlignedElementInSource(src, exportName, index + 1),
      )
    : null;
}

/**
 * Duplicate the page at `index` as an independent component, so editing the
 * copy leaves the original alone. Falls back to repeating the array entry when
 * the page isn't a plain top-level component.
 */
export function duplicatePageInSource(source: string, index: number): string | null {
  const repeated = () => {
    const updated = duplicatePageInDefaultExportInSource(source, index);
    return updated === null
      ? null
      : alignPageExports(updated, (src, exportName) =>
          duplicatePageAlignedElementInSource(src, exportName, index),
        );
  };
  const ast = parseSource(source);
  const array = ast && defaultExportArray(ast);
  const page = ast && findPageComponent(ast, index);
  if (!ast || !array || !page) return repeated();
  const id = t.isFunctionDeclaration(page.fn)
    ? page.fn.id
    : t.isVariableDeclaration(page.statement)
      ? page.statement.declarations[0].id
      : t.isExportNamedDeclaration(page.statement) &&
          t.isVariableDeclaration(page.statement.declaration)
        ? page.statement.declaration.declarations[0].id
        : null;
  if (!t.isIdentifier(id)) return repeated();
  const name = uniqueName(moduleBindings(ast), `${page.name}Copy`, 1);
  const renamed = (statement: t.Statement, target: t.Node) =>
    source.slice(statement.start ?? 0, target.start ?? 0) +
    name +
    source.slice(target.start ?? 0, statement.end ?? 0).slice(page.name.length);
  const assignments = splitAssignments(ast, page.name);
  // The copy joins the section its original starts instead of opening a second one.
  const copied = (statements: t.ExpressionStatement[]) =>
    statements.filter((statement) => !isStaticAssignment(statement, page.name, 'section'));
  const renamedAssignment = (statement: t.ExpressionStatement) =>
    renamed(statement, (statement.expression as t.AssignmentExpression).left);
  const at = Math.max(page.statement.end ?? 0, ...assignments.before.map((s) => s.end ?? 0));
  const splices: Splice[] = [
    {
      from: at,
      to: at,
      text: `\n\n${[renamed(page.statement, id), ...copied(assignments.before).map(renamedAssignment)].join('\n')}`,
    },
    arrayInsertSplice(source, array, index, name),
  ];
  const copiedAfter = copied(assignments.after);
  if (copiedAfter.length) {
    const end = Math.max(...assignments.after.map((s) => s.end ?? 0));
    splices.push({
      from: end,
      to: end,
      text: `\n${copiedAfter.map(renamedAssignment).join('\n')}`,
    });
  }
  const result = applySplices(source, splices);
  return result.ok
    ? alignPageExports(result.source, (src, exportName) =>
        duplicatePageAlignedElementInSource(src, exportName, index),
      )
    : repeated();
}

function isStaticAssignment(statement: t.Statement, name: string, property: string) {
  if (!t.isExpressionStatement(statement)) return false;
  const expression = statement.expression;
  return (
    t.isAssignmentExpression(expression, { operator: '=' }) &&
    t.isMemberExpression(expression.left, { computed: false }) &&
    t.isIdentifier(expression.left.object, { name }) &&
    t.isIdentifier(expression.left.property, { name: property })
  );
}

// The top-level statement that declares `name`, whatever its initializer.
function declarationOf(ast: t.File, name: string): t.Statement | null {
  for (const statement of ast.program.body) {
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (
      (t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration)) &&
      declaration.id?.name === name
    ) {
      return statement;
    }
    if (
      t.isVariableDeclaration(declaration) &&
      declaration.declarations.some((d) => t.isIdentifier(d.id, { name }))
    ) {
      return statement;
    }
  }
  return null;
}

// Removes the statement with its line when nothing else shares that line, and
// one of the blank lines around it when it sat between two.
function removeStatementSplice(source: string, statement: t.Statement): Splice {
  const start = statement.start ?? 0;
  const end = statement.end ?? 0;
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const newline = source.indexOf('\n', end);
  const lineEnd = newline < 0 ? source.length : newline + 1;
  const ownLine =
    source.slice(lineStart, start).trim() === '' && source.slice(end, lineEnd).trim() === '';
  if (!ownLine) return { from: start, to: end, text: '' };
  const prevStart = source.lastIndexOf('\n', lineStart - 2) + 1;
  const blankBefore = lineStart > 0 && source.slice(prevStart, lineStart).trim() === '';
  const nextNewline = source.indexOf('\n', lineEnd);
  const blankAfter = nextNewline >= 0 && source.slice(lineEnd, nextNewline).trim() === '';
  return { from: lineStart, to: blankBefore && blankAfter ? nextNewline + 1 : lineEnd, text: '' };
}

/**
 * Set or clear `Name.skip = true` for the page at `index`. Returns `null` when
 * the page can't be addressed by name: an inline component, a component listed
 * twice (both pages would change), or a default export with a spread, whose
 * indices don't match the pages at runtime.
 */
export function setPageSkipInSource(source: string, index: number, skip: boolean): string | null {
  const ast = parseSource(source);
  const array = ast && defaultExportArray(ast);
  if (!ast || !array || !Number.isInteger(index) || index < 0 || index >= array.elements.length) {
    return null;
  }
  if (array.elements.some((element) => element === null || t.isSpreadElement(element))) return null;
  const entry = array.elements[index];
  if (!t.isIdentifier(entry)) return null;
  const name = entry.name;
  if (array.elements.filter((element) => t.isIdentifier(element, { name })).length > 1) return null;

  const existing = ast.program.body.filter((statement) =>
    isStaticAssignment(statement, name, 'skip'),
  );
  const splices: Splice[] = [];
  if (!skip) {
    if (existing.length === 0) return source;
    splices.push(...existing.map((statement) => removeStatementSplice(source, statement)));
  } else if (existing.length > 0) {
    const [first, ...rest] = existing;
    const right = ((first as t.ExpressionStatement).expression as t.AssignmentExpression).right;
    splices.push({ from: right.start ?? 0, to: right.end ?? 0, text: 'true' });
    splices.push(...rest.map((statement) => removeStatementSplice(source, statement)));
  } else {
    const assignment = `${name}.skip = true;`;
    const declaration = declarationOf(ast, name);
    const limit = exportStart(ast);
    if (declaration && (declaration.end ?? 0) <= limit) {
      const at = Math.max(
        declaration.end ?? 0,
        ...splitAssignments(ast, name).before.map((statement) => statement.end ?? 0),
      );
      splices.push({ from: at, to: at, text: `\n${assignment}` });
    } else {
      splices.push({ from: limit, to: limit, text: `${assignment}\n\n` });
    }
  }
  const result = applySplices(source, splices);
  return result.ok ? result.source : null;
}

/** `setPageSkipInSource` for several pages at once; `null` if any page fails. */
export function setPagesSkipInSource(
  source: string,
  pages: number[],
  skip: boolean,
): string | null {
  let next: string | null = source;
  for (const index of new Set(pages)) {
    if (next === null) return null;
    next = setPageSkipInSource(next, index, skip);
  }
  return next;
}
