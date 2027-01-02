const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const LINK =
  /<a\s(?:[^>]*?\s)?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>(?=(<a\s|\w)?)/gi;
/**
 * A link or button as its words and its address ("Pay Now: https://..."), the address once when the
 * words are the address. Only web, mail and phone addresses; one still a [Field] stays to be filled.
 * The same rule as toPlainText in the API's templates/html.ts.
 */
function linkText(_link: string, double = '', single = '', inner = '', next = ''): string {
  const words = inner.replace(/<[^>]+>/g, '').replace(/(?:\s|&nbsp;)+/gi, ' ');
  const href = (double || single).trim();
  if (!/^(https?:\/\/|mailto:|tel:|\[)/i.test(href)) return words;
  const address = href.replace(/^tel:/i, '').replace(/^mailto:([^?]*).*$/i, '$1');
  const bare = (s: string) =>
    /^tel:/i.test(href) ? s.replace(/\D/g, '') : s.toLowerCase().replace(/^https?:\/\/|\/$/g, '');
  const label = words.trim();
  const text =
    bare(label) === bare(address)
      ? label
      : [label.replace(/:$/, ''), address].filter(Boolean).join(': ');
  return `${/^ /.test(words) ? ' ' : ''}${text}${next || / $/.test(words) ? ' ' : ''}`;
}

/**
 * R3-R01: a rendered template body (safe HTML for an email or letter, plain text for an SMS) as
 * plain text for a message box: paragraphs and line breaks kept, list items bulleted, links with
 * their address, tags dropped and entities decoded. No DOM needed, so it runs anywhere.
 */
export function toPlainText(html: string): string {
  if (!/<[a-z!/][\s\S]*>/i.test(html)) return html.trim();
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol)>/gi, '\n')
    .replace(LINK, linkText)
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n =
          code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** M05: a template's plain words cut to what the message takes, and whether its end was left out. */
export function fitWords(body: string, maxLength: number): { text: string; cut: boolean } {
  const whole = toPlainText(body);
  return { text: whole.slice(0, maxLength), cut: whole.length > maxLength };
}
