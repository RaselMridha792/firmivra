import { ApiRequestError, PublicDemoRequest, type PublicDemoRequestsClient } from '@firmivra/types';
import { mockDelay } from '../lib/mock';

/** sessionStorage key where the mock keeps each request it received, so a spec can read them. */
export const MOCK_DEMO_REQUESTS_KEY = 'fv-mock-demo-requests';

/**
 * Mock for POST /public/demo-requests (FIR-70 H07): checks the body with the API's schema (400
 * like the API), keeps it in this tab's sessionStorage and answers `{ ok: true }`. Synthetic.
 */
export function createPublicDemoRequestsMock(): PublicDemoRequestsClient {
  return {
    create: async (body) => {
      await mockDelay();
      const parsed = PublicDemoRequest.safeParse(body);
      if (!parsed.success) {
        throw new ApiRequestError(400, 'VALIDATION_FAILED', 'The request is not valid');
      }
      try {
        const kept = JSON.parse(
          window.sessionStorage.getItem(MOCK_DEMO_REQUESTS_KEY) ?? '[]',
        ) as unknown[];
        kept.push(parsed.data);
        window.sessionStorage.setItem(MOCK_DEMO_REQUESTS_KEY, JSON.stringify(kept));
      } catch {
        // No storage: the answer is the same.
      }
      return { ok: true };
    },
  };
}
