// Every element rendered from one JSX site (a `.map`, a shared component)
// carries the same `data-slide-loc`, so the loc alone can't tell them apart.
// A comment left by clicking one of them stores the element's text as `hint`,
// and its pin goes back to the exemplar with the same text.

type TextTree = {
  nodeType: number;
  nodeValue: string | null;
  childNodes: ArrayLike<TextTree>;
};

const TEXT_NODE = 3;
const HINT_MAX_LENGTH = 200;

export function exemplarText(element: TextTree): string {
  const parts: string[] = [];
  const walk = (node: TextTree) => {
    if (node.nodeType === TEXT_NODE) {
      const text = node.nodeValue?.trim();
      if (text) parts.push(text);
      return;
    }
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  walk(element);
  return parts.join(' ').replace(/\s+/g, ' ').slice(0, HINT_MAX_LENGTH);
}

export function pickExemplar<T extends TextTree>(
  candidates: readonly T[],
  hint: string | undefined,
): T | null {
  if (hint && candidates.length > 1) {
    const match = candidates.find((candidate) => exemplarText(candidate) === hint);
    if (match) return match;
  }
  return candidates[0] ?? null;
}
