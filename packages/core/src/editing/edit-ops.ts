import * as t from '@babel/types';
import { textDiff } from '../app/lib/text-diff.ts';
import { findJsxAncestors, parseSource, walkAll, walkJsx } from './babel-walk.ts';
import {
  callsNameComponent,
  componentCallSites,
  createSlotResolver,
  type InstanceHint,
  numberValue,
  readByOneCopy,
  readOnlyThrough,
  type SlotValue,
  type Trail,
} from './instance-values.ts';
import { sourceRevision } from './source-revision.ts';

export type { InstanceHint } from './instance-values.ts';

// How the client names a rendered instance: `calls` are the `data-slide-call`
// locations (`line:column`) of the component call sites around it. `stale` is
// set when the source changed after the client read them; `revision` names the
// source the client rendered when the text was selected.
export type InstanceRef = {
  calls?: string[];
  ordinal?: number;
  stale?: boolean;
  revision?: string;
};

export type EditOp =
  | { kind: 'set-style'; key: string; value: string | null; prevText?: string }
  | { kind: 'set-text'; value: string; prevText?: string }
  | {
      kind: 'set-text-range-style';
      start: number;
      end: number;
      key: string;
      value: string | null;
      prevText?: string;
    }
  | { kind: 'set-attr-asset'; attr: string; assetPath: string }
  | { kind: 'replace-placeholder-with-image'; assetPath: string }
  | { kind: 'remove-element' };

export type ApplyEditResult =
  | { ok: true; source: string }
  | { ok: false; status: number; error: string };

export type Splice = { from: number; to: number; text: string };

