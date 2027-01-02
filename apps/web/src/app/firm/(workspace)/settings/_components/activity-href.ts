// Where an administrative change was made (CC-1): each activity row opens that page. The first match
// wins; anything else opens the Audit Log, which has every change.
const PAGES: [prefix: string, href: string][] = [
  ['firm_office', '/settings/locations'],
  ['branding.', '/settings/branding'],
  ['settings.branding', '/settings/branding'],
  ['settings.', '/settings/profile'],
  ['profile_change', '/settings/profile'],
  ['membership.', '/team'],
  ['staff.', '/team'],
  ['role', '/settings/users'],
  ['integration', '/integrations'],
  ['message_settings', '/messages/settings'],
  ['tax_status', '/settings/tax-statuses'],
  ['appointment_type', '/calendar/types'],
  ['blocked_time', '/settings/availability'],
  ['working_hours', '/settings/availability'],
];
export const activityHref = (action: string): string =>
  PAGES.find(([prefix]) => action.startsWith(prefix))?.[1] ?? '/audit-log';
