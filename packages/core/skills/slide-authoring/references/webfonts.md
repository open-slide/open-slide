# Webfonts and injected styles

Use a system font stack unless the deck needs a brand font or a script with poor system coverage (CJK, Thai, Arabic).

Every page of a deck is mounted at once (thumbnails, overview, print), and the home page mounts pages from every deck. A `<link>` or `<style>` rendered inside a page component is therefore registered once per mounted page. Inject it once from the top level of `index.tsx` instead:

```tsx
const FONT_HREF = 'https://fonts.googleapis.com/css2?family=...&display=swap';
const FONT_LINK_ID = 'osd-webfont-q2-roadmap';
if (typeof document !== 'undefined') {
  let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = FONT_LINK_ID;
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.href !== FONT_HREF) link.href = FONT_HREF;
}
```

- Suffix the element id with the deck id. With a shared id, the first deck to load would block every other deck's fonts.
- Create the element if missing and then update it, as above. Hot reload re-runs the module but leaves the old element in place, so a create-only guard hides your edits until a full reload.
- Use the same pattern, with a `<style>` element and `textContent`, for `@keyframes` or other CSS.
- Request only the weights you use. For CJK families, which register hundreds of subset faces that PDF export waits on, add `&text=<the characters used>` when the deck's text is fixed.