export function jsString(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

export function spliceRange(node: t.Node, text: string): Splice {
  return { from: node.start ?? 0, to: node.end ?? 0, text };
}

// Splices are applied back-to-front so earlier offsets stay valid, then the
// result is re-parsed — a rewrite that cannot be parsed is rejected whole.
export function applySplices(source: string, splices: Splice[]): ApplyEditResult {
  const ordered = [...splices].sort((a, b) => b.from - a.from);
  let next = source;
  for (const sp of ordered) {
    next = next.slice(0, sp.from) + sp.text + next.slice(sp.to);
  }
  if (!parseSource(next)) {
    return { ok: false, status: 422, error: 'edit would produce invalid source' };
  }
  return { ok: true, source: next };
}

// Emit a JSX attribute value: `"foo"` when the value is round-trip-safe
// inside double quotes; otherwise wrap in `{...}` so escapes work.
export function formatJsxAttrValue(value: string): string {
  if (/^[^"\\<>&{}\n\r]*$/.test(value)) return `"${value}"`;
  return `{${jsString(value)}}`;
}

function jsxAttrName(attr: t.JSXAttribute): string | null {
  return t.isJSXIdentifier(attr.name) ? attr.name.name : null;
}

export function findJsxAttr(opening: t.JSXOpeningElement, name: string): t.JSXAttribute | null {
  for (const attr of opening.attributes) {
    if (t.isJSXAttribute(attr) && jsxAttrName(attr) === name) return attr;
  }
  return null;
}

export function readJsxStringAttr(opening: t.JSXOpeningElement, name: string): string | null {
  const attr = findJsxAttr(opening, name);
  const v = attr?.value;
  if (!v) return null;
  if (t.isStringLiteral(v)) return v.value;
  if (t.isJSXExpressionContainer(v) && t.isStringLiteral(v.expression)) return v.expression.value;
  return null;
}

function readJsxNumberAttr(opening: t.JSXOpeningElement, name: string): number | null {
  const attr = findJsxAttr(opening, name);
  const v = attr?.value;
  if (!v || !t.isJSXExpressionContainer(v)) return null;
  if (!t.isNumericLiteral(v.expression)) return null;
  const n = v.expression.value;
  return Number.isFinite(n) ? n : null;
}

export type ImportInfo = {
  node: t.ImportDeclaration;
  source: string;
  defaultIdent: string | null;
};

export function findImports(ast: t.File): ImportInfo[] {
  const out: ImportInfo[] = [];
  for (const node of ast.program.body) {
    if (!t.isImportDeclaration(node)) continue;
    let def: string | null = null;
    for (const spec of node.specifiers) {
      if (t.isImportDefaultSpecifier(spec)) {
        def = spec.local.name;
        break;
      }
    }
    out.push({ node, source: node.source.value, defaultIdent: def });
  }
  return out;
}

function collectTopLevelIdentifiers(ast: t.File): Set<string> {
  // Only need to avoid colliding with anything resolvable by JSX —
  // import bindings cover the common case. Local consts/lets are
  // handled by source-level identifier scanning below.
  const names = new Set<string>();
  for (const imp of findImports(ast)) {
    if (imp.defaultIdent) names.add(imp.defaultIdent);
    for (const spec of imp.node.specifiers) {
      if (!t.isImportDefaultSpecifier(spec)) names.add(spec.local.name);
    }
  }
  return names;
}

export function safeAssetIdentifier(filename: string, taken: Set<string>): string {
  const stem = filename.replace(/\.[^.]+$/, '');
  let camel = '';
  let upper = false;
  for (const ch of stem) {
    if (/[A-Za-z0-9]/.test(ch)) {
      camel += upper ? ch.toUpperCase() : ch;
      upper = false;
    } else {
      upper = camel.length > 0;
    }
  }
  let base = camel;
  if (!base || !/^[A-Za-z_$]/.test(base)) {
    base = `asset${base.charAt(0).toUpperCase()}${base.slice(1)}` || 'asset';
  }
  base = base.charAt(0).toLowerCase() + base.slice(1);
  let candidate = base;
  let i = 2;
  while (taken.has(candidate)) {
    candidate = `${base}${i}`;
    i += 1;
  }
  return candidate;
}

export function findJsxByStart(ast: t.Node, line: number, column: number): t.JSXElement | null {
  let hit: t.JSXElement | null = null;
  walkJsx(ast, (n) => {
    if (!t.isJSXElement(n) || !n.loc) return;
    const s = n.loc.start;
    if (s.line === line && s.column === column) {
      hit = n;
      return 'stop';
    }
  });
  return hit;
}

function findInnermostJsxElement(ast: t.Node, line: number, column: number): t.JSXElement | null {
  // Prefer exact `loc.start` match (what `data-slide-loc` sends) so
  // we don't accidentally hit an outer JSX whose range happens to
  // enclose the click point.
  const exact = findJsxByStart(ast, line, column);
  if (exact) return exact;

  // Fallback for fiber-walked clicks whose column may not align with
  // the opening `<`.
  for (const n of findJsxAncestors(ast, line, column)) {
    if (t.isJSXElement(n)) return n;
  }
  return null;
}

function findUniqueElementByText(ast: t.Node, prevText: string): t.JSXElement | null {
  const hits: Array<{ node: t.JSXElement; size: number }> = [];
  walkJsx(ast, (n) => {
    if (!t.isJSXElement(n)) return;
    if (textRangeContent(collectTextRangeParts(n)) !== prevText) return;
    hits.push({ node: n, size: (n.end ?? 0) - (n.start ?? 0) });
  });
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.size - b.size);
  const best = hits[0];
  const bestStart = best.node.start ?? 0;
  const bestEnd = best.node.end ?? 0;
  const hasSiblingMatch = hits
    .slice(1)
    .some(({ node }) => (node.start ?? 0) > bestStart || (node.end ?? 0) < bestEnd);
  return hasSiblingMatch ? null : best.node;
}

function fallbackTextForOps(ops: EditOp[]): string | null {
  for (const op of ops) {
    if (
      (op.kind === 'set-style' || op.kind === 'set-text' || op.kind === 'set-text-range-style') &&
      op.prevText !== undefined
    ) {
      return op.prevText;
    }
  }
  return null;
}

function hasOnlyTextOps(ops: EditOp[]): boolean {
  return ops.length > 0 && ops.every((op) => op.kind === 'set-text');
}

function elementTextMatches(element: t.JSXElement, prevText: string): boolean {
  return textRangeContent(collectTextRangeParts(element)) === prevText;
}

export function findElementForEdit(
  ast: t.File,
  line: number,
  column: number,
  ops: EditOp[],
  hint?: InstanceHint,
): t.JSXElement | null {
  // Removal never falls back to an enclosing element: a guess would delete too much.
  if (ops.some((op) => op.kind === 'remove-element')) return findJsxByStart(ast, line, column);
  const element = findInnermostJsxElement(ast, line, column);
  const prevText = fallbackTextForOps(ops);
  if (prevText === null) return element;
  if (element) {
    if (
      hasOnlyTextOps(ops) &&
      (elementTextMatches(element, prevText) || textCandidateMatches(element, prevText))
    ) {
      return element;
    }
    if (instanceRendersText(ast, element, prevText, hint)) return element;
    // An exact location that names the clicked copy, or whose computed text
    // could read `prevText`, keeps the edit: its planner refuses what it cannot
    // trace, and text spelled out elsewhere must not take the edit.
    if (
      element === findJsxByStart(ast, line, column) &&
      ((hasOnlyTextOps(ops) && hint?.listed && !hint.stale && hasDynamicText(element)) ||
        instanceCouldRenderText(ast, element, prevText, hint))
    ) {
      return element;
    }
  }
  return findUniqueElementByText(ast, prevText) ?? element;
}

export function resolveInstanceHint(
  ast: t.File,
  ref: InstanceRef | undefined,
  revision: string,
): InstanceHint {
  const listed = Array.isArray(ref?.calls);
  const sites = componentCallSites(ast);
  const calls: number[] = [];
  let stale =
    ref?.stale === true || (typeof ref?.revision === 'string' && ref.revision !== revision);
  for (const loc of listed ? (ref?.calls ?? []) : []) {
    const [line, column] = String(loc).split(':').map(Number);
    const call = findJsxByStart(ast, line, column);
    // The source moved under the client if a call site now points elsewhere.
    if (call && sites.has(call)) calls.push(call.start ?? 0);
    else stale = true;
  }
  const ordinal = ref?.ordinal;
  return {
    calls,
    ordinal: Number.isInteger(ordinal) ? ordinal : undefined,
    listed,
    named: listed && (ref?.calls?.length ?? 0) > 0,
    stale,
  };
}

export function buildStyleSplice(
  source: string,
  element: t.JSXElement,
  ops: Array<{ key: string; value: string | null }>,
): Splice[] | { error: string } {
  const opening = element.openingElement;
  const existing = findJsxAttr(opening, 'style');
  type StyleEntry =
    | { kind: 'prop'; key: string; keyText: string; valueText: string }
    | { kind: 'raw'; text: string };
  const entries: StyleEntry[] = [];
  let hasRawEntry = false;

  if (existing) {
    const value = existing.value;
    if (!value || !t.isJSXExpressionContainer(value)) {
      return { error: 'style attribute has unsupported form' };
    }
    const expr = value.expression;
    if (!t.isObjectExpression(expr)) {
      if (typeof expr.start !== 'number' || typeof expr.end !== 'number') {
        return { error: 'style value missing source range' };
      }
      entries.push({ kind: 'raw', text: `...(${source.slice(expr.start, expr.end)})` });
      hasRawEntry = true;
    } else {
      for (const prop of expr.properties) {
        if (t.isObjectProperty(prop) && !prop.computed) {
          let keyName: string | null = null;
          if (t.isIdentifier(prop.key)) keyName = prop.key.name;
          else if (t.isStringLiteral(prop.key)) keyName = prop.key.value;
          if (!keyName) return { error: 'style has unsupported key' };
          const v = prop.value;
          if (
            typeof prop.key.start !== 'number' ||
            typeof prop.key.end !== 'number' ||
            typeof v.start !== 'number' ||
            typeof v.end !== 'number'
          ) {
            return { error: 'style value missing source range' };
          }
          entries.push({
            kind: 'prop',
            key: keyName,
            keyText: source.slice(prop.key.start, prop.key.end),
            valueText: source.slice(v.start, v.end),
          });
        } else {
          if (typeof prop.start !== 'number' || typeof prop.end !== 'number') {
            return { error: 'style value missing source range' };
          }
          entries.push({ kind: 'raw', text: source.slice(prop.start, prop.end) });
          hasRawEntry = true;
        }
      }
    }
  }

  for (const op of ops) {
    const matching = entries.filter(
      (entry): entry is Extract<StyleEntry, { kind: 'prop' }> =>
        entry.kind === 'prop' && entry.key === op.key,
    );
    if (op.value === null) {
      for (const entry of matching) entries.splice(entries.indexOf(entry), 1);
      if (hasRawEntry) {
        entries.push({ kind: 'prop', key: op.key, keyText: op.key, valueText: 'undefined' });
      }
    } else if (matching.length > 0) {
      matching[matching.length - 1].valueText = jsString(op.value);
    } else {
      entries.push({ kind: 'prop', key: op.key, keyText: op.key, valueText: jsString(op.value) });
    }
  }

  if (entries.length === 0) {
    if (!existing) return [];
    let from = existing.start ?? 0;
    if (from > 0 && source[from - 1] === ' ') from -= 1;
    return [{ from, to: existing.end ?? 0, text: '' }];
  }

  const propsText = entries
    .map((entry) => (entry.kind === 'prop' ? `${entry.keyText}: ${entry.valueText}` : entry.text))
    .join(', ');
  const newAttr = `style={{ ${propsText} }}`;

  if (existing) {
    const lastAttr = opening.attributes[opening.attributes.length - 1];
    if (lastAttr && lastAttr !== existing && typeof lastAttr.end === 'number') {
      // The style moves after the attributes that follow it, which stay in
      // place: JSX passed in one of them keeps its offsets for later edits.
      let to = existing.end ?? 0;
      while (source[to] === ' ' || source[to] === '\t') to += 1;
      return [
        { from: existing.start ?? 0, to, text: '' },
        { from: lastAttr.end, to: lastAttr.end, text: ` ${newAttr}` },
      ];
    }
    return [{ from: existing.start ?? 0, to: existing.end ?? 0, text: newAttr }];
  }
  const lastAttr = opening.attributes[opening.attributes.length - 1];
  const at = lastAttr?.end ?? opening.name.end ?? 0;
  return [{ from: at, to: at, text: ` ${newAttr}` }];
}

// JSX text decodes HTML entities, so `&amp;` written there renders as `&`.
const JSX_ENTITY = /&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/i;

function formatJsxText(value: string): string {
  // JSXText can't hold `{}<>` and collapses leading/trailing whitespace,
  // so wrap the value in an expression container when it would lose info.
  if (/[{}<>]/.test(value) || JSX_ENTITY.test(value) || /^\s|\s$/.test(value) || value === '') {
    return `{${jsString(value)}}`;
  }
  return value;
}

type TextCandidate = {
  // Normalized current text the candidate represents — what an
  // unambiguous DOM `textContent` would render here. Used to match
  // against the client-supplied `prevText` when there's more than one.
  current: string;
  splice: (value: string) => Splice;
};

type JsxParent = t.JSXElement | t.JSXFragment;
type TextRangeLeaf = {
  node: t.Node;
  parent: JsxParent;
  current: string;
  raw: string;
  text: (value: string) => string;
  offsets: Array<number | null>;
  // Set on text that lives outside the element (a call-site prop, an array
  // entry): the whole source literal is rewritten instead of a slice of it.
  replace?: (value: string) => Splice;
  // Written between the tags of the call site, so it belongs to one instance.
  local?: boolean;
  // The `{expression}` a traced literal was read through, and whether the
  // literal is a call-site attribute rather than data other code can reach.
  via?: t.JSXExpressionContainer;
  atCall?: boolean;
};
type TextRangeBreak = { node: t.JSXElement; current: '\n'; local?: boolean };
// Rendered text whose source cannot be traced to a literal.
// `mayRead` is the `{expression}` behind it when that may read traced data.
type TextRangeOpaque = { opaque: true; current: string; mayRead?: t.JSXExpressionContainer };
type TextRangePart = TextRangeLeaf | TextRangeBreak | TextRangeOpaque;

function meaningfulChildren(parent: JsxParent): t.Node[] {
  return parent.children.filter((c) => {
    if (t.isJSXText(c)) return c.value.trim() !== '';
    return true;
  });
}

function isOnlyMeaningfulChild(parent: JsxParent, child: t.Node): boolean {
  const meaningful = meaningfulChildren(parent);
  return meaningful.length === 1 && meaningful[0] === child;
}

// Wrap-style splice: rewrite the whole children span of `parent`. Used
// when the candidate is the parent's only meaningful child, so old
// surrounding whitespace nodes don't leak into the new value.
function wrapSplice(parent: JsxParent, text: string): Splice {
  const first = parent.children[0];
  const last = parent.children[parent.children.length - 1];
  return { from: first.start ?? 0, to: last.end ?? 0, text };
}

function splitLinesWithOffsets(value: string): Array<{ text: string; start: number }> {
  const lines: Array<{ text: string; start: number }> = [];
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch !== '\n' && ch !== '\r') continue;
    lines.push({ text: value.slice(start, i), start });
    if (ch === '\r' && value[i + 1] === '\n') i += 1;
    start = i + 1;
  }
  lines.push({ text: value.slice(start), start });
  return lines;
}

