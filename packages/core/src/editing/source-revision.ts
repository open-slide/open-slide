import { createHash } from 'node:crypto';

// Names one version of a slide's source, so an edit planned against what the
// client rendered can tell when the file it lands on is a different one.
export function sourceRevision(source: string): string {
  return createHash('sha1').update(source).digest('hex').slice(0, 12);
}
