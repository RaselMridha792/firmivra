import type { CallbackTime, ContactTopic, PublicInquiry } from '@firmivra/types';

/** Contact Us's departments (FIR-70 H12), in the design's order and wording; one shared number. */
export const DEPARTMENTS = [
  { id: 'customer-service', name: 'Customer Service', note: 'Firmivra customer service' },
  { id: 'support', name: 'Help & Support', note: 'For current customers' },
  { id: 'billing', name: 'Billing', note: 'Billing questions' },
  { id: 'sales', name: 'Sales', note: 'Explore Firmivra for your firm' },
] as const;
export type DepartmentId = (typeof DEPARTMENTS)[number]['id'];

export function departmentName(id: DepartmentId): string {
  return DEPARTMENTS.find((d) => d.id === id)?.name ?? 'Customer Service';
}

/** A `tel:` link for a US number as the company shows it, e.g. "(770) 238-9815" → tel:+17702389815. */
export function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `tel:+${digits.length === 10 ? `1${digits}` : digits}`;
}

/** Click to Chat's topics and the automated guide's fixed answers, in the design's wording. */
export const CHAT_TOPICS = [
  {
    id: 'workspace',
    label: 'The workspace',
    question: 'How is the workspace designed to help?',
    answer:
      'Firmivra is designed to bring leads, clients, documents, tasks and team coordination together. The setup depends on available capabilities and your firm’s configuration, with specialist tools where needed.',
  },
  {
    id: 'plans',
    label: 'Plans & pricing',
    question: 'Where can I learn about plans and pricing?',
    answer: 'Published prices and package allowances are listed on {pricing}.',
  },
  {
    id: 'support',
    label: 'Getting support',
    question: 'How would I reach support?',
    answer:
      'The Contact page shows customer service and department options. You can also open the callback request form below.',
  },
] as const;
export type ChatTopicId = (typeof CHAT_TOPICS)[number]['id'];

/** The contact form as typed. */
export interface ContactForm {
  name: string;
  firmName: string;
  email: string;
  topic: ContactTopic | '';
  message: string;
  website: string;
}

export const EMPTY_CONTACT_FORM: ContactForm = {
  name: '',
  firmName: '',
  email: '',
  topic: '',
  message: '',
  website: '',
};

export const CONTACT_FIELDS = ['name', 'firmName', 'email', 'topic', 'message'] as const;

export function contactBody(form: ContactForm): PublicInquiry {
  return {
    kind: 'CONTACT',
    name: form.name,
    firmName: form.firmName,
    email: form.email,
    topic: (form.topic || undefined) as ContactTopic,
    message: form.message,
    ...(form.website ? { website: form.website } : {}),
  };
}

/** Request a Call as typed; "" is "No preference". */
export interface CallbackForm {
  name: string;
  phone: string;
  email: string;
  preferredTime: CallbackTime | '';
  website: string;
}

export const EMPTY_CALLBACK_FORM: CallbackForm = {
  name: '',
  phone: '',
  email: '',
  preferredTime: '',
  website: '',
};

export const CALLBACK_FIELDS = ['name', 'phone', 'email', 'preferredTime'] as const;

export function callbackBody(form: CallbackForm): PublicInquiry {
  return {
    kind: 'CALLBACK',
    name: form.name,
    phone: form.phone,
    email: form.email,
    ...(form.preferredTime ? { preferredTime: form.preferredTime } : {}),
    ...(form.website ? { website: form.website } : {}),
  };
}
