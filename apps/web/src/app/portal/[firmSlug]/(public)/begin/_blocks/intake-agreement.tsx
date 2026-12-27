'use client';

import {
  INTAKE_SIGNING_ERRORS,
  IntakeSignatureInput,
  type IntakeAgreement,
  type IntakeAgreementBlock,
  type IntakeFormKey,
  type LegalAcceptanceInput,
  type LegalKind,
} from '@firmivra/types';
import { Badge, Button, Checkbox, Input, Modal, Tabs } from '@firmivra/ui';
import { Download, FileSignature, FileText, ShieldCheck } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { DrawPanel } from '../../../../../../components/esign/signature-pad';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { portalAuth } from '../../../../../../lib/auth';
import { useApiQuery } from '../../../../../../lib/query';
import { AgreementText } from './agreement-text';
import { SectionPanel } from './form-blocks';
import { localToday } from './intake-values';

/** What the signer has entered so far; the block itself comes from R14's public agreements. */
export interface AgreementState {
  /** `${agreementId}:${version}:${key}` of each ticked box (a newer version needs new ticks). */
  ticked: string[];
  acceptLegal: boolean;
  printedName: string;
  /** Intake guide A SH-04.1: signed by typing or by drawing; each keeps what it holds. */
  method: 'TYPED' | 'DRAWN';
  typedSignature: string;
  /** The drawing as a PNG data URL. */
  drawnPng: string | null;
  title: string;
}

export const emptyAgreement: AgreementState = {
  ticked: [],
  acceptLegal: false,
  printedName: '',
  method: 'TYPED',
  typedSignature: '',
  drawnPng: null,
  title: '',
};

const tickKey = (a: { agreementId: string; version: number }, key: string) =>
  `${a.agreementId}:${a.version}:${key}`;

/** One space between words, as the API compares names (a no-break space counts as a space). */
const oneLine = (name: string) => name.replace(/\s+/gu, ' ').trim();

/**
 * The signature the submit sends (R14's IntakeSignatureInput), or the message to show when it is
 * not complete: every required box ticked, the Terms and Privacy accepted when the firm asks,
 * and the typed signature matching the printed name.
 */
export function agreementSignature(
  block: IntakeAgreementBlock,
  a: AgreementState,
): { signature: IntakeSignatureInput } | { error: string } {
  // Intake Forms Review 3 (R3/Appt-R10): nothing published to sign is never sent as an empty
  // signature (the API refused it with "Sign the agreement first").
  if (!block.ready || block.agreements.length === 0)
    return { error: INTAKE_SIGNING_ERRORS.NO_INTAKE_AGREEMENT };
  const missing = block.agreements.some((g) =>
    g.acknowledgments.some((k) => k.required && !a.ticked.includes(tickKey(g, k.key))),
  );
  if (missing) return { error: 'Please tick each required box to continue.' };
  if (block.legal && !a.acceptLegal) {
    return { error: 'Please accept the Terms of Service and Privacy Policy to continue.' };
  }
  if (a.method === 'DRAWN' && !a.drawnPng) {
    return { error: 'Please draw your signature to continue.' };
  }
  const signature: IntakeSignatureInput = {
    agreements: block.agreements.map((g) => ({
      agreementId: g.agreementId,
      version: g.version,
      bodySha256: g.bodySha256,
    })),
    acknowledgments: block.agreements.flatMap((g) =>
      g.acknowledgments
        .filter((k) => a.ticked.includes(tickKey(g, k.key)))
        .map((k) => ({ agreementId: g.agreementId, key: k.key })),
    ),
    acceptLegal:
      block.legal && a.acceptLegal
        ? { termsVersion: block.legal.terms.version, privacyVersion: block.legal.privacy.version }
        : null,
    signer:
      a.method === 'DRAWN'
        ? {
            printedName: oneLine(a.printedName),
            method: 'DRAWN',
            imagePng: (a.drawnPng ?? '').replace(/^data:image\/png;base64,/, ''),
          }
        : {
            printedName: oneLine(a.printedName),
            method: 'TYPED',
            typedSignature: oneLine(a.typedSignature),
          },
    title: a.title.trim() || null,
  };
  const checked = IntakeSignatureInput.safeParse(signature);
  if (!checked.success) {
    return { error: checked.error.issues[0]?.message ?? 'Type your name exactly as printed.' };
  }
  return { signature };
}

