import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  COUNTED_UPLOAD_STATUSES,
  INTAKE_LINK_ERRORS,
  type IntakeAgreementBlock,
  type IntakeAnswersInput,
  IntakeFormKey,
  type IntakeSignatureInput,
  type IntakeUpload,
  type LegalAcceptanceInput,
  LinkIntake,
  type SavedIntakeStep,
} from '@firmivra/types';
import type { z } from 'zod';
import { AgreementsService, currentAgreements } from '../agreements/agreements.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PortalInfoService } from '../client-auth/portal-info.controller.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { FieldEncryption } from '../field-encryption/field-encryption.service.js';
import { intakeUpload, LEAD_FILE_FIELDS } from '../begin-online/begin-online.service.js';
import { hashToken } from '../begin-online/drafts.js';
import { ticketKeys } from '../begin-online/upload-tickets.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.js';
import {
  portalSignatureRequired,
  requireFirmWideAgreement,
  serviceAgreementOff,
  signatureInvalid,
  signatureMissing,
} from '../intake/intake-agreement.js';
import { intakeFileSizeMb } from '../intake/intake-file-size.js';
import {
  consentEvidence,
  consentRequiredError,
  intakeCompletion,
  intakeConsentRequired,
  submittedNoticeExcludes,
} from '../intake/intake-completion.js';
import { readDefinition, showsProgressBar } from '../intake/intake-forms.js';
import { maskStoredNumbers } from '../intake/intake-numbers.js';
import type { IntakeSigner } from '../intake/intake-signing.js';
import { intakeLocked, OPEN_STATUSES, requireOpen, saveIntakeStep } from '../intake/intake-step.js';
import {
  IntakesService,
  type PortalClient,
  toIntakeUpload,
  uploadSelect,
} from '../intake/intakes.service.js';
import { LIVE_DOCUMENT } from '../storage/document-records.js';
import { lockVersion, prepareSubmit, type SlotFile } from '../intake/intake-submit.js';
import {
  sendClientConfirmation,
  sendSubmittedNotice,
} from '../intake-workspace/submitted-notice.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { IntakeAutomations } from '../intake-workspace/intake-automations.js';
import { IntakeLinkCookies, type LinkClaim } from './intake-link-cookies.js';
import { CLIENT_LINK_STATUSES, clientLinkLogin, LEAD_LINK_CLOSED } from './client-link.js';

export const linkInvalid = () =>
  new GoneException({ code: 'LINK_INVALID', message: INTAKE_LINK_ERRORS.LINK_INVALID });
const CHANGED = 'INTAKE_CHANGED';
const changed = () =>
  new ConflictException({
    code: CHANGED,
    message: 'Your form changed in another window. Please review it and send it again.',
  });
/** How often a submit starts again when a save landed while it checked the form. */
const SUBMIT_ATTEMPTS = 3;
/** Appointments Review 4 (R10): a client accepted the Terms and Privacy at sign-up. */
const clientLegalRefused = () =>
  new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: "A client's form takes no Terms and Privacy acceptance",
  });
/** R2-19b/21: a client's form is never signed through the link (400 with a signature, 409 when it needs one). */
const signInToSign = (status: HttpStatus.BAD_REQUEST | HttpStatus.CONFLICT) =>
  new HttpException(
    { code: 'SIGN_IN_TO_SIGN', message: 'Sign in to your client portal to sign this form.' },
    status,
  );
/** The signer a client link's submit passes: it never signs, so this is never asked to. */
const NO_LINK_SIGNING: IntakeSigner = {
  sign: () => Promise.reject(signInToSign(HttpStatus.CONFLICT)),
  // A client accepted the Terms and Privacy at sign-up (only a lead's submit asks this).
  acceptLegal: () => Promise.reject(clientLegalRefused()),
};
const answersOf = (v: unknown) => (v ?? {}) as Record<string, unknown>;
const iso = (d: Date) => d.toISOString();
/** "Pat" from "Pat Doe": a client's link greets the login by first name ("there" without one). */
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || 'there';

