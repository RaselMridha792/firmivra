import type {
  MyAppointment,
  MyDocumentRequest,
  MyIntakeListItem,
  MyInvoice,
  MyMessageThread,
  MyPayrollConfirmation,
  MyRequestPacketRow,
} from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  attentionFilter,
  attentionItems,
  attentionStatus,
  dayIn,
  daysUntil,
  localToday,
  matchesFilter,
  resolvedItems,
} from './attention';

const TODAY = '2026-12-07';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const invoice = (n: number, over: Partial<MyInvoice>): MyInvoice =>
  ({
    id: id(n),
    number: `INV-${n}`,
    title: `Invoice ${n}`,
    status: 'PENDING',
    balanceDueCents: 1000,
    dueOn: null,
    overdue: false,
    canPay: true,
    currency: 'usd',
    ...over,
  }) as MyInvoice;

const empty = {
  slug: 'test-firm-b',
  invoices: [] as MyInvoice[],
  requests: [] as MyDocumentRequest[],
  packets: [] as MyRequestPacketRow[],
  intakes: [] as MyIntakeListItem[],
  appointments: [] as MyAppointment[],
  threads: [] as MyMessageThread[],
};

describe('Needs Your Attention on the portal Home (Client Portal Review 3 R01)', () => {
  it('counts days between calendar dates', () => {
    expect(daysUntil('2026-12-08', TODAY)).toBe(1);
    expect(daysUntil('2026-12-07', TODAY)).toBe(0);
    expect(daysUntil('2026-12-01', TODAY)).toBe(-6);
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });

  it('puts overdue items first, then those due within a day, then later ones, then undated', () => {
    const items = attentionItems(
      {
        ...empty,
        invoices: [
          invoice(1, { dueOn: '2026-12-20' }),
          invoice(2, { dueOn: '2026-12-08' }),
          invoice(3, { dueOn: '2026-11-30', overdue: true }),
        ],
        threads: [{ id: id(9), subject: 'Question', unreadCount: 2 } as MyMessageThread],
        intakes: [
          {
            id: id(7),
            title: 'Payroll Services Intake Form',
            status: 'IN_PROGRESS',
            dueOn: '2026-12-07',
          } as MyIntakeListItem,
        ],
      },
      TODAY,
    );
    expect(items.map((i) => i.key)).toEqual([
      `invoice:${id(3)}`,
      `intake:${id(7)}`,
      `invoice:${id(2)}`,
      `invoice:${id(1)}`,
      `thread:${id(9)}`,
    ]);
  });

  it('opens the exact item: the invoice, the intake form, the request packet', () => {
    const items = attentionItems(
      {
        ...empty,
        invoices: [invoice(1, {})],
        intakes: [{ id: id(2), title: 'Form', status: 'SENT', dueOn: null } as MyIntakeListItem],
        packets: [
          {
            id: id(3),
            reference: 'DR-0004',
            title: 'Tax documents',
            status: 'OPEN',
            dueOn: null,
            overdue: false,
          } as MyRequestPacketRow,
        ],
      },
      TODAY,
    );
    expect(items.map((i) => i.href)).toEqual([
      `/test-firm-b/invoices/${id(1)}`,
      `/test-firm-b/requests/${id(3)}`,
      `/test-firm-b/intake/${id(2)}`,
    ]);
  });

  // Client Portal Review 3 R02: a single request and an unread conversation open that exact one.
  it('opens the exact request and the exact conversation', () => {
    const items = attentionItems(
      {
        ...empty,
        requests: [
          {
            id: id(5),
            title: 'W-2',
            status: 'REQUESTED',
            dueOn: null,
            packet: null,
          } as MyDocumentRequest,
        ],
        threads: [
          {
            id: id(6),
            subject: 'Question',
            unreadCount: 1,
            lastMessageAt: null,
          } as unknown as MyMessageThread,
        ],
      },
      TODAY,
    );
    expect(items.map((i) => i.href)).toEqual([
      `/test-firm-b/documents?request=${id(5)}`,
      `/test-firm-b/messages?thread=${id(6)}`,
    ]);
  });

  it('leaves out what needs nothing: paid, canceled and upcoming invoices, submitted forms', () => {
    const items = attentionItems(
      {
        ...empty,
        invoices: [
          invoice(1, { status: 'PAID', balanceDueCents: 0 }),
          invoice(2, { status: 'CANCELED' }),
          invoice(3, { status: 'UPCOMING' }),
        ],
        intakes: [
          { id: id(4), title: 'Form', status: 'SUBMITTED', dueOn: null } as MyIntakeListItem,
        ],
        requests: [
          {
            id: id(5),
            title: 'W-2',
            status: 'ACCEPTED',
            dueOn: null,
            packet: null,
          } as MyDocumentRequest,
        ],
      },
      TODAY,
    );
    expect(items).toEqual([]);
  });

  it('asks for an awaiting pay period this login may answer, and only that one (Payroll N3)', () => {
    const period = (n: number, over: Partial<MyPayrollConfirmation>): MyPayrollConfirmation =>
      ({
        id: id(n),
        clientName: 'Pat Client',
        periodStart: '2027-01-04',
        periodEnd: '2027-01-17',
        payDate: '2027-01-22',
        status: 'AWAITING',
        canAnswer: true,
        ...over,
      }) as MyPayrollConfirmation;
    const items = attentionItems(
      {
        ...empty,
        confirmations: [
          period(1, {}),
          period(2, { status: 'NO_CHANGES', canAnswer: false }),
          period(3, { canAnswer: false }),
        ],
      },
      TODAY,
    );
    expect(items).toEqual([
      {
        key: `payroll-period:${id(1)}`,
        title: 'Confirm your pay period',
        detail: 'Pat Client: Jan 4, 2027 to Jan 17, 2027, pay date Jan 22, 2027',
        href: '/test-firm-b/home#pay-period-confirmation',
        action: 'Answer',
        dueOn: null,
        overdue: false,
      },
    ]);
  });
});

