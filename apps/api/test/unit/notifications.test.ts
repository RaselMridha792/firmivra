// Unit: R6 step 7's text per event and stored type names, and step 5 in NotifyService (an off
// channel is skipped; ALWAYS_SENT, ACCOUNT and messages without a recipient never ask).
import { NOTIFICATION_EVENTS, type NotificationEvent } from '@firmivra/types';
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  eventOfType,
  notificationText,
  storedType,
} from '../../src/notifications/notification-text.js';
import { NotificationInputError, Notifier, short } from '../../src/notifications/notifier.js';
import { BrandingSource, FIRMIVRA_BRANDING, UnknownFirmError } from '../../src/notify/branding.js';
import { NotifyDeliveryError, SendingNotifyService } from '../../src/notify/notify.service.js';
import { PreferenceSource } from '../../src/notify/preferences.js';
import { NotifyTemplateError } from '../../src/notify/templates.js';
import { FIRM_NAME, LINK_ORIGINS, SAMPLE_DATA } from './notify-fixtures.js';

const EVENTS = Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[];
/** The database's rule for notifications.type (notifications_type_key). */
const TYPE_RULE = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;

describe('notification text', () => {
  it('stores every event as a type the database accepts, and reads it back', () => {
    for (const event of EVENTS) {
      expect(storedType(event)).toMatch(TYPE_RULE);
      expect(eventOfType(storedType(event))).toBe(event);
    }
    expect(new Set(EVENTS.map(storedType)).size).toBe(EVENTS.length);
  });

  it('writes a title and body for every event on both sides from safe values only', () => {
    const payload = {
      title: '2025 W-2',
      dueOn: '2026-10-31',
      client: 'Jamie Sample',
      number: 'INV-7',
      name: 'Sam Staff',
      status: 'IN_PROGRESS',
      taxYear: 2025,
      formType: '1040',
      startsAt: '2026-10-20T14:30:00.000Z',
      timeZone: 'America/Chicago',
    };
    for (const event of EVENTS) {
      for (const side of ['client', 'staff'] as const) {
        const t = notificationText(
          storedType(event),
          NOTIFICATION_EVENTS[event].category,
          payload,
          side,
        );
        expect(t.title.length).toBeGreaterThan(0);
        expect(t.body.length).toBeGreaterThan(0);
        // The client's name is for the firm's staff; client items never show it.
        if (side === 'client' && NOTIFICATION_EVENTS[event].to !== 'staff') {
          expect(t.body).not.toContain('Jamie Sample');
        }
      }
    }
    expect(notificationText('document.requested', 'DOCUMENTS', payload, 'client')).toEqual({
      title: 'New document request',
      body: '2025 W-2, due Oct 31, 2026',
    });
    expect(notificationText('appointment.booked', 'APPOINTMENTS', payload, 'staff').body).toBe(
      'Jamie Sample: 2025 W-2, Oct 20, 2026, 9:30 AM',
    );
    // Appointments Review 2 (B7, B9): the client's item carries the firm's note and the
    // instructions shown in the portal; the staff side never does.
    const words = { ...payload, note: 'Bring your W-2s.', instructions: 'Use the side door.' };
    expect(notificationText('appointment.reminder', 'APPOINTMENTS', words, 'client')).toEqual({
      title: 'Appointment reminder',
      body: '2025 W-2, Oct 20, 2026, 9:30 AM. Bring your W-2s. Instructions: Use the side door.',
    });
    expect(notificationText('appointment.reminder', 'APPOINTMENTS', words, 'staff').body).toBe(
      'Jamie Sample: 2025 W-2, Oct 20, 2026, 9:30 AM',
    );
    expect(notificationText('tax_return.status_changed', 'SERVICES', payload, 'client').body).toBe(
      '2025 1040 tax return: In progress',
    );
    // FS-R31: the bell names the client from the staff payload's own `client`.
    expect(notificationText('esign.completed', 'SERVICES', payload, 'staff').body).toBe(
      '2025 W-2 for Jamie Sample was signed.',
    );
  });

  it('AV-12: says blocked time, the free time of a block saved in pieces, and time off in days', () => {
    const read = (payload: object) =>
      notificationText('blocked_time.created', 'APPOINTMENTS', payload, 'staff');
    const piece = {
      member: 'Sam Staff',
      startsAt: '2026-10-20T14:00:00.000Z',
      endsAt: '2026-10-20T17:00:00.000Z',
      timeZone: 'America/Chicago',
    };
    expect(read(piece)).toEqual({
      title: 'Time blocked',
      body: 'Sam Staff: Oct 20, 2026, 9:00 AM to Oct 20, 2026, 12:00 PM.',
    });
    const asked = { freeFrom: piece.startsAt, freeTo: '2026-10-20T22:00:00.000Z' };
    expect(read({ ...piece, member: null, ...asked }).body).toBe(
      'The whole firm: the free time from Oct 20, 2026, 9:00 AM to Oct 20, 2026, 5:00 PM.',
    );
    expect(read({ ...piece, firstDay: '2026-10-20', lastDay: '2026-10-24' })).toEqual({
      title: 'Time off added',
      body: 'Sam Staff: Oct 20, 2026 to Oct 24, 2026.',
    });
    expect(read({ ...piece, firstDay: '2026-10-20', lastDay: '2026-10-20' }).body).toBe(
      'Sam Staff: Oct 20, 2026.',
    );
  });

  it('never shows a raw payload: unknown events and odd payloads get plain lines', () => {
    const secret = { body: 'message text', fileName: 'w2.pdf', amount: 1234 };
    expect(notificationText('billing.something_new', 'BILLING', secret, 'client')).toEqual({
      title: 'Invoices and payments',
      body: 'You have a new notification.',
    });
    for (const event of EVENTS) {
      const t = JSON.stringify(
        notificationText(storedType(event), NOTIFICATION_EVENTS[event].category, secret, 'staff'),
      );
      for (const value of ['message text', 'w2.pdf', '1234']) expect(t).not.toContain(value);
    }
    expect(notificationText('invoice.sent', 'BILLING', ['x'], 'client').body).toBe(
      'You have a new invoice.',
    );
  });
});

