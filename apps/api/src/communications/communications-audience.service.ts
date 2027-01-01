import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@firmivra/db';
import type {
  AudienceCandidatePage,
  AudienceChip,
  AudienceSummary,
  CommunicationChannel,
  SelectAllAudienceResult,
} from '@firmivra/types';
import type { z } from 'zod';
import { ADDRESS_CHANGED, mask } from './communications.common.js';
import type { AudienceCandidatesQ, SelectAllAudienceBody } from './communications-input.js';
import { type SegCtx, CommunicationSegmentsService } from './communications-segments.service.js';

type Out<S extends z.ZodType> = z.output<S>;

export interface Person {
  kind: 'CLIENT' | 'LEAD';
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}
export type Reason = 'UNSUBSCRIBED' | 'INVALID' | 'MISSING_CHANNEL' | 'NO_CONSENT' | 'DUPLICATE';
/** The code a recipient left out for this reason is saved with. */
export const FAILURE_CODE: Record<Reason, string> = {
  UNSUBSCRIBED: 'unsubscribed',
  INVALID: 'invalid_address',
  MISSING_CHANNEL: 'missing_address',
  NO_CONSENT: 'no_consent',
  DUPLICATE: 'duplicate',
};
/** R3-R05: how an announcement reaches a client: in the portal, or by email (no portal login). */
export type AnnouncementRoute = 'PORTAL' | 'EMAIL';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164 = /^\+[1-9]\d{6,14}$/;

/** A phone number as +E.164 when it can be one (a 10-digit US number gets +1), else null. */
export function e164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  const candidate = raw.trim().startsWith('+')
    ? `+${digits}`
    : digits.length === 10
      ? `+1${digits}`
      : digits.length === 11 && digits.startsWith('1')
        ? `+${digits}`
        : '';
  return E164.test(candidate) ? candidate : null;
}

export const keyOf = (p: { kind: string; id: string }) => `${p.kind[0]}:${p.id}`;

/** The address a person is reached at on a channel, or null. */
export const addressOf = (p: Person, channel: CommunicationChannel): string | null =>
  channel === 'EMAIL' ? p.email : channel === 'SMS' ? p.phone : null;

/** Who a campaign goes to, and who must be left out and why (recalculated whenever it is asked for). */
@Injectable()
export class CommunicationAudienceService {
  constructor(private readonly segments: CommunicationSegmentsService) {}

  /** Why each person cannot get the channel (absent = eligible). Consent and address checks. */
  async reasons(
    ctx: Pick<SegCtx, 'tx' | 'businessId'>,
    channel: CommunicationChannel,
    people: Person[],
  ): Promise<Map<string, Exclude<Reason, 'DUPLICATE'>>> {
    const out = new Map<string, Exclude<Reason, 'DUPLICATE'>>();
    if (channel === 'ANNOUNCEMENT') return (await this.announcementReach(ctx, people)).reasons;
    const clientIds = people.filter((p) => p.kind === 'CLIENT').map((p) => p.id);
    const leadIds = people.filter((p) => p.kind === 'LEAD').map((p) => p.id);
    const rows = await ctx.tx.communicationConsent.findMany({
      where: {
        businessId: ctx.businessId,
        channel,
        OR: [{ clientId: { in: clientIds } }, { leadId: { in: leadIds } }],
      },
      select: { clientId: true, leadId: true, status: true, source: true },
    });
    // Communications Review 3 R09: a bounce on an address that has changed since no longer
    // leaves the person out.
    const consent = new Map(
      rows.map((r) => [
        r.clientId ? `C:${r.clientId}` : `L:${r.leadId}`,
        (r.status === 'BOUNCED' || r.status === 'INVALID') && r.source === ADDRESS_CHANGED
          ? null
          : r.status,
      ]),
    );
    for (const p of people) {
      const address = addressOf(p, channel);
      const standing = consent.get(keyOf(p));
      if (!address) out.set(keyOf(p), 'MISSING_CHANNEL');
      else if (channel === 'EMAIL' ? !EMAIL.test(address) : e164(address) === null)
        out.set(keyOf(p), 'INVALID');
      else if (standing === 'OPTED_OUT' || standing === 'COMPLAINED')
        out.set(keyOf(p), 'UNSUBSCRIBED');
      else if (standing === 'BOUNCED' || standing === 'INVALID') out.set(keyOf(p), 'INVALID');
      // A text needs an opt-in on record; an email only needs that nobody opted out.
      else if (channel === 'SMS' && standing !== 'OPTED_IN') out.set(keyOf(p), 'NO_CONSENT');
    }
    return out;
  }

