/**
 * Client Portal Review 3 R16: when an activity happened, in the zone the client sees appointments
 * in (their choice on Appointments, else the firm's), as Home's appointment card and Needs Your
 * Attention (#1894) do. The date over the time; the time names its zone, so "2:25 PM" is never
 * read in the wrong one.
 */
export function activityWhen(iso: string, timeZone: string): { day: string; time: string } {
  const at = new Date(iso);
  return {
    day: new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(at),
    time: new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(at),
  };
}
