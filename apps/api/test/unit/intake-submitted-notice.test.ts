import type { Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import type { AuditService } from '../../src/audit/audit.service.js';
import type { Env } from '../../src/config/env.js';
import type { NotifyService } from '../../src/notify/notify.types.js';
import { officeNoticeLabel } from '../../src/intake-workspace/intake-record.service.js';
import { sendSubmittedNotice } from '../../src/intake-workspace/submitted-notice.js';
import { describe, expect, it, vi } from 'vitest';

const businessId = '0199b6a0-0000-7000-8000-000000000001';
const intakeId = '0199b6a0-0000-7000-8000-000000000002';

function dependencies(
  settings: { notifyAdditionalEmails: string[] } | null,
  contactEmail: string,
  intake: Record<string, unknown> = { form: { title: 'Synthetic intake' } },
) {
  const tx = {
    intakeSettings: { findUnique: vi.fn().mockResolvedValue(settings) },
    intake: {
      findFirst: vi.fn().mockResolvedValue(intake),
    },
    businessSettings: {
      findUnique: vi.fn().mockResolvedValue({ contactEmail }),
    },
  };
  const database = {
    withScope: vi.fn((_scope: unknown, run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  } as unknown as Database;
  // A send that went out has a result; nothing back means it was not sent (#74).
  const notify = {
    send: vi.fn().mockResolvedValue({ providerMessageId: 'fake-id' }),
  } as unknown as NotifyService;
  const logger = { warn: vi.fn() } as unknown as Logger;
  const env = { APP_BASE_URL: 'https://app.example.test' } as Env;
  const audit = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  return { tx, database, notify, logger, env, audit };
}

describe('sendSubmittedNotice', () => {
  it('sends the firm contact notice when settings have not been created yet', async () => {
    const deps = dependencies(null, 'firm@example.test');

    await sendSubmittedNotice(deps, businessId, intakeId);

    expect(deps.notify.send).toHaveBeenCalledWith({
      template: 'intake.submitted-notice',
      to: 'firm@example.test',
      businessId,
      data: {
        formTitle: 'Synthetic intake',
        // Intake Forms Review 3 (IF-N2): the exact record, behind sign-in.
        link: `https://app.example.test/intake-forms/${intakeId}`,
        clientName: null,
      },
    });
    expect(deps.audit.log).toHaveBeenCalledWith(
      'intake.office_notified',
      { type: 'intake', id: intakeId },
      { sent: 1, skipped: 0, failed: 0, replyToClient: false },
      { businessId },
    );
  });

  it('names the client, replies to the client and logs a failed send (SH-05.1, SH-06.2/3)', async () => {
    const deps = dependencies(
      { notifyAdditionalEmails: ['a@example.test', 'b@example.test'] },
      '',
      {
        form: { title: 'Annual Tax' },
        engagement: { client: { displayName: 'Sample Client' } },
        lead: null,
      },
    );
    vi.mocked(deps.notify.send)
      .mockResolvedValueOnce({ providerMessageId: 'fake-id' })
      .mockRejectedValueOnce(new Error('smtp down'));

    await sendSubmittedNotice(deps, businessId, intakeId, 'client@example.test');

    expect(vi.mocked(deps.notify.send).mock.calls.map(([m]) => m)).toEqual([
      expect.objectContaining({
        to: 'a@example.test',
        replyTo: 'client@example.test',
        data: expect.objectContaining({ clientName: 'Sample Client' }),
      }),
      expect.objectContaining({ to: 'b@example.test', replyTo: 'client@example.test' }),
    ]);
    expect(deps.audit.log).toHaveBeenCalledWith(
      'intake.office_notified',
      { type: 'intake', id: intakeId },
      { sent: 1, skipped: 0, failed: 1, replyToClient: true },
      { businessId },
    );
  });

  it('counts an email the recipient turned off as not sent (#74)', async () => {
    const deps = dependencies({ notifyAdditionalEmails: ['a@example.test', 'b@example.test'] }, '');
    vi.mocked(deps.notify.send)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ providerMessageId: 'fake-id' });

    await sendSubmittedNotice(deps, businessId, intakeId);

    expect(deps.audit.log).toHaveBeenCalledWith(
      'intake.office_notified',
      { type: 'intake', id: intakeId },
      { sent: 1, skipped: 1, failed: 0, replyToClient: false },
      { businessId },
    );
  });

  it('uses the lead name and leaves out a Reply-To that is not an address', async () => {
    const deps = dependencies({ notifyAdditionalEmails: ['a@example.test'] }, '', {
      form: { title: 'Tax Planning' },
      engagement: null,
      lead: { firstName: 'Lee', lastName: 'Sample' },
    });

    await sendSubmittedNotice(deps, businessId, intakeId, 'not an address');

    const [message] = vi.mocked(deps.notify.send).mock.calls[0]!;
    expect(message).not.toHaveProperty('replyTo');
    expect(message.data).toMatchObject({ clientName: 'Lee Sample' });
  });

  it('respects an existing empty list that removed the firm contact', async () => {
    const deps = dependencies({ notifyAdditionalEmails: [] }, 'firm@example.test');

    await sendSubmittedNotice(deps, businessId, intakeId);

    expect(deps.notify.send).not.toHaveBeenCalled();
    expect(deps.tx.businessSettings.findUnique).not.toHaveBeenCalled();
    // SH-06.3: History says why no office email went out.
    expect(deps.audit.log).toHaveBeenCalledWith(
      'intake.office_notified',
      { type: 'intake', id: intakeId },
      { sent: 0, failed: 0, reason: 'NO_RECIPIENT' },
      { businessId },
    );
  });
});

describe('officeNoticeLabel (History, SH-06.3)', () => {
  it('counts only the emails that went out (#74)', () => {
    expect(officeNoticeLabel({ sent: 1, skipped: 0, failed: 0 })).toBe('Office notified by email');
    expect(officeNoticeLabel({ sent: 2, failed: 0 })).toBe('Office notified by email (2)');
    expect(officeNoticeLabel({ sent: 0, skipped: 1, failed: 0 })).toBe(
      'Office email not sent: the recipients turned this email off',
    );
    expect(officeNoticeLabel({ sent: 1, skipped: 1, failed: 1 })).toBe(
      'Office email sent to 1, not sent to 1, turned off by 1',
    );
    expect(officeNoticeLabel({ sent: 0, skipped: 1, failed: 1 })).toBe(
      'Office email could not be sent',
    );
  });
});