  /**
   * How each person can get an announcement, or why not. CM-F05: a client with an active portal
   * login sees it in the portal, as before (unless they turned portal announcements off).
   * R3-R05: a client without a portal login gets it by email instead, with a no-login unsubscribe
   * link, unless they opted out of announcement emails or of all email, or the address is
   * missing, invalid or bouncing. Leads have no portal and are never sent announcements.
   */
  async announcementReach(
    ctx: Pick<SegCtx, 'tx' | 'businessId'>,
    people: Person[],
  ): Promise<{
    reasons: Map<string, Exclude<Reason, 'DUPLICATE'>>;
    routes: Map<string, AnnouncementRoute>;
  }> {
    const reasons = new Map<string, Exclude<Reason, 'DUPLICATE'>>();
    const routes = new Map<string, AnnouncementRoute>();
    const ids = people.filter((p) => p.kind === 'CLIENT').map((p) => p.id);
    const [accounts, optOuts, consents] = ids.length
      ? await Promise.all([
          ctx.tx.clientAccount.findMany({
            where: { businessId: ctx.businessId, clientId: { in: ids }, status: 'ACTIVE' },
            select: { clientId: true },
          }),
          ctx.tx.communicationOptOut.findMany({
            where: { businessId: ctx.businessId, clientId: { in: ids }, category: 'ANNOUNCEMENT' },
            select: { clientId: true, channel: true },
          }),
          ctx.tx.communicationConsent.findMany({
            where: { businessId: ctx.businessId, channel: 'EMAIL', clientId: { in: ids } },
            select: { clientId: true, status: true, source: true },
          }),
        ])
      : [[], [], []];
    const portal = new Set(accounts.map((a) => a.clientId));
    const off = new Set(optOuts.map((o) => `${o.channel}:${o.clientId}`));
    // Communications Review 3 R09: a bounce on an address that has changed since no longer counts.
    const standing = new Map(
      consents.map((r) => [
        r.clientId,
        (r.status === 'BOUNCED' || r.status === 'INVALID') && r.source === ADDRESS_CHANGED
          ? null
          : r.status,
      ]),
    );
    for (const p of people) {
      const key = keyOf(p);
      if (p.kind === 'LEAD') reasons.set(key, 'MISSING_CHANNEL');
      else if (portal.has(p.id)) {
        if (off.has(`PORTAL:${p.id}`)) reasons.set(key, 'UNSUBSCRIBED');
        else routes.set(key, 'PORTAL');
      } else {
        const said = standing.get(p.id);
        if (!p.email) reasons.set(key, 'MISSING_CHANNEL');
        else if (!EMAIL.test(p.email)) reasons.set(key, 'INVALID');
        else if (off.has(`EMAIL:${p.id}`) || said === 'OPTED_OUT' || said === 'COMPLAINED')
          reasons.set(key, 'UNSUBSCRIBED');
        else if (said === 'BOUNCED' || said === 'INVALID') reasons.set(key, 'INVALID');
        else routes.set(key, 'EMAIL');
      }
    }
    return { reasons, routes };
  }

