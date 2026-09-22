import {
  AlignHorizontalDistributeCenter,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignVerticalDistributeCenter,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDown,
  ArrowUp,
  BringToFront,
  Grid3x3,
  Grip,
  Link2,
  type LucideIcon,
  Magnet,
  RotateCw,
  SendToBack,
  Unlink2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ButtonGroup,
  IconAction,
  NumberField,
  PropertyRow,
  SEGMENT_ITEM,
  SEGMENT_TRACK,
  Section,
} from '@/components/panel/panel-fields';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FramePatch } from '@/lib/inspector/use-visual-editor';
import { canTransform, readCanvas, readFrame, readRotation } from '@/lib/inspector/visual-dom';
import { useLocale } from '@/lib/use-locale';
import { useInspector } from './inspector-provider';

const MIN_SIZE = 8;

type Frame = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  editable: boolean;
  shared: boolean;
};

export function ArrangeSections({
  constrain,
  onConstrainChange,
}: {
  constrain: boolean;
  onConstrainChange: (constrain: boolean) => void;
}) {
  const { selection, opsVersion, visual, committing } = useInspector();
  const { inspector: t } = useLocale();
  const [frame, setFrame] = useState<Frame | null>(null);
  const [toSlide, setToSlide] = useState(false);
  const multiple = selection.length > 1;
  const alignToSlide = !multiple || toSlide;

  useEffect(() => {
    void opsVersion;
    const update = () => {
      const canvas = readCanvas();
      const anchors = selection
        .map((target) => target.anchor)
        .filter((anchor) => anchor.isConnected);
      if (!canvas || anchors.length === 0) {
        setFrame(null);
        return;
      }
      const frames = anchors.map((anchor) => readFrame(anchor, canvas));
      const x = Math.min(...frames.map((frame) => frame.x));
      const y = Math.min(...frames.map((frame) => frame.y));
      setFrame({
        x,
        y,
        width: Math.max(...frames.map((frame) => frame.x + frame.width)) - x,
        height: Math.max(...frames.map((frame) => frame.y + frame.height)) - y,
        rotation: anchors.length === 1 ? readRotation(anchors[0]) : 0,
        editable: selection.every((target) => canTransform(target, canvas)),
        shared: selection.some(
          (target) =>
            canvas.root.querySelectorAll(`[data-slide-loc="${target.line}:${target.column}"]`)
              .length > 1,
        ),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    for (const target of selection) observer.observe(target.anchor);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [selection, opsVersion]);

  if (!frame) return null;
  const blocked = !frame.editable || committing;
  const soloBlocked = multiple || blocked;
  const targets = selection.map((target) => `${target.line}:${target.column}`).join(',');
  const set = (key: keyof FramePatch, patch: FramePatch) =>
    visual.setFrame(patch, `frame:${key}:${targets}`);
  const ratio = frame.width > 0 && frame.height > 0 ? frame.height / frame.width : 1;

  return (
    <div data-arrange className="contents">
      <Section
        title={t.positionLabel}
        action={
          <>
            {visual.grid.enabled && (
              <NumberField
                suffix="px"
                label={t.gridSize}
                value={visual.grid.size}
                min={1}
                disabled={committing}
                onChange={(size) => visual.setGrid((grid) => ({ ...grid, size }))}
                className="mr-1 h-6 w-16"
              />
            )}
            <IconAction
              label={t.smartGuides}
              icon={Magnet}
              disabled={committing}
              pressed={visual.snapping}
              onClick={() => visual.setSnapping(!visual.snapping)}
            />
            <IconAction
              label={t.snapThirds}
              icon={Grid3x3}
              disabled={committing}
              pressed={visual.thirds}
              onClick={() => visual.setThirds(!visual.thirds)}
            />
            <IconAction
              label={t.snapGrid}
              icon={Grip}
              disabled={committing}
              pressed={visual.grid.enabled}
              onClick={() => visual.setGrid((grid) => ({ ...grid, enabled: !grid.enabled }))}
            />
          </>
        }
      >
        {!frame.editable && (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {frame.shared ? t.sharedLayoutHint : t.inlineLayoutHint}
          </p>
        )}
        <PropertyRow>
          <ButtonGroup label={t.alignLabel}>
            <ArrangeButton
              label={t.alignLeft}
              icon={AlignHorizontalJustifyStart}
              disabled={blocked}
              onClick={() => visual.align('left', alignToSlide)}
            />
            <ArrangeButton
              label={t.alignCenter}
              icon={AlignHorizontalJustifyCenter}
              disabled={blocked}
              onClick={() => visual.align('center', alignToSlide)}
            />
            <ArrangeButton
              label={t.alignRight}
              icon={AlignHorizontalJustifyEnd}
              disabled={blocked}
              onClick={() => visual.align('right', alignToSlide)}
            />
          </ButtonGroup>
          <ButtonGroup label={t.alignLabel}>
            <ArrangeButton
              label={t.alignTop}
              icon={AlignVerticalJustifyStart}
              disabled={blocked}
              onClick={() => visual.align('top', alignToSlide)}
            />
            <ArrangeButton
              label={t.alignMiddle}
              icon={AlignVerticalJustifyCenter}
              disabled={blocked}
              onClick={() => visual.align('middle', alignToSlide)}
            />
            <ArrangeButton
              label={t.alignBottom}
              icon={AlignVerticalJustifyEnd}
              disabled={blocked}
              onClick={() => visual.align('bottom', alignToSlide)}
            />
          </ButtonGroup>
        </PropertyRow>
        {multiple && (
          <PropertyRow>
            <ButtonGroup label={t.distributeLabel}>
              <ArrangeButton
                label={t.distributeHorizontal}
                icon={AlignHorizontalDistributeCenter}
                disabled={blocked || selection.length < 3}
                onClick={() => visual.distribute('x')}
              />
              <ArrangeButton
                label={t.distributeVertical}
                icon={AlignVerticalDistributeCenter}
                disabled={blocked || selection.length < 3}
                onClick={() => visual.distribute('y')}
              />
            </ButtonGroup>
            <ToggleGroup
              size="sm"
              spacing={0.5}
              disabled={committing}
              value={[alignToSlide ? 'slide' : 'selection']}
              onValueChange={(value) => {
                if (value.length > 0) setToSlide(value[0] === 'slide');
              }}
              aria-label={t.alignToLabel}
              title={t.alignToLabel}
              className={`col-span-2 ${SEGMENT_TRACK}`}
            >
              <ToggleGroupItem value="selection" className={SEGMENT_ITEM}>
                <span className="truncate">{t.alignToSelection}</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="slide" className={SEGMENT_ITEM}>
                <span className="truncate">{t.alignToSlide}</span>
              </ToggleGroupItem>
            </ToggleGroup>
          </PropertyRow>
        )}
        <PropertyRow>
          <NumberField
            prefix="X"
            label={t.positionX}
            value={frame.x}
            disabled={blocked}
            onChange={(x) => set('x', { x })}
          />
          <NumberField
            prefix="Y"
            label={t.positionY}
            value={frame.y}
            disabled={blocked}
            onChange={(y) => set('y', { y })}
          />
        </PropertyRow>
        <PropertyRow>
          <NumberField
            icon={RotateCw}
            suffix="°"
            label={t.rotationLabel}
            value={frame.rotation}
            disabled={soloBlocked}
            onChange={(rotation) => set('rotation', { rotation })}
          />
          <ButtonGroup label={t.layerLabel}>
            <ArrangeButton
              label={t.bringToFront}
              icon={BringToFront}
              disabled={blocked}
              onClick={() => visual.arrange('front')}
            />
            <ArrangeButton
              label={t.bringForward}
              icon={ArrowUp}
              disabled={blocked}
              onClick={() => visual.arrange('forward')}
            />
            <ArrangeButton
              label={t.sendBackward}
              icon={ArrowDown}
              disabled={blocked}
              onClick={() => visual.arrange('backward')}
            />
            <ArrangeButton
              label={t.sendToBack}
              icon={SendToBack}
              disabled={blocked}
              onClick={() => visual.arrange('back')}
            />
          </ButtonGroup>
        </PropertyRow>
      </Section>

      <Section title={t.layoutSection}>
        <PropertyRow>
          <NumberField
            prefix="W"
            label={t.widthLabel}
            value={frame.width}
            min={MIN_SIZE}
            disabled={soloBlocked}
            onChange={(width) => {
              const scaled = Math.max(width, MIN_SIZE / ratio);
              set('width', constrain ? { width: scaled, height: scaled * ratio } : { width });
            }}
          />
          <NumberField
            prefix="H"
            label={t.heightLabel}
            value={frame.height}
            min={MIN_SIZE}
            disabled={soloBlocked}
            onChange={(height) => {
              const scaled = Math.max(height, MIN_SIZE * ratio);
              set('height', constrain ? { width: scaled / ratio, height: scaled } : { height });
            }}
          />
          <IconAction
            label={t.constrainProportions}
            icon={constrain ? Link2 : Unlink2}
            disabled={soloBlocked}
            pressed={constrain}
            onClick={() => onConstrainChange(!constrain)}
          />
        </PropertyRow>
      </Section>
    </div>
  );
}

function ArrangeButton({
  label,
  icon: Icon,
  onClick,
  disabled = false,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
            className="text-foreground/70 hover:bg-foreground/[0.08]"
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
