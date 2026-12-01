import { writeFile } from 'node:fs/promises';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  deleteSlide,
  duplicateSlide,
  editorCanvas,
  openSlide,
  readSlideSource,
  slideSourcePath,
} from './helpers.ts';

const DECK = `import type { Page, SlideMeta } from '@open-slide/core';

export const meta: SlideMeta = { title: 'Cards', createdAt: '2026-01-01T00:00:00.000Z' };

const grid = {
  width: '100%',
  height: '100%',
  padding: 120,
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: 40,
  background: '#1a1408',
  color: '#f5ead2',
  fontFamily: 'system-ui, sans-serif',
} as const;

const Card = ({ title, body }: { title: string; body: string }) => (
  <div style={{ border: '2px solid #f5ead2', padding: 32 }}>
    <h3 style={{ fontSize: 48, margin: 0 }}>{title}</h3>
    <p style={{ fontSize: 28 }}>{body}</p>
  </div>
);

const Literal: Page = () => (
  <div style={grid}>
    <Card title="Alpha" body="Alpha body" />
    <Card title="Bravo" body="Bravo body" />
    <Card title="Charlie" body="Charlie body" />
    <Card title="Delta" body="Delta body" />
    <Card title="Echo" body="Echo body" />
    <Card title="Foxtrot" body="Foxtrot body" />
  </div>
);

const features = [
  { title: 'Golf', body: 'Golf body' },
  { title: 'Bravo', body: 'Hotel body' },
  { title: 'India', body: 'India body' },
];

const Mapped: Page = () => (
  <div style={grid}>
    {features.map((feature) => (
      <Card key={feature.body} title={feature.title} body={feature.body} />
    ))}
  </div>
);

const Step = ({ n, title }: { n: number; title: string }) => (
  <div style={{ border: '2px solid #f5ead2', padding: 32 }}>
    <h3 style={{ fontSize: 48, margin: 0 }}>
      {n}. {title}
    </h3>
  </div>
);

const Numbered: Page = () => (
  <div style={grid}>
    <Step n={1} title="Juliet" />
    <Step n={2} title="Kilo" />
    <Step n={3} title="Lima" />
  </div>
);

const Repeated: Page = () => (
  <div style={grid}>
    <Card title="Same" body="First body" />
    <Card title="Same" body="Second body" />
    <Card title="Same" body="Third body" />
  </div>
);

export default [Literal, Mapped, Numbered, Repeated] satisfies Page[];
`;

test.describe('inspector edits inside reused components', () => {
  const createdSlides: string[] = [];

  test.afterEach(async ({ page, request }) => {
    await page.close();
    for (const id of createdSlides.splice(0)) await deleteSlide(request, id);
  });

  async function openDeck(
    page: Page,
    request: APIRequestContext,
    slideId: string,
    pageNo: number,
    source = DECK,
  ) {
    createdSlides.push(slideId);
    await duplicateSlide(request, 'edit-target', slideId);
    await writeFile(slideSourcePath(slideId), source);
    await openSlide(page, slideId, `?p=${pageNo}`);
    await expect(page.locator('[data-inspector-ready]')).toBeVisible();
    return editorCanvas(page).locator('h3');
  }

  async function retitle(page: Page, title: ReturnType<Page['locator']>, value: string) {
    await title.click();
    await page.locator('aside[data-inspector-ui]').getByPlaceholder('Element text').fill(value);
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/__edit/batch') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const result = (await (await saved).json()) as { results: { ok: boolean; error?: string }[] };
    expect(result.results).toEqual([{ ok: true }]);
  }

  test('retitling one of six cards leaves the other five alone', async ({ page, request }) => {
    const titles = await openDeck(page, request, 'component-literal', 1);
    await retitle(page, titles.nth(1), 'Bravo edited');

    await expect
      .poll(() => readSlideSource('component-literal'))
      .toContain('<Card title="Bravo edited" body="Bravo body" />');
    await expect(titles).toHaveText([
      'Alpha',
      'Bravo edited',
      'Charlie',
      'Delta',
      'Echo',
      'Foxtrot',
    ]);
    // The mapped card on the next page shares the title but not the call site.
    expect(await readSlideSource('component-literal')).toContain(
      "{ title: 'Bravo', body: 'Hotel body' }",
    );
  });

  test('a mapped card saves to its own array entry', async ({ page, request }) => {
    const titles = await openDeck(page, request, 'component-mapped', 2);
    await retitle(page, titles.nth(1), 'Hotel');

    await expect
      .poll(() => readSlideSource('component-mapped'))
      .toContain("{ title: 'Hotel', body: 'Hotel body' }");
    expect(await readSlideSource('component-mapped')).toContain(
      '<Card title="Bravo" body="Bravo body" />',
    );
    await expect(titles).toHaveText(['Golf', 'Hotel', 'India']);
  });

  test('a title next to fixed text never lands in the component itself', async ({
    page,
    request,
  }) => {
    const titles = await openDeck(page, request, 'component-numbered', 3);
    await retitle(page, titles.nth(1), '2. Kilo edited');

    await expect
      .poll(() => readSlideSource('component-numbered'))
      .toContain('<Step n={2} title="Kilo edited" />');
    expect(await readSlideSource('component-numbered')).toContain('      {n}. {title}\n');
    await expect(titles).toHaveText(['1. Juliet', '2. Kilo edited', '3. Lima']);
  });

  test('identical titles save to the copy that was edited', async ({ page, request }) => {
    const titles = await openDeck(page, request, 'component-repeated', 4);
    await retitle(page, titles.nth(1), 'Different');

    await expect
      .poll(() => readSlideSource('component-repeated'))
      .toContain(
        [
          '    <Card title="Same" body="First body" />',
          '    <Card title="Different" body="Second body" />',
          '    <Card title="Same" body="Third body" />',
        ].join('\n'),
      );
    await expect(titles).toHaveText(['Same', 'Different', 'Same']);
  });

  test('a save already in flight cannot retitle the next identical row after a source change', async ({
    page,
    request,
  }) => {
    const slideId = 'component-revision';
    const source = DECK.replace("title: 'Golf'", "title: 'Bravo'").replace(
      "title: 'India'",
      "title: 'Bravo'",
    );
    const titles = await openDeck(page, request, slideId, 2, source);
    await titles.nth(1).click();
    await page
      .locator('aside[data-inspector-ui]')
      .getByPlaceholder('Element text')
      .fill('Edited Hotel');
    const updated = source.replace("  { title: 'Bravo', body: 'Golf body' },\n", '');
    await page.route(
      '**/__edit/batch',
      async (route) => {
        await writeFile(slideSourcePath(slideId), updated);
        await route.continue();
      },
      { times: 1 },
    );
    const saved = page.waitForResponse((response) => response.url().endsWith('/__edit/batch'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await (await saved).json()).results).toEqual([
      {
        ok: false,
        error: 'the slide changed since this text was selected; select it again',
      },
    ]);
    expect(await readSlideSource(slideId)).toBe(updated);
  });

  test('a shared style previews on every copy and discards from every copy', async ({
    page,
    request,
  }) => {
    const titles = await openDeck(page, request, 'component-style', 1);
    await titles.nth(1).click();
    await page
      .locator('aside[data-inspector-ui]')
      .getByRole('button', { name: 'Italic', exact: true })
      .click();
    for (const title of await titles.all()) await expect(title).toHaveCSS('font-style', 'italic');

    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    for (const title of await titles.all()) await expect(title).toHaveCSS('font-style', 'normal');
  });
});
