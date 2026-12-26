import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleUnsaved, unsavedStatus } from '@/lib/unsaved';
import { cachedNotes, changeNotesPages, detachNotes } from './use-notes';

type Call = {
  url: string;
  body: { index?: number; text?: string; layout?: string } | undefined;
  reply: (ok: boolean | Response) => void;
};

let calls: Call[] = [];
let slide = 0;
let slideId = '';
let layout = 'L0';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const noteCalls = () => calls.filter((call) => call.url === '/__notes');

beforeEach(() => {
  calls = [];
  slideId = `deck-${++slide}`;
  layout = 'L0';
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.startsWith('/__notes?')) {
      return Promise.resolve(new Response(JSON.stringify({ layout }), { status: 200 }));
    }
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
      );
      calls.push({
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        reply: (ok) =>
          resolve(
            ok instanceof Response
              ? ok
              : new Response(JSON.stringify(ok ? { ok: true } : { error: 'boom' }), {
                  status: ok ? 200 : 500,
                }),
          ),
      });
    });
  });
});

afterEach(async () => {
  await settleUnsaved('abandon');
  vi.unstubAllGlobals();
});

async function failDetached(index: number, text: string) {
  detachNotes({ slideId, index }, text);
  await tick();
  noteCalls().at(-1)?.reply(false);
  await tick();
}

function change(order: number[], outcome: 'ok' | 'failed' | 'lost' = 'ok') {
  return changeNotesPages(slideId, () => ({
    order,
    apply: async () => {
      if (outcome !== 'failed') layout = 'L1';
      if (outcome !== 'ok') throw new Error('page op failed');
      return layout;
    },
    revert: () => {},
  }));
}

async function retry() {
  const before = noteCalls().length;
  const settled = settleUnsaved('save');
  await tick();
  const sent = noteCalls().slice(before);
  for (const call of sent) call.reply(true);
  await settled;
  return sent.map((call) => call.body);
}

