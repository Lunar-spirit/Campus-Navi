// history.ts — undo / redo for any immutable value.
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  mergeKey?: string; // last edit's key: quick repeats of the same edit (dragging a slider) become one step
  mergeUntil?: number;
}

export const MERGE_WINDOW_MS = 1000;

export const HISTORY_LIMIT = 200;

export function historyInit<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/**
 * A new state after an edit. Same object = no-op (nothing is recorded). With a merge key, repeated
 * edits with the same key less than MERGE_WINDOW_MS apart replace each other (one undo step).
 */
export function historyPush<T>(h: History<T>, next: T, merge?: { key: string; now: number }): History<T> {
  if (next === h.present) return h;
  if (merge && h.mergeKey === merge.key && h.mergeUntil !== undefined && merge.now <= h.mergeUntil && h.past.length) {
    return { past: h.past, present: next, future: [], mergeKey: merge.key, mergeUntil: merge.now + MERGE_WINDOW_MS };
  }
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
    mergeKey: merge?.key,
    mergeUntil: merge ? merge.now + MERGE_WINDOW_MS : undefined,
  };
}

export function historyUndo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function historyRedo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
