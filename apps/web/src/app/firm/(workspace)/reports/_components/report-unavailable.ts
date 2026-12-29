import { ApiRequestError } from '@firmivra/types';

/**
 * Reports Review 3 R05: why a report could not open, in words the person can act on, and whether
 * trying again can help. A removed report and one not shared with them read the same (the API
 * does not say which).
 */
export function unavailable(error: unknown): { text: string; retry: boolean } {
  const code = error instanceof ApiRequestError ? error.code : '';
  switch (code) {
    case 'NOT_FOUND':
      return { text: 'It was removed, or it is no longer shared with you.', retry: false };
    case 'FIELD_NOT_ALLOWED':
      return {
        text: 'It has money, team or contact details that your role cannot see. Ask an Owner or Admin if you need it.',
        retry: false,
      };
    case 'FORBIDDEN':
      return { text: 'Your role cannot open reports.', retry: false };
    case 'INVALID_DEFINITION':
      return {
        text: 'It uses data or a field that Firmivra no longer has. Ask its owner to update it.',
        retry: false,
      };
    default:
      return { text: 'We could not load it. Try again in a moment.', retry: true };
  }
}
