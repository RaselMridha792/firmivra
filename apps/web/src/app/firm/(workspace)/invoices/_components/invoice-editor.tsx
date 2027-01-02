'use client';

import {
  ApiRequestError,
  CreateInvoiceRequest,
  INVOICE_ERRORS,
  type Invoice,
  INVOICE_LIMITS,
  invoiceTotals,
  UpdateInvoiceRequest,
  offeredPaymentTerms,
  PaymentTerm,
  paymentTermDays,
  paymentTermLabel,
  recurrenceLocked,
} from '@firmivra/types';
import { Button, Checkbox, Input, Modal, Select, Textarea } from '@firmivra/ui';
import {
  Bank,
  Calculator,
  Clock,
  CreditCard,
  Globe,
  Info,
  Money,
  PaperPlaneTilt,
  Plus,
  FloppyDisk,
  Trash,
  FilePlus,
  FileText,
  GearSix,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { type PickedTemplate, TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { ORIGIN_PARAM, safeOrigin } from '../../../../../lib/origin';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { LeaveGuard } from '../../../../../components/leave-guard';
import {
  card,
  dayText,
  INV_KEY,
  linkBtn,
  useFirmToday,
  money,
  outlined,
  primary,
  quiet,
  toCents,
  canEditInvoice,
} from './inv-shared';
import { InvoiceAttachments } from './invoice-attachments';
import { flashSaved } from './invoice-flash';
import { type SendAction, SendInvoiceDialog, type SendTarget } from './invoice-send-dialog';
import { attachedText, InvoiceDocument, issuerOf } from './invoice-preview';
import { InvoiceServicePlan, type PlanLine } from './invoice-service-plan';
import { startingNote } from './starting-note';
import {
  RecurringCard,
  recurringBody,
  recurringDraftOf,
  LockedRecurringCard,
  upcomingDays,
} from './recurring-card';

/** Where a problem shows: the form's own key for a request field (`lines.0.quantity`: `qty0`). */
function errorKey(path: readonly PropertyKey[]): string {
  const [field, index, sub] = path;
  const row = typeof index === 'number' ? index : /^\d+$/.test(String(index)) ? Number(index) : -1;
  if (field === 'lines' && row >= 0) {
    return `${sub === 'description' ? 'desc' : sub === 'quantity' ? 'qty' : 'rate'}${row}`;
  }
  if (field === 'recurring')
    return index === undefined ? 'recurring' : `recurring.${String(index)}`;
  const key = String(field ?? 'form');
  return key === 'lines' ? 'form' : key;
}

const ERROR_LABELS: Record<string, string> = {
  client: 'Client',
  reason: 'Reason for the change',
  dueOn: 'Due Date',
  scheduledFor: 'Send On',
  paymentTerms: 'Payment Terms',
  discountCents: 'Discount',
  discountReason: 'Discount reason',
  taxRateId: 'Tax rate',
  notesToClient: 'Notes to client',
  internalNote: 'Internal note',
  documentIds: 'Attachments',
  assignedUserId: 'Assigned Staff',
  templateId: 'Invoice template',
  engagementId: 'Service',
  serviceId: 'Service',
  form: 'Line items',
};
/** The field's name for the list of problems ("Line 2 quantity", "Due Date"). */
function errorLabel(key: string): string {
  const line = /^(desc|qty|rate)(\d+)$/.exec(key);
  if (line) {
    const what = line[1] === 'desc' ? 'description' : line[1] === 'qty' ? 'quantity' : 'rate';
    return `Line ${Number(line[2]) + 1} ${what}`;
  }
  if (key.startsWith('recurring')) return 'Recurring';
  return ERROR_LABELS[key] ?? 'Invoice';
}

interface LineDraft {
  key: number;
  description: string;
  quantity: string;
  rate: string;
  /** The Services & Pricing offering the line came from; '' for a custom one-time item. */
  serviceId: string;
  /**
   * Invoices Review 3 R03: the package or plan the line bills (Services & Pricing), kept on the
   * saved line with its name; '' for a service or a custom item.
   */
  packageId: string;
  /** The name a saved line keeps for its package, for one the catalog no longer lists. */
  packageName: string;
  /** IP-F03: the invoice's tax rate applies to this line. */
  taxable: boolean;
}
let nextKey = 1;
const blankLine = (): LineDraft => ({
  key: nextKey++,
  description: '',
  quantity: '1',
  rate: '',
  serviceId: '',
  packageId: '',
  packageName: '',
  taxable: false,
});
/** "tax rates, invoice templates and payment terms". */
const listed = new Intl.ListFormat('en-GB', { type: 'conjunction' });
/** 825 basis points: "8.25%". */
const pct = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
const centsText = (cents: number) => (cents / 100).toFixed(2);
/** I-N02: the Payment Terms choice for a due date picked by hand (sent as no terms). */
const CUSTOM = 'custom';
/** I-N01: the header Service's value for a catalog service (an engagement's is its own id). */
const CATALOG = 'catalog:';
/** R03: a package or plan in a selector, beside the services' own ids. */
const PACKAGE = 'package:';
/** `/invoices/new?copyFrom=<id>`: start a new invoice from a copy of that one (Duplicate). */
export const COPY_PARAM = 'copyFrom';
/** The due date for terms, counted from the day the invoice is sent (Send On, else the firm's today). */
function dueFor(terms: PaymentTerm, sendOn: string, today: string): string {
  const from = sendOn && sendOn > today ? sendOn : today;
  const due = new Date(`${from}T12:00:00Z`);
  due.setUTCDate(due.getUTCDate() + (paymentTermDays(terms) ?? 0));
  return due.toISOString().slice(0, 10);
}

/**
 * /invoices/new (and ?copyFrom=<id> to start from a copy) and /invoices/[invoiceId]/edit: the
 * design's Create Invoice page. A draft is saved; Send Invoice saves it and sends it. `from` is
 * never read here: it is the way back (lib/origin.ts), as + New and the quick actions send it.
 */
export function InvoiceEditor({ invoiceId }: { invoiceId?: string }) {
  const params = useSearchParams();
  const from = invoiceId ?? params.get(COPY_PARAM) ?? undefined;
  const source = useApiQuery([...INV_KEY, 'one', from], () =>
    from ? api.invoices.get(from) : Promise.resolve(null),
  );
  // The firm's calendar day, which Send On, the due date and the terms count from (never the
  // computer's day); the form waits until it is known.
  const today = useFirmToday();
  if (from && source.isError) {
    return (
      <p role="alert" className={quiet}>
        This invoice is not available.{' '}
        <Link href="/invoices" className="text-link">
          Back to invoices
        </Link>
      </p>
    );
  }
  if ((from && !source.data) || !today) return <p className={quiet}>Loading the invoice…</p>;
  // I-N06: a draft, a scheduled invoice, or a sent one with nothing paid is edited here.
  if (invoiceId && source.data && !canEditInvoice(source.data)) {
    return (
      <p role="alert" className={quiet}>
        {source.data.number} has a payment on it, or is paid or canceled, so it can no longer be
        changed.{' '}
        <Link href={`/invoices/${invoiceId}`} className="text-link">
          View the invoice
        </Link>
      </p>
    );
  }
  return (
    <EditorForm
      key={from ?? 'new'}
      invoiceId={invoiceId}
      source={source.data ?? null}
      today={today}
    />
  );
}

/**
 * The form, filled from the draft being edited or the invoice being copied (`source`). `today`:
 * the firm's calendar day.
 */
function EditorForm({
  invoiceId,
  source,
  today,
}: {
  invoiceId?: string;
  source: Invoice | null;
  today: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const clients = useApiQuery(['clients', 'invoice-picker'], () =>
    api.clients.list({ limit: 100 }),
  );
  const payments = useApiQuery([...INV_KEY, 'payments-enabled'], () =>
    api.invoices.list({ limit: 1 }),
  );
  const editing = invoiceId ? source : null;
  // I-N06: a scheduled invoice, or a sent one with nothing paid, changes on the same number with
  // a reason. Invoices Review 3 R02: a sent one is saved with Save Only (the client is told
  // nothing) or Save & Notify (the updated invoice goes to the client), two buttons, never a box.
  const correcting = !!editing && editing.status !== 'DRAFT';
  const sentOne = editing?.status === 'OPEN';
  const [reason, setReason] = useState('');
  const [clientId, setClientId] = useState(source?.client.id ?? '');
  const [engagementId, setEngagementId] = useState(editing?.service?.id ?? '');
  // I-N01: a catalog service the client isn't enrolled in (saving adds it as Requested), and its plan.
  const [catalogId, setCatalogId] = useState('');
  const [plan, setPlan] = useState('');
  // I-N01 (a): the plan shown for an enrolled engagement; null until chosen here (its own plan).
  const [enrolledPlan, setEnrolledPlan] = useState<string | null>(null);
  const [scheduledFor, setScheduledFor] = useState(editing?.scheduledFor ?? '');
  const [dueOn, setDueOn] = useState(editing?.dueOn ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() =>
    source
      ? source.lines.map((l) => ({
          key: nextKey++,
          description: l.description,
          quantity: String(l.quantity),
          rate: centsText(l.unitAmountCents),
          serviceId: '',
          packageId: l.package?.id ?? '',
          packageName: l.package?.name ?? '',
          taxable: l.taxable,
        }))
      : [blankLine()],
  );
  const [discountKind, setDiscountKind] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [discount, setDiscount] = useState(() =>
    source?.discountCents ? centsText(source.discountCents) : '',
  );
  const [discountReason, setDiscountReason] = useState(editing?.discountReason ?? '');
  // IP-F03: the firm's own tax rates, staff and templates (never fixed ones), and the files.
  const taxRates = useApiQuery(['invoice-tax-rates'], () => api.paymentPreferences.taxRates());
  const templates = useApiQuery(['invoice-templates'], () => api.paymentPreferences.templates());
  const team = useApiQuery(['team', 'invoice-staff'], () => api.team.list());
  // '' is no tax: an invoice saved without a rate stays without one.
  const [taxRateId, setTaxRateId] = useState<string | null>(
    editing ? (editing.taxRateId ?? '') : null,
  );
  const [templateId, setTemplateId] = useState<string | null>(
    editing ? (editing.template?.id ?? '') : null,
  );
  const [assignedUserId, setAssignedUserId] = useState(editing?.assignedTo?.userId ?? '');
  const [documentIds, setDocumentIds] = useState<string[]>(
    () => editing?.attachments.map((a) => a.documentId) ?? [],
  );
  // A new invoice starts from the firm's default rate and template.
  const rateId = taxRateId ?? taxRates.data?.items.find((r) => r.isDefault)?.id ?? '';
  const chosenRate = taxRates.data?.items.find((r) => r.id === rateId) ?? null;
  const keptRate = editing?.tax && editing.taxRateId === rateId ? editing.tax : null;
  const rateBps = chosenRate?.rateBps ?? keptRate?.rateBps ?? 0;
  const rateName = chosenRate?.name ?? keptRate?.name ?? '';
  const template = templateId ?? templates.data?.items.find((t) => t.isDefault)?.id ?? '';
  const chosenTemplate = templates.data?.items.find((t) => t.id === template) ?? null;
  const staff = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  // IP-F02: the terms (the due date follows them unless typed), the note to the client and the
  // firm's internal note, which never reaches the client.
  const prefs = useApiQuery(['payment-preferences'], () => api.paymentPreferences.get());
  // I-N02 (Review 2): 'custom' is a due date chosen by hand, with no terms shown to the client.
  const [paymentTerms, setPaymentTerms] = useState<PaymentTerm | typeof CUSTOM | ''>(
    editing ? (editing.paymentTerms ?? CUSTOM) : '',
  );
  const terms = paymentTerms || prefs.data?.invoiceDefaults.defaultTerms || 'net_14';
  // The four standard terms and the firm's own; a draft keeps terms the firm has since removed.
  const offered = offeredPaymentTerms(prefs.data?.invoiceDefaults.customTermDays ?? []);
  const termOptions = terms === CUSTOM || offered.includes(terms) ? offered : [...offered, terms];
  // R16: a new invoice (a copy too) starts with the firm's Default memo as its note to the client,
  // printed on the invoice, unless its template has its own memo (startingNote); null until typed
  // here, as the terms above.
  const [notesToClient, setNotesToClient] = useState<string | null>(
    editing ? (editing.notesToClient ?? '') : null,
  );
  const [savedNotes, setSavedNotes] = useState<string>();
  const note =
    notesToClient ??
    startingNote({
      templateMemo: chosenTemplate?.memo,
      defaultMemo: prefs.data?.invoiceDefaults.defaultMemo,
      saved: savedNotes,
    });
  const notes = note ?? '';
  const [notesTemplate, setNotesTemplate] = useState<PickedTemplate | null>(null);
  const [internalNote, setInternalNote] = useState(editing?.internalNote ?? '');
  const [previewing, setPreviewing] = useState(false);
  // IP-F04: the tip appears while Settings > Payments has it on (a draft keeps its own). Invoices
  // Review 2 I-D01: no invoice asks for payment before its due date (withdrawn). R08: the email is
  // set here only when correcting an invoice; a draft's channel is chosen by the button that sends
  // it, so its save never names one, and Schedule Send starts from email until one was chosen.
  const [emailClient, setEmailClient] = useState(editing?.emailClient ?? true);
  const [allowTip, setAllowTip] = useState(editing?.allowTip ?? false);
  const tipOffered = !!prefs.data?.taxesAndFees.tippingEnabled || !!editing?.allowTip;
  // IP-F05: off keeps a one-time invoice; on, the schedule starts the day the invoice opens.
  const [recurring, setRecurring] = useState(() => recurringDraftOf(editing?.recurring));
  // R05: once its schedule started, or once a one-time invoice was scheduled or sent, an edit
  // changes this invoice alone and never names a schedule.
  const lockedRecurring = editing && recurrenceLocked(editing) ? editing : null;
  const repeats = recurring.on && !lockedRecurring;
  const startOn = scheduledFor && scheduledFor > today ? scheduledFor : today;
  // I-N02: every term counts from the day the invoice is sent (Send On, else today), and the due
  // date follows Send On when it changes; a due date typed by hand is a custom one.
  const shownDue =
    dueOn || (!editing && terms !== CUSTOM ? dueFor(terms, scheduledFor, today) : '');
  const chooseTerms = (next: PaymentTerm | typeof CUSTOM) => {
    setPaymentTerms(next);
    if (next !== CUSTOM) setDueOn(dueFor(next, scheduledFor, today));
  };
  const chooseSendOn = (next: string) => {
    setScheduledFor(next);
    if (terms !== CUSTOM) setDueOn(dueFor(terms, next, today));
  };
  const chooseDue = (next: string) => {
    setDueOn(next);
    if (terms !== CUSTOM && next !== dueFor(terms, scheduledFor, today)) setPaymentTerms(CUSTOM);
  };
  // A new invoice starts from the firm's default tax rate, template, terms and memo, so it is not
  // saved before they are known: it would be kept without them.
  const missing = editing
    ? []
    : [
        { what: 'tax rates', query: taxRates },
        { what: 'invoice templates', query: templates },
        { what: 'payment terms', query: prefs },
      ].filter((d) => d.query.data === undefined);
  const failed = missing.filter((d) => d.query.isError);
  const held = missing.length > 0;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  // Invoices Review 3 R08: Send to Client, Publish to Portal and Schedule Send save the draft and
  // then ask (SendInvoiceDialog) before anything goes out. `savedId` is that draft, so saving
  // again changes it instead of making a second one.
  const [savedId, setSavedId] = useState(invoiceId);
  const [sending, setSending] = useState<{ target: SendTarget; action: SendAction } | null>(null);
  const [draftNote, setDraftNote] = useState('');
  // Invoices R05 (the lead's Dec 25 answer): a one-time $0.00 draft is kept only after an explicit
  // "Save $0 invoice"; it still can't be sent.
  const [zeroAsk, setZeroAsk] = useState(false);
  // Invoices Review 3 R19: what is typed here and not saved yet. Back, Cancel, the menu and closing
  // the tab ask before it is lost (LeaveGuard, the Back bar); a save makes it the saved state.
  const snapshot = JSON.stringify({
    clientId,
    engagementId,
    catalogId,
    plan,
    enrolledPlan,
    scheduledFor,
    dueOn,
    lines: lines.map((l) => [
      l.description,
      l.quantity,
      l.rate,
      l.serviceId,
      l.packageId,
      l.taxable,
    ]),
    discountKind,
    discount,
    discountReason,
    taxRateId,
    templateId,
    assignedUserId,
    documentIds,
    paymentTerms,
    notesToClient,
    internalNote,
    emailClient,
    allowTip,
    recurring,
    reason,
  });
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  useUnsavedChanges(snapshot !== savedSnapshot && !busy);
  const future = !!scheduledFor && scheduledFor > today;
  const services = useApiQuery(['engagements', clientId], () =>
    clientId ? api.engagements.listForClient(clientId) : Promise.resolve([]),
  );
  // IP-F01: every active offering the member may see in Services & Pricing, for any client; the
  // client's assigned ones first and marked. A member without Services & Pricing gets custom
  // lines only.
  const catalog = useApiQuery(['catalog-services', 'invoice-lines'], () =>
    api.servicesPricing.services({ status: 'active', pageSize: 100, sort: 'name' }),
  );
  // Invoices Review 3 R03: every active package and plan of the firm too, whatever the client is
  // assigned: both selectors offer them, and a line keeps the one it bills.
  const packageList = useApiQuery(['catalog-packages', 'invoice-lines'], () =>
    api.servicesPricing.packages({ status: 'active' }),
  );
  const packages = packageList.data ?? [];
  // The header's choice of a package: it fills line 1, and is not a service of the client.
  const [headerPackageId, setHeaderPackageId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const assigned = new Set((services.data ?? []).map((s) => s.service.id));
  // I-N01: the header lists the client's services, then the rest of the catalog: the services
  // the client has no active or requested engagement of yet.
  const enrolled = new Set(
    (services.data ?? [])
      .filter((s) => s.status === 'ACTIVE' || s.status === 'PENDING')
      .map((s) => s.service.id),
  );
  const requestable = (catalog.data?.items ?? []).filter((o) => !enrolled.has(o.id));
  const chooseService = (value: string) => {
    // R03: a package or plan is not a service of the client: it fills line 1 and stays on it.
    if (value.startsWith(PACKAGE)) {
      const packageId = value.slice(PACKAGE.length);
      setHeaderPackageId(packageId);
      setCatalogId('');
      setEngagementId('');
      setPlan('');
      setEnrolledPlan(null);
      const first = lines[0];
      if (first) pick(first.key, value);
      return;
    }
    setHeaderPackageId('');
    const id = value.startsWith(CATALOG) ? value.slice(CATALOG.length) : '';
    setCatalogId(id);
    setEngagementId(id ? '' : value);
    setPlan('');
    setEnrolledPlan(null);
  };
  const engagement = (services.data ?? []).find((s) => s.id === engagementId);
  /** I-N01 (a): a chosen plan fills line 1 with "Service — Plan" and the service's price. */
  const fillFirstLine = (line: PlanLine | null) => {
    const first = lines[0];
    if (!line || !first) return;
    update(first.key, {
      description: line.description,
      ...(line.amountCents === null ? {} : { rate: centsText(line.amountCents) }),
    });
  };
  const offerings = [...(catalog.data?.items ?? [])].sort(
    (a, b) => Number(assigned.has(b.id)) - Number(assigned.has(a.id)),
  );
  const categories = [
    ...new Map(
      [...offerings, ...packages].flatMap((o) =>
        o.category ? [[o.category.id, o.category.name] as const] : [],
      ),
    ),
  ];
  const pickable = offerings.filter((o) => !categoryId || o.category?.id === categoryId);
  const pickablePackages = packages.filter((p) => !categoryId || p.category?.id === categoryId);
  const packageLabel = (p: { name: string; packagePriceCents: number | null }) =>
    `${p.name} (package)${p.packagePriceCents === null ? ' · no price set' : ` · ${money(p.packagePriceCents)}`}`;
  /**
   * Fills the line from the offering: its name and short description, and its price. R03: a
   * package or plan the same way, and the line keeps its reference.
   */
  const pick = (key: number, value: string) => {
    if (value.startsWith(PACKAGE)) {
      const p = packages.find((x) => x.id === value.slice(PACKAGE.length));
      if (!p) return;
      update(key, {
        serviceId: '',
        packageId: p.id,
        packageName: p.name,
        description: p.shortDescription ? `${p.name} — ${p.shortDescription}` : p.name,
        ...(p.packagePriceCents === null ? {} : { rate: centsText(p.packagePriceCents) }),
      });
      return;
    }
    const serviceId = value;
    const o = offerings.find((x) => x.id === serviceId);
    update(key, {
      serviceId,
      packageId: '',
      packageName: '',
      ...(o
        ? {
            description: o.shortDescription ? `${o.name} — ${o.shortDescription}` : o.name,
            ...(o.price.amountCents === null ? {} : { rate: centsText(o.price.amountCents) }),
          }
        : {}),
    });
  };

  const parsed = lines.map((l) => ({
    description: l.description.trim(),
    quantity: Number(l.quantity),
    unitAmountCents: toCents(l.rate || '0'),
    taxable: l.taxable,
    ...(l.packageId ? { packageId: l.packageId } : {}),
  }));
  const valid = parsed.map((l) => ({
    quantity: Number.isFinite(l.quantity) && l.quantity > 0 ? l.quantity : 0,
    unitAmountCents: Number.isNaN(l.unitAmountCents) ? 0 : l.unitAmountCents,
    taxable: l.taxable,
  }));
  const { lineAmountsCents, subtotalCents } = invoiceTotals({ lines: valid });
  // R17: a discount that is not an amount (or a percentage) is a problem to fix on save: it counts
  // as none here, so saving it would bill the client in full without a word.
  const discountPercent = Number(discount.trim().replace(/\s*%$/, ''));
  const discountProblem = !discount.trim()
    ? null
    : discountKind === 'PERCENT'
      ? discountPercent >= 0 && discountPercent <= 100
        ? null
        : 'Enter a percentage from 0 to 100'
      : Number.isNaN(toCents(discount))
        ? 'Enter a discount like 25.00'
        : null;
  const discountCents =
    !discount.trim() || discountProblem
      ? 0
      : discountKind === 'PERCENT'
        ? Math.round((subtotalCents * discountPercent) / 100)
        : toCents(discount);
  const { taxableSubtotalCents, taxCents, totalCents } = invoiceTotals({
    lines: valid,
    discountCents,
    taxRateBps: rateBps,
  });
  /** The due date as the form shows it now, in a template's words. */
  const dueText = shownDue
    ? new Date(`${shownDue}T12:00:00Z`).toLocaleDateString('en-US', {
        timeZone: 'UTC',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : '';
  /** R04: what the invoice being edited already received, for the preview's Paid and Balance due. */
  const paidCents = editing?.amountPaidCents ?? 0;

  const update = (key: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = async (action: SendAction | null, notify = false, zeroConfirmed = false) => {
    if (held) return;
    setFailure('');
    setDraftNote('');
    const next: Record<string, string> = {};
    if (!savedId && !clientId) next['client'] = 'Choose a client';
    parsed.forEach((l, i) => {
      if (Number.isNaN(l.unitAmountCents)) next[`rate${i}`] = 'Enter an amount like 125.50';
      if (!(l.quantity > 0)) next[`qty${i}`] = 'Enter a quantity greater than zero';
    });
    if (discountProblem) next['discountCents'] = discountProblem;
    if (correcting && !reason.trim()) next['reason'] = 'Say why the invoice changes';
    if (!shownDue) next['dueOn'] = 'Choose a due date';
    else if (!invoiceId && shownDue < today) next['dueOn'] = 'Choose today or a future date';
    else if (scheduledFor && shownDue < scheduledFor) {
      next['dueOn'] = 'Choose the Send On date or later';
    }
    // A recurring invoice's later due dates come from its terms.
    if (repeats && terms === CUSTOM) next['paymentTerms'] = 'Choose terms for a recurring invoice';
    if (repeats && dueText && notes.includes(dueText))
      next['notesToClient'] =
        `Take ${dueText} out of this note. It goes on every invoice, and each one has its own due date.`;
    if (repeats && recurring.ends === 'ON') {
      const second = upcomingDays(recurring, startOn, 1)[0];
      if (!recurring.endOn) next['recurring.endOn'] = 'Choose an end date';
      else if (second && recurring.endOn < second) {
        next['recurring.endOn'] = `End on or after the next invoice, ${dayText(second)}`;
      }
    }
    const body = {
      ...(catalogId
        ? { serviceId: catalogId, servicePackage: plan || null }
        : { engagementId: engagementId || null }),
      lines: parsed,
      discountCents,
      discountReason: discountCents > 0 ? discountReason.trim() || null : null,
      dueOn: shownDue,
      scheduledFor: scheduledFor || null,
      paymentTerms: terms === CUSTOM ? null : terms,
      ...(note === undefined ? {} : { notesToClient: note || null }),
      internalNote: internalNote || null,
      ...(lockedRecurring ? {} : { recurring: recurringBody(recurring) }),
      taxRateId: rateId || null,
      assignedUserId: assignedUserId || null,
      templateId: template || null,
      documentIds,
      ...(correcting ? { emailClient } : {}),
      allowTip: tipOffered && allowTip,
      ...(correcting ? { reason: reason.trim(), ...(sentOne ? { sendUpdate: notify } : {}) } : {}),
    };
    const check = savedId
      ? UpdateInvoiceRequest.safeParse(body)
      : CreateInvoiceRequest.safeParse({ clientId, ...body });
    if (!check.success) {
      for (const issue of check.error.issues) next[errorKey(issue.path)] ??= issue.message;
    }
    // Invoices Review 3 R05: a $0.00 invoice is never sent and never starts a schedule. Checked
    // before anything is saved, so a refused start leaves no draft and no paused schedule behind;
    // a one-time $0.00 invoice can still be kept with Save Draft.
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    if (totalCents <= 0 && (repeats || (action && !correcting))) {
      setFailure(
        repeats
          ? INVOICE_ERRORS.RECURRING_ZERO_TOTAL
          : 'A $0.00 invoice cannot be sent, so nothing was saved. Add an amount, or use Save Draft to keep it as a $0.00 draft.',
      );
      return;
    }
    // A scheduled or sent invoice can't be brought down to $0.00: it could never go out or be paid.
    if (totalCents <= 0 && correcting) {
      setFailure(
        `A ${sentOne ? 'sent' : 'scheduled'} invoice must leave something to pay. Add an amount, or cancel the invoice instead.`,
      );
      return;
    }
    if (totalCents <= 0 && !action && !zeroConfirmed) {
      setZeroAsk(true);
      return;
    }
    setZeroAsk(false);
    setBusy(true);
    try {
      const saved = savedId
        ? await api.invoices.update(savedId, body)
        : await api.invoices.create({ clientId, ...body });
      setSavedId(saved.id);
      setSavedNotes(saved.notesToClient ?? '');
      setSavedSnapshot(snapshot);
      await qc.invalidateQueries({ queryKey: [...INV_KEY] });
      // I-N01: a catalog service may have added a Requested engagement to the client.
      if (catalogId) await qc.invalidateQueries({ queryKey: ['engagements'] });
      // R08: the draft is saved; the send itself waits for the confirm step.
      if (action && !correcting) {
        setSending({
          target: {
            id: saved.id,
            number: saved.number,
            clientName: saved.client.displayName,
            sendOn: saved.scheduledFor,
          },
          action,
        });
        setBusy(false);
        return;
      }
      if (!correcting) flashSaved(saved.id, 'draft');
      // R02: the invoice page says what was saved and whether the client was told.
      if (correcting) flashSaved(saved.id, sentOne ? (notify ? 'notified' : 'only') : 'changes');
      router.push(`/invoices/${saved.id}`);
    } catch (e) {
      // R02: what the API refused goes beside its field and in the list by the buttons.
      if (e instanceof ApiRequestError && e.code === 'VALIDATION_FAILED' && e.details?.length) {
        const refused: Record<string, string> = {};
        for (const d of e.details) refused[errorKey(d.path.split('.'))] ??= d.message;
        setErrors(refused);
      }
      setFailure(errorMessage(e, INVOICE_ERRORS));
      setBusy(false);
    }
  };

  const clientName = editing
    ? editing.client.displayName
    : (clients.data?.items.find((c) => c.id === clientId)?.displayName ?? '');

  // Invoices R08 (the lead's Dec 25 answer): each button names where it goes, how and when.
  const who = clientName || 'the client';
  const later = future ? dayText(scheduledFor) : '';
  const preview = {
    SEND: future
      ? `Off while Send On is ${later}: use Schedule Send, or clear Send On.`
      : `To ${who}: an email and a notice in their client portal, now. You confirm first.`,
    PUBLISH: future
      ? `Off while Send On is ${later}: use Schedule Send, or clear Send On.`
      : `To ${who}: a notice in their client portal only, now. You confirm first.`,
    SCHEDULE: future
      ? `To ${who} on ${later}: ${emailClient ? 'an email and a notice in their client portal' : 'a notice in their client portal only'}. You confirm first and can change the channel then.`
      : 'To use Schedule Send, choose a Send On date after today.',
    DRAFT: `Kept here as a draft. Nothing goes to ${who}.`,
  };
  const previewLine = (key: keyof typeof preview) => (
    <p className="-mt-1 text-xs text-muted" data-testid={`send-preview-${key.toLowerCase()}`}>
      {preview[key]}
    </p>
  );

  // R19: Cancel goes back where the editor was opened from (the list with its search, filters and
  // page), else to the invoice or the list.
  const cancelHref =
    safeOrigin(params.get(ORIGIN_PARAM)) ?? (invoiceId ? `/invoices/${invoiceId}` : '/invoices');

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="invoice-editor">
      <LeaveGuard />
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <FilePlus weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1
              data-testid="page-title"
              className="font-display text-3xl font-bold text-heading sm:text-4xl"
            >
              {invoiceId ? 'Edit Invoice' : 'Create Invoice'}
            </h1>
            <p className="text-base text-link">Build and send a professional invoice in minutes.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-info-soft p-3">
          <Info aria-hidden weight="fill" className="size-8 text-action" />
          <span className="text-sm">
            <span className="block font-semibold text-heading">
              Need to add or update services?
            </span>
            <span className="text-muted">Manage them in Services &amp; Pricing.</span>
          </span>
          <Link href="/services-pricing" className={`${outlined} min-h-9!`}>
            Go to Services &amp; Pricing
          </Link>
        </div>
      </header>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className={card} aria-labelledby="inv-details">
            <h2 id="inv-details" className="mb-3 font-display text-xl font-bold text-heading">
              Client &amp; Invoice Details
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {invoiceId ? (
                <Input label="Client" value={clientName} readOnly />
              ) : (
                <Select
                  label="Client *"
                  value={clientId}
                  error={errors['client']}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setEngagementId('');
                    setHeaderPackageId('');
                    setCatalogId('');
                    setPlan('');
                    setEnrolledPlan(null);
                    // R16: the files are the first client's, never the next one's.
                    setDocumentIds([]);
                  }}
                  options={[
                    {
                      value: '',
                      label: clients.isPending ? 'Loading clients…' : 'Select a client…',
                    },
                    ...(clients.data?.items ?? []).map((c) => ({
                      value: c.id,
                      label: c.displayName,
                    })),
                  ]}
                />
              )}
              <div className="flex flex-col gap-1">
                <Select
                  label="Service"
                  value={
                    headerPackageId
                      ? `${PACKAGE}${headerPackageId}`
                      : catalogId
                        ? `${CATALOG}${catalogId}`
                        : engagementId
                  }
                  disabled={!clientId}
                  onChange={(e) => chooseService(e.target.value)}
                  options={[
                    { value: '', label: 'No service' },
                    ...(services.data ?? []).map((s) => ({ value: s.id, label: s.title })),
                    ...requestable.map((o) => ({
                      value: `${CATALOG}${o.id}`,
                      label: `${o.name} (new for this client)`,
                    })),
                    // R03: the firm's packages and plans, for any client.
                    ...packages.map((p) => ({
                      value: `${PACKAGE}${p.id}`,
                      label: packageLabel(p),
                    })),
                  ]}
                />
                {headerPackageId ? (
                  <p className="text-xs text-muted" data-testid="service-package-hint">
                    A package or plan from Services &amp; Pricing: line 1 is filled with its name
                    and price, and the invoice keeps the reference.
                  </p>
                ) : catalogId ? (
                  <>
                    <p className="text-xs text-muted" data-testid="service-requested-hint">
                      Not yet a service for this client: saving adds it as Requested.
                    </p>
                    <InvoiceServicePlan
                      serviceId={catalogId}
                      value={plan}
                      onChange={(p, line) => {
                        setPlan(p);
                        fillFirstLine(line);
                      }}
                    />
                  </>
                ) : engagement ? (
                  // I-N01 (a): an enrolled service's plans too, its own preselected. The choice
                  // fills line 1 only; the engagement keeps its plan.
                  <InvoiceServicePlan
                    serviceId={engagement.service.id}
                    value={enrolledPlan ?? engagement.package ?? ''}
                    onChange={(p, line) => {
                      setEnrolledPlan(p);
                      fillFirstLine(line);
                    }}
                  />
                ) : null}
              </div>
              <Input
                label="Invoice Number"
                value={editing ? editing.number : 'Given when saved'}
                readOnly
              />
              <Input
                label="Send On"
                type="date"
                value={scheduledFor}
                min={today}
                error={errors['scheduledFor']}
                // I-N06: a sent invoice has gone; it has no send day to change.
                disabled={sentOne}
                onChange={(e) => chooseSendOn(e.target.value)}
              />
              <Select
                label="Payment Terms"
                value={terms}
                error={errors['paymentTerms']}
                onChange={(e) =>
                  chooseTerms(
                    e.target.value === CUSTOM ? CUSTOM : PaymentTerm.parse(e.target.value),
                  )
                }
                options={[
                  ...termOptions.map((t) => ({ value: t, label: paymentTermLabel(t) })),
                  { value: CUSTOM, label: 'Custom date' },
                ]}
              />
              <Input
                label="Due Date *"
                type="date"
                value={shownDue}
                min={startOn}
                error={errors['dueOn']}
                onChange={(e) => chooseDue(e.target.value)}
              />
              <Select
                label="Assigned Staff"
                value={assignedUserId}
                onChange={(e) => setAssignedUserId(e.target.value)}
                options={[
                  { value: '', label: team.isPending ? 'Loading staff…' : 'Unassigned' },
                  ...staff.map((m) => ({ value: m.user.id, label: m.user.name })),
                  // A member who has since left stays shown on their draft.
                  ...(editing?.assignedTo && !staff.some((m) => m.user.id === assignedUserId)
                    ? [{ value: editing.assignedTo.userId, label: editing.assignedTo.name }]
                    : []),
                ]}
              />
            </div>
            <p className="mt-2 text-xs text-muted">
              Leave Send On empty to send or publish it right away. With a later day, Schedule Send
              holds it back until then.
            </p>
          </section>

          <section className={card} aria-labelledby="inv-lines">
            <h2 id="inv-lines" className="mb-3 font-display text-xl font-bold text-heading">
              Line Items
            </h2>
            {catalog.isError ? (
              <p className="mb-3 text-sm text-muted">
                Services & Pricing isn&apos;t available to you: type each item.
              </p>
            ) : (
              <div className="mb-3 flex flex-wrap items-end gap-3">
                <div className="w-56">
                  <Select
                    label="Service category"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    options={[
                      { value: '', label: 'All categories' },
                      ...categories.map(([id, name]) => ({ value: id, label: name })),
                    ]}
                  />
                </div>
                <p className="max-w-xl text-xs text-muted">
                  Pick a service, package or plan to fill a line with its details and price, or type
                  a custom item. A custom item is for this invoice only; add lasting services and
                  packages in Services & Pricing.
                </p>
              </div>
            )}
            <ol className="flex flex-col gap-3">
              {lines.map((l, i) => (
                <li
                  key={l.key}
                  className="grid gap-3 rounded-lg border border-divider p-3 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_9rem_7rem_auto] sm:items-start"
                  data-testid="invoice-line"
                >
                  {catalog.isError ? null : (
                    <div className="sm:col-span-6">
                      <Select
                        label={`Service ${i + 1}`}
                        value={l.packageId ? `${PACKAGE}${l.packageId}` : l.serviceId}
                        onChange={(e) => pick(l.key, e.target.value)}
                        options={[
                          { value: '', label: 'Custom item' },
                          ...pickable.map((o) => ({
                            value: o.id,
                            label: `${o.name}${assigned.has(o.id) ? ' (assigned to this client)' : ''}${
                              o.price.amountCents === null ? ' · custom quote' : ''
                            }`,
                          })),
                          // R03: packages and plans, after the services.
                          ...pickablePackages.map((p) => ({
                            value: `${PACKAGE}${p.id}`,
                            label: packageLabel(p),
                          })),
                          // A saved line keeps a package the catalog no longer lists.
                          ...(l.packageId && !pickablePackages.some((p) => p.id === l.packageId)
                            ? [
                                {
                                  value: `${PACKAGE}${l.packageId}`,
                                  label: `${l.packageName || 'Package'} (package)`,
                                },
                              ]
                            : []),
                        ]}
                      />
                    </div>
                  )}
                  <Textarea
                    label={`Description ${i + 1} *`}
                    rows={2}
                    value={l.description}
                    error={errors[`desc${i}`]}
                    onChange={(e) => update(l.key, { description: e.target.value })}
                  />
                  <Input
                    label={`Qty ${i + 1} *`}
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={l.quantity}
                    error={errors[`qty${i}`]}
                    onChange={(e) => update(l.key, { quantity: e.target.value })}
                  />
                  <Input
                    label={`Rate ${i + 1} *`}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={l.rate}
                    error={errors[`rate${i}`]}
                    onChange={(e) => update(l.key, { rate: e.target.value })}
                  />
                  <Select
                    label={`Tax ${i + 1}`}
                    value={l.taxable ? 'TAXABLE' : 'NON'}
                    onChange={(e) => update(l.key, { taxable: e.target.value === 'TAXABLE' })}
                    options={[
                      { value: 'NON', label: 'Non-taxable' },
                      { value: 'TAXABLE', label: 'Taxable' },
                    ]}
                  />
                  <p className="flex flex-col gap-1 text-sm">
                    <span className="font-medium text-text">Amount</span>
                    <span className="min-h-11 py-2.5 font-semibold text-heading">
                      {money(lineAmountsCents[i] ?? 0)}
                    </span>
                  </p>
                  <button
                    type="button"
                    className="mt-7 inline-flex size-10 items-center justify-center rounded-control text-danger hover:bg-danger-soft disabled:opacity-40"
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  >
                    <Trash aria-hidden weight="fill" className="size-5" />
                  </button>
                </li>
              ))}
            </ol>
            <button
              type="button"
              className={`${outlined} mt-3 border-action! text-action!`}
              disabled={lines.length >= INVOICE_LIMITS.maxLines}
              onClick={() => setLines((ls) => [...ls, blankLine()])}
            >
              <Plus aria-hidden weight="bold" className="size-4" /> Add Line Item
            </button>
            {errors['form'] ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {errors['form']}
              </p>
            ) : null}
            <div className="mt-4 grid max-w-md grid-cols-2 gap-3">
              <Select
                label="Discount"
                value={discountKind}
                onChange={(e) =>
                  setDiscountKind(e.target.value === 'PERCENT' ? 'PERCENT' : 'AMOUNT')
                }
                options={[
                  { value: 'AMOUNT', label: 'Amount ($)' },
                  { value: 'PERCENT', label: 'Percentage (%)' },
                ]}
              />
              <Input
                label={discountKind === 'PERCENT' ? 'Discount (%)' : 'Discount ($)'}
                inputMode="decimal"
                placeholder="0"
                value={discount}
                error={errors['discountCents']}
                onChange={(e) => setDiscount(e.target.value)}
              />
              {/* Services & Pricing Review Two R3 (decided Nov 19): one invoice-level discount. */}
              <p className="col-span-2 text-xs text-muted" data-testid="invoice-discount-help">
                To take an item&apos;s whole cost off, enter that amount as the discount. The total
                can reach $0, but never go below.
              </p>
              {discountCents > 0 ? (
                <div className="col-span-2">
                  <Input
                    label="Discount Reason"
                    maxLength={200}
                    value={discountReason}
                    error={errors['discountReason']}
                    onChange={(e) => setDiscountReason(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted">Optional. Up to 200 characters.</p>
                </div>
              ) : null}
            </div>
            <div className="mt-3 max-w-md">
              {taxRates.isError ? null : (taxRates.data?.items.length ?? 0) === 0 && !keptRate ? (
                <p className="text-sm text-muted">
                  No tax rates yet.{' '}
                  <Link href="/settings/payments" className="text-link">
                    Add your firm&apos;s rates in Settings &gt; Payments
                  </Link>{' '}
                  to tax lines.
                </p>
              ) : (
                <Select
                  label="Tax rate"
                  value={rateId}
                  error={errors['taxRateId']}
                  onChange={(e) => setTaxRateId(e.target.value)}
                  options={[
                    { value: '', label: 'No tax' },
                    ...(taxRates.data?.items ?? []).map((r) => ({
                      value: r.id,
                      label: `${r.name} (${pct(r.rateBps)})`,
                    })),
                    ...(keptRate && !chosenRate
                      ? [{ value: rateId, label: `${keptRate.name} (${pct(keptRate.rateBps)})` }]
                      : []),
                  ]}
                />
              )}
            </div>
          </section>

          <section className={card} aria-labelledby="inv-notes">
            <h2 id="inv-notes" className="mb-3 font-display text-xl font-bold text-heading">
              Notes
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Textarea
                  label="Notes to Client"
                  rows={3}
                  maxLength={1000}
                  value={notes}
                  error={errors['notesToClient']}
                  onChange={(e) => {
                    setNotesToClient(e.target.value);
                    setNotesTemplate(null);
                  }}
                />
                {/* R3-R01: the firm's Invoice & Payment templates, filled from this invoice. */}
                <div className="flex flex-wrap items-center gap-2">
                  <TemplatePicker
                    kind="INVOICE_PAYMENT"
                    target="Notes to Client"
                    channel="Notes to Client, on the invoice the client receives"
                    maxLength={1000}
                    // A note that repeats takes nothing from this one invoice.
                    context={{
                      ...(clientId ? { clientId } : {}),
                      ...(invoiceId && !repeats ? { invoiceId } : {}),
                    }}
                    // The due date and amount as the form shows them now, not the saved invoice's.
                    values={{
                      ...(repeats ? {} : { 'Due Date': dueText }),
                      ...(sentOne ? { 'Balance Due': money(totalCents, editing.currency) } : {}),
                    }}
                    onPick={(t) => {
                      setNotesToClient(t.text.slice(0, 1000));
                      setNotesTemplate(t);
                    }}
                  />
                  {notesTemplate && (
                    <span className="text-xs text-muted" data-testid="notes-template-note">
                      From “{notesTemplate.name}”. Edit it here; the template is not changed.
                      {notesTemplate.text.length > 1000 && ' Cut to 1,000 characters.'}
                    </span>
                  )}
                </div>
              </div>
              <div>
                <Textarea
                  label="Internal Note"
                  rows={3}
                  maxLength={1000}
                  value={internalNote}
                  error={errors['internalNote']}
                  onChange={(e) => setInternalNote(e.target.value)}
                />
                <p className="mt-1 text-xs text-muted">
                  Only your firm sees this. It never appears on the client&apos;s invoice, PDF,
                  email or portal.
                </p>
              </div>
            </div>
            <div className="mt-3">
              <InvoiceAttachments
                // Afresh for another client: Upload under names one of this client's services.
                key={clientId}
                clientId={clientId}
                services={(services.data ?? []).map((sv) => ({ id: sv.id, title: sv.title }))}
                engagementId={engagementId}
                value={documentIds}
                onChange={setDocumentIds}
              />
              {errors['documentIds'] ? (
                <p role="alert" className="mt-1 text-sm text-danger">
                  {errors['documentIds']}
                </p>
              ) : null}
            </div>
          </section>

          <section className={card} aria-labelledby="inv-options">
            <h2 id="inv-options" className="mb-1 font-display text-xl font-bold text-heading">
              Payment Options
            </h2>
            <p className="mb-3 text-sm text-muted">How the client can pay this invoice.</p>
            <ul className="grid gap-3 sm:grid-cols-3">
              {[
                {
                  icon: CreditCard,
                  title: 'Credit/Debit Card',
                  text: 'Through Stripe on the client portal.',
                  on: payments.data?.paymentsEnabled,
                },
                {
                  icon: Bank,
                  title: 'ACH Bank Transfer',
                  text: 'Through Stripe on the client portal.',
                  on: payments.data?.paymentsEnabled,
                },
                {
                  icon: Money,
                  title: 'Manual Payment',
                  text: 'Check, cash or transfer you record here.',
                  on: true,
                },
              ].map((o) => (
                <li key={o.title} className="flex gap-3 rounded-lg border border-divider p-3">
                  <o.icon aria-hidden weight="fill" className="size-7 shrink-0 text-action" />
                  <span className="text-sm">
                    <span className="block font-semibold text-heading">{o.title}</span>
                    <span className="block text-xs text-muted">{o.text}</span>
                    <span
                      className={`mt-1 inline-block text-xs font-semibold ${o.on ? 'text-success' : 'text-muted'}`}
                    >
                      {o.on ? 'Available' : payments.isPending ? '…' : 'Set up in Payment Settings'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-5" aria-label="Invoice summary">
          <section className={card} aria-labelledby="inv-summary" data-testid="invoice-summary">
            <h2
              id="inv-summary"
              className="mb-3 flex items-center gap-2 font-display text-xl font-bold text-heading"
            >
              <Calculator aria-hidden weight="fill" className="size-6 text-action" /> Invoice
              Summary
            </h2>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd>{money(subtotalCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>
                  Discount
                  {discountKind === 'PERCENT' && discountCents > 0 ? ` (${discountPercent}%)` : ''}
                </dt>
                <dd>{money(discountCents)}</dd>
              </div>
              <div className="flex justify-between" data-testid="invoice-tax">
                <dt>{rateBps > 0 ? `Tax (${rateName} ${pct(rateBps)})` : 'Tax'}</dt>
                <dd>{money(taxCents)}</dd>
              </div>
              {rateBps > 0 && taxableSubtotalCents === 0 ? (
                <p className="text-xs text-muted">Mark lines Taxable to apply the rate.</p>
              ) : null}
              <div className="flex justify-between rounded-lg bg-info-soft p-3 text-lg font-bold text-heading">
                <dt>Total</dt>
                <dd data-testid="invoice-total">{money(totalCents)}</dd>
              </div>
              <div className="flex justify-between px-3">
                <dt>Amount Paid</dt>
                <dd className="font-semibold text-success">{money(0)}</dd>
              </div>
              <div className="flex justify-between rounded-lg bg-warning-soft p-3 text-lg font-bold text-heading">
                <dt>Balance Due</dt>
                <dd>{money(Math.max(0, totalCents))}</dd>
              </div>
            </dl>
            {draftNote ? (
              <p
                role="status"
                className="mt-3 text-sm text-success"
                data-testid="invoice-draft-note"
              >
                {draftNote}
              </p>
            ) : null}
            {failure ? (
              <p
                role="alert"
                className="mt-3 text-sm text-danger"
                data-testid="invoice-save-failure"
              >
                {failure}
                {correcting ? ' Nothing was changed on the invoice.' : ''}
              </p>
            ) : null}
            {/* R02: when an invoice the client may already have is edited, every problem is named
                here too, so none hides in a part of the form that is out of sight. */}
            {correcting && Object.keys(errors).length > 0 ? (
              <div
                role="alert"
                className="mt-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"
                data-testid="invoice-save-errors"
              >
                <p className="font-semibold">Nothing was saved yet. Fix this and save again:</p>
                <ul className="mt-1 list-disc pl-5">
                  {Object.entries(errors).map(([key, message]) => (
                    <li key={key}>
                      {errorLabel(key)}: {message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {correcting ? (
              <div className="mt-4 grid gap-3" data-testid="invoice-correction">
                <Textarea
                  label="Reason for the change *"
                  value={reason}
                  maxLength={500}
                  rows={3}
                  error={errors['reason']}
                  onChange={(e) => setReason(e.target.value)}
                />
                {sentOne ? (
                  <p className="text-xs text-muted" data-testid="invoice-save-help">
                    <strong>Save Only</strong> keeps the change here and tells the client nothing.{' '}
                    <strong>Save &amp; Notify</strong> also sends the updated invoice to the client:{' '}
                    {emailClient
                      ? 'by email and in their portal.'
                      : 'in their portal only, because email is off for this invoice (Additional Settings).'}
                  </p>
                ) : null}
              </div>
            ) : null}
            {failed.length > 0 ? (
              <div
                role="alert"
                className="mt-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"
                data-testid="invoice-defaults-failed"
              >
                <p>
                  Your firm&apos;s {listed.format(failed.map((d) => d.what))} couldn&apos;t be
                  loaded. This invoice can&apos;t be saved until they are, or it would miss your
                  defaults.
                </p>
                <button
                  type="button"
                  className={`${outlined} mt-2 min-h-9!`}
                  disabled={failed.some((d) => d.query.isFetching)}
                  onClick={() => failed.forEach((d) => void d.query.refetch())}
                >
                  Try again
                </button>
              </div>
            ) : held ? (
              <p role="status" className="mt-3 text-sm text-muted">
                Loading your firm&apos;s defaults…
              </p>
            ) : null}
            <div className="mt-4 flex flex-col gap-2">
              {sentOne ? (
                <>
                  <button
                    type="button"
                    className={`${primary} w-full`}
                    disabled={busy}
                    onClick={() => void save(null, true)}
                  >
                    <PaperPlaneTilt aria-hidden weight="fill" className="size-5" /> Save &amp;
                    Notify
                  </button>
                  <button
                    type="button"
                    className={`${outlined} w-full`}
                    disabled={busy}
                    onClick={() => void save(null, false)}
                  >
                    <FloppyDisk aria-hidden weight="fill" className="size-5 text-action" /> Save
                    Only
                  </button>
                </>
              ) : correcting ? (
                <button
                  type="button"
                  className={`${primary} w-full`}
                  disabled={busy}
                  onClick={() => void save(null)}
                >
                  <FloppyDisk aria-hidden weight="fill" className="size-5" /> Save Changes
                </button>
              ) : (
                // R08: three ways out, each with its own name and its own confirm step.
                <>
                  <button
                    type="button"
                    className={`${primary} w-full`}
                    disabled={busy || held || future}
                    onClick={() => void save('SEND')}
                  >
                    <PaperPlaneTilt aria-hidden weight="fill" className="size-5" /> Send to Client
                  </button>
                  {previewLine('SEND')}
                  <button
                    type="button"
                    className={`${outlined} w-full`}
                    disabled={busy || held || future}
                    onClick={() => void save('PUBLISH')}
                  >
                    <Globe aria-hidden weight="fill" className="size-5 text-action" /> Publish to
                    Portal
                  </button>
                  {previewLine('PUBLISH')}
                  <button
                    type="button"
                    className={`${outlined} w-full`}
                    disabled={busy || held || !future}
                    onClick={() => void save('SCHEDULE')}
                  >
                    <Clock aria-hidden weight="fill" className="size-5 text-action" /> Schedule Send
                  </button>
                  {previewLine('SCHEDULE')}
                </>
              )}
              <button
                type="button"
                className={`${outlined} w-full`}
                onClick={() => setPreviewing(true)}
              >
                Preview Invoice
              </button>
              {correcting ? null : (
                <button
                  type="button"
                  className={`${outlined} w-full`}
                  disabled={busy || held}
                  onClick={() => void save(null)}
                >
                  <FloppyDisk aria-hidden weight="fill" className="size-5 text-action" /> Save Draft
                </button>
              )}
              {correcting ? null : previewLine('DRAFT')}
              <Link href={cancelHref} className={`${linkBtn} justify-center py-2`}>
                Cancel
              </Link>
            </div>
          </section>
          <section className={card} aria-labelledby="inv-additional">
            <h2
              id="inv-additional"
              className="mb-2 flex items-center gap-2 font-display text-xl font-bold text-heading"
            >
              <GearSix aria-hidden weight="fill" className="size-6 text-action" /> Additional
              Settings
            </h2>
            {correcting ? (
              <>
                <Checkbox
                  label="Send email notification to client"
                  checked={emailClient}
                  onChange={(e) => setEmailClient(e.target.checked)}
                  className="text-sm"
                />
                {!emailClient ? (
                  <p className="text-xs text-muted">
                    No email: the invoice opens in the client&apos;s portal only.
                  </p>
                ) : null}
              </>
            ) : (
              // R08: a new invoice's channel is chosen by the button that sends it.
              <p className="text-sm text-text" data-testid="channel-note">
                Email or portal only is chosen when the invoice goes out: Send to Client emails it,
                Publish to Portal does not.
              </p>
            )}
            {/* R10: off for everyone until text messages (SMS) are set up. */}
            <Checkbox
              label="Send text message to client"
              checked={false}
              disabled
              readOnly
              className="text-sm"
            />
            <p className="text-xs text-muted">
              Text messages aren&apos;t available until SMS is set up.
            </p>
            {tipOffered ? (
              <>
                <Checkbox
                  label="Allow client to add a tip"
                  checked={allowTip}
                  onChange={(e) => setAllowTip(e.target.checked)}
                  className="text-sm"
                />
                {/* Q22 (I-N05): the portal's Pay Now offers the tip while Tipping is on. */}
                <p className="text-xs text-muted" data-testid="tip-note">
                  The client can add a tip at Pay Now. It is charged with the payment and does not
                  count toward the invoice.
                </p>
              </>
            ) : null}
            {!tipOffered ? (
              <p className="mt-1 text-xs text-muted">
                Tipping shows here once turned on in{' '}
                <Link href="/settings/payments" className="text-link">
                  Settings &gt; Payments
                </Link>
                .
              </p>
            ) : null}
          </section>
          <section className={card} aria-labelledby="inv-template">
            <h2
              id="inv-template"
              className="mb-3 flex items-center gap-2 font-display text-xl font-bold text-heading"
            >
              <FileText aria-hidden weight="fill" className="size-6 text-action" /> Invoice Template
            </h2>
            {templates.isError ? (
              <p className="text-sm text-muted">Templates aren&apos;t available right now.</p>
            ) : (templates.data?.items.length ?? 0) === 0 && !editing?.template ? (
              <p className="text-sm text-muted">
                No templates yet: the invoice uses your firm&apos;s branding.{' '}
                <Link href="/settings/payments" className="text-link">
                  Create one in Settings &gt; Payments
                </Link>
                .
              </p>
            ) : (
              <>
                <Select
                  label="Template"
                  value={template}
                  onChange={(e) => setTemplateId(e.target.value)}
                  options={[
                    { value: '', label: "Your firm's branding" },
                    ...(templates.data?.items ?? []).map((t) => ({ value: t.id, label: t.name })),
                    ...(editing?.template && !chosenTemplate && template === editing.template.id
                      ? [{ value: editing.template.id, label: editing.template.name }]
                      : []),
                  ]}
                />
                <button
                  type="button"
                  className={`${linkBtn} mt-2`}
                  onClick={() => setPreviewing(true)}
                >
                  Preview Template
                </button>
              </>
            )}
          </section>
          {lockedRecurring ? (
            <LockedRecurringCard invoice={lockedRecurring} />
          ) : (
            <RecurringCard
              value={recurring}
              onChange={setRecurring}
              startOn={startOn}
              errors={errors}
            />
          )}
        </aside>
      </div>
      <Modal
        open={zeroAsk}
        title="Save a $0.00 invoice?"
        subtitle="Nothing is saved until you confirm."
        onClose={() => setZeroAsk(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setZeroAsk(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void save(null, false, true)}>
              Save $0 invoice
            </Button>
          </>
        }
      >
        <p className="text-sm text-text" data-testid="zero-invoice-confirm">
          This invoice totals $0.00. It is kept as a draft only: a $0.00 invoice can&apos;t be sent,
          published to the portal or scheduled. Add an amount before you send it.
        </p>
      </Modal>
      {sending ? (
        <SendInvoiceDialog
          invoice={sending.target}
          action={sending.action}
          onClose={() => {
            // The draft stays; the form stays open for more changes.
            setSending(null);
            setDraftNote(
              `${sending.target.number} is saved as a draft. Nothing went to the client.`,
            );
          }}
          onDone={(what) => {
            flashSaved(sending.target.id, what);
            router.push(`/invoices/${sending.target.id}`);
          }}
        />
      ) : null}
      <Modal
        open={previewing}
        title="Invoice preview"
        subtitle="What your client sees. Nothing is saved or sent."
        onClose={() => setPreviewing(false)}
      >
        {/* Invoices Review 3 R04: the same client-facing document as a saved invoice's preview. */}
        <InvoiceDocument
          document={{
            issuer: issuerOf(editing?.issuer),
            showLogo: chosenTemplate?.showLogo !== false,
            clientName:
              clients.data?.items.find((c) => c.id === clientId)?.displayName ??
              source?.client.displayName ??
              'No client chosen yet',
            number: editing ? editing.number : 'Numbered when saved',
            issued: dayText(scheduledFor || today),
            due: shownDue ? dayText(shownDue) : 'Not chosen yet',
            // I-N02: a custom due date has no terms to show.
            terms: terms !== CUSTOM ? paymentTermLabel(terms) : null,
            lines: parsed.map((l, i) => ({
              key: String(lines[i]?.key ?? i),
              description: l.description || 'No description yet',
              quantity: Number.isFinite(l.quantity) ? String(l.quantity) : '',
              amount: money(lineAmountsCents[i] ?? 0),
            })),
            totals: [
              ['Subtotal', money(subtotalCents), false] as const,
              ...(discountCents > 0
                ? [['Discount', `−${money(discountCents)}`, false] as const]
                : []),
              // As the saved invoice and its PDF word them: the tax of a chosen rate, then what
              // was paid (an invoice being corrected) and what is still due.
              ...(rateBps > 0 ? [[`Tax (${pct(rateBps)})`, money(taxCents), false] as const] : []),
              ['Total', money(totalCents), true] as const,
              ...(paidCents > 0 ? [['Paid', `−${money(paidCents)}`, false] as const] : []),
              ['Balance due', money(Math.max(0, totalCents - paidCents)), true] as const,
            ],
            discountReason: discountCents > 0 ? discountReason.trim() || null : null,
            notes: notes.trim() ? notes : null,
            memo: chosenTemplate?.memo ?? null,
            footer: chosenTemplate?.footer ?? null,
            attachments: attachedText(documentIds.length),
          }}
        />
      </Modal>
    </div>
  );
}
