import { describe, expect, it } from 'vitest';
import { servicesTabHref, servicesTabTarget } from './new-task-href';
import { nextStep } from './next-step';

// Tasks Review 3 R09: what a task needs next, the blocker first. Synthetic data only.
const base = {
  status: 'OPEN' as const,
  progress: 'PENDING' as const,
  archivedAt: null,
  blocked: false,
  dependsOn: null,
  blockedReason: null,
  checklist: { done: 0, total: 0, requiredOpen: 0 },
  overdue: false,
  dueOn: '2030-05-01',
  dueTime: null,
  allDay: true,
};

describe('nextStep', () => {
  it('names the open prerequisite, links it and says how to resolve it', () => {
    const step = nextStep(
      {
        ...base,
        blocked: true,
        dependsOn: {
          id: '0199c0f0-0a10-7000-8000-000000000009',
          title: 'Collect W-2s',
          status: 'OPEN',
        },
        checklist: { done: 0, total: 1, requiredOpen: 1 },
      },
      'May 1, 2030',
    );
    expect(step).toMatchObject({
      kind: 'blocked',
      title: 'Blocked by Collect W-2s',
      link: { href: '/tasks/0199c0f0-0a10-7000-8000-000000000009', label: 'Open Collect W-2s' },
    });
    expect(step.text).toContain('remove the prerequisite under Edit');
  });

  it('a done prerequisite no longer blocks; a Blocked stage says its reason and the way out', () => {
    const step = nextStep(
      {
        ...base,
        progress: 'BLOCKED',
        blockedReason: 'Waiting for the bank letter',
        dependsOn: {
          id: '0199c0f0-0a10-7000-8000-000000000009',
          title: 'Collect W-2s',
          status: 'DONE',
        },
      },
      'May 1, 2030',
    );
    expect(step).toMatchObject({ kind: 'blocked', title: 'Blocked' });
    expect(step.text).toBe(
      'Waiting for the bank letter. When this is resolved, set the progress back to In Progress under Edit.',
    );
  });

  it('then required checklist items, then an overdue date, else the next step of the work', () => {
    expect(
      nextStep({ ...base, checklist: { done: 0, total: 3, requiredOpen: 2 } }, 'May 1, 2030'),
    ).toMatchObject({
      kind: 'attention',
      title: 'Next: finish the checklist',
      text: '2 required checklist items are open. Tick them under Checklist / Subtasks, then Complete.',
    });
    expect(nextStep({ ...base, overdue: true }, 'May 1, 2030')).toMatchObject({
      kind: 'attention',
      title: 'Overdue',
    });
    expect(nextStep({ ...base, progress: 'IN_PROGRESS' }, 'May 1, 2030').title).toBe(
      'Next: complete it',
    );
    expect(nextStep({ ...base, progress: 'WAITING' }, 'May 1, 2030').title).toBe('Waiting');
    expect(nextStep(base, 'May 1, 2030').title).toBe('Next: start the work');
    // No due date: the step does not name one.
    expect(nextStep(base, null).text).toBe(
      'Mark it In Progress when the work begins, and Complete when it is done.',
    );
  });

  it('a closed task says so first', () => {
    expect(nextStep({ ...base, archivedAt: '2030-01-01T00:00:00.000Z' }, 'May 1, 2030').kind).toBe(
      'closed',
    );
    expect(nextStep({ ...base, status: 'DONE' }, 'May 1, 2030')).toMatchObject({
      kind: 'done',
      title: 'Completed',
    });
    expect(nextStep({ ...base, status: 'CANCELLED' }, 'May 1, 2030').title).toBe('Cancelled');
  });
});

describe('servicesTabHref (R02)', () => {
  it('names the engagement on the client’s Services tab, and is read back; other links are not', () => {
    const href = servicesTabHref(
      '0199c0f0-0c10-7000-8000-000000000001',
      '0199c0f0-0f10-7000-8000-000000000002',
    );
    expect(href).toBe(
      '/clients/0199c0f0-0c10-7000-8000-000000000001/services?engagement=0199c0f0-0f10-7000-8000-000000000002',
    );
    expect(servicesTabTarget(href)).toEqual({
      clientId: '0199c0f0-0c10-7000-8000-000000000001',
      engagementId: '0199c0f0-0f10-7000-8000-000000000002',
    });
    expect(servicesTabTarget('/tax-returns/abc')).toBeNull();
    expect(servicesTabTarget(`${href}&from=%2Ftasks`)).toBeNull();
  });
});
