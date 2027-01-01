import { SERVICE_SCHEDULE_FIELD, SERVICE_SCHEDULE_OPTIONS } from '../../compliance/schedules.js';
import { f, opts, section } from './build.js';

/**
 * Compliance Review 3 (D01): the one fixed question every built-in service form asks. Its answer
 * becomes the client's schedule for the form's service (the firm's target dates), never a
 * statutory date. Optional: with no answer, the firm's default counts.
 */
export const scheduleSection = section(
  'serviceSchedule',
  'Your Preferred Schedule (Optional)',
  [
    f.select(
      SERVICE_SCHEDULE_FIELD,
      'How often, and by when, would you like this work done?',
      opts(SERVICE_SCHEDULE_OPTIONS),
      { help: 'This does not change any official filing or payment due date.' },
    ),
  ],
  { subtitle: 'We plan our work for you around this. You can change it later in your portal.' },
);
