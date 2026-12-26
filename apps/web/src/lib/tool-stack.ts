/**
 * The homepage's "Less friction. More focus." tool-stack comparison (FIR-70 H03), from the
 * client's design. Example estimates only: each listed item counts as one assumed tool or service,
 * the seven workspace categories become one Firmivra workspace and the specialist tools stay.
 * Counts are derived from the lists, never typed in, so the words and numbers cannot drift apart.
 */

export type ToolStackKey = 'tax' | 'professional';

/** The seven workspace categories grouped into Firmivra in both examples. */
export const WORKSPACE_TOOLS = [
  'Client CRM app',
  'Scheduling app',
  'Document workspace',
  'Task-tracking app',
  'Staff-coordination app',
  'Intake-form app',
  'E-signature app',
] as const;

const EXAMPLES: Record<ToolStackKey, { label: string; title: string; specialists: string[] }> = {
  tax: {
    label: 'Tax & Accounting',
    title: 'Tax & Accounting: example tool stack',
    specialists: ['Tax-preparation / filing software', 'Accounting ledger', 'Payment processor'],
  },
  professional: {
    label: 'Professional Services',
    title: 'Professional Services: example tool stack',
    specialists: ['Specialist service software', 'Payment processor'],
  },
};

export const TOOL_STACK_KEYS: readonly ToolStackKey[] = ['tax', 'professional'];

export interface ToolStackExample {
  key: ToolStackKey;
  label: string;
  title: string;
  /** Every separate tool before: the workspace tools, then the specialists. */
  before: { name: string; specialist: boolean }[];
  /** The specialist tools that remain next to the Firmivra workspace. */
  retained: string[];
  beforeCount: number;
  afterCount: number;
  /** The status line under the cards. */
  reduction: string;
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

export function toolStackExample(key: ToolStackKey): ToolStackExample {
  const { label, title, specialists } = EXAMPLES[key];
  const before = [
    ...WORKSPACE_TOOLS.map((name) => ({ name, specialist: false })),
    ...specialists.map((name) => ({ name, specialist: true })),
  ];
  const afterCount = 1 + specialists.length;
  const fewer = before.length - afterCount;
  const grouped = NUMBER_WORDS[WORKSPACE_TOOLS.length] ?? String(WORKSPACE_TOOLS.length);
  return {
    key,
    label,
    title,
    before,
    retained: [...specialists],
    beforeCount: before.length,
    afterCount,
    reduction: `${fewer} fewer separate tools/services in this scenario: ${grouped} workspace apps become one, while ${specialists.length} specialist tools/services remain.`,
  };
}
