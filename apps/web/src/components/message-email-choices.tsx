'use client';

import {
  type ClientMessagePreference,
  DocumentPassword,
  LINKED_REASON_TEXT,
  MESSAGE_BODY_EMAIL_WARNING,
  MESSAGE_DOCUMENTS_AS_LINKS_NOTE,
  type MessageDelivery,
  pickProtectedPdfs,
  protectedPdfNote,
} from '@firmivra/types';
import { Checkbox, Input } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../lib/api';
import { useApiQuery } from '../lib/query';

/**
 * Tax Returns Review 2 (Messaging): the email a client gets about a firm message. The message
 * always reaches the client's portal, and the client always gets an email that it is waiting
 * (TR-4). Per send, the email may also carry the text (with a warning) and the documents as
 * sign-in links into the portal. The choices start from the client's saved preference, else the
 * firm's defaults; Save keeps them for the client.
 *
 * Review 3 F05 (Dec 13): with the links, the PDFs may also go attached, each locked with a
 * password typed here for this send only. The password is never saved (not with the client's
 * preference either) and is cleared after the send.
 */
export interface EmailChoicesValue {
  emailIncludesBody: boolean;
  emailIncludesDocuments: boolean;
  emailAttachesDocuments: boolean;
  /** This send's password for the protected PDFs; never saved. */
  documentPassword: string;
  saveForClient: boolean;
}

/** A file chosen in the composer, as the protected-PDF choice sees it. */
export interface ComposerFile {
  fileName: string;
  sizeBytes: number;
  /** The security scan: READY once it passed. */
  status: 'READY' | 'CHECKING' | 'BLOCKED';
}

const MB = 1024 * 1024;
const asPicked = (f: ComposerFile) => ({
  file: f,
  contentType: f.fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'other',
  sizeBytes: f.sizeBytes,
  scanStatus: f.status === 'READY' ? 'CLEAN' : 'PENDING',
});

/** Which chosen files go as locked PDFs and which stay links (with why), under the firm's limit. */
function split(files: readonly ComposerFile[], maxMb: number) {
  const picked = pickProtectedPdfs(files.map(asPicked), maxMb * MB);
  return {
    locked: picked.attach.map((p) => p.file),
    linked: picked.linked.map((l) => ({ file: l.file.file, reason: LINKED_REASON_TEXT[l.reason] })),
  };
}

/** The choices for one client's composer; `delivery` goes on the send. */
export function useEmailChoices(clientId: string | undefined) {
  const pref = useApiQuery(['messages', 'preference', clientId ?? ''], () =>
    clientId ? api.messages.preference(clientId) : Promise.resolve(null),
  );
  // Edits belong to the client they were made for; another client starts from its own.
  const [edit, setEdit] = useState<{ clientId: string; value: EmailChoicesValue }>();
  const loaded: EmailChoicesValue | null = pref.data
    ? {
        emailIncludesBody: pref.data.effective.emailIncludesBody,
        emailIncludesDocuments: pref.data.effective.emailIncludesDocuments,
        emailAttachesDocuments: pref.data.effective.emailAttachesDocuments,
        documentPassword: '',
        saveForClient: false,
      }
    : null;
  const value = edit && edit.clientId === clientId ? edit.value : loaded;
  const attaching = !!value && value.emailIncludesDocuments && value.emailAttachesDocuments;
  const delivery: MessageDelivery | undefined = value
    ? {
        emailIncludesBody: value.emailIncludesBody,
        emailIncludesDocuments: value.emailIncludesDocuments,
        emailAttachesDocuments: attaching,
        ...(attaching && value.documentPassword
          ? { documentPassword: value.documentPassword }
          : {}),
        ...(value.saveForClient ? { saveForClient: true } : {}),
      }
    : undefined;
  return {
    preference: pref.data ?? null,
    value,
    delivery,
    set: (v: EmailChoicesValue) => {
      if (clientId) setEdit({ clientId, value: v });
    },
    /**
     * Review 3 F05: why this send can't go yet with these files (a locked PDF needs a valid
     * password), or null.
     */
    problem: (files: readonly ComposerFile[]): string | null => {
      if (!attaching || !value || !pref.data) return null;
      if (split(files, pref.data.attachmentMaxMb).locked.length === 0) return null;
      if (!value.documentPassword) return 'Enter the password that will lock the PDFs';
      const checked = DocumentPassword.safeParse(value.documentPassword);
      return checked.success ? null : (checked.error.issues[0]?.message ?? 'Check the password');
    },
    /** After a send: the next message starts from the (maybe just saved) preference. */
    reset: () => setEdit(undefined),
  };
}

const summary = (v: EmailChoicesValue) =>
  [
    'Email notice',
    v.emailIncludesBody ? 'with the text' : null,
    v.emailIncludesDocuments ? 'document links' : null,
    v.emailIncludesDocuments && v.emailAttachesDocuments ? 'protected PDFs' : null,
  ]
    .filter(Boolean)
    .join(', ');

