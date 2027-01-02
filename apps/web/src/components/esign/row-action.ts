import type { EsignRequestRow } from '@firmivra/types';

/**
 * FS-R34 / FS-D03 (the lead's #71 item 8): the one next valid action a row of the request list
 * offers, from what the caller may do now (allowedActions) and what the request waits on.
 */
export type RowAction =
  | { kind: 'link'; label: string; href: string }
  | { kind: 'remind'; label: 'Remind' }
  | { kind: 'download'; label: 'Download' };

export function rowAction(
  r: Pick<EsignRequestRow, 'id' | 'status' | 'nextAction' | 'allowedActions'>,
): RowAction {
  const can = (a: EsignRequestRow['allowedActions'][number]) => r.allowedActions.includes(a);
  const page = `/firm-sign/requests/${r.id}`;
  if (r.status === 'DRAFT' && can('EDIT'))
    return { kind: 'link', label: 'Continue preparing', href: `${page}/prepare` };
  if (r.status === 'NEEDS_APPROVAL' && can('APPROVE'))
    return { kind: 'link', label: 'Review for approval', href: page };
  if (r.nextAction.kind === 'AWAIT_SIGNATURE' && can('REMIND'))
    return { kind: 'remind', label: 'Remind' };
  if (r.status === 'COMPLETED' && can('DOWNLOAD')) return { kind: 'download', label: 'Download' };
  return { kind: 'link', label: 'View', href: page };
}
