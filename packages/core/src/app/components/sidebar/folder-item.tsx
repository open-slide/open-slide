import {
  FolderOpen,
  LayoutGrid,
  type LucideIcon,
  MoreHorizontal,
  Palette,
  Pencil,
  PenLine,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { haptic } from '@/lib/desktop';
import type { Folder, FolderIcon } from '@/lib/sdk';
import { useLocale } from '@/lib/use-locale';
import { cn, pad2 } from '@/lib/utils';
import { IconPicker } from './icon-picker';

export const SLIDE_DND_MIME = 'application/x-slide-id';

export function encodeSlideDrag(slideIds: string[]): string {
  return slideIds.join('\n');
}

function decodeSlideDrag(data: string): string[] {
  return data.split('\n').filter(Boolean);
}

function useSlideDragActive() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const onStart = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes(SLIDE_DND_MIME)) setActive(true);
    };
    const onEnd = () => setActive(false);
    document.addEventListener('dragstart', onStart);
    document.addEventListener('dragend', onEnd);
    document.addEventListener('drop', onEnd);
    return () => {
      document.removeEventListener('dragstart', onStart);
      document.removeEventListener('dragend', onEnd);
      document.removeEventListener('drop', onEnd);
    };
  }, []);
  return active;
}

export type SystemViewKind = 'all' | 'draft' | 'themes' | 'assets';

const SYSTEM_VIEW_ICONS: Record<SystemViewKind, LucideIcon> = {
  all: LayoutGrid,
  draft: PenLine,
  themes: Palette,
  assets: FolderOpen,
};

export function SystemViewIcon({ kind, className }: { kind: SystemViewKind; className?: string }) {
  const Icon = SYSTEM_VIEW_ICONS[kind];
  return (
    <span aria-hidden className={cn('flex size-5 shrink-0 items-center justify-center', className)}>
      <Icon className="size-4" strokeWidth={1.75} />
    </span>
  );
}

export function FolderIconChip({ icon, className }: { icon: FolderIcon; className?: string }) {
  if (icon.type === 'emoji') {
    return (
      <span
        className={cn(
          'inline-flex size-5 items-center justify-center text-[15px] leading-none',
          className,
        )}
      >
        {icon.value}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-block size-3 rounded-[3px] ring-1 ring-foreground/15 shadow-[inset_0_1px_0_oklch(1_0_0/0.18)]',
        className,
      )}
      style={{ background: icon.value }}
    />
  );
}

type Row =
  | {
      kind: 'folder';
      folder: Folder;
      onRename: (name: string) => void;
      onChangeIcon: (icon: FolderIcon) => void;
      onDelete: () => void;
    }
  | {
      kind: 'all';
    }
  | {
      kind: 'draft';
    }
  | {
      kind: 'themes';
    }
  | {
      kind: 'assets';
    };

export function FolderItem({
  row,
  count,
  selected,
  onSelect,
  onDropSlide,
}: {
  row: Row;
  count: number;
  selected: boolean;
  onSelect: () => void;
  onDropSlide: (slideIds: string[]) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const [draftName, setDraftName] = useState(row.kind === 'folder' ? row.folder.name : '');
  const slideDragActive = useSlideDragActive();
  const t = useLocale();

  const acceptsSlideDrop = row.kind === 'draft' || row.kind === 'folder';
  const isSlideDrag = (e: React.DragEvent) =>
    acceptsSlideDrop && e.dataTransfer.types.includes(SLIDE_DND_MIME);
  const handleDragEnter = (e: React.DragEvent) => {
    if (!isSlideDrag(e)) return;
    dragDepth.current += 1;
    if (dragDepth.current !== 1) return;
    setDragOver(true);
    haptic('generic');
  };
  const handleDragOver = (e: React.DragEvent) => {
    if (!isSlideDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!isSlideDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    if (!acceptsSlideDrop) return;
    const slideIds = decodeSlideDrag(e.dataTransfer.getData(SLIDE_DND_MIME));
    dragDepth.current = 0;
    setDragOver(false);
    if (slideIds.length === 0) return;
    e.preventDefault();
    onDropSlide(slideIds);
  };

  const chip =
    row.kind === 'folder' ? (
      <FolderIconChip icon={row.folder.icon} />
    ) : (
      <SystemViewIcon kind={row.kind} className={cn(!selected && 'text-muted-foreground')} />
    );
  const label =
    row.kind === 'all'
      ? t.home.slides
      : row.kind === 'draft'
        ? t.home.draft
        : row.kind === 'themes'
          ? t.home.themes
          : row.kind === 'assets'
            ? t.home.assets
            : row.folder.name;

  const commitRename = () => {
    if (row.kind !== 'folder') return;
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== row.folder.name) row.onRename(trimmed);
    setRenaming(false);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop target wraps interactive children
    <div
      className={cn(
        'group relative flex items-center gap-2.5 rounded-[5px] px-2 py-[5px] text-[12.5px] transition-[background-color,color,scale] duration-150',
        selected
          ? 'bg-background font-medium text-foreground shadow-edge ring-1 ring-foreground/[0.06]'
          : 'text-foreground/70 hover:bg-muted/60 hover:text-foreground',
        slideDragActive && acceptsSlideDrop && !dragOver && 'ring-1 ring-foreground/10',
        dragOver &&
          'bg-brand/10 text-foreground ring-1 ring-brand ring-offset-1 ring-offset-sidebar motion-safe:scale-[1.01]',
      )}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {row.kind === 'folder' && import.meta.env.DEV ? (
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="flex size-5 shrink-0 items-center justify-center rounded outline-none motion-safe:transition-transform motion-safe:duration-150 hover:scale-110 active:scale-95 focus-visible:ring-1 focus-visible:ring-brand"
                aria-label={t.home.changeIcon}
                onClick={(e) => e.stopPropagation()}
              >
                {chip}
              </button>
            }
          />
          <PopoverContent side="right" align="start" className="w-auto p-2">
            <IconPicker value={row.folder.icon} onChange={(next) => row.onChangeIcon(next)} />
          </PopoverContent>
        </Popover>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          aria-label={label}
          className="flex size-5 shrink-0 items-center justify-center"
        >
          {chip}
        </button>
      )}

      {renaming && row.kind === 'folder' ? (
        <input
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') {
              setDraftName(row.folder.name);
              setRenaming(false);
            }
          }}
          maxLength={40}
          className="min-w-0 flex-1 rounded-[3px] bg-card px-1 text-[12.5px] outline-none ring-1 ring-foreground/20"
        />
      ) : (
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 truncate rounded-[3px] text-left outline-none focus-visible:ring-1 focus-visible:ring-brand"
        >
          {label}
        </button>
      )}

      <span
        className={cn(
          'folio ml-auto shrink-0 transition-opacity',
          row.kind === 'folder' &&
            import.meta.env.DEV &&
            'group-hover:opacity-0 group-has-[[aria-expanded=true]]:opacity-0',
        )}
      >
        {pad2(count)}
      </span>

      {row.kind === 'folder' && import.meta.env.DEV && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                className="absolute right-2 top-1/2 size-5 -translate-y-1/2 rounded opacity-0 outline-none transition-opacity duration-150 hover:bg-foreground/10 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-brand aria-expanded:opacity-100"
                aria-label={t.home.folderActions}
              >
                <MoreHorizontal className="mx-auto size-3.5" />
              </button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-[140px]">
            <DropdownMenuItem
              onClick={() => {
                setDraftName(row.folder.name);
                setRenaming(true);
              }}
            >
              <Pencil />
              {t.common.rename}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => row.onDelete()}>
              <Trash2 />
              {t.common.delete}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
