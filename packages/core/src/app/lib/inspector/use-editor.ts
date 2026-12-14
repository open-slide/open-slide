import { useCallback } from 'react';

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
  | { kind: 'set-attr-asset'; attr: string; assetPath: string; previewUrl: string }
  | { kind: 'replace-placeholder-with-image'; assetPath: string }
  | { kind: 'remove-element' };

export type StructureOp =
  | { kind: 'duplicate-element'; style?: Record<string, string>; jsx?: string }
  | { kind: 'insert-element'; jsx: string; assetPath?: string }
  | { kind: 'copy-element' };

export type Edit = {
  file?: string | null;
  line: number;
  column: number;
  ops: EditOp[];
  dependsOn?: number;
};

// `page` addresses a page's root instead of a source location.
export type StructureEdit =
  | { line: number; column: number; ops: [StructureOp] }
  | { page: number; ops: [Extract<StructureOp, { kind: 'insert-element' }>] };

export type SourceLocation = { line: number; column: number };

export type EditResult = { ok: boolean; error?: string; created?: SourceLocation; jsx?: string };

export type BatchOptions = {
  // Plans the edits and reports their results without writing the file.
  dryRun?: boolean;
  // Writes nothing unless every edit applies.
  atomic?: boolean;
};

export type BatchResponse = { results: EditResult[]; undoToken?: string; aborted?: boolean };

export class NoOpEditError extends Error {
  constructor() {
    super(
      'Edit completed but the source file did not change — the target JSX may already match, or the target element may not be directly editable here.',
    );
    this.name = 'NoOpEditError';
  }
}

export function useEditor(slideId: string) {
  const applyEdit = useCallback(
    async (line: number, column: number, ops: EditOp[], file?: string | null) => {
      const res = await fetch('/__edit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          slideId,
          line,
          column,
          ops,
          ...(file ? { file } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; changed?: boolean };
      if (!res.ok) {
        throw new Error(body.error ?? `POST /__edit → ${res.status}`);
      }
      if (body.changed === false) {
        throw new NoOpEditError();
      }
    },
    [slideId],
  );

  // Batch many element edits into one file write and one HMR tick.
  // Returns one result per input edit so callers can keep failed
  // edits buffered while clearing the ones that landed.
  const applyBatch = useCallback(
    async (edits: Array<Edit | StructureEdit>, options?: BatchOptions): Promise<BatchResponse> => {
      if (edits.length === 0) return { results: [] };
      const res = await fetch('/__edit/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          slideId,
          edits: edits.map((edit) => {
            if (!('file' in edit) || !edit.file) {
              if (!('file' in edit)) return edit;
              const { file: _file, ...rest } = edit;
              return rest;
            }
            return edit;
          }),
          ...options,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<BatchResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `POST /__edit/batch → ${res.status}`);
      }
      return { results: body.results ?? [], undoToken: body.undoToken, aborted: body.aborted };
    },
    [slideId],
  );

  const applyEdits = useCallback(
    async (edits: Edit[]): Promise<EditResult[]> => (await applyBatch(edits)).results,
    [applyBatch],
  );

  const restoreStructure = useCallback(
    async (token: string, direction: 'undo' | 'redo') => {
      const res = await fetch('/__edit/restore', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slideId, token, direction }),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `POST /__edit/restore → ${res.status}`);
    },
    [slideId],
  );

  return { applyEdit, applyEdits, applyBatch, restoreStructure };
}
