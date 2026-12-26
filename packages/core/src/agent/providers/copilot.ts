import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as readline from 'node:readline';
import { findSpawnableCli } from '../detect.ts';
import { extractQuestionBlock, TEXT_QUESTIONS_INSTRUCTION } from '../prompt.ts';
import {
  type AgentProvider,
  clipDetail,
  isInsideRoots,
  type ProviderRunOptions,
  relativeToCwd,
} from '../provider.ts';
import { newId } from '../store.ts';
import type { AgentModelOption, AgentPermissionMode } from '../types.ts';

// GitHub Copilot CLI driven over the Agent Client Protocol (`copilot --acp`):
// JSON-RPC 2.0, one message per line on stdio.

type Json = Record<string, unknown>;
type RpcMessage = {
  id?: number | string;
  method?: string;
  params?: Json;
  result?: Json;
  error?: { message?: string };
};

const DEFAULT_MODEL: AgentModelOption = { id: '', label: 'Default', efforts: [] };
const MODELS_CACHE = path.join(os.homedir(), '.open-slide', 'copilot-models.json');
// The npm package installs a .cmd shim on Windows, which spawn() can't run without a shell.
const INSTALL_HINT =
  process.platform === 'win32' ? 'winget install GitHub.Copilot' : 'npm install -g @github/copilot';

export function createRpc(
  child: ChildProcessWithoutNullStreams,
  exitError: (code: number | null) => Error = (code) => new Error(`Copilot CLI exited (${code})`),
) {
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: Json) => void; reject: (e: Error) => void }>();
  let closed: Error | null = null;
  let onNotification: (method: string, params: Json) => void = () => {};
  let onRequest: (method: string, params: Json) => Promise<Json> = async () => {
    throw new Error('unsupported');
  };
  const write = (msg: Json) => {
    if (!child.stdin.destroyed)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  };
  const failAll = (err: Error) => {
    closed ??= err;
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  child.on('close', (code) => failAll(exitError(code)));
  child.on('error', failAll);
  // EPIPE when the CLI goes away mid-write; unhandled it would crash the dev server.
  child.stdin.on('error', failAll);
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let msg: RpcMessage;
    try {
      msg = JSON.parse(line) as RpcMessage;
    } catch {
      return;
    }
    if (msg.method && msg.id !== undefined) {
      const id = msg.id;
      onRequest(msg.method, msg.params ?? {}).then(
        (result) => write({ id, result }),
        (err: Error) => write({ id, error: { code: -32601, message: err.message } }),
      );
    } else if (msg.method) {
      onNotification(msg.method, msg.params ?? {});
    } else if (typeof msg.id === 'number' && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message ?? 'Copilot CLI request failed'));
      else p?.resolve(msg.result ?? {});
    }
  });
  return {
    call(method: string, params: Json): Promise<Json> {
      if (closed) return Promise.reject(closed);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        write({ id, method, params });
      });
    },
    notify(method: string, params: Json) {
      write({ method, params });
    },
    handleNotifications(fn: typeof onNotification) {
      onNotification = fn;
    },
    handleRequests(fn: typeof onRequest) {
      onRequest = fn;
    },
    failAll,
  };
}

// Whether a tool call may run without asking the user.
export function copilotAutoAllow(
  kind: string,
  paths: string[],
  mode: AgentPermissionMode,
  cwd: string,
  writableRoots: string[],
): boolean {
  if (mode === 'fullAccess') return true;
  if (kind === 'think') return paths.every((p) => isInsideRoots(cwd, p, [cwd]));
  // ACP makes locations optional, so a read without any can't be checked.
  if (kind === 'read' || kind === 'search') {
    return paths.length > 0 && paths.every((p) => isInsideRoots(cwd, p, [cwd]));
  }
  if (kind === 'edit' || kind === 'delete' || kind === 'move') {
    return (
      mode !== 'supervised' &&
      paths.length > 0 &&
      paths.every((p) => isInsideRoots(cwd, p, writableRoots))
    );
  }
  return false;
}

function spawnCopilot(args: string[], cwd: string): ChildProcessWithoutNullStreams {
  const exe = findSpawnableCli('copilot');
  if (!exe) {
    throw new Error(
      `GitHub Copilot CLI was not found. Install it (\`${INSTALL_HINT}\`), then run \`copilot login\`.`,
    );
  }
  return spawn(exe, ['--acp', '--no-auto-update', ...args], { cwd, windowsHide: true });
}

const INIT_PARAMS = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
};

