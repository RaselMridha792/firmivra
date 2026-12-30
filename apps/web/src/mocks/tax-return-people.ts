// The clients only the Tax Returns mock has, on their own so that the templates mock can know them
// without loading the returns. Synthetic.
export const TAX_RETURN_PEOPLE: readonly [string, 'INDIVIDUAL' | 'BUSINESS', string][] = [
  ['Morgan Testwell', 'INDIVIDUAL', '6789'],
  ['Green Leaf Café LLC (fake)', 'BUSINESS', '6789'],
  ['Casey Placeholder', 'INDIVIDUAL', '4321'],
  ['Turner Group LLC (fake)', 'BUSINESS', '4321'],
  ['Drew Fictional', 'INDIVIDUAL', '9876'],
  ['Walker Properties (fake)', 'BUSINESS', '1234'],
  ['Robin Demo', 'INDIVIDUAL', '2468'],
  ['Avery Synthetic', 'INDIVIDUAL', '1357'],
  ['Smith Consulting LLC (fake)', 'BUSINESS', '6543'],
  ['Quinn Mockdata', 'INDIVIDUAL', '1122'],
];

const uid = (block: string, n: number) =>
  `0199c1a0-${block}-7000-8000-${String(n).padStart(12, '0')}`;

export const taxReturnPersonId = (i: number) => uid('0c00', i + 1);

/** One of them by their client id, or null. */
export function taxReturnMockPerson(
  id: string | undefined,
): { name: string; email: string } | null {
  const name = TAX_RETURN_PEOPLE.find((_, i) => taxReturnPersonId(i) === id)?.[0];
  return name ? { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.test` } : null;
}
