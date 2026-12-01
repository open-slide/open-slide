import fs from 'node:fs/promises';
import type { ViteDevServer } from 'vite';
import { applyEditBatch, type BatchEdit } from '../../editing/batch-edit.ts';
import { applyEdit, type EditOp, type InstanceRef } from '../../editing/edit-ops.ts';
import { applyRevertAsset } from '../../editing/revert-asset.ts';
import { validateMutationRequest } from '../../http/request-guard.ts';
import { withFileLock } from '../file-lock.ts';
import {
  type ApiContext,
  json,
  readBody,
  readSlideSource,
  resolveSlideEntryPath,
} from './context.ts';

// POST /__edit                applyEdit({ slideId, line, column, ops })
// POST /__edit/revert-asset   applyRevertAsset({ slideId, assetPath })
// POST /__edit/batch          applyEdit × N — single FS write per request
// POST /__edit/restore        undo or redo a duplicated/inserted element { token, direction }

type EditBody = {
  slideId?: string;
  line?: number;
  column?: number;
  ops?: EditOp[];
  instance?: InstanceRef;
};

type EditBatchBody = {
  slideId?: string;
  edits?: BatchEdit[];
  // Plans the edits without writing, for reading an element's source back.
  dryRun?: boolean;
  // Writes nothing unless every edit applies, so a structural change never
  // lands beside half of the edits it was planned against.
  atomic?: boolean;
};

type RestoreBody = { slideId?: string; token?: string; direction?: string };

// A restore swaps the whole file, so it only runs while the file still holds
// exactly what the journalled step left behind.
type StructureStep = { file: string; before: string; after: string };
const STRUCTURE_JOURNAL_LIMIT = 100;
const structureJournal = new Map<string, StructureStep>();
let structureSeq = 0;

function journalStructure(step: StructureStep): string {
  const token = `s${++structureSeq}-${Math.random().toString(36).slice(2, 10)}`;
  structureJournal.set(token, step);
  for (const stale of structureJournal.keys()) {
    if (structureJournal.size <= STRUCTURE_JOURNAL_LIMIT) break;
    structureJournal.delete(stale);
  }
  return token;
}

export function registerEditRoutes(server: ViteDevServer, ctx: ApiContext): void {
  server.middlewares.use('/__edit', async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const method = req.method ?? 'GET';
    if (method !== 'POST') return next();
    const requestCheck = validateMutationRequest(req, { requireJsonBody: true });
    if (!requestCheck.ok) return json(res, requestCheck.status, { error: requestCheck.error });

    try {
      if (url.pathname === '/') {
        const body = (await readBody(req)) as EditBody;
        const slideId = body.slideId ?? '';
        const file = resolveSlideEntryPath(ctx, slideId);
        if (!file) return json(res, 400, { error: 'invalid slideId' });
        if (!body.line || body.line < 1) return json(res, 400, { error: 'invalid line' });
        if (!Array.isArray(body.ops)) return json(res, 400, { error: 'missing ops' });

        const { line, column = 0, ops, instance } = body;
        return await withFileLock(file, async () => {
          const source = await readSlideSource(file);
          if (source === null) return json(res, 404, { error: 'slide not found' });

          const result = applyEdit(source, line, column, ops, instance);
          if (!result.ok) return json(res, result.status, { error: result.error });
          const changed = result.source !== source;
          if (changed) await fs.writeFile(file, result.source, 'utf8');
          return json(res, 200, { ok: true, changed });
        });
      }

      if (url.pathname === '/revert-asset') {
        const body = (await readBody(req)) as { slideId?: string; assetPath?: string };
        const slideId = body.slideId ?? '';
        const assetPath = body.assetPath;
        const file = resolveSlideEntryPath(ctx, slideId);
        if (!file) return json(res, 400, { error: 'invalid slideId' });
        if (typeof assetPath !== 'string' || !assetPath) {
          return json(res, 400, { error: 'missing assetPath' });
        }
        if (!assetPath.startsWith('./assets/') && !assetPath.startsWith('@assets/')) {
          return json(res, 400, { error: 'asset path must start with ./assets/ or @assets/' });
        }

        return await withFileLock(file, async () => {
          const source = await readSlideSource(file);
          if (source === null) return json(res, 404, { error: 'slide not found' });

          const result = applyRevertAsset(source, assetPath);
          if (!result.ok) return json(res, result.status, { error: result.error });
          const changed = result.source !== source;
          if (changed) await fs.writeFile(file, result.source, 'utf8');
          return json(res, 200, { ok: true, changed });
        });
      }

      // One read-modify-write per batch so a multi-element edit session
      // lands as a single HMR. Per-edit failures are reported but don't
      // abort the batch.
      if (url.pathname === '/batch') {
        const body = (await readBody(req)) as EditBatchBody;
        const slideId = body.slideId ?? '';
        const file = resolveSlideEntryPath(ctx, slideId);
        if (!file) return json(res, 400, { error: 'invalid slideId' });
        if (!Array.isArray(body.edits)) return json(res, 400, { error: 'missing edits' });

        const edits = body.edits;
        return await withFileLock(file, async () => {
          const source = await readSlideSource(file);
          if (source === null) return json(res, 404, { error: 'slide not found' });

          const { source: updated, results, structureBase } = applyEditBatch(source, edits);
          const changed = updated !== source;
          if (body.dryRun) return json(res, 200, { ok: true, changed: false, results });
          if (body.atomic && results.some((result) => !result.ok)) {
            return json(res, 200, { ok: true, changed: false, results, aborted: true });
          }
          if (changed) await fs.writeFile(file, updated, 'utf8');
          const undoToken =
            structureBase !== undefined && structureBase !== updated
              ? journalStructure({ file, before: structureBase, after: updated })
              : undefined;
          return json(res, 200, { ok: true, changed, results, undoToken });
        });
      }

      if (url.pathname === '/restore') {
        const body = (await readBody(req)) as RestoreBody;
        const file = resolveSlideEntryPath(ctx, body.slideId ?? '');
        if (!file) return json(res, 400, { error: 'invalid slideId' });
        const step = typeof body.token === 'string' ? structureJournal.get(body.token) : undefined;
        if (!step || step.file !== file) return json(res, 404, { error: 'nothing to restore' });
        if (body.direction !== 'undo' && body.direction !== 'redo') {
          return json(res, 400, { error: 'invalid direction' });
        }
        const [from, to] =
          body.direction === 'undo' ? [step.after, step.before] : [step.before, step.after];
        return await withFileLock(file, async () => {
          const source = await readSlideSource(file);
          if (source === null) return json(res, 404, { error: 'slide not found' });
          if (source !== from) {
            return json(res, 409, { error: 'the slide changed since this step was made' });
          }
          await fs.writeFile(file, to, 'utf8');
          return json(res, 200, { ok: true });
        });
      }

      return next();
    } catch (err) {
      json(res, 500, { error: String((err as Error).message ?? err) });
    }
  });
}
