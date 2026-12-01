import { ChevronRight, type LucideIcon, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { evaluateNumber } from '@/lib/inspector/number-expr';
import { format, useLocale } from '@/lib/use-locale';
import { clamp, cn, round2 } from '@/lib/utils';

export const FIELD_FILL =
  'border border-transparent bg-foreground/[0.05] transition-colors hover:border-foreground/15 dark:bg-foreground/[0.08]';

const FIELD_SURFACE = cn(
  'rounded-[5px] has-[:disabled]:opacity-50 focus-within:border-foreground/40 focus-within:bg-background focus-within:ring-2 dark:focus-within:bg-background focus-within:ring-ring/30 focus-within:hover:border-foreground/40',
  FIELD_FILL,
);

export function Section({
  title,
  action,
  onAdd,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  onAdd?: () => void;
  children?: React.ReactNode;
}) {
  const t = useLocale();
  return (
    <section className="px-4 py-2 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-hairline">
      {onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          aria-label={format(t.inspector.addProperty, { name: title })}
          className="group/add -mx-1 flex h-8 w-[calc(100%+0.5rem)] items-center justify-between gap-2 rounded-[5px] px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <span className="text-[11px] font-semibold text-muted-foreground transition-colors group-hover/add:text-foreground">
            {title}
          </span>
          <span className="flex size-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors group-hover/add:bg-foreground/[0.06] group-hover/add:text-foreground">
            <Plus aria-hidden className="size-3.5" />
          </span>
        </button>
      ) : (
        <div className="flex h-8 items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold text-foreground">{title}</h3>
          {action && <div className="-mr-1 flex items-center gap-0.5">{action}</div>}
        </div>
      )}
      {children && <div className="flex flex-col gap-2 pb-2">{children}</div>}
    </section>
  );
}

export function CollapsibleSection({
  title,
  defaultOpen,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className="group/section border-t border-hairline" open={defaultOpen}>
      <summary className="flex h-10 cursor-pointer list-none items-center justify-between gap-2 px-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
        <span className="text-[11px] font-semibold text-muted-foreground transition-colors group-hover/section:text-foreground group-open/section:text-foreground">
          {title}
        </span>
        <ChevronRight
          aria-hidden
          className="size-3 text-muted-foreground transition-transform duration-200 ease-swift group-open/section:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-2 px-4 pb-3">{children}</div>
    </details>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[68px_1fr] items-center gap-3">
      <Label className="text-[11px] font-normal text-muted-foreground">{label}</Label>
      <div className="flex min-w-0 items-center gap-1">{children}</div>
    </div>
  );
}

// Two value columns plus a gutter that holds a row's own action, so remove
// and lock buttons line up down the panel.
export function PropertyRow({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_1.5rem] items-center gap-2',
        className,
      )}
    >
      {children}
    </div>
  );
}

export const SEGMENT_TRACK =
  'h-7 w-full rounded-[5px] bg-foreground/[0.05] p-0.5 dark:bg-foreground/[0.08]';

export const SEGMENT_ITEM =
  'h-6 min-w-0 flex-1 rounded-[4px] px-1.5 text-[11px] text-muted-foreground hover:bg-transparent hover:text-foreground data-pressed:bg-background data-pressed:text-foreground data-pressed:shadow-[0_0_0_0.5px_oklch(0_0_0/0.1),0_1px_2px_oklch(0_0_0/0.1)] dark:data-pressed:bg-foreground/[0.16] dark:data-pressed:shadow-none';

export function ButtonGroup({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset
      aria-label={label}
      className={cn(
        'flex h-7 min-w-0 items-stretch rounded-[5px] bg-foreground/[0.05] p-0.5 dark:bg-foreground/[0.08] [&>button]:h-auto [&>button]:w-auto [&>button]:min-w-0 [&>button]:flex-1 [&>button]:rounded-[4px]',
        className,
      )}
    >
      {children}
    </fieldset>
  );
}

