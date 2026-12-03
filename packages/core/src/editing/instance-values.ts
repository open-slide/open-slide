import * as t from '@babel/types';
import { walkAll } from './babel-walk.ts';

// A slide element rendered from shared JSX (a reused component, a `.map()`
// callback) shows text that lives somewhere else: a call-site prop, an array
// entry. Each rendered instance picks one source per function it sits in;
// a trail records those picks so every expression of one instance resolves
// against the same call site and the same array entry.
export type Trail = ReadonlyMap<number, number>;

// `calls` are the start offsets of the component call sites that rendered the
// instance, `ordinal` its position among the instances those calls produced.
// `listed` is set when the client named its call sites, even if there were
// none, and `named` when it named at least one; `stale` when one of them no
// longer points at a component call or the source is not the one the client
// rendered.
export type InstanceHint = {
  calls: number[];
  ordinal?: number;
  listed?: boolean;
  named?: boolean;
  stale?: boolean;
};

// `-1` parses as a unary expression; the editor writes it for negative numbers.
type SignedNumber = t.UnaryExpression & { argument: t.NumericLiteral };

type TextLiteral = t.StringLiteral | t.NumericLiteral | SignedNumber | t.TemplateLiteral;

function isSignedNumber(node: t.Node | null | undefined): node is SignedNumber {
  return (
    t.isUnaryExpression(node) &&
    (node.operator === '-' || node.operator === '+') &&
    t.isNumericLiteral(node.argument)
  );
}

export function numberValue(node: t.Node | null | undefined): number | null {
  if (t.isNumericLiteral(node)) return node.value;
  if (!isSignedNumber(node)) return null;
  return node.operator === '-' ? -node.argument.value : node.argument.value;
}

export type SlotValue =
  // `holder` is the JSX attribute value to rewrite when the literal is a prop.
  | { kind: 'literal'; node: TextLiteral; holder?: t.StringLiteral | t.JSXExpressionContainer }
  | { kind: 'children'; call: t.JSXElement }
  // `mayRead` unless the code it stopped at reads no variable, like `total()`.
  | { kind: 'unknown'; mayRead: boolean };

export type SlotAlternative = { value: SlotValue; trail: Trail };

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;

type Value =
  | { kind: 'expr'; node: t.Expression }
  | { kind: 'attr'; holder: t.StringLiteral | t.JSXExpressionContainer; literal: TextLiteral }
  | { kind: 'props'; call: t.JSXElement }
  | { kind: 'children'; call: t.JSXElement }
  // A spread or object that is known not to supply the key being read.
  | { kind: 'absent' }
  // `at` is the expression the trace could not follow, when it is known.
  | { kind: 'unknown'; at?: t.Node };

type Alternative = { value: Value; trail: Trail };

type Binding =
  | { kind: 'param'; fn: Fn; key: string | null }
  | { kind: 'const'; init: t.Expression; key: string | null }
  | null;

type Declarator = {
  node: t.VariableDeclarator;
  owner: Fn | null;
  // The block whose statements can see the binding.
  block: t.Node;
};

type MapCall = { call: t.CallExpression; array: t.Expression };

type Scope = {
  functions: Fn[];
  components: Map<Fn, string>;
  mapCallbacks: Map<Fn, MapCall>;
  // JSX calls of each component, leaving out tags a nearer binding of the same
  // name takes over.
  callSites: Map<Fn, t.JSXElement[]>;
  declarators: Declarator[];
  // Names assigned to after their declaration, or mutated through a member.
  written: Set<string>;
  // Functions the deck renders itself: the default export, or the pages listed in it.
  pages: Set<Fn>;
  imports: Set<string>;
};

const MAX_DEPTH = 16;
const MAX_ALTERNATIVES = 512;

const scopes = new WeakMap<t.File, Scope>();

function isFn(node: t.Node | null | undefined): node is Fn {
  return (
    t.isFunctionDeclaration(node) ||
    t.isFunctionExpression(node) ||
    t.isArrowFunctionExpression(node)
  );
}

function covers(outer: t.Node, inner: t.Node): boolean {
  return (outer.start ?? 0) <= (inner.start ?? 0) && (outer.end ?? 0) >= (inner.end ?? 0);
}

function size(node: t.Node): number {
  return (node.end ?? 0) - (node.start ?? 0);
}

function calleeName(callee: t.Node): string | null {
  if (t.isIdentifier(callee)) return callee.name;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property)) {
    return callee.property.name;
  }
  return null;
}

// `memo(fn)` / `forwardRef(fn)` hand the call's props to `fn` untouched. Any
// other factory may replace them, so what it wraps is not traced.
function componentFunction(init: t.Node | null | undefined): Fn | null {
  if (isFn(init)) return init;
  if (!t.isCallExpression(init)) return null;
  const wrapper = calleeName(init.callee);
  if (wrapper !== 'memo' && wrapper !== 'forwardRef') return null;
  return componentFunction(init.arguments[0]);
}

function rootIdentifier(node: t.Node): string | null {
  let target = node;
  while (t.isMemberExpression(target)) target = target.object;
  return t.isIdentifier(target) ? target.name : null;
}

