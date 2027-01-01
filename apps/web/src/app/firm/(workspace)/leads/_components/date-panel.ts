// Leads Review 3 (Red-N3): where the Date Range panel goes under its control, so all of it (the
// dates, the message and Done) stays inside the window.

/** The panel's widest, and its least distance from the window's edges (px). */
const PANEL_MAX = 448;
const EDGE = 16;

/**
 * Lined up with the control's left edge when it fits, moved in from the window's edge when not.
 * `offset` is from the control's left edge.
 */
export function panelPlacement(control: { left: number }, viewport: number) {
  const width = Math.min(PANEL_MAX, viewport - 2 * EDGE);
  const left = Math.min(Math.max(control.left, EDGE), viewport - EDGE - width);
  return { width, offset: left - control.left };
}
