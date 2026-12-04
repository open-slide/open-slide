import { Menu } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { LanguageToggle } from '@/components/language-toggle';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GLOBAL_ASSET_SCOPE, useAssets } from '@/lib/assets';
import { useFolders } from '@/lib/folders';
import { rememberHomeLocation } from '@/lib/last-home-location';
import { format, plural, useLocale } from '@/lib/use-locale';
import { cn, pad2 } from '@/lib/utils';
import { CommandMenuTrigger } from '../components/command/command-menu';
import { HomeCommandMenu } from '../components/command/home-command-menu';
import { SystemViewIcon } from '../components/sidebar/folder-item';
import { ALL_SLIDES_ID, ASSETS_ID, Sidebar, THEMES_ID } from '../components/sidebar/sidebar';
import type { FoldersManifest } from '../lib/sdk';
import { slideIds } from '../lib/slides';
import { themes as themeRegistry } from '../lib/themes';

export type HomeOutletContext = {
  manifest: FoldersManifest;
  loading: boolean;
  draftSlides: string[];
  slidesByFolder: Record<string, string[]>;
  /** Selected view id: ALL_SLIDES_ID, DRAFT_ID, a folder id, THEMES_ID, or ASSETS_ID. */
  selectedId: string;
  selectFolder: (id: string) => void;
  reportTitle: (slideId: string, title: string) => void;
  titleMap: Record<string, string>;
  assign: (slideId: string, folderId: string | null) => Promise<void>;
  renameSlide: (slideId: string, name: string) => Promise<void>;
  duplicateSlide: (slideId: string, newId?: string) => Promise<string>;
  deleteSlide: (slideId: string) => Promise<void>;
  /** Resolves false when the request failed (already surfaced as a toast). */
  moveSlides: (slideIds: string[], folderId: string | null) => Promise<boolean>;
  deleteSlides: (slideIds: string[]) => Promise<boolean>;
  scrollContainer: HTMLElement | null;
  overlayRoot: HTMLElement | null;
};

function pathToSelectedId(pathname: string, search: URLSearchParams): string {
  if (pathname === '/themes' || pathname.startsWith('/themes/')) return THEMES_ID;
  if (pathname === '/assets') return ASSETS_ID;
  return search.get('f') ?? ALL_SLIDES_ID;
}