describe('NotifyService and preferences (step 5)', () => {
  const FIRM_ID = '00000000-0000-4000-8000-000000000001';
  const USER_ID = '00000000-0000-4000-8000-000000000002';
  const TO = 'robin@example.test';

  function setup(
    allows: () => Promise<boolean>,
    branding: Pick<BrandingSource, 'load'> = {
      load: (id) =>
        Promise.resolve(
          id ? { ...FIRMIVRA_BRANDING, name: FIRM_NAME, isFirm: true } : FIRMIVRA_BRANDING,
        ),
    },
  ) {
    const mails: unknown[] = [];
    const texts: unknown[] = [];
    const logger = { log: vi.fn(), warn: vi.fn() };
    const preferences = { allows: vi.fn(allows) };
    const notify = new SendingNotifyService({
      branding,
      preferences,
      email: {
        from: { name: null, address: 'no-reply@example.test' },
        transport: { send: (m) => (mails.push(m), Promise.resolve()) },
      },
      sms: { send: (s) => (texts.push(s), Promise.resolve()) },
      linkOrigins: LINK_ORIGINS,
      logger,
    });
    const logged = () => JSON.stringify([...logger.log.mock.calls, ...logger.warn.mock.calls]);
    return { notify, mails, texts, preferences, logged };
  }
  const invoice = {
    template: 'invoice.sent' as const,
    to: TO,
    businessId: FIRM_ID,
    recipient: { userId: USER_ID },
    data: SAMPLE_DATA['invoice.sent'],
  };

  it('skips a message whose category the recipient switched off, and logs the template only', async () => {
    const s = setup(() => Promise.resolve(false));
    // Clients Review 3 R01: the answer says it was skipped and why, so no one records it as sent.
    await expect(s.notify.send(invoice)).resolves.toEqual({
      providerMessageId: null,
      skipped: 'PREFERENCE_OFF',
    });
    expect(s.mails).toEqual([]);
    expect(s.preferences.allows).toHaveBeenCalledWith(
      FIRM_ID,
      { userId: USER_ID },
      'BILLING',
      'email',
    );
    expect(s.logged()).toContain('turned this off');
    expect(s.logged()).not.toContain(TO);
  });

  it('never asks for ALWAYS_SENT templates or messages without a recipient', async () => {
    const s = setup(() => Promise.resolve(false));
    await s.notify.send({
      template: 'client.signup-sms-code',
      to: '+17705550199',
      businessId: FIRM_ID,
      recipient: { userId: USER_ID },
      data: SAMPLE_DATA['client.signup-sms-code'],
    });
    await s.notify.send({ ...invoice, recipient: undefined });
    expect(s.preferences.allows).not.toHaveBeenCalled();
    expect([s.texts.length, s.mails.length]).toEqual([1, 1]);
  });

  it('a recipient id that is not a UUID is a programming error; a failed read is a failed delivery', async () => {
    const bad = setup(() => Promise.resolve(true));
    await expect(
      bad.notify.send({ ...invoice, recipient: { clientAccountId: 'nope' } }),
    ).rejects.toBeInstanceOf(NotifyTemplateError);
    const down = setup(() => Promise.reject(new Error(`connection lost for ${TO}`)));
    const error = await down.notify.send(invoice).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotifyDeliveryError);
    expect(error).toMatchObject({ reason: 'PreferencesUnavailable:Error' });
    expect(JSON.stringify([String(error), down.logged()])).not.toContain(TO);
  });

  it('says "turn off emails like this" only to someone with an account who can', async () => {
    const s = setup(() => Promise.resolve(true));
    await s.notify.send(invoice);
    await s.notify.send({ ...invoice, recipient: undefined });
    const [toAccount, toAddress] = s.mails.map((m) => JSON.stringify(m));
    expect(toAccount).toContain('turn off emails like this in your notification settings');
    expect(toAddress).not.toContain('notification settings');
  });

  it('an unknown or malformed firm is UnknownFirmError before any preference is read', async () => {
    const noFirm = new BrandingSource({
      forBusiness: () => ({
        business: { findUnique: () => Promise.resolve(null) },
        businessSettings: { findUnique: () => Promise.resolve(null) },
        businessBrandProfile: { findUnique: () => Promise.resolve(null) },
      }),
    } as never);
    for (const businessId of ["x' OR 1=1 --", FIRM_ID]) {
      const s = setup(() => Promise.resolve(false), noFirm);
      const error = await s.notify.send({ ...invoice, businessId }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnknownFirmError);
      expect(s.preferences.allows).not.toHaveBeenCalled();
    }
  });
});

