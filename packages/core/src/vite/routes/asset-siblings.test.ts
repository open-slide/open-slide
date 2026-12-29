import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Connect } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAssetRoutes } from './assets.ts';
import { makeContext } from './context.ts';
import { registerEditRoutes } from './edit.ts';

const INDEX = ['export default [() => (<h1>Hello</h1>)];', ''].join('\n');
const CARD = [
  "import photo from '../assets/photo.png';",
  'export function Card() {',
  '  return <img src={photo} alt="Card photo" />;',
  '}',
  '',
].join('\n');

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

async function dispatch(
  handler: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void>,
  method: string,
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: unknown }> {
  const req = new EventEmitter() as Connect.IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = payload ? { 'content-type': 'application/json' } : {};
  const res = response();
  const pending = handler(req, res, () => {});
  if (payload !== undefined) req.emit('data', Buffer.from(JSON.stringify(payload)));
  req.emit('end');
  await pending;
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

describe('sibling asset discovery', () => {
  let root = '';

  afterEach(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = '';
  });

  async function setup(): Promise<{
    slide: string;
    assets: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void>;
    edit: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void>;
  }> {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'open-slide-assets-'));
    const slide = path.join(root, 'slides', 'cover');
    await fs.mkdir(path.join(slide, 'components'), { recursive: true });
    await fs.mkdir(path.join(slide, 'assets'), { recursive: true });
    await fs.writeFile(path.join(slide, 'index.tsx'), INDEX, 'utf8');
    await fs.writeFile(path.join(slide, 'components', 'Card.tsx'), CARD, 'utf8');
    await fs.writeFile(path.join(slide, 'assets', 'photo.png'), 'png', 'utf8');

    let assets: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void> =
      async () => {};
    let edit: (req: Connect.IncomingMessage, res: FakeRes, next: () => void) => Promise<void> =
      async () => {};
    const ctx = makeContext({ userCwd: root, coreVersion: 'test', agentEnabled: false });
    registerAssetRoutes(
      {
        middlewares: {
          use(_path: string, fn: typeof assets) {
            assets = fn;
          },
        },
      } as never,
      ctx,
    );
    registerEditRoutes(
      {
        middlewares: {
          use(_path: string, fn: typeof edit) {
            edit = fn;
          },
        },
      } as never,
      ctx,
    );
    return { slide, assets, edit };
  }

  it('counts a sibling ../assets import in usages and keeps the asset marked used', async () => {
    const { assets } = await setup();
    const usages = await dispatch(assets, 'GET', '/cover/photo.png/usages');
    expect(usages.status).toBe(200);
    expect(usages.body).toEqual({
      usages: [{ slideId: 'cover', count: 1 }],
      totalCount: 1,
    });

    const listed = await dispatch(assets, 'GET', '/cover');
    expect(listed.status).toBe(200);
    const body = listed.body as { assets: Array<{ name: string; unused: boolean }> };
    expect(body.assets.find((asset) => asset.name === 'photo.png')?.unused).toBe(false);
  });

  it('reverts a sibling import before the asset can be deleted', async () => {
    const { slide, edit } = await setup();
    const reverted = await dispatch(edit, 'POST', '/revert-asset', {
      slideId: 'cover',
      assetPath: './assets/photo.png',
    });
    expect(reverted.status).toBe(200);
    expect(reverted.body).toEqual({ ok: true, changed: true });
    const card = await fs.readFile(path.join(slide, 'components', 'Card.tsx'), 'utf8');
    expect(card).not.toContain('../assets/photo.png');
    expect(card).toContain('ImagePlaceholder');
    expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(INDEX);
  });

  it('restores an earlier reverted file when a later revert write fails', async () => {
    const { slide, edit } = await setup();
    const indexSource = [
      "import photo from './assets/photo.png';",
      'export default [() => (<img src={photo} alt="Index photo" />)];',
      '',
    ].join('\n');
    await fs.writeFile(path.join(slide, 'index.tsx'), indexSource, 'utf8');

    const realWrite = fs.writeFile.bind(fs);
    let failed = false;
    const writeSpy = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
      const name = String(file).replace(/\\/g, '/');
      if (!failed && name.endsWith('/index.tsx')) {
        failed = true;
        throw new Error('disk full');
      }
      return realWrite(file, data, options);
    });

    try {
      const reverted = await dispatch(edit, 'POST', '/revert-asset', {
        slideId: 'cover',
        assetPath: './assets/photo.png',
      });
      expect(reverted.status).toBe(500);
      expect(await fs.readFile(path.join(slide, 'components', 'Card.tsx'), 'utf8')).toBe(CARD);
      expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(indexSource);
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('restores a partially written file when a revert write fails', async () => {
    const { slide, edit } = await setup();
    const indexSource = [
      "import photo from './assets/photo.png';",
      'export default [() => (<img src={photo} alt="Index photo" />)];',
      '',
    ].join('\n');
    await fs.writeFile(path.join(slide, 'index.tsx'), indexSource, 'utf8');

    const realWrite = fs.writeFile.bind(fs);
    let failed = false;
    const writeSpy = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
      const name = String(file).replace(/\\/g, '/');
      if (!failed && name.endsWith('/index.tsx')) {
        failed = true;
        await realWrite(file, 'partial', 'utf8');
        throw new Error('disk full');
      }
      return realWrite(file, data, options);
    });

    try {
      const reverted = await dispatch(edit, 'POST', '/revert-asset', {
        slideId: 'cover',
        assetPath: './assets/photo.png',
      });
      expect(reverted.status).toBe(500);
      expect(await fs.readFile(path.join(slide, 'components', 'Card.tsx'), 'utf8')).toBe(CARD);
      expect(await fs.readFile(path.join(slide, 'index.tsx'), 'utf8')).toBe(indexSource);
    } finally {
      writeSpy.mockRestore();
    }
  });
});
