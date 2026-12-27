import { describe, expect, it } from 'vitest';
import { moveTab, SUPPORT_TOPICS } from './site-support';

describe('Help & Support topics (FIR-70 H13)', () => {
  it('has the five design topics in order, each with three details', () => {
    expect(SUPPORT_TOPICS.map((t) => t.name)).toEqual([
      'Getting started',
      'Account access',
      'Workspace',
      'Billing',
      'Technical help',
    ]);
    for (const topic of SUPPORT_TOPICS) expect(topic.details).toHaveLength(3);
    expect(new Set(SUPPORT_TOPICS.map((t) => t.id)).size).toBe(5);
  });

  it('moves with the arrows and wraps at the ends', () => {
    expect(moveTab(0, 'ArrowRight', 5)).toBe(1);
    expect(moveTab(4, 'ArrowRight', 5)).toBe(0);
    expect(moveTab(0, 'ArrowLeft', 5)).toBe(4);
    expect(moveTab(2, 'ArrowUp', 5)).toBe(1);
    expect(moveTab(2, 'ArrowDown', 5)).toBe(3);
  });

  it('goes to the ends with Home and End and ignores other keys', () => {
    expect(moveTab(3, 'Home', 5)).toBe(0);
    expect(moveTab(1, 'End', 5)).toBe(4);
    expect(moveTab(1, 'Enter', 5)).toBeNull();
    expect(moveTab(0, 'ArrowRight', 0)).toBeNull();
  });
});
