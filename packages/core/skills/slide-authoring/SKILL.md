---
name: slide-authoring
description: Reference for writing or editing anything under `slides/<id>/` — deck file shape, the 1920×1080 canvas, design tokens, assets, speaker notes, step reveals, transitions, morph, page preview. Use for "edit slide", "tweak this page", "fix the layout", "reveal one by one", "add a transition", "write speaker notes / a script", "screenshot a page".
---

# Authoring open-slide pages

A deck is one file, `slides/<id>/index.tsx`. Its default export is an array of zero-prop React components, one per page.

```tsx
import type { DesignSystem, Page, SlideMeta } from '@open-slide/core';

export const design: DesignSystem = {
  palette: { bg: '#0f172a', text: '#f8fafc', accent: '#fbbf24' },
  fonts: { display: 'Georgia, serif', body: 'system-ui, sans-serif' },
  typeScale: { hero: 168, body: 36 },
  radius: 12,
};

const page = {
  width: '100%',
  height: '100%',
  padding: 120,
  background: 'var(--osd-bg)',
  color: 'var(--osd-text)',
  fontFamily: 'var(--osd-font-body)',
} as const;

const Cover: Page = () => (
  <div style={{ ...page, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
    <h1 style={{ fontFamily: 'var(--osd-font-display)', fontSize: 'var(--osd-size-hero)', margin: 0 }}>
      The big idea
    </h1>
    <p style={{ fontSize: 'var(--osd-size-body)', color: 'var(--osd-accent)' }}>One line of context.</p>
  </div>
);
const Body: Page = () => <div style={page}>…</div>;

export const meta: SlideMeta = { title: 'The big idea', createdAt: '2026-05-16T12:00:00Z' };
export const notes: (string | undefined)[] = ['Open with the customer quote.', undefined];
export default [Cover, Body] satisfies Page[];
```

- The folder name is the deck id and its URL segment. Letters, digits, `-` and `_` are accepted; short kebab-case is the convention.
- Keep every component and helper in `index.tsx`. The inspector, comment markers and Design panel edit that one file by line and column, so JSX in a sibling file cannot be edited from the UI.
- `meta.createdAt` orders the home page newest first. Take the value from `node -e "console.log(new Date().toISOString())"` when you create the deck, because a timestamp typed from memory missorts it.
- `meta.title` names the deck on the home page and defaults to the folder name. `meta.theme` is the id of the theme the deck was built from and links the two in the Themes view.
- To edit one page of a long deck, run `grep -n ": Page = " slides/<id>/index.tsx` and read only that range.

## Before handing back

Run the project's `check` script (`open-slide check`) and fix what it reports. It validates export shapes, imports, `meta`, CSS units, stray files and the folder name, so those rules are not repeated here. Then preview the pages you touched (see Preview).

## Canvas

Every page renders into a fixed 1920×1080 canvas that is scaled as a whole. Nothing reflows and nothing scrolls, so whatever extends past an edge is cropped without warning.

- Make each page's root fill the canvas (`width: '100%', height: '100%'`) and paint its own background. Transitions stack two pages and rely on the top one being opaque.
- Type scale: hero title 140–200px, section heading 80–120, page heading 56–80, body 32–44, caption 22–28. Body text below 28px is unreadable on a projector.
- Keep content 100–160px from the canvas edges.
- Budget the height before writing a page. Usable height is 1080 minus top and bottom padding (840 at 120px). Each text block costs font size × line height × lines, plus the gaps between blocks. An 80px heading, a three-line 40px paragraph and five one-line 40px bullets already come to about 816.
- When a page does not fit, split it. Shrinking type below the scale or clipping with `overflow` only hides the problem, because there is no scroll to reach the rest. `overflow: hidden` is still fine for a deliberate crop such as an image mask.
- Prefer inline styles. A `<style>` tag is global, and the home page mounts pages from every deck at once, so prefix class and keyframe names with the deck id.

## Design tokens

`export const design` is read by the runtime, which sets these CSS variables on the canvas root: `--osd-bg`, `--osd-text`, `--osd-accent`, `--osd-font-display`, `--osd-font-body`, `--osd-size-hero`, `--osd-size-body`, `--osd-radius`. The Design panel in the dev UI edits the same object in the source.

- Declare it on new decks so the user can retune the look from the panel. Skip it only when the palette is deliberately locked.
- It has to be exported. The panel can parse an unexported `const design`, but the runtime reads the module export, so without `export` every `var(--osd-*)` is undefined.
- Write it as a top-level object literal of plain values (`satisfies` or `as` is fine). The panel cannot read or rewrite spreads, computed keys or function calls.
- Use `var(--osd-*)` in styles so panel changes show while the user drags. Read `design.typeScale.hero` directly only when you need a number in JS; that updates after the panel saves.
- Colours and sizes outside these eight tokens stay ordinary constants.

