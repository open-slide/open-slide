import { expect, test } from '@playwright/test';
import {
  deleteSlide,
  duplicateSlide,
  editorCanvas,
  openSlide,
  readSlideSource,
} from './helpers.ts';

test.describe('inspector editing', () => {
  const createdSlides: string[] = [];

  test.afterEach(async ({ page, request }) => {
    await page.close();
    for (const id of createdSlides.splice(0)) {
      await deleteSlide(request, id);
    }
  });

  async function openEditable(
    page: import('@playwright/test').Page,
    request: import('@playwright/test').APIRequestContext,
    slideId: string,
  ) {
    createdSlides.push(slideId);
    await duplicateSlide(request, 'edit-target', slideId);
    await openSlide(page, slideId);
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
  }

  test('selecting text opens its formatting controls with optional content editing', async ({
    page,
    request,
  }) => {
    await openEditable(page, request, 'insp-select');
    await editorCanvas(page).getByText('Editable headline').click();

    const panel = page.locator('aside[data-inspector-ui]');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Text', exact: true })).toBeVisible();
    await expect(panel.getByPlaceholder('Element text')).toHaveValue('Editable headline');
  });

  test('saving a text edit rewrites the slide source on disk', async ({ page, request }) => {
    await openEditable(page, request, 'insp-save');
    await editorCanvas(page).getByText('Editable headline').click();

    await page
      .locator('aside[data-inspector-ui]')
      .getByPlaceholder('Element text')
      .fill('Edited via inspector');
    await expect(editorCanvas(page).getByText('Edited via inspector')).toBeVisible();
    await expect(page.getByText('1 unsaved change')).toBeVisible();

    const saved = page.waitForResponse(
      (res) => res.url().includes('/__edit') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save' }).click();
    expect((await saved).status()).toBe(200);
    await expect.poll(() => readSlideSource('insp-save')).toContain('Edited via inspector');
  });

  test('discard reverts the edit without touching the file', async ({ page, request }) => {
    await openEditable(page, request, 'insp-discard');
    await editorCanvas(page).getByText('Editable headline').click();

    await page
      .locator('aside[data-inspector-ui]')
      .getByPlaceholder('Element text')
      .fill('Discarded text');
    await expect(editorCanvas(page).getByText('Discarded text')).toBeVisible();

    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(editorCanvas(page).getByText('Editable headline')).toBeVisible();
    expect(await readSlideSource('insp-discard')).not.toContain('Discarded text');
  });

  test('switching to preview commits pending edits', async ({ page, request }) => {
    await openEditable(page, request, 'insp-commit');
    await editorCanvas(page).getByText('Editable body copy').click();

    await page
      .locator('aside[data-inspector-ui]')
      .getByPlaceholder('Element text')
      .fill('Committed body copy');

    const saved = page.waitForResponse(
      (res) => res.url().includes('/__edit') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect.poll(() => readSlideSource('insp-commit')).toContain('Committed body copy');
  });

  test('style toggles restyle the element live and save to disk', async ({ page, request }) => {
    await openEditable(page, request, 'insp-style');
    const headline = editorCanvas(page).getByText('Editable headline');
    await headline.click();

    const panel = page.locator('aside[data-inspector-ui]');
    const bold = panel.getByRole('button', { name: 'Bold' });
    const italic = panel.getByRole('button', { name: 'Italic' });
    await bold.click();
    await italic.click();
    await panel.getByRole('button', { name: 'center', exact: true }).click();
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await expect(italic).toHaveAttribute('aria-pressed', 'true');
    await expect(headline).toHaveCSS('font-weight', '700');
    await expect(headline).toHaveCSS('font-style', 'italic');
    await expect(headline).toHaveCSS('text-align', 'center');

    const saved = page.waitForResponse(
      (res) => res.url().includes('/__edit') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save' }).click();
    expect((await saved).status()).toBe(200);
    await expect.poll(() => readSlideSource('insp-style')).toContain('textAlign');
    const src = await readSlideSource('insp-style');
    expect(src).toContain('fontWeight');
    expect(src).toContain('fontStyle');
  });

  test('undo and redo step through an inspector edit', async ({ page, request }) => {
    await openEditable(page, request, 'insp-undo');
    await editorCanvas(page).getByText('Editable headline').click();
    await page.locator('aside[data-inspector-ui]').getByPlaceholder('Element text').fill('Undo me');
    await expect(editorCanvas(page).getByText('Undo me')).toBeVisible();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(editorCanvas(page).getByText('Editable headline')).toBeVisible();

    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(editorCanvas(page).getByText('Undo me')).toBeVisible();
  });

  test('the i shortcut toggles Format without leaving edit mode', async ({ page, request }) => {
    await openEditable(page, request, 'insp-key');
    const panel = page.locator('aside[data-inspector-ui]');
    await expect(panel).toBeVisible();
    await page.keyboard.press('i');
    await expect(panel).toHaveCount(0);
    await editorCanvas(page).getByText('Editable headline').click();
    await expect(page.locator('[data-selection-frame]')).toHaveCount(1);
    await page.keyboard.press('i');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Text', exact: true })).toBeVisible();
  });

  test('selecting text inside an imported shared component opens the panel', async ({ page }) => {
    await openSlide(page, 'shared-select');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await editorCanvas(page).getByText('Shared heading click target').click();

    const panel = page.locator('aside[data-inspector-ui]');
    await expect(panel).toBeVisible();
    await expect(panel.getByPlaceholder('Element text')).toHaveValue('Shared heading click target');
  });

  test('selecting text inside a nested shared component opens the panel', async ({ page }) => {
    await openSlide(page, 'shared-select');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await editorCanvas(page).getByText('Nested shared heading').click();

    const panel = page.locator('aside[data-inspector-ui]');
    await expect(panel).toBeVisible();
    await expect(panel.getByPlaceholder('Element text')).toHaveValue('Nested shared heading');
  });

  test('deleting a shared heading hides it immediately and undo restores it', async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    createdSlides.push('insp-shared-delete');
    await duplicateSlide(request, 'shared-select', 'insp-shared-delete');
    await openSlide(page, 'insp-shared-delete');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    const heading = editorCanvas(page).getByText('Shared heading click target');
    await heading.click();
    await page.keyboard.press('Delete');
    await expect(heading).toBeHidden();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading).toBeVisible();
    await expect(page.locator('aside[data-inspector-ui]')).toBeVisible();
  });

  test('discard restores every shared host that shares one call site', async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    createdSlides.push('insp-shared-pair');
    await duplicateSlide(request, 'shared-select', 'insp-shared-pair');
    await openSlide(page, 'insp-shared-pair');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    const hostA = editorCanvas(page).getByText('Pair host A');
    const hostB = editorCanvas(page).getByText('Pair host B');
    const panel = page.locator('aside[data-inspector-ui]');
    await hostA.click();
    await panel.getByRole('button', { name: 'Bold' }).click();
    await expect(hostA).toHaveCSS('font-weight', '700');
    await hostB.click();
    await panel.getByRole('button', { name: 'Italic' }).click();
    await expect(hostB).toHaveCSS('font-style', 'italic');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(hostA).not.toHaveCSS('font-weight', '700');
    await expect(hostB).not.toHaveCSS('font-style', 'italic');
  });

  test('undo and discard restore each shared host to its own style', async ({ page, request }) => {
    test.setTimeout(90_000);
    createdSlides.push('insp-shared-weights');
    await duplicateSlide(request, 'shared-select', 'insp-shared-weights');
    await openSlide(page, 'insp-shared-weights');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    const hostA = editorCanvas(page).getByText('Pair host A');
    const hostB = editorCanvas(page).getByText('Pair host B');
    const panel = page.locator('aside[data-inspector-ui]');
    await expect(hostA).toHaveCSS('font-weight', '400');
    await expect(hostB).toHaveCSS('font-weight', '700');
    await hostA.click();
    await panel.getByRole('button', { name: 'Bold' }).click();
    await expect(hostA).toHaveCSS('font-weight', '700');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(hostA).toHaveCSS('font-weight', '400');
    await expect(hostB).toHaveCSS('font-weight', '700');
    await hostA.click();
    await panel.getByRole('button', { name: 'Bold' }).click();
    await hostB.click();
    await panel.getByRole('button', { name: 'Italic' }).click();
    await expect(hostB).toHaveCSS('font-style', 'italic');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(hostA).toHaveCSS('font-weight', '400');
    await expect(hostB).toHaveCSS('font-weight', '700');
    await expect(hostB).not.toHaveCSS('font-style', 'italic');
  });

  test('a remounted shared heading keeps a buffered text edit', async ({ page, request }) => {
    test.setTimeout(90_000);
    createdSlides.push('insp-shared-replay');
    await duplicateSlide(request, 'shared-select', 'insp-shared-replay');
    await openSlide(page, 'insp-shared-replay');
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await editorCanvas(page).getByText('Shared heading click target').click();
    await page
      .locator('aside[data-inspector-ui]')
      .getByPlaceholder('Element text')
      .fill('Replayed shared heading');
    await expect(editorCanvas(page).getByText('Replayed shared heading')).toBeVisible();
    await page.getByRole('button', { name: 'Go to page 2' }).click();
    await expect(editorCanvas(page).getByText('Shared select second page')).toBeVisible();
    await page.getByRole('button', { name: 'Go to page 1' }).click();
    await expect(editorCanvas(page).getByText('Replayed shared heading')).toBeVisible();
  });
});
