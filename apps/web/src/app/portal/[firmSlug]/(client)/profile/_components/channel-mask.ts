// Client Portal Review 3 R15: where security codes and notices go, shown masked (enough for the
// client to recognise their own address or number, never the whole of it on screen).

/** "casey@example.test" → "c•••@example.test"; anything without an @ shows as "•••". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email[0]}•••${email.slice(at)}`;
}

/** A US number ("+17705550171") → "(•••) •••-0171"; any other → "•••" and its last 4 digits. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '•••';
  const last4 = digits.slice(-4);
  const us = (digits.length === 11 && digits.startsWith('1')) || digits.length === 10;
  return us ? `(•••) •••-${last4}` : `•••${last4}`;
}
