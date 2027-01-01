import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import type { BookkeepingStatementRead, StatementReadOutcome } from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.js';
import { reachEngagement, type BookkeepingActor } from './bookkeeping.mappers.js';
import { errors, inFirm, isoDay } from './bookkeeping.shared.js';
import { effectOf, hasLedger } from './bookkeeping-reconciliation-ledger.js';
import { matchLines, parseStatement, type LedgerLine } from './statement-parse.js';
import { STATEMENT_LIMITS, readStatementText } from './statement-text.js';

/** At most this many statement lines in the answer. */
const LINES_LIMIT = 500;
/** At most this many ledger lines compared. */
const LEDGER_LIMIT = 2_000;
/** Ledger lines this many days either side of the statement can still match. */
const EDGE_DAYS = 3;
/** Reads at once in this API process: each holds a PDF in memory for up to 20 seconds. */
const MAX_ACTIVE = 3;
/** Fewer printed characters than this: a scan, not a text PDF. */
const MIN_TEXT = 40;

const busy = () =>
  new ServiceUnavailableException({
    code: 'SERVICE_UNAVAILABLE',
    message: 'Statements are being read. Try again in a moment.',
    retryAfter: 5,
  });

const shift = (day: string, days: number) =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000);

/**
 * Bookkeeping Review 3 (Flow-N12, Octavia): read the statement PDF attached to a reconciliation
 * and propose its dates, balances and lines, compared with the account's ledger. Nothing is
 * saved here: staff check the proposal, then the reconciliation's own save takes the figures
 * they choose and its lines endpoint clears the lines they choose. Text PDFs only. The
 * statement's text is never logged; the audit row has ids and counts.
 */