function cleanJsxTextWithOffsets(value: string): {
  text: string;
  offsets: Array<number | null>;
} {
  const lines = splitLinesWithOffsets(value);
  let lastNonEmptyLine = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].text.trim()) lastNonEmptyLine = i;
  }

  let text = '';
  const offsets: Array<number | null> = [];
  for (let i = 0; i < lines.length; i++) {
    const chars = Array.from(lines[i].text, (ch, j) => ({
      ch: ch === '\t' ? ' ' : ch,
      offset: lines[i].start + j,
    }));
    let from = 0;
    let to = chars.length;
    if (i !== 0) {
      while (from < to && chars[from].ch === ' ') from += 1;
    }
    if (i !== lines.length - 1) {
      while (to > from && chars[to - 1].ch === ' ') to -= 1;
    }
    if (from >= to) continue;
    for (const item of chars.slice(from, to)) {
      text += item.ch;
      offsets.push(item.offset);
    }
    if (i !== lastNonEmptyLine) {
      text += ' ';
      offsets.push(null);
    }
  }
  return { text, offsets };
}

function isJsxBrElement(node: t.Node): node is t.JSXElement {
  if (!t.isJSXElement(node)) return false;
  const name = node.openingElement.name;
  return t.isJSXIdentifier(name) && name.name.toLowerCase() === 'br';
}

function collectTextCandidates(element: JsxParent, out: TextCandidate[]): void {
  const meaningful = meaningfulChildren(element);
  const isSole = meaningful.length === 1;
  for (const child of meaningful) {
    if (t.isJSXText(child)) {
      const current = child.value.trim();
      if (!current) continue;
      out.push({
        current,
        splice: (v) =>
          isSole
            ? wrapSplice(element, formatJsxText(v))
            : { from: child.start ?? 0, to: child.end ?? 0, text: formatJsxText(v) },
      });
    } else if (t.isJSXExpressionContainer(child)) {
      const expr = child.expression;
      if (t.isStringLiteral(expr) || t.isNumericLiteral(expr)) {
        const current = String(expr.value);
        out.push({
          current,
          splice: (v) =>
            isSole
              ? wrapSplice(element, `{${jsString(v)}}`)
              : { from: child.start ?? 0, to: child.end ?? 0, text: `{${jsString(v)}}` },
        });
      }
    } else if (t.isJSXElement(child) || t.isJSXFragment(child)) {
      collectTextCandidates(child, out);
    }
  }
}

function collectTextRangeParts(element: JsxParent): TextRangePart[] {
  const parts: TextRangePart[] = [];
  collectTextRangePartsRaw(element, parts);
  return normalizeTextRangeParts(parts);
}

function jsxTextLeaf(child: t.JSXText, parent: JsxParent): TextRangeLeaf | null {
  const { text: current, offsets } = cleanJsxTextWithOffsets(child.value);
  if (!current) return null;
  return { node: child, parent, current, raw: child.value, text: formatJsxText, offsets };
}

function literalChildLeaf(
  child: t.JSXExpressionContainer,
  parent: JsxParent,
): TextRangeLeaf | null {
  const expression = child.expression;
  if (!t.isStringLiteral(expression) && !t.isNumericLiteral(expression)) return null;
  const raw = String(expression.value);
  if (!raw) return null;
  return {
    node: child,
    parent,
    current: raw,
    raw,
    text: (value) => `{${jsString(value)}}`,
    offsets: Array.from({ length: raw.length }, (_, i) => i),
  };
}

function collectTextRangePartsRaw(element: JsxParent, out: TextRangePart[]): void {
  for (const child of element.children) {
    if (t.isJSXText(child)) {
      const leaf = jsxTextLeaf(child, element);
      if (leaf) out.push(leaf);
    } else if (t.isJSXExpressionContainer(child)) {
      const leaf = literalChildLeaf(child, element);
      if (leaf) out.push(leaf);
    } else if (isJsxBrElement(child)) {
      out.push({ node: child, current: '\n' });
    } else if (t.isJSXElement(child) || t.isJSXFragment(child)) {
      collectTextRangePartsRaw(child, out);
    }
  }
}

function normalizeTextRangeParts(parts: TextRangePart[]): TextRangePart[] {
  return parts.flatMap((part, index): TextRangePart[] => {
    if (!('raw' in part)) return [part];
    let start = 0;
    let end = part.current.length;
    if (parts[index - 1]?.current === '\n') {
      while (start < end && /\s/.test(part.current[start] ?? '')) start++;
    }
    if (parts[index + 1]?.current === '\n') {
      while (end > start && /\s/.test(part.current[end - 1] ?? '')) end--;
    }
    if (start === 0 && end === part.current.length) return [part];
    if (start >= end) return [];
    return [
      {
        ...part,
        current: part.current.slice(start, end),
        offsets: part.offsets.slice(start, end),
      },
    ];
  });
}

function resetValueForRangeStyle(key: string): string | null {
  if (key === 'fontWeight') return '400';
  if (key === 'fontStyle') return 'normal';
  return null;
}

function styleSpanForText(text: string, key: string, value: string | null): string {
  const styleValue = value ?? resetValueForRangeStyle(key);
  if (styleValue === null) return formatJsxText(text);
  return `<span style={{ ${key}: ${jsString(styleValue)} }}>${formatJsxText(text)}</span>`;
}

function textRangeContent(parts: TextRangePart[]): string {
  return parts.map((part) => part.current).join('');
}

function compactText(value: string): string {
  return value.replace(/\s+/g, '');
}

function textMatchesExpected(current: string, expected: string): boolean {
  return current === expected || compactText(current) === compactText(expected);
}

