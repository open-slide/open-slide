import { parseSource } from './babel-walk.ts';
import {
  applySplices,
  type EditOp,
  findElementForEdit,
  findJsxByStart,
  type InstanceHint,
  type InstanceRef,
  planEdit,
  resolveInstanceHint,
  type Splice,
  STALE_INSTANCE_ERROR,
  staleTextEdit,
} from './edit-ops.ts';
import { sourceRevision } from './source-revision.ts';
import { isStructureOp, pageRootOffset, planStructure, type StructureOp } from './structure-ops.ts';

export type BatchEdit = {
  line?: number;
  column?: number;
  // Addresses the page's root JSX instead of a location; `insert-element` only.
  page?: number;
  ops?: Array<EditOp | StructureOp>;
  dependsOn?: number;
  instance?: InstanceRef;
};
export type BatchEditResult = {
  ok: boolean;
  error?: string;
  created?: { line: number; column: number };
  jsx?: string;
};

type TrackedEdit = {
  offset: number | null;
  ops: Array<EditOp | StructureOp>;
  dependsOn?: number;
  error?: string;
  hint?: InstanceHint;
};

function rebaseOffset(offset: number, splices: Splice[], target: number): number | null {
  let shift = 0;
  for (const splice of splices) {
    if (offset < splice.from) break;
    if (offset >= splice.to) {
      shift += splice.text.length - (splice.to - splice.from);
    } else if (offset === splice.from && offset === target) {
      return offset + shift;
    } else {
      return null;
    }
  }
  return offset + shift;
}

function validStructureOp(edit: BatchEdit, op: StructureOp): boolean {
  if (edit.ops?.length !== 1) return false;
  if (op.kind === 'insert-element') return typeof op.jsx === 'string';
  if (edit.page !== undefined) return false;
  if (op.kind === 'copy-element') return true;
  if (op.jsx !== undefined && typeof op.jsx !== 'string') return false;
  return (
    op.style === undefined ||
    (typeof op.style === 'object' &&
      op.style !== null &&
      Object.entries(op.style).every(
        ([key, value]) => /^[A-Za-z][A-Za-z0-9]*$/.test(key) && typeof value === 'string',
      ))
  );
}

function locationOf(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, offset);
  return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') - 1 };
}

