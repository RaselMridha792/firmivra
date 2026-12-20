import { z } from 'zod';

// Leads Review 3, Red-N2: the conversion receipt. After Convert to Client, the new client's name
// and number, links to the client and the original lead, and for each kind of history what came
// of it: moved to the client, nothing to move, stayed on the lead, not selected, or could not move
// (with why). Stored with the CONVERTED activity, so it reads the same after a reload.

export const CONVERSION_CATEGORIES = [
  'contactInfo',
  'attribution',
  'notes',
  'communications',
  'appointments',
  'tasks',
  'documents',
  'intakeForms',
  'tags',
  'followUps',
] as const;
export const ConversionCategory = z.enum(CONVERSION_CATEGORIES);
export type ConversionCategory = z.infer<typeof ConversionCategory>;

export const CONVERSION_CATEGORY_LABELS: Record<ConversionCategory, string> = {
  contactInfo: 'Contact information',
  attribution: 'Source / campaign attribution',
  notes: 'Notes',
  communications: 'Communication history',
  appointments: 'Appointments',
  tasks: 'Tasks',
  documents: 'Documents',
  intakeForms: 'Intake forms',
  tags: 'Tags',
  followUps: 'Follow-ups and reminders',
};

export const ConversionOutcome = z.enum([
  'MOVED',
  'NOTHING',
  'STAYED',
  'NOT_SELECTED',
  'NOT_MOVED',
  // Rasel's #1943 review: an older conversion rebuilt from its counts says so where it can't know.
  'NOT_RECORDED',
]);
export type ConversionOutcome = z.infer<typeof ConversionOutcome>;

export const CONVERSION_OUTCOME_LABELS: Record<ConversionOutcome, string> = {
  MOVED: 'Moved to the client',
  NOTHING: 'Nothing to move',
  STAYED: 'Stayed on the lead',
  NOT_SELECTED: 'Not selected',
  NOT_MOVED: 'Could not move',
  NOT_RECORDED: 'Not recorded',
};

export const ConversionReceiptItem = z.object({
  category: ConversionCategory,
  outcome: ConversionOutcome,
  /** How many moved (or stayed); null when the conversion did not count them. */
  count: z.number().int().nullable(),
  detail: z.string(),
});
export type ConversionReceiptItem = z.infer<typeof ConversionReceiptItem>;

/** GET /business/leads/{id}/conversion: 404 until the lead is converted. */
export const LeadConversionReceipt = z.object({
  leadId: z.uuid(),
  leadName: z.string(),
  leadNumber: z.string(),
  clientId: z.uuid(),
  clientName: z.string(),
  clientNumber: z.string(),
  convertedAt: z.iso.datetime({ offset: true }),
  items: z.array(ConversionReceiptItem),
});
export type LeadConversionReceipt = z.infer<typeof LeadConversionReceipt>;

type Counted =
  'notes' | 'communications' | 'appointments' | 'tasks' | 'documents' | 'intakeForms' | 'campaigns';

export interface ConversionFacts {
  /**
   * The Review & Confirm choices; null for an older conversion that did not keep them, so a
   * category with nothing counted is "Not recorded" (it may not have been selected).
   */
  carry: Partial<Record<Exclude<ConversionCategory, 'followUps'>, boolean>> | null;
  /** Into a new client, or an existing one (null: not known). */
  newClient: boolean | null;
  counts: Record<Counted, number> & { tags: number | null; followUps: number | null };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const MOVED_DETAIL: Record<Exclude<Counted, 'campaigns'>, (n: number) => string> = {
  notes: (n) => `${plural(n, 'note')} copied to the client's notes.`,
  communications: (n) =>
    `${plural(n, 'call, email or text', 'calls, emails and texts')} on the client's Activity. The message threads stay on the lead and show in the client's Messages.`,
  appointments: (n) => `${plural(n, 'appointment')} now with the client.`,
  tasks: (n) => `${plural(n, 'task')} now the client's.`,
  documents: (n) => `${plural(n, 'document')} filed under the client.`,
  intakeForms: (n) => `${plural(n, 'intake form')} joined to the client's services.`,
};

const notRecorded = (category: ConversionCategory): ConversionReceiptItem => ({
  category,
  outcome: 'NOT_RECORDED',
  count: null,
  detail: 'Not recorded: this conversion was made before Firmivra kept a receipt.',
});

/** What came of each kind of history in one conversion, in the form's order. */
export function conversionReceipt(facts: ConversionFacts): ConversionReceiptItem[] {
  const known = facts.carry !== null;
  const chosen = (k: Exclude<ConversionCategory, 'followUps'>) => facts.carry?.[k] ?? true;
  const notSelected = (category: ConversionCategory): ConversionReceiptItem => ({
    category,
    outcome: 'NOT_SELECTED',
    count: null,
    detail: 'Not selected at Review & Confirm: it stays on the lead.',
  });
  const items: ConversionReceiptItem[] = [];
  items.push(
    !chosen('contactInfo')
      ? notSelected('contactInfo')
      : facts.newClient === null
        ? notRecorded('contactInfo')
        : facts.newClient === false
          ? {
              category: 'contactInfo',
              outcome: 'STAYED',
              count: null,
              detail:
                "Converted into an existing client, which keeps its own details. The lead's stay on the lead.",
            }
          : {
              category: 'contactInfo',
              outcome: 'MOVED',
              count: null,
              detail: 'Name, email, phone and address are on the client.',
            },
  );
  const campaigns = facts.counts.campaigns;
  items.push(
    !known && !campaigns
      ? notRecorded('attribution')
      : chosen('attribution')
        ? {
            category: 'attribution',
            outcome: 'MOVED',
            count: campaigns,
            detail: campaigns
              ? `The lead's source, and the client in ${plural(campaigns, 'campaign')} being prepared.`
              : "The lead's source is on the client.",
          }
        : notSelected('attribution'),
  );
  for (const category of [
    'notes',
    'communications',
    'appointments',
    'tasks',
    'documents',
    'intakeForms',
  ] as const) {
    const n = facts.counts[category];
    items.push(
      !chosen(category)
        ? notSelected(category)
        : n > 0
          ? { category, outcome: 'MOVED', count: n, detail: MOVED_DETAIL[category](n) }
          : !known
            ? notRecorded(category)
            : { category, outcome: 'NOTHING', count: 0, detail: 'The lead had none.' },
    );
  }
  const tags = facts.counts.tags;
  items.push(
    !chosen('tags')
      ? notSelected('tags')
      : tags === null || (!known && tags === 0)
        ? notRecorded('tags')
        : tags === 0
          ? { category: 'tags', outcome: 'NOTHING', count: 0, detail: 'The lead had none.' }
          : {
              category: 'tags',
              outcome: 'MOVED',
              count: tags,
              detail: `${plural(tags, 'tag')} on the client.`,
            },
  );
  const steps = facts.counts.followUps;
  items.push(
    steps === null
      ? notRecorded('followUps')
      : steps === 0
        ? {
            category: 'followUps',
            outcome: 'NOTHING',
            count: 0,
            detail: 'The lead had no unfinished follow-ups.',
          }
        : {
            category: 'followUps',
            outcome: 'NOT_MOVED',
            count: steps,
            detail: `Could not move: a client has no follow-up steps or sequences. ${plural(steps, 'unfinished step')} ${steps === 1 ? 'stays' : 'stay'} on the lead, which no longer runs them. Add a task on the client if one is still needed.`,
          },
  );
  return items;
}