// Every name an assignment target writes, through destructuring as well.
function writtenNames(target: t.Node | null): string[] {
  if (!target) return [];
  if (t.isAssignmentPattern(target)) return writtenNames(target.left);
  if (t.isRestElement(target)) return writtenNames(target.argument);
  if (t.isArrayPattern(target)) return target.elements.flatMap(writtenNames);
  if (t.isObjectPattern(target)) {
    return target.properties.flatMap((property) =>
      writtenNames(t.isRestElement(property) ? property : property.value),
    );
  }
  const name = rootIdentifier(target);
  return name ? [name] : [];
}

const MUTATING_METHODS = new Set([
  'copyWithin',
  'fill',
  'pop',
  'push',
  'reverse',
  'shift',
  'sort',
  'splice',
  'unshift',
]);

// Capitalized functions declared at the top of the module.
function localComponents(ast: t.File): Map<Fn, string> {
  const components = new Map<Fn, string>();
  const declare = (name: string, fn: Fn | null) => {
    if (fn && /^[A-Z]/.test(name)) components.set(fn, name);
  };
  for (const statement of ast.program.body) {
    const declaration =
      t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)
        ? statement.declaration
        : statement;
    if (t.isFunctionDeclaration(declaration) && declaration.id) {
      declare(declaration.id.name, declaration);
    } else if (t.isVariableDeclaration(declaration)) {
      for (const declarator of declaration.declarations) {
        if (t.isIdentifier(declarator.id)) {
          declare(declarator.id.name, componentFunction(declarator.init));
        }
      }
    }
  }
  return components;
}

function buildScope(ast: t.File): Scope {
  const scope: Scope = {
    functions: [],
    components: localComponents(ast),
    mapCallbacks: new Map(),
    callSites: new Map(),
    declarators: [],
    written: new Set(),
    pages: new Set(),
    imports: new Set(),
  };
  const catches: t.CatchClause[] = [];
  const declarations: t.VariableDeclaration[] = [];
  const blocks: t.Node[] = [ast.program];
  const tags: t.JSXElement[] = [];
  let deck: t.Node | null = null;
  walkAll(ast, (node) => {
    if (isFn(node)) {
      scope.functions.push(node);
    } else if (t.isVariableDeclaration(node)) {
      declarations.push(node);
    } else if (t.isBlockStatement(node) || t.isFor(node) || t.isSwitchStatement(node)) {
      blocks.push(node);
      // `for (data of rows)` assigns to a binding declared elsewhere.
      if (t.isForXStatement(node) && !t.isVariableDeclaration(node.left)) {
        for (const name of writtenNames(node.left)) scope.written.add(name);
      }
    } else if (t.isExportDefaultDeclaration(node)) {
      deck = node.declaration;
    } else if (t.isImportDeclaration(node)) {
      for (const specifier of node.specifiers) scope.imports.add(specifier.local.name);
    } else if (t.isCatchClause(node)) {
      blocks.push(node);
      catches.push(node);
    } else if (t.isAssignmentExpression(node)) {
      for (const name of writtenNames(node.left)) scope.written.add(name);
    } else if (t.isUpdateExpression(node)) {
      for (const name of writtenNames(node.argument)) scope.written.add(name);
    } else if (t.isCallExpression(node)) {
      const callee = node.callee;
      const method = calleeName(callee) ?? '';
      const callback = node.arguments[0];
      const isMap =
        t.isMemberExpression(callee) &&
        (method === 'map' || method === 'flatMap') &&
        t.isExpression(callee.object) &&
        isFn(callback);
      if (isMap) scope.mapCallbacks.set(callback, { call: node, array: callee.object });
      if (t.isMemberExpression(callee) && MUTATING_METHODS.has(method)) {
        for (const name of writtenNames(callee.object)) scope.written.add(name);
      }
    } else if (t.isJSXElement(node)) {
      tags.push(node);
    }
  });
  for (const declaration of declarations) {
    const owner = innermostFunction(scope, declaration);
    const enclosing = blocks.filter((block) => covers(block, declaration));
    const lexical = enclosing.sort((a, b) => size(a) - size(b))[0] ?? ast.program;
    // `var` is visible throughout its function, whatever block declares it.
    const block = declaration.kind === 'var' ? (owner?.body ?? ast.program) : lexical;
    for (const node of declaration.declarations) scope.declarators.push({ node, owner, block });
  }
  // `const alias = rows; alias.reverse()` writes to `rows` under another name.
  for (let grew = true; grew; ) {
    grew = false;
    for (const { node } of scope.declarators) {
      const aliased = node.init && rootIdentifier(unwrap(node.init));
      if (!aliased || scope.written.has(aliased)) continue;
      if (writtenNames(node.id).some((name) => scope.written.has(name))) {
        scope.written.add(aliased);
        grew = true;
      }
    }
  }
  // A caught value shadows outer names inside its clause and cannot be traced.
  for (const clause of catches) {
    if (!clause.param) continue;
    scope.declarators.push({
      node: t.variableDeclarator(clause.param),
      owner: innermostFunction(scope, clause),
      block: clause,
    });
  }
  const named = new Map([...scope.components].map(([fn, name]) => [name, fn]));
  const moduleValue = (node: t.Node | null): t.Node | null => {
    const value = node && unwrap(node);
    if (!t.isIdentifier(value)) return value;
    const declared = scope.declarators.find(
      ({ node: declarator, owner }) =>
        !owner && t.isIdentifier(declarator.id) && declarator.id.name === value.name,
    );
    return named.get(value.name) ?? (declared?.node.init ? unwrap(declared.node.init) : null);
  };
  const exported = moduleValue(deck);
  for (const entry of t.isArrayExpression(exported) ? exported.elements : [exported]) {
    const page = moduleValue(entry);
    if (isFn(page)) scope.pages.add(page);
  }
  for (const tag of tags.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) {
    const name = tag.openingElement.name;
    if (!t.isJSXIdentifier(name)) continue;
    const component = named.get(name.name);
    if (!component || shadowed(scope, name.name, tag)) continue;
    scope.callSites.set(component, [...(scope.callSites.get(component) ?? []), tag]);
  }
  return scope;
}

