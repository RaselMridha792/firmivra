import { type ApiRequest, parseInput, toQuery } from '../client.js';
import {
  PublicInquiry,
  PublicInquiryResponse,
  UpdateWebsiteInquiryRequest,
  WebsiteInquiriesQuery,
  WebsiteInquiry,
  WebsiteInquiryList,
} from './schemas.js';

/** The website's forms (FIR-70 H08, H11, H12, H13). No sign-in needed. */
export function createPublicInquiriesClient(request: ApiRequest) {
  return {
    /** Sends one form: a question, an inquiry, a support or callback request, or an integration request. */
    create: async (body: PublicInquiry): Promise<PublicInquiryResponse> =>
      request(PublicInquiryResponse, '/public/inquiries', {
        method: 'POST',
        body: parseInput(PublicInquiry, body),
      }),
  };
}

export type PublicInquiriesClient = ReturnType<typeof createPublicInquiriesClient>;

/** Super Admin: what visitors sent from the website, and marking it handled. */
export function createAdminWebsiteInquiriesClient(request: ApiRequest) {
  return {
    list: async (query: WebsiteInquiriesQuery = {}): Promise<WebsiteInquiryList> =>
      request(
        WebsiteInquiryList,
        `/admin/website-inquiries${toQuery(parseInput(WebsiteInquiriesQuery, query))}`,
      ),

    update: async (id: string, body: UpdateWebsiteInquiryRequest): Promise<WebsiteInquiry> =>
      request(WebsiteInquiry, `/admin/website-inquiries/${id}`, {
        method: 'PATCH',
        body: parseInput(UpdateWebsiteInquiryRequest, body),
      }),
  };
}

export type AdminWebsiteInquiriesClient = ReturnType<typeof createAdminWebsiteInquiriesClient>;
