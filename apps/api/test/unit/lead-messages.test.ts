import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { NotifyConfig } from '../../src/notify/config.js';
import { LeadMessagesService, SMS_NOT_READY } from '../../src/leads/lead-messages.service.js';

// Leads Review 3 (Original 9/14): a lead text is refused, with Communications' reason, unless it
// can leave through the registered toll-free number. Nothing is looked up, sent or recorded.
const make = (sms: NotifyConfig['sms']) => {
  const database = { forBusiness: vi.fn(), withScope: vi.fn() };
  const notify = { send: vi.fn() };
  const service = new LeadMessagesService(
    database as never,
    notify as never,
    { sms } as NotifyConfig,
    { log: vi.fn() } as never,
    {} as never,
  );
  return { service, database, notify };
};
const body = { ids: ['0199c0c0-0a00-7000-8000-000000000003'], channel: 'SMS' as const, body: 'Hi' };
const actor = { userId: 'u', role: 'OWNER' } as never;

describe('lead text messages without the registered number', () => {
  for (const sms of [
    { mode: 'log', unregistered: false },
    { mode: 'log', unregistered: true },
  ] as const) {
    it(`refuses in log mode (unregistered ${String(sms.unregistered)})`, async () => {
      const { service, database, notify } = make(sms);
      const error = await service.send('b', actor, body).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'SMS_UNAVAILABLE',
        message: SMS_NOT_READY,
      });
      expect(database.forBusiness).not.toHaveBeenCalled();
      expect(notify.send).not.toHaveBeenCalled();
    });
  }
});
