const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * R3-R01: a rendered template body (safe HTML for an email or letter, plain text for an SMS) as
 * plain text for a message box: paragraphs and line breaks kept, list items bulleted, tags
 * dropped and entities decoded. No DOM needed, so it runs anywhere.
 */
export function toPlainText(html: string): string {
  if (!/<[a-z!/][\s\S]*>/i.test(html)) return html.trim();
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol)>/gi, '\n')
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
