import { Inject, Injectable } from '@nestjs/common';
import { ESIGN_OPEN_STATUSES } from '@firmivra/types';
import type { Database, TxClient } from '@firmivra/db';
import { esignFirms, withJobLock } from '../completion/prisma-completion.repository.js';
import {
  addEvents,
  addLinks,
  EsignFieldValues,
  fresh,
  inFirm,
  InjectDatabase,
  insertDraft,
  lockRequest,
  nextActivity,
  queueEmails,
  toRecipient,
  toRequest,
} from '../requests/esign-prisma.js';
import { expiryDue, reminderDue, warningDue } from './lifecycle.job.js';
import type {
  CorrectWrite,
  EsignLifecycleRepository,
  LifecycleWrite,
  LifecycleWritten,
  RemindWrite,
  Replacement,
  VoidWrite,
} from './lifecycle.repository.js';

type Change = (tx: TxClient, lastActivityAt: Date) => Promise<void>;

/**
 * Firm Sign's lifecycle in PostgreSQL (R13, r0_esign): remind, warn, expire, void, correct and
 * replace, each in one transaction in the firm's scope under the request's FOR UPDATE lock, only
 * while its lastActivityAt is still `readAt`. Recipients change before the request closes (the
 * database freezes a closed request's recipients).
 */
@Injectable()
export class PrismaLifecycleRepository implements EsignLifecycleRepository {
  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(EsignFieldValues) private readonly values: EsignFieldValues,
  ) {}

  /** The write: `change`, then lastActivityAt, the events and the emails. */
  private apply(
    businessId: string,
    id: string,
    write: LifecycleWrite,
    readAt: Date,
    change: Change,
  ): Promise<LifecycleWritten | null> {
    return inFirm(this.database, businessId, async (tx) => {
      const locked = await lockRequest(tx, id);
      if (!locked || !fresh(locked, readAt)) return null;
      const lastActivityAt = nextActivity(locked.lastActivityAt, write.at);
      await change(tx, lastActivityAt);
      const row = await tx.esignRequest.update({ where: { id }, data: { lastActivityAt } });
      await addEvents(tx, businessId, id, write.events);
      const emailIds = await queueEmails(tx, businessId, id, write.emails);
      return { request: toRequest(row), emailIds };
    });
  }

  remind(businessId: string, id: string, write: RemindWrite, readAt: Date) {
    return this.apply(businessId, id, write, readAt, async (tx) => {
      await tx.esignRecipient.updateMany({
        where: { requestId: id, id: { in: write.recipientIds } },
        data: { lastRemindedAt: write.at, reminderCount: { increment: 1 } },
      });
      await addLinks(tx, businessId, id, write.links, 'SIGN');
    });
  }

  warn(businessId: string, id: string, write: RemindWrite, readAt: Date) {
    return this.apply(businessId, id, write, readAt, async (tx) => {
      await addLinks(tx, businessId, id, write.links, 'SIGN');
      await tx.esignRequest.update({ where: { id }, data: { expiryWarnedAt: write.at } });
    });
  }

  expire(businessId: string, id: string, write: LifecycleWrite, readAt: Date) {
    return this.apply(businessId, id, write, readAt, async (tx) => {
      await tx.esignRequest.update({
        where: { id },
        data: { status: 'EXPIRED', expiredAt: write.at },
      });
    });
  }

  void(businessId: string, id: string, write: VoidWrite, readAt: Date) {
    return this.apply(businessId, id, write, readAt, (tx) => voided(tx, id, write));
  }

  async correct(businessId: string, id: string, write: CorrectWrite, readAt: Date) {
    let removedKeys: string[] = [];
    const written = await this.apply(businessId, id, write, readAt, async (tx) => {
      const { recipientId } = write;
      // token_version + 1: every earlier link of theirs stops; an open email code goes too.
      await tx.esignRecipient.update({
        where: { id: recipientId },
        data: { ...write.patch, tokenVersion: { increment: 1 } },
      });
      await tx.esignVerificationCode.deleteMany({ where: { recipientId, kind: 'EMAIL' } });
      if (write.newPerson) removedKeys = await clearSigner(tx, id, recipientId, write.at);
      if (write.link) await addLinks(tx, businessId, id, [write.link], 'SIGN');
    });
    return written && { ...written, removedKeys };
  }

  async replace(
    businessId: string,
    id: string,
    write: VoidWrite & { replacement: Replacement },
    readAt: Date,
  ) {
    const { record, parts, event } = write.replacement;
    const sealed = await this.values.seal(businessId, parts.fields);
    let created: ReturnType<typeof toRequest> | null = null;
    const written = await this.apply(businessId, id, write, readAt, async (tx) => {
      const draft = { ...record, replacesRequestId: id };
      created = await insertDraft(tx, businessId, draft, parts, sealed, event);
      await voided(tx, id, write, record.id);
    });
    return written && created ? { ...written, created } : null;
  }

  withJobLock<T>(work: () => Promise<T>): Promise<T | null> {
    return withJobLock(this.database, 'lifecycle', work);
  }

  firms(): Promise<string[]> {
    return esignFirms(this.database);
  }

  async due(businessId: string, now: Date, limit: number): Promise<string[]> {
    const rows = await this.database.forBusiness(businessId).esignRequest.findMany({
      where: { status: { in: [...ESIGN_OPEN_STATUSES] } },
      include: { recipients: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    });
    const due: string[] = [];
    for (const { recipients, ...row } of rows) {
      const q = toRequest(row);
      const rs = recipients.map(toRecipient);
      if (expiryDue(q, rs, now) || warningDue(q, now) || rs.some((r) => reminderDue(q, r, now))) {
        due.push(q.id);
        if (due.length >= limit) break;
      }
    }
    return due;
  }
}

