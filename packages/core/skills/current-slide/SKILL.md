---
name: current-slide
description: Resolve which deck, page and selected element the user is viewing in the open-slide dev server. Use when the user says "this page", "this slide", "this element", "the slide I'm on", "the current page", or otherwise points at slide content without naming it. Reads `node_modules/.open-slide/current.json`.
---

# Where is the user right now?

The dev server writes `node_modules/.open-slide/current.json` (relative to the project root) on every navigation and every inspector pick. Read it before asking "which slide?" and before guessing from git history or recent files.

```json
{
  "slideId": "q2-roadmap",
  "pageIndex": 2,
  "pageNumber": 3,
  "totalPages": 8,
  "slideTitle": "Q2 Roadmap",
  "view": "slides",
  "pagePath": "slides/q2-roadmap/index.tsx",
  "selection": { "line": 42, "column": 6, "tagName": "h1", "text": "Q2 Roadmap" },
  "updatedAt": "2026-05-09T14:32:11.123Z"
}
```

- `pageIndex` is 0-based and indexes the default export array. `pageNumber` is 1-based, for messages to the user and the `?p=` URL parameter.
- `pagePath` is the source file to read and edit.
- `view` is `"slides"` or `"assets"`. With `"assets"` the user is browsing that deck's files, not looking at a page.
- `selection` is `null` unless the user picked an element in the inspector. `line` (1-based) and `column` (0-based) point at that element's JSX opening tag in `pagePath`. `tagName` and `text` (up to 120 characters of its text content) let you confirm you found the right node. It clears when the user changes deck or page.
- `updatedAt` is the time of the last navigation or selection change.

## Read it again every time

The file is a live cursor. The user navigates between your turns, including while you work, so a value read earlier in the conversation is probably out of date. Re-read it at the start of every turn that points at "this" something, even when the message sounds like a continuation ("now make it bigger", "also fix this one"). Acting on an old read edits the wrong page silently.

## How far to trust it

The file is not removed when the server stops, so check `updatedAt`:

- A few minutes old or newer: act on it. A newer value than last turn just means the user moved; follow it without asking.
- Older than about five minutes: confirm the deck and page with the user before editing.
- Hours or days old, or the file is missing: ask which deck they mean, or suggest opening it in the dev server. Do not create the file.

If the user points at an element ("this heading") and `selection` is `null`, work at page level only when the target is obvious from the request; otherwise ask which element.

Skip this skill when the user names the deck explicitly.