/** The choices; `compact` folds them under a one-line summary (the conversation's composer). */
export function EmailChoices({
  choices,
  clientName,
  compact = false,
  files,
}: {
  choices: ReturnType<typeof useEmailChoices>;
  clientName?: string;
  compact?: boolean;
  /** The files chosen for this message, when the composer attaches any. */
  files?: readonly ComposerFile[];
}) {
  const { value, set, preference } = choices;
  if (!value || !preference) return null;
  const body = (
    <Fields
      value={value}
      set={set}
      preference={preference}
      clientName={clientName}
      files={files}
      problem={files ? choices.problem(files) : null}
    />
  );
  if (compact) {
    return (
      <details className="text-sm" data-testid="email-choices">
        <summary className="cursor-pointer text-xs font-medium text-muted">
          Email to the client: {summary(value)}
        </summary>
        <div className="mt-2">{body}</div>
      </details>
    );
  }
  return <div data-testid="email-choices">{body}</div>;
}

function Fields({
  value,
  set,
  preference,
  clientName,
  files,
  problem,
}: {
  value: EmailChoicesValue;
  set: (v: EmailChoicesValue) => void;
  preference: ClientMessagePreference;
  clientName?: string;
  files?: readonly ComposerFile[];
  problem: string | null;
}) {
  const attaching = value.emailIncludesDocuments && value.emailAttachesDocuments;
  const parts = files ? split(files, preference.attachmentMaxMb) : null;
  return (
    <fieldset className="flex flex-col gap-2 rounded-control border border-border p-3 text-sm">
      <legend className="px-1 text-xs font-semibold text-muted">Email to the client</legend>
      <p className="text-xs text-muted" data-testid="email-always">
        The message goes to their client portal, and they always get an email that it is waiting.
      </p>
      {preference.bodyAllowed ? (
        <Checkbox
          label="Include the text in the email"
          checked={value.emailIncludesBody}
          onChange={(e) => set({ ...value, emailIncludesBody: e.target.checked })}
        />
      ) : null}
      {value.emailIncludesBody ? (
        <p role="note" className="rounded-lg bg-warning-soft p-2 text-xs text-heading">
          {MESSAGE_BODY_EMAIL_WARNING}
        </p>
      ) : null}
      <Checkbox
        label="Link its documents in the email"
        checked={value.emailIncludesDocuments}
        onChange={(e) =>
          set({
            ...value,
            emailIncludesDocuments: e.target.checked,
            // The PDFs go only with their links.
            ...(e.target.checked ? {} : { emailAttachesDocuments: false, documentPassword: '' }),
          })
        }
      />
      <p className="text-xs text-muted">{MESSAGE_DOCUMENTS_AS_LINKS_NOTE}</p>
      {/* Review 3 F05: offered with the links only (a file goes only with its link). */}
      {value.emailIncludesDocuments ? (
        <Checkbox
          label="Attach PDFs, password protected"
          checked={attaching}
          onChange={(e) =>
            set({
              ...value,
              emailAttachesDocuments: e.target.checked,
              ...(e.target.checked ? {} : { documentPassword: '' }),
            })
          }
        />
      ) : null}
      {attaching ? (
        <div className="flex flex-col gap-2 pl-6" data-testid="protected-pdfs">
          <p role="note" className="rounded-lg bg-info-soft p-2 text-xs text-heading">
            {protectedPdfNote(preference.attachmentMaxMb)}
          </p>
          {parts && parts.locked.length > 0 ? (
            <Input
              label="Password for the PDFs *"
              type="password"
              autoComplete="new-password"
              value={value.documentPassword}
              error={value.documentPassword ? (problem ?? undefined) : undefined}
              hint="8 to 64 characters. Used for this message only; Firmivra never stores it."
              onChange={(e) => set({ ...value, documentPassword: e.target.value })}
            />
          ) : null}
          {parts && parts.locked.length + parts.linked.length > 0 ? (
            <ul className="flex flex-col gap-1 text-xs" data-testid="protected-pdf-files">
              {parts.locked.map((f) => (
                <li key={`locked-${f.fileName}`}>
                  <span className="font-medium text-heading">{f.fileName}</span>: attached, locked
                </li>
              ))}
              {parts.linked.map(({ file, reason }) => (
                <li key={`linked-${file.fileName}`}>
                  <span className="font-medium text-heading">{file.fileName}</span>: a portal link (
                  {reason})
                </li>
              ))}
            </ul>
          ) : files ? (
            <p className="text-xs text-muted">Attach PDFs to this message to send them locked.</p>
          ) : null}
        </div>
      ) : null}
      <Checkbox
        label={`Save as ${clientName ?? 'this client'}'s preference`}
        checked={value.saveForClient}
        onChange={(e) => set({ ...value, saveForClient: e.target.checked })}
      />
      {value.saveForClient && attaching ? (
        <p className="text-xs text-muted">The password is not saved; type it with each message.</p>
      ) : null}
    </fieldset>
  );
}