export function HomeShell() {
  const {
    manifest,
    loading,
    create,
    update,
    remove,
    reorder,
    assign,
    assignMany,
    renameSlide,
    duplicateSlide,
    deleteSlide,
    deleteSlides: deleteSlidesReq,
  } = useFolders();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const t = useLocale();

  const selectedId = pathToSelectedId(location.pathname, searchParams);

  useEffect(() => {
    rememberHomeLocation(location.pathname, location.search);
  }, [location.pathname, location.search]);

  const [commandOpen, setCommandOpen] = useState(false);
  const openCommandMenu = useCallback(() => setCommandOpen(true), []);

  const [titleMap, setTitleMap] = useState<Record<string, string>>({});
  const reportTitle = useCallback((slideId: string, slideTitle: string) => {
    setTitleMap((prev) =>
      prev[slideId] === slideTitle ? prev : { ...prev, [slideId]: slideTitle },
    );
  }, []);

  const selectFolder = useCallback(
    (id: string) => {
      if (id === THEMES_ID) navigate('/themes', { replace: true });
      else if (id === ASSETS_ID) navigate('/assets', { replace: true });
      else if (id === ALL_SLIDES_ID) navigate('/', { replace: true });
      else navigate(`/?f=${encodeURIComponent(id)}`, { replace: true });
    },
    [navigate],
  );

  const { assets: globalAssets } = useAssets(GLOBAL_ASSET_SCOPE);
  const isAssetsRoute = selectedId === ASSETS_ID;

  const { draftSlides, slidesByFolder } = useMemo(() => {
    const byFolder: Record<string, string[]> = {};
    const draft: string[] = [];
    const known = new Set(manifest.folders.map((f) => f.id));
    for (const id of slideIds) {
      const folderId = manifest.assignments[id];
      if (folderId && known.has(folderId)) {
        byFolder[folderId] ??= [];
        byFolder[folderId].push(id);
      } else {
        draft.push(id);
      }
    }
    return { draftSlides: draft, slidesByFolder: byFolder };
  }, [manifest]);

  const countFor = (folderId: string | null) =>
    folderId === null ? draftSlides.length : (slidesByFolder[folderId]?.length ?? 0);

  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);

  const moveSlides = useCallback(
    async (slideIds: string[], folderId: string | null) => {
      const pending = slideIds.filter((id) => manifest.assignments[id] !== (folderId ?? undefined));
      if (pending.length === 0) return true;
      const folderName =
        folderId === null
          ? t.home.draft
          : (manifest.folders.find((f) => f.id === folderId)?.name ?? folderId);
      try {
        if (pending.length === 1) {
          const [slideId] = pending;
          await assign(slideId, folderId);
          toast.success(
            format(t.home.toastSlideMoved, {
              slide: titleMap[slideId] ?? slideId,
              folder: folderName,
            }),
          );
        } else {
          await assignMany(pending, folderId);
          toast.success(
            format(plural(pending.length, t.home.toastSlidesMoved), {
              count: pending.length,
              folder: folderName,
            }),
          );
        }
        return true;
      } catch {
        toast.error(t.home.toastSlideMoveFailed);
        return false;
      }
    },
    [assign, assignMany, manifest, titleMap, t],
  );

  const deleteSlides = useCallback(
    async (slideIds: string[]) => {
      try {
        await deleteSlidesReq(slideIds);
        toast.success(
          format(plural(slideIds.length, t.home.toastSlidesDeleted), { count: slideIds.length }),
        );
        return true;
      } catch {
        toast.error(t.home.toastSlidesDeleteFailed);
        return false;
      }
    },
    [deleteSlidesReq, t],
  );

  const ctx: HomeOutletContext = {
    manifest,
    loading,
    draftSlides,
    slidesByFolder,
    selectedId,
    selectFolder,
    reportTitle,
    titleMap,
    assign,
    renameSlide,
    duplicateSlide,
    deleteSlide,
    moveSlides,
    deleteSlides,
    scrollContainer,
    overlayRoot,
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-sidebar text-foreground">
      <div className="hidden md:block">
        <Sidebar
          folders={manifest.folders}
          countFor={countFor}
          allCount={slideIds.length}
          themesCount={themeRegistry.length}
          assetsCount={globalAssets.length}
          selectedId={selectedId}
          onSelect={selectFolder}
          onCreate={(name, icon) => create(name, icon)}
          onRename={(id, name) => update(id, { name })}
          onChangeIcon={(id, icon) => update(id, { icon })}
          onDelete={async (id) => {
            const name = manifest.folders.find((f) => f.id === id)?.name ?? id;
            if (selectedId === id) selectFolder(ALL_SLIDES_ID);
            try {
              await remove(id);
              toast.success(format(t.home.toastFolderDeleted, { name }));
            } catch {
              toast.error(t.home.toastFolderDeleteFailed);
            }
          }}
          onOpenCommandMenu={openCommandMenu}
          onDropToFolder={(folderId, slideIds) => moveSlides(slideIds, folderId)}
          onDropToDraft={(slideIds) => moveSlides(slideIds, null)}
          onReorder={async (ids) => {
            try {
              await reorder(ids);
            } catch {
              toast.error(t.home.toastFolderReorderFailed);
            }
          }}
        />
      </div>

      <div ref={setOverlayRoot} className="relative flex min-w-0 flex-1 flex-col md:py-2 md:pr-2">
        <div
          ref={setScrollContainer}
          className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-background md:rounded-[10px] md:shadow-edge md:ring-1 md:ring-foreground/[0.06]"
        >
          <div className="flex items-center justify-between border-b border-hairline bg-sidebar px-4 py-3 md:hidden">
            <h1 className="font-heading text-lg font-bold tracking-tight">{t.home.appTitle}</h1>
            <div className="-mr-1.5 flex items-center gap-0.5">
              <CommandMenuTrigger onClick={openCommandMenu} />
              <LanguageToggle />
              <ThemeToggle />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label={t.home.menu}
                      className="flex size-8 items-center justify-center rounded-[6px] text-muted-foreground outline-none transition-[background-color,color,scale] duration-100 hover:bg-muted hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/30 aria-expanded:bg-muted aria-expanded:text-foreground"
                    >
                      <Menu className="size-4" />
                    </button>
                  }
                />
                <DropdownMenuContent align="end" className="min-w-[200px]">
                  <DropdownMenuItem
                    onClick={() => selectFolder(ALL_SLIDES_ID)}
                    className={cn(
                      selectedId !== THEMES_ID &&
                        selectedId !== ASSETS_ID &&
                        'bg-muted text-foreground',
                    )}
                  >
                    <SystemViewIcon kind="all" className="text-muted-foreground" />
                    <span className="flex-1 truncate">{t.home.slides}</span>
                    <span className="folio">{pad2(slideIds.length)}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => selectFolder(THEMES_ID)}
                    className={cn(selectedId === THEMES_ID && 'bg-muted text-foreground')}
                  >
                    <SystemViewIcon kind="themes" className="text-muted-foreground" />
                    <span className="flex-1 truncate">{t.home.themes}</span>
                    <span className="folio">{pad2(themeRegistry.length)}</span>
                  </DropdownMenuItem>
                  {import.meta.env.DEV && (
                    <DropdownMenuItem
                      onClick={() => selectFolder(ASSETS_ID)}
                      className={cn(selectedId === ASSETS_ID && 'bg-muted text-foreground')}
                    >
                      <SystemViewIcon kind="assets" className="text-muted-foreground" />
                      <span className="flex-1 truncate">{t.home.assets}</span>
                      <span className="folio">{pad2(globalAssets.length)}</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div
            className={cn(
              isAssetsRoute
                ? 'flex min-h-0 flex-1 flex-col'
                : 'mx-auto w-full max-w-[1180px] px-5 py-8 md:px-10 md:py-12',
            )}
          >
            <Outlet context={ctx} />
          </div>
        </div>
      </div>

      <HomeCommandMenu
        open={commandOpen}
        onOpenChange={setCommandOpen}
        folders={manifest.folders}
        titleMap={titleMap}
        onSelectView={selectFolder}
      />
    </div>
  );
}