// Whether a function around `use` declares its own `name`, hiding the module's.
function shadowed(scope: Scope, name: string, use: t.Node): boolean {
  return enclosingFunctions(scope, use).some(
    (fn) =>
      fn.params.some((param) => bindingKey(param, name) !== undefined) ||
      scope.declarators.some(
        ({ node, owner }) => owner === fn && bindingKey(node.id, name) !== undefined,
      ) ||
      scope.functions.some(
        (inner) =>
          t.isFunctionDeclaration(inner) &&
          inner.id?.name === name &&
          innermostFunction(scope, inner) === fn,
      ),
  );
}

function scopeOf(ast: t.File): Scope {
  let scope = scopes.get(ast);
  if (!scope) {
    scope = buildScope(ast);
    scopes.set(ast, scope);
  }
  return scope;
}

function enclosingFunctions(scope: Scope, node: t.Node): Fn[] {
  return scope.functions
    .filter((fn) => fn !== node && covers(fn, node))
    .sort((a, b) => size(a) - size(b));
}

function innermostFunction(scope: Scope, node: t.Node): Fn | null {
  return enclosingFunctions(scope, node)[0] ?? null;
}

function propertyKey(key: t.Node, computed: boolean): string | null {
  if (!computed && t.isIdentifier(key)) return key.name;
  if (t.isStringLiteral(key)) return key.value;
  if (computed && t.isNumericLiteral(key)) return String(key.value);
  return null;
}

// How `pattern` binds `name`: `null` key for the whole value, a property key
// for `{ key }` / `{ key: name }` / `{ key = fallback }`, `undefined` when the
// pattern does not bind it, `false` when it binds it in a way we cannot follow.
function bindingKey(pattern: t.Node, name: string): string | null | undefined | false {
  const target = t.isAssignmentPattern(pattern) ? pattern.left : pattern;
  if (t.isIdentifier(target)) return target.name === name ? null : undefined;
  if (t.isObjectPattern(target)) {
    for (const property of target.properties) {
      if (t.isRestElement(property)) {
        if (bindingKey(property.argument, name) !== undefined) return false;
        continue;
      }
      const value = t.isAssignmentPattern(property.value) ? property.value.left : property.value;
      if (t.isIdentifier(value)) {
        if (value.name !== name) continue;
        return propertyKey(property.key, property.computed) ?? false;
      }
      if (bindingKey(value, name) !== undefined) return false;
    }
    return undefined;
  }
  if (t.isArrayPattern(target)) {
    return target.elements.some((el) => el && bindingKey(el, name) !== undefined)
      ? false
      : undefined;
  }
  if (t.isRestElement(target)) {
    return bindingKey(target.argument, name) === undefined ? undefined : false;
  }
  return undefined;
}

function declaredBinding(
  scope: Scope,
  owner: Fn | null,
  name: string,
  use: t.Node,
): Binding | false {
  let found: Binding | false = null;
  let innermost = Number.POSITIVE_INFINITY;
  for (const { node, owner: declaredIn, block } of scope.declarators) {
    if (declaredIn !== owner || !covers(block, use) || size(block) > innermost) continue;
    // Module-level data may sit below the component that reads it at render time.
    if (owner && (node.start ?? 0) > (use.start ?? 0)) continue;
    const key = bindingKey(node.id, name);
    if (key === undefined) continue;
    innermost = size(block);
    // A value written to later is no longer what its initializer says.
    const traceable = key !== false && node.init && !scope.written.has(name);
    found = traceable ? { kind: 'const', init: node.init as t.Expression, key } : false;
  }
  return found;
}

function lookup(scope: Scope, name: string, use: t.Node): Binding {
  for (const fn of enclosingFunctions(scope, use)) {
    const local = declaredBinding(scope, fn, name, use);
    if (local !== null) return local || null;
    for (const [index, param] of fn.params.entries()) {
      const key = bindingKey(param, name);
      if (key === undefined) continue;
      if (key === false || index !== 0 || scope.written.has(name)) return null;
      return { kind: 'param', fn, key };
    }
  }
  return declaredBinding(scope, null, name, use) || null;
}

