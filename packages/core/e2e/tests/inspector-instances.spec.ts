import { writeFile } from 'node:fs/promises';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import {
  deleteSlide,
  duplicateSlide,
  editorCanvas,
  openSlide,
  readSlideSource,
  slideSourcePath,
  TINY_PNG,
} from './helpers.ts';

const SOURCE = `import type { Page, SlideMeta } from '@open-slide/core';
export const meta: SlideMeta = { title: 'Instances', createdAt: '2026-01-01T00:00:00.000Z' };

const STATS = [
  { value: 42, label: 'Signups' },
  { value: 42, label: 'Signups' },
];

const Card = ({ n, title = 'Untitled' }: { n: number; title?: string }) => (
  <div style={{ padding: 24 }}>
    <p data-testid="card-title" style={{ fontSize: 40, margin: 0 }}>{n}. {title}</p>
    <p data-testid="card-note" style={{ fontSize: 24, margin: 0 }}>Shared note</p>
  </div>
);

const Stat = ({ value, label }: { value: number; label: string }) => (
  <div style={{ padding: 24 }}>
    <p data-testid="stat-value" style={{ fontSize: 40, margin: 0 }}>{value}%</p>
    <p data-testid="stat-label" style={{ fontSize: 24, margin: 0 }}>{label}</p>
  </div>
);

const Only: Page = () => (
  <div
    style={{
      width: '100%',
      height: '100%',
      display: 'grid',
      gridTemplateColumns: 'repeat(3, 1fr)',
      alignContent: 'center',
      fontFamily: 'system-ui',
      background: '#fff',
      color: '#111',
    }}
  >
    <Card n={1} title="Same" />
    <Card n={2} title="Same" />
    <Card n={3} />
    {STATS.map((stat, i) => (
      <Stat key={i} {...stat} />
    ))}
  </div>
);

export default [Only] satisfies Page[];
`;

const PHOTO_SOURCE = `import type { Page, SlideMeta } from '@open-slide/core';
import one from './assets/one.png';
export const meta: SlideMeta = { title: 'Photos', createdAt: '2026-01-01T00:00:00.000Z' };

const PHOTOS = [{ src: one }, { src: one }];

const Photo = ({ src }: { src: string }) => (
  <img
    data-testid="photo"
    src={src}
    alt=""
    style={{ width: 240, height: 160, objectFit: 'cover', objectPosition: '50% 50%' }}
  />
);

const Logo = () => (
  <img
    data-testid="logo"
    src={one}
    alt=""
    style={{ width: 120, height: 120, objectFit: 'cover', objectPosition: '50% 50%' }}
  />
);

const Only: Page = () => (
  <div
    style={{
      width: '100%',
      height: '100%',
      display: 'flex',
      flexWrap: 'wrap',
      gap: 40,
      alignContent: 'center',
      justifyContent: 'center',
      background: '#fff',
    }}
  >
    <Photo src={one} />
    <Photo src={one} />
    {PHOTOS.map((photo, i) => (
      <Photo key={i} {...photo} />
    ))}
    <Logo />
    <Logo />
  </div>
);

export default [Only] satisfies Page[];
`;