function formatRichText(value: string, formatText = formatJsxText): string {
  return value
    .split('\n')
    .map((part) => formatText(part))
    .join('<br />');
}

function formatOptionalText(value: string, formatText: (v: string) => string): string {
  return value ? formatText(value) : '';
}

function textLeafSplice(part: TextRangeLeaf, value: string): Splice {
  if (part.replace) return part.replace(value);
  const rawRange = textLeafRawRange(part, 0, part.current.length);
  if (!rawRange) return spliceRange(part.node, part.text(value));
  const { rawStart, rawEnd } = rawRange;
  return {
    from: part.node.start ?? 0,
    to: part.node.end ?? 0,
    text: `${part.raw.slice(0, rawStart)}${formatRichText(value, part.text)}${part.raw.slice(rawEnd)}`,
  };
}

function textLeafRawRange(
  part: TextRangeLeaf,
  start: number,
  end: number,
): { rawStart: number; rawEnd: number } | null {
  if (start >= end) return null;
  let first: number | null = null;
  let last: number | null = null;
  for (let i = start; i < end; i++) {
    const offset = part.offsets[i];
    if (offset === undefined) return null;
    if (offset === null) continue;
    first ??= offset;
    last = offset;
  }
  if (first === null || last === null) return null;
  return { rawStart: first, rawEnd: last + 1 };
}

function buildTextRangeReplaceSplices(
  parts: TextRangePart[],
  start: number,
  end: number,
  value: string,
): Splice[] | { error: string } {
  const splices: Splice[] = [];
  let offset = 0;
  let inserted = false;

  for (const part of parts) {
    const partStart = offset;
    const partEnd = partStart + part.current.length;
    offset = partEnd;

    const overlaps = start < partEnd && end > partStart;
    const insertsHere = start === end && !inserted && start >= partStart && start <= partEnd;
    if (!overlaps && !insertsHere) continue;

    if ('opaque' in part) return { error: COMPUTED_TEXT_ERROR };
    if ('raw' in part) {
      const localStart = Math.max(start, partStart) - partStart;
      const localEnd = overlaps ? Math.min(end, partEnd) - partStart : localStart;
      const nextText = `${part.current.slice(0, localStart)}${inserted ? '' : value}${part.current.slice(localEnd)}`;
      splices.push(textLeafSplice(part, nextText));
    } else if (overlaps) {
      splices.push(spliceRange(part.node, inserted ? '' : formatRichText(value)));
    } else if (insertsHere) {
      const at = start === partStart ? (part.node.start ?? 0) : (part.node.end ?? 0);
      splices.push({ from: at, to: at, text: formatRichText(value) });
    }

    inserted = true;
  }

  if (!inserted && start === end && start === offset) {
    const last = parts[parts.length - 1];
    if (!last) return { error: 'element has no editable text' };
    if ('opaque' in last) return { error: COMPUTED_TEXT_ERROR };
    if ('raw' in last) {
      splices.push(textLeafSplice(last, `${last.current}${value}`));
    } else {
      splices.push({
        from: last.node.end ?? 0,
        to: last.node.end ?? 0,
        text: formatRichText(value),
      });
    }
  }

  return splices;
}

function buildTextContentSplices(
  element: t.JSXElement,
  value: string,
  prevText: string,
): Splice[] | { error: string } {
  const parts = collectTextRangeParts(element);
  const current = textRangeContent(parts);
  if (!textMatchesExpected(current, prevText)) {
    return { error: 'no text candidate matches the current value' };
  }
  const diff = textDiff(current, value);
  if (diff.start === diff.end && diff.value === '') return [];
  return buildTextRangeReplaceSplices(parts, diff.start, diff.end, diff.value);
}

function buildTextRangeStyleSplices(
  ast: t.File,
  source: string,
  element: t.JSXElement,
  start: number,
  end: number,
  op: { key: string; value: string | null },
  prevText?: string,
  hint?: InstanceHint,
): Splice[] | { error: string } | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    return { error: 'invalid text range' };
  }

  const parts = collectTextRangeParts(element);
  const renderedText = textRangeContent(parts);
  const current = prevText ?? renderedText;
  if (!current) return { error: 'element has no editable text' };
  if (end > current.length) return { error: 'text range is out of bounds' };
  if (prevText !== undefined && renderedText !== prevText) {
    if (textCandidateMatches(element, prevText)) return buildStyleSplice(source, element, [op]);
    if (instanceRendersText(ast, element, prevText, hint)) {
      // Only the whole element can be styled when its text comes from elsewhere.
      if (prevText.slice(0, start).trim() || prevText.slice(end).trim()) {
        return { error: PARTIAL_STYLE_ERROR };
      }
      return buildStyleSplice(source, element, [op]);
    }
    return { error: 'no text candidate matches the current value' };
  }

  const splices: Splice[] = [];
  let leafStart = 0;
  for (const leaf of parts) {
    const leafEnd = leafStart + leaf.current.length;
    if (!('raw' in leaf)) {
      leafStart = leafEnd;
      continue;
    }
    const selectedStart = Math.max(start, leafStart);
    const selectedEnd = Math.min(end, leafEnd);
    if (selectedStart >= selectedEnd) {
      leafStart = leafEnd;
      continue;
    }

    if (
      selectedStart === leafStart &&
      selectedEnd === leafEnd &&
      t.isJSXElement(leaf.parent) &&
      leaf.parent !== element &&
      isOnlyMeaningfulChild(leaf.parent, leaf.node)
    ) {
      const result = buildStyleSplice(source, leaf.parent, [op]);
      if ('error' in result) return result;
      splices.push(...result);
      leafStart = leafEnd;
      continue;
    }

    const localStart = selectedStart - leafStart;
    const localEnd = selectedEnd - leafStart;
    const rawRange = textLeafRawRange(leaf, localStart, localEnd);
    if (!rawRange) return { error: 'text range source mismatch' };
    const raw = leaf.raw;
    const { rawStart, rawEnd } = rawRange;
    const before = raw.slice(0, rawStart);
    const selected = leaf.current.slice(localStart, localEnd);
    const after = raw.slice(rawEnd);
    const beforeText = t.isJSXText(leaf.node) ? before : formatOptionalText(before, leaf.text);
    const afterText = t.isJSXText(leaf.node) ? after : formatOptionalText(after, leaf.text);
    splices.push(
      spliceRange(
        leaf.node,
        `${beforeText}${styleSpanForText(selected, op.key, op.value)}${afterText}`,
      ),
    );
    leafStart = leafEnd;
  }

  return splices.length > 0 ? splices : null;
}

const COMPUTED_TEXT_ERROR = 'this text is computed in code and cannot be edited here';
const SHARED_TEXT_ERROR = 'this edit would change text shared by every copy of the component';
const REPEATED_TEXT_ERROR =
  'this text appears more than once in the element; every copy must change the same way';
const UNLISTED_ROWS_ERROR =
  'this list is partly built in code, so its rows cannot be told apart here';
const PARTIAL_STYLE_ERROR =
  'part of this text comes from a prop or data; style the whole element instead';
const MAX_INSTANCE_TEXTS = 512;

type InstanceText = { parts: TextRangePart[]; trail: Trail };
type SlotResolver = ReturnType<typeof createSlotResolver>['resolveSlot'];
// `local` is set inside call-site children; `calls` are the call sites whose
// children are being expanded, so a component that renders itself stops.
type Expansion = { local: boolean; calls: ReadonlySet<t.JSXElement>; onTruncate: () => void };

function isComponentElement(node: t.Node): node is t.JSXElement {
  if (!t.isJSXElement(node)) return false;
  const name = node.openingElement.name;
  return !t.isJSXIdentifier(name) || /^[A-Z]/.test(name.name);
}

