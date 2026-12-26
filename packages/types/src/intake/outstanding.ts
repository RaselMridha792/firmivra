import { shownIntakeKeys } from './answers.js';
import { fillIntakeText, type IntakeField, type IntakeFormDefinition } from './definition.js';

// Intake guide B BK-02.2 (and guide A AT-07.2): the documents a form asks for that have no file yet.
// The client's review and the firm's submitted form list them by this one rule.

/**
 * What an upload question without a file still leaves open: the client's reason when they said
 * they don't have the document, `reason: null` for an expected document with neither. Null when
 * nothing is outstanding: a file is there, or the document is optional and nothing was said.
 */
export function outstandingUpload(
  field: Extract<IntakeField, { type: 'upload' }>,
  answer: unknown,
  received: boolean,
): { notAvailable: boolean; reason: string | null } | null {
  if (received) return null;
  const said = (answer ?? {}) as { notAvailable?: unknown; reason?: unknown };
  if (said.notAvailable === true) {
    const reason = typeof said.reason === 'string' ? said.reason.trim() : '';
    return { notAvailable: true, reason: reason || null };
  }
  return field.required ? { notAvailable: false, reason: null } : null;
}

export interface OutstandingDocument {
  /** The upload question. */
  key: string;
  /** Its label, `{taxYear}` filled in when known. */
  label: string;
  /** The client said they don't have it. */
  notAvailable: boolean;
  /** Why, in the client's words. */
  reason: string | null;
}

/**
 * Every shown upload question still without a file, in the form's order. `received`: the slots
 * with a file that counts (COUNTED_UPLOAD_STATUSES). A document the form lets the client bring
 * later (`optionalWhen`) is still expected, so it is listed.
 */
export function outstandingDocuments(
  definition: IntakeFormDefinition,
  answers: Readonly<Record<string, unknown>>,
  received: ReadonlySet<string>,
  values: { taxYear?: number | null } = {},
): OutstandingDocument[] {
  const { fields: shown } = shownIntakeKeys(definition, answers);
  return definition.steps
    .flatMap((step) => step.sections)
    .flatMap((section) => section.fields)
    .flatMap((f) => {
      if (f.type !== 'upload' || !shown.has(f.key)) return [];
      const open = outstandingUpload(f, answers[f.key], received.has(f.key));
      return open ? [{ key: f.key, label: fillIntakeText(f.label, values), ...open }] : [];
    });
}