/**
 * Removes what a recipient did before they finished, and what was counted for them (reminders,
 * wrong access codes); answers their files' store keys.
 */
async function clearSigner(tx: TxClient, requestId: string, recipientId: string, at: Date) {
  const mine = { requestId, recipientId };
  await tx.esignRecipient.update({
    where: { id: recipientId },
    data: {
      ...{ consentVersionId: null, consentedAt: null, printedName: null, viewedAt: null },
      ...{ signatureMethod: null, signatureText: null, signaturePng: null },
      ...{ initialsMethod: null, initialsText: null, initialsPng: null, adoptedAt: null },
      ...{ reminderCount: 0, lastRemindedAt: null },
    },
  });
  // Their turn starts now: the next reminder is counted from here.
  await tx.esignRecipient.updateMany({
    where: { id: recipientId, status: { in: ['SENT', 'DELIVERED', 'VIEWED'] } },
    data: { status: 'SENT', sentAt: at },
  });
  await tx.esignVerificationCode.updateMany({
    where: { recipientId, kind: 'ACCESS' },
    data: { tries: 0 },
  });
  await tx.esignField.updateMany({ where: mine, data: { valueEnc: null, filled: false } });
  const select = { s3Key: true } as const;
  const files = await tx.esignAttachment.findMany({ where: mine, select });
  const uploads = await tx.esignPendingUpload.findMany({ where: mine, select });
  await tx.esignAttachment.deleteMany({ where: mine });
  await tx.esignPendingUpload.deleteMany({ where: mine });
  return [...files, ...uploads].map((f) => f.s3Key);
}

/** VOIDED: the time, the reason (staff only) and who; with the request that replaces it. */
async function voided(tx: TxClient, id: string, write: VoidWrite, replacedBy?: string) {
  await tx.esignRequest.update({
    where: { id },
    data: {
      status: 'VOIDED',
      voidedAt: write.at,
      voidReason: write.reason,
      voidedByUserId: write.byUserId,
      ...(replacedBy && { replacedByRequestId: replacedBy }),
    },
  });
}
