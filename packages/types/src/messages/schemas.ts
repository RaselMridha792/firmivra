import { z } from 'zod';
import {
  MessageChannel,
  MessageDirection,
  NoteVisibility,
  OutboundRecipientStatus,
} from '../db-enums.js';
import { MemberRef } from '../clients/schemas.js';
import { SearchText, text } from '../clients/text.js';
import { MessageDelivery } from './email-choices.js';

// Messages and notes (R20). Contract for the firm's Messages pages (Nahid, F10) and the portal's
// Messages and Notes tab (R17, N09). docs/api/messages.yaml explains every route.
//
// Firm routes: /api/v1/business/message-threads..., /business/clients/{id}/message-threads,
// /business/clients/{id}/notes and /business/notes/{id}. Owner and Admin reach every client; Staff
// only their assigned clients (others are 404, as is another firm's).
// Portal routes: /api/v1/portal/{firmSlug}/me/messages... and /me/notes. The client and the login
// always come from the session, never from the path or the body.
//
// Three kinds of text, never mixed:
// - Messages: between the firm and the client. Never edited or deleted; only the read state
//   changes, and it is one state for the whole receiving side (any staff member's read counts
//   for the firm; any of the client's logins for the client).
// - Internal notes: the firm's own notes on a client. No portal route and no message response
//   ever carries them.
// - Private notes: one client login's own notepad. Only that login ever sees it; no staff role.
// Responses are plain objects; requests are strict.

const DateTime = z.iso.datetime({ offset: true });

export const MessageThreadId = z.uuid();
export const MessageId = z.uuid();
export const InternalNoteId = z.uuid();

/** Subject: one line, up to 200 characters (the database agrees). */
const Subject = text(200, 'one', 'Enter a subject');
/** Message body: several lines, up to 10,000 characters (the database agrees). */
const MessageBody = text(10_000, 'many', 'Enter a message');
const InternalNoteBody = text(10_000, 'many', 'Enter a note');
/** Private note: several lines, up to 5,000 characters (the database agrees). */
const PrivateNoteBody = text(5_000, 'many', 'Enter a note');

/**
 * The record a thread is about, e.g. `{ type: 'document_request', id }`. The type is lower snake
 * case (the database agrees); the site decides which records it links.
 */
export const RelatedRecord = z.object({
  type: z
    .string()
    .max(50)
    .regex(/^[a-z][a-z_]*$/, 'Use lower case letters and underscores'),
  id: z.uuid(),
});
export type RelatedRecord = z.infer<typeof RelatedRecord>;

const Page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
};
const Bool = z.enum(['true', 'false']).transform((v) => v === 'true');

// ---------------------------------------------------------------------------------------------
// Firm side
// ---------------------------------------------------------------------------------------------

/** Who wrote a message, as the firm sees it: a staff member, or one of the client's logins. */
export const MessageSender = z.object({
  kind: z.enum(['STAFF', 'CLIENT']),
  userId: z.uuid(),
  name: z.string(),
});
export type MessageSender = z.infer<typeof MessageSender>;

/**
 * A file on a message (MSG-F12): DOCUMENT, a document of the client's vault (a reply's file),
 * opened through Documents; FILE, a file New Message sent with it, opened through Messages
 * (`fileDownload`). Either is a short download link, only once the scan passed. CHECKING while it
 * is still being scanned.
 */
export const MessageAttachment = z.object({
  kind: z.enum(['DOCUMENT', 'FILE']),
  /** The document's id (DOCUMENT) or the file's (FILE). */
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().min(0),
  status: z.enum(['CHECKING', 'READY', 'BLOCKED']),
});
export type MessageAttachment = z.infer<typeof MessageAttachment>;

