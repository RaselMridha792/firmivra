import { z } from 'zod';
import { MemberRef } from '../clients/schemas.js';

// Tax Returns Review 2, Messaging (approved addition): the new-message email to a client. The
// message itself always reaches the client's portal, and the client always gets an email that one
// is waiting (her review: always on; TR-4). The email may also carry the message text (off unless
// chosen, with a warning) and the message's documents as sign-in links into the portal. Each of
// those comes from the send, else the client's saved preference, else the firm's default
// (Messages Settings).
//
// Review 3 F05 (Dec 13): beside the links, the firm may choose to attach the message's PDFs,
// each locked (AES-256) with a password staff type at the send and give the client apart from
// the email. Firmivra never stores that password. The portal stays the default and the secure
// alternative: a file that can't go (not a PDF, not scanned clean yet, over the size limit, or
// unreadable) stays a sign-in link, and the email says so.

/** What the composer shows when the message text is to go in the email. */
export const MESSAGE_BODY_EMAIL_WARNING =
  "The message text will be in the email; don't include SSNs, account numbers or document contents.";

/** What the links choice does, shown wherever the choice is made. */
export const MESSAGE_DOCUMENTS_AS_LINKS_NOTE =
  'The email links to the documents; they open after signing in to the portal.';

/**
 * Review 3 F05: the protected attachments' rules and limits, shown wherever they are chosen.
 * `maxMb` is the firm's attachment limit (Messages Settings, 10 MB unless changed).
 */
export const protectedPdfNote = (maxMb: number) =>
  `PDFs up to ${maxMb} MB in total that passed the security scan are attached, each locked with ` +
  'the password you type. Give the client the password by phone or text, never in an email: ' +
  'Firmivra never stores it. Other files, and anything over the limit, stay sign-in links to the ' +
  'portal, the secure way to open them.';

/** The password for one send's protected PDFs: 8 to 64 characters, no control characters. */
export const DOCUMENT_PASSWORD_MIN = 8;
export const DOCUMENT_PASSWORD_MAX = 64;
export const DocumentPassword = z
  .string()
  .min(DOCUMENT_PASSWORD_MIN, `Use at least ${DOCUMENT_PASSWORD_MIN} characters`)
  .max(DOCUMENT_PASSWORD_MAX, `Use at most ${DOCUMENT_PASSWORD_MAX} characters`)
  // eslint-disable-next-line no-control-regex
  .refine((p) => !/[\u0000-\u001f\u007f]/.test(p), 'Use letters, numbers and symbols only');

/** Why one attached file goes as a link instead of a protected PDF. */
export type LinkedReason = 'NOT_PDF' | 'NOT_SCANNED' | 'TOO_LARGE';
export const LINKED_REASON_TEXT: Record<LinkedReason, string> = {
  NOT_PDF: 'only PDFs can be locked',
  NOT_SCANNED: 'the security scan has not passed yet',
  TOO_LARGE: 'over the size limit',
};

/**
 * Which of a message's files go as protected PDFs and which stay links, in order, within
 * `maxBytes` in total. A file the security scan has not passed (yet) is never attached.
 */
export function pickProtectedPdfs<
  F extends { contentType: string; sizeBytes: number; scanStatus: string },
>(
  files: readonly F[],
  maxBytes: number,
): { attach: F[]; linked: { file: F; reason: LinkedReason }[] } {
  const attach: F[] = [];
  const linked: { file: F; reason: LinkedReason }[] = [];
  let total = 0;
  for (const file of files) {
    if (file.contentType.toLowerCase() !== 'application/pdf') {
      linked.push({ file, reason: 'NOT_PDF' });
    } else if (file.scanStatus !== 'CLEAN') {
      linked.push({ file, reason: 'NOT_SCANNED' });
    } else if (total + file.sizeBytes > maxBytes) {
      linked.push({ file, reason: 'TOO_LARGE' });
    } else {
      total += file.sizeBytes;
      attach.push(file);
    }
  }
  return { attach, linked };
}

/**
 * The choices, as resolved for one message. `emailNotice` is always true for a firm message (the
 * one exception is New Message's Email channel, which sends its own email).
 */