/**
 * Appointments Review 4 (R10): a submit with nothing to sign (the firm turned the service's client
 * agreement off) still sends the Terms and Privacy acceptance when the firm asks for it (the
 * block's `legal`), or the message to show when it isn't ticked. Undefined: none asked.
 */
export function legalAcceptance(
  block: IntakeAgreementBlock | undefined,
  a: AgreementState,
): { acceptLegal: LegalAcceptanceInput | undefined } | { error: string } {
  if (!block?.legal) return { acceptLegal: undefined };
  if (!a.acceptLegal) {
    return { error: 'Please accept the Terms of Service and Privacy Policy to continue.' };
  }
  return {
    acceptLegal: {
      termsVersion: block.legal.terms.version,
      privacyVersion: block.legal.privacy.version,
    },
  };
}

const usDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : iso;
};

function AgreementCard({
  firmSlug,
  agreement,
  viewFull,
}: {
  firmSlug: string;
  agreement: IntakeAgreement;
  viewFull: boolean;
}) {
  const [pdfError, setPdfError] = useState('');
  const [open, setOpen] = useState(false);
  async function download() {
    setPdfError('');
    try {
      const link = await api
        .publicAgreements(firmSlug)
        .downloadPdf(agreement.agreementId, agreement.version);
      window.location.assign(link.url);
    } catch {
      setPdfError("The PDF couldn't be opened. Please try again.");
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-heading">{agreement.title}</p>
        <div className="flex flex-wrap gap-2">
          {viewFull && (
            <Button variant="outline" onClick={() => setOpen(true)} className="text-sm! sm:min-h-7">
              <FileText aria-hidden="true" className="size-4" />
              View Full Agreement
            </Button>
          )}
          {agreement.pdf.available && (
            <Button
              variant="outline"
              onClick={() => void download()}
              className="text-sm! sm:min-h-7"
            >
              <Download aria-hidden="true" className="size-4" />
              Download original (PDF)
            </Button>
          )}
        </div>
      </div>
      {viewFull && (
        <Modal open={open} title={agreement.title} onClose={() => setOpen(false)}>
          {open && (
            <div className="text-sm">
              <AgreementText body={agreement.bodyMarkdown} />
            </div>
          )}
        </Modal>
      )}
      {agreement.effectiveDate && (
        <p className="text-sm text-muted">Effective {usDate(agreement.effectiveDate)}</p>
      )}
      {pdfError && (
        <p role="alert" className="text-sm text-danger">
          {pdfError}
        </p>
      )}
      <div
        tabIndex={0}
        role="region"
        aria-label={agreement.title}
        className="max-h-36 overflow-y-auto rounded-control border border-folder-border bg-surface p-3 text-sm"
      >
        <AgreementText body={agreement.bodyMarkdown} />
      </div>
    </div>
  );
}

/** AT-07.3: "Tax return: Both", so the client sees which return the agreement is signed for. */
function ReturnType({ value }: { value: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="agreement-return-type">
      <span className="font-semibold text-heading">Tax return:</span>
      <Badge tone="info">{value}</Badge>
    </p>
  );
}

/** One agreement's boxes, under its title when several agreements are signed at once. */
function AcknowledgmentBoxes({
  agreement,
  named,
  value,
  onChange,
}: {
  agreement: IntakeAgreement;
  named: boolean;
  value: AgreementState;
  onChange: (value: AgreementState) => void;
}) {
  if (agreement.acknowledgments.length === 0) return null;
  return (
    <div className="space-y-2">
      {named && <p className="text-sm font-semibold text-heading">{agreement.title}</p>}
      {agreement.acknowledgments.map((k) => {
        const id = tickKey(agreement, k.key);
        return (
          <div key={k.key}>
            <Checkbox
              label={`${k.label}${k.required ? ' *' : ''}`}
              className="gap-2! text-sm! sm:min-h-6"
              checked={value.ticked.includes(id)}
              onChange={(event) =>
                onChange({
                  ...value,
                  ticked: event.target.checked
                    ? [...value.ticked, id]
                    : value.ticked.filter((t) => t !== id),
                })
              }
            />
            {k.text && k.text !== k.label && (
              <p className="ml-6 whitespace-pre-line text-sm text-muted">{k.text}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "Your Signature": typed or drawn with a mouse, finger or pen (Payroll's Confirm & Sign). */
function SignatureField({
  value,
  onChange,
}: {
  value: AgreementState;
  onChange: (value: AgreementState) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef} data-testid="intake-signature" className="[&_[role=tabpanel]]:py-2">
      <p className="mb-1 text-sm font-semibold text-heading">
        Your Signature <span className="text-danger">*</span>
      </p>
      <Tabs
        variant="segmented"
        label="How to sign"
        value={value.method}
        onChange={(id) => onChange({ ...value, method: id === 'DRAWN' ? 'DRAWN' : 'TYPED' })}
        items={[
          {
            id: 'TYPED',
            label: 'Type',
            content: (
              <Input
                label="Signature (type your full name) *"
                value={value.typedSignature}
                onChange={(event) => onChange({ ...value, typedSignature: event.target.value })}
                className="font-display text-lg italic"
              />
            ),
          },
          {
            id: 'DRAWN',
            label: 'Draw',
            content: (
              <DrawPanel
                label="signature"
                inkFrom={rootRef}
                initial={value.drawnPng}
                onChange={(drawnPng) => onChange({ ...value, drawnPng })}
              />
            ),
          },
        ]}
      />
    </div>
  );
}

/**
 * The review step's agreements and signature (R14): the firm's current agreements for this form,
 * in full with its PDF original, then Payroll's "Confirm & Sign" (Intake guide A SH-04.1): each
 * agreement's boxes, the Terms and Privacy acceptance when the firm has published both, the name,
 * the date and the typed or drawn signature.
 */
export function AgreementPanel({
  firmSlug,
  block,
  failed,
  onRetry,
  form,
  value,
  onChange,
  error,
  title = 'Service Agreement',
  returnType = null,
  stacked = false,
  viewFull = false,
  confirm,
}: {
  firmSlug: string;
  block: IntakeAgreementBlock | undefined;
  failed: boolean;
  onRetry: () => void;
  form: IntakeFormKey;
  value: AgreementState;
  onChange: (value: AgreementState) => void;
  error: string;
  /** The panel's title, as the form's mockup words it. */
  title?: string | undefined;
  /** AT-07.3: the return the client asked for (`returnTypeLabel`), shown beside the agreement. */
  returnType?: string | null;
  /** The signature fields one under another (the agreement in a narrow column). */
  stacked?: boolean;
  /** A button that opens each agreement's whole text in a window (TP-03.1). */
  viewFull?: boolean | undefined;
  /** The form's own confirmations, between the agreement and the signature (PS-03.2). */
  confirm?: ReactNode;
}) {
  const [today] = useState(() => usDate(localToday()));
  if (!block && failed) {
    return (
      <SectionPanel title={title} className="mt-3">
        <p role="alert" className="text-sm text-danger">
          The agreement couldn&apos;t be loaded.
        </p>
        <Button variant="outline" onClick={onRetry} className="mt-2">
          Try again
        </Button>
      </SectionPanel>
    );
  }
  if (!block) {
    return (
      <SectionPanel title={title} className="mt-3">
        <p className="text-sm text-muted" role="status">
          Loading the agreement…
        </p>
      </SectionPanel>
    );
  }
  // Intake Forms Review 3 (R3/Appt-R10): with no published agreement, never signature fields
  // without an agreement to read.
  if (!block.ready || block.agreements.length === 0) {
    return (
      <SectionPanel title={title} className="mt-3">
        <p role="alert" className="text-sm text-danger" data-testid="agreement-not-ready">
          This form can&apos;t be submitted yet: the firm hasn&apos;t published an agreement for
          this service. Your answers are saved; please contact the firm.
        </p>
        {returnType && <ReturnType value={returnType} />}
      </SectionPanel>
    );
  }
  const number = /^(\d+)\. /.exec(title)?.[1];
  const only = block.agreements.length === 1 ? block.agreements[0] : undefined;
  return (
    <>
      <SectionPanel
        title={title}
        subtitle="Please read the agreement in full, then sign below."
        badge={<FileSignature className="size-6" />}
        className="mt-3"
      >
        <div className="space-y-4">
          {returnType && <ReturnType value={returnType} />}
          {block.agreements.map((a) => (
            <AgreementCard
              key={a.agreementId}
              firmSlug={firmSlug}
              agreement={a}
              viewFull={viewFull}
            />
          ))}
        </div>
      </SectionPanel>
      <SectionPanel
        title={number ? `${Number(number) + 1}. Confirm & Sign` : 'Confirm & Sign'}
        subtitle={`By signing below, you agree to the terms of ${only ? `the ${only.title}` : 'the agreements above'}.`}
        badge={<ShieldCheck className="size-6" />}
        className="mt-3"
      >
        <div className="space-y-4" data-testid="confirm-sign">
          {block.agreements.map((a) => (
            <AcknowledgmentBoxes
              key={a.agreementId}
              agreement={a}
              named={!only}
              value={value}
              onChange={onChange}
            />
          ))}
          {confirm}
          {block.legal && (
            <LegalAcceptanceField
              firmSlug={firmSlug}
              checked={value.acceptLegal}
              onChange={(acceptLegal) => onChange({ ...value, acceptLegal })}
            />
          )}
          <div
            className={`grid gap-2 [&_label]:text-sm ${stacked ? 'sm:grid-cols-2' : form === 'ANNUAL_TAX' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}
          >
            <Input
              label="Full Name *"
              autoComplete="name"
              value={value.printedName}
              onChange={(event) => onChange({ ...value, printedName: event.target.value })}
            />
            {form !== 'ANNUAL_TAX' && (
              <Input
                label="Title / Position"
                autoComplete="organization-title"
                value={value.title}
                onChange={(event) => onChange({ ...value, title: event.target.value })}
              />
            )}
            <div className="text-sm">
              <p className="font-medium text-firm-primary">Date</p>
              <p className="mt-1">{today}</p>
            </div>
          </div>
          <SignatureField value={value} onChange={onChange} />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </SectionPanel>
    </>
  );
}

/**
 * The Terms and Privacy acceptance: the box and the two policies to read. Inside the agreement
 * panel, or on its own when nothing is signed (Appointments Review 4, R10).
 */
export function LegalAcceptanceField({
  firmSlug,
  checked,
  onChange,
}: {
  firmSlug: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const [legalKind, setLegalKind] = useState<LegalKind | null>(null);
  return (
    <div data-testid="legal-acceptance">
      <Checkbox
        label="I accept the Terms of Service and Privacy Policy. *"
        className="gap-2! text-sm! sm:min-h-6"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <p className="ml-6 text-sm">
        Read the{' '}
        <button type="button" className="underline" onClick={() => setLegalKind('terms')}>
          Terms of Service
        </button>{' '}
        and the{' '}
        <button type="button" className="underline" onClick={() => setLegalKind('privacy')}>
          Privacy Policy
        </button>
        .
      </p>
      <Modal
        open={legalKind !== null}
        title={legalKind === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
        onClose={() => setLegalKind(null)}
      >
        {legalKind && <LegalText firmSlug={firmSlug} kind={legalKind} />}
      </Modal>
    </div>
  );
}

/** The firm's Terms or Privacy Policy, as the portal footer shows them (the current version). */
function LegalText({ firmSlug, kind }: { firmSlug: string; kind: LegalKind }) {
  const query = useApiQuery(['portal-legal', firmSlug, kind], () =>
    portalAuth(firmSlug).legal(kind),
  );
  return (
    <PageState
      query={query}
      empty="No policy has been published."
      isEmpty={(doc) => !doc.body.trim()}
    >
      {(doc) => (
        <div className="text-sm">
          <p className="text-sm text-muted">Version {doc.version}</p>
          <AgreementText body={doc.body} />
        </div>
      )}
    </PageState>
  );
}
