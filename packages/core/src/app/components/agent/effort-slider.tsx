import { Sparkles, Zap } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useLocale } from '@/lib/use-locale';
import { cn } from '@/lib/utils';
import type { AgentEffort, AgentProviderId } from '../../../agent/types';

export function EffortSlider({
  levels,
  value,
  provider,
  onChange,
}: {
  levels: AgentEffort[];
  value: AgentEffort | null;
  provider: AgentProviderId;
  onChange: (next: AgentEffort | null) => void;
}) {
  const t = useLocale();
  const travel = useRef<{ start: number; length: number } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [pull, setPull] = useState<{ origin: 'left' | 'right'; amount: number }>({
    origin: 'left',
    amount: 0,
  });
  const [steps, setSteps] = useState(0);
  const last = levels.length - 1;
  const index = value ? levels.indexOf(value) : -1;
  const auto = index < 0;
  const settled = auto ? 0.5 : last > 0 ? index / last : 1;
  const progress = drag ?? settled;
  const peak = !auto && index === last && last > 0;
  const floor = index === 0 && last > 0;

  const previous = useRef(index);
  const direction = index >= previous.current ? 'up' : 'down';
  useEffect(() => {
    previous.current = index;
  }, [index]);

  const select = (next: number) => {
    const clamped = Math.max(0, Math.min(last, next));
    if (clamped === index) return;
    setSteps((n) => n + 1);
    onChange(levels[clamped]);
  };

  const dragTo = (clientX: number) => {
    const { start, length } = travel.current ?? { start: 0, length: 0 };
    const raw = length > 0 ? (clientX - start) / length : settled;
    const pos = Math.max(0, Math.min(1, raw));
    const overshoot = raw - pos;
    setDrag(pos);
    setPull((prev) => ({
      origin: overshoot < 0 ? 'right' : overshoot > 0 ? 'left' : prev.origin,
      amount: 1 - 1 / (1 + Math.abs(overshoot) * RUBBER_BAND),
    }));
    select(Math.round(pos * last));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || drag !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    travel.current = measureTravel(e.currentTarget);
    dragTo(e.clientX);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag !== null) dragTo(e.clientX);
  };

  const endDrag = () => {
    setDrag(null);
    setPull((prev) => (prev.amount === 0 ? prev : { ...prev, amount: 0 }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = auto ? Math.round(last / 2) : index;
    const step: Record<string, number> = {
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      PageUp: last,
      End: last,
      PageDown: 0,
      Home: 0,
    };
    if (!(e.key in step)) return;
    e.preventDefault();
    select(step[e.key]);
  };

  const label = auto ? t.agent.effortAuto : t.agent.efforts[levels[index]];
  const stepped = steps > 0;

  return (
    <div
      className="effort-slider"
      data-agent-provider={provider}
      data-auto={auto || undefined}
      data-peak={peak || undefined}
      data-floor={floor || undefined}
      data-dragging={drag !== null || undefined}
      style={
        {
          '--p': progress,
          '--pull': pull.amount,
          '--pull-origin': pull.origin,
        } as CSSProperties
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">{t.agent.reasoning}</span>
        <button
          type="button"
          aria-pressed={auto}
          onClick={() => onChange(null)}
          className={cn(
            'h-5 rounded-full px-2 text-[10.5px] font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 active:scale-[0.96]',
            auto ? 'bg-foreground text-background hover:text-background' : 'bg-muted',
          )}
        >
          {t.agent.effortAuto}
        </button>
      </div>

      <div className="mt-1.5 h-[22px] overflow-hidden">
        <span
          key={label}
          data-direction={direction}
          className="effort-slider-label block truncate text-[15px] leading-[22px] font-semibold tracking-tight"
        >
          <span className="effort-slider-level">{label}</span>
        </span>
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label={t.agent.reasoning}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={auto ? Math.round(last / 2) : index}
        aria-valuetext={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onKeyDown}
        className="effort-slider-track"
      >
        <span aria-hidden className="effort-slider-rail" />
        <span aria-hidden className="effort-slider-shade" />
        <span aria-hidden className="effort-slider-fill" />
        {levels.map((level, i) => (
          <span
            key={level}
            aria-hidden
            className="effort-slider-tick"
            data-lit={(!auto && i <= index) || undefined}
            style={{ '--at': last > 0 ? i / last : 1 } as CSSProperties}
          />
        ))}
        <span aria-hidden className="effort-slider-thumb">
          {peak && stepped && <span key={`burst-${steps}`} className="effort-slider-burst" />}
          <span key={steps} className="effort-slider-knob" data-step={stepped || undefined} />
        </span>
      </div>

      <div className="mt-2 flex items-center justify-between text-[10.5px] text-muted-foreground">
        <span className="effort-slider-faster flex items-center gap-1">
          <Zap className="size-3" aria-hidden />
          {t.agent.effortFaster}
        </span>
        <span className="effort-slider-smarter flex items-center gap-1">
          {t.agent.effortSmarter}
          <Sparkles className="size-3" aria-hidden />
        </span>
      </div>
    </div>
  );
}

function measureTravel(track: HTMLElement): { start: number; length: number } {
  const rect = track.getBoundingClientRect();
  return { start: rect.left + GAP + THUMB / 2, length: rect.width - THUMB - 2 * GAP };
}

const THUMB = 22;
const GAP = 3;
const RUBBER_BAND = 4;