function unwrap(expr: t.Node): t.Node {
  let node = expr;
  while (
    t.isTSAsExpression(node) ||
    t.isTSSatisfiesExpression(node) ||
    t.isTSNonNullExpression(node) ||
    t.isParenthesizedExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

function isTextLiteral(node: t.Node | null | undefined): node is TextLiteral {
  return (
    t.isStringLiteral(node) ||
    t.isNumericLiteral(node) ||
    isSignedNumber(node) ||
    (t.isTemplateLiteral(node) && node.expressions.length === 0)
  );
}

// Whether code the trace stopped at reads a variable, and so may show data a
// traced copy reads too. Calling a function by its name does not count.
function readsVariable(node: t.Node): boolean {
  const names = new Set<t.Node>();
  let reads = false;
  walkAll(node, (inner) => {
    if (t.isCallExpression(inner) || t.isNewExpression(inner)) names.add(inner.callee);
    else if (t.isMemberExpression(inner) && !inner.computed) names.add(inner.property);
    else if (t.isObjectProperty(inner) && !inner.computed) names.add(inner.key);
    if (t.isIdentifier(inner) && !names.has(inner)) {
      reads = true;
      return 'stop';
    }
  });
  return reads;
}

// Identifiers that name a binding rather than read one, or sit in a type.
function nonReferences(root: t.Node): Set<t.Node> {
  const skipped = new Set<t.Node>();
  const typeRanges: t.Node[] = [];
  const bind = (pattern: t.Node | null | undefined) => {
    for (const id of patternIdentifiers(pattern)) skipped.add(id);
  };
  walkAll(root, (node) => {
    if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && !node.computed) {
      skipped.add(node.property);
    } else if (
      (t.isObjectProperty(node) ||
        t.isObjectMethod(node) ||
        t.isClassMethod(node) ||
        t.isClassProperty(node)) &&
      !node.computed
    ) {
      skipped.add(node.key);
    } else if (t.isVariableDeclarator(node)) {
      bind(node.id);
    } else if (isFn(node)) {
      if (!t.isArrowFunctionExpression(node) && node.id) skipped.add(node.id);
      for (const param of node.params) bind(param);
    } else if (t.isCatchClause(node)) {
      bind(node.param);
    } else if (
      t.isImportSpecifier(node) ||
      t.isImportDefaultSpecifier(node) ||
      t.isImportNamespaceSpecifier(node)
    ) {
      skipped.add(node.local);
      if (t.isImportSpecifier(node)) skipped.add(node.imported);
    } else if (t.isExportSpecifier(node)) {
      skipped.add(node.exported);
    } else if (
      t.isLabeledStatement(node) ||
      t.isBreakStatement(node) ||
      t.isContinueStatement(node)
    ) {
      if (node.label) skipped.add(node.label);
    } else if (t.isClassDeclaration(node) && node.id) {
      skipped.add(node.id);
    } else if (node.type.startsWith('TS') && !TS_EXPRESSIONS.has(node.type)) {
      typeRanges.push(node);
    }
  });
  if (typeRanges.length) {
    walkAll(root, (node) => {
      if (t.isIdentifier(node) && typeRanges.some((range) => covers(range, node))) {
        skipped.add(node);
      }
    });
  }
  return skipped;
}

const TS_EXPRESSIONS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSInstantiationExpression',
  'TSParameterProperty',
]);

function patternIdentifiers(pattern: t.Node | null | undefined): t.Identifier[] {
  if (!pattern) return [];
  if (t.isIdentifier(pattern)) return [pattern];
  if (t.isAssignmentPattern(pattern)) return patternIdentifiers(pattern.left);
  if (t.isRestElement(pattern)) return patternIdentifiers(pattern.argument);
  if (t.isTSParameterProperty(pattern)) return patternIdentifiers(pattern.parameter);
  if (t.isArrayPattern(pattern)) return pattern.elements.flatMap(patternIdentifiers);
  if (t.isObjectPattern(pattern)) {
    return pattern.properties.flatMap((property) =>
      patternIdentifiers(t.isRestElement(property) ? property : property.value),
    );
  }
  return [];
}

type Uses = {
  refs: t.Identifier[];
  // The key read off an identifier used as `name.key`.
  members: Map<t.Identifier, string>;
  accesses: Map<t.Identifier, t.MemberExpression | t.OptionalMemberExpression>;
  keys: Set<t.Node>;
};

const usesCache = new WeakMap<t.Node, Uses>();

function identifierUses(root: t.Node): Uses {
  const cached = usesCache.get(root);
  if (cached) return cached;
  const skipped = nonReferences(root);
  const uses: Uses = { refs: [], members: new Map(), accesses: new Map(), keys: new Set() };
  walkAll(root, (node) => {
    if (t.isIdentifier(node) && !skipped.has(node)) uses.refs.push(node);
    if (t.isJSXAttribute(node) && t.isJSXIdentifier(node.name, { name: 'key' }) && node.value) {
      walkAll(node.value, (part) => {
        if (t.isIdentifier(part)) uses.keys.add(part);
      });
    }
    if (
      (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) &&
      t.isIdentifier(node.object)
    ) {
      const key = propertyKey(node.property, node.computed);
      uses.accesses.set(node.object, node);
      if (key !== null) uses.members.set(node.object, key);
    }
  });
  usesCache.set(root, uses);
  return uses;
}