describe('PreferenceSource', () => {
  const FIRM_ID = '00000000-0000-4000-8000-000000000001';
  const USER_ID = '00000000-0000-4000-8000-000000000002';

  it('the locked ACCOUNT category always goes out, without a query, on both channels', async () => {
    const forBusiness = vi.fn(() => {
      throw new Error('queried');
    });
    const source = new PreferenceSource({ forBusiness } as never);
    for (const channel of ['email', 'sms'] as const) {
      await expect(source.allows(FIRM_ID, { userId: USER_ID }, 'ACCOUNT', channel)).resolves.toBe(
        true,
      );
    }
    expect(forBusiness).not.toHaveBeenCalled();
  });

  it("always sends the email, and a client's text only with their switch on and texts not stopped", async () => {
    const CLIENT_ID = '00000000-0000-4000-8000-000000000009';
    const row = { sms: true };
    const findUnique = vi.fn(() => Promise.resolve<typeof row | null>(row));
    const findFirst = vi.fn(() => Promise.resolve<{ userId: string } | null>(null));
    const account = vi.fn(() =>
      Promise.resolve<{ userId: string; clientId: string | null } | null>({
        userId: USER_ID,
        clientId: CLIENT_ID,
      }),
    );
    const consent = vi.fn(() => Promise.resolve<{ status: string } | null>(null));
    const source = new PreferenceSource({
      forBusiness: () => ({
        notificationPreference: { findUnique },
        membership: { findFirst },
        clientAccount: { findFirst: account },
        communicationConsent: { findFirst: consent },
      }),
    } as never);
    const allows = (channel: 'email' | 'sms') =>
      source.allows(FIRM_ID, { userId: USER_ID }, 'BILLING', channel);
    // A client login (not a member): personal and service email always goes (guide 9.2).
    expect([await allows('email'), await allows('sms')]).toEqual([true, true]);
    // Texts stopped in the firm's consent records (a STOP reply): no text.
    consent.mockResolvedValue({ status: 'OPTED_OUT' });
    expect(await allows('sms')).toBe(false);
    expect(consent).toHaveBeenLastCalledWith({
      where: { businessId: FIRM_ID, clientId: CLIENT_ID, channel: 'SMS' },
      select: { status: true },
    });
    consent.mockResolvedValue({ status: 'OPTED_IN' });
    expect(await allows('sms')).toBe(true);
    // No stored choice: SMS off; no login at this firm: the defaults.
    findUnique.mockResolvedValue(null);
    expect([await allows('email'), await allows('sms')]).toEqual([true, false]);
    findUnique.mockResolvedValue(row);
    account.mockResolvedValue(null);
    expect(await allows('sms')).toBe(false);

    // An active member (staff): always the email, never a text, whatever the row says.
    findFirst.mockResolvedValue({ userId: USER_ID });
    expect([await allows('email'), await allows('sms')]).toEqual([true, false]);
    expect(findFirst).toHaveBeenLastCalledWith({
      where: { businessId: FIRM_ID, userId: USER_ID, status: 'ACTIVE' },
      select: { userId: true },
    });
  });

  it("CP-3d: announcements follow the firm's policy per channel, then the client's choice", async () => {
    const CLIENT_ID = '00000000-0000-4000-8000-000000000009';
    let row: { email: boolean; sms: boolean } | null = { email: false, sms: true };
    let policy: Record<string, unknown> | null = null;
    let member: { userId: string } | null = null;
    const source = new PreferenceSource({
      forBusiness: () => ({
        notificationPreference: { findUnique: () => Promise.resolve(row) },
        membership: { findFirst: () => Promise.resolve(member) },
        clientAccount: {
          findFirst: () => Promise.resolve({ userId: USER_ID, clientId: CLIENT_ID }),
        },
        communicationConsent: { findFirst: () => Promise.resolve(null) },
        clientPortalSettings: { findUnique: () => Promise.resolve(policy) },
      }),
    } as never);
    const allows = (channel: 'email' | 'sms') =>
      source.allows(FIRM_ID, { userId: USER_ID }, 'ANNOUNCEMENTS', channel);
    const set = (email: string, sms: string, enabled = true) => {
      policy = {
        announcementsEnabled: enabled,
        announcementsOnDashboard: true,
        announcementEmailPolicy: email,
        announcementSmsPolicy: sms,
        updatedAt: new Date(),
      };
    };
    // No settings row: the defaults (both the client's choice): their email switch is off here.
    expect([await allows('email'), await allows('sms')]).toEqual([false, true]);
    row = null;
    // Nothing stored: email on, text off.
    expect([await allows('email'), await allows('sms')]).toEqual([true, false]);
    row = { email: false, sms: true };
    set('REQUIRED', 'CLIENT_CHOICE');
    expect([await allows('email'), await allows('sms')]).toEqual([true, true]);
    set('OFF', 'OFF');
    expect([await allows('email'), await allows('sms')]).toEqual([false, false]);
    // The firm's announcements off: nothing, whatever the policy.
    set('REQUIRED', 'CLIENT_CHOICE', false);
    expect([await allows('email'), await allows('sms')]).toEqual([false, false]);
    // A member of the firm never gets announcements.
    set('REQUIRED', 'CLIENT_CHOICE');
    member = { userId: USER_ID };
    expect([await allows('email'), await allows('sms')]).toEqual([false, false]);
  });
});