## Themes

When a deck follows `themes/<id>.md`, read the whole theme file before writing. Its palette, typography, layout and components override the defaults in this skill. Copy its components into `index.tsx`, set `meta.theme` to its id, and use its `mode` (dark or light) to choose asset variants such as logos.

## Speaker notes and timing

`notes` holds one entry per page, by index, and appears in the notes drawer and the presenter view. A speech script or talk track goes here, because it is the only text the presenter view reads.

- Entries render as light Markdown: paragraphs with line breaks kept, `#` to `###` headings, lists, bold, italic and inline code.
- `export const durations: (number | undefined)[]` budgets seconds per page the same way; the presenter timer turns red when a page runs over. Add it only when the user asks about timing.
- When you add, remove or reorder pages, realign both arrays in the same edit. `check` catches an array that is too long but not one that has shifted.

## Assets

- Deck-local files live in `slides/<id>/assets/`: `import hero from './assets/hero.jpg'`, or `new URL('./assets/intro.mp4', import.meta.url).href` when you only need a URL.
- Files shared across decks live in the project-root `assets/`: `import logo from '@assets/logos/acme.svg'`.
- For an image only the user can supply (a product screenshot, a team photo, their chart), leave `<ImagePlaceholder hint="Q3 revenue chart" width={1280} height={720} />` from `@open-slide/core`. The user drops a file on it or replaces it from the inspector, which rewrites it to an `<img>`. `hint` describes the content wanted; omit `width` and `height` to fill the parent. Each placeholder is a chore for the user, so do not use them as decoration.

## Page numbers

Call `const { current, total } = useSlidePageNumber()` (from `@open-slide/core`) inside a component rendered within a page. `current` is 1-based. Hardcoded numbers go stale as soon as a page is added or moved.

## Repeated elements

Write visually repeated items (cards, tiles, logo rows) as a small component in `index.tsx`, instantiated once per item with props, rather than `array.map` over data. The inspector edits source JSX in place, and a `map` body is a single source location shared by every item.

## Step reveals

```tsx
import { Step, Steps } from '@open-slide/core';

<Steps>
  <h2>Shown from the start</h2>
  <Step><p>First reveal</p></Step>
  <Step><p>Second reveal</p></Step>
</Steps>
```

- `Steps` only finds `Step` among its direct children. A `Step` nested deeper, inside a fragment, or outside `Steps` renders revealed and never waits.
- Other children of `Steps` show immediately.
- Each `Step` renders a wrapper `<div>` that keeps its space while hidden, so the layout does not shift. In a flex or grid parent the wrapper is the item.
- Several `Steps` blocks on a page reveal in document order, and going back unwinds them in reverse.
- Entering forward starts with nothing revealed. Arriving backward, or jumping in from the overview, shows everything, so the page has to read as complete when fully revealed.
- `<Step duration={ms}>` sets the fade (default 180).

Use steps when the order of ideas is the point, not on every page.

## Motion and fonts

- Page transitions and shared-element morph: read `references/transitions.md` before declaring either. Pages cut instantly by default.
- Webfonts, or any `<style>` you inject: read `references/webfonts.md`. Loading a font inside a page component registers it once per mounted page.
- For content that renders asynchronously, put `data-waitfor="<selector>"` on a wrapper. Preview and PDF export wait until a descendant matches.

## Preview

While the dev server runs, each page has a chrome-free, dev-only URL to screenshot.

1. Read `node_modules/.open-slide/server.json`:

   ```json
   { "url": "http://localhost:5173/", "port": 5173, "pid": 41234, "startedAt": "…", "token": "…" }
   ```

   `token` only identifies the server instance. The file is removed on shutdown, so if it is missing the server is not running. Do not start one unless asked; say in your hand-off that the visual check was skipped.

2. Open `<url>s/<id>/preview?p=<page>`, where `p` is 1-based. Add `&step=<n>` to show only the first `n` steps; the default is fully revealed.
3. Wait for `[data-osd-preview="ready"]`. It becomes `"error"`, with the message in `[data-osd-preview-error]`, for an unknown deck, a page out of range, a render error, or fonts, images, `data-waitfor` targets or animations that have not settled within 10 seconds. Fix the cause rather than screenshotting anyway.
4. Screenshot at a 1920×1080 viewport with whatever browser tool you have. Do not install one without asking.

The preview hot-reloads and never changes `current.json`.
