import { recordTemplateUse, requireEmailTemplate } from '../templates/template-use.js';
import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type ApproveSignUpRequest,
  type ApproveSignUpResponse,
  type ClientSignUp,
  ClientSignUpDetail,
  ClientSignUpList,
  type ClientSignUpsQuery,
  ClientSignUpSettings,
  type DeclineSignUpRequest,
  type DeclineSignUpResponse,
  type KeepSignUpPendingRequest,
  type KeepSignUpPendingResponse,
  type LinkSignUpRequest,
  type OverrideSignUpMatchRequest,
  type OverrideSignUpMatchResponse,
  type RecordSignUpChecksRequest,
  type RestoreSignUpAccessRequest,
  type RestoreSignUpAccessResponse,
  SIGN_UP_CHECKS_HOURS,
  type SignUpEvent,
  type SignUpListStatus,
  type SignUpNotAMatchRequest,
  type SignUpNotAMatchResponse,
  type UpdateClientSignUpSettingsRequest,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { IDENTITY_PROVIDER, type IdentityProvider } from '../auth/identity/identity-provider.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { type CandidateRecord, existingValues } from './sign-up-compare.js';
import { CLIENT_CODE_SENDER, type ClientCodeSender } from './client-code-sender.js';
import {
  BUSINESS_COLUMNS,
  createClientFromSignUp,
  keepSignUpOptOut,
  takeChosenOffice,
  linkable,
  lockClientEmails,
  PRIMARY_LOGINS,
} from './client-records.js';
import {
  holdsBack,
  matchedOn,
  priorOutcome,
  recordOperation,
  requestHash,
  type SignUpCandidate,
  signUpCandidates,
  staleVersion,
} from './sign-up-decisions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A sign-up is in the queue once both email and phone are verified. */
/**
 * A completed sign-up: email verified, and the phone verified or (SIGNUP_PHONE_VERIFICATION=
 * optional) its legal acceptances written when it completed at the email step (sign-up.service.ts).
 */
const VERIFIED: Prisma.ClientAccountWhereInput = {
  emailVerifiedAt: { not: null },
  AND: [{ OR: [{ phoneVerifiedAt: { not: null } }, { legalAcceptances: { some: {} } }] }],
};

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const notPending = () =>
  new ConflictException({ code: 'NOT_PENDING', message: 'This sign-up was already handled' });
const notLinkable = () =>
  new ConflictException({
    code: 'CLIENT_NOT_LINKABLE',
    message: 'This client record cannot be linked to this sign-up',
  });
const duplicateEmail = () =>
  new ConflictException({
    code: 'DUPLICATE_EMAIL',
    message: 'A client of this firm already has this email. Link the sign-up to that record.',
  });
const isUniqueViolation = (e: unknown) => (e as { code?: string }).code === 'P2002';

const potentialMatch = () =>
  new ConflictException({
    code: 'POTENTIAL_MATCH',
    message: 'This sign-up may belong to a client your firm already has. It stays waiting.',
  });
const classificationRequired = () =>
  new ConflictException({
    code: 'CLASSIFICATION_REQUIRED',
    message: 'The applicant was not sure of the account type. Confirm it to approve.',
  });
const notACandidate = () =>
  new ConflictException({
    code: 'NOT_A_CANDIDATE',
    message: 'That client record is not one this sign-up may belong to',
  });
const noSuchContact = () =>
  new ConflictException({
    code: 'NO_SUCH_CONTACT',
    message: 'The client record has no such contact. Call a contact already on the record.',
  });
const checksRequired = () =>
  new ConflictException({
    code: 'CHECKS_REQUIRED',
    message: `Record the three checks for this client record first (they count for ${SIGN_UP_CHECKS_HOURS} hours)`,
  });
/** Q44 D2.13: Retry Email when the newest approval email did not fail. */
const nothingToRetry = () =>
  new ConflictException({
    code: 'NOTHING_TO_RETRY',
    message: 'The approval email is not waiting for a retry',
  });

/** What a recorded `INVITE_DELIVERY` says: which email, and whether it went out. */
function deliveryOf(result: unknown): { email: 'APPROVAL' | 'RECOVERY'; delivered: boolean } {
  const r = (result ?? {}) as { delivered?: unknown; reason?: unknown; email?: unknown };
  const recovery = r.email === 'RECOVERY' || r.reason === 'recovery_email_failed';
  return { email: recovery ? 'RECOVERY' : 'APPROVAL', delivered: r.delivered === true };
}

const noPortalLogin = () =>
  new ConflictException({
    code: 'NO_PORTAL_LOGIN',
    message: 'This client record has no portal login to restore. Link the record instead.',
  });

/** The reason a request closes with when the person's existing login gets its access back. */
const ACCESS_RESTORED = 'access restored';
/** What each check allows: all three passed, and the permission covers the action. */
const allows = (
  v: { callOutcome: string; identityResult: string; permissionScope: string | null },
  action: 'LINK' | 'RESTORE_ACCESS',
) =>
  v.callOutcome === 'REACHED' &&
  v.identityResult === 'VERIFIED' &&
  (v.permissionScope === 'BOTH' ||
    v.permissionScope === (action === 'LINK' ? 'LINK_RECORD' : 'RESTORE_ACCESS'));
const checksSince = () => new Date(Date.now() - SIGN_UP_CHECKS_HOURS * 3_600_000);

/** Each tab's requests (Octavia's Client Sign-ups, section 5). */
const VIEWS: Record<SignUpListStatus, Prisma.ClientAccountWhereInput> = {
  PENDING_APPROVAL: { status: 'PENDING_APPROVAL', ...VERIFIED },
  APPROVED: { approvedAt: { not: null } },
  DECLINED: { status: 'DECLINED' },
};
const ROW = {
  id: true,
  email: true,
  accountType: true,
  status: true,
  createdAt: true,
  approvedAt: true,
  declinedAt: true,
  declineReason: true,
  version: true,
  decidedAutomatically: true,
  classificationReview: true,
  user: { select: { name: true, phone: true } },
  client: { select: { id: true, clientNumber: true, displayName: true } },
} satisfies Prisma.ClientAccountSelect;
type Row = Prisma.ClientAccountGetPayload<{ select: typeof ROW }>;

const clientRef = (c: { id: string; clientNumber: number; displayName: string }) => ({
  clientId: c.id,
  clientNumber: `CL-${c.clientNumber}`,
  displayName: c.displayName,
});

type ApproveBody = z.output<typeof ApproveSignUpRequest>;
type DeclineBody = z.output<typeof DeclineSignUpRequest>;
type ChecksBody = z.output<typeof RecordSignUpChecksRequest>;
type CandidateBody = z.output<typeof LinkSignUpRequest | typeof RestoreSignUpAccessRequest>;
type NotAMatchBody = z.output<typeof SignUpNotAMatchRequest>;
type OverrideBody = z.output<typeof OverrideSignUpMatchRequest>;
type KeepPendingBody = z.output<typeof KeepSignUpPendingRequest>;
type SettingsBody = z.output<typeof UpdateClientSignUpSettingsRequest>;
/** A write's outcome: committed now, or the one an earlier attempt with the same key committed. */
type Once<T, F> = { replay: T } | { fresh: F };

/** Who acts: the firm (from TenantGuard) and the signed-in owner or admin. */
export interface Actor {
  businessId: string;
  userId: string;
}

/**
 * The firm's queue of portal sign-ups (client-auth.yaml, "Firm side"): list, approve, decline.
 * Owner and admins only (the controller's roles). Every change is audited and the client is told.
 */
@Injectable()
export class ClientSignUpsService {
  private readonly logger = new Logger(ClientSignUpsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(IDENTITY_PROVIDER) private readonly identity: IdentityProvider,
    @Inject(CLIENT_CODE_SENDER) private readonly sender: ClientCodeSender,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
    private readonly grants: PermissionGrantsService,
  ) {}