describe('View Items (Client Portal Review 3 R01)', () => {
  it('says where each item stands: overdue, due within a day, or not due yet', () => {
    const items = attentionItems(
      {
        ...empty,
        invoices: [
          invoice(1, { dueOn: '2026-12-01', overdue: true }),
          invoice(2, { dueOn: '2026-12-08' }),
          invoice(3, { dueOn: '2026-12-20' }),
          invoice(4, { dueOn: null }),
        ],
      },
      TODAY,
    );
    expect(items.map((i) => [i.title, attentionStatus(i, TODAY)])).toEqual([
      ['Invoice INV-1', 'overdue'],
      ['Invoice INV-2', 'due-soon'],
      ['Invoice INV-3', 'open'],
      ['Invoice INV-4', 'open'],
    ]);
  });

  it('a past due date is overdue even before the firm marks it', () => {
    const [item] = attentionItems(
      { ...empty, invoices: [invoice(1, { dueOn: '2026-12-06' })] },
      TODAY,
    );
    expect(attentionStatus(item!, TODAY)).toBe('overdue');
  });

  it('defaults to All, and reads only a known filter from the address', () => {
    expect(attentionFilter(null)).toBe('all');
    expect(attentionFilter('')).toBe('all');
    expect(attentionFilter('overdue')).toBe('overdue');
    expect(attentionFilter('due-soon')).toBe('due-soon');
    expect(attentionFilter('open')).toBe('open');
    expect(attentionFilter('OVERDUE')).toBe('all');
    expect(attentionFilter('completed')).toBe('completed');
    expect(attentionFilter('needs-action')).toBe('needs-action');
    expect(attentionFilter('done')).toBe('all');
  });

  it('only a completed action clears: a paid invoice leaves, an unpaid one stays', () => {
    expect(attentionItems({ ...empty, invoices: [invoice(1, {})] }, TODAY)).toHaveLength(1);
    expect(
      attentionItems(
        { ...empty, invoices: [invoice(1, { status: 'PAID', balanceDueCents: 0 })] },
        TODAY,
      ),
    ).toEqual([]);
  });
});

