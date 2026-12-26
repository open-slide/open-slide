---
name: create-theme
description: Create or extract a reusable slide theme: `themes/<id>.md` plus its `themes/<id>.demo.tsx` preview. Use for "create a theme", "make a theme called X", "extract a theme from <slide>", "build a theme from these images". Not for editing real decks.
---

# Create a theme

A theme is two files in `themes/` that share a stem:

- `<id>.md` is what an agent reads before authoring a deck in this theme: palette, typography, layout, paste-ready components and motion.
- `<id>.demo.tsx` is a small deck the Themes view renders as the live preview. It is not listed among the decks.

Write both, and nothing else. Every `*.md` directly inside `themes/` is loaded as a theme, so a README or notes file there would show up as one. A theme differs from a deck's `design` const: the theme is direction that gets copied into a deck, while `design` is that deck's own tunable tokens.

## Inputs

A theme can come from images (screenshots, brand assets), a written description, an existing deck, or a mix. If the request does not say which, ask.

- Images: open each one and note colours as hex, type weight and style, layout rhythm, and recurring chrome such as footers and page numbers.
- Existing deck: lift its `design` const or palette constants, font stacks and sizes, padding, recurring components, keyframes and transitions.
- Extract rather than invent when the user supplied a source. When sources disagree, ask which one wins.

Pick a short kebab-case id that is not already in `themes/`. Read `slide-authoring` first so that anything departing from its canvas and type defaults is stated in the theme.

## `themes/<id>.md`

````markdown
---
name: Editorial Noir
description: One-line pitch.
mode: dark
---

# Editorial Noir

## Palette

| Role   | Value     | Notes                    |
| ------ | --------- | ------------------------ |
| bg     | `#0f172a` | page background          |
| text   | `#f8fafc` | primary copy             |
| accent | `#fbbf24` | eyebrow, key numbers     |
| muted  | `#94a3b8` | secondary copy, dividers |

## Typography
## Layout
## Fixed components
## Motion
## Aesthetic
## Example usage
````

- Frontmatter is read as plain `key: value` lines, and only `name`, `description` and `mode` (`dark` or `light`, matching the background) are used.
- Keep the Palette table in the `| role | #hex |` shape with at least bg, text, accent and muted. The Themes view builds its swatches from those rows.
- Typography: display and body font stacks with weights, the webfont stylesheet URL if there is one, and only the type sizes that differ from the `slide-authoring` scale.
- Layout: content padding, alignment, any grid.
- Fixed components: TSX with concrete inline styles that can be pasted into a deck unchanged. Include at least `Title` and `Footer`; the footer takes its numbers from `useSlidePageNumber()`.
- Motion: say whether the theme is static, subtle or rich, and include any keyframes or `SlideTransition` ready to paste.
- Aesthetic: one paragraph on the feel and on what to avoid.
- Example usage: one page built from the components above.

## `themes/<id>.demo.tsx`

The demo has the same shape as a deck: `export default` an array of `Page` components, and optionally `export const design`.

- Inline the same components as the markdown, verbatim, so the preview matches what will be pasted into real decks.
- Give every layout the theme defines its own page. Cover, content and closing are the minimum.
- Keep it self-contained: import only `react` and `@open-slide/core`, with no asset files and nothing from a real deck.
- Load webfonts the way decks do (`references/webfonts.md` in `slide-authoring`).

## Hand off

Tell the user the theme id and both paths, that it appears in the Themes view without a restart, that `create-slide` will offer it from now on, and a one-line summary of the look. Do not change real decks to demonstrate the theme; the demo file is the demonstration.
