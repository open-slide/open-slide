import * as t from '@babel/types';
import { walkAll, walkJsx } from './babel-walk.ts';

// One located ancestor of the edited element, innermost first. `index` is its
// position among its rendered siblings: for a `.map()` item, the array index.
export type TrailStep = { offset: number; index: number };

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;
type Literal = t.StringLiteral | t.NumericLiteral;

// Where one instance's value is written in the source: an existing value at its
// call site or list entry, or the prop / property to add when it passes none.
export type Origin =
  | { kind: 'value'; node: t.Node; attrValue?: t.Node; shorthand?: string }
  | { kind: 'prop'; site: t.JSXElement; name: string }
  | { kind: 'property'; object: t.ObjectExpression; name: string };

export type Resolved =
  | { kind: 'literal'; node: Literal; attrContainer?: t.Node; jsxAttr: boolean }
  | { kind: 'children'; site: t.JSXElement; cursor: number }
  | { kind: 'default'; node: Literal; origin: Origin };

export type InstanceScope = {
  resolve: (expr: t.Node, cursor: number) => Resolved | null;
  origin: (expr: t.Node, cursor: number) => Origin | null;
  rendersPerInstance: (node: t.Node) => boolean;
};

type Value =
  | {
      kind: 'expr';
      node: t.Node;
      cursor: number;
      attrContainer?: t.Node;
      jsxAttr?: boolean;
      origin?: Origin;
    }
  | { kind: 'props'; site: t.JSXElement; cursor: number }
  | Extract<Resolved, { kind: 'children' | 'default' }>;

type Absent = { kind: 'absent'; origin: Origin | null };
type Lookup = Value | Absent | null;
type Trace = (origin: Origin | null) => void;

const MAX_DEPTH = 32;

function isFn(node: t.Node | null | undefined): node is Fn {
  return (
    t.isFunctionDeclaration(node) ||
    t.isFunctionExpression(node) ||
    t.isArrowFunctionExpression(node)
  );
}

function isLiteral(node: t.Node | null | undefined): node is Literal {
  return t.isStringLiteral(node) || t.isNumericLiteral(node);
}

function unwrap(node: t.Node): t.Node {
  let current = node;
  while (
    t.isTSAsExpression(current) ||
    t.isTSSatisfiesExpression(current) ||
    t.isTSNonNullExpression(current) ||
    t.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function covers(outer: t.Node, inner: t.Node): boolean {
  return (outer.start ?? 0) <= (inner.start ?? 0) && (inner.end ?? 0) <= (outer.end ?? 0);
}

function propertyKey(prop: t.ObjectProperty): string | null {
  if (prop.computed) return null;
  if (t.isIdentifier(prop.key)) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  return null;
}

function patternBinds(pattern: t.Node | null, name: string): boolean {
  if (t.isIdentifier(pattern)) return pattern.name === name;
  if (t.isAssignmentPattern(pattern)) return patternBinds(pattern.left, name);
  if (t.isRestElement(pattern)) return patternBinds(pattern.argument, name);
  if (t.isArrayPattern(pattern)) return pattern.elements.some((el) => patternBinds(el, name));
  if (t.isObjectPattern(pattern)) {
    return pattern.properties.some((prop) =>
      patternBinds(t.isObjectProperty(prop) ? prop.value : prop, name),
    );
  }
  return false;
}

type Destructured = { key: string; fallback: Literal | null };

function destructuredKey(pattern: t.ObjectPattern, name: string): Destructured | null {
  for (const prop of pattern.properties) {
    if (!t.isObjectProperty(prop)) continue;
    const key = propertyKey(prop);
    if (!key) continue;
    const target = t.isAssignmentPattern(prop.value) ? prop.value.left : prop.value;
    if (!t.isIdentifier(target) || target.name !== name) continue;
    const fallback = t.isAssignmentPattern(prop.value) ? unwrap(prop.value.right) : null;
    return { key, fallback: isLiteral(fallback) ? fallback : null };
  }
  return null;
}

function walkOwnBody(fn: Fn, visit: (node: t.Node) => void): void {
  const recurse = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) recurse(child);
      return;
    }
    const n = node as t.Node;
    if (typeof n.type !== 'string' || isFn(n)) return;
    visit(n);
    for (const key of Object.keys(n)) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
      recurse((n as unknown as Record<string, unknown>)[key]);
    }
  };
  recurse(fn.body);
}

