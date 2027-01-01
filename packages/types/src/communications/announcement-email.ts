// R3-R05: an announcement reaches a client without a portal login by email. The email ends with
// this footer: why they got it, and a no-login unsubscribe link for announcement emails only
// (essential notices are not affected). The API sends it; the composer previews it.

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** The footer under an emailed announcement. */
export function announcementFooterHtml(firmName: string, link: string): string {
  const firm = escape(firmName || 'your firm');
  return (
    '<hr>' +
    `<p>You are receiving this announcement from ${firm} by email because you do not use its client portal. ` +
    `<a href="${escape(link)}">Unsubscribe from announcement emails</a>. ` +
    'Important notices about your account will still reach you.</p>'
  );
}

/** The announcement's own content, then the footer. */
export function announcementEmailHtml(body: string, firmName: string, link: string): string {
  return `${body}${announcementFooterHtml(firmName, link)}`;
}
