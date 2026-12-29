import { ApiRequestError } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { unavailable } from './report-unavailable';

const refused = (status: number, code: string) =>
  unavailable(new ApiRequestError(status, code, 'x'));

describe('why a report is not available (R05)', () => {
  it('says what stopped it, and offers another try only when one can help', () => {
    expect(refused(404, 'NOT_FOUND').text).toMatch(/removed, or it is no longer shared with you/);
    expect(refused(403, 'FIELD_NOT_ALLOWED').text).toMatch(/your role cannot see/);
    expect(refused(400, 'INVALID_DEFINITION').text).toMatch(/Ask its owner/);
    for (const [status, code] of [
      [404, 'NOT_FOUND'],
      [403, 'FIELD_NOT_ALLOWED'],
      [403, 'FORBIDDEN'],
      [400, 'INVALID_DEFINITION'],
    ] as const)
      expect(refused(status, code).retry).toBe(false);
    expect(refused(500, 'INTERNAL').retry).toBe(true);
    expect(unavailable(new Error('offline')).retry).toBe(true);
  });
});
