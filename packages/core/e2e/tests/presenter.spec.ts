import { expect, type Page, test } from '@playwright/test';
import { editorCanvas, enterPlayMode, openSlide } from './helpers.ts';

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

  for (const exit of ['browser', 'Escape'] as const) {
    test(`presenter keeps driving the audience after fullscreen exit via ${exit}`, async ({
      page,
    }) => {
      await openSlide(page, 'steps');
      const popupPromise = page.waitForEvent('popup');
      await page.keyboard.press('p');
      const popup = await popupPromise;
      const next = popup.getByRole('button', { name: 'Next slide (→)', exact: true });
      await expect(counter(popup)).toHaveAttribute('placeholder', '01');
      await expect(popup.getByText('Not linked')).toBeHidden();
      await next.click();
      await expect(page.locator('[data-osd-step="pending"]')).toHaveCount(2);
      await expect(popup.locator('.presenter-next [data-osd-step="revealed"]')).toHaveCount(1);
      await next.click();
      const revealed = page.locator('[data-osd-step="revealed"]');
      await expect(revealed).toHaveCount(1);

      await page.bringToFront();
      const viewport = page.viewportSize();
      if (!viewport) throw new Error('viewport is not set');
      await page.mouse.move(viewport.width / 2, viewport.height - 10);
      await page.getByRole('button', { name: 'Enter fullscreen' }).click();
      const isFullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
      await expect.poll(isFullscreen).toBe(true);

      if (exit === 'browser') await page.evaluate(() => document.exitFullscreen());
      else await page.keyboard.press('Escape');
      await expect.poll(isFullscreen).toBe(false);
      await expect(revealed).toHaveCount(1);
      await next.click();
      await expect(revealed).toHaveCount(2);
      await next.click();
      await expect(page).toHaveURL(/[?&]p=3/);
      await expect(counter(popup)).toHaveAttribute('placeholder', '03');

      await page.keyboard.press('Escape');
      await expect(editorCanvas(page)).toBeVisible();
    });
  }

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
