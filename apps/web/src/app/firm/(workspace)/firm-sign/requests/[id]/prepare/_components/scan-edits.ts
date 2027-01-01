/**
 * FS-N05 / FS-N06: a scanned page's edits and their undo history. Each change can be undone one
 * at a time; dragging one slider is one change (a run of moves on the same control is kept as a
 * single step), and Start over goes back to the photo as taken.
 */
export interface Crop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export const NO_CROP: Crop = { top: 0, right: 0, bottom: 0, left: 0 };

export interface ScanEdits {
  turns: number;
  tilt: number;
  crop: Crop;
  clean: boolean;
}
export const NO_EDITS: ScanEdits = { turns: 0, tilt: 0, crop: NO_CROP, clean: false };

export interface ScanHistory {
  now: ScanEdits;
  /** Earlier states, newest last. */
  past: ScanEdits[];
  /** The control changed last: further moves on it extend the same step. */
  last: string | null;
}
export const START: ScanHistory = { now: NO_EDITS, past: [], last: null };

/** Records a change made with `control`; a rotate button is a new step on every press. */
export function edit(h: ScanHistory, control: string, next: ScanEdits, joins = true): ScanHistory {
  if (same(next, h.now)) return h;
  if (joins && h.last === control) return { ...h, now: next };
  return { now: next, past: [...h.past, h.now], last: control };
}

/** Takes back the last change. */
export function undo(h: ScanHistory): ScanHistory {
  const previous = h.past.at(-1);
  return previous ? { now: previous, past: h.past.slice(0, -1), last: null } : h;
}

export const changed = (h: ScanHistory): boolean => !same(h.now, NO_EDITS);

function same(a: ScanEdits, b: ScanEdits): boolean {
  return (
    a.turns === b.turns &&
    a.tilt === b.tilt &&
    a.clean === b.clean &&
    a.crop.top === b.crop.top &&
    a.crop.right === b.crop.right &&
    a.crop.bottom === b.crop.bottom &&
    a.crop.left === b.crop.left
  );
}
