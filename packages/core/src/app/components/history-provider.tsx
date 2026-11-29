import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

// An undo or redo that settles later returns its promise; a rejection puts the
// entry back where it was so the step can be retried.
export type HistoryEntry = {
  undo: () => unknown;
  redo: () => unknown;
  coalesceKey?: string;
  pageIndex?: number;
  ts: number;
};

type HistoryCtx = {
  canUndo: boolean;
  canRedo: boolean;
  record: (entry: Omit<HistoryEntry, 'ts'>) => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
};

const COALESCE_WINDOW_MS = 500;

const Ctx = createContext<HistoryCtx | null>(null);

export function useHistory(): HistoryCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHistory must be used inside <HistoryProvider>');
  return v;
}

export function HistoryProvider({
  pageIndex,
  onPageChange,
  children,
}: {
  pageIndex?: number;
  onPageChange?: (pageIndex: number) => void;
  children: ReactNode;
}) {
  const stacksRef = useRef<{ past: HistoryEntry[]; future: HistoryEntry[] }>({
    past: [],
    future: [],
  });
  const [availability, setAvailability] = useState({ canUndo: false, canRedo: false });
  // Set while invoking an entry's undo/redo so providers can skip
  // re-recording the resulting state mutation.
  const suppressedRef = useRef(false);
  const pageRef = useRef({ pageIndex, onPageChange });
  pageRef.current = { pageIndex, onPageChange };

  // An entry made on another page changes DOM the user can't see, so bring
  // its page into view; the page's remount replays the restored buffer.
  const revealPage = useCallback((entry: HistoryEntry) => {
    const { pageIndex: current, onPageChange: goTo } = pageRef.current;
    if (entry.pageIndex !== undefined && entry.pageIndex !== current) goTo?.(entry.pageIndex);
  }, []);

  const syncAvailability = useCallback(() => {
    const canUndo = stacksRef.current.past.length > 0;
    const canRedo = stacksRef.current.future.length > 0;
    setAvailability((previous) =>
      previous.canUndo === canUndo && previous.canRedo === canRedo
        ? previous
        : { canUndo, canRedo },
    );
  }, []);

  const record = useCallback(
    (entry: Omit<HistoryEntry, 'ts'>) => {
      if (suppressedRef.current) return;
      const ts = Date.now();
      const { past } = stacksRef.current;
      const top = past.at(-1);
      if (
        top &&
        entry.coalesceKey !== undefined &&
        top.coalesceKey === entry.coalesceKey &&
        top.pageIndex === entry.pageIndex &&
        ts - top.ts < COALESCE_WINDOW_MS
      ) {
        const merged: HistoryEntry = {
          undo: top.undo,
          redo: entry.redo,
          coalesceKey: entry.coalesceKey,
          pageIndex: entry.pageIndex,
          ts,
        };
        stacksRef.current = { past: [...past.slice(0, -1), merged], future: [] };
      } else {
        stacksRef.current = { past: [...past, { ...entry, ts }], future: [] };
      }
      syncAvailability();
    },
    [syncAvailability],
  );

  const rollBackOnRejection = useCallback(
    (result: unknown, entry: HistoryEntry, from: 'past' | 'future') => {
      if (!(result instanceof Promise)) return;
      result.catch(() => {
        const { past, future } = stacksRef.current;
        if (from === 'past' && future.at(-1) === entry) {
          stacksRef.current = { past: [...past, entry], future: future.slice(0, -1) };
        } else if (from === 'future' && past.at(-1) === entry) {
          stacksRef.current = { past: past.slice(0, -1), future: [...future, entry] };
        } else {
          return;
        }
        syncAvailability();
      });
    },
    [syncAvailability],
  );

  const step = useCallback(
    (direction: 'undo' | 'redo'): unknown => {
      if (suppressedRef.current) return;
      const previous = stacksRef.current;
      const from = direction === 'undo' ? 'past' : 'future';
      const top = previous[from].at(-1);
      if (!top) return;
      const next =
        direction === 'undo'
          ? { past: previous.past.slice(0, -1), future: [...previous.future, top] }
          : { past: [...previous.past, top], future: previous.future.slice(0, -1) };
      stacksRef.current = next;
      suppressedRef.current = true;
      let result: unknown;
      try {
        result = direction === 'undo' ? top.undo() : top.redo();
        rollBackOnRejection(result, top, from);
      } catch (error) {
        if (stacksRef.current === next) stacksRef.current = previous;
        throw error;
      } finally {
        suppressedRef.current = false;
        syncAvailability();
      }
      revealPage(top);
      return result;
    },
    [syncAvailability, revealPage, rollBackOnRejection],
  );

  // A step that settles later holds back the next one, so a rejection always
  // rolls back the move it belongs to.
  const inFlightRef = useRef<Promise<void> | null>(null);
  const enqueue = useCallback(
    (direction: 'undo' | 'redo') => {
      const prior = inFlightRef.current;
      const result = prior ? prior.then(() => step(direction)) : step(direction);
      if (!(result instanceof Promise)) return;
      const settled = result.then(
        () => {},
        () => {},
      );
      inFlightRef.current = settled;
      void settled.then(() => {
        if (inFlightRef.current === settled) inFlightRef.current = null;
      });
    },
    [step],
  );

  const undo = useCallback(() => enqueue('undo'), [enqueue]);
  const redo = useCallback(() => enqueue('redo'), [enqueue]);

  const clear = useCallback(() => {
    stacksRef.current = { past: [], future: [] };
    syncAvailability();
  }, [syncAvailability]);

  const value = useMemo<HistoryCtx>(
    () => ({
      canUndo: availability.canUndo,
      canRedo: availability.canRedo,
      record,
      undo,
      redo,
      clear,
    }),
    [availability.canUndo, availability.canRedo, record, undo, redo, clear],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