  private async loadPeople(ctx: SegCtx, clientIds: string[], leadIds: string[]): Promise<Person[]> {
    const [cs, ls] = await Promise.all([
      clientIds.length
        ? ctx.tx.client.findMany({
            where: { AND: [this.segments.clientReach(ctx), { id: { in: clientIds } }] },
            select: { id: true, displayName: true, email: true, phone: true },
          })
        : [],
      leadIds.length
        ? ctx.tx.lead.findMany({
            where: { AND: [this.segments.leadReach(ctx), { id: { in: leadIds } }] },
            select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          })
        : [],
    ]);
    return [
      ...cs.map((c) => ({
        kind: 'CLIENT' as const,
        id: c.id,
        name: c.displayName,
        email: c.email,
        phone: c.phone,
      })),
      ...ls.map((l) => ({
        kind: 'LEAD' as const,
        id: l.id,
        name: `${l.firstName} ${l.lastName}`,
        email: l.email,
        phone: l.phone,
      })),
    ];
  }

  /** The audience of a campaign as it stands now: the summary, the people to send to, and those left out. */
  async compute(
    ctx: SegCtx,
    comm: { id: string; channel: CommunicationChannel },
  ): Promise<{
    summary: AudienceSummary;
    eligible: Person[];
    excluded: { person: Person; reason: Reason }[];
    /** R3-R05: an announcement's route for each eligible person (empty for other channels). */
    routes: Map<string, AnnouncementRoute>;
  }> {
    const entries = await ctx.tx.communicationAudienceEntry.findMany({
      where: { businessId: ctx.businessId, communicationId: comm.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const clientIds = new Set<string>();
    const leadIds = new Set<string>();
    const outC = new Set<string>();
    const outL = new Set<string>();
    const chips: AudienceChip[] = [];
    const labels = await this.labelsFor(ctx, entries);
    for (const e of entries) {
      if (e.kind === 'SEGMENT' && e.segmentId) {
        const seg = await this.segments.peopleOf(ctx, e.segmentId);
        const count = seg ? seg.clientIds.length + seg.leadIds.length : 0;
        seg?.clientIds.forEach((id) => clientIds.add(id));
        seg?.leadIds.forEach((id) => leadIds.add(id));
        chips.push({
          kind: 'SEGMENT',
          id: e.segmentId,
          label: seg?.name ?? e.segmentName ?? 'Segment',
          count,
        });
      } else if (e.kind === 'CLIENT' && e.clientId) clientIds.add(e.clientId);
      else if (e.kind === 'LEAD' && e.leadId) leadIds.add(e.leadId);
      else if (e.kind === 'EXCLUDE_CLIENT' && e.clientId) outC.add(e.clientId);
      else if (e.kind === 'EXCLUDE_LEAD' && e.leadId) outL.add(e.leadId);
      if (e.kind !== 'SEGMENT') {
        const id = (e.clientId ?? e.leadId) as string;
        chips.push({
          kind: e.kind as AudienceChip['kind'],
          id,
          label: labels.get(id) ?? 'Contact',
          count: null,
        });
      }
    }
    const people = await this.loadPeople(ctx, [...clientIds], [...leadIds]);
    const manual = people.filter((p) => (p.kind === 'CLIENT' ? outC : outL).has(p.id));
    const rest = people.filter((p) => !(p.kind === 'CLIENT' ? outC : outL).has(p.id));
    const reach = comm.channel === 'ANNOUNCEMENT' ? await this.announcementReach(ctx, rest) : null;
    const why = reach ? reach.reasons : await this.reasons(ctx, comm.channel, rest);
    const excluded: { person: Person; reason: Reason }[] = [];
    const eligible: Person[] = [];
    const seen = new Set<string>();
    const ordered = [...rest].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    for (const p of ordered) {
      const reason = why.get(keyOf(p));
      if (reason) {
        excluded.push({ person: p, reason });
        continue;
      }
      const address = addressOf(p, comm.channel);
      const dedupe =
        comm.channel === 'EMAIL'
          ? (address as string).toLowerCase()
          : comm.channel === 'SMS'
            ? (e164(address) as string)
            : keyOf(p);
      if (seen.has(dedupe)) excluded.push({ person: p, reason: 'DUPLICATE' });
      else {
        seen.add(dedupe);
        eligible.push(p);
      }
    }
    const n = (r: Reason | Reason[]) =>
      excluded.filter((x) => (Array.isArray(r) ? r : [r]).includes(x.reason)).length;
    return {
      summary: {
        selectedCount: people.length,
        autoExcluded: {
          unsubscribed: n('UNSUBSCRIBED'),
          invalid: n('INVALID'),
          missingChannel: n('MISSING_CHANNEL'),
          duplicate: n('DUPLICATE'),
          ineligible: n('NO_CONSENT'),
        },
        manualExcludedCount: manual.length,
        finalCount: eligible.length,
        chips,
        calculatedAt: new Date().toISOString(),
        // R3-R05: how many see it in the portal and how many get it by email.
        reach: reach
          ? {
              portal: eligible.filter((p) => reach.routes.get(keyOf(p)) === 'PORTAL').length,
              email: eligible.filter((p) => reach.routes.get(keyOf(p)) === 'EMAIL').length,
            }
          : null,
      },
      eligible,
      excluded,
      routes: reach?.routes ?? new Map<string, AnnouncementRoute>(),
    };
  }

  private async labelsFor(
    ctx: SegCtx,
    entries: { clientId: string | null; leadId: string | null }[],
  ): Promise<Map<string, string>> {
    const c = entries.flatMap((e) => (e.clientId ? [e.clientId] : []));
    const l = entries.flatMap((e) => (e.leadId ? [e.leadId] : []));
    const people = await this.loadPeople(ctx, c, l);
    return new Map(people.map((p) => [p.id, p.name]));
  }

  // ---------- Choose Recipients ----------

  /** The filter of the active view: which table it reads and what narrows it. */
  private scope(ctx: SegCtx, q: Out<typeof SelectAllAudienceBody>) {
    const search = q.search;
    const clientBase: Prisma.ClientWhereInput[] = [
      this.segments.clientReach(ctx),
      ...(search ? [{ displayName: { contains: search, mode: 'insensitive' as const } }] : []),
    ];
    switch (q.view) {
      case 'LEADS':
        return {
          kind: 'LEAD' as const,
          where: {
            AND: [
              this.segments.leadReach(ctx),
              ...(search
                ? [
                    {
                      OR: [
                        { firstName: { contains: search, mode: 'insensitive' as const } },
                        { lastName: { contains: search, mode: 'insensitive' as const } },
                      ],
                    },
                  ]
                : []),
            ],
          } satisfies Prisma.LeadWhereInput,
        };
      case 'SEGMENTS':
      case 'LISTS':
        return {
          kind: 'SEGMENT' as const,
          where: {
            businessId: ctx.businessId,
            archivedAt: null,
            type: q.view === 'LISTS' ? ('STATIC' as const) : ('DYNAMIC' as const),
            ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
          } satisfies Prisma.CommunicationSegmentWhereInput,
        };
      case 'SERVICES':
        return {
          kind: 'CLIENT' as const,
          where: {
            AND: [
              ...clientBase,
              q.serviceId
                ? { engagements: { some: { serviceId: q.serviceId } } }
                : { id: { in: [] } },
            ],
          } satisfies Prisma.ClientWhereInput,
        };
      case 'STATUSES': {
        const ok = ['NEW', 'PENDING_DOCUMENTS', 'IN_PROGRESS', 'ACTIVE', 'ON_HOLD', 'INACTIVE'];
        return {
          kind: 'CLIENT' as const,
          where: {
            AND: [
              ...clientBase,
              q.status && ok.includes(q.status)
                ? { status: q.status as 'ACTIVE' }
                : { id: { in: [] } },
            ],
          } satisfies Prisma.ClientWhereInput,
        };
      }
      default:
        return {
          kind: 'CLIENT' as const,
          where: { AND: clientBase } satisfies Prisma.ClientWhereInput,
        };
    }
  }

  /** A service named to narrow the view is the firm's own, or 404. */
  private async assertService(ctx: SegCtx, serviceId: string | undefined) {
    if (!serviceId) return;
    const found = await ctx.tx.service.findFirst({
      where: { businessId: ctx.businessId, id: serviceId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Service not found' });
  }

  async candidates(
    ctx: SegCtx,
    channel: CommunicationChannel,
    q: Out<typeof AudienceCandidatesQ>,
  ): Promise<AudienceCandidatePage> {
    await this.assertService(ctx, q.serviceId);
    const sc = this.scope(ctx, q);
    const skip = (q.page - 1) * q.pageSize;
    const mk = (p: Person, reasons: Map<string, Exclude<Reason, 'DUPLICATE'>>) => {
      const reason = reasons.get(keyOf(p)) ?? null;
      return {
        kind: p.kind,
        id: p.id,
        label: p.name,
        secondary: mask(addressOf(p, channel)) || null,
        count: null,
        eligible: reason === null,
        ineligibleReason: reason,
      };
    };
    if (sc.kind === 'SEGMENT') {
      const [total, rows] = await Promise.all([
        ctx.tx.communicationSegment.count({ where: sc.where }),
        ctx.tx.communicationSegment.findMany({
          where: sc.where,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip,
          take: q.pageSize,
        }),
      ]);
      const items = [];
      for (const r of rows) {
        const people = await this.segments.peopleOf(ctx, r.id);
        items.push({
          kind: 'SEGMENT' as const,
          id: r.id,
          label: r.name,
          secondary: r.criteriaSummary ?? r.description,
          count: people ? people.clientIds.length + people.leadIds.length : 0,
          eligible: true,
          ineligibleReason: null,
        });
      }
      return { items, total, page: q.page, pageSize: q.pageSize };
    }
    if (sc.kind === 'LEAD') {
      const [total, rows] = await Promise.all([
        ctx.tx.lead.count({ where: sc.where }),
        ctx.tx.lead.findMany({
          where: sc.where,
          select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip,
          take: q.pageSize,
        }),
      ]);
      const people: Person[] = rows.map((l) => ({
        kind: 'LEAD',
        id: l.id,
        name: `${l.firstName} ${l.lastName}`,
        email: l.email,
        phone: l.phone,
      }));
      const reasons = await this.reasons(ctx, channel, people);
      return {
        items: people.map((p) => mk(p, reasons)),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    }
    const [total, rows] = await Promise.all([
      ctx.tx.client.count({ where: sc.where }),
      ctx.tx.client.findMany({
        where: sc.where,
        select: { id: true, displayName: true, email: true, phone: true },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        skip,
        take: q.pageSize,
      }),
    ]);
    const people: Person[] = rows.map((c) => ({
      kind: 'CLIENT',
      id: c.id,
      name: c.displayName,
      email: c.email,
      phone: c.phone,
    }));
    const reasons = await this.reasons(ctx, channel, people);
    return {
      items: people.map((p) => mk(p, reasons)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /**
   * C20: who All Contacts' "Add all eligible" adds now: the clients that view lists (with its
   * search), who may get the channel (the reasons the list marks them with) and are not in the
   * audience yet: chosen one by one, in a chosen segment, or left out by hand. Read a page at a
   * time; it stops once more than `limit` are found, since that many can never be added.
   * `chosenClients` is how many clients the audience names one by one now.
   */
  async eligibleToAdd(
    ctx: SegCtx,
    comm: { id: string; channel: CommunicationChannel },
    search: string | undefined,
    limit: number,
  ): Promise<{ people: Person[]; chosenClients: number }> {
    const entries = await ctx.tx.communicationAudienceEntry.findMany({
      where: { businessId: ctx.businessId, communicationId: comm.id },
      select: { kind: true, segmentId: true, clientId: true },
    });
    const inIt = new Set<string>();
    let chosenClients = 0;
    for (const e of entries) {
      if (e.kind === 'SEGMENT' && e.segmentId)
        (await this.segments.peopleOf(ctx, e.segmentId))?.clientIds.forEach((id) => inIt.add(id));
      else if ((e.kind === 'CLIENT' || e.kind === 'EXCLUDE_CLIENT') && e.clientId) {
        inIt.add(e.clientId);
        if (e.kind === 'CLIENT') chosenClients += 1;
      }
    }
    const sc = this.scope(ctx, {
      communicationId: comm.id,
      view: 'CONTACTS',
      ...(search ? { search } : {}),
    });
    if (sc.kind !== 'CLIENT') throw new Error('All Contacts lists clients');
    const PAGE = 1_000;
    const people: Person[] = [];
    let after: string | null = null;
    for (;;) {
      const rows: {
        id: string;
        displayName: string;
        email: string | null;
        phone: string | null;
      }[] = await ctx.tx.client.findMany({
        where: { AND: [sc.where, ...(after ? [{ id: { gt: after } }] : [])] },
        select: { id: true, displayName: true, email: true, phone: true },
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      const fresh: Person[] = rows
        .filter((r) => !inIt.has(r.id))
        .map((c) => ({
          kind: 'CLIENT',
          id: c.id,
          name: c.displayName,
          email: c.email,
          phone: c.phone,
        }));
      const why = await this.reasons(ctx, comm.channel, fresh);
      people.push(...fresh.filter((p) => !why.has(keyOf(p))));
      if (rows.length < PAGE || people.length > limit) break;
      after = rows[rows.length - 1]?.id ?? null;
    }
    // In the list's order, so the picker shows them as All Contacts does.
    people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { people, chosenClients };
  }

  /** Every eligible record in the filtered scope, at most 1,000. */
  async selectAll(
    ctx: SegCtx,
    channel: CommunicationChannel,
    q: Out<typeof SelectAllAudienceBody>,
  ): Promise<SelectAllAudienceResult> {
    await this.assertService(ctx, q.serviceId);
    const sc = this.scope(ctx, q);
    const LIMIT = 1_000;
    if (sc.kind === 'SEGMENT') {
      const rows = await ctx.tx.communicationSegment.findMany({
        where: sc.where,
        select: { id: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: LIMIT + 1,
      });
      return {
        clientIds: [],
        leadIds: [],
        segmentIds: rows.slice(0, LIMIT).map((r) => r.id),
        truncated: rows.length > LIMIT,
      };
    }
    const people: Person[] =
      sc.kind === 'LEAD'
        ? (
            await ctx.tx.lead.findMany({
              where: sc.where,
              select: { id: true, firstName: true, lastName: true, email: true, phone: true },
              orderBy: [{ lastName: 'asc' }, { id: 'asc' }],
              take: 5_000,
            })
          ).map((l) => ({
            kind: 'LEAD' as const,
            id: l.id,
            name: `${l.firstName} ${l.lastName}`,
            email: l.email,
            phone: l.phone,
          }))
        : (
            await ctx.tx.client.findMany({
              where: sc.where,
              select: { id: true, displayName: true, email: true, phone: true },
              orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
              take: 5_000,
            })
          ).map((c) => ({
            kind: 'CLIENT' as const,
            id: c.id,
            name: c.displayName,
            email: c.email,
            phone: c.phone,
          }));
    const reasons = await this.reasons(ctx, channel, people);
    const ok = people.filter((p) => !reasons.has(keyOf(p)));
    const chosen = ok.slice(0, LIMIT);
    return {
      clientIds: chosen.filter((p) => p.kind === 'CLIENT').map((p) => p.id),
      leadIds: chosen.filter((p) => p.kind === 'LEAD').map((p) => p.id),
      segmentIds: [],
      truncated: ok.length > LIMIT || people.length >= 5_000,
    };
  }
}