  /**
   * One tab of the firm's requests, newest first by default (the id breaks ties), with each
   * tab's count whatever the search and filters. A waiting request carries its match, checked
   * against the firm's records now. Audited: it returns names, emails and phones
   * (`client_sign_ups.listed`, the count only).
   */
  async list(actor: Actor, query: z.output<typeof ClientSignUpsQuery>): Promise<ClientSignUpList> {
    const firm = this.db.forBusiness(actor.businessId);
    const waiting = query.status === 'PENDING_APPROVAL';
    const matched = waiting
      ? await this.inFirm(actor.businessId, (tx) => signUpCandidates(tx))
      : [];
    const matchedIds = [...new Set(matched.filter(holdsBack).map((c) => c.accountId))];
    const days = await this.dayBounds(actor.businessId, query.from, query.to);
    const term = query.search?.trim();
    const where: Prisma.ClientAccountWhereInput = {
      AND: [
        VIEWS[query.status],
        term
          ? {
              OR: [
                { email: { contains: term, mode: 'insensitive' } },
                { user: { name: { contains: term, mode: 'insensitive' } } },
              ],
            }
          : {},
        days ? { createdAt: { gte: days.start, lt: days.end } } : {},
        waiting && query.match === 'POTENTIAL_MATCH' ? { id: { in: matchedIds } } : {},
        waiting && query.match === 'NO_MATCH' ? { id: { notIn: matchedIds } } : {},
      ],
    };
    const order = query.sort === 'oldest' ? 'asc' : 'desc';
    const [rows, total, pending, approved, declined] = await Promise.all([
      firm.clientAccount.findMany({
        where,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: ROW,
      }),
      firm.clientAccount.count({ where }),
      firm.clientAccount.count({ where: VIEWS.PENDING_APPROVAL }),
      firm.clientAccount.count({ where: VIEWS.APPROVED }),
      firm.clientAccount.count({ where: VIEWS.DECLINED }),
    ]);
    await this.audit.log(
      'client_sign_ups.listed',
      { type: 'client_account' },
      { status: query.status, count: rows.length },
    );
    const isMatched = new Set(matchedIds);
    return ClientSignUpList.parse({
      items: rows.map((r) => this.item(r, isMatched.has(r.id))),
      total,
      page: query.page,
      limit: query.limit,
      counts: { PENDING_APPROVAL: pending, APPROVED: approved, DECLINED: declined },
    });
  }

  /**
   * One request of this firm, in any tab, with its history and, while it waits, the firm's
   * records it may belong to (name, Client ID and which fields matched). 404 for any other id.
   * R23: beside them, each record's email and phone for a person who may open that record, hidden
   * in part for Staff (sign-up-compare.ts). Audited (`client_sign_up.viewed`, with the number of
   * candidates shown and how many of them showed values).
   */
  async get(
    actor: Actor,
    clientAccountId: string,
    tenant?: Extract<TenantContext, { kind: 'staff' }>,
  ): Promise<ClientSignUpDetail> {
    if (!UUID.test(clientAccountId)) throw notFound();
    const firm = this.db.forBusiness(actor.businessId);
    const row = await firm.clientAccount.findFirst({
      where: { id: clientAccountId, OR: Object.values(VIEWS) },
      select: {
        ...ROW,
        ...BUSINESS_COLUMNS,
        emailVerifiedAt: true,
        phoneVerifiedAt: true,
        approvedByUserId: true,
        declinedByUserId: true,
      },
    });
    if (!row) throw notFound();
    const waiting = row.status === 'PENDING_APPROVAL';
    const { candidates, reviews, steps, deliveries, records } = await this.inFirm(
      actor.businessId,
      async (tx) => {
        const found = waiting ? await signUpCandidates(tx, row.id) : [];
        return {
          candidates: found,
          // R23: what the comparison shows of each record (never SSN, EIN or date of birth).
          records: new Map<string, CandidateRecord>(
            (found.length
              ? await tx.client.findMany({
                  where: { businessId: actor.businessId, id: { in: found.map((c) => c.clientId) } },
                  select: {
                    id: true,
                    email: true,
                    phone: true,
                    assignedUserId: true,
                    profile: {
                      select: { responsiblePartyEmail: true, responsiblePartyPhone: true },
                    },
                  },
                })
              : []
            ).map(({ id, ...record }) => [id, record]),
          ),
          reviews: await this.reviewOf(tx, row.id, found),
          steps: await this.reviewSteps(tx, row.id),
          // Q44 D2.13: the decision's email when it failed (one row per sign-up; a retry updates it).
          deliveries: await tx.clientSignupOperation.findMany({
            where: { clientAccountId: row.id, kind: 'INVITE_DELIVERY' },
            select: { result: true, attempts: true, updatedAt: true },
            take: 1,
          }),
        };
      },
    );
    const newest = deliveries[0];
    const delivery = newest ? deliveryOf(newest.result) : null;
    const emailDelivery =
      newest && delivery
        ? {
            email: delivery.email,
            status: delivery.delivered ? ('SENT' as const) : ('FAILED' as const),
            at: newest.updatedAt.toISOString(),
            // The first send, then each retry.
            attempts: newest.attempts + 1,
          }
        : null;
    // Only the approval notice is sent again here; a failed recovery email is shown (the person
    // can use Forgot Password on the portal).
    const canRetry =
      row.status === 'ACTIVE' &&
      emailDelivery?.status === 'FAILED' &&
      emailDelivery.email === 'APPROVAL';
    const deciders = [
      row.approvedByUserId,
      row.declinedByUserId,
      ...steps.map((st) => st.actorUserId),
      ...[...reviews.values()].map((r) => r.checks?.actorUserId ?? null),
    ].filter((id): id is string => id !== null);
    const names = new Map(
      (
        await firm.membership.findMany({
          where: { businessId: actor.businessId, userId: { in: deciders } },
          select: { userId: true, user: { select: { name: true } } },
        })
      ).map((m) => [m.userId, m.user.name]),
    );
    const step = (kind: SignUpEvent['kind'], at: Date | null, by: string | null = null) =>
      at ? [{ kind, at: at.toISOString(), actorName: (by && names.get(by)) ?? null }] : [];
    const history = [
      ...step('SUBMITTED', row.createdAt),
      ...step('EMAIL_VERIFIED', row.emailVerifiedAt),
      ...step('PHONE_VERIFIED', row.phoneVerifiedAt),
      ...steps.map((st) => ({
        kind: st.kind,
        at: st.at.toISOString(),
        actorName: (st.actorUserId && names.get(st.actorUserId)) ?? null,
        note: st.note,
        evidence: st.evidence,
      })),
      ...step('APPROVED', row.approvedAt, row.approvedByUserId),
      ...step('DECLINED', row.declinedAt, row.declinedByUserId),
    ].sort((a, b) => a.at.localeCompare(b.at));
    // R23: the values follow what this person may open in Clients: their own grid change first,
    // then their custom role or role (as the roles guard reads the CLIENTS view cell).
    const viewer = {
      userId: actor.userId,
      role: tenant ? legacyFirmRole(tenant.role) : ('STAFF' as const),
      canViewClients:
        !!tenant &&
        candidates.length > 0 &&
        ((await this.grants.memberCell(actor.businessId, actor.userId, 'CLIENTS', 'VIEW')) ??
          (await this.grants.canTenant(tenant, 'CLIENTS', 'VIEW'))),
    };
    const shown = new Map(
      candidates.map((c) => [c.clientId, existingValues(viewer, c, records.get(c.clientId))]),
    );
    await this.audit.log(
      'client_sign_up.viewed',
      { type: 'client_account', id: row.id },
      {
        candidates: candidates.length,
        valuesShown: [...shown.values()].filter((v) => v !== null).length,
      },
    );
    const open = candidates.filter(holdsBack);
    // Not a Match and Override Match are for phone and (R04) business contact matches: an email
    // match on the record never (one email, one client).
    const resolvable =
      open.length > 0 && !open.some((c) => c.byEmail) && open.every((c) => c.resolution === 'OPEN');
    return ClientSignUpDetail.parse({
      ...this.item(row, open.length > 0),
      automatic: row.decidedAutomatically,
      business: row.businessName
        ? {
            name: row.businessName,
            addressLine1: row.businessAddressLine1,
            addressLine2: row.businessAddressLine2,
            city: row.businessCity,
            state: row.businessState,
            postalCode: row.businessPostalCode,
            einStatus: row.businessEinStatus,
          }
        : null,
      emailDelivery,
      allowedActions: waiting
        ? [
            ...(open.length ? [] : ['APPROVE']),
            'DECLINE',
            'KEEP_PENDING',
            ...(resolvable ? ['NOT_A_MATCH', 'OVERRIDE_MATCH', 'APPROVE_SEPARATE'] : []),
          ]
        : canRetry
          ? ['RETRY_EMAIL']
          : [],
      history,
      candidates: candidates.map((c) => {
        const review = reviews.get(c.clientId);
        const checks = review?.checks ?? null;
        const login = review?.login ?? false;
        const can = (action: 'LINK' | 'RESTORE_ACCESS') => !!checks && allows(checks, action);
        return {
          ...clientRef({
            id: c.clientId,
            clientNumber: c.clientNumber,
            displayName: c.displayName,
          }),
          matchedOn: matchedOn(c),
          resolution: c.resolution,
          hasPortalLogin: login,
          checks: checks && {
            id: checks.id,
            candidateClientId: c.clientId,
            contactRef: checks.contactRef,
            callOutcome: checks.callOutcome,
            identityResult: checks.identityResult,
            permissionScope: checks.permissionScope,
            recordedAt: checks.createdAt.toISOString(),
            expiresAt: new Date(
              checks.createdAt.getTime() + SIGN_UP_CHECKS_HOURS * 3_600_000,
            ).toISOString(),
            actorName: names.get(checks.actorUserId) ?? null,
          },
          actions: [
            ...(login && can('RESTORE_ACCESS') ? ['RESTORE_ACCESS'] : []),
            ...(!login && !review?.archived && can('LINK') ? ['LINK'] : []),
          ],
          existing: shown.get(c.clientId) ?? null,
        };
      }),
    });
  }

