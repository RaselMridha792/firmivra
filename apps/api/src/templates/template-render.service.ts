import { Inject, Injectable } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import {
  FOOTER_EMAIL_KINDS,
  type MessageTemplateKind,
  type PreviewTemplateRequest,
  type RenderedTemplate,
  type TemplateBrandingView,
} from '@firmivra/types';
import type { ClientsActor } from '../clients/clients.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { reach, visibleLead } from '../leads/pipeline.shared.js';
import { LIVE_TASK, liveClient } from '../tasks/task-common.js';
import { notFound } from '../workspaces/common.js';
import { sanitize, stripTags } from './html.js';
import { BUILT_IN_FIELDS, fill, smsLength } from './merge-fields.js';
import { PLAIN_KINDS } from './templates.common.js';
import { withClient } from '../appointments/appointment-party.js';
import { inFullWhere } from '../appointments/calendar-data.js';
import { logoUrl } from '../settings/logo-checks.js';
import { firmFooter } from './firm-footer.js';

/** What a render needs from a template: the master text, never a client's data. */
export interface Renderable {
  kind: MessageTemplateKind;
  subject: string | null;
  previewText: string | null;
  body: string;
}

type Values = Map<string, string>;

/** R3-R03: the fields marked sensitive, which an SMS never fills (lower case). */
const SENSITIVE = new Set(
  BUILT_IN_FIELDS.filter((f) => f.sensitive).map((f) => f.key.toLowerCase()),
);

const put = (values: Values, key: string, value: string | null | undefined) => {
  if (value !== null && value !== undefined && value !== '') values.set(key.toLowerCase(), value);
};

function dateIn(timeZone: string, at: Date, style: 'date' | 'time' | 'short'): string {
  const options: Intl.DateTimeFormatOptions =
    style === 'time'
      ? { hour: 'numeric', minute: '2-digit' }
      : style === 'short'
        ? { year: 'numeric', month: 'long', day: 'numeric' }
        : { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  return new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(at);
}

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);

/**
 * Fills a template from live records at use time. The master template is never rewritten with one
 * client's data: this returns the rendered text and leaves the template as it is. A value is data,
 * never markup (escaped in HTML), and a field no value resolves is listed, not blanked. The result
 * is sanitized again after rendering. Other modules (Communications, Automations, Appointments)
 * call `render` and then record the use.
 */
