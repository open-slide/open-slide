import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { deleteSlide, duplicateSlide, editorCanvas, openSlide } from './helpers.ts';

type SidebarFrame = { width: number; canvasWidth: number; panels: number };
type MotionWindow = Window & {
  sidebarMotionFrames?: SidebarFrame[];
  sidebarMotionFrameId?: number;
};

async function captureSidebarFrames(page: Page, action: () => Promise<void>) {
  await page.evaluate(() => {
    const motionWindow = window as MotionWindow;
    motionWindow.sidebarMotionFrames = [];
    const sample = () => {
      motionWindow.sidebarMotionFrames?.push({
        width: document.querySelector('[data-editor-sidebar]')?.getBoundingClientRect().width ?? 0,
        canvasWidth:
          document.querySelector('main[data-inspector-root]')?.getBoundingClientRect().width ?? 0,
        panels: document.querySelectorAll('aside[data-inspector-ui], aside[data-design-ui]').length,
      });
      motionWindow.sidebarMotionFrameId = requestAnimationFrame(sample);
    };
    sample();
  });
  await action();
  return page.evaluate(async () => {
    const sidebar = document.querySelector('[data-editor-sidebar]');
    await Promise.all(sidebar?.getAnimations().map((animation) => animation.finished) ?? []);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const motionWindow = window as MotionWindow;
    if (motionWindow.sidebarMotionFrameId != null) {
      cancelAnimationFrame(motionWindow.sidebarMotionFrameId);
    }
    const frames = motionWindow.sidebarMotionFrames ?? [];
    delete motionWindow.sidebarMotionFrames;
    delete motionWindow.sidebarMotionFrameId;
    return frames;
  });
}

