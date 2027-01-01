import { describe, expect, it } from 'vitest';
import { rowAction } from './row-action';

const id = '0199b6a8-0000-7000-8000-000000000001';
const row = (status: string, allowed: string[], next = 'NONE') =>
  ({
    id,
    status,
    allowedActions: allowed,
    nextAction: { kind: next, waitingOn: [] },
  }) as unknown as Parameters<typeof rowAction>[0];

describe('FS-R34 next valid action in a request row', () => {
  it('a draft continues preparing; an approver reviews', () => {
    expect(rowAction(row('DRAFT', ['EDIT', 'DISCARD'], 'FINISH_DRAFT'))).toEqual({
      kind: 'link',
      label: 'Continue preparing',
      href: `/firm-sign/requests/${id}/prepare`,
    });
    expect(rowAction(row('NEEDS_APPROVAL', ['APPROVE'], 'AWAIT_APPROVAL')).label).toBe(
      'Review for approval',
    );
  });

  it('an open request reminds; a completed one downloads', () => {
    expect(rowAction(row('VIEWED', ['REMIND', 'VOID'], 'AWAIT_SIGNATURE'))).toEqual({
      kind: 'remind',
      label: 'Remind',
    });
    expect(rowAction(row('COMPLETED', ['DOWNLOAD', 'RESEND_COPY']))).toEqual({
      kind: 'download',
      label: 'Download',
    });
  });

  it('without the right to act, the row only opens the request', () => {
    for (const r of [
      row('DRAFT', [], 'FINISH_DRAFT'),
      row('NEEDS_APPROVAL', [], 'AWAIT_APPROVAL'),
      row('SENT', [], 'AWAIT_SIGNATURE'),
      row('COMPLETED', []),
      row('VOIDED', ['DOWNLOAD']),
    ])
      expect(rowAction(r)).toEqual({
        kind: 'link',
        label: 'View',
        href: `/firm-sign/requests/${id}`,
      });
  });
});
