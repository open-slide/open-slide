import { EventEmitter } from 'node:events';
import path from 'node:path';
import * as readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest, ProviderEvent, ProviderRunOptions } from '../provider.ts';
import {
  copilotAutoAllow,
  createCopilotProvider,
  createRpc,
  parseCopilotModels,
} from './copilot.ts';

const spawned = vi.hoisted(() => ({
  calls: [] as { file: string; args: string[] }[],
  agent: null as null | ((msg: Rpc, peer: Peer) => void | Promise<void>),
}));

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: (file: string, args: string[]) => {
    spawned.calls.push({ file, args });
    return fakeCopilot((msg, peer) => spawned.agent?.(msg, peer));
  },
}));

vi.mock('../detect.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../detect.ts')>()),
  findSpawnableCli: () => '/usr/local/bin/copilot',
}));

// No model cache on disk, so every discovery goes to the (fake) CLI.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const fs = {
    ...actual,
    readFile: async () => {
      throw new Error('no cache');
    },
    mkdir: async () => undefined,
    writeFile: async () => undefined,
  };
  return { ...fs, default: fs };
});

type Rpc = {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
};

type Peer = {
  send: (msg: Rpc) => void;
  // Sends a request to open-slide and resolves with its answer.
  ask: (method: string, params: Record<string, unknown>) => Promise<Rpc>;
  exit: (code?: number) => void;
};