describe('notes across page changes', () => {
  it.each([
    { after: [false, false], fail: false, expected: false },
    { after: [true, true], fail: false, expected: true },
    { after: [false, false], fail: true, expected: true },
  ])('refreshes a detached target on deletion: %o', async ({ after, fail, expected }) => {
    detachNotes({ slideId, index: 1, notesOwner: () => null, shared: true }, 'draft');
    await tick();
    noteCalls()[0].reply(false);
    await tick();
    const changed = changeNotesPages(slideId, () => ({
      order: [1, 2],
      sharing: { before: [true, true, after[1]], after },
      apply: async () => {
        if (fail) throw new Error('failed');
        return 'L1';
      },
      revert: () => {},
    }));
    if (fail) await expect(changed).rejects.toThrow('failed');
    else await changed;
    expect(await retry()).toMatchObject([
      { index: fail ? 1 : 0, shared: expected, hasOwnNotes: true, text: 'draft' },
    ]);
  });

  it('retains page note precedence when retrying a detached edit', async () => {
    detachNotes({ slideId, index: 1, notesOwner: () => null, shared: true }, 'second');
    await tick();
    noteCalls()[0].reply(false);
    await tick();
    await change([1, 0]);
    expect(await retry()).toEqual([
      { slideId, index: 0, hasOwnNotes: true, shared: true, text: 'second', layout: 'L1' },
    ]);
  });

  it('ignores stale component notes only after a successful clear and until reload', async () => {
    const target = { slideId, index: 0, notesOwner: () => null };
    detachNotes(target, '');
    await tick();
    noteCalls()[0].reply(false);
    await tick();
    expect(await retry()).toMatchObject([{ hasOwnNotes: true }]);

    detachNotes(target, 'replacement');
    await tick();
    expect(noteCalls()[2].body).toMatchObject({ hasOwnNotes: false });
    noteCalls()[2].reply(true);
    await tick();

    detachNotes({ ...target, notesOwner: () => null }, 'after reload');
    await tick();
    expect(noteCalls()[3].body).toMatchObject({ hasOwnNotes: true });
    noteCalls()[3].reply(true);
    await tick();
  });

  it('retries a failed write on the page it was left on after a reorder', async () => {
    await failDetached(1, 'second');
    await change([1, 0]);
    expect(cachedNotes(slideId, 0)).toBe('second');
    expect(cachedNotes(slideId, 1)).toBeUndefined();
    expect(await retry()).toEqual([
      { slideId, index: 0, hasOwnNotes: false, text: 'second', layout: 'L1' },
    ]);
  });

  it('drops a failed write whose page was deleted', async () => {
    await failDetached(1, 'gone');
    await change([0, 2]);
    expect(cachedNotes(slideId, 1)).toBeUndefined();
    expect(unsavedStatus().pending).toBe(false);
    expect(await retry()).toEqual([]);
  });

  it('shifts later pages down after a delete', async () => {
    await failDetached(2, 'third');
    await change([0, 2]);
    expect(await retry()).toEqual([
      { slideId, index: 1, hasOwnNotes: false, text: 'third', layout: 'L1' },
    ]);
  });

  it('copies saved notes to a duplicated page and shifts later retries', async () => {
    detachNotes({ slideId, index: 0 }, 'first');
    await tick();
    noteCalls()[0].reply(true);
    await tick();
    await failDetached(1, 'second');

    await change([0, 0, 1]);
    expect(cachedNotes(slideId, 0)).toBe('first');
    expect(cachedNotes(slideId, 1)).toBe('first');
    expect(cachedNotes(slideId, 2)).toBe('second');
    expect(await retry()).toEqual([
      { slideId, index: 2, hasOwnNotes: false, text: 'second', layout: 'L1' },
    ]);
  });

  it('restores retries and cached notes when the page change fails', async () => {
    detachNotes({ slideId, index: 0 }, 'kept');
    await tick();
    noteCalls()[0].reply(true);
    await tick();
    await failDetached(1, 'second');

    await expect(change([0], 'failed')).rejects.toThrow('page op failed');
    expect(cachedNotes(slideId, 0)).toBe('kept');
    expect(cachedNotes(slideId, 1)).toBe('second');
    expect(await retry()).toEqual([
      { slideId, index: 1, hasOwnNotes: false, text: 'second', layout: 'L0' },
    ]);
  });

  it('keeps retries on the moved pages when a failed page change landed anyway', async () => {
    await failDetached(1, 'second');
    expect(await change([1, 0], 'lost')).toBe(true);
    expect(cachedNotes(slideId, 0)).toBe('second');
    expect(await retry()).toEqual([
      { slideId, index: 0, hasOwnNotes: false, text: 'second', layout: 'L1' },
    ]);
  });

  it('sends a write held by a page change against the changed page list', async () => {
    detachNotes({ slideId, index: 0 }, 'first');
    await tick();
    const stale = noteCalls()[0];
    expect(stale.body?.layout).toBe('L0');
    stale.reply(true);
    await change([1, 0]);
    detachNotes({ slideId, index: 1 }, 'again');
    await tick();
    expect(noteCalls()[1].body).toEqual({
      slideId,
      index: 1,
      hasOwnNotes: false,
      text: 'again',
      layout: 'L1',
    });
  });

  it('keeps text unsaved when the server refuses it for a changed page list', async () => {
    detachNotes({ slideId, index: 0 }, 'typed');
    await tick();
    noteCalls()
      .at(-1)
      ?.reply(
        new Response(JSON.stringify({ error: 'pages changed', layout: 'L9' }), { status: 409 }),
      );
    await tick();
    expect(unsavedStatus().pending).toBe(true);
    expect(await retry()).toEqual([
      { slideId, index: 0, hasOwnNotes: false, text: 'typed', layout: 'L9' },
    ]);
  });

  it('waits for a write in flight before planning the change', async () => {
    detachNotes({ slideId, index: 1 }, 'landing');
    await tick();
    const plan = vi.fn(() => ({ order: [1, 0], apply: async () => layout, revert: () => {} }));
    const changed = changeNotesPages(slideId, plan);
    await tick();
    expect(plan).not.toHaveBeenCalled();

    noteCalls()[0].reply(true);
    expect(await changed).toBe(true);
    expect(plan).toHaveBeenCalledOnce();
    expect(cachedNotes(slideId, 0)).toBe('landing');
  });

  it('holds a write made during a page change until it settles', async () => {
    let finish = () => {};
    const first = changeNotesPages(slideId, () => ({
      order: [1, 0],
      apply: () =>
        new Promise<string>((resolve) => {
          finish = () => {
            layout = 'L1';
            resolve(layout);
          };
        }),
      revert: () => {},
    }));
    await tick();
    detachNotes({ slideId, index: 1 }, 'typed');
    const plan = vi.fn(() => ({ order: [1, 0], apply: async () => layout, revert: () => {} }));
    const second = changeNotesPages(slideId, plan);
    await tick();
    expect(noteCalls()).toEqual([]);

    finish();
    await first;
    await tick();
    expect(noteCalls().map((call) => call.body)).toEqual([
      { slideId, index: 1, hasOwnNotes: false, text: 'typed', layout: 'L1' },
    ]);
    expect(plan).not.toHaveBeenCalled();

    noteCalls()[0].reply(true);
    await second;
    expect(cachedNotes(slideId, 0)).toBe('typed');
  });
});
