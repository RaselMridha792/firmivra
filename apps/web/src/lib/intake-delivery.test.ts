import { describe, expect, it } from 'vitest';
import { nudgeNotice } from './intake-delivery';

// Clients Review 3 R01: a Resend says where it went, and a skipped email is never "Form resent".
describe('nudgeNotice', () => {
  it('names the channel and the masked address of a sent email, without claiming delivery', () => {
    expect(
      nudgeNotice(
        {
          delivery: {
            status: 'SENT',
            reason: null,
            channel: 'EMAIL',
            to: 'm***@example.test',
            acceptedAt: '2026-12-26T10:00:00.000Z',
            providerRef: '0100019a',
          },
        },
        'Form resent.',
      ),
    ).toEqual({
      message:
        'Form resent. Sent by email to m***@example.test. Accepted by the mail service; not confirmed delivered. Mail service reference: 0100019a.',
      tone: 'success',
    });
  });

  it('says the client portal for a portal resend', () => {
    expect(
      nudgeNotice(
        {
          delivery: {
            status: 'SENT',
            reason: null,
            channel: 'PORTAL',
            to: 'Client portal',
            acceptedAt: null,
            providerRef: null,
          },
        },
        'Form resent.',
      ),
    ).toEqual({ message: 'Form resent. Sent to the client portal.', tone: 'success' });
  });

  it('shows a skipped email as an error with its reason, never as resent', () => {
    const reason =
      'No email was sent: the client turned off these emails in their portal settings. The portal notice is there.';
    const notice = nudgeNotice(
      {
        delivery: {
          status: 'SKIPPED',
          reason,
          channel: 'EMAIL',
          to: 'm***@example.test',
          acceptedAt: null,
          providerRef: null,
        },
      },
      'Form resent.',
    );
    expect(notice).toEqual({ message: reason, tone: 'error' });
    expect(notice.message).not.toContain('Form resent');
  });

  it('keeps the older answers (no channel) as they were', () => {
    expect(nudgeNotice({}, 'Reminder sent.')).toEqual({
      message: 'Reminder sent.',
      tone: 'success',
    });
  });
});
