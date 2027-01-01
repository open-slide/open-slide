import {
  ArrowDown,
  ArrowUp,
  BringToFront,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crop,
  ImageIcon,
  PencilLine,
  Scissors,
  SendToBack,
  SquareDashedMousePointer,
  Trash2,
  Type,
} from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { findSlideSource } from '@/lib/inspector/fiber';
import {
  isEditableTextContainer,
  isInspectableEventTarget,
  pickElement,
  pickInspectorTarget,
} from '@/lib/inspector/pick-target';
import { canTransform, readCanvas, readFrame } from '@/lib/inspector/visual-dom';
import { IS_APPLE } from '@/lib/keys';
import { useLocale } from '@/lib/use-locale';
import { useInspector } from './inspector-provider';

const mod = (key: string) => (IS_APPLE ? `⌘${key}` : `Ctrl+${key}`);
const optMod = (key: string) => (IS_APPLE ? `⌥⌘${key}` : `Ctrl+Alt+${key}`);

export function CanvasContextMenu({ children }: { children: ReactElement }) {
  const {
    active,
    slideId,
    selection,
    selected,
    setSelection,
    structure,
    visual,
    removeElements,
    startInlineEdit,
    openCrop,
    openReplace,
    inlineEdit,
    committing,
  } = useInspector();
  const { inspector: t } = useLocale();
  const [open, setOpen] = useState(false);
  const enabled = import.meta.env.DEV && active && !inlineEdit;

  // Right-clicking an element outside the selection selects it first, so the
  // menu always acts on what is under the pointer.
  useEffect(() => {
    if (!enabled) return;
    const onContextMenu = (event: MouseEvent) => {
      if (!isInspectableEventTarget(event.target)) return;
      const canvas = readCanvas();
      const element = pickInspectorTarget(pickElement(event.clientX, event.clientY));
      let hit = element ? findSlideSource(element, slideId, { hostOnly: true }) : null;
      if (hit && canvas) {
        const anchor = hit.anchor;
        if (selection.some((target) => target.anchor.contains(anchor))) return;
        const frame = readFrame(anchor, canvas);
        const background =
          Math.abs(frame.x) < 1 &&
          Math.abs(frame.y) < 1 &&
          frame.width >= canvas.width - 1 &&
          frame.height >= canvas.height - 1;
        if (background) hit = null;
      }
      setSelection(hit ? [hit] : []);
    };
    window.addEventListener('contextmenu', onContextMenu, true);
    return () => window.removeEventListener('contextmenu', onContextMenu, true);
  }, [enabled, slideId, selection, setSelection]);

  const canvas = open ? readCanvas() : null;
  const any = selection.length > 0;
  const single = selection.length === 1 ? selected : null;
  const movable =
    !!canvas && any && selection.every((target) => canTransform(target, canvas)) && !committing;
  const text = single && isEditableTextContainer(single.anchor) ? single : null;
  const image = single?.anchor instanceof HTMLImageElement ? single.anchor : null;

  return (
    <ContextMenu disabled={!enabled} open={open} onOpenChange={(next) => setOpen(next && enabled)}>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent data-canvas-menu className="min-w-[220px]">
        {text && (
          <>
            <ContextMenuItem onClick={() => startInlineEdit(text)}>
              <PencilLine />
              {t.editText}
              <ContextMenuShortcut>↵</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {image && (
          <>
            <ContextMenuItem onClick={() => openReplace(image)}>
              <ImageIcon />
              {t.replace}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => openCrop(image)}>
              <Crop />
              {t.crop}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {any && (
          <>
            <ContextMenuItem disabled={committing} onClick={() => structure.cut()}>
              <Scissors />
              {t.cut}
              <ContextMenuShortcut>{mod('X')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={committing} onClick={() => structure.copy()}>
              <Copy />
              {t.copy}
              <ContextMenuShortcut>{mod('C')}</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
        <ContextMenuItem
          disabled={!structure.hasClipboard || committing}
          onClick={() => void structure.paste()}
        >
          <ClipboardPaste />
          {t.paste}
          <ContextMenuShortcut>{mod('V')}</ContextMenuShortcut>
        </ContextMenuItem>
        {any ? (
          <>
            <ContextMenuItem disabled={committing} onClick={() => void structure.duplicate()}>
              <CopyPlus />
              {t.duplicate}
              <ContextMenuShortcut>{mod('D')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={!movable} onClick={() => visual.arrange('front')}>
              <BringToFront />
              {t.bringToFront}
              <ContextMenuShortcut>{optMod(']')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={!movable} onClick={() => visual.arrange('forward')}>
              <ArrowUp />
              {t.bringForward}
              <ContextMenuShortcut>{mod(']')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={!movable} onClick={() => visual.arrange('backward')}>
              <ArrowDown />
              {t.sendBackward}
              <ContextMenuShortcut>{mod('[')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={!movable} onClick={() => visual.arrange('back')}>
              <SendToBack />
              {t.sendToBack}
              <ContextMenuShortcut>{optMod('[')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              variant="destructive"
              disabled={committing}
              onClick={() => removeElements(selection)}
            >
              <Trash2 />
              {t.deleteElement}
              <ContextMenuShortcut>⌫</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem onClick={visual.selectAll}>
              <SquareDashedMousePointer />
              {t.selectAll}
              <ContextMenuShortcut>{mod('A')}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={committing} onClick={() => void structure.insertText()}>
              <Type />
              {t.insertText}
              <ContextMenuShortcut>T</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