// A component without children renders text this element's JSX does not spell out.
function rendersUntracedText(node: t.JSXElement): boolean {
  return isComponentElement(node) && meaningfulChildren(node).length === 0;
}

function hasDynamicText(element: JsxParent): boolean {
  return element.children.some((child) => {
    if (t.isJSXExpressionContainer(child)) {
      const expression = child.expression;
      return (
        !t.isJSXEmptyExpression(expression) &&
        !t.isStringLiteral(expression) &&
        !t.isNumericLiteral(expression)
      );
    }
    if (t.isJSXFragment(child)) return hasDynamicText(child);
    if (!t.isJSXElement(child) || isJsxBrElement(child)) return false;
    return rendersUntracedText(child) || hasDynamicText(child);
  });
}

function isCanonicalNumber(value: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(value) && String(Number(value)) === value;
}

function slotLeaf(
  value: Extract<SlotValue, { kind: 'literal' }>,
  parent: JsxParent,
  via: t.JSXExpressionContainer,
): TextRangeLeaf {
  const { node, holder } = value;
  const number = numberValue(node);
  const raw = t.isTemplateLiteral(node)
    ? (node.quasis[0]?.value.cooked ?? '')
    : t.isStringLiteral(node)
      ? node.value
      : String(number);
  const keepsNumber = (next: string) => number !== null && isCanonicalNumber(next);
  return {
    node: holder ?? node,
    parent,
    current: raw,
    raw,
    text: (next) => next,
    offsets: Array.from({ length: raw.length }, (_, i) => i),
    via,
    atCall: !!holder,
    replace: (next) => {
      if (holder) {
        return spliceRange(holder, keepsNumber(next) ? `{${next}}` : formatJsxAttrValue(next));
      }
      return spliceRange(node, keepsNumber(next) ? next : jsString(next));
    },
  };
}

// One entry per instance the element can render as: the parts in reading
// order, with every `{expression}` traced to the literal that instance shows.
function expandInstanceTexts(
  resolve: SlotResolver,
  parent: JsxParent,
  trail: Trail,
  expansion: Expansion,
): InstanceText[] {
  let texts: InstanceText[] = [{ parts: [], trail }];
  const append = (expand: (trail: Trail) => InstanceText[]) => {
    texts = texts.flatMap((text) =>
      expand(text.trail).map((next) => ({
        parts: [...text.parts, ...next.parts],
        trail: next.trail,
      })),
    );
    if (texts.length > MAX_INSTANCE_TEXTS) {
      texts = texts.slice(0, MAX_INSTANCE_TEXTS);
      expansion.onTruncate();
    }
  };
  const appendPart = (part: TextRangePart | null) => {
    if (part) append((next) => [{ parts: [part], trail: next }]);
  };
  const owned = <T extends TextRangeLeaf | TextRangeBreak>(part: T | null): T | null =>
    part && expansion.local ? { ...part, local: true } : part;
  for (const child of parent.children) {
    if (t.isJSXText(child)) {
      appendPart(owned(jsxTextLeaf(child, parent)));
    } else if (t.isJSXExpressionContainer(child)) {
      const expression = child.expression;
      if (t.isJSXEmptyExpression(expression)) continue;
      if (t.isStringLiteral(expression) || t.isNumericLiteral(expression)) {
        appendPart(owned(literalChildLeaf(child, parent)));
        continue;
      }
      append((current) =>
        resolve(expression, current).flatMap(({ value, trail: next }): InstanceText[] => {
          if (value.kind === 'literal') {
            return [{ parts: [slotLeaf(value, parent, child)], trail: next }];
          }
          if (value.kind === 'children' && !expansion.calls.has(value.call)) {
            return expandInstanceTexts(resolve, value.call, next, {
              ...expansion,
              local: true,
              calls: new Set([...expansion.calls, value.call]),
            });
          }
          const mayRead = value.kind === 'unknown' && value.mayRead ? child : undefined;
          return [{ parts: [{ opaque: true, current: '', mayRead }], trail: next }];
        }),
      );
    } else if (isJsxBrElement(child)) {
      appendPart(owned({ node: child, current: '\n' }));
    } else if (t.isJSXElement(child) && rendersUntracedText(child)) {
      appendPart({ opaque: true, current: '' });
    } else if (t.isJSXElement(child) || t.isJSXFragment(child)) {
      append((current) => expandInstanceTexts(resolve, child, current, expansion));
    }
  }
  return texts;
}

function traceInstanceTexts(ast: t.File, element: t.JSXElement, hint: InstanceHint | undefined) {
  const { resolveSlot, positionNamesSource, listsEveryRow, visited } = createSlotResolver(
    ast,
    hint,
  );
  let truncated = false;
  const expansion: Expansion = {
    local: false,
    calls: new Set(),
    onTruncate: () => {
      truncated = true;
    },
  };
  const texts = expandInstanceTexts(resolveSlot, element, new Map(), expansion).map(
    (text): InstanceText => ({ parts: normalizeTextRangeParts(text.parts), trail: text.trail }),
  );
  return {
    texts,
    visited,
    // Whether every copy that can be on screen is in `texts`.
    listsEveryCopy: (trail: Trail) => !truncated && listsEveryRow(trail),
    positionNamesSource: () =>
      !truncated &&
      positionNamesSource(
        element,
        texts.map((text) => text.trail),
      ),
  };
}

function instanceTexts(
  ast: t.File,
  element: t.JSXElement,
  hint: InstanceHint | undefined,
): InstanceText[] {
  return traceInstanceTexts(ast, element, hint).texts;
}

function hasEditableText(parts: TextRangePart[]): boolean {
  return parts.some((part) => 'raw' in part);
}

function isSlot(part: TextRangePart): part is TextRangeLeaf & { replace: (v: string) => Splice } {
  return 'raw' in part && !!part.replace;
}

// Text one rendered instance owns: a traced prop or array entry, or anything
// written between the tags of its call site.
function belongsToInstance(part: TextRangePart): boolean {
  if ('opaque' in part) return false;
  return isSlot(part) || !!part.local;
}

// Splits `text` into the fixed pieces in order and the captures (`null`)
// between them, each capture as short as the rest allows, or as long. A table
// of which suffixes the remaining pieces can still match keeps the work at
// pieces × text length, however many captures there are.
function fitCaptures(pieces: Array<string | null>, text: string, longest: boolean) {
  const n = text.length;
  const fits = Array.from({ length: pieces.length + 1 }, () => new Uint8Array(n + 1));
  fits[pieces.length][n] = 1;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    for (let pos = n; pos >= 0; pos--) {
      if (piece === null) fits[i][pos] = fits[i + 1][pos] || (pos < n ? fits[i][pos + 1] : 0);
      else if (text.startsWith(piece, pos)) fits[i][pos] = fits[i + 1][pos + piece.length];
    }
  }
  if (!fits[0][0]) return null;
  const captures: string[] = [];
  let pos = 0;
  for (const [i, piece] of pieces.entries()) {
    if (piece !== null) {
      pos += piece.length;
      continue;
    }
    let end = longest ? n : pos;
    while (!fits[i + 1][end]) end += longest ? -1 : 1;
    captures.push(text.slice(pos, end));
    pos = end;
  }
  return captures;
}