function extend(trail: Trail, key: number, choice: number): Trail {
  return new Map(trail).set(key, choice);
}

function hasChildren(call: t.JSXElement): boolean {
  return call.children.some((child) => !t.isJSXText(child) || child.value.trim() !== '');
}

export function createSlotResolver(ast: t.File, hint: InstanceHint | undefined) {
  const scope = scopeOf(ast);
  // Traced `.map()` callbacks whose rows are not all listed: the array has a
  // spread or a hole, or one of the arrays it runs over could not be traced.
  // A row on screen may then be one the trace never saw.
  const incomplete = new Set<number>();
  // Identifier uses the trace read through, for `readOnlyThrough`.
  const visited = new Set<t.Node>();
  const unknown = (trail: Trail, at?: t.Node): Alternative[] => [
    { value: { kind: 'unknown', at }, trail },
  ];

  function paramValues(fn: Fn, trail: Trail, depth: number): Alternative[] {
    const key = fn.start ?? 0;
    const chosen = trail.get(key);
    if (scope.components.has(fn)) {
      let sites = scope.callSites.get(fn) ?? [];
      if (chosen !== undefined) {
        sites = sites.filter((site) => site.start === chosen);
      } else if (hint) {
        const hinted = sites.filter((site) => hint.calls.includes(site.start ?? -1));
        if (hinted.length) sites = hinted;
      }
      if (!sites.length) return unknown(trail);
      return sites.map((call) => ({
        value: { kind: 'props', call },
        trail: extend(trail, key, call.start ?? 0),
      }));
    }
    const mapped = scope.mapCallbacks.get(fn);
    if (!mapped) return unknown(trail);
    const out: Alternative[] = [];
    for (const alt of resolve(mapped.array, trail, depth + 1)) {
      if (alt.value.kind !== 'expr' || !t.isArrayExpression(alt.value.node)) {
        incomplete.add(key);
        continue;
      }
      for (const element of alt.value.node.elements) {
        if (!element || t.isSpreadElement(element)) {
          incomplete.add(key);
          continue;
        }
        if (chosen !== undefined && element.start !== chosen) continue;
        out.push({
          value: { kind: 'expr', node: element },
          trail: extend(alt.trail, key, element.start ?? 0),
        });
      }
    }
    return out.length ? out : unknown(trail);
  }

  type Entry = { spread: t.Node } | { key: string | null; read: (trail: Trail) => Alternative[] };

  // The last entry that supplies `key` wins, as it does at runtime: a later
  // spread overrides an earlier prop unless it is known not to carry the key.
  function readEntries(
    entries: Entry[],
    end: number,
    key: string,
    trail: Trail,
    depth: number,
  ): Alternative[] {
    if (depth > MAX_DEPTH) return unknown(trail);
    for (let index = end - 1; index >= 0; index--) {
      const entry = entries[index];
      if ('spread' in entry) {
        return resolve(entry.spread, trail, depth + 1)
          .flatMap((alt) => lookupMember(alt, key, depth + 1))
          .flatMap((alt) =>
            alt.value.kind === 'absent'
              ? readEntries(entries, index, key, alt.trail, depth + 1)
              : [alt],
          );
      }
      if (entry.key === null) return unknown(trail);
      if (entry.key === key) return entry.read(trail);
    }
    return [{ value: { kind: 'absent' }, trail }];
  }

  function readAttribute(attribute: t.JSXAttribute, trail: Trail, depth: number): Alternative[] {
    const holder = attribute.value;
    if (t.isStringLiteral(holder)) {
      return [{ value: { kind: 'attr', holder, literal: holder }, trail }];
    }
    if (!t.isJSXExpressionContainer(holder)) return unknown(trail);
    const expression = unwrap(holder.expression);
    if (isTextLiteral(expression)) {
      return [{ value: { kind: 'attr', holder, literal: expression }, trail }];
    }
    return resolve(expression, trail, depth + 1);
  }

  function lookupMember(alt: Alternative, key: string, depth: number): Alternative[] {
    const { value, trail } = alt;
    if (value.kind === 'expr' && t.isObjectExpression(value.node)) {
      const entries = value.node.properties.map((property): Entry => {
        if (t.isSpreadElement(property)) return { spread: property.argument };
        const name = propertyKey(property.key, property.computed);
        if (t.isObjectMethod(property)) return { key: name, read: unknown };
        return { key: name, read: (next) => resolve(property.value, next, depth + 1) };
      });
      return readEntries(entries, entries.length, key, trail, depth);
    }
    if (value.kind === 'expr' && t.isArrayExpression(value.node)) {
      const index = /^\d+$/.test(key) ? Number(key) : -1;
      const leading = value.node.elements.slice(0, index + 1);
      const element = leading[index];
      if (!element || leading.some((item) => t.isSpreadElement(item))) return unknown(trail);
      return resolve(element, trail, depth + 1);
    }
    if (value.kind !== 'props') return unknown(trail);

    const { call } = value;
    // React keeps `key` for itself; a component reading it never sees the attribute.
    if (key === 'key') return unknown(trail);
    if (key === 'children' && hasChildren(call)) {
      return [{ value: { kind: 'children', call }, trail }];
    }
    const entries = call.openingElement.attributes.map((attribute): Entry => {
      if (t.isJSXSpreadAttribute(attribute)) return { spread: attribute.argument };
      const name = t.isJSXIdentifier(attribute.name)
        ? attribute.name.name
        : `${attribute.name.namespace.name}:${attribute.name.name.name}`;
      return { key: name, read: (next) => readAttribute(attribute, next, depth) };
    });
    return readEntries(entries, entries.length, key, trail, depth);
  }

  function member(alt: Alternative, key: string, depth: number): Alternative[] {
    return lookupMember(alt, key, depth).map((found) =>
      found.value.kind === 'absent' ? { value: { kind: 'unknown' }, trail: found.trail } : found,
    );
  }

  function resolve(input: t.Node, trail: Trail, depth: number): Alternative[] {
    if (depth > MAX_DEPTH) return unknown(trail);
    const expr = unwrap(input);
    if (isTextLiteral(expr) || t.isArrayExpression(expr) || t.isObjectExpression(expr)) {
      return [{ value: { kind: 'expr', node: expr }, trail }];
    }
    if (t.isIdentifier(expr)) {
      visited.add(expr);
      const binding = lookup(scope, expr.name, expr);
      if (!binding) return unknown(trail);
      let base: Alternative[];
      if (binding.kind === 'param') {
        base = paramValues(binding.fn, trail, depth);
      } else {
        // A bare `const TITLE = 'x'` may feed styles or keys as well as text.
        if (binding.key === null && isTextLiteral(unwrap(binding.init))) return unknown(trail);
        base = resolve(binding.init, trail, depth + 1);
      }
      const key = binding.key;
      const out = key === null ? base : base.flatMap((alt) => member(alt, key, depth + 1));
      return out.length > MAX_ALTERNATIVES ? unknown(trail) : out;
    }
    if (t.isMemberExpression(expr)) {
      const key = propertyKey(expr.property, expr.computed);
      if (key === null) return unknown(trail);
      const out = resolve(expr.object, trail, depth + 1).flatMap((alt) =>
        member(alt, key, depth + 1),
      );
      return out.length > MAX_ALTERNATIVES ? unknown(trail) : out;
    }
    return unknown(trail, expr);
  }

  // Whether a position among rendered copies names one of `trails`: they must
  // differ only in which array entry they picked, and each entry must reach
  // the screen exactly once, in source order.
  function listsEveryRow(trail: Trail): boolean {
    return ![...trail.keys()].some((key) => incomplete.has(key));
  }

  function positionNamesSource(node: t.Node, trails: Trail[]): boolean {
    const rendererOf = (current: t.Node) => straightLineFunction(scope, ast, current, true);
    const componentKeys = [...scope.components.keys()].map((fn) => fn.start ?? 0);
    return trails.every((trail) => {
      if (!listsEveryRow(trail)) return false;
      if (componentKeys.some((key) => trail.get(key) !== trails[0].get(key))) return false;
      return rendersOnce(scope, rendererOf(node), trail, rendererOf);
    });
  }

  const resolveSlot = (expr: t.Node, trail: Trail): SlotAlternative[] =>
    resolve(expr, trail, 0).map(({ value, trail: next }): SlotAlternative => {
      if (value.kind === 'attr') {
        return {
          value: { kind: 'literal', node: value.literal, holder: value.holder },
          trail: next,
        };
      }
      if (value.kind === 'children') return { value, trail: next };
      if (value.kind === 'expr' && isTextLiteral(value.node)) {
        return { value: { kind: 'literal', node: value.node }, trail: next };
      }
      const mayRead = value.kind !== 'unknown' || !value.at || readsVariable(value.at);
      return { value: { kind: 'unknown', mayRead }, trail: next };
    });

  function otherParameterReads(literal: t.Node, traced: ReadonlySet<t.Node>): boolean {
    const { refs, keys, accesses } = identifierUses(ast);
    const parameters = new Map<string, Set<Fn>>();
    for (const read of traced) {
      if (!t.isIdentifier(read)) continue;
      const binding = lookup(scope, read.name, read);
      if (binding?.kind !== 'param') continue;
      const owners = parameters.get(read.name) ?? new Set<Fn>();
      owners.add(binding.fn);
      parameters.set(read.name, owners);
    }
    for (const ref of refs) {
      const owners = parameters.get(ref.name);
      if (!owners || traced.has(ref) || keys.has(ref)) continue;
      const binding = lookup(scope, ref.name, ref);
      if (binding?.kind !== 'param' || !owners.has(binding.fn)) continue;
      const access = accesses.get(ref) ?? ref;
      const alternatives = resolve(access, new Map(), 0);
      if (
        alternatives.some(({ value }) => {
          if (value.kind === 'expr') return covers(value.node, literal);
          return value.kind === 'props' || (value.kind === 'attr' && value.literal === literal);
        })
      )
        return true;
    }
    return false;
  }

  return {
    otherParameterReads,
    resolveSlot,
    positionNamesSource,
    listsEveryRow,
    visited: visited as ReadonlySet<t.Node>,
  };
}

