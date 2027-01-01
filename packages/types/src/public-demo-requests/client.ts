import { type ApiRequest, parseInput } from '../client.js';
import { PublicDemoRequest, PublicDemoRequestResponse } from './schemas.js';

export function createPublicDemoRequestsClient(request: ApiRequest) {
  return {
    /** Sends a Schedule Demo request. No sign-in needed. */
    create: async (body: PublicDemoRequest): Promise<PublicDemoRequestResponse> =>
      request(PublicDemoRequestResponse, '/public/demo-requests', {
        method: 'POST',
        body: parseInput(PublicDemoRequest, body),
      }),
  };
}

export type PublicDemoRequestsClient = ReturnType<typeof createPublicDemoRequestsClient>;