export function IconAction({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  pressed,
  className,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
            className={cn(
              'shrink-0 text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground aria-pressed:bg-foreground/[0.08] aria-pressed:text-foreground',
              className,
            )}
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

type NumberInputOptions = {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
};

// Typing commits on Enter or blur and accepts arithmetic; arrow keys and
// dragging the label step the value live.
function useNumberInput({
  value,
  onChange,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  step = 1,
  suffix = '',
  disabled = false,
}: NumberInputOptions) {
  const shown = `${round2(value)}${suffix}`;
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  // A canvas click can change the selection before this field blurs, so a
  // typed value commits through the handler that was current on focus.
  const session = useRef<{ onChange: (n: number) => void; cancelled: boolean } | null>(null);
  // A drag keeps writing the object it started on, even if the selection moves.
  const scrub = useRef<{
    x: number;
    travel: number;
    base: number;
    last: number;
    min: number;
    max: number;
    step: number;
    onChange: (n: number) => void;
  } | null>(null);
  const limit = (n: number) => clamp(round2(n), min, max);

  useLayoutEffect(() => {
    void shown;
    if (session.current && draft === null) inputRef.current?.select();
  }, [shown, draft]);

  const inputProps = {
    ref: inputRef,
    type: 'text',
    inputMode: 'decimal',
    autoComplete: 'off',
    spellCheck: false,
    disabled,
    value: draft ?? shown,
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => {
      session.current = { onChange, cancelled: false };
      event.currentTarget.select();
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    onBlur: () => {
      const current = session.current;
      session.current = null;
      if (current && !current.cancelled && draft !== null && !disabled) {
        const parsed = evaluateNumber(draft);
        if (parsed !== null && limit(parsed) !== round2(live.current.value)) {
          current.onChange(limit(parsed));
        }
      }
      setDraft(null);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') {
        event.currentTarget.blur();
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        if (session.current) session.current.cancelled = true;
        event.currentTarget.blur();
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const base = (draft === null ? null : evaluateNumber(draft)) ?? live.current.value;
        const direction = event.key === 'ArrowUp' ? 1 : -1;
        const next = limit(base + direction * step * (event.shiftKey ? 10 : 1));
        setDraft(null);
        if (next !== round2(live.current.value)) live.current.onChange(next);
      }
    },
  } satisfies React.ComponentProps<'input'>;

  const scrubProps = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      let base = round2(live.current.value);
      const typed = draft === null ? null : evaluateNumber(draft);
      if (session.current && !session.current.cancelled && typed !== null) {
        const resolved = limit(typed);
        if (resolved !== base) session.current.onChange(resolved);
        base = resolved;
      }
      if (draft !== null) setDraft(null);
      scrub.current = {
        x: event.clientX,
        travel: 0,
        base,
        last: base,
        min,
        max,
        step,
        onChange: live.current.onChange,
      };
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const state = scrub.current;
      if (!state) return;
      if (disabled) {
        scrub.current = null;
        return;
      }
      const dx = event.clientX - state.x;
      if (!dx) return;
      state.x = event.clientX;
      const wasIdle = Math.abs(state.travel) < SCRUB_THRESHOLD;
      state.travel += dx * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
      if (wasIdle && Math.abs(state.travel) < SCRUB_THRESHOLD) return;
      const next = clamp(
        round2(state.base + Math.round(state.travel) * state.step),
        state.min,
        state.max,
      );
      if (next === state.last) return;
      state.last = next;
      state.onChange(next);
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      const state = scrub.current;
      scrub.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (state && state.last === state.base) inputRef.current?.focus();
    },
    onPointerCancel: () => {
      scrub.current = null;
    },
  };

  return { inputProps, scrubProps };
}

const SCRUB_THRESHOLD = 3;

const INPUT_TEXT =
  'nums h-full min-w-0 bg-transparent font-mono text-[11px] outline-none selection:bg-brand-soft disabled:cursor-not-allowed';

export function NumberField({
  icon: Icon,
  prefix,
  label,
  className,
  ...options
}: NumberInputOptions & {
  icon?: LucideIcon;
  prefix?: string;
  label?: string;
  className?: string;
}) {
  const { inputProps, scrubProps } = useNumberInput(options);
  const hasHandle = Boolean(Icon || prefix);
  return (
    <div title={label} className={cn('flex h-7 min-w-0 items-center', FIELD_SURFACE, className)}>
      {hasHandle && (
        <span
          aria-hidden
          {...scrubProps}
          className={cn(
            'flex h-full w-7 shrink-0 touch-none items-center justify-center text-muted-foreground select-none',
            !options.disabled && 'cursor-ew-resize',
          )}
        >
          {Icon ? (
            <Icon className="size-3.5" />
          ) : (
            <span className="font-mono text-[10px]">{prefix}</span>
          )}
        </span>
      )}
      <input
        aria-label={label}
        {...inputProps}
        className={cn(INPUT_TEXT, 'w-full flex-1 pr-2', !hasHandle && 'pl-2')}
      />
    </div>
  );
}

