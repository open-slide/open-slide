import * as t from '@babel/types';
import { parseSource } from './babel-walk.ts';
import { applySplices, type Splice } from './edit-ops.ts';
import {
  duplicateNotesElementInSource,
  duplicatePageInDefaultExportInSource,
  insertNotesElementInSource,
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
  const exportStatement = ast.program.body.find((statement) =>
    t.isExportDefaultDeclaration(statement),
  );
  const after = page
    ? Math.max(
        page.statement.end ?? 0,
        ...staticAssignments(ast, page.name).map((statement) => statement.end ?? 0),
      )
    : null;
  const splices: Splice[] = [
    after === null
      ? {
          from: exportStatement?.start ?? 0,
          to: exportStatement?.start ?? 0,
          text: `${declaration}\n\n`,
        }
      : { from: after, to: after, text: `\n\n${declaration}` },
    arrayInsertSplice(source, array, index, name),
  ];
  const result = applySplices(source, splices);
  return result.ok ? insertNotesElementInSource(result.source, index + 1) : null;
}

/**
 * Duplicate the page at `index` as an independent component, so editing the
 * copy leaves the original alone. Falls back to repeating the array entry when
 * the page isn't a plain top-level component.
 */
export function duplicatePageInSource(source: string, index: number): string | null {
  const repeated = () => {
    const updated = duplicatePageInDefaultExportInSource(source, index);
    return updated === null ? null : duplicateNotesElementInSource(updated, index);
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
  const assignments = staticAssignments(ast, page.name);
  const after = Math.max(page.statement.end ?? 0, ...assignments.map((s) => s.end ?? 0));
  const copies = [
    renamed(page.statement, id),
    ...assignments.map((statement) =>
      renamed(statement, (statement.expression as t.AssignmentExpression).left),
    ),
  ];
  const result = applySplices(source, [
    { from: after, to: after, text: `\n\n${copies.join('\n')}` },
    arrayInsertSplice(source, array, index, name),
  ]);
  return result.ok ? duplicateNotesElementInSource(result.source, index) : repeated();
}