// Every way the instance can have produced `expected` exactly, with each
// opaque part filled with the text it rendered. Computed text beside fixed
// text can line up in more than one way (`{a()}X{b()}` showing `XXY`); the
// leftmost and rightmost fits bracket them all.
function alignInstanceText(parts: TextRangePart[], expected: string): TextRangePart[][] {
  if (!parts.some((part) => 'opaque' in part)) {
    return textMatchesExpected(textRangeContent(parts), expected) ? [parts] : [];
  }
  const pieces = parts.map((part) => ('opaque' in part ? null : part.current));
  const fill = (captures: string[] | null): TextRangePart[] | null => {
    if (!captures) return null;
    let index = 0;
    return parts.map((part) => ('opaque' in part ? { ...part, current: captures[index++] } : part));
  };
  const leftmost = fill(fitCaptures(pieces, expected, false));
  const rightmost = fill(fitCaptures(pieces, expected, true));
  if (!leftmost || !rightmost) return [];
  const sameFit = leftmost.every((part, index) => part.current === rightmost[index].current);
  return sameFit ? [leftmost] : [leftmost, rightmost];
}

function instanceRendersText(
  ast: t.File,
  element: t.JSXElement,
  expected: string,
  hint: InstanceHint | undefined,
): boolean {
  if (!hasDynamicText(element)) return false;
  return instanceTexts(ast, element, hint).some(
    ({ parts }) => hasEditableText(parts) && alignInstanceText(parts, expected).length > 0,
  );
}

function instanceCouldRenderText(
  ast: t.File,
  element: t.JSXElement,
  expected: string,
  hint: InstanceHint | undefined,
): boolean {
  if (!hasDynamicText(element)) return false;
  return instanceTexts(ast, element, hint).some(
    ({ parts }) => alignInstanceText(parts, expected).length > 0,
  );
}

// When an edit crosses from fixed text into an instance's own text, the fixed
// text still pins down what each of the instance's parts became. A literal
// shown more than once has to come out the same everywhere it appears.
function matchInstanceTemplate(parts: TextRangePart[], value: string): Splice[] | null {
  const editable = (part: TextRangePart): part is TextRangeLeaf =>
    'raw' in part && belongsToInstance(part);
  const captures = fitCaptures(
    parts.map((part) => (editable(part) ? null : part.current)),
    value,
    false,
  );
  if (!captures) return null;
  const written = new Map<t.Node, string>();
  const splices: Splice[] = [];
  let group = 0;
  for (const part of parts) {
    if (!editable(part)) continue;
    const next = captures[group++];
    const earlier = written.get(part.node);
    if (earlier !== undefined) {
      if (earlier !== next) return null;
      continue;
    }
    written.set(part.node, next);
    if (next !== part.current) splices.push(textLeafSplice(part, next));
  }
  return splices;
}

// Rewrites only the changed characters of a JSX text node, so the whitespace
// that separates it from its neighbours stays as written.
function jsxTextSplice(
  leaf: TextRangeLeaf,
  from: number,
  to: number,
  inserted: string,
  expected: string,
): Splice | null {
  if (!t.isJSXText(leaf.node) || /[{}<>\n\r]/.test(inserted)) return null;
  const offsetAt = (index: number) => leaf.offsets[index] ?? null;
  const prior = from > 0 ? offsetAt(from - 1) : null;
  const start = offsetAt(from) ?? (prior === null ? null : prior + 1);
  const last = to > from ? offsetAt(to - 1) : null;
  const end = to > from ? (last === null ? null : last + 1) : start;
  if (start === null || end === null) return null;
  const raw = `${leaf.raw.slice(0, start)}${inserted}${leaf.raw.slice(end)}`;
  if (JSX_ENTITY.test(raw) || cleanJsxTextWithOffsets(raw).text !== expected) return null;
  return spliceRange(leaf.node, raw);
}

function planInstanceTextEdit(parts: TextRangePart[], value: string): Splice[] | { error: string } {
  const diff = textDiff(textRangeContent(parts), value);
  if (diff.start === diff.end && diff.value === '') return [];

  let offset = 0;
  const spans = parts.map((part) => {
    const start = offset;
    offset += part.current.length;
    return { part, start, end: offset };
  });
  type Span = (typeof spans)[number];
  const shown = new Map<t.Node, number>();
  for (const part of parts) {
    if (!('opaque' in part)) shown.set(part.node, (shown.get(part.node) ?? 0) + 1);
  }
  const repeats = (span: Span) => !('opaque' in span.part) && (shown.get(span.part.node) ?? 0) > 1;
  const rewrite = (span: Span) => {
    if (repeats(span)) {
      return matchInstanceTemplate(parts, value) ?? { error: REPEATED_TEXT_ERROR };
    }
    const leaf = span.part as TextRangeLeaf;
    const from = Math.max(diff.start, span.start) - span.start;
    const to = Math.max(Math.min(diff.end, span.end) - span.start, from);
    const next = `${leaf.current.slice(0, from)}${diff.value}${leaf.current.slice(to)}`;
    return [jsxTextSplice(leaf, from, to, diff.value, next) ?? textLeafSplice(leaf, next)];
  };

  if (diff.start === diff.end) {
    // Typing on the seam between fixed text and an instance's text belongs to the instance.
    const seam = spans.filter((span) => span.start <= diff.start && diff.start <= span.end);
    const target =
      seam.find((span) => 'raw' in span.part && belongsToInstance(span.part)) ??
      seam.find((span) => 'raw' in span.part);
    if (target) return rewrite(target);
  } else {
    const touched = spans.filter((span) => span.start < diff.end && span.end > diff.start);
    if (touched.some((span) => 'opaque' in span.part)) return { error: COMPUTED_TEXT_ERROR };
    if (touched.length === 1 && 'raw' in touched[0].part) return rewrite(touched[0]);
    if (touched.some(repeats)) {
      return matchInstanceTemplate(parts, value) ?? { error: REPEATED_TEXT_ERROR };
    }
    const own = touched.filter((span) => belongsToInstance(span.part));
    if (own.length > 0 && own.length < touched.length) {
      return matchInstanceTemplate(parts, value) ?? { error: SHARED_TEXT_ERROR };
    }
  }
  return buildTextRangeReplaceSplices(parts, diff.start, diff.end, diff.value);
}

function sourceNode(part: TextRangePart): t.Node | null {
  return 'opaque' in part ? null : part.node;
}

// Source literals more than one rendered instance reads its text from, such as
// `{...data}` spread into two calls. Rewriting one would change every reader.
// `untraced` holds the expressions some instance could not trace: that copy
// may read the same data a traced copy does.
function slotReaders(ast: t.File, element: t.JSXElement) {
  const readers = new Map<t.Node | null, number>();
  const untraced = new Set<t.Node>();
  const { texts, visited } = traceInstanceTexts(ast, element, undefined);
  for (const { parts } of texts) {
    for (const part of parts) {
      if ('opaque' in part && part.mayRead) untraced.add(part.mayRead);
    }
    for (const node of new Set(parts.filter(belongsToInstance).map(sourceNode))) {
      readers.set(node, (readers.get(node) ?? 0) + 1);
    }
  }
  const shared = new Set<string>();
  for (const [node, count] of readers) {
    if (node && count > 1) shared.add(`${node.start}:${node.end}`);
  }
  return { shared, untraced, visited };
}

export const STALE_INSTANCE_ERROR =
  'the slide changed since this text was selected; select it again';

// Text inside a component call is refused up front, before a moved location
// can fall back to matching text elsewhere. Plain text outside one is still
// found by its old text, so a source change alone does not lose the edit.
export function staleTextEdit(hint: InstanceHint | undefined, ops: EditOp[]): boolean {
  return (
    !!hint?.stale &&
    !!hint.named &&
    ops.some((op) => op.kind === 'set-text' || op.kind === 'set-text-range-style')
  );
}

