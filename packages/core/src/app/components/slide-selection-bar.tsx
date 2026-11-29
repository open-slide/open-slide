import { CheckCheck, FolderInput, Trash2, X } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePanelMount } from '@/components/panel/panel-shell';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Folder } from '@/lib/sdk';
import { format, plural, useLocale } from '@/lib/use-locale';
import { cn } from '@/lib/utils';
import { FolderIconChip, SystemViewIcon } from './sidebar/folder-item';

type Props = {
  container: HTMLElement | null;
  count: number;
  allSelected: boolean;
  busy: boolean;
  folders: Folder[];
  /** Folder every selected slide already sits in: a folder id, null for Draft, undefined when mixed. */
  sharedFolderId: string | null | undefined;
  onMove: (folderId: string | null) => void;
  onDelete: () => void;
  onSelectAll: () => void;
  onClear: () => void;
};

export function SlideSelectionBar({
  container,
  count,
  allSelected,
  busy,
  folders,
  sharedFolderId,
  onMove,
  onDelete,
  onSelectAll,
  onClear,
}: Props) {
  const t = useLocale();
  const { mounted, animVisible } = usePanelMount(count > 0);
  // Keep the last non-zero count on screen while the bar animates out.
  const shownCount = useRef(count);
  if (count > 0) shownCount.current = count;

  if (!mounted || !container) return null;

  const label = format(plural(shownCount.current, t.home.selectedCount), {
    count: shownCount.current,
  });

  return createPortal(
    <div
      className={cn(
        'pointer-events-none absolute bottom-6 left-1/2 z-30 -translate-x-1/2',
        'motion-safe:transition-[opacity,translate,scale] motion-safe:duration-200 motion-safe:ease-swift',
        animVisible
          ? 'translate-y-0 scale-100 opacity-100'
          : 'translate-y-2 scale-[0.98] opacity-0',
      )}
    >
      <div
        role="toolbar"
        aria-label={t.home.selectionActions}
        className="pointer-events-auto flex h-10 items-center gap-1 rounded-[9px] border border-border bg-material py-1 pr-1 pl-3 shadow-overlay backdrop-blur-xl backdrop-saturate-150"
      >
        <span className="inline-flex items-center gap-2 whitespace-nowrap pr-1.5 text-[12.5px] font-medium text-foreground">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-brand shadow-[0_0_0_3px_var(--brand-soft)]"
          />
          <span className="nums" aria-live="polite">
            {label}
          </span>
        </span>
        {!allSelected && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            onClick={onSelectAll}
            disabled={busy}
          >
            <CheckCheck className="size-3.5" />
            {t.home.selectAll}
          </Button>
        )}
        <span aria-hidden className="mx-0.5 h-4 w-px bg-hairline" />
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            render={
              <Button size="sm" variant="ghost">
                <FolderInput className="size-3.5" />
                {t.common.move}
              </Button>
            }
          />
          <DropdownMenuContent side="top" align="center" className="min-w-[200px]">
            <MoveTarget
              chip={<SystemViewIcon kind="draft" className="text-muted-foreground" />}
              label={t.home.draft}
              current={sharedFolderId === null}
              onClick={() => onMove(null)}
            />
            {folders.map((f) => (
              <MoveTarget
                key={f.id}
                chip={<FolderIconChip icon={f.icon} />}
                label={f.name}
                current={sharedFolderId === f.id}
                onClick={() => onMove(f.id)}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={onDelete}
          disabled={busy}
        >
          <Trash2 className="size-3.5" />
          {t.common.delete}
        </Button>
        <span aria-hidden className="mx-0.5 h-4 w-px bg-hairline" />
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground"
          onClick={onClear}
          aria-label={t.home.clearSelection}
          title={`${t.home.clearSelection} (Esc)`}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>,
    container,
  );
}

function MoveTarget({
  chip,
  label,
  current,
  onClick,
}: {
  chip: React.ReactNode;
  label: string;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <DropdownMenuItem disabled={current} onClick={onClick}>
      {chip}
      <span className="flex-1 truncate">{label}</span>
      {current && <span aria-hidden className="size-1 shrink-0 rounded-full bg-brand" />}
    </DropdownMenuItem>
  );
}
