import {
  ALargeSmall,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Blend,
  Bold,
  CircleHelp,
  CornerLeftUp,
  Crop,
  FileIcon,
  ImageIcon,
  Italic,
  Layers2,
  Minus,
  MoveHorizontal,
  PencilLine,
  Shapes,
  SquareDashed,
  SquareRoundCorner,
  Type,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CollapsibleSection,
  ColorInput,
  FIELD_FILL,
  IconAction,
  NumberField,
  PropertyRow,
  SEGMENT_ITEM,
  SEGMENT_TRACK,
  Section,
} from '@/components/panel/panel-fields';
import { PanelShell } from '@/components/panel/panel-shell';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type Paint, paintValue, readPaint } from '@/lib/inspector/color';
import { findSlideSource } from '@/lib/inspector/fiber';
import { hasOnlyInlineTextChildren } from '@/lib/inspector/inline-text';
import { sameSlideLoc } from '@/lib/inspector/slide-loc';
import { styleContext } from '@/lib/inspector/text-selection';
import type { EditOp } from '@/lib/inspector/use-editor';
import { useAgentSocketConnected } from '@/lib/use-agent-socket';
import { format, useLocale } from '@/lib/use-locale';
import { cn, round2 } from '@/lib/utils';
import type { Locale } from '../../../locale/types';
import { ArrangeSections } from './arrange-panel';
import { AssetPickerDialog } from './asset-picker-dialog';
import { type SelectedTarget, useInspector } from './inspector-provider';
import { type PageInfo, PagePanel } from './page-panel';

type ElementSnapshot = {
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  color: Paint;
  fill: Paint | null;
  textAlign: 'left' | 'center' | 'right' | 'justify';
  lineHeight: number | null;
  letterSpacing: number;
  opacity: number;
  radius: { value: number; unit: 'px' | '%' };
  border: (Paint & { width: number }) | null;
  shadow: ShadowPreset | 'custom';
  text: string | null;
  imageSrc: string | null;
  placeholder: { hint: string; width?: number; height?: number } | null;
};

type ContentSelection = { start: number; end: number };
type StylePreview = Partial<
  Pick<ElementSnapshot, 'fontSize' | 'fontWeight' | 'fontStyle' | 'color'>
>;
type RangeStylePreview = {
  anchor: HTMLElement;
  start: number;
  end: number;
  values: StylePreview;
};

function resolveSelectedTarget(target: SelectedTarget, slideId: string): SelectedTarget {
  const hit = findSlideSource(target.anchor, slideId, { hostOnly: true });
  if (!hit) return target;
  if (
    sameSlideLoc(hit, { file: target.file ?? null, line: target.line, column: target.column }) &&
    hit.anchor === target.anchor
  ) {
    return target;
  }
  return { file: hit.file, line: hit.line, column: hit.column, anchor: hit.anchor };
}

