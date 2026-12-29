import {
  type DemoTimeOfDay,
  type DemoTimeZone,
  PublicDemoRequest,
  DEMO_TIME_ZONES,
} from '@firmivra/types';

/** The Schedule Demo form's fields as typed (FIR-70 H07). */
export interface DemoForm {
  timeOfDay: DemoTimeOfDay | '';
  timeZone: DemoTimeZone;
  name: string;
  email: string;
  phone: string;
}

export const EMPTY_DEMO_FORM: DemoForm = {
  timeOfDay: '',
  timeZone: 'UTC',
  name: '',
  email: '',
  phone: '',
};

/** The design's wording for each choice. */
export const TIME_OF_DAY_LABELS: Record<DemoTimeOfDay, string> = {
  MORNING: 'Morning',
  AFTERNOON: 'Afternoon',
  EVENING: 'Evening',
};

export const TIME_ZONE_LABELS: Record<DemoTimeZone, string> = {
  UTC: 'UTC — Coordinated Universal Time',
  'America/New_York': 'Eastern Time — America/New_York',
  'America/Chicago': 'Central Time — America/Chicago',
  'America/Denver': 'Mountain Time — America/Denver',
  'America/Los_Angeles': 'Pacific Time — America/Los_Angeles',
};

export const TIME_ZONE_OPTIONS = DEMO_TIME_ZONES.map((value) => ({
  value,
  label: TIME_ZONE_LABELS[value],
}));

/** "Morning · Eastern Time — America/New_York": the review step's selection line. */
export function demoSelection(form: DemoForm): string {
  const time = form.timeOfDay ? TIME_OF_DAY_LABELS[form.timeOfDay] : '';
  return [time, TIME_ZONE_LABELS[form.timeZone]].filter(Boolean).join(' · ');
}

export type DemoFieldErrors = Partial<Record<keyof DemoForm, string>>;

const MESSAGES: Record<keyof DemoForm, string> = {
  timeOfDay: 'Choose a preferred time of day.',
  timeZone: 'Choose a time zone.',
  name: 'Enter your name.',
  email: 'Enter a valid email address.',
  phone: 'Enter the phone number with its country code.',
};

/**
 * Checks the form with the API's own rules (packages/types). Ok: the request body to send.
 * Not ok: one plain message per field that failed, in the form's order.
 */
export function checkDemoForm(
  form: DemoForm,
): { ok: true; body: PublicDemoRequest } | { ok: false; errors: DemoFieldErrors } {
  const body = {
    timeOfDay: form.timeOfDay || undefined,
    timeZone: form.timeZone,
    name: form.name,
    email: form.email,
    phone: form.phone,
  };
  const result = PublicDemoRequest.safeParse(body);
  if (result.success) return { ok: true, body: body as PublicDemoRequest };
  const errors: DemoFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as keyof DemoForm | undefined;
    if (!field || !(field in MESSAGES) || errors[field]) continue;
    errors[field] =
      field === 'name' && issue.code === 'too_big'
        ? 'Use at most 120 characters.'
        : MESSAGES[field];
  }
  return { ok: false, errors };
}
