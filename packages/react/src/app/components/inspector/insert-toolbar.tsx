import { Circle, ImageIcon, Minus, Shapes, Square, SquareRoundCorner, Type } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconTooltip, MenuTooltipTrigger } from '@/components/icon-tooltip';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TooltipTrigger } from '@/components/ui/tooltip';
import type { ShapeKind } from '@/lib/inspector/element-templates';
import { hasModifier, isShortcutControlTarget, isTypingTarget } from '@/lib/keys';
import { useLocale } from '@/lib/use-locale';
import { cn } from '@/lib/utils';
import { AssetPickerDialog } from './asset-picker-dialog';
import { useInspector } from './inspector-provider';

export function InsertToolbar() {
  const { active, slideId, structure, committing, inlineEdit } = useInspector();
  const { inspector: t } = useLocale();
  const [picking, setPicking] = useState(false);
  const { insertText, insertShape } = structure;

  useEffect(() => {
    if (import.meta.env.PROD || !active || committing || inlineEdit) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        hasModifier(event) ||
        event.shiftKey ||
        isTypingTarget(event.target) ||
        isShortcutControlTarget(event.target)
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== 't' && key !== 'r') return;
      event.preventDefault();
      if (key === 't') void insertText();
      else void insertShape('rect');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, committing, inlineEdit, insertText, insertShape]);

  if (import.meta.env.PROD || !active) return null;

  const shapes: { kind: ShapeKind; label: string; icon: typeof Square; shortcut?: string }[] = [
    { kind: 'rect', label: t.shapeRectangle, icon: Square, shortcut: 'R' },
    { kind: 'rounded', label: t.shapeRounded, icon: SquareRoundCorner },
    { kind: 'ellipse', label: t.shapeEllipse, icon: Circle },
    { kind: 'line', label: t.shapeLine, icon: Minus },
  ];
  const label = 'hidden xl:inline';

  return (
    <fieldset
      data-insert-toolbar
      aria-label={t.insertLabel}
      disabled={committing}
      className="ml-1 flex min-w-0 items-center gap-0.5 border-l border-hairline pl-2"
    >
      <IconTooltip label={t.insertText} shortcut="T">
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="ghost"
              aria-label={t.insertText}
              onClick={() => void insertText()}
            />
          }
        >
          <Type className="size-3.5" />
          <span className={label}>{t.elementText}</span>
        </TooltipTrigger>
      </IconTooltip>
      <DropdownMenu>
        <IconTooltip label={t.insertShape}>
          <DropdownMenuTrigger
            aria-label={t.insertShape}
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            render={<MenuTooltipTrigger />}
          >
            <Shapes className="size-3.5" />
            <span className={label}>{t.elementShape}</span>
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent align="start" className="min-w-[180px]">
          <DropdownMenuGroup>
            {shapes.map(({ kind, label: name, icon: Icon, shortcut }) => (
              <DropdownMenuItem key={kind} onClick={() => void insertShape(kind)}>
                <Icon />
                {name}
                {shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconTooltip label={t.insertImage}>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="ghost"
              aria-label={t.insertImage}
              onClick={() => setPicking(true)}
            />
          }
        >
          <ImageIcon className="size-3.5" />
          <span className={label}>{t.elementImage}</span>
        </TooltipTrigger>
      </IconTooltip>
      {picking && (
        <AssetPickerDialog
          slideId={slideId}
          onClose={() => setPicking(false)}
          onPick={(asset, scope) => {
            setPicking(false);
            void structure.insertImage(asset, scope);
          }}
        />
      )}
    </fieldset>
  );
}
