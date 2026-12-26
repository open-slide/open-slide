---
name: apply-comments
description: Apply the `@slide-comment` markers the open-slide inspector writes into `slides/<id>/index.tsx`, then remove them. Use when the user asks to "apply comments", "process slide comments", "apply the inspector comments", or mentions comment markers in a deck.
---

# Apply slide comments

In comment mode the user clicks an element on a rendered page, or drags across a region, and leaves a note. Each note is stored as a JSX comment in `slides/<id>/index.tsx`. Make the change each note asks for, then delete its marker. The edits themselves follow the `slide-authoring` skill.

## Marker

```
{/* @slide-comment id="c-<hex>" ts="<ISO>" text="<base64url(JSON)>" */}
```

Find markers with this regex:

```
/\{\/\*\s*@slide-comment\s+id="(c-[a-f0-9]+)"\s+ts="([^"]+)"\s+text="([A-Za-z0-9_-]+={0,2})"\s*\*\/\}/g
```

`text` decodes to `{ "note": string, "hint"?: string, "rect"?: { x, y, w, h }, "page"?: number }`:

```js
const decode = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
```

- `note` is the request. `hint`, when present, is extra context for it.
- The marker sits as the first child of the element it is about, so the target is the enclosing JSX element. A self-closing element such as `<img />` cannot hold a marker; its marker is hoisted to the nearest ancestor that can, and the note then refers to one of that ancestor's children.
- `rect` is present when the user dragged a region. It is in pixels on the 1920×1080 canvas from the page's top-left corner. The marker sits in the deepest element containing the region, but the note is about whatever lies inside the rect, which may be several children or part of one.
- `page` is the 0-based index of the page in the default export array.
- Several markers in one element all refer to that element. Read them in source order to understand the combined intent.

## Procedure

1. Pick the files. Use the deck the user names; if they say "all" or name none, scan every `slides/*/index.tsx` and handle one deck at a time. If there are no markers, say so and stop.
2. Decode every marker and read enough surrounding code (parent, siblings, inline styles) to apply each note faithfully.
3. Work from the bottom of the file upward, so earlier edits do not shift the lines of markers you have not reached.
4. After applying a note, delete its marker. If the marker was alone on its line, delete the whole line; if it shares a line with content, keep the content.
5. Re-read the file to confirm that only markers you chose to skip remain, then run the check and preview steps from `slide-authoring` on the pages you changed.
6. Report how many notes were applied and skipped, with one line per change naming the deck.

## Judgment calls

- Ambiguous note: make the smallest reasonable change and state the assumption in your report.
- Note asks for more than its element, such as a new page: do the closest reasonable edit and mention the wider scope.
- Cannot be resolved, for example the target no longer exists: leave the marker in place and report it as skipped rather than guessing. A marker left behind tells the user the note is still open, so never leave one for a note you did apply.
- Do not add `TODO` notes or new markers; the user's record of the request is in git.
