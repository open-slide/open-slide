import { EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

const STRIPES = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, color-mix(in oklab, var(--foreground) 11%, transparent) 0 5px, transparent 5px 11px)',
};

// Laid over a skipped page's thumbnail so it reads as set aside at a glance
// while its content stays legible.
export function SkippedVeil({ compact = false }: { compact?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0" style={STRIPES}>
      <span
        className={cn(
          'absolute flex items-center justify-center rounded-full bg-background/85 text-foreground/85 ring-1 ring-hairline',
          compact ? 'top-0.5 right-0.5 p-0.5' : 'top-1.5 right-1.5 p-1',
        )}
      >
        <EyeOff className={compact ? 'size-2.5' : 'size-3.5'} strokeWidth={2} />
      </span>
    </div>
  );
}
