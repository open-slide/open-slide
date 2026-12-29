import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import { applyEditBatch, type BatchEdit, type BatchEditResult } from '../../editing/batch-edit.ts';
import { applyEdit, type EditOp } from '../../editing/edit-ops.ts';
import { applyRevertAsset } from '../../editing/revert-asset.ts';
import { listSlideSourceFiles, resolveSlideSourceFile } from '../../editing/slide-ops.ts';
import { validateMutationRequest } from '../../http/request-guard.ts';
import { withFileLock } from '../file-lock.ts';
import {
  type ApiContext,
  json,
  readBody,
  readSlideSource,
  resolveSlideEntryPath,
} from './context.ts';

// POST /__edit                applyEdit({ slideId, file?, line, column, ops })
// POST /__edit/revert-asset   applyRevertAsset({ slideId, assetPath })
// POST /__edit/batch          applyEditBatch per source file, one FS write per file
// POST /__edit/restore        undo or redo a duplicated/inserted element { token, direction }

type EditBody = {
  slideId?: string;
  file?: string;
  line?: number;
  column?: number;
  ops?: EditOp[];
};

type FileBatchEdit = BatchEdit & { file?: string };

type EditBatchBody = {
  slideId?: string;
  edits?: FileBatchEdit[];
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

function resolveEditFile(ctx: ApiContext, slideId: string, rel?: string): string | null {
  return resolveSlideSourceFile(ctx.slidesRoot, slideId, rel);
}

function isInsideDir(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function withFileLocks<T>(files: string[], task: () => Promise<T>): Promise<T> {
  const ordered = [...new Set(files)].sort();
  const run = (index: number): Promise<T> => {
    const file = ordered[index];
    if (file === undefined) return task();
    return withFileLock(file, () => run(index + 1));
  };
  return run(0);
}

type PreparedGroup = {
  file: string;
  previous: string;
  next: string;
  results: BatchEditResult[];
  indexes: number[];
  structureBase?: string;
};

const RESTORED_WRITE_ERROR = 'the multi-file save was restored after a write failed';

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
        if (body.file !== undefined && typeof body.file !== 'string') {
          return json(res, 400, { error: 'invalid file' });
        }
        const file = resolveEditFile(ctx, slideId, body.file);
        if (!file) return json(res, 400, { error: body.file ? 'invalid file' : 'invalid slideId' });
        if (!body.line || body.line < 1) return json(res, 400, { error: 'invalid line' });
        if (!Array.isArray(body.ops)) return json(res, 400, { error: 'missing ops' });

        const { line, column = 0, ops } = body;
        return await withFileLock(file, async () => {
          const source = await readSlideSource(file);
          if (source === null) return json(res, 404, { error: 'slide not found' });

          const result = applyEdit(source, line, column, ops, body.file ?? null);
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

        const sources = await listSlideSourceFiles(ctx.slidesRoot, slideId);
        if (sources.length === 0) return json(res, 404, { error: 'slide not found' });
        return await withFileLocks(
          sources.map((item) => item.abs),
          async () => {
            const planned: Array<{ abs: string; previous: string; next: string }> = [];
            for (const item of sources) {
              const source = await readSlideSource(item.abs);
              if (source === null) continue;
              const result = applyRevertAsset(source, assetPath, item.rel);
              if (!result.ok) return json(res, result.status, { error: result.error });
              if (result.source !== source) {
                planned.push({ abs: item.abs, previous: source, next: result.source });
              }
            }
            const written: typeof planned = [];
            let writing: (typeof planned)[number] | null = null;
            try {
              for (const item of planned) {
                writing = item;
                await fs.writeFile(item.abs, item.next, 'utf8');
                written.push(item);
                writing = null;
              }
            } catch (err) {
              // writeFile can truncate or partially write the current file
              // before throwing, so restore that file as well as earlier ones.
              const toRestore =
                writing && !written.includes(writing) ? [...written, writing] : [...written];
              const unrestored: string[] = [];
              for (const item of [...toRestore].reverse()) {
                const staged = `${item.abs}.${randomUUID()}.restore-tmp`;
                let created = false;
                try {
                  await fs.writeFile(staged, item.previous, { encoding: 'utf8', flag: 'wx' });
                  created = true;
                  await fs.rename(staged, item.abs);
                } catch {
                  unrestored.push(path.basename(item.abs));
                  if (created) await fs.unlink(staged).catch(() => {});
                }
              }
              const writeMessage = String((err as Error).message ?? err);
              return json(res, 500, {
                error:
                  unrestored.length > 0
                    ? `write failed (${writeMessage}) and restoring ${unrestored.join(', ')} failed; the file's contents are unverified`
                    : `write failed (${writeMessage}); reverted files were restored`,
                unrestored,
              });
            }
            return json(res, 200, { ok: true, changed: planned.length > 0 });
          },
        );
      }

      // One read-modify-write per source file so edits in one file land as a
      // single HMR. dependsOn indexes the original batch, so each file group
      // remaps it onto that group's own order. A write that fails after an
      // earlier file in the same request was saved restores those files.
      if (url.pathname === '/batch') {
        const body = (await readBody(req)) as EditBatchBody;
        const slideId = body.slideId ?? '';
        if (!Array.isArray(body.edits)) return json(res, 400, { error: 'missing edits' });

        const results: BatchEditResult[] = body.edits.map(() => ({
          ok: false,
          error: 'invalid edit',
        }));
        const groups = new Map<string, Array<{ index: number; edit: FileBatchEdit }>>();
        for (let i = 0; i < body.edits.length; i++) {
          const edit = body.edits[i];
          if (edit == null || typeof edit !== 'object') continue;
          if (edit.file !== undefined && typeof edit.file !== 'string') {
            results[i] = { ok: false, error: 'invalid file' };
            continue;
          }
          const abs = resolveEditFile(ctx, slideId, edit.file);
          if (!abs) {
            results[i] = { ok: false, error: edit.file ? 'invalid file' : 'invalid slideId' };
            continue;
          }
          const group = groups.get(abs);
          if (group) group.push({ index: i, edit });
          else groups.set(abs, [{ index: i, edit }]);
        }

        if (groups.size === 0) {
          const slideOk = resolveEditFile(ctx, slideId);
          if (!slideOk) return json(res, 400, { error: 'invalid slideId' });
          return json(res, 200, { ok: true, changed: false, results });
        }

        return await withFileLocks([...groups.keys()], async () => {
          const prepared: PreparedGroup[] = [];
          for (const [file, group] of groups) {
            const source = await readSlideSource(file);
            if (source === null) {
              for (const { index } of group) {
                results[index] = { ok: false, error: 'slide not found' };
              }
              continue;
            }
            const localOf = new Map<number, number>();
            for (let local = 0; local < group.length; local++) {
              const item = group[local];
              if (item) localOf.set(item.index, local);
            }
            const localEdits: BatchEdit[] = group.map((item, local) => {
              const { file: _file, dependsOn, ...rest } = item.edit;
              const mapped = dependsOn === undefined ? undefined : localOf.get(dependsOn);
              return mapped !== undefined && mapped < local ? { ...rest, dependsOn: mapped } : rest;
            });
            const sourceRel = group.find((item) => item.edit.file)?.edit.file ?? null;
            const applied = applyEditBatch(source, localEdits, sourceRel);
            prepared.push({
              file,
              previous: source,
              next: applied.source,
              results: applied.results,
              indexes: group.map((item) => item.index),
              ...(applied.structureBase === undefined
                ? {}
                : { structureBase: applied.structureBase }),
            });
          }

          const assignPrepared = (items: PreparedGroup[]) => {
            for (const item of items) {
              item.results.forEach((result, local) => {
                const index = item.indexes[local];
                if (index !== undefined) results[index] = result;
              });
            }
          };

          if (body.dryRun) {
            assignPrepared(prepared);
            return json(res, 200, { ok: true, changed: false, results });
          }
          const preparedIndexes = new Set(prepared.flatMap((item) => item.indexes));
          const rejectedBeforeApply = results.some(
            (result, index) => !preparedIndexes.has(index) && !result.ok,
          );
          const applyFailed = prepared.some((item) => item.results.some((result) => !result.ok));
          if (body.atomic && (rejectedBeforeApply || applyFailed)) {
            assignPrepared(prepared);
            return json(res, 200, { ok: true, changed: false, results, aborted: true });
          }

          const saved: PreparedGroup[] = [];
          let writing: PreparedGroup | null = null;
          try {
            let changed = false;
            const tokens: string[] = [];
            for (const item of prepared) {
              writing = item;
              if (item.next !== item.previous) {
                await fs.writeFile(item.file, item.next, 'utf8');
                saved.push(item);
                changed = true;
              }
              writing = null;
              item.results.forEach((result, local) => {
                const index = item.indexes[local];
                if (index !== undefined) results[index] = result;
              });
              if (item.structureBase !== undefined && item.structureBase !== item.next) {
                tokens.push(
                  journalStructure({
                    file: item.file,
                    before: item.structureBase,
                    after: item.next,
                  }),
                );
              }
            }
            const undoToken = tokens.length === 1 ? tokens[0] : undefined;
            return json(res, 200, { ok: true, changed, results, undoToken });
          } catch (err) {
            const toRestore =
              writing && !saved.includes(writing) ? [...saved, writing] : [...saved];
            const writeMessage = String((err as Error).message ?? err);
            // One unrestored file must not stop the others: every saved file
            // is attempted so the disk ends as close to the previous batch as
            // it can get, and the failures are reported per file below.
            const unrestored = new Map<PreparedGroup, string>();
            for (const item of [...toRestore].reverse()) {
              // Stage beside the target and replace only after the staged
              // write succeeds, so a failed restore cannot truncate a file
              // that is still intact on disk.
              const staged = `${item.file}.${randomUUID()}.restore-tmp`;
              let created = false;
              try {
                await fs.writeFile(staged, item.previous, { encoding: 'utf8', flag: 'wx' });
                created = true;
                await fs.rename(staged, item.file);
              } catch (rollbackErr) {
                unrestored.set(item, String((rollbackErr as Error).message ?? rollbackErr));
                if (created) await fs.unlink(staged).catch(() => {});
              }
            }
            const restored = new Set(toRestore.filter((item) => !unrestored.has(item)));
            for (const item of prepared) {
              if (restored.has(item)) {
                for (const index of item.indexes) {
                  results[index] = { ok: false, error: RESTORED_WRITE_ERROR };
                }
                continue;
              }
              const rollbackMessage = unrestored.get(item);
              if (rollbackMessage !== undefined) {
                const name = path.basename(item.file);
                for (const index of item.indexes) {
                  results[index] = {
                    ok: false,
                    error: `write failed (${writeMessage}) and restoring ${name} failed (${rollbackMessage}); the file's contents are unverified`,
                  };
                }
                continue;
              }
              const started = saved.includes(item) || item === writing;
              if (started) continue;
              item.results.forEach((result, local) => {
                const index = item.indexes[local];
                if (index === undefined) return;
                results[index] = result.ok
                  ? { ok: false, error: 'not written because another file write failed' }
                  : result;
              });
            }
            // Structure callers only look at `aborted`, so a silent 200 would
            // show the duplicate or insert as done. A file that could not be
            // put back may hold partial content, and its result says so; the
            // inspector leaves those buffered instead of clearing them.
            return json(res, 200, {
              ok: true,
              changed: unrestored.size > 0,
              results,
              aborted: true,
              unrestored: [...unrestored.keys()].map((item) => path.basename(item.file)),
            });
          }
        });
      }

      if (url.pathname === '/restore') {
        const body = (await readBody(req)) as RestoreBody;
        const entry = resolveSlideEntryPath(ctx, body.slideId ?? '');
        if (!entry) return json(res, 400, { error: 'invalid slideId' });
        const step = typeof body.token === 'string' ? structureJournal.get(body.token) : undefined;
        const dir = path.dirname(entry);
        if (!step || !isInsideDir(dir, step.file))
          return json(res, 404, { error: 'nothing to restore' });
        if (body.direction !== 'undo' && body.direction !== 'redo') {
          return json(res, 400, { error: 'invalid direction' });
        }
        const file = step.file;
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