function buildInstanceTextSplices(
  ast: t.File,
  element: t.JSXElement,
  value: string,
  prevText: string | undefined,
  hint: InstanceHint | undefined,
): Splice[] | { error: string } {
  if (hint?.stale || (hint?.listed && !callsNameComponent(ast, element, hint.calls))) {
    return { error: STALE_INSTANCE_ERROR };
  }
  // Instances without editable text stay in the list: `hint.ordinal` counts them.
  const { texts, positionNamesSource, listsEveryCopy } = traceInstanceTexts(ast, element, hint);
  const editable = texts.filter(({ parts }) => hasEditableText(parts));
  if (editable.length === 0) return { error: 'element has no editable text' };
  if (prevText === undefined) {
    if (editable.length > 1 || editable[0].parts.some((part) => 'opaque' in part)) {
      return { error: 'element has multiple text candidates; missing prevText' };
    }
  }

  type Plan = { index: number; result: Splice[] | { error: string }; signature: string };
  const plans: Plan[] = [];
  for (const [index, { parts }] of texts.entries()) {
    if (!hasEditableText(parts)) continue;
    const fits = prevText === undefined ? [parts] : alignInstanceText(parts, prevText);
    if (fits.length === 0) continue;
    const results = fits.map((fit) => planInstanceTextEdit(fit, value));
    const signatures = new Set(results.map((result) => JSON.stringify(result)));
    // The fits disagree about which characters are computed.
    const result = signatures.size === 1 ? results[0] : { error: COMPUTED_TEXT_ERROR };
    plans.push({ index, result, signature: JSON.stringify(result) });
  }

  let chosen: Plan | undefined;
  // A position among rendered copies names its source only when no copy can
  // be skipped, repeated or reordered on the way to the screen.
  if (hint?.ordinal !== undefined && positionNamesSource()) {
    const selected = texts[hint.ordinal];
    const shows = (parts: TextRangePart[]) =>
      prevText === undefined || alignInstanceText(parts, prevText).length > 0;
    if (!selected || !shows(selected.parts)) return { error: STALE_INSTANCE_ERROR };
    chosen = plans.find((plan) => plan.index === hint.ordinal);
    // The selected copy is computed; an identical editable copy is not it.
    if (!chosen) return { error: COMPUTED_TEXT_ERROR };
  } else {
    if (plans.length === 0) return { error: 'no text candidate matches the current value' };
    // A copy made only of computed text may be the one on screen.
    const computedRival = texts.some(
      ({ parts }) =>
        !hasEditableText(parts) &&
        (prevText === undefined || alignInstanceText(parts, prevText).length > 0),
    );
    if (computedRival || new Set(plans.map((plan) => plan.signature)).size > 1) {
      return { error: 'multiple text candidates share the same value; cannot disambiguate' };
    }
    chosen = plans[0];
  }
  if ('error' in chosen.result) return chosen.result;

  // Text the plan writes that should belong to the edited copy alone.
  const splices = chosen.result;
  const { parts, trail } = texts[chosen.index];
  const own = parts.flatMap((part) => {
    if ('opaque' in part || !belongsToInstance(part)) return [];
    const { start, end } = part.node;
    const touched = splices.some(
      (splice) => splice.from <= (end ?? 0) && splice.to >= (start ?? 0),
    );
    return touched ? [part] : [];
  });
  if (own.length === 0) return splices;
  if (!listsEveryCopy(trail)) return { error: UNLISTED_ROWS_ERROR };
  if (!readByOneCopy(ast, element, trail)) return { error: SHARED_TEXT_ERROR };
  const { shared, untraced, visited } = slotReaders(ast, element);
  for (const part of own) {
    const { node } = part;
    if (shared.has(`${node.start}:${node.end}`)) return { error: SHARED_TEXT_ERROR };
    if ('via' in part && part.via && !part.atCall) {
      if (untraced.has(part.via) || !readOnlyThrough(ast, node, visited)) {
        return { error: SHARED_TEXT_ERROR };
      }
    }
    if (!readByOneCopy(ast, node)) return { error: SHARED_TEXT_ERROR };
  }
  return splices;
}

function textCandidateMatches(element: t.JSXElement, prevText: string): boolean {
  const candidates: TextCandidate[] = [];
  collectTextCandidates(element, candidates);
  const expected = prevText.trim();
  return candidates.some((candidate) => candidate.current === expected);
}

function buildTextSplice(
  element: t.JSXElement,
  value: string,
  prevText?: string,
): Splice | { error: string } {
  const candidates: TextCandidate[] = [];
  collectTextCandidates(element, candidates);
  if (candidates.length === 0) {
    return { error: 'element has no editable text' };
  }
  if (candidates.length === 1) {
    return candidates[0].splice(value);
  }
  if (prevText === undefined) {
    return { error: 'element has multiple text candidates; missing prevText' };
  }
  // Trim: JSX collapses surrounding whitespace at render time, so the
  // DOM `prevText` won't have leading/trailing space the source might.
  const norm = prevText.trim();
  const matches = candidates.filter((c) => c.current === norm);
  if (matches.length === 0) {
    return { error: 'no text candidate matches the current value' };
  }
  if (matches.length > 1) {
    return { error: 'multiple text candidates share the same value; cannot disambiguate' };
  }
  return matches[0].splice(value);
}

type AssetEditPlan = {
  importSplice: Splice | null;
  attrSplice: Splice;
};

export function planAssetImport(
  ast: t.File,
  assetPath: string,
): { identifier: string; importSplice: Splice | null } {
  const imports = findImports(ast);
  for (const imp of imports) {
    if (imp.source === assetPath && imp.defaultIdent) {
      return { identifier: imp.defaultIdent, importSplice: null };
    }
  }
  const filename = assetPath.slice(assetPath.lastIndexOf('/') + 1);
  const identifier = safeAssetIdentifier(filename, collectTopLevelIdentifiers(ast));
  const importStmt = `import ${identifier} from '${assetPath.replace(/'/g, "\\'")}';\n`;
  const last = imports[imports.length - 1];
  const insertAt = last ? (last.node.end ?? 0) : 0;
  const prefix = last ? '\n' : '';
  return { identifier, importSplice: { from: insertAt, to: insertAt, text: prefix + importStmt } };
}

function planAssetAttr(
  ast: t.File,
  element: t.JSXElement,
  attr: string,
  assetPath: string,
): AssetEditPlan | { error: string } {
  if (!attr || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(attr)) return { error: 'invalid attribute name' };
  if (!assetPath.startsWith('./assets/') && !assetPath.startsWith('@assets/')) {
    return { error: 'asset path must start with ./assets/ or @assets/' };
  }

  const { identifier, importSplice } = planAssetImport(ast, assetPath);
  const opening = element.openingElement;
  const newAttr = `${attr}={${identifier}}`;
  const existing = findJsxAttr(opening, attr);
  const attrSplice: Splice = existing
    ? { from: existing.start ?? 0, to: existing.end ?? 0, text: newAttr }
    : { from: opening.name.end ?? 0, to: opening.name.end ?? 0, text: ` ${newAttr}` };
  return { importSplice, attrSplice };
}

type PlaceholderEditPlan = {
  importSplice: Splice | null;
  elementSplice: Splice;
};

function planReplacePlaceholder(
  ast: t.File,
  element: t.JSXElement,
  assetPath: string,
): PlaceholderEditPlan | { error: string } {
  const opening = element.openingElement;
  if (!t.isJSXIdentifier(opening.name) || opening.name.name !== 'ImagePlaceholder') {
    return { error: 'not a placeholder' };
  }
  if (!assetPath.startsWith('./assets/') && !assetPath.startsWith('@assets/')) {
    return { error: 'asset path must start with ./assets/ or @assets/' };
  }

  const hint = readJsxStringAttr(opening, 'hint') ?? '';
  const width = readJsxNumberAttr(opening, 'width');
  const height = readJsxNumberAttr(opening, 'height');

  const { identifier, importSplice } = planAssetImport(ast, assetPath);

  const styleParts: string[] = [];
  if (width != null) styleParts.push(`width: ${width}`);
  else if (height != null) styleParts.push(`width: '100%'`);
  if (height != null) styleParts.push(`height: ${height}`);
  else if (width != null) styleParts.push(`height: '100%'`);
  styleParts.push(`objectFit: 'cover'`);
  styleParts.push(`objectPosition: '50% 50%'`);
  const replacement =
    `<img src={${identifier}} alt=${jsString(hint)} ` + `style={{ ${styleParts.join(', ')} }} />`;

  return { importSplice, elementSplice: spliceRange(element, replacement) };
}