/** A message as the firm sees it. */
export const Message = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  direction: MessageDirection,
  sender: MessageSender,
  body: z.string(),
  /** How the message was delivered to the client: PORTAL, EMAIL or SMS. Left out: the portal. */
  channel: MessageChannel.optional(),
  /** Payroll Review 3 (F05): an email or text delivery's state (Queued, Sent, Delivered…). */
  deliveryStatus: OutboundRecipientStatus.optional(),
  /**
   * The receiving side's read state. On the firm's own (FIRM_TO_CLIENT) messages this is the
   * read receipt: when the client read it. On the client's, when the firm read it.
   */
  readAt: DateTime.nullable(),
  /** Its files (MSG-F12), oldest first. */
  attachments: z.array(MessageAttachment),
  createdAt: DateTime,
});
export type Message = z.infer<typeof Message>;

/** The latest message of a thread, for list rows: no body, only a short excerpt. */
export const LastMessage = z.object({
  direction: MessageDirection,
  senderName: z.string(),
  /** The first 140 characters of the body, on one line. */
  excerpt: z.string(),
  createdAt: DateTime,
});

/** A thread as the firm's lists show it. */
export const MessageThread = z.object({
  id: z.uuid(),
  client: z.object({ id: z.uuid(), displayName: z.string() }),
  engagementId: z.uuid().nullable(),
  subject: z.string(),
  related: RelatedRecord.nullable(),
  /** False: the client can read but not reply. The firm can always write. */
  repliesEnabled: z.boolean(),
  /** Who opened the thread: a staff member, or a client login. */
  startedBy: MessageSender.nullable(),
  lastMessage: LastMessage.nullable(),
  /** The client's messages the firm has not read yet. */
  unreadCount: z.number().int().min(0),
  /** An automation opened it (Send client message): the Automations view. */
  automated: z.boolean(),
  /**
   * MSG-F22: the staff member who owns the conversation (Assign Staff), or null: unassigned. It is
   * the conversation's own, never the client's assigned staff member.
   */
  assignedTo: z.object({ userId: z.uuid(), name: z.string() }).nullable(),
  /** MSG-F22: the caller muted its internal alerts; messages still arrive. Theirs alone. */
  mutedByMe: z.boolean(),
  /** Archived: out of the active inbox, its history kept (null: active). */
  archivedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type MessageThread = z.infer<typeof MessageThread>;

/** One thread and every message in it, oldest first. Reading it marks nothing read. */
export const MessageThreadDetail = MessageThread.extend({ messages: z.array(Message) });
export type MessageThreadDetail = z.infer<typeof MessageThreadDetail>;

/**
 * GET /business/message-threads (the inbox: every thread the caller may see) and
 * GET /business/clients/{id}/message-threads (one client's). Newest activity first. `search`
 * matches the subject, the messages' text and the client's name and email, and a phone number by
 * its digits whatever the format (MSG-F01); `unread=true` keeps threads with unread client
 * messages; `archived=true` lists only archived threads, otherwise only active ones.
 */
export const ListMessageThreadsQuery = z.strictObject({
  search: SearchText.optional(),
  unread: Bool.optional(),
  archived: Bool.optional(),
  ...Page,
});
export type ListMessageThreadsQuery = z.input<typeof ListMessageThreadsQuery>;

export const MessageThreadList = z.object({
  items: z.array(MessageThread),
  nextCursor: z.string().nullable(),
});
export type MessageThreadList = z.infer<typeof MessageThreadList>;

/** POST /business/clients/{id}/message-threads: a new thread with its first message. */
export const CreateMessageThreadRequest = z.strictObject({
  subject: Subject,
  body: MessageBody,
  /** One of this client's engagements (404 otherwise). */
  engagementId: z.uuid().optional(),
  related: z.strictObject({ type: RelatedRecord.shape.type, id: z.uuid() }).optional(),
  /** Default true. */
  repliesEnabled: z.boolean().optional(),
  /**
   * Templates Review 3: the firm's template the words came from (active, one the sender may use,
   * else 404 and nothing is sent). Its use is recorded; the message keeps its own text.
   */
  messageTemplateId: z.uuid().optional(),
  /** Tax Returns Review 2 (Messaging): this send's email choices (see MessageDelivery). */
  delivery: MessageDelivery.optional(),
  /**
   * Clients Review 2 (N8-05): an entry on the client's Activity timeline (the subject, who and
   * when, never the message). Default false; the client profile's New Message sends true.
   */
  addToTimeline: z.boolean().optional(),
});
export type CreateMessageThreadRequest = z.input<typeof CreateMessageThreadRequest>;

/** The most files one reply carries (MSG-F12). */
export const MESSAGE_ATTACHMENTS_MAX = 10;

/**
 * Files on a message: ids of the thread client's documents, each once (MSG-F12; R11 on the
 * client's side too).
 */
export const MessageDocumentIds = z
  .array(z.uuid())
  .max(MESSAGE_ATTACHMENTS_MAX, `Attach up to ${MESSAGE_ATTACHMENTS_MAX} files`)
  .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, {
    message: 'Attach each file once',
  });

/**
 * POST /portal/{slug}/me/messages/{id}/messages: the client's reply. R11: with up to 10 secure
 * attachments: documents the client can see in My Documents (their own uploads, or shared).
 */
export const SendMessageRequest = z.strictObject({
  body: MessageBody,
  documentIds: MessageDocumentIds.optional(),
});
export type SendMessageRequest = z.input<typeof SendMessageRequest>;

/**
 * POST /business/message-threads/{id}/messages: the firm's reply, with up to 10 of the thread
 * client's documents the client can see (shared, or their own uploads; never an internal one).
 * The firm's Messages Settings decide the file types and the size.
 */
/**
 * M22 (Messaging Review 2): a message of files with no text gets this line as its text ("Sent 1
 * file: W-2.pdf", "Sent 3 files: a.pdf, b.pdf and 1 more"), names in order, at most two. The
 * screens show it as a system line: a message whose text is exactly this for its own files.
 */
export function filesOnlyBody(fileNames: readonly string[]): string {
  const names = [...fileNames].sort((a, b) => a.localeCompare(b));
  const n = names.length;
  const listed = n <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${n - 2} more`;
  return `Sent ${n} ${n === 1 ? 'file' : 'files'}: ${listed}`;
}

export const SendFirmMessageRequest = z
  .strictObject({
    /** M22: may be left out when files are attached (the message then says what was sent). */
    body: MessageBody.optional(),
    documentIds: MessageDocumentIds.optional(),
    /** Templates Review 3 M08: as on a new conversation. */
    messageTemplateId: z.uuid().optional(),
    /** Tax Returns Review 2 (Messaging): this send's email choices (see MessageDelivery). */
    delivery: MessageDelivery.optional(),
  })
  .refine((b) => b.body !== undefined || (b.documentIds?.length ?? 0) > 0, {
    message: 'Enter a message or attach a file',
    path: ['body'],
  });
export type SendFirmMessageRequest = z.input<typeof SendFirmMessageRequest>;

/** PATCH /business/message-threads/{id}: close or reopen the client's replies. */
export const UpdateMessageThreadRequest = z.strictObject({ repliesEnabled: z.boolean() });
export type UpdateMessageThreadRequest = z.input<typeof UpdateMessageThreadRequest>;

/**
 * PUT /business/message-threads/{id}/assignee (MSG-F22): who owns the conversation; null leaves
 * it unassigned. An active Owner or Admin, or a Staff member assigned to the thread's client
 * (400 ASSIGNEE_CANNOT_REACH otherwise), the rule of New Message's Assign Staff (MSG-F16).
 */
export const SetMessageThreadAssigneeRequest = z.strictObject({ userId: z.uuid().nullable() });
export type SetMessageThreadAssigneeRequest = z.input<typeof SetMessageThreadAssigneeRequest>;

/**
 * GET /business/message-threads/{id}/activity (MSG-F18): the thread client's latest activity, at
 * most 10, newest first: messages, appointments, intake forms, invoices, documents, document
 * requests and completed tasks. A kind appears only when the caller may view its module (their
 * role's grid, their custom role's or their own change); Staff, as everywhere in Messages, only
 * for their own clients. `href` is the record's own page in the firm app.
 */
export const ClientActivityKind = z.enum([
  'MESSAGE_RECEIVED',
  'MESSAGE_SENT',
  'APPOINTMENT_BOOKED',
  'APPOINTMENT_CANCELLED',
  'APPOINTMENT_HELD',
  'FORM_SENT',
  'FORM_SUBMITTED',
  'INVOICE_CREATED',
  'INVOICE_PAID',
  'DOCUMENT_UPLOADED',
  'DOCUMENT_SHARED',
  'DOCUMENT_ADDED',
  'DOCUMENTS_REQUESTED',
  'TASK_COMPLETED',
]);
export type ClientActivityKind = z.infer<typeof ClientActivityKind>;
export const ClientActivityItem = z.object({
  kind: ClientActivityKind,
  /** "Appointment Booked", "Invoice Paid". */
  title: z.string(),
  /** "Tax Prep Intake Form", "INV-001245 · $250.00", a message's first words; null: none. */
  detail: z.string().nullable(),
  /** When it happened. */
  at: DateTime,
  /** An appointment's own start; null for the other kinds. */
  eventAt: DateTime.nullable(),
  /** The record's page in the firm app: a path, never another site. */
  href: z.string().regex(/^\/[a-z]/),
});
export type ClientActivityItem = z.infer<typeof ClientActivityItem>;
export const ClientActivity = z.object({ items: z.array(ClientActivityItem).max(10) });
export type ClientActivity = z.infer<typeof ClientActivity>;

/**
 * GET /business/message-threads/unread-count: the client messages the firm has not read, in every
 * thread the caller may see, in total and per client (clients with none are left out).
 */
export const FirmUnreadCount = z.object({
  total: z.number().int().min(0),
  byClient: z.array(z.object({ clientId: z.uuid(), count: z.number().int().min(1) })),
});
export type FirmUnreadCount = z.infer<typeof FirmUnreadCount>;

// ---------------------------------------------------------------------------------------------
// Internal notes (firm only)
// ---------------------------------------------------------------------------------------------

/** One of the firm's internal notes on a client. Never shown in the portal. */
/** Review 2 (N04): what a note is. */
export const NoteType = z.enum(['GENERAL', 'CALL', 'MEETING', 'FOLLOW_UP', 'DOCUMENT', 'BILLING']);
export type NoteType = z.infer<typeof NoteType>;
/** Review 2 (N04): the record a note is about. */
export const NoteRelatedKind = z.enum([
  'task',
  'document',
  'document_request',
  'reconciliation',
  'report',
  'period',
  'appointment',
]);
export type NoteRelatedKind = z.infer<typeof NoteRelatedKind>;
export const NoteRelated = z.object({ kind: NoteRelatedKind, id: z.uuid() });
// Review 2 (N04): who may see a note (NoteVisibility, from the database). Every note is INTERNAL:
// B32 (decision 5, option B) shares a note's text as a portal message instead (ShareNoteRequest),
// so the note itself never reaches the portal and CLIENT stays unused (the API refuses it).

export const InternalNote = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  engagementId: z.uuid().nullable(),
  body: z.string(),
  noteType: NoteType.nullable().default(null),
  related: NoteRelated.nullable().default(null),
  visibility: NoteVisibility.default('INTERNAL'),
  author: MemberRef,
  /** The author, the Owner and Admins may edit and delete it. */
  canEdit: z.boolean(),
  createdAt: DateTime,
  updatedAt: DateTime,
});
export type InternalNote = z.infer<typeof InternalNote>;

/** GET /business/clients/{id}/notes: newest first; `engagementId` keeps one service's notes. */
export const ListInternalNotesQuery = z.strictObject({ engagementId: z.uuid().optional() });
export type ListInternalNotesQuery = z.input<typeof ListInternalNotesQuery>;
export const InternalNoteList = z.object({ items: z.array(InternalNote) });

/** POST /business/clients/{id}/notes. */
export const CreateInternalNoteRequest = z.strictObject({
  body: InternalNoteBody,
  /** One of this client's engagements (404 otherwise). */
  engagementId: z.uuid().optional(),
  noteType: NoteType.optional(),
  /** A record of this firm (404 otherwise). */
  related: NoteRelated.optional(),
  /** Always INTERNAL: Share with Client (B32) sends a copy of the text instead. */
  visibility: z.literal('INTERNAL').optional(),
});
export type CreateInternalNoteRequest = z.input<typeof CreateInternalNoteRequest>;

/** B32: the subject of the portal message a shared note becomes (the preview shows it). */
export const SHARED_NOTE_SUBJECT = 'A note from your firm';

/**
 * POST /business/notes/{id}/share (B32, decision 5 option B): Share with Client. The note's text,
 * exactly as the member previewed it, goes to the client as a new portal message (Messages, with
 * its usual notice); the note itself stays internal. `updatedAt` is the version of the note the
 * preview showed: a note changed since is 409 NOTE_CHANGED (preview it again). Whoever may see
 * the note shares it (Staff: their own clients'); an archived client is 409 CLIENT_ARCHIVED.
 * A note of a Bookkeeping service whose Portal Defaults leave notes out is 409
 * NOTES_HIDDEN_IN_PORTAL (Client Portal BK-CP4).
 */
export const ShareNoteRequest = z.strictObject({ updatedAt: DateTime });
export type ShareNoteRequest = z.input<typeof ShareNoteRequest>;
/** The message the note became: its thread opens in Messages. */
export const NoteShared = z.object({ threadId: z.uuid(), messageId: z.uuid() });
export type NoteShared = z.infer<typeof NoteShared>;

/** PATCH /business/notes/{id}. The engagement never changes. */
export const UpdateInternalNoteRequest = z.strictObject({ body: InternalNoteBody });
export type UpdateInternalNoteRequest = z.input<typeof UpdateInternalNoteRequest>;

// ---------------------------------------------------------------------------------------------
// Portal: the client's messages
// ---------------------------------------------------------------------------------------------

/**
 * Who wrote a message, as the client sees it: the firm (shown with the firm's name, never a staff
 * member's), this login ("You"), or another login of the same client (a spouse), by name.
 */
export const MyMessageFrom = z.enum(['FIRM', 'ME', 'HOUSEHOLD']);
export type MyMessageFrom = z.infer<typeof MyMessageFrom>;

export const MyMessage = z.object({
  id: z.uuid(),
  from: MyMessageFrom,
  /** The other login's name for HOUSEHOLD; null for FIRM and ME. */
  senderName: z.string().nullable(),
  body: z.string(),
  /** Only on the firm's messages: unread until the client opens or marks it read. */
  unread: z.boolean(),
  /** The files this login may open (My Documents' own rule), oldest first. */
  attachments: z.array(MessageAttachment),
  createdAt: DateTime,
});
export type MyMessage = z.infer<typeof MyMessage>;

/** A thread as the portal's table shows it (Subject, From, Date, the unread dot). */
export const MyMessageThread = z.object({
  id: z.uuid(),
  subject: z.string(),
  /** Who opened the thread: the From column. */
  from: MyMessageFrom,
  senderName: z.string().nullable(),
  related: RelatedRecord.nullable(),
  /** False: the client can read but not reply. */
  repliesEnabled: z.boolean(),
  /** The firm's messages in it the client has not read: the blue dot when above 0. */
  unreadCount: z.number().int().min(0),
  /** Null only for a thread with no message yet (every thread is created with one). */
  lastMessageAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type MyMessageThread = z.infer<typeof MyMessageThread>;

export const MyMessageThreadDetail = MyMessageThread.extend({ messages: z.array(MyMessage) });
export type MyMessageThreadDetail = z.infer<typeof MyMessageThreadDetail>;

/**
 * GET /portal/{slug}/me/messages. Newest first. `filter`: `all` (default), `from-firm` (threads
 * the firm opened: "Messages from LVP") or `sent` (threads this login opened: "Messages I Sent").
 * `search` matches the subject and the messages' text, within the filter.
 */
export const ListMyMessagesQuery = z.strictObject({
  filter: z.enum(['all', 'from-firm', 'sent']).optional().default('all'),
  search: SearchText.optional(),
  ...Page,
});
export type ListMyMessagesQuery = z.input<typeof ListMyMessagesQuery>;

export const MyMessageThreadList = z.object({
  items: z.array(MyMessageThread),
  nextCursor: z.string().nullable(),
});
export type MyMessageThreadList = z.infer<typeof MyMessageThreadList>;

/** POST /portal/{slug}/me/messages: "Send a Message" to the firm (R11: with secure files too). */
export const CreateMyMessageThreadRequest = z.strictObject({
  subject: Subject,
  body: MessageBody,
  documentIds: MessageDocumentIds.optional(),
});
export type CreateMyMessageThreadRequest = z.input<typeof CreateMyMessageThreadRequest>;

/** GET /portal/{slug}/me/messages/unread-count: the sidebar's Messages badge. */
export const UnreadCount = z.object({ count: z.number().int().min(0) });
export type UnreadCount = z.infer<typeof UnreadCount>;

// ---------------------------------------------------------------------------------------------
// Portal: the client's private note
// ---------------------------------------------------------------------------------------------

/** The optional reminder on the note. `sentAt` is set once the reminder went out. */
export const NoteReminder = z.object({ remindAt: DateTime, sentAt: DateTime.nullable() });
export type NoteReminder = z.infer<typeof NoteReminder>;

/** This login's latest note. Each save keeps the earlier version (no history screen yet). */
export const MyNote = z.object({
  body: z.string(),
  savedAt: DateTime,
  reminder: NoteReminder.nullable(),
});
export type MyNote = z.infer<typeof MyNote>;

/** GET /portal/{slug}/me/notes: `note` is null until the first save. */
export const MyNoteResponse = z.object({ note: MyNote.nullable() });
export type MyNoteResponse = z.infer<typeof MyNoteResponse>;

/**
 * A reminder time: in the future. Client Portal Review 3 R11: a time the check can't read is
 * answered in plain words, never as "Invalid ISO datetime".
 */
const RemindAt = z.iso
  .datetime({ offset: true, error: 'Pick the date and time for your reminder' })
  .refine((s) => Date.parse(s) > Date.now(), 'Pick a time in the future');

/**
 * PUT /portal/{slug}/me/notes: "Save Note", a new version. `remindAt`: a time sets or moves the
 * reminder, `null` removes it, and leaving it out carries the current reminder to the new version
 * only while it has not been sent and is still in the future (a sent one is not sent again).
 */
export const SaveMyNoteRequest = z.strictObject({
  body: PrivateNoteBody,
  remindAt: RemindAt.nullable().optional(),
});
export type SaveMyNoteRequest = z.input<typeof SaveMyNoteRequest>;

/** PUT /portal/{slug}/me/notes/reminder: set or move the reminder on the latest note. */
export const SetNoteReminderRequest = z.strictObject({ remindAt: RemindAt });
export type SetNoteReminderRequest = z.input<typeof SetNoteReminderRequest>;

/** Stable `error.code` values of this module, besides the generic ones in ApiError. */
export const MessageErrorCode = z.enum([
  /** 409: the firm closed replies on this thread; the client can still read it. */
  'REPLIES_CLOSED',
  /** 409: mark unread, but the other side has written no message in the thread yet. */
  'NOTHING_TO_MARK',
  /** 409: an archived client takes no new thread. */
  'CLIENT_ARCHIVED',
]);
export type MessageErrorCode = z.infer<typeof MessageErrorCode>;

/** What users see for this module's codes: `errorMessage(error, MESSAGE_ERRORS)`. */
export const MESSAGE_ERRORS = {
  REPLIES_CLOSED: 'Replies are closed on this conversation. Send a new message instead.',
  NOTHING_TO_MARK: 'There is no message to mark as unread.',
  CLIENT_ARCHIVED: 'This client is archived. Restore the client to send a new message.',
} as const satisfies Record<MessageErrorCode, string>;
