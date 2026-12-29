export function followBucketKey(aliases: Map<string, string>, key: string): string {
  let current = key;
  const seen = new Set<string>();
  while (aliases.has(current) && !seen.has(current)) {
    seen.add(current);
    current = aliases.get(current) ?? current;
  }
  return current;
}

export function resolveBucketKey(
  aliases: Map<string, string>,
  requested: string,
  followAlias: boolean,
  requestedOccupied = false,
): string {
  if (!followAlias) return requested;
  if (requestedOccupied) return requested;
  return followBucketKey(aliases, requested);
}

export function recordBucketMove(aliases: Map<string, string>, from: string, to: string): void {
  aliases.set(from, to);
}

export function relocationDecision(
  currentKey: string,
  nextKey: string,
  destinationOccupied: boolean,
): 'stay' | 'update' | 'move' {
  if (nextKey === currentKey) return 'update';
  if (destinationOccupied) return 'stay';
  return 'move';
}