// JSX calls of the file's own components, leaving out tags a nearer binding of
// the same name takes over.
export function componentCallSites(ast: t.File): Set<t.JSXElement> {
  return new Set([...scopeOf(ast).callSites.values()].flat());
}

// Whether the call sites the client listed still describe `node`: when the
// component around it is rendered from JSX, one of them has to be its call.
export function callsNameComponent(ast: t.File, node: t.Node, calls: number[]): boolean {
  const scope = scopeOf(ast);
  const fn = enclosingFunctions(scope, node).find((candidate) => scope.components.has(candidate));
  const sites = (fn && scope.callSites.get(fn)) ?? [];
  return sites.length === 0 || sites.some((site) => calls.includes(site.start ?? -1));
}

const PASS_THROUGH = new Set([
  'JSXElement',
  'JSXFragment',
  'JSXExpressionContainer',
  'JSXOpeningElement',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'ReturnStatement',
  'BlockStatement',
]);

// These can leave out what they hold, never show it twice.
const BRANCHES = new Set(['ConditionalExpression', 'LogicalExpression', 'IfStatement']);

function isComponentTag(node: t.Node): node is t.JSXElement {
  if (!t.isJSXElement(node)) return false;
  const name = node.openingElement.name;
  return !t.isJSXIdentifier(name) || /^[A-Z]/.test(name.name);
}

