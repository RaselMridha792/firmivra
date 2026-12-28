import type { PublicInquiry } from '@firmivra/types';

/**
 * The website FAQ (FIR-70 H11): the questions word for word from the design, their topics, and
 * the search and topic filter the FAQ library uses.
 */

export const FAQ_TOPICS = [
  { id: 'all', label: 'All topics' },
  { id: 'overview', label: 'Overview' },
  { id: 'usage', label: 'Usage' },
  { id: 'billing', label: 'Billing & pricing' },
  { id: 'platform-tools', label: 'Capabilities' },
  { id: 'setup-tools', label: 'Setup & tools' },
  { id: 'next-steps', label: 'Next steps' },
] as const;

export type FaqTopic = (typeof FAQ_TOPICS)[number]['id'];

export interface FaqItem {
  id: string;
  topic: Exclude<FaqTopic, 'all'>;
  /** The small label above the question. */
  label: string;
  question: string;
  answer: readonly string[];
  link?: { href: string; label: string };
}

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: 'faq-what-is-firmivra',
    topic: 'overview',
    label: 'The platform',
    question: 'What is Firmivra?',
    answer: [
      'Firmivra is a practice-management platform designed for professional-service firms. Its shared-workspace approach connects leads, client relationships, information, everyday work and team responsibilities.',
    ],
    link: { href: '/about', label: 'Explore the purpose behind Firmivra' },
  },
  {
    id: 'faq-who-is-it-for',
    topic: 'overview',
    label: 'Who it’s for',
    question: 'Who is Firmivra designed for?',
    answer: [
      'Firmivra is designed for tax, accounting, bookkeeping, payroll, consulting, business advisory and other professional-service firms.',
      'Firmivra is a software platform for the firms delivering those services—not a consumer tax-preparation service.',
    ],
  },
  {
    id: 'faq-client-journey',
    topic: 'usage',
    label: 'Leads & clients',
    question: 'How do leads and client relationships connect?',
    answer: [
      'The client journey brings leads, client CRM, intake forms, scheduling, documents and communication into a shared context.',
      'The aim is to keep the relationship connected as an inquiry becomes client work.',
    ],
  },
  {
    id: 'faq-document-storage',
    topic: 'usage',
    label: 'Documents & access',
    question: 'How are document storage and security approached?',
    answer: [
      'Document storage, security controls and access permissions are designed to support appropriate access to information within the firm.',
      'Specific controls, security architecture, compliance requirements and any certifications must be confirmed before a firm relies on the platform for sensitive records.',
    ],
  },
  {
    id: 'faq-team-workflows',
    topic: 'usage',
    label: 'Staff & workflows',
    question: 'How do tasks and staff coordination work together?',
    answer: [
      'The workspace is designed to connect tasks, workflow context, documents and staff responsibilities so the firm can better understand the next step and who is responsible for it.',
      'Clients and staff remain distinct roles.',
    ],
  },
  {
    id: 'faq-firmsign',
    topic: 'platform-tools',
    label: 'FirmSign',
    question: 'Is FirmSign part of the Firmivra workspace?',
    answer: [
      'Yes—FirmSign is intended to provide proposal and e-signature access inside the Firmivra workspace, with access based on user roles.',
      'A separate customer signing app is not assumed for those functions. Module availability, provider requirements and configuration should be confirmed for your firm.',
    ],
  },
  {
    id: 'faq-client-engagement',
    topic: 'platform-tools',
    label: 'Communication & follow-up',
    question: 'How does Firmivra approach client engagement and follow-up?',
    answer: [
      'Client engagement is designed around messaging, lead follow-up, email, conversations, reminders and appointments.',
      'These firm-workflow capabilities are not intended to replace a full marketing or advertising automation system.',
    ],
  },
  {
    id: 'faq-billing-reporting',
    topic: 'billing',
    label: 'Billing & reporting',
    question: 'What about invoicing, reporting and payroll work?',
    answer: [
      'Billing, invoicing and reporting are part of the workspace design, alongside coordination of the work firms perform for their clients, including payroll services.',
      'This does not mean Firmivra replaces a payroll engine, accounting ledger or payment processor. Those specialist tools may remain necessary.',
    ],
  },
  {
    id: 'faq-specialist-tools',
    topic: 'setup-tools',
    label: 'Your existing tools',
    question: 'Would Firmivra replace every app my firm uses?',
    answer: [
      'No. The goal is to bring essential work together while leaving room for specialist tools where they are needed—for example tax-preparation software, accounting ledgers, payroll engines, payment processors or an external video-meeting service.',
      'The homepage’s before-and-after examples count explicitly listed hypothetical tools. They are not industry averages, tested configurations or guaranteed reductions in the number of apps a firm needs.',
    ],
  },
  {
    id: 'faq-integrations',
    topic: 'setup-tools',
    label: 'Integrations',
    question: 'How does integration setup work?',
    answer: [
      'Setup depends on the available Firmivra modules, supported integrations, provider requirements and your firm’s configuration. Confirm compatibility with the tools your firm uses.',
    ],
  },
  {
    id: 'faq-import-data',
    topic: 'setup-tools',
    label: 'Setup & migration',
    question: 'What should I consider before importing client data?',
    answer: [
      'Keep confidential client, tax, payroll and financial records out of the inquiry form.',
      'Confirm supported formats, migration steps, access controls and setup support before moving client records into a workspace.',
    ],
  },
  {
    id: 'faq-pricing',
    topic: 'billing',
    label: 'Plans & pricing',
    question: 'Where can I find plans and pricing?',
    answer: ['Visit Packages & Pricing for the listed workspace packages, prices and features.'],
    link: { href: '/pricing', label: 'View the packages' },
  },
];

/** Lowercase, without accents, split into words. */
function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * The questions shown for a topic and a search. Every searched word must start a word in the
 * question's label, question or answer, so "invoic" finds "invoicing".
 */
export function filterFaq(
  items: readonly FaqItem[],
  topic: FaqTopic,
  search: string,
): readonly FaqItem[] {
  const wanted = words(search);
  return items.filter((item) => {
    if (topic !== 'all' && item.topic !== topic) return false;
    if (wanted.length === 0) return true;
    const have = words([item.label, item.question, ...item.answer].join(' '));
    return wanted.every((w) => have.some((h) => h.startsWith(w)));
  });
}

/** "1 question" or "12 questions", for the live result count. */
export function faqCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'question' : 'questions'}`;
}

/** FAQ > Ask a Question as typed (FIR-70 H11). */
export interface FaqQuestionForm {
  name: string;
  email: string;
  phone: string;
  message: string;
  website: string;
}

export const EMPTY_FAQ_QUESTION: FaqQuestionForm = {
  name: '',
  email: '',
  phone: '',
  message: '',
  website: '',
};

export const FAQ_QUESTION_FIELDS = ['name', 'email', 'phone', 'message'] as const;

/** The request POST /public/inquiries takes for a question. */
export function faqQuestionBody(form: FaqQuestionForm): PublicInquiry {
  return {
    kind: 'FAQ_QUESTION',
    name: form.name,
    email: form.email,
    phone: form.phone,
    message: form.message,
    ...(form.website ? { website: form.website } : {}),
  };
}
