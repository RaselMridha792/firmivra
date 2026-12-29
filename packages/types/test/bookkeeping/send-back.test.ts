// Bookkeeping Review 3 (Flow-N4): a report goes back only with a reason, and the preparer's note
// is its own field. Synthetic text only.
import { describe, expect, it } from 'vitest';
import {
  BookkeepingReportRow,
  BookkeepingSendBackRequest,
  UpdateBookkeepingReportRequest,
} from '../../src/index.js';

describe('BookkeepingSendBackRequest', () => {
  it('needs a reason', () => {
    for (const body of [{}, { note: '' }, { note: '   ' }, { note: null }])
      expect(BookkeepingSendBackRequest.safeParse(body).success).toBe(false);
  });
  it('keeps a trimmed reason, on several lines too', () => {
    expect(BookkeepingSendBackRequest.parse({ note: '  Move the draws.\nThen resend.  ' })).toEqual(
      {
        note: 'Move the draws.\nThen resend.',
      },
    );
  });
  it('refuses a reason over 1,000 characters', () => {
    expect(BookkeepingSendBackRequest.safeParse({ note: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('UpdateBookkeepingReportRequest', () => {
  it('takes the preparer note, and clears it with null or empty', () => {
    expect(UpdateBookkeepingReportRequest.parse({ preparerNote: ' Rent twice ' })).toEqual({
      preparerNote: 'Rent twice',
    });
    expect(UpdateBookkeepingReportRequest.parse({ preparerNote: '' })).toEqual({
      preparerNote: null,
    });
  });
  it("no longer writes the reviewer's reason", () => {
    expect(UpdateBookkeepingReportRequest.safeParse({ reviewNote: 'x' }).success).toBe(false);
  });
});

describe('BookkeepingReportRow', () => {
  it('reads a row from before Flow-N4 as not sent back, with no preparer note', () => {
    const row = {
      id: '0199c0f0-b800-7000-8000-000000000001',
      bookkeepingClientId: '0199c0f0-b100-7000-8000-000000000001',
      client: {
        id: '0199c0f0-b200-7000-8000-000000000001',
        displayName: 'Fake Client LLC',
        clientNumber: 1,
        accountType: 'BUSINESS',
      },
      periodId: null,
      reportType: 'PROFIT_LOSS',
      name: 'Profit & Loss',
      customName: null,
      periodLabel: 'December 2026',
      basis: null,
      dueOn: null,
      overdue: false,
      status: 'IN_PROGRESS',
      generatedAt: null,
      generatedBy: null,
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: null,
      deliveredAt: null,
      deliveredBy: null,
      engagementReportId: null,
    };
    expect(BookkeepingReportRow.parse(row)).toMatchObject({ preparerNote: null, sentBack: null });
  });
});