// The one `{prop}` / `{props.prop}` child through which `fn` shows `prop`, or
// null unless that is the only place `fn` touches it: an alias, a second read
// or a rest spread could show it again.
function soleSlot(fn: Fn, prop: string): t.JSXExpressionContainer | null {
  const [param] = fn.params;
  const target = t.isAssignmentPattern(param) ? param.left : param;
  let local: string | null = null;
  let viaMember = false;
  if (t.isIdentifier(target)) {
    local = target.name;
    viaMember = true;
  } else if (t.isObjectPattern(target)) {
    for (const property of target.properties) {
      if (t.isRestElement(property)) return null;
      if (propertyKey(property.key, property.computed) !== prop) continue;
      const value = t.isAssignmentPattern(property.value) ? property.value.left : property.value;
      if (!t.isIdentifier(value)) return null;
      local = value.name;
    }
  }
  if (!local) return null;
  const { refs, members } = identifierUses(fn.body);
  const uses = refs.filter((ref) => ref.name === local);
  const reads = viaMember ? uses.filter((ref) => members.get(ref) === prop) : uses;
  if (viaMember && uses.some((ref) => !members.has(ref))) return null;
  if (reads.length !== 1) return null;
  let slot: t.JSXExpressionContainer | null = null;
  walkAll(fn.body, (node) => {
    if (!t.isJSXExpressionContainer(node)) return;
    const expression = node.expression;
    const read = viaMember && t.isMemberExpression(expression) ? expression.object : expression;
    if (read === reads[0]) {
      slot = node;
      return 'stop';
    }
  });
  return slot;
}

function isImportedTag(scope: Scope, tag: t.JSXElement): boolean {
  let name: t.Node = tag.openingElement.name;
  while (t.isJSXMemberExpression(name)) name = name.object;
  return (
    t.isJSXIdentifier(name) && scope.imports.has(name.name) && !shadowed(scope, name.name, tag)
  );
}

// The function around `node`, if nothing between the two can repeat it: no
// loop, no variable, no call, and no component of this file other than one
// that shows the children or prop holding `node` in a single such place.
// `exact` also rules out what can skip it: a branch, an early return, or a
// component from another file, which the lenient check takes on trust.
function straightLineFunction(
  scope: Scope,
  ast: t.File,
  node: t.Node,
  exact: boolean,
  depth = 0,
): Fn | null {
  if (depth > MAX_DEPTH) return null;
  const span = size(node);
  const ancestors: t.Node[] = [];
  walkAll(ast, (candidate) => {
    // A self-closing element's opening tag spans the same range as the element.
    if (size(candidate) > span && covers(candidate, node)) ancestors.push(candidate);
  });
  ancestors.sort((a, b) => size(a) - size(b));
  const fn = ancestors.find(isFn);
  if (!fn) return null;
  let holder = 'children';
  for (const ancestor of ancestors.slice(0, ancestors.indexOf(fn))) {
    if (t.isJSXAttribute(ancestor)) {
      holder = t.isJSXIdentifier(ancestor.name) ? ancestor.name.name : '';
      continue;
    }
    if (!PASS_THROUGH.has(ancestor.type) && (exact || !BRANCHES.has(ancestor.type))) return null;
    if (!t.isJSXElement(ancestor)) continue;
    const prop = holder;
    holder = 'children';
    const wrapper = [...scope.callSites].find(([, sites]) => sites.includes(ancestor))?.[0];
    if (!wrapper) {
      const trusted = isComponentTag(ancestor)
        ? !exact && isImportedTag(scope, ancestor)
        : prop === 'children';
      if (!trusted) return null;
      continue;
    }
    const slot = prop ? soleSlot(wrapper, prop) : null;
    if (!slot || innermostFunction(scope, slot) !== wrapper) return null;
    if (straightLineFunction(scope, ast, slot, exact, depth + 1) !== wrapper) return null;
  }
  if (!exact) return fn;
  let returns = 0;
  walkAll(fn.body, (inner) => {
    if (t.isReturnStatement(inner) && innermostFunction(scope, inner) === fn) returns += 1;
  });
  return returns > 1 ? null : fn;
}

