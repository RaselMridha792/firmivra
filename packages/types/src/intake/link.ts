import { z } from 'zod';
import { IntakeAgreementBlock } from '../agreements/schemas.js';
import { ResumeToken } from '../begin-online/schemas.js';
import { type ApiRequest, parseInput } from '../client.js';
import { IntakeStatus } from '../db-enums.js';
import { ConfirmUploadRequest, UploadTicket } from '../documents/schemas.js';
import { FirmSlug, OkResponse } from '../schemas.js';
import { IntakeAnswers } from './answers.js';
import { IntakeFormDefinition, IntakeFormKey, IntakeKey } from './definition.js';
import {
  CreateIntakeUploadRequest,
  IntakeCompletion,
  IntakeFileSizeMb,
  IntakeUpload,
  IntakeUploadId,
  refuseFullNumbers,
  SavedIntakeStep,
  SaveIntakeStepRequest,
  LinkSubmitIntakeRequest,
} from './schemas.js';

// A lead's secure intake link (Intake Forms Review Two, INTAKE-ACCESS-01; Leads R2 3). The firm
// emails the lead a link with a random token in its fragment (only its SHA-256 is kept). The page
// trades the token for an HttpOnly cookie on this firm's link routes, then fills, saves and
// submits the one form the link was sent for, with files in its upload fields (Leads item n). No
// portal sign-in. The link opens again until the form expires; a resend or a reminder sends a new
// link, which replaces it.
// Intake Forms Review 3, R2-19b/21: a client's form sent by email carries the same link (the
// email's "Fill Out This Form"), next to "Complete in My Client Portal". It opens only that form
// of that client: no portal session, its files go to that client's documents in the form's slots.

/** The link page's path on the portal: `/{firmSlug}/form#token=...`. */
export const INTAKE_LINK_PATH = 'form';

const DateTime = z.iso.datetime({ offset: true });

/**
 * POST /portal/{firmSlug}/intake-link/open: the token from the link's fragment (the resume link's
 * format: `resumeTokenFromHash` reads it).
 */
export const OpenIntakeLinkRequest = z.strictObject({ token: ResumeToken });
export type OpenIntakeLinkRequest = z.input<typeof OpenIntakeLinkRequest>;

/** The form the link opens, as the lead (or client) sees it (numbers as `{ last4 }`, never full). */
export const LinkIntake = z
  .object({
    id: z.uuid(),
    /**
     * R2-19b/21: whose form it is. CLIENT: a client's form (the page also offers the client
     * portal; it opens only while the client can still act on it, and once submitted through the
     * link the answer carries no answers or files).
     */
    recipient: z.enum(['LEAD', 'CLIENT']).default('LEAD'),
    /**
     * R2-19b/21: a client's form that needs a signature. The link never signs: the client fills it
     * in here and signs and submits it in the client portal (a link submit is 409 SIGN_IN_TO_SIGN).
     */
    signInToSign: z.boolean().default(false),
    form: IntakeFormKey,
    title: z.string(),
    /** "Hi Pat": the lead's (or the client's) first name only. */
    firstName: z.string(),
    status: IntakeStatus,
    /** The answers' version (a correction starts the next one). */
    version: z.number().int().positive(),
    /** The firm's note when it asked for changes (NEEDS_CORRECTION). */
    correction: z.object({ note: z.string(), requestedAt: DateTime }).nullable(),
    dueOn: z.iso.date().nullable(),
    /** When the link stops working. */
    expiresAt: DateTime,
    definition: IntakeFormDefinition,
    taxYear: z.number().int(),
    answers: IntakeAnswers,
    /**
     * The files in the form's upload fields: a lead's through this link (lead_uploads), a
     * client's in the form's slots (documents, from the link or the portal).
     */
    uploads: z.array(IntakeUpload),
    maxFileSizeMb: IntakeFileSizeMb,
    savedSteps: z.array(z.string()).max(10),
    signature: z.object({ printedName: z.string(), signedAt: DateTime }).nullable(),
    /** True while the form is open (SENT, IN_PROGRESS, NEEDS_CORRECTION). */
    canEdit: z.boolean(),
    /** Review Two row 21: the review step shows the firm's consent checkbox (send `consent`). */
    consentRequired: z.boolean(),
    /** Review Two row 21: the message and redirect once it is sent. */
    completion: IntakeCompletion,
    /** Intake Review 2 23-h: the form's Show progress bar; no upload question while uploads are off. */
    showProgressBar: z.boolean().default(true),
  })
  .superRefine(refuseFullNumbers);