  /** The firm's approval mode and policy version; a firm without settings is in Manual Review. */
  async settings(actor: Actor): Promise<ClientSignUpSettings> {
    const row = await this.db.forBusiness(actor.businessId).businessSettings.findUnique({
      where: { businessId: actor.businessId },
      select: {
        clientSignupMode: true,
        clientSignupPolicyVersion: true,
        clientSignupPolicyChangedAt: true,
      },
    });
    return ClientSignUpSettings.parse({
      mode: row?.clientSignupMode ?? 'MANUAL',
      version: row?.clientSignupPolicyVersion ?? 1,
      changedAt: row?.clientSignupPolicyChangedAt?.toISOString() ?? null,
    });
  }

  /**
   * Changes the firm's approval mode (Octavia's spec, section 5): the version read must be the
   * current one (409 STALE_VERSION otherwise), the change raises it, and it applies to sign-ups
   * completed from now on; requests already waiting stay waiting. The same mode changes nothing.
   * Audited with the old and new mode and the new policy version.
   */
  async updateSettings(actor: Actor, body: SettingsBody): Promise<ClientSignUpSettings> {
    const hash = requestHash({ kind: 'POLICY_CHANGE', mode: body.mode, version: body.version });
    const correlationId = randomUUID();
    const done = await this.once<
      ClientSignUpSettings,
      { result: ClientSignUpSettings; from: string; changed: boolean }
    >(actor.businessId, body.idempotencyKey, hash, async (tx) => {
      // The firm's row, locked, so an automatic decision at the same moment waits for the change.
      const [row] = await tx.$queryRaw<
        { mode: string; version: number; changedAt: Date | null }[]
      >`SELECT client_signup_mode::text AS mode, client_signup_policy_version AS version,
          client_signup_policy_changed_at AS "changedAt"
        FROM business_settings WHERE business_id = ${actor.businessId}::uuid FOR UPDATE`;
      const current = row ?? { mode: 'MANUAL', version: 1, changedAt: null };
      if (current.version !== body.version) throw staleVersion();
      const changed = current.mode !== body.mode;
      const changedAt = changed ? new Date() : current.changedAt;
      if (changed) {
        await tx.businessSettings.upsert({
          where: { businessId: actor.businessId },
          create: {
            businessId: actor.businessId,
            clientSignupMode: body.mode,
            clientSignupPolicyVersion: current.version + 1,
            clientSignupPolicyChangedAt: changedAt,
            clientSignupPolicyChangedByUserId: actor.userId,
          },
          update: {
            clientSignupMode: body.mode,
            clientSignupPolicyVersion: { increment: 1 },
            clientSignupPolicyChangedAt: changedAt,
            clientSignupPolicyChangedByUserId: actor.userId,
          },
        });
      }
      const result = ClientSignUpSettings.parse({
        mode: body.mode,
        version: changed ? current.version + 1 : current.version,
        changedAt: changedAt?.toISOString() ?? null,
      });
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: null,
        kind: 'POLICY_CHANGE',
        idempotencyKey: body.idempotencyKey,
        hash,
        result,
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, from: current.mode, changed };
    });
    if ('replay' in done) return done.replay;
    if (done.fresh.changed) {
      await this.audit.log(
        'client_sign_up_policy.changed',
        { type: 'business_settings', id: actor.businessId },
        {
          from: done.fresh.from,
          to: body.mode,
          version: done.fresh.result.version,
          correlationId,
        },
      );
    }
    return done.fresh.result;
  }

  /**
   * Opens the portal for a pending sign-up, in one transaction: claims the sign-up at the version
   * read (only one approval or decline can; a newer version is 409 STALE_VERSION), then creates
   * the firm's client record from it or, with `clientId`, links an existing record that passes
   * `linkable` (409 CLIENT_NOT_LINKABLE otherwise, 404 if the firm has no such record). Never a
   * second client with one email: without `clientId`, a record with the sign-up's email is 409
   * DUPLICATE_EMAIL. Any refusal rolls the claim back. A retry with the same key returns the
   * committed outcome and sends nothing again. R04: a new record takes the account type the member
   * confirms, which a sign-up whose applicant wasn't sure needs (409 CLASSIFICATION_REQUIRED).
   */
  async approve(
    actor: Actor,
    clientAccountId: string,
    body: ApproveBody,
  ): Promise<ApproveSignUpResponse> {
    const { clientId, separateReason, version, idempotencyKey, message } = body;
    // An existing record keeps its own type.
    const confirmed = clientId ? undefined : body.accountType;
    const hash = requestHash({
      kind: 'APPROVE',
      clientAccountId,
      clientId: clientId ?? null,
      // R02: the reason is part of the request, so a retry with another reason is refused.
      ...(separateReason ? { separateReason } : {}),
      version,
      ...(confirmed ? { accountType: confirmed } : {}),
      ...(message ? { message } : {}),
    });
    const approvedAt = new Date();
    const correlationId = randomUUID();
    const done = await this.once<
      ApproveSignUpResponse,
      {
        result: ApproveSignUpResponse;
        account: Awaited<ReturnType<ClientSignUpsService['pendingSignUp']>>;
        policy: number;
        separated: string[];
      }
    >(actor.businessId, idempotencyKey, hash, async (tx) => {
      const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
      if (account.version !== version) throw staleVersion();
      if (account.classificationReview && !clientId && !confirmed) throw classificationRequired();
      const accountType = confirmed ?? account.accountType;
      // Clients Review 3 R02, Approve as Separate Account: the open matches must be ones Not a
      // Match may resolve (an email match never is); they are checked before anything changes.
      const separate = separateReason ? await this.separableCandidates(tx, account.id) : [];
      const policy = await this.policyVersion(tx, actor.businessId);
      const claimed = await tx.clientAccount.updateMany({
        where: { id: account.id, status: 'PENDING_APPROVAL', version },
        data: {
          status: 'ACTIVE',
          approvedAt,
          approvedByUserId: actor.userId,
          accountType,
          classificationReview: false,
          decisionPolicyVersion: policy,
          matchStatus: clientId ? 'LINKED' : 'NO_MATCH',
          matchCheckedAt: approvedAt,
          version: { increment: 1 },
        },
      });
      if (claimed.count !== 1) throw staleVersion();
      for (const c of separate) {
        await this.resolve(tx, actor, account.id, c, 'NOT_A_MATCH', separateReason ?? null);
      }
      const linkedTo = clientId
        ? await this.lockLinkable(tx, actor.businessId, clientId, account.email)
        : await this.createUnlessTaken(tx, actor.businessId, { ...account, accountType });
      await tx.clientAccount.update({
        where: { id: account.id },
        data: { clientId: linkedTo, portalRole: 'PRIMARY' },
      });
      if (clientId)
        await takeChosenOffice(tx, actor.businessId, linkedTo, account.selectedOfficeId);
      await keepSignUpOptOut(tx, actor.businessId, linkedTo, account.announcementOptOut);
      if (message) {
        await requireEmailTemplate(tx, actor.businessId, message.templateId);
        await recordTemplateUse(
          tx,
          {
            businessId: actor.businessId,
            templateId: message.templateId,
            purpose: 'MESSAGE',
            entityType: 'client_account',
            entityId: account.id,
            usedByUserId: actor.userId,
          },
          this.audit,
        );
      }
      const result: ApproveSignUpResponse = {
        clientAccountId: account.id,
        clientId: linkedTo,
        status: 'ACTIVE',
        approvedAt: approvedAt.toISOString(),
        version: version + 1,
        correlationId,
      };
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: account.id,
        kind: 'APPROVE',
        idempotencyKey,
        hash,
        // R02: the reason shows as the Not a Match step of the request's history (firm only).
        result: separateReason ? { ...result, note: separateReason } : result,
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, account, policy, separated: separate.map((c) => c.clientId) };
    });
    if ('replay' in done) return done.replay;
    const { result, account, policy, separated } = done.fresh;

    if (separated.length) {
      // R02: who (the actor), when (the entry), and which records; the reason stays in the
      // request's history, not the audit log.
      await this.audit.log(
        'client_sign_up.not_a_match',
        { type: 'client_account', id: account.id },
        {
          resolved: separated.length,
          matchedClientIds: separated,
          separateAccount: true,
          correlationId,
        },
      );
    }

    if (!clientId) {
      await this.audit.log(
        'client.created',
        { type: 'client', id: result.clientId },
        { from: 'portal_sign_up', clientAccountId: account.id },
      );
    }
    await this.audit.log(
      'client_account.approved',
      { type: 'client_account', id: account.id },
      {
        clientId: result.clientId,
        linked: clientId !== undefined,
        ...(separated.length ? { separateFrom: separated } : {}),
        ...(confirmed ? { accountType: confirmed, accountTypeWas: account.accountType } : {}),
        ...(message ? { templateId: message.templateId } : {}),
        ...(account.announcementOptOut ? { announcementsOff: true } : {}),
        policyVersion: policy,
        correlationId,
      },
    );
    const firm = await this.firm(actor.businessId);
    try {
      await this.sender.signUpApproved({
        to: account.email,
        businessId: actor.businessId,
        businessName: firm.name,
        name: account.user.name,
        signInUrl: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm.slug}/sign-in`,
        words: message,
      });
    } catch {
      // Ids only (hard rule 4). The approval stands; record the delivery failure so it can be
      // retried (INVITE_DELIVERY), instead of only logging a warning.
      this.logger.warn(`Could not send the approval notice for client account ${account.id}`);
      const correlationId = randomUUID();
      await this.inFirm(actor.businessId, async (tx) => {
        await recordOperation(tx, {
          businessId: actor.businessId,
          clientAccountId: account.id,
          kind: 'INVITE_DELIVERY',
          idempotencyKey: randomUUID(),
          hash: requestHash({ kind: 'INVITE_DELIVERY', clientAccountId: account.id }),
          result: { delivered: false, reason: 'send_failed' },
          correlationId,
          actorUserId: actor.userId,
        });
      });
    }
    return result;
  }

  /**
   * Q44 D2.13: sends the approval notice again after it failed (the newest INVITE_DELIVERY for
   * this person, which approve records when the email is refused). Each attempt is recorded as
   * INVITE_DELIVERY with its outcome and audited; a failed retry leaves Retry Email offered. The
   * same key answers as the first time and sends nothing again. 409 NOTHING_TO_RETRY otherwise.
   */
  async retryEmail(
    actor: Actor,
    clientAccountId: string,
    body: { idempotencyKey: string },
  ): Promise<ClientSignUpDetail> {
    if (!UUID.test(clientAccountId)) throw notFound();
    const key = body.idempotencyKey;
    // The person's one INVITE_DELIVERY row (the database keeps one per sign-up): a retry changes
    // only its state. Claimed as PENDING first, so two retries at once never send twice.
    const claim = await this.inFirm(actor.businessId, async (tx) => {
      const account = await tx.clientAccount.findFirst({
        where: { id: clientAccountId },
        select: { status: true, email: true, user: { select: { name: true } } },
      });
      if (!account) throw notFound();
      const row = await tx.clientSignupOperation.findFirst({
        where: { clientAccountId, kind: 'INVITE_DELIVERY' },
        select: { id: true, status: true, result: true },
      });
      const result = (row?.result ?? {}) as Record<string, unknown>;
      // The same key again answers as the first time and sends nothing.
      if (row && result['lastRetryKey'] === key) return null;
      const last = row ? deliveryOf(row.result) : null;
      // Only an approved person (ACTIVE) with a failed approval email has something to retry.
      if (
        account.status !== 'ACTIVE' ||
        !row ||
        !last ||
        last.delivered ||
        last.email !== 'APPROVAL'
      )
        throw nothingToRetry();
      const claimed = await tx.clientSignupOperation.updateMany({
        // A claim left PENDING by a crash is taken again after two minutes.
        where: {
          id: row.id,
          OR: [
            { status: { not: 'PENDING' } },
            { updatedAt: { lt: new Date(Date.now() - 120_000) } },
          ],
        },
        data: { status: 'PENDING', result: { ...result, lastRetryKey: key } },
      });
      if (claimed.count === 0) return null;
      return { id: row.id, result, email: account.email, name: account.user.name };
    });
    if (!claim) return this.get(actor, clientAccountId);

    const firm = await this.firm(actor.businessId);
    let delivered = true;
    try {
      await this.sender.signUpApproved({
        to: claim.email,
        businessId: actor.businessId,
        businessName: firm.name,
        name: claim.name,
        signInUrl: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm.slug}/sign-in`,
      });
    } catch {
      // Ids only (hard rule 4).
      this.logger.warn(`Retry of the approval notice failed for client account ${clientAccountId}`);
      delivered = false;
    }
    const correlationId = randomUUID();
    await this.inFirm(actor.businessId, (tx) =>
      tx.clientSignupOperation.update({
        where: { id: claim.id },
        data: {
          status: delivered ? 'SUCCEEDED' : 'FAILED',
          attempts: { increment: 1 },
          lastErrorCode: delivered ? null : 'send_failed',
          result: {
            ...claim.result,
            email: 'APPROVAL',
            delivered,
            reason: delivered ? null : 'send_failed',
            lastRetryKey: key,
          } as Prisma.InputJsonObject,
        },
      }),
    );
    await this.audit.log(
      'client_account.approval_email_retried',
      { type: 'client_account', id: clientAccountId },
      { delivered, correlationId },
    );
    return this.get(actor, clientAccountId);
  }

  /**
   * Declines a pending sign-up at the version read and disables its login. Our database already
   * keeps a declined client out (auth/portal-clients.ts); disabling the Cognito login also ends
   * its sessions. The applicant gets one email unless `notify` is false.
   */
  async decline(
    actor: Actor,
    clientAccountId: string,
    body: DeclineBody,
  ): Promise<DeclineSignUpResponse> {
    const { reason, notify, version, idempotencyKey } = body;
    const message = notify ? body.message : undefined;
    const hash = requestHash({
      kind: 'DECLINE',
      clientAccountId,
      reason: reason ?? null,
      notify,
      version,
      ...(message ? { message } : {}),
    });
    const declinedAt = new Date();
    const correlationId = randomUUID();
    const done = await this.once<
      DeclineSignUpResponse,
      {
        result: DeclineSignUpResponse;
        account: Awaited<ReturnType<ClientSignUpsService['pendingSignUp']>>;
      }
    >(actor.businessId, idempotencyKey, hash, async (tx) => {
      const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
      if (account.version !== version) throw staleVersion();
      const policy = await this.policyVersion(tx, actor.businessId);
      const declined = await tx.clientAccount.updateMany({
        where: { id: account.id, status: 'PENDING_APPROVAL', version },
        data: {
          status: 'DECLINED',
          declinedAt,
          declinedByUserId: actor.userId,
          declineReason: reason ?? null,
          decisionPolicyVersion: policy,
          version: { increment: 1 },
        },
      });
      if (declined.count !== 1) throw staleVersion();
      if (message) {
        await requireEmailTemplate(tx, actor.businessId, message.templateId);
        await recordTemplateUse(
          tx,
          {
            businessId: actor.businessId,
            templateId: message.templateId,
            purpose: 'MESSAGE',
            entityType: 'client_account',
            entityId: account.id,
            usedByUserId: actor.userId,
          },
          this.audit,
        );
      }
      const result: DeclineSignUpResponse = {
        clientAccountId: account.id,
        status: 'DECLINED',
        declinedAt: declinedAt.toISOString(),
        version: version + 1,
        correlationId,
        notified: notify,
      };
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: account.id,
        kind: 'DECLINE',
        idempotencyKey,
        hash,
        result,
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, account };
    });
    if ('replay' in done) return done.replay;
    const { result, account } = done.fresh;
    try {
      await this.identity.disableUser('CLIENT', account.user.cognitoSub);
    } catch {
      // Ids only (hard rule 4). The decline stands: the database refuses this client anyway.
      this.logger.warn(`Could not disable the login of declined client account ${account.id}`);
    }
    await this.audit.log(
      'client_account.declined',
      { type: 'client_account', id: account.id },
      {
        withReason: reason !== undefined,
        notified: notify,
        ...(message ? { templateId: message.templateId } : {}),
        correlationId,
      },
    );
    if (notify) {
      const firm = await this.firm(actor.businessId);
      try {
        await this.sender.signUpDeclined({
          to: account.email,
          businessId: actor.businessId,
          businessName: firm.name,
          name: account.user.name,
          words: message,
        });
      } catch {
        // Ids only (hard rule 4). The decline stands; R6's retries own delivery.
        this.logger.warn(`Could not send the decline notice for client account ${account.id}`);
      }
    }
    return result;
  }

  // ---------- Resolve Existing Account (Octavia's D2; Rasel's rules of Oct 26) ----------

  /**
   * Records the three checks for one record the waiting request may belong to: the call to a
   * contact already on that record, the identity result and the permission with its scope. They
   * count for 24 hours. Audited with the outcomes only, never the evidence. Answers the detail.
   */
  async recordChecks(
    actor: Actor,
    clientAccountId: string,
    body: ChecksBody,
  ): Promise<ClientSignUpDetail> {
    await this.inFirm(actor.businessId, async (tx) => {
      const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
      if (body.version !== undefined && account.version !== body.version) throw staleVersion();
      const candidate = await this.candidate(tx, account.id, body.candidateClientId);
      const record = await tx.client.findUniqueOrThrow({
        where: { id: candidate.clientId },
        select: { email: true, phone: true },
      });
      if (
        (body.contactRef === 'CLIENT_PHONE' && !record.phone) ||
        (body.contactRef === 'CLIENT_EMAIL' && !record.email)
      ) {
        throw noSuchContact();
      }
      await tx.clientSignupVerification.create({
        data: {
          businessId: actor.businessId,
          clientAccountId: account.id,
          candidateClientId: candidate.clientId,
          contactRef: body.contactRef,
          callOutcome: body.callOutcome,
          identityResult: body.identityResult,
          permissionScope: body.permissionScope,
          permissionRecordedAt: body.permissionScope ? new Date() : null,
          actorUserId: actor.userId,
        },
      });
    });
    await this.audit.log(
      'client_sign_up.checks_recorded',
      { type: 'client_account', id: clientAccountId },
      {
        candidateClientId: body.candidateClientId,
        contactRef: body.contactRef,
        callOutcome: body.callOutcome,
        identityResult: body.identityResult,
        permissionScope: body.permissionScope,
      },
    );
    return this.get(actor, clientAccountId);
  }

  /**
   * Link Existing Record: the login joins that record, whose Client ID and contacts stay as they
   * are, even when its email is not the sign-up's, once the three checks for it allow a link
   * (409 CHECKS_REQUIRED). The record has no primary portal login and is not archived (409
   * CLIENT_NOT_LINKABLE). Then as an approval: versioned, retry-safe, audited, the email sent.
   */
  async link(
    actor: Actor,
    clientAccountId: string,
    body: CandidateBody,
  ): Promise<ApproveSignUpResponse> {
    const { candidateClientId, version, idempotencyKey } = body;
    const hash = requestHash({
      kind: 'LINK_EXISTING',
      clientAccountId,
      candidateClientId,
      version,
    });
    const approvedAt = new Date();
    const correlationId = randomUUID();
    const done = await this.once<
      ApproveSignUpResponse,
      {
        result: ApproveSignUpResponse;
        account: Awaited<ReturnType<ClientSignUpsService['pendingSignUp']>>;
        policy: number;
      }
    >(actor.businessId, idempotencyKey, hash, async (tx) => {
      const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
      if (account.version !== version) throw staleVersion();
      const candidate = await this.checkedCandidate(tx, account.id, candidateClientId, 'LINK');
      const policy = await this.policyVersion(tx, actor.businessId);
      const claimed = await tx.clientAccount.updateMany({
        where: { id: account.id, status: 'PENDING_APPROVAL', version },
        data: {
          status: 'ACTIVE',
          approvedAt,
          approvedByUserId: actor.userId,
          decisionPolicyVersion: policy,
          matchStatus: 'LINKED',
          matchCheckedAt: approvedAt,
          version: { increment: 1 },
        },
      });
      if (claimed.count !== 1) throw staleVersion();
      await this.lockUnlinked(tx, actor.businessId, candidateClientId);
      await tx.clientAccount.update({
        where: { id: account.id },
        data: { clientId: candidateClientId, portalRole: 'PRIMARY' },
      });
      await takeChosenOffice(tx, actor.businessId, candidateClientId, account.selectedOfficeId);
      await keepSignUpOptOut(tx, actor.businessId, candidateClientId, account.announcementOptOut);
      await this.resolve(tx, actor, account.id, candidate, 'VERIFIED', null);
      const result: ApproveSignUpResponse = {
        clientAccountId: account.id,
        clientId: candidateClientId,
        status: 'ACTIVE',
        approvedAt: approvedAt.toISOString(),
        version: version + 1,
        correlationId,
      };
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: account.id,
        kind: 'LINK_EXISTING',
        idempotencyKey,
        hash,
        result,
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, account, policy };
    });
    if ('replay' in done) return done.replay;
    const { result, account, policy } = done.fresh;
    await this.audit.log(
      'client_account.approved',
      { type: 'client_account', id: account.id },
      {
        clientId: result.clientId,
        linked: true,
        checked: true,
        ...(account.announcementOptOut ? { announcementsOff: true } : {}),
        policyVersion: policy,
        correlationId,
      },
    );
    const firm = await this.firm(actor.businessId);
    try {
      await this.sender.signUpApproved({
        to: account.email,
        businessId: actor.businessId,
        businessName: firm.name,
        name: account.user.name,
        signInUrl: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm.slug}/sign-in`,
      });
    } catch {
      // Ids only (hard rule 4). The approval stands; record the delivery failure so it can be
      // retried (INVITE_DELIVERY), instead of only logging a warning.
      this.logger.warn(`Could not send the approval notice for client account ${account.id}`);
      const correlationId = randomUUID();
      await this.inFirm(actor.businessId, async (tx) => {
        await recordOperation(tx, {
          businessId: actor.businessId,
          clientAccountId: account.id,
          kind: 'INVITE_DELIVERY',
          idempotencyKey: randomUUID(),
          hash: requestHash({ kind: 'INVITE_DELIVERY', clientAccountId: account.id }),
          result: { delivered: false, reason: 'send_failed' },
          correlationId,
          actorUserId: actor.userId,
        });
      });
    }
    return result;
  }

  /**
   * Restore Access: the person already has a login on that record. Once the three checks for it
   * allow a restore (409 CHECKS_REQUIRED), the request closes as declined with the reason "access
   * restored", no client is made, and the record's own login (409 NO_PORTAL_LOGIN without one)
   * gets the portal's usual recovery email, sent to the contact on file, never the sign-up's.
   */
  async restoreAccess(
    actor: Actor,
    clientAccountId: string,
    body: CandidateBody,
  ): Promise<RestoreSignUpAccessResponse> {
    const { candidateClientId, version, idempotencyKey } = body;
    const hash = requestHash({
      kind: 'RESTORE_ACCESS',
      clientAccountId,
      candidateClientId,
      version,
    });
    const declinedAt = new Date();
    const correlationId = randomUUID();
    const done = await this.once<
      RestoreSignUpAccessResponse,
      {
        result: RestoreSignUpAccessResponse;
        account: Awaited<ReturnType<ClientSignUpsService['pendingSignUp']>>;
        existingSub: string | null;
      }
    >(actor.businessId, idempotencyKey, hash, async (tx) => {
      const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
      if (account.version !== version) throw staleVersion();
      const candidate = await this.checkedCandidate(
        tx,
        account.id,
        candidateClientId,
        'RESTORE_ACCESS',
      );
      const login = await tx.clientAccount.findFirst({
        where: { clientId: candidateClientId, portalRole: 'PRIMARY', status: 'ACTIVE' },
        select: { user: { select: { cognitoSub: true } } },
      });
      if (!login) throw noPortalLogin();
      const policy = await this.policyVersion(tx, actor.businessId);
      const closed = await tx.clientAccount.updateMany({
        where: { id: account.id, status: 'PENDING_APPROVAL', version },
        data: {
          status: 'DECLINED',
          declinedAt,
          declinedByUserId: actor.userId,
          declineReason: ACCESS_RESTORED,
          decisionPolicyVersion: policy,
          version: { increment: 1 },
        },
      });
      if (closed.count !== 1) throw staleVersion();
      await this.resolve(tx, actor, account.id, candidate, 'VERIFIED', null);
      const result: RestoreSignUpAccessResponse = {
        clientAccountId: account.id,
        status: 'DECLINED',
        declinedAt: declinedAt.toISOString(),
        clientId: candidateClientId,
        version: version + 1,
        correlationId,
      };
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: account.id,
        kind: 'RESTORE_ACCESS',
        idempotencyKey,
        hash,
        result,
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, account, existingSub: login.user.cognitoSub };
    });
    if ('replay' in done) return done.replay;
    const { result, account, existingSub } = done.fresh;
    try {
      await this.identity.disableUser('CLIENT', account.user.cognitoSub);
    } catch {
      // Ids only (hard rule 4). The request is closed; the database refuses this login anyway.
      this.logger.warn(`Could not disable the login of closed client account ${account.id}`);
    }
    try {
      await this.identity.forgotPassword('CLIENT', existingSub ?? undefined);
    } catch {
      // Ids only (hard rule 4). The person can still use Forgot Password on the portal.
      // Record the delivery failure (INVITE_DELIVERY) so it can be retried.
      this.logger.warn(`Could not send the recovery email for client ${result.clientId}`);
      const correlationId = randomUUID();
      await this.inFirm(actor.businessId, async (tx) => {
        await recordOperation(tx, {
          businessId: actor.businessId,
          clientAccountId: account.id,
          kind: 'INVITE_DELIVERY',
          idempotencyKey: randomUUID(),
          hash: requestHash({ kind: 'INVITE_DELIVERY', clientAccountId: account.id }),
          result: { delivered: false, reason: 'recovery_email_failed' },
          correlationId,
          actorUserId: actor.userId,
        });
      });
    }
    await this.audit.log(
      'client_account.access_restored',
      { type: 'client_account', id: account.id },
      { clientId: result.clientId, correlationId },
    );
    return result;
  }

  /**
   * Not a Match (Owner and Admin): the open phone matches are not this person. Each is recorded
   * with who, when and the reason, and stops holding the request back; approving checks again
   * for new matches. An email match is never resolved this way (409 DUPLICATE_EMAIL).
   */
  async notAMatch(
    actor: Actor,
    clientAccountId: string,
    body: NotAMatchBody,
  ): Promise<SignUpNotAMatchResponse> {
    const { reason, version, idempotencyKey } = body;
    const hash = requestHash({ kind: 'NOT_A_MATCH', clientAccountId, reason, version });
    const correlationId = randomUUID();
    const done = await this.once<SignUpNotAMatchResponse, SignUpNotAMatchResponse>(
      actor.businessId,
      idempotencyKey,
      hash,
      async (tx) => {
        const { account, matches } = await this.claimOpenMatches(
          tx,
          actor.businessId,
          clientAccountId,
          version,
        );
        for (const c of matches)
          await this.resolve(tx, actor, account.id, c, 'NOT_A_MATCH', reason);
        const result: SignUpNotAMatchResponse = {
          clientAccountId: account.id,
          resolved: matches.length,
          version: version + 1,
          correlationId,
        };
        await recordOperation(tx, {
          businessId: actor.businessId,
          clientAccountId: account.id,
          kind: 'NOT_A_MATCH',
          idempotencyKey,
          hash,
          result: { ...result, note: reason },
          correlationId,
          actorUserId: actor.userId,
        });
        return result;
      },
    );
    if ('replay' in done) return done.replay;
    await this.audit.log(
      'client_sign_up.not_a_match',
      { type: 'client_account', id: clientAccountId },
      { resolved: done.fresh.resolved, correlationId },
    );
    return done.fresh;
  }

  /**
   * Override Match (Owner and Admin; R04): the open phone and business contact matches don't stop
   * this sign-up from getting its own client record. Each is recorded as OVERRIDDEN with who, when,
   * the reason and what was checked; approving checks again for new matches. An email match is
   * never overridden (409 DUPLICATE_EMAIL). Audited without the member's words.
   */
  async overrideMatch(
    actor: Actor,
    clientAccountId: string,
    body: OverrideBody,
  ): Promise<OverrideSignUpMatchResponse> {
    const { reason, evidence, version, idempotencyKey } = body;
    const hash = requestHash({
      kind: 'OVERRIDE_MATCH',
      clientAccountId,
      reason,
      evidence,
      version,
    });
    const correlationId = randomUUID();
    const done = await this.once<
      OverrideSignUpMatchResponse,
      { result: OverrideSignUpMatchResponse; clientIds: string[] }
    >(actor.businessId, idempotencyKey, hash, async (tx) => {
      const { account, matches } = await this.claimOpenMatches(
        tx,
        actor.businessId,
        clientAccountId,
        version,
      );
      for (const c of matches)
        await this.resolve(tx, actor, account.id, c, 'OVERRIDDEN', reason, evidence);
      const result: OverrideSignUpMatchResponse = {
        clientAccountId: account.id,
        overridden: matches.length,
        version: version + 1,
        correlationId,
      };
      await recordOperation(tx, {
        businessId: actor.businessId,
        clientAccountId: account.id,
        kind: 'OVERRIDE_MATCH',
        idempotencyKey,
        hash,
        result: { ...result, note: reason, evidence },
        correlationId,
        actorUserId: actor.userId,
      });
      return { result, clientIds: matches.map((c) => c.clientId) };
    });
    if ('replay' in done) return done.replay;
    await this.audit.log(
      'client_sign_up.match_overridden',
      { type: 'client_account', id: clientAccountId },
      { candidateClientIds: done.fresh.clientIds, correlationId },
    );
    return done.fresh.result;
  }

  /**
   * A waiting request's open phone and business contact matches, for a member's decision on all of
   * them: the request is claimed at the version read (409 STALE_VERSION) and its version raised.
   * 409 DUPLICATE_EMAIL while an email match holds it back, 409 NOT_A_CANDIDATE with none open.
   */
  private async claimOpenMatches(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
    version: number,
  ) {
    const account = await this.pendingSignUp(tx, businessId, clientAccountId);
    if (account.version !== version) throw staleVersion();
    const open = (await signUpCandidates(tx, account.id)).filter(holdsBack);
    if (open.some((c) => c.byEmail)) throw duplicateEmail();
    const matches = open.filter((c) => c.resolution === 'OPEN');
    if (!matches.length) throw notACandidate();
    const claimed = await tx.clientAccount.updateMany({
      where: { id: account.id, status: 'PENDING_APPROVAL', version },
      data: { version: { increment: 1 } },
    });
    if (claimed.count !== 1) throw staleVersion();
    return { account, matches };
  }

  /** Keep Pending: nothing changes; the note (firm only) and who kept it are in the history. */
  async keepPending(
    actor: Actor,
    clientAccountId: string,
    body: KeepPendingBody,
  ): Promise<KeepSignUpPendingResponse> {
    const note = body.note ?? null;
    const hash = requestHash({ kind: 'KEEP_PENDING', clientAccountId, note });
    const correlationId = randomUUID();
    const done = await this.once<KeepSignUpPendingResponse, KeepSignUpPendingResponse>(
      actor.businessId,
      body.idempotencyKey,
      hash,
      async (tx) => {
        const account = await this.pendingSignUp(tx, actor.businessId, clientAccountId);
        const result: KeepSignUpPendingResponse = { clientAccountId: account.id, correlationId };
        await recordOperation(tx, {
          businessId: actor.businessId,
          clientAccountId: account.id,
          kind: 'KEEP_PENDING',
          idempotencyKey: body.idempotencyKey,
          hash,
          result: { ...result, note },
          correlationId,
          actorUserId: actor.userId,
        });
        return result;
      },
    );
    if ('replay' in done) return done.replay;
    await this.audit.log(
      'client_sign_up.kept_pending',
      { type: 'client_account', id: clientAccountId },
      { withNote: note !== null, correlationId },
    );
    return done.fresh;
  }

  /**
   * One of the request's candidates whose newest checks, recorded in the last 24 hours, allow the
   * action: 409 NOT_A_CANDIDATE for any other record, 409 CHECKS_REQUIRED otherwise.
   */
  private async checkedCandidate(
    tx: TxClient,
    clientAccountId: string,
    candidateClientId: string,
    action: 'LINK' | 'RESTORE_ACCESS',
  ): Promise<SignUpCandidate> {
    const candidate = await this.candidate(tx, clientAccountId, candidateClientId);
    const checks = await tx.clientSignupVerification.findFirst({
      where: { clientAccountId, candidateClientId, createdAt: { gt: checksSince() } },
      orderBy: { createdAt: 'desc' },
      select: { callOutcome: true, identityResult: true, permissionScope: true },
    });
    if (!checks || !allows(checks, action)) throw checksRequired();
    return candidate;
  }

  /**
   * One of the request's candidates: 404 for a record this firm does not have (another firm's is
   * out of reach), 409 NOT_A_CANDIDATE for one of its records the request may not belong to.
   */
  private async candidate(
    tx: TxClient,
    clientAccountId: string,
    candidateClientId: string,
  ): Promise<SignUpCandidate> {
    const found = (await signUpCandidates(tx, clientAccountId)).find(
      (c) => c.clientId === candidateClientId,
    );
    if (found) return found;
    const exists = await tx.client.findFirst({
      where: { id: candidateClientId },
      select: { id: true },
    });
    throw exists ? notACandidate() : notFound();
  }

  /** The record to link to, locked, with no primary portal login and not archived. */
  private async lockUnlinked(tx: TxClient, businessId: string, clientId: string): Promise<void> {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM clients WHERE id = ${clientId}::uuid AND business_id = ${businessId}::uuid
      FOR UPDATE`;
    if (locked.length !== 1) throw notFound();
    const record = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { archivedAt: true, ...PRIMARY_LOGINS },
    });
    if (record.archivedAt || record._count.accounts > 0) throw notLinkable();
  }

  /**
   * R02: the open matches Approve as Separate Account resolves: phone and business-contact ones.
   * An email match is 409 DUPLICATE_EMAIL; none open is 409 NOT_A_CANDIDATE.
   */
  private async separableCandidates(tx: TxClient, clientAccountId: string) {
    const open = (await signUpCandidates(tx, clientAccountId)).filter(holdsBack);
    if (open.some((c) => c.byEmail)) throw duplicateEmail();
    const phone = open.filter((c) => c.resolution === 'OPEN');
    if (!phone.length) throw notACandidate();
    return phone;
  }

  /** Records a member's resolution of one candidate: who, when, why and (an override) on what. */
  private async resolve(
    tx: TxClient,
    actor: Actor,
    clientAccountId: string,
    c: SignUpCandidate,
    resolution: 'NOT_A_MATCH' | 'VERIFIED' | 'OVERRIDDEN',
    rationale: string | null,
    evidence: string | null = null,
  ): Promise<void> {
    const reviewed = {
      resolution,
      reviewedByUserId: actor.userId,
      reviewedAt: new Date(),
      rationale,
      evidence,
    };
    await tx.clientSignupMatchCandidate.upsert({
      where: {
        businessId_clientAccountId_candidateClientId: {
          businessId: actor.businessId,
          clientAccountId,
          candidateClientId: c.clientId,
        },
      },
      create: {
        businessId: actor.businessId,
        clientAccountId,
        candidateClientId: c.clientId,
        matchedOn: matchedOn(c),
        ...reviewed,
      },
      update: reviewed,
    });
  }

  /**
   * For the detail: per candidate, its newest checks of the last 24 hours, whether it has an
   * active primary portal login, and whether it is archived.
   */
  private async reviewOf(tx: TxClient, clientAccountId: string, candidates: SignUpCandidate[]) {
    const ids = candidates.map((c) => c.clientId);
    const out = new Map<
      string,
      {
        checks: {
          id: string;
          contactRef: 'CLIENT_PHONE' | 'CLIENT_EMAIL' | 'CLIENT_CONTACT';
          callOutcome: 'REACHED' | 'NOT_REACHED';
          identityResult: 'VERIFIED' | 'NOT_VERIFIED';
          permissionScope: 'RESTORE_ACCESS' | 'LINK_RECORD' | 'BOTH' | null;
          createdAt: Date;
          actorUserId: string;
        } | null;
        login: boolean;
        archived: boolean;
      }
    >();
    if (!ids.length) return out;
    const [checks, logins, records] = await Promise.all([
      tx.clientSignupVerification.findMany({
        where: {
          clientAccountId,
          candidateClientId: { in: ids },
          createdAt: { gt: checksSince() },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          candidateClientId: true,
          contactRef: true,
          callOutcome: true,
          identityResult: true,
          permissionScope: true,
          createdAt: true,
          actorUserId: true,
        },
      }),
      tx.clientAccount.findMany({
        where: { clientId: { in: ids }, portalRole: 'PRIMARY', status: 'ACTIVE' },
        select: { clientId: true },
      }),
      tx.client.findMany({ where: { id: { in: ids } }, select: { id: true, archivedAt: true } }),
    ]);
    for (const id of ids) {
      out.set(id, {
        checks: checks.find((v) => v.candidateClientId === id) ?? null,
        login: logins.some((l) => l.clientId === id),
        archived: records.some((r) => r.id === id && r.archivedAt !== null),
      });
    }
    return out;
  }

  /** The review's own steps for the history: checks recorded and the members' decisions. */
  private async reviewSteps(tx: TxClient, clientAccountId: string) {
    const KIND = {
      KEEP_PENDING: 'KEPT_PENDING',
      NOT_A_MATCH: 'NOT_A_MATCH',
      OVERRIDE_MATCH: 'MATCH_OVERRIDDEN',
      LINK_EXISTING: 'LINKED',
      RESTORE_ACCESS: 'ACCESS_RESTORED',
    } as const;
    const [checks, ops] = await Promise.all([
      tx.clientSignupVerification.findMany({
        where: { clientAccountId },
        select: { createdAt: true, actorUserId: true },
      }),
      tx.clientSignupOperation.findMany({
        // R02: an approval as a separate account carries its Not a Match reason.
        where: {
          clientAccountId,
          kind: { in: [...(Object.keys(KIND) as (keyof typeof KIND)[]), 'APPROVE'] },
        },
        select: { kind: true, createdAt: true, actorUserId: true, result: true },
      }),
    ]);
    const wordsOf = (result: unknown, field: 'note' | 'evidence') => {
      const words = (result as Record<string, unknown> | null)?.[field];
      return typeof words === 'string' ? words : null;
    };
    return [
      ...checks.map((c) => ({
        kind: 'CHECKS_RECORDED' as const,
        at: c.createdAt,
        actorUserId: c.actorUserId as string | null,
        note: null as string | null,
        evidence: null as string | null,
      })),
      ...ops
        // A plain approval is the Approved step itself; one as a separate account adds its Not a
        // Match step (Clients Review 3 R02), with the reason.
        .filter((o) => o.kind !== 'APPROVE' || wordsOf(o.result, 'note') !== null)
        .map((o) => ({
          kind: o.kind === 'APPROVE' ? ('NOT_A_MATCH' as const) : KIND[o.kind as keyof typeof KIND],
          at: o.createdAt,
          actorUserId: o.actorUserId,
          note: wordsOf(o.result, 'note'),
          evidence: wordsOf(o.result, 'evidence'),
        })),
    ];
  }

  /**
   * A sign-up in this firm's queue: 404 for any other id (another firm's, or one that never
   * verified both email and phone), 409 NOT_PENDING once it was approved or declined.
   */
  private async pendingSignUp(tx: TxClient, businessId: string, clientAccountId: string) {
    if (!UUID.test(clientAccountId)) throw notFound();
    const account = await tx.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: {
        id: true,
        businessId: true,
        status: true,
        email: true,
        accountType: true,
        classificationReview: true,
        ...BUSINESS_COLUMNS,
        selectedOfficeId: true,
        announcementOptOut: true,
        version: true,
        emailVerifiedAt: true,
        phoneVerifiedAt: true,
        legalAcceptances: { select: { id: true }, take: 1 },
        user: { select: { name: true, phone: true, cognitoSub: true } },
      },
    });
    if (!account || account.businessId !== businessId) throw notFound();
    if (
      !account.emailVerifiedAt ||
      (!account.phoneVerifiedAt && account.legalAcceptances.length === 0)
    ) {
      throw notFound();
    }
    if (account.status !== 'PENDING_APPROVAL') throw notPending();
    return account;
  }

  /**
   * A new client record from the sign-up, unless one of the firm's clients already has its email
   * (409 DUPLICATE_EMAIL). R0's unique index on clients (business_id, email) (R10 step 3) closes
   * the gap between the check and the insert: its violation is the same 409.
   */
  private async createUnlessTaken(
    tx: TxClient,
    businessId: string,
    account: Awaited<ReturnType<ClientSignUpsService['pendingSignUp']>>,
  ): Promise<string> {
    // R10's per-firm email lock first, so a client created or changed at the same time waits.
    await lockClientEmails(tx, businessId);
    const taken = await tx.client.findFirst({
      where: { email: account.email },
      select: { id: true },
    });
    if (taken) throw duplicateEmail();
    // Checked again here, under the lock: a record with the same phone may be this person.
    if ((await signUpCandidates(tx, account.id)).some(holdsBack)) throw potentialMatch();
    try {
      return await createClientFromSignUp(tx, businessId, {
        name: account.user.name,
        email: account.email,
        phone: account.user.phone,
        accountType: account.accountType,
        officeId: account.selectedOfficeId,
        business: account,
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicateEmail();
      throw e;
    }
  }

  /**
   * The record to link to, locked first (SELECT ... FOR UPDATE) so two links to the same record
   * at once cannot both find it without a primary login; then the `linkable` rule.
   */
  private async lockLinkable(
    tx: TxClient,
    businessId: string,
    clientId: string,
    verifiedEmail: string,
  ): Promise<string> {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM clients WHERE id = ${clientId}::uuid AND business_id = ${businessId}::uuid
      FOR UPDATE`;
    if (locked.length !== 1) throw notFound();
    const record = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { email: true, archivedAt: true, ...PRIMARY_LOGINS },
    });
    const rule = { ...record, primaryLogins: record._count.accounts };
    if (!linkable(verifiedEmail, rule)) {
      throw notLinkable();
    }
    return clientId;
  }

  /** A row as the list shows it; `matched` only counts while the request waits. */
  private item(r: Row, matched: boolean): ClientSignUp {
    const waiting = r.status === 'PENDING_APPROVAL';
    return {
      clientAccountId: r.id,
      name: r.user.name,
      email: r.email,
      phone: r.user.phone ?? '',
      accountType: r.accountType,
      status: r.approvedAt ? 'APPROVED' : waiting ? 'PENDING_APPROVAL' : 'DECLINED',
      signedUpAt: r.createdAt.toISOString(),
      approvedAt: r.approvedAt?.toISOString() ?? null,
      declinedAt: r.declinedAt?.toISOString() ?? null,
      declineReason: r.declineReason,
      match: waiting ? (matched ? 'POTENTIAL_MATCH' : 'NO_MATCH') : null,
      client: r.approvedAt && r.client ? clientRef(r.client) : null,
      classificationReview: waiting && r.classificationReview,
      version: r.version,
    };
  }

  /** The firm's calendar days as instants: the start of `from` and the end of `to`. */
  private async dayBounds(businessId: string, from?: string, to?: string) {
    if (!from && !to) return null;
    const [row] = await this.inFirm(
      businessId,
      (tx) => tx.$queryRaw<{ start: Date | null; end: Date | null }[]>`
        WITH s AS (SELECT COALESCE(
          (SELECT timezone FROM business_settings WHERE business_id = ${businessId}::uuid),
          'America/New_York') AS tz)
        SELECT (${from ?? null}::date::timestamp AT TIME ZONE s.tz) AS start,
          ((${to ?? null}::date + 1)::timestamp AT TIME ZONE s.tz) AS "end"
        FROM s`,
    );
    return { start: row?.start ?? undefined, end: row?.end ?? undefined };
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.db.withScope({ kind: 'business', businessId }, fn);
  }

  /**
   * Runs a write once per idempotency key, in one transaction with its operation record. A retry
   * with the key and the same data returns the first outcome; two attempts at the same moment
   * find each other through the key (the loser's conflict or unique violation).
   */
  private async once<T, F>(
    businessId: string,
    key: string,
    hash: string,
    work: (tx: TxClient) => Promise<F>,
  ): Promise<Once<T, F>> {
    try {
      return await this.inFirm(businessId, async (tx): Promise<Once<T, F>> => {
        const prior = await priorOutcome<T>(tx, businessId, key, hash);
        return prior ? { replay: prior } : { fresh: await work(tx) };
      });
    } catch (e) {
      if (e instanceof ConflictException || isUniqueViolation(e)) {
        const prior = await this.inFirm(businessId, (tx) =>
          priorOutcome<T>(tx, businessId, key, hash),
        );
        if (prior) return { replay: prior };
      }
      throw e;
    }
  }

  /** The firm's sign-up policy version now (1 for a firm that never changed it). */
  private async policyVersion(tx: TxClient, businessId: string): Promise<number> {
    const row = await tx.businessSettings.findUnique({
      where: { businessId },
      select: { clientSignupPolicyVersion: true },
    });
    return row?.clientSignupPolicyVersion ?? 1;
  }

  private firm(businessId: string) {
    return this.db.forBusiness(businessId).business.findUniqueOrThrow({
      where: { id: businessId },
      select: { name: true, slug: true },
    });
  }
}
