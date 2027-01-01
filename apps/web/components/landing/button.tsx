import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'paper';
type Size = 'md' | 'lg';

const base =
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium';

const variants: Record<Variant, string> = {
  primary: 'btn-primary',
  secondary:
    'pressable border border-[color:var(--color-rule)] bg-[color:var(--color-panel)] text-[color:var(--color-text)] hover:border-[color:var(--color-dim)]',
  paper: 'btn-paper',
};

const sizes: Record<Size, string> = {
  md: 'h-9 px-4 text-[13.5px]',
  lg: 'h-11 px-5 text-[14.5px]',
};

export function ButtonLink({
  href,
  children,
  variant = 'primary',
  size = 'md',
  arrow = false,
  className = '',
}: {
  href: ComponentProps<typeof Link>['href'];
  children: ReactNode;
  variant?: Variant;
  size?: Size;
  arrow?: boolean;
  className?: string;
}) {
  return (
    <Link href={href} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}>
      {children}
      {arrow ? <ArrowGlyph /> : null}
    </Link>
  );
}

function ArrowGlyph() {
  return (
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="btn-arrow -mr-1 opacity-70"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}