export type LinkIntake = z.infer<typeof LinkIntake>;

/** What a link's errors say (the codes its routes answer). */
export const INTAKE_LINK_ERRORS = {
  LINK_INVALID: 'This link is not valid or has expired. Ask your firm to send a new one.',
  INTAKE_LOCKED: 'This form was already sent, so it can no longer be changed.',
  SIGN_IN_TO_SIGN: 'Sign in to your client portal to sign this form.',
} as const;

/**
 * `api.intakeLink(firmSlug)`: the secure link's form for a lead or a client (no sign-in). `open(token)` with
 * the link's #token; the rest use the cookie it sets. A link that is unknown, replaced or expired
 * (or a cookie from one) answers 410 LINK_INVALID; a sent form 409 INTAKE_LOCKED for changes.
 */
export function createIntakeLinkClient(request: ApiRequest, firmSlug: string) {
  const base = `/portal/${parseInput(FirmSlug, firmSlug)}/intake-link`;
  return {
    open: async (token: string): Promise<LinkIntake> =>
      request(LinkIntake, `${base}/open`, {
        method: 'POST',
        body: parseInput(OpenIntakeLinkRequest, { token }),
      }),
    get: async (): Promise<LinkIntake> => request(LinkIntake, base),
    saveStep: async (step: string, body: SaveIntakeStepRequest): Promise<SavedIntakeStep> =>
      request(SavedIntakeStep, `${base}/steps/${parseInput(IntakeKey, step)}`, {
        method: 'PUT',
        body: parseInput(SaveIntakeStepRequest, body),
      }),
    /**
     * A lead's link signs, unless the block says `signatureRequired: false` (Appointments Review 4,
     * R10: then `acceptLegal` instead, when the block's `legal` is set); a client's never does
     * (`signInToSign`: sign in the portal).
     */
    submit: async (body: LinkSubmitIntakeRequest): Promise<LinkIntake> =>
      request(LinkIntake, `${base}/submit`, {
        method: 'POST',
        body: parseInput(LinkSubmitIntakeRequest, body),
      }),
    /** The firm's agreements for this form's service, with its Terms and Privacy to accept. */
    agreements: async (): Promise<IntakeAgreementBlock> =>
      request(IntakeAgreementBlock, `${base}/agreements`),
    /**
     * Leads item n: a file for one of the form's upload fields, in the portal's three steps (a
     * ticket, the browser's PUT, confirm). The firm's size limit, the type and the bytes are
     * checked, and the file is scanned before the firm can open it. 400 for a field that is not an
     * upload, 409 TOO_MANY_FILES, 409 INTAKE_LOCKED once sent, 410 LINK_INVALID.
     */
    createUpload: async (body: CreateIntakeUploadRequest): Promise<UploadTicket> =>
      request(UploadTicket, `${base}/uploads`, {
        method: 'POST',
        body: parseInput(CreateIntakeUploadRequest, body),
      }),
    confirmUpload: async (body: ConfirmUploadRequest): Promise<IntakeUpload> =>
      request(IntakeUpload, `${base}/uploads/confirm`, {
        method: 'POST',
        body: parseInput(ConfirmUploadRequest, body),
      }),
    /** Takes a file out of the form while it is open (only this link's own files). */
    removeUpload: async (uploadId: string): Promise<OkResponse> =>
      request(OkResponse, `${base}/uploads/${parseInput(IntakeUploadId, uploadId)}`, {
        method: 'DELETE',
      }),
  };
}
export type IntakeLinkClient = ReturnType<typeof createIntakeLinkClient>;
