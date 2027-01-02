import { createHash } from 'node:crypto';
import type { EsignField } from '@firmivra/types';

/** What a packet is made of, as the correction compares it (FS-N12). */
export interface PacketFacts {
  /** Hex SHA-256 of the composed packet as sent. */
  packetSha256: string;
  /** The files in position order, by their own hash. */
  documents: readonly { id: string; sha256: string }[];
  /** The recipients in position order (fields name them by id). */
  recipients: readonly { id: string }[];
  /** The fields in position order, with the sender's values in plain text (never stored here). */
  fields: readonly EsignField[];
}

/** Ids on the revision of what changed; counts of what was taken away. Never a value. */
export interface CorrectionScope {
  documents: string[];
  removedDocuments: number;
  fields: string[];
  removedFields: number;
  senderValues: string[];
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * Where a field is and what it asks, with its recipient by position (ids differ between the
 * original and its revision). The sender's value is left out: it is compared on its own.
 */
function layout(f: EsignField, recipients: PacketFacts['recipients']) {
  const {
    id: _id,
    recipientId,
    value: _value,
    filled: _filled,
    ...rest
  } = f as EsignField & {
    filled?: unknown;
  };
  const who = recipientId === null ? null : recipients.findIndex((r) => r.id === recipientId);
  return JSON.stringify(Object.entries({ ...rest, who }).sort(([a], [b]) => a.localeCompare(b)));
}

const senderValue = (f: EsignField) => (f.recipientId === null ? sha(String(f.value ?? '')) : '');

/**
 * One hash for the whole packet: the composed file, each file's hash, each field's layout and a
 * hash of each sender value. Two packets with the same text and boxes hash the same.
 */
export function packetHash(p: PacketFacts): string {
  return sha(
    JSON.stringify({
      packet: p.packetSha256,
      documents: p.documents.map((d) => d.sha256),
      fields: p.fields.map((f) => [layout(f, p.recipients), senderValue(f)]),
    }),
  );
}

/** What the revision changed against the original, matched by position. */
export function correctionScope(before: PacketFacts, after: PacketFacts) {
  const scope: CorrectionScope = {
    documents: after.documents
      .filter((d, i) => before.documents[i]?.sha256 !== d.sha256)
      .map((d) => d.id),
    removedDocuments: Math.max(0, before.documents.length - after.documents.length),
    fields: after.fields
      .filter((f, i) => {
        const old = before.fields[i];
        return !old || layout(old, before.recipients) !== layout(f, after.recipients);
      })
      .map((f) => f.id),
    removedFields: Math.max(0, before.fields.length - after.fields.length),
    senderValues: after.fields
      .filter((f, i) => {
        const old = before.fields[i];
        return f.recipientId === null && (!old || senderValue(old) !== senderValue(f));
      })
      .map((f) => f.id),
  };
  return { scope, beforeSha256: packetHash(before), afterSha256: packetHash(after) };
}

/** The counts the detail page shows. */
export const changedCounts = (s: CorrectionScope) => ({
  documents: s.documents.length + s.removedDocuments,
  fields: s.fields.length + s.removedFields,
  senderValues: s.senderValues.length,
});
