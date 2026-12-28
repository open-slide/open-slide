import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Connect, ViteDevServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ASSET_MAX_BYTES } from '../../files/assets.ts';
import { registerAssetRoutes } from './assets.ts';
import { type ApiContext, makeContext } from './context.ts';

let dir: string;
let ctx: ApiContext;
let server: http.Server | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'open-slide-assets-'));
  ctx = makeContext({ userCwd: dir, coreVersion: '0.0.0', agentEnabled: false });
});

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function listen(): Promise<number> {
  let handler: Connect.NextHandleFunction | undefined;
  const fake = {
    middlewares: {
      use: (_prefix: string, fn: Connect.NextHandleFunction) => {
        handler = fn;
      },
    },
  } as unknown as ViteDevServer;
  registerAssetRoutes(fake, ctx);
  server = http.createServer((req, res) => {
    req.url = req.url?.replace(/^\/__assets/, '') || '/';
    handler?.(req, res, () => {
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function chunkedUpload(
  port: number,
  bytes: number,
): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/__assets/@global/big.bin',
      headers: { 'transfer-encoding': 'chunked' },
    });
    req.on('response', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        body += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);

    const chunk = Buffer.alloc(64 * 1024);
    let sent = 0;
    const pump = () => {
      while (sent < bytes) {
        sent += chunk.length;
        if (!req.write(chunk)) {
          req.once('drain', pump);
          return;
        }
      }
      req.end();
    };
    pump();
  });
}

function rawChunkedUpload(port: number, bytes: number): Promise<string> {
  return new Promise((resolve) => {
    let response = '';
    let sent = 0;
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(
        'POST /__assets/@global/big.bin HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n',
      );
      pump();
    });
    const chunk = Buffer.concat([
      Buffer.from('10000\r\n'),
      Buffer.alloc(64 * 1024),
      Buffer.from('\r\n'),
    ]);
    const pump = () => {
      while (sent < bytes && !socket.destroyed) {
        sent += 64 * 1024;
        if (!socket.write(chunk)) {
          socket.once('drain', pump);
          return;
        }
      }
      if (!socket.destroyed) socket.end('0\r\n\r\n');
    };
    socket.setEncoding('latin1');
    socket.on('data', (c: string) => {
      response += c;
    });
    socket.on('error', () => {});
    socket.on('close', () => resolve(response));
  });
}

describe('asset upload size limit', () => {
  it('answers 413 to an oversized upload without a content-length', async () => {
    const port = await listen();

    const result = await chunkedUpload(port, ASSET_MAX_BYTES + 1024 * 1024);

    expect(result.status).toBe(413);
    expect(JSON.parse(result.body)).toEqual({ error: 'file too large' });
    await expect(readdir(ctx.globalAssetsRoot)).resolves.toEqual([]);
  }, 10_000);

  it('stops reading an oversized upload that keeps sending after the 413', async () => {
    const port = await listen();
    let serverSocket: net.Socket | undefined;
    server?.on('connection', (socket) => {
      serverSocket = socket;
    });

    const response = await rawChunkedUpload(port, ASSET_MAX_BYTES * 6);

    expect(response).toMatch(/^HTTP\/1\.1 413 /);
    expect(response).toContain('{"error":"file too large"}');
    expect(serverSocket?.bytesRead).toBeLessThan(ASSET_MAX_BYTES * 3);
  }, 20_000);
});
