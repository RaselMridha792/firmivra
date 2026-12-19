import { describe, expect, it } from 'vitest';
import { panelPlacement } from './date-panel';

describe('panelPlacement (Leads Review 3, Red-N3)', () => {
  it('lines up with the control when the panel fits', () => {
    expect(panelPlacement({ left: 300 }, 1440)).toEqual({ width: 448, offset: 0 });
  });

  it('moves in from the right edge, never past it', () => {
    // A control near the right edge: the panel ends 16 px from the window's edge.
    expect(panelPlacement({ left: 1200 }, 1440)).toEqual({ width: 448, offset: -224 });
  });

  it('on a phone, takes the width less the margins and starts 16 px in', () => {
    expect(panelPlacement({ left: 0 }, 375)).toEqual({ width: 343, offset: 16 });
    expect(panelPlacement({ left: 200 }, 375)).toEqual({ width: 343, offset: -184 });
  });
});
