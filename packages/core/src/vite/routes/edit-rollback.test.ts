import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Connect } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeContext } from './context.ts';
import { registerEditRoutes } from './edit.ts';

const SOURCE = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');

type FakeRes = {
  statusCode: number;
  body: string;
  setHeader: () => void;
  end: (payload?: string) => void;
};

function response(): FakeRes {
  return {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(payload?: string) {
      this.body = payload ?? '';
    },
  };
}

async function postBatch(
  handler: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void>,
  payload: unknown,
): Promise<{
  status: number;
  body: {
    results?: Array<{ ok: boolean; error?: string }>;
    aborted?: boolean;
    unrestored?: string[];
  };
}> {
  const req = new EventEmitter() as Connect.IncomingMessage;
  req.method = 'POST';
  req.url = '/batch';
  req.headers = { 'content-type': 'application/json' };
  const res = response();
  const pending = handler(req, res, () => {});
  req.emit('data', Buffer.from(JSON.stringify(payload)));
  req.emit('end');
  await pending;
  return {
    status: res.statusCode,
    body: JSON.parse(res.body) as { results?: Array<{ ok: boolean; error?: string }> },
  };
}

describe('POST /__edit/batch write failure', () => {
  let root = '';
  let writeSpy: ReturnType<typeof vi.spyOn> | undefined;

  afterEach(async () => {
    writeSpy?.mockRestore();
    writeSpy = undefined;
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = '';
  });

  it('restores an earlier file when a later file write fails', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'open-slide-edit-'));
    const slide = path.join(root, 'slides', 'cover');
    await fs.mkdir(slide, { recursive: true });
    await fs.writeFile(path.join(slide, 'index.tsx'), SOURCE, 'utf8');
    await fs.writeFile(path.join(slide, 'pages.tsx'), SOURCE, 'utf8');

    let handler: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void> =
      async () => {};
    registerEditRoutes(
      {
        middlewares: {
          use(_path: string, fn: typeof handler) {
            handler = fn;
          },
        },
      } as never,
      makeContext({ userCwd: root, coreVersion: 'test', agentEnabled: false }),
    );

    const realWrite = fs.writeFile.bind(fs);
    let failed = false;
    writeSpy = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
      const name = String(file).replace(/\\/g, '/');
      if (!failed && name.endsWith('/pages.tsx')) {
        failed = true;
        throw new Error('disk full');
      }
      return realWrite(file, data, options);
    });
    const edit = {
      line: 2,
      column: 0,
      ops: [{ kind: 'set-style', key: 'color', value: '#ef4444' }],
    };
    const { status, body } = await postBatch(handler, {
      slideId: 'cover',
      edits: [edit, { ...edit, file: 'pages.tsx' }],
    });

    expect(status).toBe(200);
    expect(body.results).toEqual([
      { ok: false, error: 'the multi-file save was restored after a write failed' },
      { ok: false, error: 'the multi-file save was restored after a write failed' },
    ]);
    expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(SOURCE);
    expect(await fs.readFile(path.join(slide, 'pages.tsx'), 'utf8')).toBe(SOURCE);
  });

  it('keeps restoring the other files when one restore keeps failing', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'open-slide-edit-'));
    const slide = path.join(root, 'slides', 'cover');
    await fs.mkdir(slide, { recursive: true });
    await fs.writeFile(path.join(slide, 'index.tsx'), SOURCE, 'utf8');
    await fs.writeFile(path.join(slide, 'pages.tsx'), SOURCE, 'utf8');

    let handler: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void> =
      async () => {};
    registerEditRoutes(
      {
        middlewares: {
          use(_path: string, fn: typeof handler) {
            handler = fn;
          },
        },
      } as never,
      makeContext({ userCwd: root, coreVersion: 'test', agentEnabled: false }),
    );

    const realWrite = fs.writeFile.bind(fs);
    let pagesReadOnly = false;
    writeSpy = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
      const name = String(file).replace(/\\/g, '/');
      if (
        name.endsWith('/pages.tsx') ||
        (name.includes('/pages.tsx.') && name.endsWith('.restore-tmp'))
      ) {
        if (pagesReadOnly) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        pagesReadOnly = true;
        throw new Error('disk full');
      }
      return realWrite(file, data, options);
    });
    const edit = {
      line: 2,
      column: 0,
      ops: [{ kind: 'set-style', key: 'color', value: '#ef4444' }],
    };
    const { status, body } = await postBatch(handler, {
      slideId: 'cover',
      edits: [edit, { ...edit, file: 'pages.tsx' }],
    });

    expect(status).toBe(200);
    expect(body.aborted).toBe(true);
    expect(body.results?.[0]).toEqual({
      ok: false,
      error: 'the multi-file save was restored after a write failed',
    });
    expect(body.results?.[1]?.ok).toBe(false);
    expect(body.results?.[1]?.error).toContain('restoring pages.tsx failed');
    expect(body.results?.[1]?.error).toContain('contents are unverified');
    expect(body.unrestored).toEqual(['pages.tsx']);
    expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(SOURCE);
    expect(await fs.readFile(path.join(slide, 'pages.tsx'), 'utf8')).toBe(SOURCE);
    expect((await fs.readdir(slide)).sort()).toEqual(['index.tsx', 'pages.tsx']);
  });

  it('leaves a pre-existing restore staging file unchanged', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'open-slide-edit-'));
    const slide = path.join(root, 'slides', 'cover');
    await fs.mkdir(slide, { recursive: true });
    await fs.writeFile(path.join(slide, 'index.tsx'), SOURCE, 'utf8');
    await fs.writeFile(path.join(slide, 'pages.tsx'), SOURCE, 'utf8');
    const sentinel = path.join(slide, 'index.tsx.restore-tmp');
    await fs.writeFile(sentinel, 'SENTINEL', 'utf8');

    let handler: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void> =
      async () => {};
    registerEditRoutes(
      {
        middlewares: {
          use(_path: string, fn: typeof handler) {
            handler = fn;
          },
        },
      } as never,
      makeContext({ userCwd: root, coreVersion: 'test', agentEnabled: false }),
    );

    const realWrite = fs.writeFile.bind(fs);
    let failed = false;
    writeSpy = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
      const name = String(file).replace(/\\/g, '/');
      if (!failed && name.endsWith('/pages.tsx')) {
        failed = true;
        throw new Error('disk full');
      }
      return realWrite(file, data, options);
    });
    const edit = {
      line: 2,
      column: 0,
      ops: [{ kind: 'set-style', key: 'color', value: '#ef4444' }],
    };
    const { status } = await postBatch(handler, {
      slideId: 'cover',
      edits: [edit, { ...edit, file: 'pages.tsx' }],
    });

    expect(status).toBe(200);
    expect(await fs.readFile(sentinel, 'utf8')).toBe('SENTINEL');
    expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(SOURCE);
    expect(await fs.readFile(path.join(slide, 'pages.tsx'), 'utf8')).toBe(SOURCE);
  });
});
