import { describe, expect, it } from 'vitest';
import {
  EMPTY_SUPPORT_REQUEST,
  moveTab,
  SUPPORT_TOPICS,
  supportCategoryOf,
  supportRequestBody,
} from './site-support';
import { checkInquiry } from './website-inquiry';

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

describe('Help & Support > Request Support (FIR-70 H13)', () => {
  it('every topic tab is a request category', () => {
    for (const topic of SUPPORT_TOPICS) expect(supportCategoryOf(topic.id)).toBe(topic.id);
    expect(supportCategoryOf('selected')).toBe('');
  });

  it('says what an empty request needs, the category first', () => {
    expect(checkInquiry(supportRequestBody(EMPTY_SUPPORT_REQUEST))).toEqual({
      ok: false,
      errors: {
        category: 'Choose a topic.',
        name: 'Enter your name.',
        email: 'Enter a valid email address.',
        message: 'Enter your question.',
      },
    });
  });

  it('sends a filled request', () => {
    const checked = checkInquiry(
      supportRequestBody({
        ...EMPTY_SUPPORT_REQUEST,
        category: 'billing',
        name: 'Taylor Example',
        email: 'taylor@example.com',
        message: 'Where is my last invoice?',
      }),
    );
    expect(checked).toMatchObject({ ok: true, body: { kind: 'SUPPORT', category: 'billing' } });
  });
});
