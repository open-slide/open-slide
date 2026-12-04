import { expect, type Page, test } from '@playwright/test';
import { enterPlayMode, openSlide } from './helpers.ts';

const counter = (page: Page) => page.getByRole('textbox', { name: 'Jump' });

test.describe('presenter view', () => {
  test('standalone presenter shows notes and the not-linked badge', async ({ page }) => {
    await page.goto('/s/alpha/presenter');
    await expect(page.getByText('Presenter')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Not linked')).toBeVisible();
    await expect(page.getByText('Alpha speaker note')).toBeVisible();
  });

  test('presenter popup links to the player and drives it', async ({ page, context }) => {
    await openSlide(page, 'alpha');
    await enterPlayMode(page);

    const popupPromise = context.waitForEvent('page');
    await page.keyboard.press('p');
    const popup = await popupPromise;
    await popup.waitForLoadState();
    expect(popup.url()).toContain('/s/alpha/presenter');

    await expect(counter(popup)).toHaveAttribute('placeholder', '01', { timeout: 30_000 });
    await expect(popup.locator('form', { has: counter(popup) })).toContainText('03');
    await expect(popup.getByText('Not linked')).toBeHidden();
    await expect(popup.getByText('Alpha speaker note')).toBeVisible();

    await popup.getByRole('button', { name: 'Next slide (→)', exact: true }).click();
    await expect(page).toHaveURL(/[?&]p=2/);
    await expect(counter(popup)).toHaveAttribute('placeholder', '02');
    await expect(popup.getByText('No speaker notes for this slide.')).toBeVisible();

    await popup.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(/[?&]p=3/);
    await expect(counter(popup)).toHaveAttribute('placeholder', '03');
    await expect(popup.getByText('Last slide')).toBeVisible();
    await expect(popup.getByText('End of deck')).toBeVisible();
    await expect(popup.getByRole('button', { name: 'Next slide (→)', exact: true })).toBeDisabled();

    await popup.getByRole('button', { name: 'Previous slide (←)', exact: true }).click();
    await expect(page).toHaveURL(/[?&]p=2/);

    await counter(popup).fill('1');
    await counter(popup).press('Enter');
    await expect(page).toHaveURL(/[?&]p=1/);
    await expect(counter(popup)).toHaveAttribute('placeholder', '01');
  });

  test('panes resize by dragging, persist, and reset on double-click', async ({ page }) => {
    await page.goto('/s/alpha/presenter');
    await expect(page.getByText('Alpha speaker note')).toBeVisible({ timeout: 30_000 });
    const notes = page.locator('section', { hasText: 'Speaker notes' }).last();
    const slide = page.locator('.presenter-now');
    const width = async () => (await notes.boundingBox())?.width ?? 0;
    const height = async () => (await slide.boundingBox())?.height ?? 0;
    const drag = async (name: string, dx: number, dy: number) => {
      const box = await page.getByRole('separator', { name }).boundingBox();
      if (!box) throw new Error(`no ${name} divider`);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 5 });
      await page.mouse.up();
    };

    const autoWidth = await width();
    const autoHeight = await height();
    await drag('Resize speaker notes', -150, 0);
    await drag('Resize current slide', 0, -80);
    const dragged = { width: await width(), height: await height() };
    expect(dragged.width).toBeGreaterThan(autoWidth + 100);
    expect(dragged.height).toBeLessThan(autoHeight - 50);

    await page.reload();
    await expect(page.getByText('Alpha speaker note')).toBeVisible({ timeout: 30_000 });
    expect(Math.abs((await width()) - dragged.width)).toBeLessThan(2);
    expect(Math.abs((await height()) - dragged.height)).toBeLessThan(2);

    const divider = page.getByRole('separator', { name: 'Resize speaker notes' });
    await divider.focus();
    await page.keyboard.press('ArrowLeft');
    expect(await width()).toBeGreaterThan(dragged.width);
    await expect(counter(page)).toHaveAttribute('placeholder', '01');

    await divider.dblclick();
    await page.getByRole('separator', { name: 'Resize current slide' }).dblclick();
    await expect.poll(width).toBeCloseTo(autoWidth, 0);
    await expect.poll(height).toBeCloseTo(autoHeight, 0);
  });

  test('a wide stage on a short window keeps the console on screen', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 640 });
    await page.goto('/s/alpha/presenter');
    await expect(page.getByText('Alpha speaker note')).toBeVisible({ timeout: 30_000 });
    const divider = page.getByRole('separator', { name: 'Resize speaker notes' });
    await divider.focus();
    await expect(divider).toHaveAttribute('aria-valuenow', /^\d+$/);

    const box = await divider.boundingBox();
    if (!box) throw new Error('no divider');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 500, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();

    const next = await page
      .getByRole('button', { name: 'Next slide (→)', exact: true })
      .boundingBox();
    expect(next).not.toBeNull();
    expect((next?.y ?? 0) + (next?.height ?? 0)).toBeLessThanOrEqual(620);
  });

  test('progress segments jump, and Space activates a tabbed-to control', async ({ page }) => {
    await page.goto('/s/alpha/presenter');
    await expect(counter(page)).toBeVisible({ timeout: 30_000 });
    const sent = page.evaluate(
      () =>
        new Promise<unknown[]>((resolve) => {
          const got: unknown[] = [];
          const channel = new BroadcastChannel('open-slide:presenter:alpha');
          channel.onmessage = (e) => {
            got.push(e.data);
            if (got.length === 3) resolve(got);
          };
        }),
    );

    const third = page.getByRole('button', { name: 'Go to slide 3', exact: true });
    await third.click();
    await page.keyboard.press('Space');

    await counter(page).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');

    expect(await sent).toEqual([
      { type: 'goto', index: 2 },
      { type: 'next' },
      { type: 'goto', index: 1 },
    ]);
  });

  test('times each page against its budget and flags overruns', async ({ page, context }) => {
    await openSlide(page, 'alpha');
    await enterPlayMode(page);

    const popupPromise = context.waitForEvent('page');
    await page.keyboard.press('p');
    const popup = await popupPromise;
    await expect(counter(popup)).toHaveAttribute('placeholder', '01', { timeout: 30_000 });

    const overrun = popup.getByText(/^\+\d\d:\d\d$/);
    await expect(popup.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '1');
    await expect(popup.getByText('/ 00:01')).toBeVisible();
    await expect(overrun).toBeVisible({ timeout: 10_000 });

    await popup.getByRole('button', { name: 'Next slide (→)', exact: true }).click();
    await expect(counter(popup)).toHaveAttribute('placeholder', '02');
    await expect(popup.getByRole('progressbar')).toBeHidden();
    await expect(popup.getByText('Slide time')).toBeVisible();
    await expect(overrun).toBeHidden();

    await popup.getByRole('button', { name: 'Next slide (→)', exact: true }).click();
    await expect(counter(popup)).toHaveAttribute('placeholder', '03');
    await expect(popup.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '3600');
    await expect(popup.getByText('/ 1:00:00')).toBeVisible();
    await expect(overrun).toBeHidden();

    await popup.getByRole('button', { name: 'Previous slide (←)', exact: true }).click();
    await popup.getByRole('button', { name: 'Previous slide (←)', exact: true }).click();
    await expect(counter(popup)).toHaveAttribute('placeholder', '01');
    await expect(overrun).toBeVisible();
    await expect(popup.getByText(/^Behind by /)).toBeVisible();

    await counter(popup).fill('3');
    await counter(popup).press('Enter');
    await expect(counter(popup)).toHaveAttribute('placeholder', '03');
    await expect(popup.getByText(/^Behind by /)).toBeVisible();

    await popup.getByRole('button', { name: 'Reset timer', exact: true }).click();
    await expect(popup.getByText('On schedule')).toBeVisible();
    await expect(popup.getByText(/^00:0\d \/ 1:00:00$/)).toBeVisible();
    await expect(popup.getByText(/^Behind by /)).toBeHidden();
  });

  test('blackout round-trips between presenter and player', async ({ page, context }) => {
    await openSlide(page, 'alpha');
    await enterPlayMode(page);

    const popupPromise = context.waitForEvent('page');
    await page.keyboard.press('p');
    const popup = await popupPromise;
    await expect(counter(popup)).toHaveAttribute('placeholder', '01', { timeout: 30_000 });

    const blackButton = popup.getByRole('button', { name: 'Black screen (B)', exact: true });
    await blackButton.click();
    await expect(blackButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('div.absolute.inset-0.bg-black')).toBeVisible();

    await blackButton.click();
    await expect(blackButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('div.absolute.inset-0.bg-black')).toBeHidden();

    const whiteButton = popup.getByRole('button', { name: 'White screen (W)', exact: true });
    await whiteButton.click();
    await expect(whiteButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('div.absolute.inset-0.bg-white')).toBeVisible();

    await whiteButton.click();
    await expect(whiteButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('div.absolute.inset-0.bg-white')).toBeHidden();
  });

  test('pause freezes the elapsed timer and resume continues it', async ({ page }) => {
    await page.goto('/s/alpha/presenter');
    const elapsed = page.locator('time[title="Elapsed"]');
    const seconds = async () => {
      const [m, s] = ((await elapsed.textContent()) ?? '').split(':').map(Number);
      return m * 60 + s;
    };
    await expect(elapsed).toHaveText(/^00:0[1-9]$/, { timeout: 30_000 });

    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    await pause.click();
    const resume = page.getByRole('button', { name: 'Resume', exact: true });
    await expect(resume).toHaveAttribute('aria-pressed', 'true');
    const frozen = await seconds();
    await page.waitForTimeout(2_500);
    expect(await seconds()).toBe(frozen);

    await resume.click();
    await expect(pause).toHaveAttribute('aria-pressed', 'false');
    const resumed = await seconds();
    expect(resumed).toBeGreaterThanOrEqual(frozen);
    // The pause lasted 2.5s, so following wall-clock time would land past frozen + 1.
    expect(resumed).toBeLessThanOrEqual(frozen + 1);
    await expect.poll(seconds, { timeout: 3_000 }).toBeGreaterThan(resumed);
  });

  test('reset while paused shows 00:00 and stays paused', async ({ page }) => {
    await page.goto('/s/alpha/presenter');
    const elapsed = page.locator('time[title="Elapsed"]');
    await expect(elapsed).toHaveText(/^00:0[1-9]$/, { timeout: 30_000 });

    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Reset timer', exact: true }).click();
    await expect(elapsed).toHaveText('00:00');
    await page.waitForTimeout(1_500);
    await expect(elapsed).toHaveText('00:00');
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