export function InspectorPanel({
  page,
  constrain,
  onConstrainChange,
}: {
  page?: PageInfo;
  constrain: boolean;
  onConstrainChange: (constrain: boolean) => void;
}) {
  const {
    togglePanel,
    inlineEdit,
    inlineSelection,
    startInlineEdit,
    stopInlineEdit,
    applyInlineStyle,
    slideId,
    selected,
    selection,
    setSelected,
    bufferOps,
    pendingCount,
    opsVersion,
    applyEdit,
    visual,
    committing,
  } = useInspector();
  const [snapshot, setSnapshot] = useState<ElementSnapshot | null>(null);
  const [contentSelection, setContentSelection] = useState<ContentSelection | null>(null);
  const [rangeStylePreview, setRangeStylePreview] = useState<RangeStylePreview | null>(null);
  const reloadCounter = useReloadCounter();
  const t = useLocale();

  useEffect(() => {
    void selected;
    setContentSelection(null);
    setRangeStylePreview(null);
  }, [selected]);

  useLayoutEffect(() => {
    void reloadCounter;
    void pendingCount;
    void opsVersion;
    if (!selected) {
      setSnapshot(null);
      return;
    }
    const anchor = selected.anchor;
    if (!anchor.isConnected) return;
    setSnapshot(readSnapshot(anchor));
  }, [selected, reloadCounter, pendingCount, opsVersion]);

  const apply = useCallback(
    (ops: EditOp[]) => {
      if (!selected) return;
      const target = resolveSelectedTarget(selected, slideId);
      if (target !== selected) setSelected(target);
      bufferOps(target.line, target.column, target.anchor, ops, target.file);
      if (target.anchor.isConnected) setSnapshot(readSnapshot(target.anchor));
    },
    [selected, setSelected, slideId, bufferOps],
  );

  const multiple = selection.length > 1;
  const hasSelection = Boolean(selected && snapshot);
  const textSelected = Boolean(selected && snapshot && snapshot.text !== null);
  const imageSelected = Boolean(snapshot?.imageSrc || snapshot?.placeholder);
  const title = !hasSelection
    ? page
      ? format(t.inspector.pageLabel, { page: page.index + 1, total: page.total })
      : t.inspector.format
    : multiple
      ? format(t.inspector.selectionCount, { count: selection.length })
      : textSelected
        ? t.inspector.elementText
        : imageSelected
          ? t.inspector.elementImage
          : t.inspector.elementShape;
  const TitleIcon = !hasSelection
    ? FileIcon
    : multiple
      ? Layers2
      : textSelected
        ? Type
        : imageSelected
          ? ImageIcon
          : Shapes;
  const selectedInlineRange =
    inlineEdit?.anchor === selected?.anchor && inlineSelection ? inlineSelection : null;
  const contentRange =
    !inlineEdit &&
    snapshot &&
    snapshot.text !== null &&
    contentSelection &&
    contentSelection.end > contentSelection.start
      ? contentSelection
      : null;
  const rangePreviewApplies =
    contentRange &&
    rangeStylePreview &&
    rangeStylePreview.anchor === selected?.anchor &&
    rangeStylePreview.start === contentRange.start &&
    rangeStylePreview.end === contentRange.end;
  const rangeSnapshot =
    selected && selectedInlineRange && snapshot
      ? { ...snapshot, ...readTypography(styleContext(selected.anchor, selectedInlineRange)) }
      : snapshot;
  const typographySnapshot =
    rangePreviewApplies && rangeSnapshot
      ? { ...rangeSnapshot, ...rangeStylePreview.values }
      : rangeSnapshot;
  const applyTextStyle = (ops: EditOp[]) => {
    if (!selected || !snapshot) return;
    if (applyInlineStyle(ops)) {
      if (selected.anchor.isConnected) setSnapshot(readSnapshot(selected.anchor));
      return;
    }
    const styleOps = ops.flatMap((op) => (op.kind === 'set-style' ? [op] : []));
    const target = resolveSelectedTarget(selected, slideId);
    if (target !== selected) setSelected(target);
    if (
      contentRange &&
      snapshot.text !== null &&
      styleOps.length === 1 &&
      styleOps.length === ops.length &&
      styleOps.every((op) => INLINE_CONTENT_STYLE_KEYS.has(op.key))
    ) {
      bufferOps(
        target.line,
        target.column,
        target.anchor,
        styleOps.map((op) => ({
          kind: 'set-text-range-style',
          start: contentRange.start,
          end: contentRange.end,
          key: op.key,
          value: op.value,
          prevText: snapshot.text ?? undefined,
        })),
        target.file,
      );
      setRangeStylePreview((current) => ({
        anchor: target.anchor,
        start: contentRange.start,
        end: contentRange.end,
        values: {
          ...(current?.anchor === target.anchor &&
          current.start === contentRange.start &&
          current.end === contentRange.end
            ? current.values
            : {}),
          ...stylePreviewFromOps(styleOps),
        },
      }));
      if (target.anchor.isConnected) setSnapshot(readSnapshot(target.anchor));
      return;
    }
    if (
      snapshot.text !== null &&
      styleOps.length > 0 &&
      styleOps.length === ops.length &&
      styleOps.every((op) => INLINE_CONTENT_STYLE_KEYS.has(op.key))
    ) {
      bufferOps(
        target.line,
        target.column,
        target.anchor,
        styleOps.map((op) => ({ ...op, prevText: snapshot.text ?? undefined })),
        target.file,
      );
      if (target.anchor.isConnected) setSnapshot(readSnapshot(target.anchor));
      return;
    }
    apply(ops);
  };

  const rangeSelected = Boolean(
    selectedInlineRange && selectedInlineRange.end > selectedInlineRange.start,
  );
  const footer =
    selected && snapshot && !multiple ? (
      <CollapsibleSection title={t.inspector.sourceSection}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10.5px] text-muted-foreground">
            &lt;{selected.anchor.tagName.toLowerCase()}&gt; · {selected.line}:{selected.column}
          </span>
          <AgentWatchingBadge />
        </div>
      </CollapsibleSection>
    ) : undefined;
  const set = (key: string, value: string | null): EditOp => ({ kind: 'set-style', key, value });
  const fillTitle = textSelected ? t.inspector.backgroundColor : t.inspector.fillSection;
  const shadowKey = textSelected ? 'textShadow' : 'boxShadow';

  return (
    <div
      className="flex h-full w-full min-w-0 shrink-0 flex-col"
      onPointerDownCapture={(event) => {
        if (!inlineEdit || !(event.target instanceof Element)) return;
        if (event.target.closest('[data-arrange]')) {
          stopInlineEdit();
          return;
        }
        const button = event.target.closest('button');
        if (button && !button.matches('[aria-haspopup]')) event.preventDefault();
      }}
    >
      <PanelShell
        uiAttr="inspector"
        header={
          <>
            <div className="flex min-w-0 items-center gap-2">
              <TitleIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <h2 className="truncate font-heading text-[12px] font-semibold tracking-tight">
                {title}
              </h2>
            </div>
            <div className="-mr-1 flex shrink-0 items-center gap-0.5">
              {hasSelection && (
                <div data-arrange className="contents">
                  <IconAction
                    label={t.inspector.selectParent}
                    icon={CornerLeftUp}
                    disabled={multiple || committing}
                    onClick={visual.selectParent}
                  />
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="cursor-help text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                          aria-label={t.inspector.visualEditorHint}
                        />
                      }
                    >
                      <CircleHelp />
                    </TooltipTrigger>
                    <TooltipContent
                      side="bottom"
                      align="end"
                      sideOffset={6}
                      className="max-w-64 leading-relaxed"
                    >
                      {t.inspector.visualEditorHint}
                    </TooltipContent>
                  </Tooltip>
                </div>
              )}
              <IconAction label={t.inspector.closeFormatPanel} icon={X} onClick={togglePanel} />
            </div>
          </>
        }
        footer={footer}
      >
        {selected && snapshot && typographySnapshot ? (
          <>
            <ArrangeSections constrain={constrain} onConstrainChange={onConstrainChange} />
            {!multiple && (
              <>
                <Section title={t.inspector.appearanceSection}>
                  <PropertyRow>
                    <NumberField
                      icon={Blend}
                      label={t.inspector.opacityLabel}
                      value={snapshot.opacity}
                      onChange={(n) =>
                        apply([set('opacity', n >= 100 ? null : String(round2(n / 100)))])
                      }
                      min={0}
                      max={100}
                      suffix="%"
                    />
                    <NumberField
                      icon={SquareRoundCorner}
                      label={t.inspector.cornerRadiusLabel}
                      value={snapshot.radius.value}
                      onChange={(n) =>
                        apply([
                          set(
                            'borderRadius',
                            n === 0 ? null : `${round2(n)}${snapshot.radius.unit}`,
                          ),
                        ])
                      }
                      min={0}
                      max={snapshot.radius.unit === '%' ? 50 : 1000}
                      suffix={snapshot.radius.unit === '%' ? '%' : undefined}
                    />
                  </PropertyRow>
                </Section>
                {textSelected && (
                  <Section title={t.inspector.typographySection}>
                    {rangeSelected && (
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t.inspector.textSelectionHint}
                      </p>
                    )}
                    <PropertyRow>
                      <FontWeightField snapshot={typographySnapshot} apply={applyTextStyle} />
                      <FontSizeField snapshot={typographySnapshot} apply={applyTextStyle} />
                    </PropertyRow>
                    <PropertyRow>
                      <LineHeightField snapshot={snapshot} apply={apply} />
                      <LetterSpacingField snapshot={snapshot} apply={apply} />
                    </PropertyRow>
                    <PropertyRow>
                      <TextAlignField snapshot={snapshot} apply={apply} />
                      <StyleToggles snapshot={typographySnapshot} apply={applyTextStyle} />
                    </PropertyRow>
                  </Section>
                )}
                {textSelected && (
                  <Section
                    title={t.inspector.contentSection}
                    action={
                      <IconAction
                        label={t.inspector.editText}
                        icon={PencilLine}
                        onClick={() => startInlineEdit(selected)}
                      />
                    }
                  >
                    <ContentField
                      snapshot={snapshot}
                      apply={apply}
                      onFocus={stopInlineEdit}
                      onSelectionChange={setContentSelection}
                    />
                  </Section>
                )}
                {snapshot.imageSrc !== null && (
                  <Section title={t.inspector.imageSection}>
                    <ImageField src={snapshot.imageSrc} anchor={selected.anchor} />
                  </Section>
                )}
                {snapshot.placeholder && (
                  <Section title={t.inspector.imagePlaceholderSection}>
                    <PlaceholderField
                      slideId={slideId}
                      hint={snapshot.placeholder.hint}
                      line={selected.line}
                      column={selected.column}
                      file={selected.file ?? null}
                      applyEdit={applyEdit}
                    />
                  </Section>
                )}
                {textSelected && (
                  <Section title={t.inspector.fillSection}>
                    <PropertyRow>
                      <ColorInput
                        label={t.inspector.textColor}
                        value={typographySnapshot.color.hex}
                        alpha={typographySnapshot.color.alpha}
                        onChange={(hex, alpha) =>
                          applyTextStyle([set('color', paintValue({ hex, alpha }))])
                        }
                        className="col-span-2"
                      />
                    </PropertyRow>
                  </Section>
                )}
                <Section
                  title={fillTitle}
                  onAdd={
                    snapshot.fill ? undefined : () => apply([set('backgroundColor', DEFAULT_FILL)])
                  }
                >
                  {snapshot.fill && (
                    <PropertyRow>
                      <ColorInput
                        label={fillTitle}
                        value={snapshot.fill.hex}
                        alpha={snapshot.fill.alpha}
                        onChange={(hex, alpha) =>
                          apply([set('backgroundColor', paintValue({ hex, alpha }))])
                        }
                        className="col-span-2"
                      />
                      <IconAction
                        label={format(t.inspector.removeProperty, { name: fillTitle })}
                        icon={Minus}
                        onClick={() => apply([set('backgroundColor', null)])}
                      />
                    </PropertyRow>
                  )}
                </Section>
                <Section
                  title={t.inspector.borderLabel}
                  onAdd={
                    snapshot.border
                      ? undefined
                      : () =>
                          apply([
                            set('borderStyle', 'solid'),
                            set('borderWidth', `${DEFAULT_BORDER_WIDTH}px`),
                            set('borderColor', paintValue(snapshot.color)),
                          ])
                  }
                >
                  {snapshot.border && (
                    <>
                      <PropertyRow>
                        <ColorInput
                          label={t.inspector.borderLabel}
                          value={snapshot.border.hex}
                          alpha={snapshot.border.alpha}
                          onChange={(hex, alpha) =>
                            apply([set('borderColor', paintValue({ hex, alpha }))])
                          }
                          className="col-span-2"
                        />
                        <IconAction
                          label={format(t.inspector.removeProperty, {
                            name: t.inspector.borderLabel,
                          })}
                          icon={Minus}
                          onClick={() =>
                            apply([
                              set('borderStyle', 'none'),
                              set('borderWidth', null),
                              set('borderColor', null),
                            ])
                          }
                        />
                      </PropertyRow>
                      <PropertyRow>
                        <NumberField
                          icon={SquareDashed}
                          label={t.inspector.borderWidthLabel}
                          value={snapshot.border.width}
                          onChange={(n) => apply([set('borderWidth', `${round2(n)}px`)])}
                          min={1}
                          max={200}
                        />
                      </PropertyRow>
                    </>
                  )}
                </Section>
                <Section
                  title={t.inspector.shadowLabel}
                  onAdd={
                    snapshot.shadow === 'none'
                      ? () => apply([set(shadowKey, shadowValue('soft', textSelected))])
                      : undefined
                  }
                >
                  {snapshot.shadow !== 'none' && (
                    <PropertyRow>
                      <ShadowField
                        value={snapshot.shadow}
                        onChange={(preset) =>
                          apply([set(shadowKey, shadowValue(preset, textSelected))])
                        }
                      />
                      <IconAction
                        label={format(t.inspector.removeProperty, {
                          name: t.inspector.shadowLabel,
                        })}
                        icon={Minus}
                        onClick={() => apply([set(shadowKey, null)])}
                      />
                    </PropertyRow>
                  )}
                </Section>
              </>
            )}
          </>
        ) : page ? (
          <PagePanel page={page} />
        ) : null}
      </PanelShell>
    </div>
  );
}