function friendly(message: string): string {
  if (/auth|login|not logged in|unauthori[sz]ed/i.test(message)) {
    return `Copilot CLI is not signed in: run \`copilot login\` in a terminal. (${message})`;
  }
  return message;
}

export function parseCopilotModels(result: Json): AgentModelOption[] {
  const list = (result.models as { availableModels?: unknown } | undefined)?.availableModels;
  if (!Array.isArray(list)) return [];
  return list.flatMap((m) => {
    const r = m as { modelId?: unknown; name?: unknown };
    return typeof r.modelId === 'string'
      ? [{ id: r.modelId, label: typeof r.name === 'string' ? r.name : r.modelId, efforts: [] }]
      : [];
  });
}

let modelsPromise: Promise<AgentModelOption[]> | null = null;

// The model list comes with a new ACP session; ask once per server run and
// keep the last answer on disk, so the next start can answer from the cache
// while the probe refreshes it in the background.
async function loadModels(): Promise<AgentModelOption[]> {
  const cached = await fs
    .readFile(MODELS_CACHE, 'utf8')
    .then((s) => JSON.parse(s) as AgentModelOption[])
    .catch(() => null);
  const probe = (async () => {
    const child = spawnCopilot([], os.tmpdir());
    const rpc = createRpc(child);
    const timer = setTimeout(() => rpc.failAll(new Error('Copilot model probe timed out')), 30_000);
    try {
      await rpc.call('initialize', INIT_PARAMS);
      const models = parseCopilotModels(
        await rpc.call('session/new', { cwd: os.tmpdir(), mcpServers: [] }),
      );
      if (models.length) {
        await fs.mkdir(path.dirname(MODELS_CACHE), { recursive: true });
        await fs.writeFile(MODELS_CACHE, JSON.stringify(models));
      }
      return models;
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  })().catch(() => [] as AgentModelOption[]);
  if (cached?.length) return [DEFAULT_MODEL, ...cached];
  const fresh = await probe;
  return [DEFAULT_MODEL, ...fresh];
}

export function createCopilotProvider(): AgentProvider {
  return {
    id: 'copilot',
    name: 'Copilot',
    sdkPackage: null,
    cliCommand: 'copilot',
    // With --no-ask-user, questions travel as a tagged block in the reply.
    askInstruction: TEXT_QUESTIONS_INSTRUCTION,
    canRewind: false,
    models() {
      modelsPromise ??= loadModels().then((models) => {
        // Only Default means discovery failed (no CLI yet, signed out): retry on the next status.
        if (models.length <= 1) modelsPromise = null;
        return models;
      });
      return modelsPromise;
    },
    async run(opts: ProviderRunOptions): Promise<void> {
      const child = spawnCopilot(
        ['--no-ask-user', ...(opts.model ? ['--model', opts.model] : [])],
        opts.cwd,
      );
      let stderr = '';
      child.stderr.on('data', (c: Buffer) => {
        stderr = (stderr + c.toString('utf8')).slice(-2000);
      });
      const rpc = createRpc(
        child,
        (code) => new Error(friendly(stderr.trim() || `Copilot CLI exited (${code})`)),
      );
      const exited = new Promise<void>((resolve) => child.on('close', () => resolve()));

      let sessionId: string | null = null;
      let replaying = true;
      let text: { id: string; body: string } | null = null;
      const tools = new Map<string, string>();
      const closeText = (final: boolean) => {
        if (!text) return;
        const asked = final ? extractQuestionBlock(text.body) : null;
        opts.emit({ type: 'text-end', id: text.id, text: asked ? asked.text : text.body });
        if (asked) opts.emit({ type: 'questions', questions: asked.questions });
        text = null;
      };

      rpc.handleNotifications((method, params) => {
        if (method !== 'session/update' || replaying) return;
        const update = (params.update ?? {}) as Json;
        switch (update.sessionUpdate) {
          case 'agent_message_chunk': {
            const chunk = (update.content as { text?: unknown } | undefined)?.text;
            if (typeof chunk !== 'string' || !chunk) return;
            if (!text) {
              text = { id: newId('t'), body: '' };
              opts.emit({ type: 'text-start', id: text.id });
            }
            text.body += chunk;
            opts.emit({ type: 'text-delta', id: text.id, text: chunk });
            return;
          }
          case 'tool_call': {
            closeText(false);
            const key = String(update.toolCallId ?? newId('k'));
            const locations = Array.isArray(update.locations) ? update.locations : [];
            const paths = locations
              .map((l) => relativeToCwd(opts.cwd, (l as { path?: unknown }).path))
              .filter(Boolean);
            const raw = (update.rawInput ?? {}) as Json;
            const id = newId('c');
            tools.set(key, id);
            opts.emit({
              type: 'tool-start',
              id,
              name: String(update.kind ?? 'tool'),
              title: String(update.title ?? update.kind ?? 'Tool'),
              detail: clipDetail(paths.join(', ') || raw.command || raw.pattern || null),
            });
            if (update.status === 'completed' || update.status === 'failed') {
              opts.emit({ type: 'tool-end', id, ok: update.status === 'completed' });
              tools.delete(key);
            }
            return;
          }
          case 'tool_call_update': {
            const key = String(update.toolCallId ?? '');
            const id = tools.get(key);
            if (!id || (update.status !== 'completed' && update.status !== 'failed')) return;
            opts.emit({ type: 'tool-end', id, ok: update.status === 'completed' });
            tools.delete(key);
            return;
          }
          default:
            return;
        }
      });

      rpc.handleRequests(async (method, params) => {
        if (method !== 'session/request_permission') throw new Error(`unsupported: ${method}`);
        const call = (params.toolCall ?? {}) as Json;
        const options = (Array.isArray(params.options) ? params.options : []) as {
          optionId: string;
          kind: string;
        }[];
        const pick = (kind: string) => options.find((o) => o.kind === kind)?.optionId;
        const locations = Array.isArray(call.locations) ? call.locations : [];
        const paths = locations
          .map((l) => (l as { path?: unknown }).path)
          .filter((p): p is string => typeof p === 'string');
        const kind = String(call.kind ?? 'other');
        let allowed = copilotAutoAllow(
          kind,
          paths,
          opts.permissionMode,
          opts.cwd,
          opts.writableRoots,
        );
        if (!allowed) {
          const raw = (call.rawInput ?? {}) as Json;
          allowed = await opts.requestPermission({
            tool: kind,
            title: String(call.title ?? 'Copilot wants to use a tool'),
            detail: clipDetail(
              paths.map((p) => relativeToCwd(opts.cwd, p)).join(', ') ||
                raw.command ||
                raw.url ||
                null,
            ),
          });
        }
        const optionId = allowed ? pick('allow_once') : pick('reject_once');
        return optionId
          ? { outcome: { outcome: 'selected', optionId } }
          : { outcome: { outcome: 'cancelled' } };
      });

      const onAbort = () => {
        if (sessionId) rpc.notify('session/cancel', { sessionId });
        setTimeout(() => child.kill(), 3000).unref();
      };
      opts.signal.addEventListener('abort', onAbort, { once: true });

      try {
        await rpc.call('initialize', INIT_PARAMS);
        let resumeFailed: string | null = null;
        if (opts.resume) {
          try {
            await rpc.call('session/load', {
              sessionId: opts.resume,
              cwd: opts.cwd,
              mcpServers: [],
            });
            sessionId = opts.resume;
          } catch (err) {
            resumeFailed = err instanceof Error ? err.message : String(err);
          }
        }
        const fresh = !sessionId;
        if (!sessionId) {
          const created = await rpc.call('session/new', { cwd: opts.cwd, mcpServers: [] });
          sessionId = String(created.sessionId);
        }
        replaying = false;
        opts.emit({ type: 'session-id', id: sessionId });
        if (resumeFailed) {
          opts.emit({
            type: 'error',
            text: `Copilot couldn't resume this conversation (${resumeFailed}), so this reply starts a new one without the earlier messages.`,
          });
        }
        if (opts.signal.aborted) return;
        const input = fresh ? `${opts.systemPromptAppend}\n\n${opts.prompt}` : opts.prompt;
        const started = Date.now();
        const result = await rpc.call('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: input }],
        });
        closeText(true);
        for (const id of tools.values()) opts.emit({ type: 'tool-end', id, ok: false });
        if (result.stopReason === 'refusal') {
          opts.emit({ type: 'error', text: 'Copilot declined this request.' });
        } else if (result.stopReason === 'max_tokens') {
          opts.emit({ type: 'error', text: 'Copilot stopped: the reply hit its length limit.' });
        }
        opts.emit({ type: 'result', durationMs: Date.now() - started, costUsd: null });
      } catch (err) {
        closeText(false);
        if (opts.signal.aborted) return;
        throw new Error(friendly(err instanceof Error ? err.message : String(err)));
      } finally {
        opts.signal.removeEventListener('abort', onAbort);
        child.stdin.end();
        const timer = setTimeout(() => child.kill(), 2000);
        await exited;
        clearTimeout(timer);
      }
    },
  };
}