test.describe('editor sidebar motion', () => {
  let slideId: string;

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });

  test.afterEach(async ({ page, request }) => {
    await page.close();
    if (slideId) await deleteSlide(request, slideId);
  });

  async function openEditor(page: Page, request: APIRequestContext, id: string) {
    slideId = id;
    await duplicateSlide(request, 'edit-target', slideId);
    await openSlide(page, slideId);
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await expect(page.locator('[data-editor-sidebar]')).toHaveCSS('width', '320px');
  }

  test('Format slides open and closed through intermediate widths', async ({ page, request }) => {
    await openEditor(page, request, 'motion-format');
    const sidebar = page.locator('[data-editor-sidebar]');
    const closing = await captureSidebarFrames(page, async () => {
      await page.getByRole('button', { name: 'Close Format panel', exact: true }).click();
      await expect(sidebar).toHaveCount(0);
    });
    expect(closing.some(({ width }) => width > 1 && width < 319)).toBe(true);
    expect(closing.at(-1)?.width).toBe(0);

    const opening = await captureSidebarFrames(page, async () => {
      await page.getByTitle('Format', { exact: true }).click();
      await expect(sidebar).toHaveCSS('width', '320px');
    });
    expect(opening.some(({ width }) => width > 1 && width < 319)).toBe(true);
    expect(opening.at(-1)?.width).toBe(320);
  });

  test('reopening Format during its closing transition keeps the sidebar mounted', async ({
    page,
    request,
  }) => {
    await openEditor(page, request, 'motion-reverse');
    const frames = await captureSidebarFrames(page, async () => {
      const reversed = page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const deadline = performance.now() + 5_000;
            const reopenDuringClose = () => {
              const sidebar = document.querySelector('[data-editor-sidebar]');
              const width = sidebar?.getBoundingClientRect().width ?? 0;
              if (width > 1 && width < 319) {
                const format = document.querySelector<HTMLButtonElement>('button[title="Format"]');
                if (!format) return reject(new Error('Format toggle is missing'));
                format.click();
                resolve(width);
                return;
              }
              if (performance.now() > deadline) {
                reject(new Error('The sidebar never entered its closing transition'));
                return;
              }
              requestAnimationFrame(reopenDuringClose);
            };
            reopenDuringClose();
          }),
      );
      await page.getByRole('button', { name: 'Close Format panel', exact: true }).click();
      expect(await reversed).toBeGreaterThan(0);
      await expect(page.locator('[data-editor-sidebar]')).toHaveCSS('width', '320px');
      await expect(page.locator('aside[data-inspector-ui]')).toBeVisible();
    });
    expect(frames.some(({ width }) => width > 1 && width < 319)).toBe(true);
    expect(frames.every(({ width, panels }) => width > 0 && panels === 1)).toBe(true);
  });

  test('Format and Design switch within one stationary sidebar', async ({ page, request }) => {
    await openEditor(page, request, 'motion-sidebar-switch');
    const design = page.locator('aside[data-design-ui]');
    const format = page.locator('aside[data-inspector-ui]');
    const constrain = format.getByRole('button', { name: 'Constrain proportions', exact: true });
    await editorCanvas(page).getByText('Editable headline', { exact: true }).click();
    await constrain.click();
    await expect(constrain).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Close Format panel', exact: true }).click();
    await expect(page.locator('[data-editor-sidebar]')).toHaveCount(0);
    await page.getByTitle('Format', { exact: true }).click();
    await expect(constrain).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-editor-sidebar]')).toHaveCSS('width', '320px');
    await page.getByTitle('Design tokens', { exact: true }).click();
    await expect(design).toBeVisible();
    await page.getByTitle('Format', { exact: true }).click();
    await expect(format).toBeVisible();
    await expect(constrain).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-editor-sidebar]')).toHaveCSS('width', '320px');
    const canvasWidth = await editorCanvas(page).evaluate(
      (element) => element.getBoundingClientRect().width,
    );

    for (const mode of ['Design tokens', 'Format']) {
      const frames = await captureSidebarFrames(page, async () => {
        await page.getByTitle(mode, { exact: true }).click();
        await expect(mode === 'Format' ? format : design).toBeVisible();
        await expect(mode === 'Format' ? design : format).toHaveCount(0);
      });
      expect(frames.every(({ panels }) => panels === 1)).toBe(true);
      expect(frames.every(({ width }) => Math.abs(width - 320) < 0.5)).toBe(true);
      expect(
        frames.every(({ canvasWidth: currentWidth }) => Math.abs(currentWidth - canvasWidth) < 0.5),
      ).toBe(true);
    }
    await expect(constrain).toHaveAttribute('aria-pressed', 'true');
  });

  test('Format and the agent panel resize one sidebar without collapsing it', async ({
    page,
    request,
  }) => {
    await page.route('**/__agent/status', async (route) => {
      const body = (await (await route.fetch()).json()) as { providers: object[] };
      await route.fulfill({
        json: { ...body, providers: body.providers.map((p) => ({ ...p, cliFound: false })) },
      });
    });
    await openEditor(page, request, 'motion-agent-switch');
    const sidebar = page.locator('[data-editor-sidebar]');
    const toAgent = await captureSidebarFrames(page, async () => {
      await page.keyboard.press('a');
      await expect(sidebar).toHaveCSS('width', '380px');
    });
    expect(toAgent.every(({ width }) => width >= 319.5)).toBe(true);
    expect(toAgent.some(({ width }) => width > 320.5 && width < 379.5)).toBe(true);

    const toFormat = await captureSidebarFrames(page, async () => {
      await page.getByTitle('Format', { exact: true }).click();
      await expect(sidebar).toHaveCSS('width', '320px');
      await expect(page.locator('aside[data-inspector-ui]')).toBeVisible();
    });
    expect(toFormat.every(({ width }) => width >= 319.5)).toBe(true);
  });

  test('Design and the agent panel never stay open together', async ({ page, request }) => {
    await page.route('**/__agent/status', async (route) => {
      const body = (await (await route.fetch()).json()) as { providers: object[] };
      await route.fulfill({
        json: { ...body, providers: body.providers.map((p) => ({ ...p, cliFound: false })) },
      });
    });
    await openEditor(page, request, 'motion-agent-design');
    const design = page.locator('aside[data-design-ui]');
    const dock = page.locator('[data-agent-dock]');

    await page.keyboard.press('a');
    await expect(dock).toBeVisible();
    await page.getByTitle('Design tokens', { exact: true }).click();
    await expect(design).toBeVisible();
    await expect(dock).toHaveCount(0);

    await page.getByRole('button', { name: 'Open the agent panel' }).click();
    await expect(dock).toBeVisible();
    await expect(design).toHaveCount(0);
  });

  test('the side panel resizes from its inner edge and keeps its width', async ({
    page,
    request,
  }) => {
    await openEditor(page, request, 'motion-sidebar-resize');
    const sidebar = page.locator('[data-editor-sidebar]');
    const handle = page.getByRole('separator', { name: 'Resize side panel' });
    const box = await handle.boundingBox();
    if (!box) throw new Error('missing resize handle');
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 60, y, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2 - 100, y, { steps: 4 });
    await page.mouse.up();
    await expect(sidebar).toHaveCSS('width', '420px');

    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(sidebar).toHaveCSS('width', '412px');

    await page.reload();
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await expect(sidebar).toHaveCSS('width', '412px');
    await page.getByRole('separator', { name: 'Resize side panel' }).dblclick();
    await expect(sidebar).toHaveCSS('width', '320px');
  });

  test('reduced motion changes sidebar width without sliding', async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openEditor(page, request, 'motion-reduced');
    const sidebar = page.locator('[data-editor-sidebar]');
    const frames = await captureSidebarFrames(page, async () => {
      await page.getByRole('button', { name: 'Close Format panel', exact: true }).click();
      await expect(sidebar).toHaveCount(0);
      await page.getByTitle('Format', { exact: true }).click();
      await expect(sidebar).toHaveCSS('width', '320px');
    });
    expect(frames.some(({ width }) => width === 0)).toBe(true);
    expect(frames.some(({ width }) => width === 320)).toBe(true);
    expect(frames.every(({ width }) => width < 0.5 || Math.abs(width - 320) < 0.5)).toBe(true);
  });
});
