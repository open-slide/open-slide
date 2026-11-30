import { parseSource } from './babel-walk.ts';
import {
  applySplices,
  type EditOp,
  findElementForEdit,
  type InstanceHint,
  type InstanceRef,
  planEdit,
  resolveInstanceHint,
  type Splice,
} from './edit-ops.ts';

export type BatchEdit = {
  line?: number;
  column?: number;
  ops?: EditOp[];
  dependsOn?: number;
  instance?: InstanceRef;
};
export type BatchEditResult = { ok: boolean; error?: string };

type TrackedEdit = {
  offset: number | null;
  ops: EditOp[];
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

export function applyEditBatch(
  source: string,
  edits: BatchEdit[],
): { source: string; results: BatchEditResult[] } {
  const ast = parseSource(source);
  const targets = new Map<number, number>();
  const textTargets = new Map<string, number>();
  const tracked: TrackedEdit[] = edits.map((edit, index) => {
    if (
      !edit ||
      !Number.isInteger(edit.line) ||
      (edit.line ?? 0) < 1 ||
      !Number.isInteger(edit.column ?? 0) ||
      (edit.column ?? 0) < 0 ||
      !Array.isArray(edit.ops) ||
      (edit.dependsOn !== undefined &&
        (!Number.isInteger(edit.dependsOn) || edit.dependsOn < 0 || edit.dependsOn >= index))
    ) {
      return { offset: null, ops: [], error: 'invalid edit' };
    }
    if (!edit.ops.length) return { offset: null, ops: [], dependsOn: edit.dependsOn };
    if (!ast) return { offset: null, ops: edit.ops, error: 'could not parse source' };
    // A text target found for one instance must not stand in for another.
    const location = `${edit.line}:${edit.column ?? 0}:${JSON.stringify(edit.instance ?? null)}:`;
    const textOp = edit.ops.find((op) => 'prevText' in op && op.prevText !== undefined);
    const prevText = textOp && 'prevText' in textOp ? textOp.prevText : undefined;
    const hint = resolveInstanceHint(ast, edit.instance);
    const offset =
      (edit.dependsOn === undefined ? undefined : targets.get(edit.dependsOn)) ??
      (prevText === undefined ? undefined : textTargets.get(`${location}${prevText}`)) ??
      findElementForEdit(ast, edit.line ?? 0, edit.column ?? 0, edit.ops, hint)?.start ??
      null;
    if (offset !== null) {
      targets.set(index, offset);
      for (const op of edit.ops) {
        if (op.kind === 'set-text') textTargets.set(`${location}${op.value}`, offset);
      }
    }
    return {
      offset,
      ops: edit.ops,
      dependsOn: edit.dependsOn,
      hint,
      ...(offset === null ? { error: 'no JSX element at location' } : {}),
    };
  });
  let next = source;
  const results: BatchEditResult[] = [];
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
    const before = next.slice(0, edit.offset);
    const line = before.split('\n').length;
    const column = edit.offset - before.lastIndexOf('\n') - 1;
    const plan = planEdit(next, line, column, edit.ops, true, edit.hint);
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
    next = result.source;
    results.push({ ok: true });
  }
  return { source: next, results };
}