export function applyEditBatch(
  source: string,
  edits: BatchEdit[],
): {
  source: string;
  results: BatchEditResult[];
  // The source as it stood before the first element was duplicated or
  // inserted, so that step alone can be undone.
  structureBase?: string;
} {
  const ast = parseSource(source);
  // Every hint is checked against the source as the batch found it, before
  // any edit of this batch moved it on.
  const revision = sourceRevision(source);
  const targets = new Map<number, number>();
  const textTargets = new Map<string, number>();
  const tracked: TrackedEdit[] = edits.map((edit, index) => {
    const structure = edit?.ops?.find(isStructureOp);
    const paged = edit?.page !== undefined;
    if (
      !edit ||
      (paged
        ? !Number.isInteger(edit.page) ||
          (edit.page ?? -1) < 0 ||
          structure?.kind !== 'insert-element'
        : !Number.isInteger(edit.line) || (edit.line ?? 0) < 1) ||
      !Number.isInteger(edit.column ?? 0) ||
      (edit.column ?? 0) < 0 ||
      !Array.isArray(edit.ops) ||
      (structure && !validStructureOp(edit, structure)) ||
      (edit.dependsOn !== undefined &&
        (!Number.isInteger(edit.dependsOn) || edit.dependsOn < 0 || edit.dependsOn >= index))
    ) {
      return { offset: null, ops: [], error: 'invalid edit' };
    }
    if (!edit.ops.length) return { offset: null, ops: [], dependsOn: edit.dependsOn };
    if (!ast) return { offset: null, ops: edit.ops, error: 'could not parse source' };
    if (structure) {
      const offset = paged
        ? pageRootOffset(ast, edit.page ?? 0)
        : (findJsxByStart(ast, edit.line ?? 0, edit.column ?? 0)?.start ?? null);
      return {
        offset,
        ops: edit.ops,
        ...(offset === null
          ? {
              error: paged
                ? 'this page has no container to add elements to'
                : 'no JSX element at location',
            }
          : {}),
      };
    }
    const ops = edit.ops as EditOp[];
    // A text target found for one instance must not stand in for another.
    const location = `${edit.line}:${edit.column ?? 0}:${JSON.stringify(edit.instance ?? null)}:`;
    const textOp = ops.find((op) => 'prevText' in op && op.prevText !== undefined);
    const prevText = textOp && 'prevText' in textOp ? textOp.prevText : undefined;
    const hint = resolveInstanceHint(ast, edit.instance, revision);
    if (staleTextEdit(hint, ops)) {
      return { offset: null, ops, error: STALE_INSTANCE_ERROR };
    }
    const offset =
      (edit.dependsOn === undefined ? undefined : targets.get(edit.dependsOn)) ??
      (prevText === undefined ? undefined : textTargets.get(`${location}${prevText}`)) ??
      findElementForEdit(ast, edit.line ?? 0, edit.column ?? 0, ops, hint)?.start ??
      null;
    if (offset !== null) {
      targets.set(index, offset);
      for (const op of ops) {
        if (op.kind === 'set-text') textTargets.set(`${location}${op.value}`, offset);
      }
    }
    return {
      offset,
      ops,
      dependsOn: edit.dependsOn,
      hint,
      ...(offset === null ? { error: 'no JSX element at location' } : {}),
    };
  });
  let next = source;
  let structureBase: string | undefined;
  const results: BatchEditResult[] = [];
  const created = new Map<number, number | null>();
  for (const edit of tracked) {
    if (edit.dependsOn !== undefined && !results[edit.dependsOn]?.ok) {
      results.push({ ok: false, error: 'an earlier edit for this text failed' });
      continue;
    }
    if (edit.error) {
      results.push({ ok: false, error: edit.error });
      continue;
    }
    if (!edit.ops.length) {
      results.push({ ok: true });
      continue;
    }
    if (edit.offset === null) {
      results.push({ ok: false, error: 'target was removed by an earlier edit' });
      continue;
    }
    const structure = edit.ops.find(isStructureOp);
    let plan: ReturnType<typeof planStructure>;
    if (structure) {
      plan = planStructure(next, edit.offset, structure);
    } else {
      const { line, column } = locationOf(next, edit.offset);
      plan = planEdit(next, line, column, edit.ops as EditOp[], true, edit.hint);
    }
    if (!plan.ok) {
      results.push({ ok: false, error: plan.error });
      continue;
    }
    const result = plan.splices.length
      ? applySplices(next, plan.splices)
      : { ok: true as const, source: next };
    if (!result.ok) {
      results.push({ ok: false, error: result.error });
      continue;
    }
    const target = edit.offset;
    const splices = [...plan.splices].sort((a, b) => a.from - b.from || a.to - b.to);
    for (const pending of tracked) {
      if (pending.offset !== null) pending.offset = rebaseOffset(pending.offset, splices, target);
      if (pending.hint) {
        const calls = pending.hint.calls.flatMap((call) => rebaseOffset(call, splices, -1) ?? []);
        // Without the call site that rendered it, the edit would land on
        // whichever copies are left.
        if (calls.length < pending.hint.calls.length) pending.offset = null;
        pending.hint.calls = calls;
      }
    }
    for (const [index, offset] of created) {
      if (offset !== null) created.set(index, rebaseOffset(offset, splices, -1));
    }
    if (structure && plan.splices.length) structureBase ??= next;
    next = result.source;
    if (plan.created !== undefined) created.set(results.length, plan.created);
    results.push({ ok: true, ...(plan.jsx === undefined ? {} : { jsx: plan.jsx }) });
  }
  for (const [index, offset] of created) {
    if (offset !== null) results[index].created = locationOf(next, offset);
  }
  return { source: next, results, ...(structureBase === undefined ? {} : { structureBase }) };
}
