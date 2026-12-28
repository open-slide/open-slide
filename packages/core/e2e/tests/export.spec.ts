import fs from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import {
  deleteSlide,
  duplicateSlide,
  editorCanvas,
  openSlide,
  slideSourcePath,
} from './helpers.ts';

async function exportDeck(page: Page, label: string): Promise<Record<string, Uint8Array>> {
  await page.getByRole('button', { name: 'Download' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: label, exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('alpha.pptx');
  const path = await file.path();
  return unzipSync(new Uint8Array(await fs.readFile(path)));
}

test.describe('pptx export', () => {
  test('writes native text boxes, backgrounds and speaker notes', async ({ page }) => {
    await openSlide(page, 'alpha');
    const parts = await exportDeck(page, 'Export as PPTX');

    expect(Object.keys(parts).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(
      3,
    );
    const slide1 = strFromU8(parts['ppt/slides/slide1.xml']);
    expect(slide1).toContain('<a:t>Alpha page one</a:t>');
    expect(slide1).toContain('<a:t>Opening content</a:t>');
    expect(slide1).toContain('<p:bg><p:bgPr><a:solidFill><a:srgbClr val="101014">');
    expect(slide1).toContain('<a:bodyPr wrap="none"');
    expect(slide1).toContain('<a:lnSpc><a:spcPts');
    expect(slide1).not.toContain('<p:pic>');

    expect(strFromU8(parts['ppt/notesSlides/notesSlide1.xml'])).toContain(
      '<a:t>Alpha speaker note</a:t>',
    );
    expect(parts['ppt/notesSlides/notesSlide2.xml']).toBeUndefined();
    expect(strFromU8(parts['ppt/notesSlides/notesSlide3.xml'])).toContain(
      '<a:t>Alpha final note</a:t>',
    );
    expect(strFromU8(parts['ppt/presentation.xml'])).toContain(
      '<p:sldSz cx="12192000" cy="6858000"/>',
    );
  });

  test('image export embeds one full-bleed picture per page', async ({ page }) => {
    await openSlide(page, 'alpha');
    const parts = await exportDeck(page, 'Export as image PPTX');

    const slide2 = strFromU8(parts['ppt/slides/slide2.xml']);
    expect(slide2).toContain('<p:pic>');
    expect(slide2).toContain('<a:ext cx="12192000" cy="6858000"/>');
    expect(slide2).not.toContain('<a:t>');
    expect(Object.keys(parts).filter((n) => /^ppt\/media\/image\d+\.png$/.test(n))).toHaveLength(3);
  });
});

const SVG_REF_DECK = `import type { Page } from '@open-slide/core';

const Refs: Page = () => (
  <svg width="1920" height="1080" style={{ display: 'block', background: '#ffffff' }}>
    <title>refs</title>
    <marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="120" markerHeight="120" refY="60">
      <path d="M0,0 L120,60 L0,120 Z" fill="#ff0000" />
    </marker>
    <linearGradient id="fill">
      <stop stopColor="#0000ff" />
    </linearGradient>
    <clipPath id="clip">
      <circle cx="1500" cy="600" r="150" />
    </clipPath>
    <line x1="200" y1="150" x2="1400" y2="150" stroke="#000000" strokeWidth="12" markerEnd="url(#arrow)" />
    <rect x="200" y="450" width="900" height="300" fill="url(#fill)" />
    <rect x="1350" y="450" width="300" height="300" fill="#00ff00" clipPath="url(#clip)" />
  </svg>
);

export default [Refs] satisfies Page[];
`;

test.describe('pdf export', () => {
  test.afterEach(async ({ request }) => {
    await deleteSlide(request, 'svg-refs');
  });

  test('keeps url(#id) references in the printed pages', async ({ page, request }) => {
    await duplicateSlide(request, 'alpha', 'svg-refs');
    await fs.writeFile(slideSourcePath('svg-refs'), SVG_REF_DECK);
    await page.addInitScript(() => {
      window.print = () => document.documentElement.setAttribute('data-printing', '');
    });
    await openSlide(page, 'svg-refs');
    await expect(editorCanvas(page).locator('marker#arrow')).toHaveCount(1);

    await page.getByRole('button', { name: 'Download' }).click();
    await page.getByRole('menuitem', { name: 'Export as PDF', exact: true }).click();
    await expect(page.locator('html[data-printing]')).toHaveCount(1);
    await page.emulateMedia({ media: 'print' });
    const png = await page.locator('.os-print-frame').screenshot();

    const colors = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0, 1920, 1080);
      const at = (x: number, y: number) =>
        Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3)).join();
      return { arrowhead: at(1440, 150), gradient: at(650, 600), clippedCorner: at(1360, 460) };
    }, png.toString('base64'));

    expect(colors).toEqual({
      arrowhead: '255,0,0',
      gradient: '0,0,255',
      clippedCorner: '255,255,255',
    });
  });
});