const DEFAULT_FILL = '#d9d9d9';
const DEFAULT_BORDER_WIDTH = 2;

const SHADOW_PRESETS = ['none', 'soft', 'medium', 'strong'] as const;
type ShadowPreset = (typeof SHADOW_PRESETS)[number];

const BOX_SHADOWS: Record<Exclude<ShadowPreset, 'none'>, string> = {
  soft: '0px 4px 16px rgba(0, 0, 0, 0.12)',
  medium: '0px 12px 32px rgba(0, 0, 0, 0.2)',
  strong: '0px 24px 64px rgba(0, 0, 0, 0.35)',
};
const TEXT_SHADOWS: Record<Exclude<ShadowPreset, 'none'>, string> = {
  soft: '0px 2px 6px rgba(0, 0, 0, 0.2)',
  medium: '0px 4px 12px rgba(0, 0, 0, 0.35)',
  strong: '0px 8px 24px rgba(0, 0, 0, 0.5)',
};

function shadowValue(preset: ShadowPreset, text: boolean): string | null {
  return preset === 'none' ? null : (text ? TEXT_SHADOWS : BOX_SHADOWS)[preset];
}

// Compared through a probe element so both sides carry the browser's own
// serialization of the shadow.
function readShadow(el: HTMLElement, text: boolean): ShadowPreset | 'custom' {
  const key = text ? 'textShadow' : 'boxShadow';
  const current = getComputedStyle(el)[key];
  if (!current || current === 'none') return 'none';
  const probe = document.createElement('div');
  document.body.appendChild(probe);
  try {
    for (const preset of SHADOW_PRESETS) {
      const value = shadowValue(preset, text);
      if (!value) continue;
      probe.style[key] = value;
      if (getComputedStyle(probe)[key] === current) return preset;
    }
  } finally {
    probe.remove();
  }
  return 'custom';
}