function jsxRoots(expr: t.Node | null | undefined, out: Set<number>): void {
  if (!expr) return;
  const node = unwrap(expr);
  if (t.isJSXElement(node)) out.add(node.start ?? -1);
  else if (t.isConditionalExpression(node)) {
    jsxRoots(node.consequent, out);
    jsxRoots(node.alternate, out);
  } else if (t.isLogicalExpression(node)) {
    jsxRoots(node.left, out);
    jsxRoots(node.right, out);
  }
}

function returnedJsx(fn: Fn): Set<number> {
  const roots = new Set<number>();
  if (!t.isBlockStatement(fn.body)) {
    jsxRoots(fn.body, roots);
    return roots;
  }
  walkOwnBody(fn, (node) => {
    if (t.isReturnStatement(node)) jsxRoots(node.argument, roots);
  });
  return roots;
}

function componentFn(init: t.Node | null | undefined): Fn | null {
  let node = init ? unwrap(init) : null;
  while (t.isCallExpression(node)) node = node.arguments[0] ? unwrap(node.arguments[0]) : null;
  return isFn(node) ? node : null;
}

export function createInstanceScope(ast: t.File, trail: TrailStep[]): InstanceScope {
  const fns: Fn[] = [];
  const mapArrays = new Map<Fn, t.Node>();
  walkAll(ast, (node) => {
    if (isFn(node)) fns.push(node);
    if (!t.isCallExpression(node)) return;
    const callee = node.callee;
    if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property)) {
      return;
    }
    if (callee.property.name !== 'map' && callee.property.name !== 'flatMap') return;
    const callback = node.arguments[0];
    if (isFn(callback)) mapArrays.set(callback, callee.object);
  });

  const jsxByStart = new Map<number, t.JSXElement>();
  walkJsx(ast, (node) => {
    if (t.isJSXElement(node)) jsxByStart.set(node.start ?? -1, node);
  });

  const components = new Map<Fn, string>();
  const moduleConsts = new Map<string, t.Node>();
  for (const statement of ast.program.body) {
    const decl =
      (t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) &&
      statement.declaration
        ? statement.declaration
        : statement;
    if (t.isFunctionDeclaration(decl) && decl.id) {
      if (/^[A-Z]/.test(decl.id.name)) components.set(decl, decl.id.name);
    } else if (t.isVariableDeclaration(decl)) {
      for (const d of decl.declarations) {
        if (!t.isIdentifier(d.id) || !d.init) continue;
        const fn = componentFn(d.init);
        if (fn && /^[A-Z]/.test(d.id.name)) components.set(fn, d.id.name);
        else if (decl.kind === 'const') moduleConsts.set(d.id.name, d.init);
      }
    }
  }

  const enclosingFns = (node: t.Node): Fn[] =>
    fns
      .filter((fn) => fn !== node && covers(fn, node))
      .sort((a, b) => (a.end ?? 0) - (a.start ?? 0) - ((b.end ?? 0) - (b.start ?? 0)));

  const callSite = (name: string, after: number): { site: t.JSXElement; cursor: number } | null => {
    for (let k = after; k < trail.length; k++) {
      const site = jsxByStart.get(trail[k].offset);
      const tag = site?.openingElement.name;
      if (site && t.isJSXIdentifier(tag) && tag.name === name) return { site, cursor: k };
    }
    return null;
  };

  const mapIndex = (fn: Fn, cursor: number): number | null => {
    const roots = returnedJsx(fn);
    for (let k = cursor; k < trail.length; k++) {
      if (roots.has(trail[k].offset)) return trail[k].index;
    }
    return null;
  };

  const firstParam = (fn: Fn, cursor: number, depth: number): Value | null => {
    const array = mapArrays.get(fn);
    if (array) {
      const index = mapIndex(fn, cursor);
      if (index === null) return null;
      const list = evaluate({ kind: 'expr', node: array, cursor }, depth);
      if (list?.kind !== 'expr' || !t.isArrayExpression(list.node)) return null;
      const elements = list.node.elements;
      // A hole or spread ahead of the item shifts it off its literal position.
      for (let i = 0; i <= index; i++) {
        if (!elements[i] || t.isSpreadElement(elements[i])) return null;
      }
      const item = elements[index] as t.Node;
      return {
        kind: 'expr',
        node: item,
        cursor: list.cursor,
        origin: { kind: 'value', node: item },
      };
    }
    const name = components.get(fn);
    if (!name) return null;
    const found = callSite(name, cursor + 1);
    return found && { kind: 'props', ...found };
  };

  const binding = (name: string, at: t.Node, cursor: number, depth: number): Lookup => {
    for (const fn of enclosingFns(at)) {
      if (t.isBlockStatement(fn.body)) {
        for (const statement of fn.body.body) {
          if (t.isFunctionDeclaration(statement) && statement.id?.name === name) return null;
          if (!t.isVariableDeclaration(statement)) continue;
          for (const d of statement.declarations) {
            if (!patternBinds(d.id, name)) continue;
            if (statement.kind !== 'const' || !d.init) return null;
            if (t.isIdentifier(d.id)) return { kind: 'expr', node: d.init, cursor };
            if (!t.isObjectPattern(d.id)) return null;
            const key = destructuredKey(d.id, name);
            if (!key) return null;
            return lookup({ kind: 'expr', node: d.init, cursor }, key, depth);
          }
        }
      }
      for (const [position, raw] of fn.params.entries()) {
        const param = t.isAssignmentPattern(raw) ? raw.left : raw;
        if (!patternBinds(param, name)) continue;
        if (position !== 0) return null;
        const base = firstParam(fn, cursor, depth);
        if (!base) return null;
        if (t.isIdentifier(param)) return base;
        if (!t.isObjectPattern(param)) return null;
        const key = destructuredKey(param, name);
        return key ? lookup(base, key, depth) : null;
      }
    }
    const init = moduleConsts.get(name);
    return init ? { kind: 'expr', node: init, cursor } : null;
  };

  const propLookup = (
    props: Extract<Value, { kind: 'props' }>,
    { key, fallback }: Destructured,
    depth: number,
  ): Lookup => {
    const { site, cursor } = props;
    const attributes = site.openingElement.attributes;
    let spreadOrigin: Origin | null = null;
    for (let i = attributes.length - 1; i >= 0; i--) {
      const attr = attributes[i];
      if (t.isJSXSpreadAttribute(attr)) {
        const spread = lookup(
          { kind: 'expr', node: attr.argument, cursor },
          { key, fallback: null },
          depth,
        );
        if (spread?.kind !== 'absent') return spread;
        spreadOrigin ??= spread.origin;
        continue;
      }
      if (!t.isJSXIdentifier(attr.name) || attr.name.name !== key) continue;
      const value = attr.value;
      if (t.isStringLiteral(value)) {
        const origin: Origin = { kind: 'value', node: value, attrValue: value };
        return { kind: 'expr', node: value, cursor, jsxAttr: true, origin };
      }
      if (!t.isJSXExpressionContainer(value) || t.isJSXEmptyExpression(value.expression)) {
        return null;
      }
      const inner = unwrap(value.expression);
      const origin: Origin = { kind: 'value', node: inner, attrValue: value };
      return isLiteral(inner)
        ? { kind: 'expr', node: inner, cursor, attrContainer: value, origin }
        : { kind: 'expr', node: inner, cursor, origin };
    }
    if (key === 'children') {
      const rendersChildren = site.children.some(
        (child) => !t.isJSXText(child) || child.value.trim() !== '',
      );
      return rendersChildren
        ? { kind: 'children', site, cursor }
        : { kind: 'absent', origin: null };
    }
    const origin = spreadOrigin ?? { kind: 'prop', site, name: key };
    return fallback ? { kind: 'default', node: fallback, origin } : { kind: 'absent', origin };
  };

  const lookup = (base: Value | null, wanted: Destructured, depth: number): Lookup => {
    const target = evaluate(base, depth);
    if (!target) return null;
    if (target.kind === 'props') return propLookup(target, wanted, depth);
    if (target.kind !== 'expr' || !t.isObjectExpression(target.node)) return null;
    const object = target.node;
    // Only an object written at the instance's own call site or list entry is
    // its to change; one reached through a shared const is not.
    const own = target.origin?.kind === 'value' && unwrap(target.origin.node) === object;
    const properties = object.properties;
    let spreadOrigin: Origin | null = null;
    for (let i = properties.length - 1; i >= 0; i--) {
      const prop = properties[i];
      if (t.isSpreadElement(prop)) {
        const spread = lookup(
          { kind: 'expr', node: prop.argument, cursor: target.cursor },
          { key: wanted.key, fallback: null },
          depth,
        );
        if (spread?.kind !== 'absent') return spread;
        spreadOrigin ??= spread.origin;
        continue;
      }
      if (!t.isObjectProperty(prop)) {
        if (t.isObjectMethod(prop) && !prop.computed && t.isIdentifier(prop.key)) {
          if (prop.key.name === wanted.key) return null;
        }
        continue;
      }
      if (prop.computed) return null;
      if (propertyKey(prop) !== wanted.key) continue;
      const found: Value = { kind: 'expr', node: prop.value, cursor: target.cursor };
      if (!own) return found;
      const origin: Origin = prop.shorthand
        ? { kind: 'value', node: prop.value, shorthand: wanted.key }
        : { kind: 'value', node: prop.value };
      return { ...found, origin };
    }
    const added: Origin | null = own ? { kind: 'property', object, name: wanted.key } : null;
    return { kind: 'absent', origin: spreadOrigin ?? added };
  };

  // `trace` reports the origin of each value the expression itself passes
  // through, so the last one reported stands even when resolution stops short.
  const evaluate = (value: Value | null, depth: number, trace?: Trace): Value | null => {
    if (value?.kind === 'default') trace?.(value.origin);
    if (value?.kind !== 'expr') return value;
    trace?.(value.origin ?? null);
    if (depth > MAX_DEPTH) return null;
    const follow = (next: Lookup): Value | null => {
      if (next?.kind === 'absent') {
        if (next.origin) trace?.(next.origin);
        return null;
      }
      const aliased =
        next?.kind === 'expr' && !next.origin && value.origin
          ? { ...next, origin: value.origin }
          : next;
      return evaluate(aliased, depth + 1, trace);
    };
    const node = unwrap(value.node);
    if (node !== value.node) return evaluate({ ...value, node }, depth + 1, trace);
    if (t.isIdentifier(node)) return follow(binding(node.name, node, value.cursor, depth + 1));
    if (trace && t.isLogicalExpression(node) && node.operator !== '&&') {
      return evaluate({ ...value, node: node.left }, depth + 1, trace);
    }
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
      const base: Value = { kind: 'expr', node: node.object, cursor: value.cursor };
      if (!node.computed && t.isIdentifier(node.property)) {
        return follow(lookup(base, { key: node.property.name, fallback: null }, depth + 1));
      }
      if (node.computed && t.isNumericLiteral(node.property)) {
        const list = evaluate(base, depth + 1);
        if (list?.kind !== 'expr' || !t.isArrayExpression(list.node)) return null;
        const elements = list.node.elements;
        for (let i = 0; i <= node.property.value; i++) {
          if (!elements[i] || t.isSpreadElement(elements[i])) return null;
        }
        return follow({
          kind: 'expr',
          node: elements[node.property.value] as t.Node,
          cursor: list.cursor,
        });
      }
      return null;
    }
    return value;
  };

  return {
    origin(expr, cursor) {
      const reached: { origin: Origin | null } = { origin: null };
      evaluate({ kind: 'expr', node: expr, cursor }, 0, (origin) => {
        reached.origin = origin;
      });
      return reached.origin;
    },
    rendersPerInstance(node) {
      return enclosingFns(node).some((fn) => {
        const name = components.get(fn);
        return mapArrays.has(fn) || (name !== undefined && callSite(name, 1) !== null);
      });
    },
    resolve(expr, cursor) {
      const value = evaluate({ kind: 'expr', node: expr, cursor }, 0);
      if (!value) return null;
      if (value.kind === 'children' || value.kind === 'default') return value;
      if (value.kind !== 'expr' || !isLiteral(value.node)) return null;
      return {
        kind: 'literal',
        node: value.node,
        attrContainer: value.attrContainer,
        jsxAttr: value.jsxAttr ?? false,
      };
    },
  };
}