@Injectable()
export class BookkeepingStatementReadService {
  private readonly logger = new Logger(BookkeepingStatementReadService.name);
  private active = 0;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
  ) {}

  async read(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingStatementRead> {
    const r = await inFirm(this.database, businessId, async (tx) => {
      const row = await tx.bookkeepingReconciliation.findFirst({
        where: { businessId, id, period: { engagement: reachEngagement(actor) } },
        select: {
          id: true,
          statementStart: true,
          statementEnd: true,
          account: { select: { id: true, type: true } },
          period: { select: { engagementId: true } },
          statement: {
            select: {
              id: true,
              fileName: true,
              contentType: true,
              sizeBytes: true,
              s3Key: true,
              scanStatus: true,
              archivedAt: true,
              trashedAt: true,
            },
          },
        },
      });
      if (!row) throw errors.notFound();
      return row;
    });
    const doc = r.statement;
    if (!doc || doc.archivedAt || doc.trashedAt)
      throw errors.reconState('Attach the statement first, then read it');

    if (this.active >= MAX_ACTIVE) throw busy();
    this.active += 1;
    let answer: BookkeepingStatementRead;
    try {
      answer = await this.propose(businessId, r, doc);
    } finally {
      this.active -= 1;
    }
    await this.audit.log(
      'bookkeeping.reconciliation.statement_read',
      { type: 'bookkeeping_reconciliation', id },
      {
        documentId: doc.id,
        outcome: answer.outcome,
        pages: answer.pages,
        lines: answer.lines.length,
        matched: answer.lines.filter((l) => l.transactionId).length,
      },
    );
    return answer;
  }

  private async propose(
    businessId: string,
    r: {
      id: string;
      statementStart: Date;
      statementEnd: Date;
      account: { id: string; type: 'BANK' | 'CREDIT_CARD' | 'LOAN' | 'OTHER' };
      period: { engagementId: string };
    },
    doc: {
      id: string;
      fileName: string;
      contentType: string;
      sizeBytes: number;
      s3Key: string;
      scanStatus: string;
    },
  ): Promise<BookkeepingStatementRead> {
    const empty = (outcome: StatementReadOutcome, pages = 0): BookkeepingStatementRead => ({
      reconciliationId: r.id,
      documentId: doc.id,
      fileName: doc.fileName,
      outcome,
      pages,
      statementStart: null,
      statementEnd: null,
      beginningBalance: null,
      endingBalance: null,
      lines: [],
      linesTruncated: false,
      linesCheck: null,
      fromLedger: false,
      ledgerOnly: [],
    });
    if (doc.scanStatus !== 'CLEAN') return empty('NOT_CLEAN');
    if (doc.contentType !== 'application/pdf') return empty('NOT_PDF');
    if (doc.sizeBytes > STATEMENT_LIMITS.maxBytes) return empty('TOO_LARGE');

    let bytes: Uint8Array | null;
    try {
      bytes = await this.storage.read(doc.s3Key);
    } catch (error) {
      this.logger.warn(`Statement storage read failed: ${(error as Error).name}`);
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'File storage is busy. Try again in a moment.',
        retryAfter: 5,
      });
    }
    if (!bytes) return empty('UNREADABLE');
    if (bytes.length > STATEMENT_LIMITS.maxBytes) return empty('TOO_LARGE');
    if (!Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) return empty('NOT_PDF');

    const text = await readStatementText(bytes);
    if (text.kind === 'TOO_LARGE') return empty('TOO_LARGE', text.pages);
    if (text.kind === 'LOCKED') return empty('LOCKED');
    if (text.kind === 'UNREADABLE') return empty('UNREADABLE');
    if (text.characters < MIN_TEXT) return empty('SCANNED', text.pages);

    const parsed = parseStatement(text.lines, r.account.type, isoDay(r.statementEnd));
    const range = {
      start: parsed.statementStart?.value ?? isoDay(r.statementStart),
      end: parsed.statementEnd?.value ?? isoDay(r.statementEnd),
    };
    const { fromLedger, ledger } = await inFirm(this.database, businessId, async (tx) => {
      const engagementId = r.period.engagementId;
      if (!(await hasLedger(tx, businessId, engagementId, r.account.id)))
        return { fromLedger: false, ledger: [] as LedgerLine[] };
      const rows = await tx.bookkeepingTransaction.findMany({
        where: {
          businessId,
          engagementId,
          accountId: r.account.id,
          transactionDate: {
            gte: shift(range.start, -EDGE_DAYS),
            lte: shift(range.end, EDGE_DAYS),
          },
          status: { not: 'EXCLUDED' },
          matchedToId: null,
          OR: [{ clearedReconciliationId: null }, { clearedReconciliationId: r.id }],
        },
        select: {
          id: true,
          transactionDate: true,
          description: true,
          payee: true,
          amountCents: true,
          direction: true,
          clearedReconciliationId: true,
        },
        orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
        take: LEDGER_LIMIT,
      });
      return {
        fromLedger: true,
        ledger: rows.map((t): LedgerLine => ({
          id: t.id,
          date: isoDay(t.transactionDate),
          description: t.payee ?? t.description,
          effectCents: effectOf(r.account.type, t.direction, t.amountCents),
          cleared: t.clearedReconciliationId === r.id,
        })),
      };
    });
    const matched = fromLedger
      ? matchLines(parsed.lines, ledger, range)
      : {
          lines: parsed.lines.map((l) => ({ ...l, transactionId: null, cleared: false })),
          ledgerOnly: [],
        };
    const total = matched.lines.reduce((sum, l) => sum + l.effectCents, 0);
    const begin = parsed.beginningBalance;
    const end = parsed.endingBalance;
    return {
      ...empty('READ', text.pages),
      statementStart: parsed.statementStart,
      statementEnd: parsed.statementEnd,
      beginningBalance: begin,
      endingBalance: end,
      lines: matched.lines.slice(0, LINES_LIMIT),
      linesTruncated: matched.lines.length > LINES_LIMIT,
      linesCheck:
        begin && end
          ? {
              linesTotalCents: total,
              expectedCents: end.cents - begin.cents,
              addsUp: total === end.cents - begin.cents,
            }
          : null,
      fromLedger,
      ledgerOnly: matched.ledgerOnly.map((t) => ({
        transactionId: t.id,
        date: t.date,
        description: t.description,
        effectCents: t.effectCents,
      })),
    };
  }
}