export function isJsxChild(ast: t.File, element: t.JSXElement): boolean {
  let found = false;
  walkJsx(ast, (n) => {
    if ((t.isJSXElement(n) || t.isJSXFragment(n)) && n.children.includes(element)) {
      found = true;
      return 'stop';
    }
  });
  return found;
}

// Smallest enclosing `arr.map((p) => …)` callback (or `.flatMap`) that
// covers `target`. Returns the callback fn plus the array argument node.
export function findEnclosingMapCallback(
  ast: t.Node,
  target: t.Node,
): { fn: t.ArrowFunctionExpression | t.FunctionExpression; arrayArg: t.Expression } | null {
  type Best = {
    fn: t.ArrowFunctionExpression | t.FunctionExpression;
    arrayArg: t.Expression;
    size: number;
  };
  let best: Best | null = null;
  const targetStart = target.start ?? 0;
  const targetEnd = target.end ?? 0;
  walkAll(ast, (node) => {
    if (!t.isCallExpression(node)) return;
    const callee = node.callee;
    if (!t.isMemberExpression(callee) || callee.computed) return;
    if (!t.isIdentifier(callee.property)) return;
    if (callee.property.name !== 'map' && callee.property.name !== 'flatMap') return;
    const fn = node.arguments[0];
    if (!fn || (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn))) return;
    const fnStart = fn.start ?? 0;
    const fnEnd = fn.end ?? 0;
    if (fnStart > targetStart || fnEnd < targetEnd) return;
    if (!t.isExpression(callee.object)) return;
    const size = fnEnd - fnStart;
    if (!best || size < best.size) best = { fn, arrayArg: callee.object, size };
  });
  if (!best) return null;
  const found: Best = best;
  return { fn: found.fn, arrayArg: found.arrayArg };
}

// Outside a JSX parent (`return`, `&&`, ternary, array) the element is an
// expression, so it becomes `null` instead of leaving a hole.
function planRemoveElement(ast: t.File, source: string, element: t.JSXElement): Splice {
  if (!isJsxChild(ast, element)) return spliceRange(element, 'null');
  const start = element.start ?? 0;
  const end = element.end ?? 0;
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const newline = source.indexOf('\n', end);
  const lineEnd = newline === -1 ? source.length : newline;
  if (source.slice(lineStart, start).trim() || source.slice(end, lineEnd).trim()) {
    return { from: start, to: end, text: '' };
  }
  return { from: lineStart, to: newline === -1 ? lineEnd : newline + 1, text: '' };
}

export function applyEdit(
  source: string,
  line: number,
  column: number,
  ops: EditOp[],
  instance?: InstanceRef,
): ApplyEditResult {
  const ast = instance ? parseSource(source) : null;
  const hint = ast ? resolveInstanceHint(ast, instance, sourceRevision(source)) : undefined;
  const plan = planEdit(source, line, column, ops, false, hint);
  if (!plan.ok) return plan;
  return plan.splices.length ? applySplices(source, plan.splices) : { ok: true, source };
}

export function planEdit(
  source: string,
  line: number,
  column: number,
  ops: EditOp[],
  exactLocation = false,
  hint?: InstanceHint,
): { ok: true; splices: Splice[] } | { ok: false; status: number; error: string } {
  if (ops.length === 0) return { ok: true, splices: [] };
  if (staleTextEdit(hint, ops)) {
    return { ok: false, status: 422, error: STALE_INSTANCE_ERROR };
  }

  const ast = parseSource(source);
  if (!ast) return { ok: false, status: 422, error: 'could not parse source' };
  const element = exactLocation
    ? findJsxByStart(ast, line, column)
    : findElementForEdit(ast, line, column, ops, hint);
  if (!element) return { ok: false, status: 422, error: 'no JSX element at location' };

  if (ops.some((op) => op.kind === 'remove-element')) {
    return { ok: true, splices: [planRemoveElement(ast, source, element)] };
  }

  const splices: Splice[] = [];

  const styleOps = ops.flatMap((op) =>
    op.kind === 'set-style' ? [{ key: op.key, value: op.value }] : [],
  );
  if (styleOps.length > 0) {
    const result = buildStyleSplice(source, element, styleOps);
    if ('error' in result) return { ok: false, status: 422, error: result.error };
    splices.push(...result);
  }

  for (const op of ops) {
    if (op.kind !== 'set-text-range-style') continue;
    const result = buildTextRangeStyleSplices(
      ast,
      source,
      element,
      op.start,
      op.end,
      { key: op.key, value: op.value },
      op.prevText,
      hint,
    );
    if (result && 'error' in result) return { ok: false, status: 422, error: result.error };
    if (result) splices.push(...result);
  }

  for (const op of ops) {
    if (op.kind !== 'set-text') continue;
    if (hasDynamicText(element)) {
      const result = buildInstanceTextSplices(ast, element, op.value, op.prevText, hint);
      if ('error' in result) return { ok: false, status: 422, error: result.error };
      splices.push(...result);
      continue;
    }
    if (op.prevText !== undefined && (op.value.includes('\n') || op.prevText.includes('\n'))) {
      const richResult = buildTextContentSplices(element, op.value, op.prevText);
      if (!('error' in richResult)) {
        splices.push(...richResult);
        continue;
      }
    }
    const result = buildTextSplice(element, op.value, op.prevText);
    if ('error' in result) {
      if (op.prevText === undefined) return { ok: false, status: 422, error: result.error };
      const richResult = buildTextContentSplices(element, op.value, op.prevText);
      if ('error' in richResult) return { ok: false, status: 422, error: result.error };
      splices.push(...richResult);
    } else {
      splices.push(result);
    }
  }

  const assetOps = ops.flatMap((op) => (op.kind === 'set-attr-asset' ? [op] : []));
  const placeholderOps = ops.flatMap((op) =>
    op.kind === 'replace-placeholder-with-image' ? [op] : [],
  );
  if (assetOps.length > 0 || placeholderOps.length > 0) {
    const importSplices: Splice[] = [];
    for (const op of assetOps) {
      const plan = planAssetAttr(ast, element, op.attr, op.assetPath);
      if ('error' in plan) return { ok: false, status: 422, error: plan.error };
      splices.push(plan.attrSplice);
      if (plan.importSplice) importSplices.push(plan.importSplice);
    }
    for (const op of placeholderOps) {
      const plan = planReplacePlaceholder(ast, element, op.assetPath);
      if ('error' in plan) return { ok: false, status: 422, error: plan.error };
      splices.push(plan.elementSplice);
      if (plan.importSplice) importSplices.push(plan.importSplice);
    }
    // Multiple new imports for the same edit must not overlap, but they
    // all anchor to the same offset (end of last existing import). When
    // applied in reverse-`from` order they would land at the same point,
    // so concat their text into a single splice to keep ordering stable.
    if (importSplices.length > 0) {
      const from = importSplices[0].from;
      const to = importSplices[0].to;
      const text = importSplices.map((s) => s.text).join('');
      splices.push({ from, to, text });
    }
  }

  return { ok: true, splices };
}