function ShadowField({
  value,
  onChange,
}: {
  value: ShadowPreset | 'custom';
  onChange: (preset: ShadowPreset) => void;
}) {
  const { inspector: t } = useLocale();
  const labels: Record<ShadowPreset | 'custom', string> = {
    none: t.shadowNone,
    soft: t.shadowSoft,
    medium: t.shadowMedium,
    strong: t.shadowStrong,
    custom: t.shadowCustom,
  };
  return (
    <Select
      items={labels}
      value={value}
      onValueChange={(next) => {
        if (next && next !== 'custom') onChange(next as ShadowPreset);
      }}
    >
      <SelectTrigger
        size="sm"
        className={cn('col-span-2 w-full min-w-0 text-xs', FIELD_FILL)}
        aria-label={t.shadowLabel}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {SHADOW_PRESETS.filter((preset) => preset !== 'none').map((preset) => (
            <SelectItem key={preset} value={preset} className="text-xs">
              {labels[preset]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

const INLINE_CONTENT_STYLE_KEYS = new Set([
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontFamily',
  'color',
]);

function stylePreviewFromOps(ops: Array<Extract<EditOp, { kind: 'set-style' }>>): StylePreview {
  const preview: StylePreview = {};
  for (const op of ops) {
    if (op.key === 'fontSize' && op.value) {
      const n = parseFloat(op.value);
      if (Number.isFinite(n)) preview.fontSize = n;
    } else if (op.key === 'fontWeight') {
      preview.fontWeight = op.value ? Number(op.value) || 400 : 400;
    } else if (op.key === 'fontStyle') {
      preview.fontStyle = op.value === 'italic' ? 'italic' : 'normal';
    } else if (op.key === 'color' && op.value) {
      const paint = readPaint(op.value);
      if (paint) preview.color = paint;
    }
  }
  return preview;
}

function ContentField({
  snapshot,
  apply,
  onFocus,
  onSelectionChange,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
  onFocus: () => void;
  onSelectionChange?: (selection: ContentSelection | null) => void;
}) {
  // Mirror the value locally and skip syncs during IME composition;
  // a re-render mid-composition would otherwise clobber in-progress
  // candidates (Bopomofo/Pinyin only commit on candidate selection).
  const [local, setLocal] = useState(snapshot.text ?? '');
  const composingRef = useRef(false);
  const t = useLocale();

  useEffect(() => {
    if (!composingRef.current) setLocal(snapshot.text ?? '');
  }, [snapshot.text]);

  const reportSelection = (el: HTMLTextAreaElement) => {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    onSelectionChange?.(end > start ? { start, end } : null);
  };

  return (
    <Textarea
      aria-label={t.inspector.elementTextPlaceholder}
      onFocus={onFocus}
      value={local}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        const v = e.currentTarget.value;
        setLocal(v);
        reportSelection(e.currentTarget);
        apply([{ kind: 'set-text', value: v }]);
      }}
      onChange={(e) => {
        const v = e.target.value;
        setLocal(v);
        reportSelection(e.currentTarget);
        if (!composingRef.current) {
          apply([{ kind: 'set-text', value: v }]);
        }
      }}
      onKeyUp={(e) => reportSelection(e.currentTarget)}
      onMouseUp={(e) => reportSelection(e.currentTarget)}
      onSelect={(e) => reportSelection(e.currentTarget)}
      wrap="off"
      rows={3}
      className={cn(
        'field-sizing-fixed min-h-16 w-full resize-none overflow-x-auto whitespace-pre px-2 py-1.5 text-xs focus-visible:bg-background dark:focus-visible:bg-background',
        FIELD_FILL,
      )}
      placeholder={t.inspector.elementTextPlaceholder}
    />
  );
}

function FontSizeField({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  return (
    <NumberField
      icon={ALargeSmall}
      label={t.inspector.sizeLabel}
      value={Math.round(snapshot.fontSize)}
      onChange={(px) =>
        apply([{ kind: 'set-style', key: 'fontSize', value: `${Math.round(px)}px` }])
      }
      min={1}
      max={400}
    />
  );
}

function getWeightOptions(t: Locale): { value: string; label: string }[] {
  return [
    { value: '300', label: t.inspector.weightLight },
    { value: '400', label: t.inspector.weightRegular },
    { value: '500', label: t.inspector.weightMedium },
    { value: '600', label: t.inspector.weightSemibold },
    { value: '700', label: t.inspector.weightBold },
    { value: '800', label: t.inspector.weightExtrabold },
  ];
}

function FontWeightField({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  const weightOptions = getWeightOptions(t);
  return (
    <Select
      items={Object.fromEntries(weightOptions.map((opt) => [opt.value, opt.label]))}
      value={String(snapshot.fontWeight)}
      onValueChange={(value) => {
        apply([{ kind: 'set-style', key: 'fontWeight', value: String(Number(value)) }]);
      }}
    >
      <SelectTrigger
        size="sm"
        className={cn('w-full min-w-0 text-xs', FIELD_FILL)}
        aria-label={t.inspector.weightLabel}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {weightOptions.map((opt) => (
            <SelectItem key={opt.value} value={opt.value} className="text-xs">
              {opt.label}
              <span aria-hidden className="ml-1.5 font-mono text-[10.5px] opacity-60">
                {opt.value}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function StyleToggles({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  const bold = snapshot.fontWeight >= 600;
  const italic = snapshot.fontStyle === 'italic';
  const value = [...(bold ? ['bold'] : []), ...(italic ? ['italic'] : [])];
  return (
    <ToggleGroup
      multiple
      size="sm"
      spacing={0.5}
      className={SEGMENT_TRACK}
      value={value}
      onValueChange={(next) => {
        const ops: EditOp[] = [];
        const nextBold = next.includes('bold');
        const nextItalic = next.includes('italic');
        if (nextBold !== bold) {
          ops.push({ kind: 'set-style', key: 'fontWeight', value: nextBold ? '700' : '400' });
        }
        if (nextItalic !== italic) {
          ops.push({
            kind: 'set-style',
            key: 'fontStyle',
            value: nextItalic ? 'italic' : 'normal',
          });
        }
        if (ops.length > 0) apply(ops);
      }}
      aria-label={t.inspector.styleLabel}
    >
      <ToggleGroupItem
        value="bold"
        aria-label={t.inspector.boldAria}
        title={t.inspector.boldAria}
        className={SEGMENT_ITEM}
      >
        <Bold />
      </ToggleGroupItem>
      <ToggleGroupItem
        value="italic"
        aria-label={t.inspector.italicAria}
        title={t.inspector.italicAria}
        className={SEGMENT_ITEM}
      >
        <Italic />
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function LineHeightField({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  return (
    <NumberField
      icon={UnfoldVertical}
      label={t.inspector.lineHeightLabel}
      value={round2(snapshot.lineHeight ?? 1.4)}
      onChange={(n) => apply([{ kind: 'set-style', key: 'lineHeight', value: String(round2(n)) }])}
      step={0.05}
      min={0.5}
      max={5}
    />
  );
}

function LetterSpacingField({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  return (
    <NumberField
      icon={MoveHorizontal}
      label={t.inspector.trackingLabel}
      value={round2(snapshot.letterSpacing)}
      onChange={(n) =>
        apply([
          { kind: 'set-style', key: 'letterSpacing', value: n === 0 ? null : `${round2(n)}px` },
        ])
      }
      step={0.1}
      min={-20}
      max={50}
    />
  );
}

const ALIGN_OPTIONS = [
  { v: 'left', icon: AlignLeft },
  { v: 'center', icon: AlignCenter },
  { v: 'right', icon: AlignRight },
  { v: 'justify', icon: AlignJustify },
] as const;

function TextAlignField({
  snapshot,
  apply,
}: {
  snapshot: ElementSnapshot;
  apply: (ops: EditOp[]) => void;
}) {
  const t = useLocale();
  return (
    <ToggleGroup
      size="sm"
      spacing={0.5}
      className={SEGMENT_TRACK}
      value={[snapshot.textAlign]}
      onValueChange={(value) => {
        const next = value[0];
        if (!next) return;
        apply([{ kind: 'set-style', key: 'textAlign', value: next === 'left' ? null : next }]);
      }}
      aria-label={t.inspector.alignLabel}
    >
      {ALIGN_OPTIONS.map(({ v, icon: Icon }) => (
        <ToggleGroupItem key={v} value={v} aria-label={v} title={v} className={SEGMENT_ITEM}>
          <Icon />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ImageField({ src, anchor }: { src: string; anchor: HTMLElement }) {
  const t = useLocale();
  const { openCrop, openReplace } = useInspector();
  const isImage = anchor.tagName === 'IMG';
  return (
    <div className="flex items-center gap-2">
      <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[5px] bg-[repeating-conic-gradient(theme(colors.muted)_0_25%,transparent_0_50%)] bg-[length:8px_8px] ring-1 ring-foreground/10 ring-inset">
        <img
          src={src}
          alt=""
          className="size-full object-contain"
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className={cn('w-full justify-start', FIELD_FILL)}
          onClick={() => openReplace(anchor)}
        >
          <ImageIcon />
          {t.inspector.replace}
        </Button>
        {isImage && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn('w-full justify-start', FIELD_FILL)}
            onClick={() => openCrop(anchor as HTMLImageElement)}
          >
            <Crop />
            {t.inspector.crop}
          </Button>
        )}
      </div>
    </div>
  );
}

function PlaceholderField({
  slideId,
  hint,
  line,
  column,
  file,
  applyEdit,
}: {
  slideId: string;
  hint: string;
  line: number;
  column: number;
  file?: string | null;
  applyEdit: (line: number, column: number, ops: EditOp[], file?: string | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const t = useLocale();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {t.inspector.placeholderHintLabel}{' '}
        <span className="font-medium text-foreground">{hint}</span>
      </p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn('w-full', FIELD_FILL)}
        disabled={submitting}
        onClick={() => setOpen(true)}
      >
        <ImageIcon />
        {t.inspector.replace}
      </Button>
      {open && (
        <AssetPickerDialog
          slideId={slideId}
          onClose={() => setOpen(false)}
          onPick={async (asset, scope) => {
            setOpen(false);
            setSubmitting(true);
            try {
              const assetPath =
                scope === 'global' ? `@assets/${asset.name}` : `./assets/${asset.name}`;
              await applyEdit(
                line,
                column,
                [
                  {
                    kind: 'replace-placeholder-with-image',
                    assetPath,
                  },
                ],
                file,
              );
            } finally {
              setSubmitting(false);
            }
          }}
        />
      )}
    </div>
  );
}

function AgentWatchingBadge() {
  const t = useLocale();
  const connected = useAgentSocketConnected();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="flex shrink-0 cursor-help items-center gap-1.5 rounded-[3px] border border-hairline bg-card px-1.5 py-px text-[10.5px] text-foreground/85 outline-none transition-colors duration-150 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <span aria-hidden className="relative flex size-1.5 items-center justify-center">
              {connected ? (
                <>
                  <span className="absolute inline-flex size-full rounded-full bg-emerald-500 opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                </>
              ) : (
                <span className="relative inline-flex size-1.5 rounded-full bg-rose-500" />
              )}
            </span>
            {connected ? t.inspector.agentWatching : t.inspector.agentNotWatching}
          </button>
        }
      />
      <TooltipContent
        side="bottom"
        align="end"
        className="w-max max-w-[min(520px,calc(100vw-2rem))] text-center leading-relaxed"
      >
        {connected ? t.inspector.agentWatchingTooltip : t.inspector.agentNotWatchingTooltip}
      </TooltipContent>
    </Tooltip>
  );
}

function readSnapshot(el: HTMLElement): ElementSnapshot {
  const cs = getComputedStyle(el);
  const text =
    el.tagName !== 'IMG' &&
    el.dataset.slidePlaceholder === undefined &&
    hasOnlyInlineTextChildren(el) &&
    (el.textContent?.trim() || /^(H[1-6]|P|SPAN|LABEL|BLOCKQUOTE|LI|PRE|CODE)$/.test(el.tagName))
      ? readEditableText(el)
      : null;
  const imageSrc =
    el.tagName === 'IMG'
      ? (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src || null
      : null;
  const ph = el.dataset.slidePlaceholder ?? null;
  const placeholder =
    ph !== null
      ? {
          hint: ph,
          width: el.dataset.placeholderW ? Number(el.dataset.placeholderW) : undefined,
          height: el.dataset.placeholderH ? Number(el.dataset.placeholderH) : undefined,
        }
      : null;

  const borderWidth = cs.borderTopStyle === 'none' ? 0 : round2(parseFloat(cs.borderTopWidth) || 0);
  const borderPaint = borderWidth > 0 ? readPaint(cs.borderTopColor) : null;
  const radius = cs.borderTopLeftRadius.split(' ')[0];

  return {
    ...readTypography(el),
    opacity: Math.round((Number.parseFloat(cs.opacity) || 0) * 100),
    radius: {
      value: round2(parseFloat(radius) || 0),
      unit: radius.endsWith('%') ? '%' : 'px',
    },
    border: borderPaint ? { ...borderPaint, width: borderWidth } : null,
    shadow: readShadow(el, text !== null),
    fill: readPaint(cs.backgroundColor),
    textAlign: normalizeTextAlign(cs.textAlign),
    lineHeight: parseLineHeight(cs.lineHeight, parseFloat(cs.fontSize) || 16),
    letterSpacing: parseLetterSpacing(cs.letterSpacing),
    text,
    imageSrc,
    placeholder,
  };
}

function readTypography(el: HTMLElement) {
  const cs = getComputedStyle(el);
  return {
    fontSize: parseFloat(cs.fontSize) || 16,
    fontWeight: parseInt(cs.fontWeight, 10) || 400,
    fontStyle: cs.fontStyle === 'italic' ? ('italic' as const) : ('normal' as const),
    color: readPaint(cs.color) ?? { hex: '#000000', alpha: 100 },
  };
}

function readEditableText(el: HTMLElement): string {
  const parts: string[] = [];
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      parts.push(renderedTextNodeValue(child as Text));
    } else if (child instanceof HTMLBRElement) {
      parts.push('\n');
    } else if (child instanceof HTMLElement) {
      parts.push(readEditableText(child));
    }
  }
  return normalizeRenderedText(parts);
}

function normalizeRenderedText(parts: string[]): string {
  return parts
    .map((part, index) => {
      if (part === '\n') return part;
      let next = part;
      if (parts[index - 1] === '\n') next = next.replace(/^\s+/, '');
      if (parts[index + 1] === '\n') next = next.replace(/\s+$/, '');
      return next;
    })
    .join('');
}

function renderedTextNodeValue(node: Text): string {
  const value = node.textContent ?? '';
  const whiteSpace = node.parentElement ? getComputedStyle(node.parentElement).whiteSpace : '';
  if (whiteSpace === 'pre' || whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces') {
    return value;
  }
  return value.replace(/\s+/g, ' ');
}

function normalizeTextAlign(v: string): ElementSnapshot['textAlign'] {
  if (v === 'center' || v === 'right' || v === 'justify') return v;
  return 'left';
}

function parseLineHeight(value: string, fontSize: number): number | null {
  if (!value || value === 'normal') return null;
  const n = parseFloat(value);
  if (!Number.isFinite(n) || n === 0) return null;
  return round2(n / fontSize);
}

function parseLetterSpacing(value: string): number {
  if (!value || value === 'normal') return 0;
  const n = parseFloat(value);
  return Number.isFinite(n) ? round2(n) : 0;
}

function useReloadCounter(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!import.meta.hot) return;
    const handler = () => setN((x) => x + 1);
    import.meta.hot.on('vite:afterUpdate', handler);
    return () => {
      import.meta.hot?.off('vite:afterUpdate', handler);
    };
  }, []);
  return n;
}
