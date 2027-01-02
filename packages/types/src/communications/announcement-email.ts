// R3-R05: an announcement reaches a client without a portal login by email. The email ends with
// this footer: why they got it, and a no-login unsubscribe link for announcement emails only
// (essential notices are not affected). The API sends it; the composer previews it.
// Every campaign email ends with the firm's name, postal address and its own unsubscribe link.

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** The firm's name and postal address, as the line under an email. */
const senderLine = (firmName: string, address: string) =>
  address ? `<p>${escape([firmName, address].filter(Boolean).join(', '))}</p>` : '';

/** The footer under an emailed announcement (with the firm's postal address when it has one). */
export function announcementFooterHtml(firmName: string, link: string, address = ''): string {
  const firm = escape(firmName || 'your firm');
  return (
    '<hr>' +
    `<p>You are receiving this announcement from ${firm} by email because you do not use its client portal. ` +
    `<a href="${escape(link)}">Unsubscribe from announcement emails</a>. ` +
    'Important notices about your account will still reach you.</p>' +
    senderLine(firmName, address)
  );
}

/** The announcement's own content, then the footer. */
export function announcementEmailHtml(
  body: string,
  firmName: string,
  link: string,
  address = '',
): string {
  return `${body}${announcementFooterHtml(firmName, link, address)}`;
}

/** The footer under every campaign email: who sent it, their postal address and how to stop. */
export function campaignFooterHtml(firm: { name: string; address: string }, link: string): string {
  const name = escape(firm.name || 'this firm');
  return (
    '<hr>' +
    senderLine(firm.name, firm.address) +
    `<p>You are receiving this email because you are a contact of ${name}. ` +
    `<a href="${escape(link)}">Unsubscribe from these emails</a>.</p>`
  );
}