// Client Portal Review 3 R16: an appointment's date is its date where the client sees it.
describe("appointment dates in the client's time zone", () => {
  // 9:30 PM in New York on Dec 14 is already Dec 15 in UTC.
  const evening = '2026-12-15T02:30:00.000Z';

  it('takes the date in the given zone, not UTC', () => {
    expect(dayIn(evening, 'America/New_York')).toBe('2026-12-14');
    expect(dayIn(evening, 'Asia/Dhaka')).toBe('2026-12-15');
  });

  it("dates an appointment to confirm on the client's day", () => {
    const items = attentionItems(
      {
        ...empty,
        timeZone: 'America/New_York',
        appointments: [
          {
            id: id(7),
            status: 'SCHEDULED',
            needsConfirmation: true,
            startsAt: evening,
            staffName: 'Sam Staff (fake)',
            type: { name: 'Consultation' },
          } as unknown as MyAppointment,
        ],
      },
      TODAY,
    );
    expect(items.map((i) => i.dueOn)).toEqual(['2026-12-14']);
  });
});

describe('View Items keeps done items under their status (Client Portal Review 3 R01)', () => {
  const sources = {
    ...empty,
    invoices: [
      invoice(1, {}),
      invoice(2, { status: 'PAID', balanceDueCents: 0 }),
      invoice(3, { status: 'CANCELED', balanceDueCents: 0 }),
    ],
    requests: [
      { id: id(4), title: 'W-2 (fake)', status: 'SUBMITTED' } as MyDocumentRequest,
      { id: id(5), title: '1099 (fake)', status: 'ACCEPTED' } as MyDocumentRequest,
      // A packet's items show as their packet.
      {
        id: id(6),
        title: 'In a packet',
        status: 'ACCEPTED',
        packet: { id: id(8) },
      } as MyDocumentRequest,
    ],
    intakes: [{ id: id(7), title: 'Annual Tax (fake)', status: 'EXPIRED' } as MyIntakeListItem],
  };

  it('lists submitted, then completed, then canceled items, each opening its own page', () => {
    const done = resolvedItems(sources);
    expect(done.map((i) => [i.key, i.resolved])).toEqual([
      [`request:${id(4)}`, 'submitted'],
      [`invoice:${id(2)}`, 'completed'],
      [`request:${id(5)}`, 'completed'],
      [`invoice:${id(3)}`, 'canceled'],
      [`intake:${id(7)}`, 'canceled'],
    ]);
    expect(done[0]?.href).toBe(`/test-firm-b/documents?request=${id(4)}`);
    // Never on Home's Needs Your Attention.
    expect(attentionItems(sources, TODAY).map((i) => i.key)).toEqual([`invoice:${id(1)}`]);
  });

  it('a standalone request the firm cancelled shows under Canceled or expired, opening it', () => {
    const cancelled = {
      ...sources,
      requests: [{ id: id(9), title: 'K-1 (fake)', status: 'CANCELLED' } as MyDocumentRequest],
    };
    const items = resolvedItems(cancelled).filter((i) => i.key === `request:${id(9)}`);
    expect(items.map((i) => [i.resolved, i.href, i.action])).toEqual([
      ['canceled', `/test-firm-b/documents?request=${id(9)}`, 'View'],
    ]);
    expect(matchesFilter(items[0]!, 'canceled', TODAY)).toBe(true);
  });

  it('a sent packet the firm cancelled shows under Canceled or expired, opening its page', () => {
    const cancelled = {
      ...sources,
      packets: [
        {
          id: id(10),
          reference: 'DR-0031',
          title: 'Fake prior-year documents',
          status: 'CANCELLED',
          view: 'CANCELLED',
        } as MyRequestPacketRow,
      ],
    };
    const items = resolvedItems(cancelled).filter((i) => i.key === `packet:${id(10)}`);
    expect(items.map((i) => [i.resolved, i.href, i.action])).toEqual([
      ['canceled', `/test-firm-b/requests/${id(10)}`, 'View'],
    ]);
    expect(matchesFilter(items[0]!, 'canceled', TODAY)).toBe(true);
    // Never on Home's Needs Your Attention.
    expect(attentionItems(cancelled, TODAY).some((i) => i.key === `packet:${id(10)}`)).toBe(false);
  });

  it('filters by action status: All, Needs action, or one status', () => {
    const all = [...attentionItems(sources, TODAY), ...resolvedItems(sources)];
    const count = (f: Parameters<typeof matchesFilter>[1]) =>
      all.filter((i) => matchesFilter(i, f, TODAY)).length;
    expect([count('all'), count('needs-action'), count('submitted')]).toEqual([6, 1, 1]);
    expect([count('completed'), count('canceled'), count('open')]).toEqual([2, 2, 1]);
    expect(attentionStatus(all[1]!, TODAY)).toBe('submitted');
  });
});
