import type { ComponentType } from 'react';
import type { DesignSystem } from './design.ts';
import type { SlideTransition } from './transition.ts';

export type Page = ComponentType & {
  transition?: SlideTransition;
  /** Speaker notes for this page, shown in the notes drawer and the presenter view. */
  notes?: string;
  /** Seconds budgeted for this page. The presenter view times the page against it. */
  timeBudget?: number;
};

export type SlideMeta = {
  title?: string;
  theme?: string;
  /** ISO 8601 timestamp. Set once at scaffold time; used to sort the slide list. */
  createdAt?: string;
};

export type SlideModule = {
  default: Page[];
  meta?: SlideMeta;
  design?: DesignSystem;
  /**
   * Index-aligned with `default`.
   * @deprecated Set `notes` on each page instead: `Cover.notes = '…'`.
   */
  notes?: (string | undefined)[];
  transition?: SlideTransition;
};

// A page's own `notes` wins over its slot in the deprecated module-level array.
export function pageNotes(slide: SlideModule, index: number): string | undefined {
  const own = slide.default?.[index]?.notes;
  if (typeof own === 'string') return own;
  const legacy = slide.notes?.[index];
  return typeof legacy === 'string' ? legacy : undefined;
}

export type FolderIcon = { type: 'emoji'; value: string } | { type: 'color'; value: string };

export type Folder = {
  id: string;
  name: string;
  icon: FolderIcon;
};

export type FoldersManifest = {
  folders: Folder[];
  assignments: Record<string, string>;
};

export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1080;
