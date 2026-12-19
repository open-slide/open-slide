import { writeFile } from 'node:fs/promises';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  deleteSlide,
  duplicateSlide,
  editorCanvas,
  openSlide,
  readSlideSource,
  slideSourcePath,
  TINY_PNG,
} from './helpers.ts';

const DECK = `import type { Page, SlideMeta } from '@open-slide/core';
export const meta: SlideMeta = { title: 'Create', createdAt: '2026-01-01T00:00:00.000Z' };
const fill = { width: '100%', height: '100%', position: 'relative', background: '#14213d', color: 'white', fontFamily: 'system-ui', fontSize: 32 } as const;
const First: Page = () => (
  <div style={fill}>
    <div style={{ position: 'absolute', left: 120, top: 160, width: 240, height: 160, background: '#2a9d8f', padding: 20 }}>First block</div>
    <div style={{ position: 'absolute', left: 1120, top: 660, width: 240, height: 160, background: '#805ad5', padding: 20 }}>Third block</div>
  </div>
);
const Second: Page = () => (
  <div style={fill}>
    <h1 style={{ margin: 0, padding: 120 }}>Second page</h1>
  </div>
);
export const notes: (string | undefined)[] = ['first note', 'second note'];
export default [First, Second] satisfies Page[];
`;

function count(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

async function pollSource(slideId: string, check: (source: string) => boolean, message: string) {
  await expect
    .poll(async () => check(await readSlideSource(slideId)), { message, timeout: 15_000 })
    .toBe(true);
}

// Synthetic clipboard events carry their own DataTransfer, so the round trip
// does not depend on the host clipboard or its permissions.
async function clipboardEvent(page: Page, type: 'copy' | 'cut' | 'paste') {
  await page.evaluate((eventType) => {
    const holder = window as unknown as { __clip?: DataTransfer };
    if (eventType !== 'paste') holder.__clip = new DataTransfer();
    document.body.dispatchEvent(
      new ClipboardEvent(eventType, {
        clipboardData: holder.__clip ?? new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    );
  }, type);
}

test.describe('creating content without an agent', () => {
  const createdSlides: string[] = [];

  test.afterEach(async ({ page, request }) => {
    await page.close();
    for (const id of createdSlides.splice(0)) await deleteSlide(request, id);
  });

  async function open(page: Page, request: APIRequestContext, slideId: string) {
    createdSlides.push(slideId);
    await duplicateSlide(request, 'edit-target', slideId);
    await writeFile(slideSourcePath(slideId), DECK);
    await openSlide(page, slideId);
    await expect(editorCanvas(page).getByText('First block', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    return {
      first: editorCanvas(page).getByText('First block', { exact: true }),
      third: editorCanvas(page).getByText('Third block', { exact: true }),
    };
  }

  test('a new text box opens for typing and lands in the source', async ({ page, request }) => {
    await open(page, request, 'create-text');
    await page.locator('[data-insert-toolbar]').getByRole('button', { name: 'Add text' }).click();
    const editing = editorCanvas(page).locator('[data-slide-editing="true"]');
    await expect(editing).toHaveText('Text');
    await page.keyboard.type('Quarterly results');
    await expect(editing).toHaveText('Quarterly results');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await pollSource(
      'create-text',
      (source) => /position: 'absolute'[^>]*>Quarterly results<\/div>/.test(source),
      'typed text is saved into the inserted element',
    );
    expect(count(await readSlideSource('create-text'), 'First block')).toBe(1);
  });

  test('a shape is inserted, selected, and undone as one step', async ({ page, request }) => {
    await open(page, request, 'create-shape');
    const before = await readSlideSource('create-shape');
    await page.keyboard.press('r');
    await pollSource(
      'create-shape',
      (source) => source.includes("backgroundColor: '#3b82f6'"),
      'rectangle is written to the source',
    );
    await expect(page.locator('[data-selection-frame]')).toHaveCount(1);
    await expect(page.locator('[data-resize-handle]')).toHaveCount(8);

    await page.keyboard.press('ControlOrMeta+z');
    await pollSource('create-shape', (source) => source === before, 'undo restores the source');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await pollSource(
      'create-shape',
      (source) => source.includes("backgroundColor: '#3b82f6'"),
      'redo writes the rectangle again',
    );
  });

  test('duplicate offsets a floating copy and keeps pending edits', async ({ page, request }) => {
    const { first } = await open(page, request, 'create-duplicate');
    await first.click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ControlOrMeta+d');
    await pollSource(
      'create-duplicate',
      (source) => count(source, 'First block') === 2,
      'the block is duplicated',
    );
    const source = await readSlideSource('create-duplicate');
    expect(source).toContain("translate: '1px 0px' }}>First block");
    expect(source).toContain("translate: '21px 20px' }}>First block");
    await expect(editorCanvas(page).getByText('First block', { exact: true })).toHaveCount(2);
    await expect(page.locator('[data-selection-frame]')).toHaveCount(1);

    await page.keyboard.press('ControlOrMeta+z');
    await pollSource(
      'create-duplicate',
      (next) => count(next, 'First block') === 1 && next.includes("translate: '1px 0px'"),
      'undo removes only the copy',
    );
  });

  test('copy and paste carries an element to another page', async ({ page, request }) => {
    const { first } = await open(page, request, 'create-paste');
    await first.click();
    await clipboardEvent(page, 'copy');
    await page.getByRole('button', { name: 'Go to page 2' }).click();
    await expect(editorCanvas(page).getByText('Second page', { exact: true })).toBeVisible();
    await clipboardEvent(page, 'paste');
    await pollSource(
      'create-paste',
      (source) => count(source, 'First block') === 2,
      'the block is pasted',
    );
    const source = await readSlideSource('create-paste');
    expect(source.indexOf('First block', source.indexOf('const Second'))).toBeGreaterThan(0);
    await expect(editorCanvas(page).getByText('First block', { exact: true })).toBeVisible();
  });

  test('cut removes the element once saved and pastes it back', async ({ page, request }) => {
    const { first } = await open(page, request, 'create-cut');
    await first.click();
    await clipboardEvent(page, 'cut');
    await expect(first).toBeHidden();
    await page.getByRole('button', { name: 'Go to page 2' }).click();
    await expect(editorCanvas(page).getByText('Second page', { exact: true })).toBeVisible();
    await clipboardEvent(page, 'paste');
    await pollSource(
      'create-cut',
      (source) =>
        count(source, 'First block') === 1 &&
        source.indexOf('First block') > source.indexOf('const Second'),
      'the block moved to the second page',
    );
  });

  test('the canvas context menu acts on the element under the pointer', async ({
    page,
    request,
  }) => {
    const { third } = await open(page, request, 'create-menu');
    await third.click({ button: 'right' });
    const menu = page.locator('[data-canvas-menu]');
    await expect(menu).toBeVisible();
    await expect(page.locator('[data-selection-frame]')).toHaveCount(1);
    await menu.getByRole('menuitem', { name: /Duplicate/ }).click();
    await pollSource(
      'create-menu',
      (source) => count(source, 'Third block') === 2,
      'the menu duplicated the block',
    );
  });

  test('option-drag drops a copy and leaves the original in place', async ({ page, request }) => {
    const { first } = await open(page, request, 'create-option-drag');
    const box = await first.boundingBox();
    if (!box) throw new Error('block has no bounding box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 90, { steps: 6 });
    await page.keyboard.down('Alt');
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await pollSource(
      'create-option-drag',
      (source) => count(source, 'First block') === 2,
      'the dragged copy is written',
    );
    const blocks = editorCanvas(page).getByText('First block', { exact: true });
    await expect(blocks).toHaveCount(2);
    const original = await blocks.first().boundingBox();
    expect(Math.abs((original?.x ?? 0) - box.x)).toBeLessThan(1.5);
    expect(Math.abs((original?.y ?? 0) - box.y)).toBeLessThan(1.5);
  });

  test('appearance controls write opacity and a border', async ({ page, request }) => {
    const { first } = await open(page, request, 'create-appearance');
    await first.click();
    const panel = page.locator('aside[data-inspector-ui]');
    const opacity = panel.getByLabel('Opacity', { exact: true });
    await opacity.fill('50');
    await opacity.press('Enter');
    await panel.getByRole('button', { name: 'Add Border', exact: true }).click();
    const borderWidth = panel.getByLabel('Border width', { exact: true });
    await borderWidth.fill('4');
    await borderWidth.press('Enter');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await pollSource(
      'create-appearance',
      (source) =>
        source.includes("opacity: '0.5'") &&
        source.includes("borderStyle: 'solid'") &&
        source.includes("borderWidth: '4px'"),
      'appearance is saved',
    );
  });

  test('duplicating a layout-positioned element keeps it in the layout', async ({
    page,
    request,
  }) => {
    await open(page, request, 'create-flow');
    await page.getByRole('button', { name: 'Go to page 2' }).click();
    const heading = editorCanvas(page).getByText('Second page', { exact: true });
    await heading.click();
    await page.keyboard.press('ControlOrMeta+d');
    await pollSource(
      'create-flow',
      (source) => count(source, '<h1 style={{ margin: 0, padding: 120 }}>Second page</h1>') === 2,
      'the heading is duplicated without an offset',
    );
    await expect(heading).toHaveCount(2);
    const [top, bottom] = await Promise.all([
      heading.first().boundingBox(),
      heading.last().boundingBox(),
    ]);
    expect(bottom?.y ?? 0).toBeGreaterThan((top?.y ?? 0) + (top?.height ?? 0) - 1);
  });

  test('pasted plain text becomes a text box', async ({ page, request }) => {
    await open(page, request, 'create-paste-text');
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Line one\nLine {two}');
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await pollSource(
      'create-paste-text',
      (source) => source.includes(">Line one<br />{'Line {two}'}</div>"),
      'the pasted text is written as a text box',
    );
    await expect(editorCanvas(page).getByText('Line {two}')).toBeVisible();
  });

  test('an image from the picker is inserted with its import', async ({ page, request }) => {
    await open(page, request, 'create-image');
    const upload = await request.post('/__assets/create-image/dot.png', {
      data: TINY_PNG,
      headers: { 'content-type': 'image/png' },
    });
    expect(upload.ok()).toBe(true);
    await page.locator('[data-insert-toolbar]').getByRole('button', { name: 'Add image' }).click();
    await page.getByRole('dialog').locator('button', { hasText: 'dot.png' }).click();
    await pollSource(
      'create-image',
      (source) =>
        source.includes("import dot from './assets/dot.png';") &&
        /<img src=\{dot\} alt="" style=\{\{ position: 'absolute'/.test(source),
      'the image element and its import are written',
    );
    await expect(editorCanvas(page).locator('img')).toBeVisible();
    await expect(page.locator('[data-selection-frame]')).toHaveCount(1);
  });

  test('a dropped image file is uploaded and placed', async ({ page, request }) => {
    await open(page, request, 'create-drop');
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'Dropped.PNG', { type: 'image/png' }));
      document
        .querySelector('main[data-inspector-root]')
        ?.dispatchEvent(
          new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
        );
    }, TINY_PNG.toString('base64'));
    await pollSource(
      'create-drop',
      (source) => source.includes("from './assets/Dropped.png';") && source.includes('<img src={'),
      'the dropped image is written',
    );
  });

  test('tab walks the objects and brackets restack them', async ({ page, request }) => {
    const { first, third } = await open(page, request, 'create-keys');
    await first.click();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Delete');
    await expect(third).toBeHidden();
    await expect(first).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(third).toBeVisible();

    await first.click();
    await page.keyboard.press('ControlOrMeta+BracketRight');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await pollSource(
      'create-keys',
      (source) => /zIndex: '1' \}\}>First block/.test(source),
      'the block moved forward in the stack',
    );
  });

  test('a new page follows the current one and a duplicate is independent', async ({
    page,
    request,
  }) => {
    await open(page, request, 'create-pages');
    await page.getByRole('button', { name: 'New page', exact: true }).click();
    await pollSource(
      'create-pages',
      (source) => source.includes('export default [First, Page3, Second] satisfies Page[];'),
      'the new page is listed after the first',
    );
    let source = await readSlideSource('create-pages');
    expect(source).toContain('const Page3: Page = () => <div style={fill} />;');
    expect(source).toMatch(/'first note',\s+undefined,\s+'second note'/);
    await expect(page).toHaveURL(/p=2/);

    const res = await request.post('/__slides/create-pages/pages/0/duplicate');
    expect(res.ok()).toBe(true);
    source = await readSlideSource('create-pages');
    expect(source).toContain('const FirstCopy: Page = () => (');
    expect(source).toContain('export default [First, FirstCopy, Page3, Second] satisfies Page[];');
  });
});