// A stand-in for `copilot --acp`: newline-delimited JSON-RPC over stdio.
function fakeCopilot(agent: (msg: Rpc, peer: Peer) => void | Promise<void>) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let closed = false;
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr,
    kill: () => close(null),
  });
  const close = (code: number | null) => {
    if (closed) return;
    closed = true;
    child.emit('close', code);
  };
  const waiting = new Map<number | string, (msg: Rpc) => void>();
  let nextId = 1000;
  const peer: Peer = {
    send: (msg) => stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`),
    ask: (method, params) =>
      new Promise((resolve) => {
        const id = nextId++;
        waiting.set(id, resolve);
        peer.send({ id, method, params });
      }),
    exit: (code = 1) => close(code),
  };
  const lines = readline.createInterface({ input: stdin });
  // readline re-emits input errors; the fake CLI side has nothing to do with them.
  lines.on('error', () => {});
  lines.on('line', (line) => {
    const msg = JSON.parse(line) as Rpc;
    if (!msg.method && msg.id !== undefined && waiting.has(msg.id)) {
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
      return;
    }
    void agent(msg, peer);
  });
  stdin.on('finish', () => close(0));
  return child;
}

const cwd = path.resolve('/ws');
const slides = path.join(cwd, 'slides');

function runOptions(overrides: Partial<ProviderRunOptions> = {}) {
  const events: ProviderEvent[] = [];
  const permissions: PermissionRequest[] = [];
  const opts: ProviderRunOptions = {
    cwd,
    writableRoots: [slides],
    prompt: 'Make the title bigger',
    systemPromptAppend: 'SYSTEM',
    resume: null,
    resumeAt: null,
    model: null,
    effort: null,
    permissionMode: 'auto',
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    askUser: async () => null,
    requestPermission: async (request) => {
      permissions.push(request);
      return true;
    },
    ...overrides,
  };
  return { opts, events, permissions };
}

function update(sessionId: string, value: Record<string, unknown>): Rpc {
  return { method: 'session/update', params: { sessionId, update: value } };
}

beforeEach(() => {
  spawned.calls = [];
  spawned.agent = null;
});

describe('copilotAutoAllow', () => {
  const inSlides = path.join(slides, 'deck', 'index.tsx');
  const config = path.join(cwd, 'package.json');
  const outside = path.resolve('/etc/hosts');

  it('lets reads inside the workspace through', () => {
    expect(copilotAutoAllow('read', [config], 'supervised', cwd, [slides])).toBe(true);
    expect(copilotAutoAllow('search', [cwd], 'supervised', cwd, [slides])).toBe(true);
    expect(copilotAutoAllow('read', [outside], 'auto', cwd, [slides])).toBe(false);
  });

  it('asks about reads that name no file', () => {
    expect(copilotAutoAllow('read', [], 'auto', cwd, [slides])).toBe(false);
    expect(copilotAutoAllow('search', [], 'auto', cwd, [slides])).toBe(false);
    expect(copilotAutoAllow('think', [], 'supervised', cwd, [slides])).toBe(true);
  });

  it('lets edits inside the writable roots through unless supervised', () => {
    expect(copilotAutoAllow('edit', [inSlides], 'acceptEdits', cwd, [slides])).toBe(true);
    expect(copilotAutoAllow('edit', [inSlides], 'auto', cwd, [slides])).toBe(true);
    expect(copilotAutoAllow('edit', [inSlides], 'supervised', cwd, [slides])).toBe(false);
  });

  it('asks about edits outside the writable roots or without a path', () => {
    expect(copilotAutoAllow('edit', [config], 'auto', cwd, [slides])).toBe(false);
    expect(copilotAutoAllow('delete', [inSlides, config], 'auto', cwd, [slides])).toBe(false);
    expect(copilotAutoAllow('edit', [], 'auto', cwd, [slides])).toBe(false);
  });

  it('asks about commands and other tools', () => {
    expect(copilotAutoAllow('execute', [], 'auto', cwd, [slides])).toBe(false);
    expect(copilotAutoAllow('fetch', [], 'acceptEdits', cwd, [slides])).toBe(false);
  });

  it('allows everything in full access', () => {
    expect(copilotAutoAllow('execute', [], 'fullAccess', cwd, [slides])).toBe(true);
    expect(copilotAutoAllow('edit', [outside], 'fullAccess', cwd, [slides])).toBe(true);
  });
});

describe('parseCopilotModels', () => {
  it('reads the models a new session offers', () => {
    expect(
      parseCopilotModels({
        sessionId: 's1',
        models: {
          currentModelId: 'gpt-5',
          availableModels: [
            { modelId: 'gpt-5', name: 'GPT-5' },
            { modelId: 'claude-sonnet-4.5' },
            { name: 'no id' },
          ],
        },
      }),
    ).toEqual([
      { id: 'gpt-5', label: 'GPT-5', efforts: [] },
      { id: 'claude-sonnet-4.5', label: 'claude-sonnet-4.5', efforts: [] },
    ]);
  });

  it('returns nothing when the session lists no models', () => {
    expect(parseCopilotModels({ sessionId: 's1' })).toEqual([]);
  });
});

describe('createRpc', () => {
  it('matches responses to calls and answers requests from the agent', async () => {
    const rpc = createRpc(
      fakeCopilot(async (msg, peer) => {
        if (msg.method === 'initialize') peer.send({ id: msg.id, result: { protocolVersion: 1 } });
        if (msg.method === 'session/new') peer.send({ id: msg.id, error: { message: 'boom' } });
        if (msg.method === 'ping') {
          const answer = await peer.ask('fs/read_text_file', { path: 'x' });
          peer.send({ id: msg.id, result: { answer: answer.error?.message ?? answer.result } });
        }
      }) as never,
    );
    rpc.handleRequests(async () => {
      throw new Error('not supported here');
    });

    await expect(rpc.call('initialize', {})).resolves.toEqual({ protocolVersion: 1 });
    await expect(rpc.call('session/new', {})).rejects.toThrow('boom');
    await expect(rpc.call('ping', {})).resolves.toEqual({ answer: 'not supported here' });
  });

  it('rejects pending calls when the process goes away', async () => {
    const rpc = createRpc(fakeCopilot(() => {}) as never);
    const pending = rpc.call('session/prompt', {});
    rpc.failAll(new Error('Copilot CLI exited (1)'));
    await expect(pending).rejects.toThrow('Copilot CLI exited (1)');
  });

  it('rejects calls made after the process exited', async () => {
    const child = fakeCopilot(() => {});
    const rpc = createRpc(child as never);
    child.kill();
    await expect(rpc.call('session/new', {})).rejects.toThrow('Copilot CLI exited (null)');
  });

  it('turns a broken stdin pipe into a rejected call instead of a crash', async () => {
    const child = fakeCopilot(() => {});
    const rpc = createRpc(child as never);
    const pending = rpc.call('session/prompt', {});
    child.stdin.emit('error', new Error('write EPIPE'));
    await expect(pending).rejects.toThrow('write EPIPE');
  });
});

// Answers the ACP handshake and hands each prompt to `onPrompt`.
function agentWith(onPrompt: (msg: Rpc, peer: Peer) => void | Promise<void>) {
  return async (msg: Rpc, peer: Peer) => {
    if (msg.method === 'initialize') return peer.send({ id: msg.id, result: {} });
    if (msg.method === 'session/new') return peer.send({ id: msg.id, result: { sessionId: 's1' } });
    if (msg.method === 'session/prompt') await onPrompt(msg, peer);
  };
}

const permissionOptions = [
  { optionId: 'yes', kind: 'allow_once' },
  { optionId: 'no', kind: 'reject_once' },
];

describe('createCopilotProvider run', () => {
  it('streams a turn and asks before editing outside the writable roots', async () => {
    const prompts: unknown[] = [];
    let answer: Rpc | undefined;
    spawned.agent = agentWith(async (msg, peer) => {
      prompts.push(msg.params?.prompt);
      peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text: 'On ' } }));
      peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text: 'it.' } }));
      const toolCall = {
        toolCallId: 'tc1',
        kind: 'edit',
        title: 'Edit package.json',
        locations: [{ path: path.join(cwd, 'package.json') }],
      };
      peer.send(update('s1', { sessionUpdate: 'tool_call', status: 'pending', ...toolCall }));
      answer = await peer.ask('session/request_permission', {
        sessionId: 's1',
        toolCall,
        options: permissionOptions,
      });
      peer.send(
        update('s1', { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed' }),
      );
      peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text: 'Done.' } }));
      peer.send({ id: msg.id, result: { stopReason: 'end_turn' } });
    });
    const { opts, events, permissions } = runOptions({ model: 'gpt-5' });

    await createCopilotProvider().run(opts);

    expect(spawned.calls[0]?.args).toEqual([
      '--acp',
      '--no-auto-update',
      '--no-ask-user',
      '--model',
      'gpt-5',
    ]);
    expect(prompts).toEqual([[{ type: 'text', text: 'SYSTEM\n\nMake the title bigger' }]]);
    expect(permissions).toEqual([
      { tool: 'edit', title: 'Edit package.json', detail: 'package.json' },
    ]);
    expect(answer?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });

    const toolId = events.find((e) => e.type === 'tool-start')?.id;
    expect(events).toEqual([
      { type: 'session-id', id: 's1' },
      { type: 'text-start', id: expect.any(String) },
      { type: 'text-delta', id: expect.any(String), text: 'On ' },
      { type: 'text-delta', id: expect.any(String), text: 'it.' },
      { type: 'text-end', id: expect.any(String), text: 'On it.' },
      {
        type: 'tool-start',
        id: toolId,
        name: 'edit',
        title: 'Edit package.json',
        detail: 'package.json',
      },
      { type: 'tool-end', id: toolId, ok: true },
      { type: 'text-start', id: expect.any(String) },
      { type: 'text-delta', id: expect.any(String), text: 'Done.' },
      { type: 'text-end', id: expect.any(String), text: 'Done.' },
      { type: 'result', durationMs: expect.any(Number), costUsd: null },
    ]);
  });

  it('rejects the tool call when the user says no', async () => {
    let answer: Rpc | undefined;
    spawned.agent = agentWith(async (msg, peer) => {
      answer = await peer.ask('session/request_permission', {
        sessionId: 's1',
        toolCall: {
          toolCallId: 'tc1',
          kind: 'execute',
          title: 'Run npm install',
          rawInput: { command: 'npm install' },
        },
        options: permissionOptions,
      });
      peer.send({ id: msg.id, result: { stopReason: 'end_turn' } });
    });
    const requestPermission = vi.fn(async () => false);
    const { opts } = runOptions({ requestPermission });

    await createCopilotProvider().run(opts);

    expect(requestPermission).toHaveBeenCalledWith({
      tool: 'execute',
      title: 'Run npm install',
      detail: 'npm install',
    });
    expect(answer?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
  });

  it('resumes a session without replaying its history or repeating the system prompt', async () => {
    const prompts: unknown[] = [];
    spawned.agent = async (msg, peer) => {
      if (msg.method === 'initialize') return peer.send({ id: msg.id, result: {} });
      if (msg.method === 'session/load') {
        peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text: 'old' } }));
        return peer.send({ id: msg.id, result: {} });
      }
      if (msg.method !== 'session/prompt') return;
      prompts.push(msg.params?.prompt);
      peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text: 'new' } }));
      peer.send({ id: msg.id, result: { stopReason: 'end_turn' } });
    };
    const { opts, events } = runOptions({ resume: 's1' });

    await createCopilotProvider().run(opts);

    expect(prompts).toEqual([[{ type: 'text', text: 'Make the title bigger' }]]);
    expect(events.filter((e) => e.type === 'text-end')).toEqual([
      { type: 'text-end', id: expect.any(String), text: 'new' },
    ]);
  });

  it('turns a trailing question block into questions', async () => {
    const block =
      '<open-slide-questions>[{"header":"Pages","question":"How many pages?","multiSelect":false,"options":[{"label":"5"},{"label":"10"}]}]</open-slide-questions>';
    spawned.agent = agentWith((msg, peer) => {
      const text = `A few questions.\n${block}`;
      peer.send(update('s1', { sessionUpdate: 'agent_message_chunk', content: { text } }));
      peer.send({ id: msg.id, result: { stopReason: 'end_turn' } });
    });
    const { opts, events } = runOptions();

    await createCopilotProvider().run(opts);

    expect(events.find((e) => e.type === 'text-end')).toMatchObject({ text: 'A few questions.' });
    expect(events.find((e) => e.type === 'questions')).toMatchObject({
      questions: [{ question: 'How many pages?', options: [{ label: '5' }, { label: '10' }] }],
    });
  });

  it('tells the user to sign in when the CLI reports an auth error', async () => {
    spawned.agent = async (msg, peer) => {
      if (msg.method === 'initialize') return peer.send({ id: msg.id, result: {} });
      if (msg.method === 'session/new') {
        peer.send({ id: msg.id, error: { message: 'Not logged in' } });
      }
    };
    const { opts } = runOptions();

    await expect(createCopilotProvider().run(opts)).rejects.toThrow(/run `copilot login`/);
  });

  it('does not send the prompt when the turn was stopped during the handshake', async () => {
    const controller = new AbortController();
    const methods: string[] = [];
    spawned.agent = async (msg, peer) => {
      if (msg.method) methods.push(msg.method);
      if (msg.method === 'initialize') {
        controller.abort();
        peer.send({ id: msg.id, result: {} });
      }
      if (msg.method === 'session/new') peer.send({ id: msg.id, result: { sessionId: 's1' } });
    };
    const { opts, events } = runOptions({ signal: controller.signal });

    await createCopilotProvider().run(opts);

    expect(methods).not.toContain('session/prompt');
    expect(events.some((e) => e.type === 'result')).toBe(false);
  });

  it('says so when a resume fails and starts over with the system prompt', async () => {
    const prompts: unknown[] = [];
    spawned.agent = async (msg, peer) => {
      if (msg.method === 'session/load') {
        return peer.send({ id: msg.id, error: { message: 'Session s0 not found' } });
      }
      await agentWith((prompt, p) => {
        prompts.push(prompt.params?.prompt);
        p.send({ id: prompt.id, result: { stopReason: 'end_turn' } });
      })(msg, peer);
    };
    const { opts, events } = runOptions({ resume: 's0' });

    await createCopilotProvider().run(opts);

    expect(events[0]).toEqual({ type: 'session-id', id: 's1' });
    expect(events[1]).toMatchObject({
      type: 'error',
      text: expect.stringContaining("couldn't resume this conversation (Session s0 not found)"),
    });
    expect(prompts).toEqual([[{ type: 'text', text: 'SYSTEM\n\nMake the title bigger' }]]);
  });
});

describe('createCopilotProvider models', () => {
  it('tries model discovery again after a probe that ended early', async () => {
    const provider = createCopilotProvider();
    spawned.agent = (msg, peer) => {
      if (msg.method === 'initialize') peer.exit();
    };
    expect(await provider.models()).toEqual([{ id: '', label: 'Default', efforts: [] }]);

    spawned.agent = (msg, peer) => {
      if (msg.method === 'initialize') peer.send({ id: msg.id, result: {} });
      if (msg.method === 'session/new') {
        peer.send({
          id: msg.id,
          result: { sessionId: 'probe', models: { availableModels: [{ modelId: 'gpt-5' }] } },
        });
      }
    };
    expect((await provider.models()).map((m) => m.id)).toEqual(['', 'gpt-5']);
    expect(spawned.calls).toHaveLength(2);
  });
});
