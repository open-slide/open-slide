# Transitions and morph

## Page transitions

Pages cut instantly unless a `SlideTransition` is declared. A plain cut is a good default, so add one only when the deck is meant to have motion. The framework honors `prefers-reduced-motion` for you.

```tsx
import type { Page, SlideTransition } from '@open-slide/core';

export const transition: SlideTransition = {
  duration: 260,
  enter: {
    easing: 'cubic-bezier(0, 0, 0.2, 1)',
    keyframes: [
      { opacity: 0, transform: 'translateY(6px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ],
  },
};

Cover.transition = { duration: 240, enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }] } };
```

- `export const transition` is the deck default and `SomePage.transition` overrides it for that page. Keyframes are Web Animations keyframes; a phase's `duration` and `easing` fall back to the top-level values.
- The incoming page's transition is the one used. Going A → B runs B's `exit` on A and B's `enter` on B; going back runs A's.
- During a cut both pages are stacked, incoming on top, over a container painted `--osd-bg`. The framework drops `opacity` from `exit` keyframes so the outgoing page stays opaque and the container never shows through. Put the fade in `enter`; leave `exit` out or use it for a small transform.
- A delay on `enter` leaves the old page sitting there for that long, since it does not fade.
- `throughBackground: true` runs `exit` as written, for a deliberate dip through the background at a section break. Use it only between pages whose background equals `--osd-bg`, otherwise the cut flashes.
- The wrapper carries `--osd-dir` (`1` forward, `-1` backward) and `data-osd-dir` (`forward` / `backward`), so a keyframe can mirror direction: `translateX(calc(var(--osd-dir, 1) * 8px))`.

Use one transition shape for the whole deck and keep it small: 200–280 ms, at most about 12px of travel or 3% of scale. Larger moves read as a different document rather than the next page.

## Morph

When the same object appears on two adjacent pages, wrap it on both in `MorphElement` with the same `id` and set `morph` on the incoming page's transition. Its position, size, border radius and colours then interpolate across the cut instead of fading.

```tsx
import { MorphElement, type Page, type SlideTransition } from '@open-slide/core';

const morph: SlideTransition = {
  duration: 280,
  enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }] },
  morph: { duration: 800, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
};

const stage = { width: '100%', height: '100%', position: 'relative', background: '#000' } as const;

const Narrow: Page = () => (
  <div style={stage}>
    <MorphElement id="pill">
      <div style={{ position: 'absolute', left: 842, top: 479, width: 236, height: 122, background: '#fff' }} />
    </MorphElement>
  </div>
);
// Wide renders the same id at left: 721, width: 478.

Wide.transition = morph;
Narrow.transition = morph; // so stepping back morphs too
```

- `morph: true` uses the transition's `duration` and `easing`; `{ duration, easing, delay }` times the morph separately. A morph usually wants two to four times the length of the fade.
- Elements pair by `id` across the cut. An id present on only one side fades in or out in place. Ids must be unique within a page, and one `MorphElement` cannot sit inside another.
- Both rects are measured once, at the cut. Position morph elements with constants rather than values measured after mount, and reserve the final size of any text that grows over time, or the target moves mid-morph.
- Keep `transform` off the morph node. A percentage translate is mis-scaled by the morph and lands the element off target; put it on a plain wrapper around the `MorphElement`.
- `MorphElement` adds no wrapper when its child is a single DOM element; it merges its `className` and `style` onto that child. A crop box around an `<img>` therefore needs its own `<div>` as the morph child.
- Use an opacity-only `enter` on morphing pages. A transform there moves the whole page while the morphing elements travel, and the two motions compete.
- Morphing elements travel in an overlay above both pages. Content on the incoming page that should appear when one lands needs a delay equal to the morph duration, so keep that number in one constant.
- Gate entrance animations with `useIsActivePage()` and render the settled state otherwise. It is true only for the instance the audience is watching; thumbnails, the overview and exports mount the page too, and a morph that starts from a page mid-intro starts from the wrong rect.
- To follow a morph with a plain cut of the same content, add a second page component with no `.transition`, since the transition belongs to the incoming page.

Morph an object only when it carries the story across the cut: a toggle sliding, a card expanding, a row gaining an item.