const linkSelect = {
  id: true,
  leadId: true,
  engagementId: true,
  status: true,
  dueOn: true,
  correctionNote: true,
  correctionRequestedAt: true,
  accessTokenExpiresAt: true,
  sentAt: true,
  // Intake Review 2 23-g: the Submission ID on the done screen.
  referenceNumber: true,
  form: {
    select: {
      version: true,
      title: true,
      definition: true,
      serviceId: true,
      service: { select: { kind: true } },
    },
  },
  lead: { select: { firstName: true, email: true, taxYear: true } },
  // R2-19b/21: a client's emailed request (no lead): its engagement and client.
  engagement: {
    select: {
      id: true,
      clientId: true,
      taxYear: true,
      status: true,
      client: { select: { displayName: true } },
    },
  },
  submissions: {
    orderBy: { version: 'desc' },
    take: 2,
    select: {
      id: true,
      version: true,
      answers: true,
      savedSteps: true,
      submittedAt: true,
      signerName: true,
      signedAt: true,
    },
  },
} satisfies Prisma.IntakeSelect;
type LinkIntakeRow = Prisma.IntakeGetPayload<{ select: typeof linkSelect }>;
/** The client's PRIMARY portal login a client link acts as (the email went to it). */
export interface LinkLogin {
  userId: string;
  clientAccountId: string;
  name: string | null;
}
/** The intake behind a live link, and for a client's link the login it acts as (null: a lead). */
export type LinkRow = LinkIntakeRow & { login: LinkLogin | null };
export type LinkFirm = { id: string; slug: string };
type Firm = LinkFirm;

