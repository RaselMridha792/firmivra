import { describe, expect, it } from 'vitest';
import { actionsConflict, sameActionConfig } from '../../src/automations/engine.service.js';

describe('automation action config comparison', () => {
  it('ignores object key order but keeps different values distinct', () => {
    expect(
      sameActionConfig(
        { status: 'IN_PROGRESS', note: 'same' },
        { note: 'same', status: 'IN_PROGRESS' },
      ),
    ).toBe(true);
    expect(sameActionConfig({ status: 'IN_PROGRESS' }, { status: 'ON_HOLD' })).toBe(false);
  });
});

describe('Automations Review 3 R12: actions that conflict', () => {
  const status = (v: string) => ({ type: 'UPDATE_CLIENT_STATUS', config: { status: v } });
  const tags = (type: 'ADD_CLIENT_TAGS' | 'REMOVE_CLIENT_TAGS', ...tagIds: string[]) => ({
    type,
    config: { tagIds },
  });

  it('is the same field set to different values, never the same value or another field', () => {
    expect(actionsConflict(status('ON_HOLD'), status('IN_PROGRESS'))).toBe(true);
    expect(actionsConflict(status('ON_HOLD'), status('ON_HOLD'))).toBe(false);
    expect(
      actionsConflict(status('ON_HOLD'), {
        type: 'UPDATE_CLIENT_PRIORITY',
        config: { priority: 'HIGH' },
      }),
    ).toBe(false);
    expect(
      actionsConflict(
        { type: 'ASSIGN_CLIENT', config: { assigneeUserId: 'a' } },
        { type: 'ASSIGN_CLIENT', config: { assigneeUserId: 'b' } },
      ),
    ).toBe(true);
    // Actions that add something (a note, a task) never conflict.
    expect(
      actionsConflict(
        { type: 'ADD_CLIENT_NOTE', config: { body: 'One' } },
        { type: 'ADD_CLIENT_NOTE', config: { body: 'Two' } },
      ),
    ).toBe(false);
  });

  it('is one rule adding a tag the other removes, from either side', () => {
    expect(
      actionsConflict(tags('ADD_CLIENT_TAGS', 't1', 't2'), tags('REMOVE_CLIENT_TAGS', 't2')),
    ).toBe(true);
    expect(
      actionsConflict(tags('REMOVE_CLIENT_TAGS', 't2'), tags('ADD_CLIENT_TAGS', 't1', 't2')),
    ).toBe(true);
    // Different tags, or both adding (or both removing) the same tag, agree.
    expect(actionsConflict(tags('ADD_CLIENT_TAGS', 't1'), tags('REMOVE_CLIENT_TAGS', 't2'))).toBe(
      false,
    );
    expect(actionsConflict(tags('ADD_CLIENT_TAGS', 't1'), tags('ADD_CLIENT_TAGS', 't1'))).toBe(
      false,
    );
    expect(actionsConflict(tags('ADD_CLIENT_TAGS', 't1'), status('ON_HOLD'))).toBe(false);
    // A setting still to fill conflicts with nothing.
    expect(
      actionsConflict({ type: 'ADD_CLIENT_TAGS', config: {} }, tags('REMOVE_CLIENT_TAGS', 't1')),
    ).toBe(false);
  });
});
