import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProvider } from './provider.ts';
import { agentStatus } from './status.ts';

const cli = vi.hoisted(() => ({ onPath: null as string | null, spawnable: null as string | null }));

vi.mock('./detect.ts', () => ({
  findOnPath: () => cli.onPath,
  findSpawnableCli: () => cli.spawnable,
  commandVersion: async () => '1.0.0',
  resolveAgentPackage: (_cwd: string, name: string) =>
    name === 'installed-sdk' ? { version: '2.0.0' } : null,
}));

function provider(id: AgentProvider['id'], sdkPackage: string | null): AgentProvider {
  return {
    id,
    name: id,
    sdkPackage,
    cliCommand: id,
    askInstruction: '',
    canRewind: false,
    models: async () => [],
    run: async () => {},
  };
}

async function statusOf(sdkPackage: string | null) {
  const p = provider('copilot', sdkPackage);
  const status = await agentStatus('/ws', { claude: p, codex: p, copilot: p }, 'pnpm');
  return status.providers[0];
}

beforeEach(() => {
  cli.onPath = null;
  cli.spawnable = null;
});

describe('agentStatus', () => {
  it('reports an SDK provider ready once its SDK is installed', async () => {
    cli.onPath = '/bin/claude';
    expect(await statusOf('installed-sdk')).toMatchObject({
      sdkVersion: '2.0.0',
      cliFound: true,
      cliVersion: '1.0.0',
      ready: true,
    });
    expect(await statusOf('missing-sdk')).toMatchObject({ cliFound: true, ready: false });
  });

  it('reports a provider without an SDK ready once its CLI can be spawned', async () => {
    cli.onPath = '/bin/copilot';
    cli.spawnable = '/bin/copilot';
    expect(await statusOf(null)).toMatchObject({
      sdkPackage: null,
      sdkVersion: null,
      cliFound: true,
      ready: true,
    });
  });

  it('does not count a CLI that can only be run through a shell shim', async () => {
    cli.onPath = 'C:\\npm\\copilot.cmd';
    expect(await statusOf(null)).toMatchObject({ cliFound: false, ready: false });
  });

  it("reports the dev server's platform for install hints", async () => {
    const p = provider('copilot', null);
    const status = await agentStatus('/ws', { claude: p, codex: p, copilot: p }, 'pnpm');
    expect(status.platform).toBe(process.platform);
  });
});
