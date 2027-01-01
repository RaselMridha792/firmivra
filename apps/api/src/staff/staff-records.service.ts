import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma } from '@firmivra/db';
import {
  mayActOn,
  type OkResponse,
  type StaffCompensation,
  StaffCompensationInput,
  type StaffDraft,
  type StaffDraftSection,
  type StaffNote,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { FieldEncryption } from '../field-encryption/field-encryption.service.js';
import { notFound } from '../workspaces/common.js';
import type { SaveStaffDraftBody, StaffCompensationBody } from './staff-input.js';
import { draftFilesOf, StaffDraftFilesService } from './staff-draft-files.service.js';
import { StaffWriteService } from './staff-write.service.js';
import {
  assertActsOn,
  forbidden,
  lockTarget,
  mapStaffDbError,
  requireManager,
  type StaffActor,
  tiersOf,
} from './staff.common.js';
import { auditChanges } from '../audit/audit-changes.js';

type Out<S extends z.ZodType> = z.output<S>;

const draftSelect = {
  id: true,
  step: true,
  data: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { user: { select: { name: true } } } },
} satisfies Prisma.StaffDraftSelect;

type DraftPay = NonNullable<Out<typeof SaveStaffDraftBody>['compensation']>;

/**
 * Review 3, R07: where a draft's pay sits inside staff_drafts.data, sealed with the firm's own key
 * and bound to this draft (FieldEncryption). It never leaves the API under this name: the form
 * data answered to the screen has it taken out.
 */
const SEALED_PAY = 'sealedPay';
const payContext = (businessId: string, draftId: string) => ({
  businessId,
  table: 'staff_drafts',
  recordId: draftId,
  field: 'compensation',
});
const sealedOf = (data: unknown): string | null => {
  const value = (data as Record<string, unknown> | null)?.[SEALED_PAY];
  return typeof value === 'string' && value ? value : null;
};
/** Pay with something in it; a form left empty keeps nothing. */
const filledPay = (pay: DraftPay | null | undefined): DraftPay | null =>
  pay && Object.values(pay).some((v) => v !== undefined && v !== null && v !== '') ? pay : null;

const holds = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : typeof value === 'object' && value !== null
      ? Object.values(value).some((v) => v !== undefined && v !== null && v !== '')
      : false;

/** Review 3, R04: the sections a draft holds, in the order of the steps. */
export function draftSections(data: unknown): StaffDraftSection[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const sections: StaffDraftSection[] = [];
  for (const key of ['account', 'permissions', 'access', 'details'] as const)
    if (holds(d[key])) sections.push(key);
  if (sealedOf(d)) sections.push('compensation');
  return sections;
}

