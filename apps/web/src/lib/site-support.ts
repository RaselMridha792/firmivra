import {
  type PublicInquiry,
  SUPPORT_CATEGORIES,
  type SupportRequestCategory,
} from '@firmivra/types';

/** One Help & Support topic (FIR-70 H13), word for word from the design. */
export interface SupportTopic {
  id: string;
  name: string;
  short: string;
  title: string;
  intro: string;
  /** "Useful details to prepare". A `{pricing}` line links to Packages & Pricing. */
  details: string[];
}

export const SUPPORT_TOPICS: SupportTopic[] = [
  {
    id: 'getting-started',
    name: 'Getting started',
    short: 'Set your firm up thoughtfully.',
    title: 'A clear starting point for your firm.',
    intro:
      'Prepare a simple outline of your team, services and priorities before discussing your workspace setup.',
    details: [
      'List the services your firm provides and the work you want to coordinate.',
      'Identify who would manage the workspace and who would need access.',
      'Choose one everyday workflow to discuss first, such as moving a lead toward client work.',
    ],
  },
  {
    id: 'account-access',
    name: 'Account access',
    short: 'Explain where access gets stuck.',
    title: 'Help starts with the right context.',
    intro:
      'Describe the access issue without including passwords, security codes or private account details.',
    details: [
      'Note whether your question concerns signing in, an invitation or access permissions.',
      'Write down the exact error wording and the device or browser you were using.',
      'Do not share passwords, one-time codes, recovery links or other sign-in secrets.',
    ],
  },
  {
    id: 'workspace',
    name: 'Workspace',
    short: 'Connect the question to the work.',
    title: 'Describe the workflow, not just the screen.',
    intro:
      'Tell us which capability area your question relates to: leads, clients, documents, tasks, communication or team coordination.',
    details: [
      'Summarize the work you want to complete and the result you expected.',
      'Identify the role or team responsibility involved without naming clients or sharing their records.',
      'Note whether a specialist tool is part of the workflow; availability and configuration may vary.',
    ],
  },
  {
    id: 'billing',
    name: 'Billing',
    short: 'Keep financial questions focused.',
    title: 'Clarity without sensitive financial details.',
    intro:
      'Frame your question around plans, invoicing or payment arrangements. Published prices and package allowances are listed on Packages & Pricing.',
    details: [
      'State whether your question is about a package, an invoice or a payment arrangement.',
      'Describe the issue in general terms; do not include card numbers, bank details or tax records.',
      '{pricing}',
    ],
  },
  {
    id: 'technical-help',
    name: 'Technical help',
    short: 'Give the issue a useful shape.',
    title: 'A few useful details go a long way.',
    intro:
      'Describe what happened in a short sequence so a support conversation can begin with clear context.',
    details: [
      'Note the device, browser and approximate time the issue occurred.',
      'Explain what you selected, what you expected and what happened instead.',
      'Copy the error wording only—omit personal information, client records and credentials.',
    ],
  },
];

/**
 * The tab a key moves to in a horizontal tab list (WAI-ARIA tabs): arrows wrap, Home and End go
 * to the ends. Null for any other key.
 */
export function moveTab(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** Help & Support > Request Support as typed (FIR-70 H13). */
export interface SupportRequestForm {
  category: SupportRequestCategory | '';
  name: string;
  email: string;
  message: string;
  website: string;
}

export const EMPTY_SUPPORT_REQUEST: SupportRequestForm = {
  category: '',
  name: '',
  email: '',
  message: '',
  website: '',
};

export const SUPPORT_REQUEST_FIELDS = ['category', 'name', 'email', 'message'] as const;

/** A topic tab's id as the request's category, when it is one. */
export function supportCategoryOf(topicId: string): SupportRequestCategory | '' {
  return topicId in SUPPORT_CATEGORIES ? (topicId as SupportRequestCategory) : '';
}

/** The request POST /public/inquiries takes: a contact inquiry "Support: <category>" on the API. */
export function supportRequestBody(form: SupportRequestForm): PublicInquiry {
  return {
    kind: 'SUPPORT',
    category: (form.category || undefined) as SupportRequestCategory,
    name: form.name,
    email: form.email,
    message: form.message,
    ...(form.website ? { website: form.website } : {}),
  };
}