@Injectable()
export class TemplateRenderService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /**
   * Y10: the branding a template's output carries (see TemplateBrandingView): emails the footer
   * and disclaimer; Letters and Notices also the letterhead (when on) and the firm signature.
   */
  async branding(
    tx: TxClient,
    businessId: string,
    kind: MessageTemplateKind,
  ): Promise<TemplateBrandingView | null> {
    const letter = kind === 'LETTER_NOTICE';
    if (!letter && !FOOTER_EMAIL_KINDS.includes(kind)) return null;
    const { footer, disclaimer } = await firmFooter(tx, businessId);
    if (!letter) return { letterhead: null, signature: null, footer, disclaimer };
    const b = await tx.templateBranding.findUnique({
      where: { businessId },
      select: { signatureText: true, letterheadEnabled: true },
    });
    const signature = b?.signatureText?.trim() || null;
    if (b && !b.letterheadEnabled) return { letterhead: null, signature, footer, disclaimer };
    const firm = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { name: true, legalName: true, slug: true },
    });
    const s = await tx.businessSettings.findUnique({ where: { businessId } });
    const place = [s?.city, [s?.state, s?.postalCode].filter(Boolean).join(' ')]
      .filter(Boolean)
      .join(', ');
    const lines = [
      s?.addressLine1,
      s?.addressLine2,
      place,
      s?.contactPhone,
      s?.contactEmail,
      s?.website,
    ]
      .map((x) => x?.trim())
      .filter((x): x is string => !!x);
    return {
      letterhead: {
        name: firm.legalName?.trim() || firm.name,
        logoUrl: logoUrl(
          this.env.PORTAL_BASE_URL,
          firm.slug,
          s?.logoLightKey ?? s?.logoKey,
          s?.logoLightKey ? 'light' : 'dark',
        ),
        lines,
      },
      signature,
      footer,
      disclaimer,
    };
  }

  private portal(slug: string, path = '') {
    return `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${slug}${path}`;
  }

  /** The made-up values of a preview without a client. Custom fields show their fallback or key. */
  async sampleValues(tx: TxClient, businessId: string): Promise<Values> {
    const values: Values = new Map(BUILT_IN_FIELDS.map((f) => [f.key.toLowerCase(), f.example]));
    for (const c of await tx.customMergeField.findMany({ where: { businessId } })) {
      put(values, c.key, c.fallback ?? `Sample ${c.label}`);
    }
    return values;
  }

  /**
   * The values for one use: the firm, the person acting (Staff fields), the client when given, and
   * the appointment, invoice or task by id. Every id is looked up inside the firm: another firm's
   * id is NOT_FOUND, as an unknown one. Nothing sensitive is added unless its record is named.
   */
  async liveValues(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    ids: Pick<
      PreviewTemplateRequest,
      'clientId' | 'appointmentId' | 'invoiceId' | 'taskId' | 'signUpId' | 'leadId'
    >,
  ): Promise<Values> {
    const values: Values = new Map();
    const firm = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { name: true, slug: true },
    });
    const settings = await tx.businessSettings.findUnique({ where: { businessId } });
    const zone = settings?.timezone ?? 'America/New_York';

    put(values, 'Business Name', firm.name);
    put(values, 'Company Phone', settings?.contactPhone);
    put(values, 'Company Email', settings?.contactEmail);
    put(values, 'Company Website', settings?.website);
    const address = [
      settings?.addressLine1,
      settings?.addressLine2,
      [settings?.city, [settings?.state, settings?.postalCode].filter(Boolean).join(' ')]
        .filter(Boolean)
        .join(', '),
    ]
      .filter(Boolean)
      .join(', ');
    put(values, 'Company Address', address);

    const me = await tx.membership.findFirst({
      where: { businessId, userId: actor.userId },
      select: { user: { select: { name: true, email: true, phone: true } } },
    });
    put(values, 'Staff Name', me?.user.name);
    put(values, 'Preparer Name', me?.user.name);
    put(values, 'Advisor Name', me?.user.name);
    put(values, 'Staff Email', me?.user.email);
    put(values, 'Staff Phone', me?.user.phone);

    put(values, 'Client Portal Link', this.portal(firm.slug));
    // M04: a lead has no sign-in, so the portal's own pages stay open for staff to replace.
    if (ids.clientId || !ids.leadId) {
      put(values, 'Portal Message Link', this.portal(firm.slug, '/messages'));
      put(values, 'Reschedule Link', this.portal(firm.slug, '/appointments'));
      put(values, 'Document Upload Link', this.portal(firm.slug, '/documents'));
    }

    if (ids.clientId) {
      await this.client(tx, businessId, actor, ids.clientId, values, ids.appointmentId);
    }
    if (ids.signUpId) {
      const s = await this.signUp(tx, businessId, actor, ids.signUpId);
      const [first, ...rest] = s.name.split(' ');
      put(values, 'Client First Name', first);
      put(values, 'Client Last Name', rest.join(' '));
      put(values, 'Client Full Name', s.name);
      put(values, 'Email Address', s.email);
    }
    // M04: a lead's appointment is the one named, or else its next one.
    const own = ids.leadId ? await this.lead(tx, businessId, actor, ids.leadId, values) : undefined;
    const appointmentId = ids.appointmentId ?? (ids.clientId ? undefined : own?.nextAppointmentId);
    if (appointmentId) {
      const of = ids.clientId ? undefined : ids.leadId;
      await this.appointment(tx, businessId, actor, appointmentId, zone, values, of);
    }
    if (ids.invoiceId)
      await this.invoice(tx, businessId, actor, ids.invoiceId, zone, firm.slug, values);
    if (ids.taskId) await this.task(tx, businessId, actor, ids.taskId, values);

    for (const c of await tx.customMergeField.findMany({ where: { businessId } })) {
      put(values, c.key, c.fallback);
    }
    return values;
  }

  /**
   * A client the actor may reach: Staff only the clients assigned to them (404 otherwise). M03: or,
   * for `appointmentId`, the client of that appointment when the calendar shows it to them in full.
   */
  private async reachable(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    appointmentId?: string,
  ) {
    const client = await tx.client.findFirst({
      where: { businessId, id: clientId },
      select: {
        id: true,
        displayName: true,
        email: true,
        phone: true,
        assignedUserId: true,
        profile: { select: { firstName: true, lastName: true } },
      },
    });
    if (!client) throw notFound();
    if (actor.role === 'STAFF' && client.assignedUserId !== actor.userId) {
      const theirs = appointmentId
        ? await tx.appointment.count({
            where: { AND: [{ businessId, id: appointmentId, clientId }, inFullWhere(actor)] },
          })
        : 0;
      if (theirs === 0) throw notFound();
    }
    return client;
  }

  /**
   * R3-R03: the client a real send goes to, as the actor may see them (404 otherwise): the one
   * chosen, else the appointment's or the invoice's own. Null when none is known.
   */
  async recipient(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    ids: Pick<PreviewTemplateRequest, 'clientId' | 'appointmentId' | 'invoiceId'>,
  ) {
    const clientId =
      ids.clientId ??
      (ids.appointmentId
        ? (
            await tx.appointment.findFirst({
              where: { businessId, id: ids.appointmentId },
              select: { clientId: true },
            })
          )?.clientId
        : ids.invoiceId
          ? (
              await tx.invoice.findFirst({
                where: { businessId, id: ids.invoiceId },
                select: { clientId: true },
              })
            )?.clientId
          : null);
    if (!clientId) return null;
    const c = await this.reachable(tx, businessId, actor, clientId, ids.appointmentId);
    return { name: c.displayName, email: c.email ?? null, phone: c.phone ?? null };
  }

  /** M02: a waiting sign-up's applicant, for those who decide sign-ups (404 otherwise). */
  async signUp(tx: TxClient, businessId: string, actor: ClientsActor, id: string) {
    const account =
      actor.role === 'STAFF'
        ? null
        : await tx.clientAccount.findFirst({
            where: { businessId, id, status: 'PENDING_APPROVAL' },
            select: { email: true, user: { select: { name: true } } },
          });
    if (!account) throw notFound();
    return { name: account.user.name, email: account.email, phone: null };
  }

  /** M04: a lead by the lead pages' reach: Staff their own, never an archived one (404 otherwise). */
  private async leadOf(tx: TxClient, businessId: string, actor: ClientsActor, id: string) {
    const lead = await tx.lead.findFirst({
      where: { AND: [visibleLead(businessId), reach(actor), { id, archivedAt: null }] },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        service: { select: { name: true } },
        services: {
          orderBy: { createdAt: 'asc' },
          select: { service: { select: { name: true } } },
        },
      },
    });
    if (!lead) throw notFound();
    return lead;
  }

  /** M04: the lead a message goes to, for the review before it is used. */
  async leadRecipient(tx: TxClient, businessId: string, actor: ClientsActor, id: string) {
    const lead = await this.leadOf(tx, businessId, actor, id);
    return {
      name: `${lead.firstName} ${lead.lastName}`.trim(),
      email: lead.email,
      phone: lead.phone,
    };
  }

  /** M04: a lead's own details and services, and which appointment comes next. */
  private async lead(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    values: Values,
  ) {
    const lead = await this.leadOf(tx, businessId, actor, id);
    put(values, 'Client First Name', lead.firstName);
    put(values, 'Client Last Name', lead.lastName);
    put(values, 'Client Full Name', `${lead.firstName} ${lead.lastName}`.trim());
    put(values, 'Email Address', lead.email);
    put(values, 'Phone Number', lead.phone);
    const services = lead.services.length ? lead.services.map((s) => s.service) : [lead.service];
    put(values, 'Service Name', services.map((s) => s.name).join(', '));
    const next = await tx.appointment.findFirst({
      where: { businessId, leadId: id, status: 'SCHEDULED', startsAt: { gte: new Date() } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return { nextAppointmentId: next?.id };
  }

  private async client(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    values: Values,
    appointmentId?: string,
  ) {
    const c = await this.reachable(tx, businessId, actor, clientId, appointmentId);
    const [first, ...rest] = c.displayName.split(' ');
    put(values, 'Client First Name', c.profile?.firstName ?? first);
    put(values, 'Client Last Name', c.profile?.lastName ?? (rest.join(' ') || null));
    put(values, 'Client Full Name', c.displayName);
    put(values, 'Email Address', c.email);
    put(values, 'Phone Number', c.phone);
  }

  private async appointment(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    zone: string,
    values: Values,
    /** The lead it must belong to (already reached), for a message to that lead. */
    leadId?: string,
  ) {
    const a = await tx.appointment.findFirst({
      where: { businessId, id, ...(leadId ? { leadId } : {}) },
      select: {
        clientId: true,
        startsAt: true,
        timeZone: true,
        locationDetails: true,
        type: { select: { name: true } },
        service: { select: { name: true } },
      },
    });
    if (!a) throw notFound();
    // P4-1: a template's client fields need a client; a lead's own appointment is refused here.
    if (!leadId) await this.reachable(tx, businessId, actor, withClient(a).clientId, id);
    const at = a.timeZone ?? zone;
    put(values, 'Appointment Date', dateIn(at, a.startsAt, 'date'));
    put(values, 'Appointment Time', dateIn(at, a.startsAt, 'time'));
    put(values, 'Appointment Type', a.type?.name);
    put(values, 'Appointment Location/Link', a.locationDetails);
    put(values, 'Service Name', a.service?.name);
  }

  private async invoice(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    zone: string,
    slug: string,
    values: Values,
  ) {
    const i = await tx.invoice.findFirst({
      where: { businessId, id },
      select: {
        clientId: true,
        number: true,
        status: true,
        currency: true,
        totalCents: true,
        issuedAt: true,
        dueOn: true,
        // Templates M07: what was received, as the invoice page counts it (invoice-view money()).
        payments: {
          where: { status: { in: ['SUCCEEDED', 'REFUNDED'] } },
          select: { amountCents: true },
        },
        offlinePayments: { where: { voidedAt: null }, select: { amountCents: true } },
      },
    });
    if (!i) throw notFound();
    await this.reachable(tx, businessId, actor, i.clientId);
    put(values, 'Invoice Number', i.number);
    if (i.issuedAt) put(values, 'Invoice Date', dateIn(zone, i.issuedAt, 'short'));
    if (i.dueOn) put(values, 'Due Date', dateIn('UTC', i.dueOn, 'short'));
    put(
      values,
      'Payment Status',
      i.status === 'PAID' ? 'Paid' : i.status === 'OPEN' ? 'Open' : null,
    );
    // Templates M07: what is still to pay, as on the invoice page: the total less what was
    // received (Stripe payments that succeeded or were later refunded, and live offline payments);
    // nothing once paid. A draft or canceled invoice has no balance to state.
    if (i.status === 'PAID') put(values, 'Balance Due', money(0, i.currency));
    if (i.status === 'OPEN') {
      const received = [...i.payments, ...i.offlinePayments].reduce((s, p) => s + p.amountCents, 0);
      put(values, 'Balance Due', money(Math.max(0, i.totalCents - received), i.currency));
    }
    // Client Portal Review 3 R10: the invoice's own page, where Pay Now is.
    if (i.status === 'OPEN') put(values, 'Payment Link', this.portal(slug, `/invoices/${id}`));
  }

  private async task(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    values: Values,
  ) {
    const t = await tx.task.findFirst({
      where: { businessId, id, ...LIVE_TASK },
      select: { clientId: true, title: true, service: { select: { name: true } } },
    });
    if (!t) throw notFound();
    await this.reachable(tx, businessId, actor, liveClient(t.clientId));
    put(values, 'Task Name', t.title);
    put(values, 'Service Name', t.service?.name);
  }

  /** `sample` values given by the caller win over everything (a preview only). */
  withSample(values: Values, sample: Record<string, string> | undefined): Values {
    const merged: Values = new Map(values);
    for (const [key, value] of Object.entries(sample ?? {})) put(merged, key.trim(), value);
    return merged;
  }

  /**
   * The template rendered: the subject and preview as plain text, the body as safe HTML (an
   * email, letter, notice...) or plain text (SMS and task checklists). `unresolved` lists the
   * fields no value filled, across the subject, preview and body.
   */
  render(t: Renderable, values: Values, isSample: boolean): RenderedTemplate {
    const plain = PLAIN_KINDS.has(t.kind);
    // R3-R03: a text is not secure, so an SMS never carries a sensitive field's value.
    const sms = t.kind === 'SMS';
    const shown: Values = sms
      ? new Map([...values].filter(([key]) => !SENSITIVE.has(key)))
      : values;
    const body = fill(t.body, shown, plain ? 'text' : 'html');
    const subject = t.subject === null ? null : fill(t.subject, shown, 'text');
    const preview = t.previewText === null ? null : fill(t.previewText, shown, 'text');
    const missing = [...new Set([subject, preview, body].flatMap((r) => r?.unresolved ?? []))];
    const withheld = sms ? missing.filter((k) => SENSITIVE.has(k.toLowerCase())) : [];
    const unresolved = missing.filter((k) => !withheld.includes(k));
    const text = plain ? stripTags(body.text) : sanitize(body.text).html;
    return {
      subject: subject ? stripTags(subject.text) : null,
      previewText: preview ? stripTags(preview.text) : null,
      body: text,
      unresolved,
      sample: isSample,
      sms: t.kind === 'SMS' ? smsLength(text) : null,
      // Y10: the preview adds the firm's branding (see branding()).
      branding: null,
      withheld,
      recipient: null,
    };
  }
}