export const MessageEmailChoices = z.object({
  emailNotice: z.boolean(),
  emailIncludesBody: z.boolean(),
  emailIncludesDocuments: z.boolean(),
  /** Review 3 F05: the PDFs also attached, password protected; only with the links. */
  emailAttachesDocuments: z.boolean().default(false),
});
export type MessageEmailChoices = z.infer<typeof MessageEmailChoices>;

type Extras = {
  emailIncludesBody?: boolean | null;
  emailIncludesDocuments?: boolean | null;
  emailAttachesDocuments?: boolean | null;
};

/**
 * The choices for one message: the notice always; the text and the documents from the send, else
 * the client's saved preference, else the firm's default.
 */
export function resolveEmailChoices(
  firm: MessageEmailChoices,
  saved: Extras | null,
  send: Extras = {},
): MessageEmailChoices {
  const pick = (k: keyof Extras) => send[k] ?? saved?.[k] ?? firm[k] ?? false;
  const documents = pick('emailIncludesDocuments');
  return {
    emailNotice: true,
    emailIncludesBody: pick('emailIncludesBody'),
    emailIncludesDocuments: documents,
    // Review 3 F05: a file is attached only with its link.
    emailAttachesDocuments: documents && pick('emailAttachesDocuments'),
  };
}

/**
 * A firm message's email choices for this send (New Message and a reply): the text and the
 * documents. Each one left out comes from the client's preference, else the firm's default.
 * `saveForClient` keeps this send's choices as the client's preference; without it they apply to
 * this message only. The notice itself is always sent.
 *
 * Review 3 F05: `emailAttachesDocuments` also attaches the message's PDFs, locked with
 * `documentPassword` (required then, when a PDF is attached: 400 VALIDATION_FAILED, path
 * `delivery.documentPassword`). The password is used for this send only: never stored, saved for
 * the client or logged.
 */
export const MessageDelivery = z.strictObject({
  emailIncludesBody: z.boolean().optional(),
  emailIncludesDocuments: z.boolean().optional(),
  emailAttachesDocuments: z.boolean().optional(),
  documentPassword: DocumentPassword.optional(),
  saveForClient: z.boolean().optional(),
});
export type MessageDelivery = z.input<typeof MessageDelivery>;

/**
 * GET /business/clients/{id}/message-preference: the firm's defaults, the client's saved choices
 * (each null keeps the firm's), and what a message to this client gets unless the send says
 * otherwise. Staff who reach the client.
 */
export const ClientMessagePreference = z.object({
  firm: MessageEmailChoices,
  saved: z
    .object({
      emailIncludesBody: z.boolean().nullable(),
      emailIncludesDocuments: z.boolean().nullable(),
      emailAttachesDocuments: z.boolean().nullable().default(null),
      updatedAt: z.iso.datetime({ offset: true }),
      updatedBy: MemberRef.nullable(),
    })
    .nullable(),
  effective: MessageEmailChoices,
  /** Whether a message's text may go in an email at all (the platform's switch); off hides it. */
  bodyAllowed: z.boolean(),
  /** Review 3 F05: the firm's attachment limit in MB (Messages Settings), for the protected PDFs. */
  attachmentMaxMb: z.number().int().default(10),
});
export type ClientMessagePreference = z.infer<typeof ClientMessagePreference>;

/**
 * PUT /business/clients/{id}/message-preference: the client's saved choices; null keeps the
 * firm's default, and all null removes the saved preference. Audited. Review 3 F05:
 * `emailAttachesDocuments` true needs `emailIncludesDocuments` true (400 otherwise); left out, it
 * is null.
 */
export const SetClientMessagePreferenceRequest = z
  .strictObject({
    emailIncludesBody: z.boolean().nullable(),
    emailIncludesDocuments: z.boolean().nullable(),
    emailAttachesDocuments: z.boolean().nullable().default(null),
  })
  .refine((b) => b.emailAttachesDocuments !== true || b.emailIncludesDocuments === true, {
    path: ['emailAttachesDocuments'],
    message: 'Attach the PDFs only with the document links',
  });
export type SetClientMessagePreferenceRequest = z.input<typeof SetClientMessagePreferenceRequest>;
