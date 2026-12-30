import { describe, expect, it } from 'vitest';
import {
  createPayLinkClient,
  OpenPayLinkRequest,
  PayLinkInvoice,
  resumeTokenFromHash,
} from '../../src/index.js';

const token = 'A'.repeat(43);

describe('an invoice email’s View or Pay link (Client Portal Review 3 R10)', () => {
  it('takes the token from the fragment, and only a whole one', () => {
    expect(resumeTokenFromHash(`#token=${token}`)).toBe(token);
    expect(OpenPayLinkRequest.parse({ token })).toEqual({ token });
    for (const body of [{ token: 'short' }, { token, invoiceId: 'x' }, {}]) {
      expect(OpenPayLinkRequest.safeParse(body).success).toBe(false);
    }
  });

  it('never names the service record or the attached documents', () => {
    const fields = Object.keys(PayLinkInvoice.shape);
    expect(fields).not.toContain('service');
    expect(fields).not.toContain('attachments');
    expect(fields).toContain('linkExpiresAt');
  });

  it('calls the firm’s link routes, with the token in the body only', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const client = createPayLinkClient((_schema, path, init) => {
      calls.push({ path, body: init?.body });
      return Promise.reject(new Error('stop'));
    }, 'lvp');
    const id = '0199b6a1-0000-7000-8000-000000000001';
    await expect(client.open(token)).rejects.toThrow('stop');
    await expect(client.get(id)).rejects.toThrow('stop');
    await expect(client.pay(id, { tipCents: 500 })).rejects.toThrow('stop');
    expect(calls).toEqual([
      { path: '/portal/lvp/pay-link/open', body: { token } },
      { path: `/portal/lvp/pay-link/${id}`, body: undefined },
      { path: `/portal/lvp/pay-link/${id}/checkout`, body: { tipCents: 500 } },
    ]);
  });
});