/** The lead's files through this intake's link (item n), oldest first. */
export const linkFiles = (tx: TxClient, businessId: string, intakeId: string) =>
  tx.leadUpload.findMany({
    where: { businessId, intakeId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: LEAD_FILE_FIELDS,
  });

/** A client's files in the intake's upload slots (R2-19b/21), as the portal shows them. */
export const clientFiles = (tx: TxClient, businessId: string, intakeId: string) =>
  tx.document.findMany({
    // CP-PT-03: never a file the firm trashed, archived or replaced.
    where: { businessId, intakeId, ...LIVE_DOCUMENT },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: uploadSelect,
  });

/** The files in the link's form: a lead's link files, or the client's intake documents. */
export async function linkUploads(
  tx: TxClient,
  businessId: string,
  row: { id: string; leadId: string | null },
): Promise<IntakeUpload[]> {
  return row.leadId
    ? (await linkFiles(tx, businessId, row.id)).map(intakeUpload)
    : (await clientFiles(tx, businessId, row.id)).map(toIntakeUpload);
}

/**
 * A lead's secure intake link (Intake Forms Review Two, INTAKE-ACCESS-01; contract:
 * packages/types/src/intake/link.ts). The firm emails the lead `{PORTAL_BASE_URL}/{slug}/form
 * #token=...` (IntakeSendService); only the token's SHA-256 is kept, with its expiry, on the
 * intake. The page posts the token once for a sealed HttpOnly cookie (IntakeLinkCookies: firm,
 * intake and token hash), and every other route reads the intake from that cookie, checked again
 * against the intake each time: a link that is unknown, replaced (a resend or a reminder), past its
 * expiry, or on a form that was archived or expired answers 410 LINK_INVALID, the same answer for
 * each. The lead fills, saves and signs the one form, and adds files to its upload fields
 * (LinkUploadsService, Leads item n: lead_uploads rows naming this intake).
 * Intake Forms Review 3, R2-19b/21: a client's request emailed with its link (issueClientLink)
 * opens the same way, for that one intake of that one client: never once completed, while the
 * client is not archived, its portal not locked and it has an ACTIVE PRIMARY login (the email's
 * recipient, whom the link acts as: the portal's own submit signs as it). Its files go into the
 * client's documents in that intake; it never opens a portal session or any other record.
 * Audit rows hold ids and step keys only: never answers, names, emails or tokens.
 */
@Injectable()
export class IntakeLinkService {
  private readonly logger = new Logger(IntakeLinkService.name);
  private readonly secure: boolean;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly portal: PortalInfoService,
    private readonly fe: FieldEncryption,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    private readonly agreementsService: AgreementsService,
    private readonly cookies: IntakeLinkCookies,
    private readonly automations: IntakeAutomations,
    private readonly intakes: IntakesService,
  ) {
    this.secure = env.NODE_ENV === 'production';
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /**
   * The intake behind a live link: by the token's hash (and, from a cookie, its id). A lead's
   * form while the lead is not archived; a client's (R2-19b/21) only while the client can still
   * act on it (CLIENT_LINK_STATUSES), the client not archived, with the one login the link is for
   * and acts as (clientLinkLogin: never while the portal is locked).
   */
  private async find(
    tx: TxClient,
    businessId: string,
    where: { tokenHash: string; intakeId?: string },
  ): Promise<LinkRow> {
    const row = await tx.intake.findFirst({
      where: {
        businessId,
        ...(where.intakeId ? { id: where.intakeId } : {}),
        accessTokenHash: where.tokenHash,
        accessTokenExpiresAt: { gt: new Date() },
        OR: [
          {
            leadId: { not: null },
            status: { notIn: [...LEAD_LINK_CLOSED] },
            lead: { archivedAt: null },
          },
          {
            leadId: null,
            status: { in: [...CLIENT_LINK_STATUSES] },
            engagement: { client: { archivedAt: null } },
          },
        ],
      },
      select: linkSelect,
    });
    if (!row?.accessTokenExpiresAt) throw linkInvalid();
    if (row.leadId) {
      if (!row.lead) throw linkInvalid();
      return { ...row, login: null };
    }
    const clientId = row.engagement?.clientId;
    if (!clientId) throw linkInvalid();
    const login = await clientLinkLogin(tx, businessId, clientId);
    if (!login) throw linkInvalid();
    return { ...row, login: { userId: login.userId, clientAccountId: login.id, name: login.name } };
  }

  /** The live intake behind this browser's cookie, read in the caller's transaction. */
  rowIn(tx: TxClient, firm: Firm, claim: LinkClaim): Promise<LinkRow> {
    return this.find(tx, firm.id, { tokenHash: claim.tokenHash, intakeId: claim.intakeId });
  }

  /** This browser's link at the firm, from its cookie; 410 LINK_INVALID without a live one. */
  async claim(slug: string, req: Request): Promise<{ firm: Firm; claim: LinkClaim }> {
    const firm = await this.portal.activeFirm(slug);
    const claim = await this.cookies.read(req, firm);
    if (!claim) throw linkInvalid();
    return { firm, claim };
  }

  private current(firm: Firm, claim: LinkClaim): Promise<LinkRow> {
    return this.inFirm(firm.id, (tx) =>
      this.find(tx, firm.id, { tokenHash: claim.tokenHash, intakeId: claim.intakeId }),
    );
  }

  /**
   * R2-19b/21: whether a client's form needs a signature (as the portal decides it). The link
   * never signs: such a form is signed and submitted in the client portal.
   */
  private signsInPortal(tx: TxClient, businessId: string, row: LinkRow): Promise<boolean> {
    if (row.leadId) return Promise.resolve(false);
    return currentAgreements(tx, row.form.serviceId).then((current) =>
      portalSignatureRequired(
        tx,
        businessId,
        current.ready,
        row.form.definition,
        row.form.serviceId,
      ),
    );
  }

  /**
   * The form as the lead (or client) sees it, parsed before it leaves (a full SSN or EIN fails
   * closed). `sealed`: a client's form just submitted through the link, whose link has ended:
   * its status and the firm's message only, never its answers or files.
   */
  private async view(
    tx: TxClient,
    businessId: string,
    row: LinkRow,
    sealed?: { expiresAt: Date },
  ): Promise<LinkIntake> {
    const definition = readDefinition(row.form, row.form.service.kind);
    const current = row.submissions[0];
    const signed = row.submissions.find((s) => s.submittedAt);
    const saved = new Set(sealed ? [] : (current?.savedSteps ?? []));
    return LinkIntake.parse({
      id: row.id,
      recipient: row.leadId ? 'LEAD' : 'CLIENT',
      signInToSign: !sealed && (await this.signsInPortal(tx, businessId, row)),
      form: IntakeFormKey.parse(row.form.service.kind),
      title: row.form.title,
      firstName:
        row.lead?.firstName ?? firstName(row.login?.name ?? row.engagement?.client.displayName),
      status: row.status,
      version: current?.version ?? 1,
      correction:
        row.correctionNote !== null && row.correctionRequestedAt !== null
          ? { note: row.correctionNote, requestedAt: iso(row.correctionRequestedAt) }
          : null,
      dueOn: row.dueOn?.toISOString().slice(0, 10) ?? null,
      expiresAt: iso(sealed?.expiresAt ?? row.accessTokenExpiresAt!),
      definition,
      taxYear: row.lead?.taxYear ?? row.engagement?.taxYear ?? new Date().getUTCFullYear(),
      answers: sealed ? {} : await maskStoredNumbers(definition, answersOf(current?.answers)),
      uploads: sealed ? [] : await linkUploads(tx, businessId, row),
      maxFileSizeMb: await intakeFileSizeMb(tx, businessId),
      savedSteps: definition.steps.map((s) => s.key).filter((k) => saved.has(k)),
      signature:
        !sealed && signed?.signerName && signed.signedAt
          ? { printedName: signed.signerName, signedAt: iso(signed.signedAt) }
          : null,
      canEdit: OPEN_STATUSES.includes(row.status),
      consentRequired: await intakeConsentRequired(tx, businessId),
      completion: await intakeCompletion(tx, businessId, row.form.definition, row.referenceNumber),
      // Intake Review 2 23-h: the form's Show progress bar.
      showProgressBar: showsProgressBar(row.form.definition),
    });
  }

  /** POST .../intake-link/open: the link's token for this browser's cookie, and the form. */
  async open(slug: string, token: string, res: Response): Promise<LinkIntake> {
    const firm = await this.portal.activeFirm(slug);
    const tokenHash = hashToken(token);
    const { intake, expiresAt } = await this.inFirm(firm.id, async (tx) => {
      const row = await this.find(tx, firm.id, { tokenHash });
      return { intake: await this.view(tx, firm.id, row), expiresAt: row.accessTokenExpiresAt! };
    });
    await this.cookies.write(res, firm, { intakeId: intake.id, tokenHash }, expiresAt, this.secure);
    await this.audit.log(
      'intake.link_opened',
      { type: 'intake', id: intake.id },
      {},
      { businessId: firm.id },
    );
    return intake;
  }

  /** GET .../intake-link. */
  async get(slug: string, req: Request): Promise<LinkIntake> {
    const { firm, claim } = await this.claim(slug, req);
    const intake = await this.inFirm(firm.id, async (tx) =>
      this.view(
        tx,
        firm.id,
        await this.find(tx, firm.id, { tokenHash: claim.tokenHash, intakeId: claim.intakeId }),
      ),
    );
    await this.audit.log(
      'intake.viewed',
      { type: 'intake', id: intake.id },
      { via: 'link' },
      { businessId: firm.id },
    );
    return intake;
  }

  /**
   * GET .../intake-link/agreements: what the lead signs on the review step (with the firm's Terms
   * and Privacy); for a client's link, the portal's own block (signed only when an agreement
   * applies; the client accepted Terms and Privacy at sign-up).
   */
  async agreements(slug: string, req: Request): Promise<IntakeAgreementBlock> {
    const { firm, claim } = await this.claim(slug, req);
    const row = await this.current(firm, claim);
    return row.login
      ? this.agreementsService.myIntakeBlock(firm.id, row.login.clientAccountId, row.id)
      : this.agreementsService.linkIntakeBlock(firm.id, row.id);
  }

  /**
   * PUT .../intake-link/steps/{step}: autosave of the open version (saveIntakeStep). 410
   * LINK_INVALID, 409 INTAKE_LOCKED once sent, 400 VALIDATION_FAILED.
   */
  async saveStep(
    slug: string,
    req: Request,
    stepKey: string,
    answers: IntakeAnswersInput,
  ): Promise<SavedIntakeStep> {
    const { firm, claim } = await this.claim(slug, req);
    const row = await this.current(firm, claim);
    return this.saveOn(firm, row, stepKey, answers);
  }

  private async saveOn(
    firm: Firm,
    row: LinkRow,
    stepKey: string,
    answers: IntakeAnswersInput,
  ): Promise<SavedIntakeStep> {
    requireOpen(row.status);
    const draft = row.submissions[0];
    if (!draft || draft.submittedAt) throw intakeLocked();
    const definition = readDefinition(row.form, row.form.service.kind);
    const savedAt = await saveIntakeStep(
      { database: this.database, fe: this.fe },
      firm.id,
      row.id,
      definition,
      draft,
      stepKey,
      answers,
    );
    await this.audit.log(
      'intake.step_saved',
      { type: 'intake', id: row.id },
      { step: stepKey, version: draft.version, via: 'link' },
      { businessId: firm.id },
    );
    return { step: stepKey, savedAt: iso(savedAt) };
  }

  /**
   * POST .../intake-link/submit: the lead signs and sends the open version, as the portal's
   * submit does (IntakesService.submit): the review step's answers saved first, the whole form
   * checked, then in one transaction holding the intake row FOR NO KEY UPDATE the agreements signed
   * by the lead (R14's sign(): the firm's Terms and Privacy acceptance when it published both) and
   * the version locked, the intake SUBMITTED. 409 NO_INTAKE_AGREEMENT while the firm has no
   * firm-wide agreement; a save that lands meanwhile starts it again (409 INTAKE_CHANGED after
   * SUBMIT_ATTEMPTS). After commit: the firm's bell and the I7 notice, as for a client. A lead's
   * submit without a signature is 400 VALIDATION_FAILED before anything is saved, unless the
   * service's agreement is turned off (Appointments Review 4, R10: then it is sent unsigned, with
   * no agreement and no Terms and Privacy acceptance). A client's
   * (R2-19b/21) is never signed: with a signature 400 SIGN_IN_TO_SIGN, for a form that needs one
   * 409 SIGN_IN_TO_SIGN (the page sends the client to the portal to sign).
   */
  async submit(
    slug: string,
    req: Request,
    body: {
      answers?: IntakeAnswersInput;
      signature?: z.output<typeof IntakeSignatureInput>;
      acceptLegal?: LegalAcceptanceInput | null;
      consent?: true;
    },
    signer: IntakeSigner,
    source: { ip: string | null; userAgent: string | null },
  ): Promise<LinkIntake> {
    const { firm, claim } = await this.claim(slug, req);
    const first = await this.current(firm, claim);
    requireOpen(first.status);
    // Checked before anything is saved. A lead's link always signs (the request needs a
    // signature) unless the service's agreement is turned off (Appointments Review 4, R10); a
    // client's never does (R2-19b/21): a form that needs one is signed in the portal.
    if (
      !first.login &&
      !body.signature &&
      !(await this.inFirm(firm.id, (tx) => serviceAgreementOff(tx, first.form.serviceId)))
    ) {
      throw signatureInvalid();
    }
    if (first.login && body.signature) throw signInToSign(HttpStatus.BAD_REQUEST);
    if (first.login && body.acceptLegal) throw clientLegalRefused();
    if (
      first.login &&
      (await this.inFirm(firm.id, (tx) => this.signsInPortal(tx, firm.id, first)))
    ) {
      throw signInToSign(HttpStatus.CONFLICT);
    }
    if (body.answers) {
      const definition = readDefinition(first.form, first.form.service.kind);
      await this.saveOn(firm, first, definition.steps.at(-1)!.key, body.answers);
    }
    if (first.login) return this.submitClient(firm, claim, first, first.login, body, source);
    // Review Two row 21: the firm's consent checkbox, when it asks for one (answers stay saved).
    if (!body.consent && (await this.inFirm(firm.id, (tx) => intakeConsentRequired(tx, firm.id)))) {
      throw consentRequiredError();
    }
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.submitOnce(firm, claim, body, signer, source);
      } catch (error) {
        const again =
          error instanceof HttpException &&
          (error.getResponse() as { code?: string }).code === CHANGED;
        if (!again || attempt >= SUBMIT_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * R2-19b/21: a client's link submits a form that needs no signature as the portal does
   * (IntakesService.submit, run as the client's login the link is for: its files in hidden slots
   * taken out, its return, notices and automations), with the link checked again inside that
   * submit's locked transaction (`via: link` in the audit). The review step's answers were saved
   * through the link first. The submit ends the link: the answer is the sealed view.
   */
  private async submitClient(
    firm: Firm,
    claim: LinkClaim,
    row: LinkRow,
    login: LinkLogin,
    body: { consent?: true },
    source: { ip: string | null; userAgent: string | null },
  ): Promise<LinkIntake> {
    const who: PortalClient = { kind: 'client', clientId: row.engagement!.clientId, primary: true };
    await this.intakes.submit(
      firm.id,
      who,
      row.id,
      { userId: login.userId, clientAccountId: login.clientAccountId },
      body.consent ? { consent: body.consent } : {},
      // Never called: nothing is signed through the link.
      NO_LINK_SIGNING,
      source,
      {
        via: 'link',
        recheck: async (tx) => {
          await this.find(tx, firm.id, { tokenHash: claim.tokenHash, intakeId: claim.intakeId });
        },
      },
    );
    return this.inFirm(firm.id, async (tx) => {
      const sent = await tx.intake.findFirstOrThrow({
        where: { businessId: firm.id, id: row.id },
        select: linkSelect,
      });
      return this.view(tx, firm.id, { ...sent, login }, { expiresAt: row.accessTokenExpiresAt! });
    });
  }

  private async submitOnce(
    firm: Firm,
    claim: LinkClaim,
    body: {
      signature?: z.output<typeof IntakeSignatureInput>;
      acceptLegal?: LegalAcceptanceInput | null;
      consent?: true;
    },
    signer: IntakeSigner,
    source: { ip: string | null; userAgent: string | null },
  ): Promise<LinkIntake> {
    const businessId = firm.id;
    const before = await this.current(firm, claim);
    requireOpen(before.status);
    const draft = before.submissions[0];
    if (!draft || draft.submittedAt) throw intakeLocked();
    const id = before.id;
    const definition = readDefinition(before.form, before.form.service.kind);
    const filesBefore = await this.inFirm(businessId, (tx) => slotFiles(tx, businessId, id));
    const { answers, hidden } = await prepareSubmit(
      this.fe,
      { businessId, intakeId: id },
      definition,
      answersOf(draft.answers),
      filesBefore,
    );
    const done = await this.inFirm(businessId, async (tx) => {
      // First, before counting files or signing: an upload confirm or a removal (same row lock)
      // waits for this submit and then finds the intake locked.
      await tx.$queryRaw`SELECT 1 FROM intakes WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const row = await this.find(tx, businessId, { tokenHash: claim.tokenHash, intakeId: id });
      requireOpen(row.status);
      const current = row.submissions[0];
      if (current?.id !== draft.id || current.submittedAt) throw intakeLocked();
      if (JSON.stringify(current.answers) !== JSON.stringify(draft.answers)) throw changed();
      if (sameFiles(await slotFiles(tx, businessId, id)) !== sameFiles(filesBefore)) {
        throw changed();
      }
      // A lead's link is always signed: its Terms and Privacy acceptance is part of the signature.
      // Appointments Review 4 (R10): not when the service's agreement is turned off; a signature
      // sent anyway is still checked in full.
      const signature = body.signature;
      if (!signature && !(await serviceAgreementOff(tx, row.form.serviceId))) {
        throw signatureMissing();
      }
      if (signature) await requireFirmWideAgreement(tx, businessId);
      // Appointments Review 4 (R10): unsigned, the lead's Terms and Privacy acceptance is kept on
      // its own (R14's acceptLegal: 400 without it, 409 TERMS_OUTDATED for older versions), with
      // the IP and browser, before any file or version changes.
      if (!signature) {
        await signer.acceptLegal(tx, {
          businessId,
          submissionId: draft.id,
          accepted: body.acceptLegal,
        });
      }
      // Files in slots the answers hide leave the form (a link file never moves): deleted while
      // the intake is still open, their objects after commit.
      const hiddenIds = hidden.map((f) => f.id);
      const dropped = hiddenIds.length
        ? await tx.leadUpload.findMany({
            where: { businessId, id: { in: hiddenIds } },
            select: { s3Key: true },
          })
        : [];
      if (hiddenIds.length) {
        await tx.leadUpload.deleteMany({ where: { businessId, id: { in: hiddenIds } } });
      }
      // Tickets the lead took and never confirmed: their objects go too.
      const kept = new Set(
        (
          await tx.leadUpload.findMany({
            where: { businessId, intakeId: id },
            select: { s3Key: true },
          })
        ).map((f) => f.s3Key),
      );
      const since = row.sentAt ?? new Date(0);
      const tickets = await ticketKeys(tx, businessId, row.leadId!, since, { intakeId: id });
      const unconfirmed = tickets.filter((k) => !kept.has(k));
      const ids = { businessId, intakeId: id, submissionId: draft.id };
      await lockVersion(
        tx,
        this.audit,
        ids,
        answers,
        null,
        signature
          ? () =>
              signer.sign(tx, {
                ...ids,
                serviceId: row.form.serviceId,
                signer: { kind: 'lead', leadId: row.leadId!, email: row.lead!.email },
                signature,
                ...source,
              })
          : null,
      );
      await this.audit.logIn(
        tx,
        'intake.submitted',
        { type: 'intake', id },
        {
          version: draft.version,
          via: 'link',
          detached: hiddenIds.length,
          ...consentEvidence(body.consent),
        },
        { businessId },
      );
      const view = await this.view(
        tx,
        businessId,
        await this.find(tx, businessId, { tokenHash: claim.tokenHash, intakeId: id }),
      );
      return { view, objects: [...dropped.map((f) => f.s3Key), ...unconfirmed] };
    });
    for (const key of done.objects) {
      await this.storage.remove(key).catch((error: unknown) => {
        this.logger.warn(`Could not delete a link file of intake ${id} (${errorName(error)})`);
      });
    }
    const intake = done.view;
    try {
      // Row 23: Notify assigned staff member off leaves the form's assignee out of the notice.
      const excludeUserIds = await this.inFirm(businessId, (tx) =>
        submittedNoticeExcludes(tx, businessId, id),
      );
      await this.notifier.notify({
        businessId,
        event: 'intake.submitted',
        recordId: id,
        ...(excludeUserIds ? { excludeUserIds } : {}),
      });
    } catch (error) {
      this.logger.warn(`intake.submitted for intake ${id} not written (${errorName(error)})`);
    }
    const deps = {
      database: this.database,
      notify: this.notify,
      env: this.env,
      logger: this.logger,
      audit: this.audit,
    };
    // Intake guide A SH-06.2: the office's Reply-To is the lead who submitted.
    await sendSubmittedNotice(deps, businessId, id, before.lead?.email ?? null);
    // Send confirmation email to client: to the lead who sent it, when the firm has it on.
    await sendClientConfirmation(deps, businessId, id, before.lead?.email ?? null);
    // Intake Review 2 23-c to 23-f: the firm's Automation Rules (the lead becomes a client, a
    // follow-up task), once per form.
    await this.automations.afterSubmit(businessId, id);
    return intake;
  }
}

/** The intake's link files as submit counts them (lead_uploads naming the intake). */
async function slotFiles(tx: TxClient, businessId: string, intakeId: string): Promise<SlotFile[]> {
  return (await linkFiles(tx, businessId, intakeId)).map((f) => ({
    id: f.id,
    slot: f.slot,
    status: f.scanStatus,
  }));
}

/** Counted or not, as the check used them: a scan going PENDING to CLEAN changes nothing. */
const sameFiles = (files: SlotFile[]) =>
  JSON.stringify(files.map((f) => [f.id, f.slot, COUNTED_UPLOAD_STATUSES.includes(f.status)]));