// Where what `fn` returns is shown: the `.map()` call or call site `trail`
// picks, `true` once it is a page of the deck, `false` when that is not known
// to be a single place.
function shownAt(scope: Scope, fn: Fn, trail: Trail): t.Node | boolean {
  const key = fn.start ?? 0;
  const mapped = scope.mapCallbacks.get(fn);
  // Rows the trail does not tell apart all show the same source.
  if (mapped) return trail.has(key) ? mapped.call : false;
  const sites = scope.callSites.get(fn) ?? [];
  if (scope.pages.has(fn)) return sites.length === 0;
  if (!scope.components.has(fn)) return false;
  const chosen = sites.filter((site) => !trail.has(key) || site.start === trail.get(key));
  return chosen.length === 1 ? chosen[0] : false;
}

// Whether what `fn` returns reaches the screen exactly once for the rows and
// call sites `trail` picks, all the way up to the page.
function rendersOnce(
  scope: Scope,
  fn: Fn | null,
  trail: Trail,
  rendererOf: (node: t.Node) => Fn | null,
): boolean {
  let current = fn;
  for (let depth = 0; current && depth < MAX_DEPTH; depth++) {
    const shown = shownAt(scope, current, trail);
    if (typeof shown === 'boolean') return shown;
    current = rendererOf(shown);
  }
  return false;
}

// Whether a single rendered copy reads the source at `node`. With a trail the
// node is an element, which has to reach the screen once for the rows and call
// sites the trail picks; without one it is data, which only has to be built once.
export function readByOneCopy(ast: t.File, node: t.Node, trail?: Trail): boolean {
  const scope = scopeOf(ast);
  const rendererOf = (current: t.Node) => straightLineFunction(scope, ast, current, false);
  if (trail) return rendersOnce(scope, rendererOf(node), trail, rendererOf);
  const builder = innermostFunction(scope, node);
  return !builder || rendersOnce(scope, builder, new Map(), rendererOf);
}

// Where `literal` sits in `init`: the property or index that holds it, and
// whether `init` is an array.
function holdingKey(init: t.Node, literal: t.Node): { key: string; array: boolean } | null {
  const value = unwrap(init);
  if (t.isObjectExpression(value)) {
    const property = value.properties.find((entry) => covers(entry, literal));
    if (!t.isObjectProperty(property)) return null;
    const key = propertyKey(property.key, property.computed);
    return key === null ? null : { key, array: false };
  }
  if (t.isArrayExpression(value)) {
    const index = value.elements.findIndex((element) => element && covers(element, literal));
    const leading = value.elements.slice(0, index + 1);
    if (index < 0 || leading.some((element) => t.isSpreadElement(element))) return null;
    return { key: String(index), array: true };
  }
  return null;
}

// Whether every read of the bindings holding the data literal at `literal`,
// directly or through an alias, is one of the `traced` identifier uses. Any
// other read may show the same text somewhere else.
export function readOnlyThrough(
  ast: t.File,
  literal: t.Node,
  traced: ReadonlySet<t.Node>,
): boolean {
  const scope = scopeOf(ast);
  const { refs, members } = identifierUses(ast);
  const holderOf = (node: t.Node): Declarator | undefined =>
    scope.declarators
      .filter(
        ({ node: declarator, owner }) =>
          declarator.init &&
          covers(declarator.init, node) &&
          innermostFunction(scope, node) === owner,
      )
      .sort((a, b) => size(a.node) - size(b.node))[0];
  const root = holderOf(literal);
  // A mapped row or a component prop can forward the same literal to two
  // elements even when the array or object itself is read just once.
  if (createSlotResolver(ast, undefined).otherParameterReads(literal, traced)) return false;
  if (!root) return true;
  const pending: Declarator[] = [root];
  const seen = new Set<Declarator>();
  while (pending.length) {
    const holder = pending.pop() as Declarator;
    if (seen.has(holder)) continue;
    seen.add(holder);
    const names = new Set(patternIdentifiers(holder.node.id).map((id) => id.name));
    const held = holder === root && holder.node.init ? holdingKey(holder.node.init, literal) : null;
    for (const ref of refs) {
      if (!names.has(ref.name) || !covers(holder.block, ref)) continue;
      const binding = lookup(scope, ref.name, ref);
      if (binding && (binding.kind !== 'const' || binding.init !== holder.node.init)) continue;
      if (!binding) return false;
      if (traced.has(ref)) {
        const alias = holderOf(ref);
        if (alias && alias !== holder) pending.push(alias);
        continue;
      }
      const key = members.get(ref);
      const elsewhere =
        held !== null &&
        key !== undefined &&
        key !== held.key &&
        (held.array ? key === 'length' || /^\d+$/.test(key) : true);
      if (!elsewhere) return false;
    }
  }
  return true;
}
