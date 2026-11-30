import { expect, test } from '@playwright/test';
import { enterPlayMode, openSlide } from './helpers.ts';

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

    await expect(popup.getByText('01 / 03')).toBeVisible({ timeout: 30_000 });
    await expect(popup.getByText('Not linked')).toBeHidden();
    await expect(popup.getByText('Alpha speaker note')).toBeVisible();

    await popup.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(/[?&]p=2/);
    await expect(popup.getByText('02 / 03')).toBeVisible();
    await expect(popup.getByText('No speaker notes for this slide.')).toBeVisible();

    await popup.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(/[?&]p=3/);
    await expect(popup.getByText('03 / 03')).toBeVisible();
    await expect(popup.getByText('Last slide')).toBeVisible();
    await expect(popup.getByText('End of deck')).toBeVisible();
    await expect(popup.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

    await popup.getByRole('button', { name: 'Prev', exact: true }).click();
    await expect(page).toHaveURL(/[?&]p=2/);

    const jump = popup.locator('input[type="number"]');
    await jump.fill('1');
    await jump.press('Enter');
    await expect(page).toHaveURL(/[?&]p=1/);
    await expect(popup.getByText('01 / 03')).toBeVisible();
  });

  test('blackout round-trips between presenter and player', async ({ page, context }) => {
    await openSlide(page, 'alpha');
    await enterPlayMode(page);

    const popupPromise = context.waitForEvent('page');
    await page.keyboard.press('p');
    const popup = await popupPromise;
    await expect(popup.getByText('01 / 03')).toBeVisible({ timeout: 30_000 });

    const blackButton = popup.getByRole('button', { name: 'Black', exact: true });
    await blackButton.click();
    await expect(blackButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('div.absolute.inset-0.bg-black')).toBeVisible();

    await blackButton.click();
    await expect(blackButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('div.absolute.inset-0.bg-black')).toBeHidden();

    const whiteButton = popup.getByRole('button', { name: 'White', exact: true });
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
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(elapsed).toHaveText('00:00');
    await page.waitForTimeout(1_500);
    await expect(elapsed).toHaveText('00:00');
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
