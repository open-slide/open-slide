---
name: create-slide
description: Workflow for drafting a new deck under `slides/<id>/`. Use when the user asks to "make slides about X", "make a deck", "create a presentation", "draft slides for", "new slide", or wants a deck with speaker notes or a script. Not for editing the framework itself.
---

# Create a deck

This skill covers what to settle before drafting and what to tell the user afterwards. How a deck file is written is in the `slide-authoring` skill; read it before writing code.

## 1. Theme

List `themes/*.md`; each file is a theme whose id is its basename. If there are any, ask the user to pick one or to design from scratch.

When a theme is chosen, read `themes/<id>.md` in full before going further. Its palette, typography, layout, components and motion replace your own choices, so reading it late means rework. Copy its components into the deck, load any webfont it names, and set `meta.theme` to its id.

## 2. What to know before drafting

- Topic and audience. If the request is thin, ask for these first, because every later recommendation depends on them.
- Visual direction, unless a theme settled it. Offer three clearly different directions specific to the topic, each with a concrete palette and type cue, and recommend one.
- Length: roughly 3–5, 6–10 or 11–20 pages.
- Text density per page, from one line or number up to multi-column. This sets the type scale and layout.
- Motion: static, subtle or rich. Plan it around step reveals, page transitions and morph before reaching for custom animation.
- Whether speaker notes or a script are wanted.

Ask only for what the request and the theme leave open, in one round if you have a structured question tool. For anything you assume instead, say so, so the user can correct it before you write.

## 3. Draft

1. Pick an id: short, kebab-case, not already under `slides/`.
2. Outline the pages by role (cover, agenda, section break, content, big number, quote, comparison, closing), one idea per page.
3. Write `slides/<id>/index.tsx` following `slide-authoring`, then run its check and preview steps.

## 4. Hand off

Tell the user:

- The deck id and file path.
- Where to see it: `/s/<id>` on the URL the dev server prints, which hot-reloads. If the server is not running, they start it with the `dev` script through the project's package manager. Do not start it yourself unless asked.
- Anything they still need to do, such as replacing image placeholders, and any assumptions you made.
- If you wrote speaker notes, that they appear in the notes drawer and the presenter view.