test.describe('inspector edits on reused components', () => {
  const createdSlides: string[] = [];

  test.afterEach(async ({ page, request }) => {
    await page.close();
    for (const id of createdSlides.splice(0)) await deleteSlide(request, id);
  });

  async function open(
    page: Page,
    request: APIRequestContext,
    slideId: string,
    source = SOURCE,
    assets: string[] = [],
  ) {
    createdSlides.push(slideId);
    await duplicateSlide(request, 'edit-target', slideId);
    for (const name of assets) {
      const upload = await request.post(`/__assets/${slideId}/${name}`, {
        data: TINY_PNG,
        headers: { 'content-type': 'image/png' },
      });
      expect(upload.ok()).toBe(true);
    }
    await writeFile(slideSourcePath(slideId), source);
    await openSlide(page, slideId);
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    await expect(editorCanvas(page).locator('[data-testid]').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
  }

  async function openPhotos(page: Page, request: APIRequestContext, slideId: string) {
    await open(page, request, slideId, PHOTO_SOURCE, ['one.png', 'two.png']);
    await expect(editorCanvas(page).getByTestId('photo')).toHaveCount(4);
  }

  async function replaceImage(page: Page, target: Locator, name: string) {
    await target.click();
    await page
      .locator('aside[data-inspector-ui]')
      .getByRole('button', { name: 'Replace…' })
      .click();
    await page.getByRole('dialog').locator('button', { hasText: name }).click();
    await expect(target).toHaveAttribute('src', new RegExp(name.replace('.', '\\.')));
  }

  async function retype(page: Page, target: Locator, value: string) {
    await target.click();
    await page.locator('aside[data-inspector-ui]').getByPlaceholder('Element text').fill(value);
    await expect(target).toHaveText(value);
  }

  async function save(page: Page) {
    const saved = page.waitForResponse(
      (res) => res.url().endsWith('/__edit/batch') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const response = await saved;
    const body = (await response.json()) as { results: { ok: boolean; error?: string }[] };
    expect(body.results.filter((result) => !result.ok)).toEqual([]);
  }

  test('a title edit stays on the card it was made on', async ({ page, request }) => {
    const slideId = 'instances-title';
    await open(page, request, slideId);
    const titles = editorCanvas(page).getByTestId('card-title');
    await expect(titles).toHaveText(['1. Same', '2. Same', '3. Untitled']);

    await retype(page, titles.nth(1), '2. Changed');
    await retype(page, titles.nth(2), '3. Mine');
    await save(page);

    await expect.poll(() => readSlideSource(slideId)).toContain('<Card n={2} title="Changed" />');
    const source = await readSlideSource(slideId);
    expect(source).toContain('<Card n={1} title="Same" />');
    expect(source).toContain('<Card n={3} title="Mine" />');
    expect(source).toContain("title = 'Untitled'");
    expect(source).toContain('{n}. {title}');
    await expect(titles).toHaveText(['1. Same', '2. Changed', '3. Mine']);
  });

  test('list items with the same values are told apart by position', async ({ page, request }) => {
    const slideId = 'instances-list';
    await open(page, request, slideId);
    const values = editorCanvas(page).getByTestId('stat-value');
    const labels = editorCanvas(page).getByTestId('stat-label');
    await expect(values).toHaveText(['42%', '42%']);

    await retype(page, values.nth(1), '57%');
    await retype(page, labels.nth(1), 'Churn');
    await save(page);

    await expect.poll(() => readSlideSource(slideId)).toContain("{ value: 57, label: 'Churn' },");
    const source = await readSlideSource(slideId);
    expect(source).toContain("{ value: 42, label: 'Signups' },");
    expect(source).toContain('{value}%');
    await expect(values).toHaveText(['42%', '57%']);
    await expect(labels).toHaveText(['Signups', 'Churn']);
  });

  test('a style edit previews on every copy and discards from every copy', async ({
    page,
    request,
  }) => {
    const slideId = 'instances-style';
    await open(page, request, slideId);
    const titles = editorCanvas(page).getByTestId('card-title');
    await titles.nth(1).click();
    await page.locator('aside[data-inspector-ui]').getByRole('button', { name: 'Italic' }).click();
    for (const title of await titles.all()) await expect(title).toHaveCSS('font-style', 'italic');

    await page.getByRole('button', { name: 'Discard' }).click();
    for (const title of await titles.all()) await expect(title).toHaveCSS('font-style', 'normal');
    expect(await readSlideSource(slideId)).toBe(SOURCE);
  });

  test('saving text written inside the component says every copy changed', async ({
    page,
    request,
  }) => {
    const slideId = 'instances-shared-text';
    await open(page, request, slideId);
    const notes = editorCanvas(page).getByTestId('card-note');
    await retype(page, notes.nth(1), 'Edited note');
    await save(page);

    await expect(page.getByText('every copy of it changed')).toBeVisible();
    await expect(notes).toHaveText(['Edited note', 'Edited note', 'Edited note']);
    expect(await readSlideSource(slideId)).toContain('>Edited note</p>');
  });

  test('a replaced image stays on the card it was picked for', async ({ page, request }) => {
    const slideId = 'instances-image';
    await openPhotos(page, request, slideId);
    const photos = editorCanvas(page).getByTestId('photo');

    await replaceImage(page, photos.nth(1), 'two.png');
    await replaceImage(page, photos.nth(3), 'two.png');
    for (const index of [0, 2]) await expect(photos.nth(index)).toHaveAttribute('src', /one\.png/);
    await save(page);

    await expect.poll(() => readSlideSource(slideId)).toContain('<Photo src={two} />');
    const source = await readSlideSource(slideId);
    expect(source).toContain("import two from './assets/two.png';");
    expect(source).toContain('<Photo src={one} />');
    expect(source).toContain('const PHOTOS = [{ src: one }, { src: two }];');
    expect(source).toContain('src={src}');
    await expect
      .poll(() =>
        photos.evaluateAll((all) => all.map((el) => /two\.png/.test(el.getAttribute('src') ?? ''))),
      )
      .toEqual([false, true, false, true]);
    await expect(page.getByText('That image is set inside a reused element')).toHaveCount(0);
  });

  test('undo, redo and discard of a replaced image touch only that card', async ({
    page,
    request,
  }) => {
    const slideId = 'instances-image-discard';
    await openPhotos(page, request, slideId);
    const photos = editorCanvas(page).getByTestId('photo');
    const replaced = () =>
      photos.evaluateAll((all) => all.map((el) => /two\.png/.test(el.getAttribute('src') ?? '')));
    await replaceImage(page, photos.nth(0), 'two.png');
    await replaceImage(page, photos.nth(2), 'two.png');
    expect(await replaced()).toEqual([true, false, true, false]);

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(replaced).toEqual([true, false, false, false]);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(replaced).toEqual([true, false, true, false]);

    await page.getByRole('button', { name: 'Discard' }).click();
    for (const photo of await photos.all()) await expect(photo).toHaveAttribute('src', /one\.png/);
    expect(await readSlideSource(slideId)).toBe(PHOTO_SOURCE);
  });

  test('saving an image set inside the component says every copy changed', async ({
    page,
    request,
  }) => {
    const slideId = 'instances-shared-image';
    await openPhotos(page, request, slideId);
    const logos = editorCanvas(page).getByTestId('logo');
    await replaceImage(page, logos.nth(1), 'two.png');
    await save(page);

    await expect(page.getByText('That image is set inside a reused element')).toBeVisible();
    await expect.poll(() => readSlideSource(slideId)).toContain('src={two}');
    for (const logo of await logos.all()) await expect(logo).toHaveAttribute('src', /two\.png/);
  });
});
