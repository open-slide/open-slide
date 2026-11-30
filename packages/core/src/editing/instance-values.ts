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
export type InstanceHint = { calls: number[]; ordinal?: number };

type TextLiteral = t.StringLiteral | t.NumericLiteral | t.TemplateLiteral;

export type SlotValue =
  // `holder` is the JSX attribute value to rewrite when the literal is a prop.
  | { kind: 'literal'; node: TextLiteral; holder?: t.StringLiteral | t.JSXExpressionContainer }
  | { kind: 'children'; call: t.JSXElement }
  | { kind: 'unknown' };

export type SlotAlternative = { value: SlotValue; trail: Trail };

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;

type Value =
  | { kind: 'expr'; node: t.Expression }
  | { kind: 'attr'; holder: t.StringLiteral | t.JSXExpressionContainer; literal: TextLiteral }
  | { kind: 'props'; call: t.JSXElement }
  | { kind: 'children'; call: t.JSXElement }
  | { kind: 'unknown' };

type Alternative = { value: Value; trail: Trail };

type Binding =
  | { kind: 'param'; fn: Fn; key: string | null }
  | { kind: 'const'; init: t.Expression; key: string | null }
  | null;

type Scope = {
  functions: Fn[];
  components: Map<Fn, string>;
  mapCallbacks: Map<Fn, t.Expression>;
  callSites: Map<string, t.JSXElement[]>;
  declarators: { node: t.VariableDeclarator; owner: Fn | null }[];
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

// `memo(fn)` / `forwardRef(fn)` still declare the component `fn`.
function componentFunction(init: t.Node | null | undefined): Fn | null {
  if (isFn(init)) return init;
  if (t.isCallExpression(init)) return componentFunction(init.arguments[0]);
  return null;
}

// Capitalized functions declared at the top of the module.
export function localComponents(ast: t.File): Map<Fn, string> {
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
    components: new Map(),
    mapCallbacks: new Map(),
    callSites: new Map(),
    declarators: [],
  };
  const declarators: t.VariableDeclarator[] = [];
  walkAll(ast, (node) => {
    if (isFn(node)) {
      scope.functions.push(node);
    } else if (t.isVariableDeclarator(node)) {
      declarators.push(node);
    } else if (t.isCallExpression(node)) {
      const callee = node.callee;
      const callback = node.arguments[0];
      if (
        t.isMemberExpression(callee) &&
        !callee.computed &&
        t.isIdentifier(callee.property) &&
        (callee.property.name === 'map' || callee.property.name === 'flatMap') &&
        t.isExpression(callee.object) &&
        isFn(callback)
      ) {
        scope.mapCallbacks.set(callback, callee.object);
      }
    } else if (t.isJSXElement(node)) {
      const name = node.openingElement.name;
      if (t.isJSXIdentifier(name) && /^[A-Z]/.test(name.name)) {
        const sites = scope.callSites.get(name.name) ?? [];
        sites.push(node);
        scope.callSites.set(name.name, sites);
      }
    }
  });
  for (const sites of scope.callSites.values()) {
    sites.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  }
  scope.declarators = declarators.map((node) => ({ node, owner: innermostFunction(scope, node) }));

  scope.components = localComponents(ast);
  return scope;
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
  for (const { node, owner: declaredIn } of scope.declarators) {
    if (declaredIn !== owner) continue;
    // Module-level data may sit below the component that reads it at render time.
    if (owner && (node.start ?? 0) > (use.start ?? 0)) continue;
    const key = bindingKey(node.id, name);
    if (key === undefined) continue;
    found = key === false || !node.init ? false : { kind: 'const', init: node.init, key };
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
      return key === false || index !== 0 ? null : { kind: 'param', fn, key };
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
    (t.isTemplateLiteral(node) && node.expressions.length === 0)
  );
}

function extend(trail: Trail, key: number, choice: number): Trail {
  return new Map(trail).set(key, choice);
}

function hasChildren(call: t.JSXElement): boolean {
  return call.children.some((child) => !t.isJSXText(child) || child.value.trim() !== '');
}

export function createSlotResolver(ast: t.File, hint: InstanceHint | undefined) {
  const scope = scopeOf(ast);
  const unknown = (trail: Trail): Alternative[] => [{ value: { kind: 'unknown' }, trail }];

  function paramValues(fn: Fn, trail: Trail, depth: number): Alternative[] {
    const key = fn.start ?? 0;
    const chosen = trail.get(key);
    const component = scope.components.get(fn);
    if (component) {
      let sites = scope.callSites.get(component) ?? [];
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
    const array = scope.mapCallbacks.get(fn);
    if (!array) return unknown(trail);
    const out: Alternative[] = [];
    for (const alt of resolve(array, trail, depth + 1)) {
      if (alt.value.kind !== 'expr' || !t.isArrayExpression(alt.value.node)) continue;
      for (const element of alt.value.node.elements) {
        if (!element || t.isSpreadElement(element)) continue;
        if (chosen !== undefined && element.start !== chosen) continue;
        out.push({
          value: { kind: 'expr', node: element },
          trail: extend(alt.trail, key, element.start ?? 0),
        });
      }
    }
    return out.length ? out : unknown(trail);
  }

  function spreadMember(
    spreads: t.Node[],
    key: string,
    trail: Trail,
    depth: number,
  ): Alternative[] | null {
    for (const argument of spreads.reverse()) {
      const found = resolve(argument, trail, depth + 1)
        .flatMap((alt) => member(alt, key, depth + 1))
        .filter((alt) => alt.value.kind !== 'unknown');
      if (found.length) return found;
    }
    return null;
  }

  function member(alt: Alternative, key: string, depth: number): Alternative[] {
    const { value, trail } = alt;
    if (value.kind === 'expr' && t.isObjectExpression(value.node)) {
      for (const property of value.node.properties) {
        if (!t.isObjectProperty(property)) continue;
        if (propertyKey(property.key, property.computed) !== key) continue;
        return resolve(property.value, trail, depth + 1);
      }
      const spreads = value.node.properties.flatMap((p) =>
        t.isSpreadElement(p) ? [p.argument] : [],
      );
      return spreadMember(spreads, key, trail, depth) ?? unknown(trail);
    }
    if (value.kind === 'expr' && t.isArrayExpression(value.node)) {
      const element = /^\d+$/.test(key) ? value.node.elements[Number(key)] : null;
      if (!element || t.isSpreadElement(element)) return unknown(trail);
      return resolve(element, trail, depth + 1);
    }
    if (value.kind !== 'props') return unknown(trail);

    const { call } = value;
    if (key === 'children' && hasChildren(call))
      return [{ value: { kind: 'children', call }, trail }];
    const attributes = call.openingElement.attributes;
    for (const attribute of attributes) {
      if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) continue;
      if (attribute.name.name !== key) continue;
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
    const spreads = attributes.flatMap((a) => (t.isJSXSpreadAttribute(a) ? [a.argument] : []));
    return spreadMember(spreads, key, trail, depth) ?? unknown(trail);
  }

  function resolve(input: t.Node, trail: Trail, depth: number): Alternative[] {
    if (depth > MAX_DEPTH) return unknown(trail);
    const expr = unwrap(input);
    if (isTextLiteral(expr) || t.isArrayExpression(expr) || t.isObjectExpression(expr)) {
      return [{ value: { kind: 'expr', node: expr }, trail }];
    }
    if (t.isIdentifier(expr)) {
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
    return unknown(trail);
  }

  return (expr: t.Node, trail: Trail): SlotAlternative[] =>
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
      return { value: { kind: 'unknown' }, trail: next };
    });
}
