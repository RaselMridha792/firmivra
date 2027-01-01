import { describe, expect, it } from 'vitest';
import { changed, edit, NO_EDITS, START, undo } from './scan-edits';

describe('FS-N05 / FS-N06 scan edits', () => {
  it('undoes one change at a time, newest first', () => {
    let h = edit(START, 'rotate', { ...NO_EDITS, turns: 1 }, false);
    h = edit(h, 'clean', { ...h.now, clean: true });
    h = edit(h, 'rotate', { ...h.now, turns: 2 }, false);
    expect(h.past).toHaveLength(3);
    h = undo(h);
    expect(h.now).toEqual({ ...NO_EDITS, turns: 1, clean: true });
    h = undo(h);
    expect(h.now).toEqual({ ...NO_EDITS, turns: 1 });
    h = undo(h);
    expect(h.now).toEqual(NO_EDITS);
    expect(changed(h)).toBe(false);
    expect(undo(h)).toBe(h);
  });

  it('keeps one drag of a slider as one step, and ignores a change that changes nothing', () => {
    let h = edit(START, 'tilt', { ...NO_EDITS, tilt: 1 });
    h = edit(h, 'tilt', { ...h.now, tilt: 2.5 });
    h = edit(h, 'tilt', { ...h.now, tilt: 3 });
    expect(h.past).toHaveLength(1);
    expect(edit(h, 'tilt', h.now)).toBe(h);
    h = edit(h, 'crop-top', { ...h.now, crop: { ...h.now.crop, top: 5 } });
    expect(undo(h).now.tilt).toBe(3);
    expect(undo(undo(h)).now).toEqual(NO_EDITS);
  });

  it('a new drag on the same slider after an undo is its own step', () => {
    let h = edit(START, 'tilt', { ...NO_EDITS, tilt: 2 });
    h = undo(h);
    h = edit(h, 'tilt', { ...h.now, tilt: -1 });
    expect(h.past).toEqual([NO_EDITS]);
  });
});