describe('Notifier input and failures', () => {
  const FIRM_ID = '00000000-0000-4000-8000-000000000001';
  const RECORD_ID = '00000000-0000-4000-8000-000000000003';

  function notifierWith(withScope: () => Promise<unknown>) {
    const send = vi.fn(() => Promise.resolve());
    const database = { withScope: vi.fn(withScope) };
    return { notifier: new Notifier(database as never, { send }, {} as never), send, database };
  }

  it('a message goes one way: message.received needs audience client or staff', async () => {
    const { notifier, database } = notifierWith(() => Promise.resolve([]));
    for (const audience of [undefined, 'both'] as const) {
      await expect(
        notifier.notify({
          businessId: FIRM_ID,
          event: 'message.received',
          recordId: RECORD_ID,
          ...(audience ? { audience } : {}),
        }),
      ).rejects.toBeInstanceOf(NotificationInputError);
    }
    expect(database.withScope).not.toHaveBeenCalled();
  });

  it("CP-3d: an announcement's notice names its client; no other event may", async () => {
    const { notifier, database } = notifierWith(() => Promise.resolve([]));
    const CLIENT = '00000000-0000-4000-8000-000000000009';
    for (const clientId of [undefined, 'not-a-uuid']) {
      await expect(
        notifier.notify({
          businessId: FIRM_ID,
          event: 'announcement.published',
          recordId: RECORD_ID,
          ...(clientId ? { clientId } : {}),
        }),
      ).rejects.toBeInstanceOf(NotificationInputError);
    }
    await expect(
      notifier.notify({
        businessId: FIRM_ID,
        event: 'invoice.sent',
        recordId: RECORD_ID,
        clientId: CLIENT,
      }),
    ).rejects.toBeInstanceOf(NotificationInputError);
    expect(database.withScope).not.toHaveBeenCalled();
    expect(
      await notifier.notify({
        businessId: FIRM_ID,
        event: 'announcement.published',
        recordId: RECORD_ID,
        clientId: CLIENT,
      }),
    ).toEqual({ written: 0 });
  });

  it('only a blocked time notice takes the time that was asked for', async () => {
    const { notifier, database } = notifierWith(() => Promise.resolve([]));
    const base = { businessId: FIRM_ID, recordId: RECORD_ID } as const;
    const asked = { startsAt: new Date(0), endsAt: new Date(1), wholeFirm: false };
    await expect(notifier.notify({ ...base, event: 'invoice.sent', asked })).rejects.toBeInstanceOf(
      NotificationInputError,
    );
    expect(database.withScope).not.toHaveBeenCalled();
    expect(await notifier.notify({ ...base, event: 'blocked-time.created', asked })).toEqual({
      written: 0,
    });
  });

  it('excludeUserIds: up to 50 UUIDs, for any event; more or a non-UUID is a programming error', async () => {
    const { notifier, database } = notifierWith(() => Promise.resolve([]));
    const base = { businessId: FIRM_ID, event: 'invoice.sent', recordId: RECORD_ID } as const;
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const excludeUserIds of [ids(51), ['not-a-uuid']]) {
      await expect(notifier.notify({ ...base, excludeUserIds })).rejects.toBeInstanceOf(
        NotificationInputError,
      );
    }
    expect(database.withScope).not.toHaveBeenCalled();
    for (const excludeUserIds of [[], ids(50)]) {
      expect(await notifier.notify({ ...base, excludeUserIds })).toEqual({ written: 0 });
    }
    expect(database.withScope).toHaveBeenCalledTimes(2);
  });

  it('a database failure is { written: 0, failed: true }, logged with ids only', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { notifier, send } = notifierWith(() =>
        Promise.reject(new Error('timeout for robin@example.test')),
      );
      expect(
        await notifier.notify({ businessId: FIRM_ID, event: 'invoice.sent', recordId: RECORD_ID }),
      ).toEqual({ written: 0, failed: true });
      expect(send).not.toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('robin@');
      expect(JSON.stringify(warn.mock.calls)).toContain(RECORD_ID);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('short (titles and names in a bell item)', () => {
  it('cuts at 120 code points, never inside a surrogate pair (jsonb refuses a lone one)', () => {
    const value = `${'a'.repeat(119)}😀tail`;
    const cut = short(value)!;
    expect(Array.from(cut)).toHaveLength(120);
    expect(cut.endsWith('😀')).toBe(true);
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(short('  one\n‮two  ')).toBe('one two');
    expect(short('   ')).toBeNull();
  });
});