const toDraft = (
  d: Prisma.StaffDraftGetPayload<{ select: typeof draftSelect }>,
  files: number,
): StaffDraft => {
  const { [SEALED_PAY]: _sealed, ...form } = (d.data ?? {}) as Record<string, unknown>;
  return {
    id: d.id,
    step: d.step,
    data: form,
    saved: { sections: draftSections(d.data), files },
    createdBy: d.createdBy.user.name,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
};

/**
 * Staff Management's notes, pay and drafts (R55). Owner and Admin only (the routes' roles).
 * Pay is walled off in the database: its scope names the acting Owner or Admin, and an Admin
 * sees the pay of the roles they manage and their own, never an Owner's or another Admin's.
 * Audit rows say what changed, never a note, an amount or a draft's content.
 */
@Injectable()
export class StaffRecordsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly write: StaffWriteService,
    private readonly files: StaffDraftFilesService,
    private readonly encryption: FieldEncryption,
  ) {}

  // ---------- Notes ----------

  note(actor: StaffActor, id: string): Promise<StaffNote | null> {
    const { businessId } = actor;
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      await requireManager(tx, actor);
      const m = await tx.membership.findFirst({
        where: { businessId, id },
        select: {
          staffProfile: {
            select: {
              notes: true,
              notesUpdatedAt: true,
              notesUpdatedBy: { select: { user: { select: { name: true } } } },
            },
          },
        },
      });
      if (!m) throw notFound();
      const p = m.staffProfile;
      return p?.notes && p.notesUpdatedAt
        ? {
            text: p.notes,
            updatedAt: p.notesUpdatedAt.toISOString(),
            updatedBy: p.notesUpdatedBy?.user.name ?? null,
          }
        : null;
    });
  }

  /** Account Notes: up to 500 characters, stamped with who and when; empty clears it. */
  async setNote(actor: StaffActor, id: string, text: string): Promise<StaffNote | null> {
    const { businessId } = actor;
    try {
      await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        const by = await requireManager(tx, actor);
        const target = await lockTarget(tx, businessId, id);
        await assertActsOn(tx, actor, target, 'edit');
        const data = text
          ? { notes: text, notesUpdatedAt: new Date(), notesUpdatedById: by }
          : { notes: null, notesUpdatedAt: null, notesUpdatedById: null };
        await tx.staffProfile.upsert({
          where: { businessId_membershipId: { businessId, membershipId: id } },
          create: { businessId, membershipId: id, ...data },
          update: data,
        });
        await this.audit.logIn(
          tx,
          'staff.note_saved',
          { type: 'membership', id },
          { cleared: !text, length: text.length },
          { businessId },
        );
      });
    } catch (e) {
      throw mapStaffDbError(e);
    }
    return this.note(actor, id);
  }

  // ---------- Pay ----------

  compensation(actor: StaffActor, id: string): Promise<StaffCompensation> {
    const { businessId } = actor;
    return this.database.withScope(
      { kind: 'business', businessId, actorUserId: actor.userId },
      async (tx) => {
        await requireManager(tx, actor);
        const target = await tx.membership.findFirst({
          where: { businessId, id },
          select: { userId: true, role: true },
        });
        if (!target) throw notFound();
        // Their own pay, or that of someone they act on (SM14, mayActOn).
        if (target.userId !== actor.userId) {
          const tiers = await tiersOf(tx, actor, target);
          if (!mayActOn(tiers.actor, tiers.target, 'edit')) throw forbidden();
        }
        const pay = await tx.staffCompensation.findUnique({
          where: { businessId_membershipId: { businessId, membershipId: id } },
        });
        return {
          payType: pay?.payType ?? null,
          rateCents:
            pay?.rateCents === null || pay?.rateCents === undefined ? null : Number(pay.rateCents),
          payFrequency: pay?.payFrequency ?? null,
          commission: pay?.commission ?? null,
          payrollId: pay?.payrollId ?? null,
          updatedAt: pay?.updatedAt.toISOString() ?? null,
        };
      },
    );
  }

  async setCompensation(
    actor: StaffActor,
    id: string,
    body: Out<typeof StaffCompensationBody>,
  ): Promise<StaffCompensation> {
    const { businessId } = actor;
    try {
      await this.database.withScope(
        { kind: 'business', businessId, actorUserId: actor.userId },
        async (tx) => {
          await requireManager(tx, actor);
          const target = await lockTarget(tx, businessId, id);
          await assertActsOn(tx, actor, target, 'edit');
          const before = await tx.staffCompensation.findUnique({
            where: { businessId_membershipId: { businessId, membershipId: id } },
          });
          await this.write.writePay(tx, businessId, id, body);
          await this.audit.logIn(
            tx,
            'staff.compensation_saved',
            { type: 'membership', id },
            // Audit Log Review 2, R03: each changed field's old and new value.
            // Pay is named, never its amount (staff-write e2e).
            auditChanges(before ?? {}, body, { fields: Object.keys(body), text: 'all' }),
            { businessId },
          );
        },
      );
    } catch (e) {
      throw mapStaffDbError(e);
    }
    return this.compensation(actor, id);
  }

  // ---------- Drafts (Save as Draft: no account, no invite) ----------
  // SM17 (Staff Management Review 2, decision 3a): a draft is its creator's own. Another Owner or
  // Admin never lists, opens, saves or deletes it (404, as for another firm's).

  drafts(actor: StaffActor): Promise<StaffDraft[]> {
    const { businessId } = actor;
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const by = await requireManager(tx, actor);
      const rows = await tx.staffDraft.findMany({
        where: { businessId, createdById: by },
        select: draftSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });
      const counts = await tx.staffDraftAttachment.groupBy({
        by: ['staffDraftId'],
        where: { businessId, staffDraftId: { in: rows.map((r) => r.id) } },
        _count: { _all: true },
      });
      const filesOf = new Map(counts.map((c) => [c.staffDraftId, c._count._all]));
      // The list never carries pay (R07): only that the draft holds some.
      return rows.map((r) => toDraft(r, filesOf.get(r.id) ?? 0));
    });
  }

  draft(actor: StaffActor, draftId: string): Promise<StaffDraft> {
    const { businessId } = actor;
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const by = await requireManager(tx, actor);
      const row = await tx.staffDraft.findFirst({
        where: { businessId, id: draftId, createdById: by },
        select: draftSelect,
      });
      if (!row) throw notFound();
      // SM17: with the files kept with it.
      const attachments = await draftFilesOf(tx, businessId, draftId);
      // R07: its pay, opened only here, for its creator (an active Owner or Admin, checked above).
      const sealed = sealedOf(row.data);
      let compensation: StaffDraft['compensation'] = null;
      if (sealed) {
        try {
          const parsed = StaffCompensationInput.safeParse(
            JSON.parse(
              await this.encryption.decrypt(
                payContext(businessId, draftId),
                new Uint8Array(Buffer.from(sealed, 'base64')),
                { tx },
              ),
            ),
          );
          compensation = parsed.success ? parsed.data : null;
        } catch {
          // Pay that cannot be opened is left out; the rest of the draft still opens.
          compensation = null;
        }
      }
      return { ...toDraft(row, attachments.length), attachments, compensation };
    });
  }

  /** A new draft (`draftId` undefined) or the draft saved again. */
  async saveDraft(
    actor: StaffActor,
    body: Out<typeof SaveStaffDraftBody>,
    draftId?: string,
  ): Promise<StaffDraft> {
    const { businessId } = actor;
    try {
      return await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        const by = await requireManager(tx, actor);
        const form = body.data as Record<string, unknown>;
        let id = draftId;
        // R07: pay left out of the request keeps what the draft already holds.
        let sealed: string | null = null;
        if (id) {
          const now = await tx.staffDraft.findFirst({
            where: { businessId, id, createdById: by },
            select: { data: true },
          });
          if (!now) throw notFound();
          sealed = sealedOf(now.data);
        } else {
          id = (
            await tx.staffDraft.create({
              data: {
                businessId,
                createdById: by,
                step: body.step,
                data: form as Prisma.InputJsonValue,
              },
              select: { id: true },
            })
          ).id;
        }
        if (body.compensation !== undefined) {
          const pay = filledPay(body.compensation);
          sealed = pay
            ? Buffer.from(
                await this.encryption.encrypt(payContext(businessId, id), JSON.stringify(pay), {
                  tx,
                }),
              ).toString('base64')
            : null;
        }
        if (draftId || sealed) {
          const { count } = await tx.staffDraft.updateMany({
            where: { businessId, id, createdById: by },
            data: {
              step: body.step,
              data: {
                ...form,
                ...(sealed ? { [SEALED_PAY]: sealed } : {}),
              } as Prisma.InputJsonValue,
            },
          });
          if (count !== 1) throw notFound();
        }
        const row = await tx.staffDraft.findFirstOrThrow({
          where: { businessId, id },
          select: draftSelect,
        });
        const files = await tx.staffDraftAttachment.count({
          where: { businessId, staffDraftId: id },
        });
        const saved = toDraft(row, files);
        await this.audit.logIn(
          tx,
          draftId ? 'staff.draft_saved' : 'staff.draft_created',
          { type: 'staff_draft', id },
          // Which sections it holds, never a value: pay is named, not its amount (R07).
          { step: body.step, sections: saved.saved.sections, files },
          { businessId },
        );
        return saved;
      });
    } catch (e) {
      throw mapStaffDbError(e);
    }
  }

  async deleteDraft(actor: StaffActor, draftId: string): Promise<OkResponse> {
    const { businessId } = actor;
    // SM17: its files, read first; their stored copies go once the draft is deleted.
    const files = await this.files.filesOf(actor, draftId);
    await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const by = await requireManager(tx, actor);
      const { count } = await tx.staffDraft.deleteMany({
        where: { businessId, id: draftId, createdById: by },
      });
      if (count !== 1) throw notFound();
      await this.audit.logIn(
        tx,
        'staff.draft_deleted',
        { type: 'staff_draft', id: draftId },
        undefined,
        { businessId },
      );
    });
    await this.files.dropAll(businessId, files);
    return { ok: true };
  }
}
