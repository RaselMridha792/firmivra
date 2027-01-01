import type { PromotionCodeCheck } from '@firmivra/types';

const money = (cents: number | null) =>
  cents === null
    ? 'Quote'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

/** A calendar day as a local date, read at noon so the browser zone cannot move the day. */
const dayText = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** A moment as "Jan 15, 2030, 10:30 AM CST" in the firm's zone, with the zone named. */
const whenText = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));

/**
 * When a promotion starts or ended: the date and the time in the firm's zone when the API sent
 * them (Review 3 R13), else the calendar day an older API server sent.
 */
function boundary(c: PromotionCodeCheck, edge: 'starts' | 'ends'): string | null {
  const exact = edge === 'starts' ? c.promotion?.startsAt : c.promotion?.endsAt;
  const day = edge === 'starts' ? c.promotion?.startsOn : c.promotion?.endsOn;
  if (exact && c.timeZone) return whenText(exact, c.timeZone);
  return day ? dayText(day) : null;
}

/** Explain the result and give the client or staff member a clear next step (R13). */
export function checkText(c: PromotionCodeCheck): string {
  const name = c.promotion ? `"${c.promotion.name}"` : 'This promotion';
  const list = c.scope.join(', ');
  const starts = boundary(c, 'starts');
  const ended = boundary(c, 'ends');
  switch (c.result) {
    case 'APPLIES':
      return c.discountCents === null
        ? `Applies: ${name}. The amount off is worked out once the price is quoted.`
        : `Applies: ${money(c.discountCents)} off ${money(c.priceCents)} with ${name}.`;
    case 'UNKNOWN_CODE':
      return 'No promotion uses this code. Check the spelling or ask the firm for a current code.';
    case 'NOT_ACTIVE':
      return `${name} is not active. Ask the firm to activate it or share a current code.`;
    case 'NOT_STARTED':
      return `${name} has not started yet${starts ? `; it starts on ${starts}` : ''}. Try again after it starts, or ask the firm for a code you can use now.`;
    case 'EXPIRED':
      return `${name} has expired${ended ? `; it ended on ${ended}` : ''}. Ask the firm for a current code.`;
    case 'WRONG_CATEGORY':
      return `${name} is for other categories${list ? `: ${list}` : ''}. Choose an eligible item or ask the firm which items qualify.`;
    case 'WRONG_SERVICE':
      return `${name} is for other services${list ? `: ${list}` : ''}. Choose an eligible service or ask the firm which services qualify.`;
    case 'WRONG_PACKAGE':
      return `${name} is for other packages${list ? `: ${list}` : ''}. Choose an eligible package or ask the firm which packages qualify.`;
    case 'NEW_CLIENTS_ONLY':
      return `${name} is for new clients. Remove the code to continue, or ask the firm for a code you can use.`;
    case 'EXISTING_CLIENTS_ONLY':
      return `${name} is for existing clients. Remove the code to continue, or ask the firm for a code you can use.`;
    case 'DOES_NOT_STACK':
      return `${name} cannot combine with "${c.conflict?.name ?? 'another promotion'}", which already applies. Remove one discount or ask the firm which one to use.`;
    case 'USAGE_LIMIT_REACHED':
      return `${name} has reached its usage limit. Ask the firm for another current code.`;
  }
}