export function ColorInput({
  label,
  value,
  alpha,
  dim,
  onChange,
  className,
}: {
  label: string;
  value: string;
  alpha?: number;
  dim?: boolean;
  onChange: (hex: string, alpha: number) => void;
  className?: string;
}) {
  const t = useLocale();
  const hex = normalizeHex(value);
  const opacity = alpha ?? 100;
  const [draft, setDraft] = useState<string | null>(null);
  const session = useRef<{
    onChange: (hex: string, alpha: number) => void;
    cancelled: boolean;
  } | null>(null);
  const alphaInput = useNumberInput({
    value: opacity,
    onChange: (next) => onChange(hex, next),
    min: 1,
    max: 100,
    suffix: '%',
  });

  return (
    <div
      title={label}
      className={cn('flex h-7 min-w-0 flex-1 items-center', FIELD_SURFACE, className)}
    >
      <label className="relative ml-1.5 flex size-4 shrink-0 cursor-pointer overflow-hidden rounded-[3px] bg-[repeating-conic-gradient(theme(colors.muted)_0_25%,transparent_0_50%)] bg-[length:8px_8px] ring-1 ring-foreground/15 ring-inset transition-transform duration-150 active:scale-[0.92]">
        {!dim && (
          <span
            aria-hidden
            className="absolute inset-0"
            style={{ backgroundColor: hex, opacity: opacity / 100 }}
          />
        )}
        <input
          type="color"
          aria-label={label}
          value={hex}
          onChange={(event) => onChange(event.target.value, opacity)}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      <input
        type="text"
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? hex.slice(1)}
        onFocus={(event) => {
          session.current = { onChange, cancelled: false };
          event.currentTarget.select();
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const current = session.current;
          session.current = null;
          const parsed = draft === null ? null : parseHex(draft);
          // A field without an opacity input can't keep a translucent color.
          const fits = alpha !== undefined || (parsed?.alpha ?? 100) === 100;
          if (current && !current.cancelled && parsed && fits) {
            current.onChange(parsed.hex, parsed.alpha ?? opacity);
          }
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (session.current) session.current.cancelled = true;
            event.currentTarget.blur();
          }
        }}
        className={cn(INPUT_TEXT, 'w-full flex-1 px-2 uppercase', dim && 'text-muted-foreground')}
      />
      {alpha !== undefined && (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-foreground/10" />
          <input
            aria-label={`${label} · ${t.inspector.opacityLabel}`}
            {...alphaInput.inputProps}
            className={cn(INPUT_TEXT, 'w-12 shrink-0 px-2')}
          />
        </>
      )}
    </div>
  );
}

export function ColorField({
  label,
  value,
  dim,
  onChange,
  onClear,
}: {
  label: string;
  value: string;
  dim?: boolean;
  onChange: (v: string) => void;
  onClear?: () => void;
}) {
  const t = useLocale();
  return (
    <Field label={label}>
      <ColorInput label={label} value={value} dim={dim} onChange={(hex) => onChange(hex)} />
      {onClear && <IconAction label={t.inspector.clearAria} icon={X} onClick={onClear} />}
    </Field>
  );
}

function normalizeHex(value: string): string {
  return parseHex(value)?.hex ?? '#000000';
}

function parseHex(input: string): { hex: string; alpha?: number } | null {
  const raw = input.trim().replace(/^#/, '').toLowerCase();
  if (!/^[0-9a-f]+$/.test(raw)) return null;
  const digits = raw.length === 3 || raw.length === 4 ? raw.replace(/./g, '$&$&') : raw;
  if (digits.length !== 6 && digits.length !== 8) return null;
  const alpha =
    digits.length === 8
      ? clamp(Math.round((Number.parseInt(digits.slice(6), 16) / 255) * 100), 1, 100)
      : undefined;
  return { hex: `#${digits.slice(0, 6)}`, alpha };
}
