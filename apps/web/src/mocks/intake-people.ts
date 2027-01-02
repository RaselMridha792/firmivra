// The people the Intake Forms mock's forms were sent to, on their own so that the messages and
// templates mocks can know them without loading the forms. Synthetic; Jonah Yates is a lead.
const NAMES = [
  'Avery Lawson',
  'Nina Fairbanks',
  'Bruno Sandoval',
  'Selma Shields',
  'Ravi Greenwood',
  'Kendra Gill',
  'Jonah Yates',
  'Clara Voss',
  'Owen Hartley',
  'Grace Pruitt',
];

const idOf = (i: number) => `0199c0d0-1c00-7000-8000-${String(i + 1).padStart(12, '0')}`;

/** The person of an assigned mock form by their id, or null. */
export function intakeMockPerson(
  id: string | undefined,
): { name: string; email: string; lead: boolean } | null {
  const i = NAMES.findIndex((_, n) => idOf(n) === id);
  const name = NAMES[i];
  if (!name) return null;
  return { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.test`, lead: i === 6 };
}

/** Whether the id is one of those clients (not the lead). */
export const intakeMockClient = (id: string): boolean => intakeMockPerson(id)?.lead === false;
