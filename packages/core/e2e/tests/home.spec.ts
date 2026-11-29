import { expect, test } from '@playwright/test';

test.describe('home slide browser', () => {
  test('lists every fixture deck with its display title', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('li h3')).toHaveCount(4);
    await expect(page.getByText('Alpha Deck')).toBeVisible();
    await expect(page.getByText('Steps Deck')).toBeVisible();
    await expect(page.getByText('Edit Target')).toBeVisible();
    await expect(page.getByText('Hot Deck')).toBeVisible();
  });

  test('slide card links to the viewer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Alpha Deck' }).click();
    await expect(page).toHaveURL(/\/s\/alpha$/);
    await expect(page.locator('main[data-inspector-root]').getByText('Alpha page one')).toBeVisible(
      { timeout: 30_000 },
    );
  });

  test('search filters decks and can be cleared', async ({ page }) => {
    await page.goto('/');
    const search = page.getByPlaceholder('Search slides');
    await search.fill('steps');
    await expect(page.locator('li h3')).toHaveCount(1);
    await expect(page.getByText('Steps Deck')).toBeVisible();

    await search.fill('zzz-no-match');
    await expect(page.getByText('No matches')).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page.locator('li h3')).toHaveCount(4);
  });

  test('sort control reorders decks by created date', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('li h3').first()).toHaveText('Alpha Deck');
    await page.getByRole('button', { name: /^Sort:/ }).click();
    await page.getByRole('menuitem', { name: 'Oldest' }).click();
    await expect(page.locator('li h3').first()).toHaveText('Hot Deck');
  });

  test('deck theme badge links to the theme page', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'plain' }).click();
    await expect(page).toHaveURL(/\/themes\/plain$/);
    await expect(page.getByText('Plain').first()).toBeVisible();
  });

  test('themes gallery lists fixture themes', async ({ page }) => {
    await page.goto('/themes');
    await expect(page.getByText('Plain').first()).toBeVisible();
    await expect(page.getByText('Minimal fixture theme for e2e tests.')).toBeVisible();
  });

  test('theme toggle switches to dark mode', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
  });

  test('language toggle switches locale and persists across reloads', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Change language' }).click();
    await page.getByRole('menuitemradio', { name: '繁體中文' }).click();
    await expect(page.getByText('投影片').first()).toBeVisible();

    await page.reload();
    await expect(page.getByText('投影片').first()).toBeVisible();
  });

  test('sidebar toolbar buttons label themselves on hover', async ({ page }) => {
    await page.goto('/');
    // The command-menu trigger is a labelled search field, no tooltip needed.
    await expect(page.getByRole('button', { name: 'Open command menu' })).toContainText('Search');
    const tooltip = page.locator('[data-slot="tooltip-content"]').last();
    // A single move lands without the pointer ever resting, which is what the
    // tooltip waits for.
    for (const [name, label] of [
      ['Change language', 'Language'],
      ['Toggle theme', 'Theme'],
    ]) {
      const box = await page.getByRole('button', { name }).boundingBox();
      if (!box) throw new Error(`${name} has no bounding box`);
      await page.mouse.move(box.x + box.width / 2 - 2, box.y + box.height / 2 - 2);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect(tooltip).toContainText(label);
    }
  });

  test('unknown routes render the not-found page', async ({ page }) => {
    await page.goto('/definitely-not-a-route');
    await expect(page.getByText('Page not found')).toBeVisible();
  });

  test('folders can be created and deleted from the sidebar', async ({ page, request }) => {
    try {
      await page.goto('/');
      await page.getByRole('button', { name: 'New folder' }).click();
      const input = page.getByPlaceholder('Folder name');
      await input.fill('Sidebar Folder');
      await expect(input).toHaveValue('Sidebar Folder');
      const created = page.waitForResponse(
        (res) => res.url().includes('/__folders') && res.request().method() === 'POST',
      );
      await input.press('Enter');
      expect((await created).status()).toBe(200);

      // "Folder actions" only exists on real folder rows, so its presence proves
      // the new folder rendered in the sidebar (the name alone also matches the
      // success toast).
      const actions = page.getByRole('button', { name: 'Folder actions' });
      await expect(actions).toBeVisible();
      await actions.click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await expect(actions).toHaveCount(0);
    } finally {
      const { folders } = (await (await request.get('/__folders')).json()) as {
        folders: { id: string }[];
      };
      for (const folder of folders) await request.delete(`/__folders/${folder.id}`);
    }
  });
  test('marquee-selected slides move together from the selection bar', async ({
    page,
    request,
  }) => {
    try {
      const folder = (await (
        await request.post('/__folders', {
          data: { name: 'Bulk Target', icon: { type: 'emoji', value: '📦' } },
        })
      ).json()) as { id: string };
      await page.goto('/');
      const cards = page.locator('[data-slide-card]');
      await expect(cards).toHaveCount(4);

      const first = await cards.nth(0).boundingBox();
      const second = await cards.nth(1).boundingBox();
      if (!first || !second) throw new Error('cards not laid out');
      await page.mouse.move(first.x - 12, first.y - 12);
      await page.mouse.down();
      await page.mouse.move(second.x + 20, second.y + 20, { steps: 6 });
      await page.mouse.up();

      const bar = page.getByRole('toolbar', { name: 'Selection actions' });
      await expect(bar.getByText('2 selected')).toBeVisible();

      await bar.getByRole('button', { name: 'Move' }).click();
      await page.getByRole('menuitem', { name: 'Bulk Target' }).click();
      await expect(page.getByText('Moved 2 slides to Bulk Target')).toBeVisible();
      await expect(bar).toHaveCount(0);

      const { assignments } = (await (await request.get('/__folders')).json()) as {
        assignments: Record<string, string>;
      };
      expect(Object.values(assignments).filter((id) => id === folder.id)).toHaveLength(2);
    } finally {
      const { folders } = (await (await request.get('/__folders')).json()) as {
        folders: { id: string }[];
      };
      for (const folder of folders) await request.delete(`/__folders/${folder.id}`);
    }
  });

  test('escape clears a card selection', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('[data-slide-card]').first();
    await card.hover();
    await card.getByRole('button', { name: 'Alpha Deck' }).click();
    const bar = page.getByRole('toolbar', { name: 'Selection actions' });
    await expect(bar.getByText('1 selected')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
  });
});
