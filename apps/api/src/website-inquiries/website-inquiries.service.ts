import { HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  CALLBACK_TIMES,
  CONTACT_TOPICS,
  type PublicInquiry,
  type PublicInquiryResponse,
  SUPPORT_CATEGORIES,
  type UpdateWebsiteInquiryRequest,
  WEBSITE_INQUIRIES_PAGE,
  type WebsiteInquiriesQuery,
  type WebsiteInquiry,
  type WebsiteInquiryKind,
  type WebsiteInquiryList,
  type WebsiteInquiryStatus,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { canonicalIp, networkOf } from '../common/network.js';
import { requestContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import { tryLock } from '../public-demo-requests/public-demo-requests.service.js';

type Body = z.output<typeof PublicInquiry>;

/**
 * Forms sent from one IP, and from one /24 (IPv4) or /48 (IPv6) network, in an hour, counted in
 * the database from this module's attempt rows (platform audit rows with the IP and network,
 * never the visitor's details), so every API task shares them. Mutable for tests.
 */
export const INQUIRY_LIMITS = { perIpPerHour: 10, perNetworkPerHour: 40 };
const HOUR_MS = 60 * 60_000;
const ATTEMPT = 'public_inquiry.attempt';

const rateLimited = () =>
  new HttpException(
    { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** One form as a `website_inquiries` row: a support request is a contact inquiry. */
function rowOf(body: Body) {
  switch (body.kind) {
    case 'FAQ_QUESTION':
      return {
        kind: body.kind,
        name: body.name,
        email: body.email,
        phone: body.phone ?? null,
        message: body.message,
      };
    case 'CONTACT':
      return {
        kind: body.kind,
        name: body.name,
        email: body.email,
        firmName: body.firmName ?? null,
        topic: CONTACT_TOPICS[body.topic],
        message: body.message,
      };
    case 'SUPPORT':
      return {
        kind: 'CONTACT' as const,
        name: body.name,
        email: body.email,
        topic: `Support: ${SUPPORT_CATEGORIES[body.category]}`,
        message: body.message,
      };
    case 'CALLBACK':
      return {
        kind: body.kind,
        name: body.name,
        phone: body.phone,
        email: body.email ?? null,
        topic: body.preferredTime ? CALLBACK_TIMES[body.preferredTime] : null,
      };
    case 'INTEGRATION_REQUEST':
      return {
        kind: body.kind,
        name: `${body.firstName} ${body.lastName}`,
        email: body.email,
        firmName: body.businessName ?? null,
        accountEmail: body.noAccount ? null : (body.accountEmail ?? null),
        productName: body.productName,
        message: body.details,
        websiteUrl: body.websiteUrl ?? null,
      };
  }
}

const SELECT = {
  id: true,
  kind: true,
  name: true,
  email: true,
  phone: true,
  firmName: true,
  topic: true,
  message: true,
  productName: true,
  websiteUrl: true,
  accountEmail: true,
  status: true,
  handledAt: true,
  createdAt: true,
} as const;

type Row = {
  [K in keyof typeof SELECT]: K extends 'handledAt'
    ? Date | null
    : K extends 'createdAt'
      ? Date
      : K extends 'id' | 'kind' | 'name' | 'status'
        ? string
        : string | null;
};

function toItem(row: Row): WebsiteInquiry {
  return {
    ...row,
    kind: row.kind as WebsiteInquiryKind,
    status: row.status as WebsiteInquiryStatus,
    handledAt: row.handledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * What visitors send from the public website (FIR-70 H08, H11, H12, H13), kept in
 * `website_inquiries` (platform data, no firm). The website adds a row in platform scope and
 * hears only `{ ok: true }`; Super Admin reads them in admin scope and marks them handled.
 */
@Injectable()
export class WebsiteInquiriesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly admin: AdminPrisma,
    private readonly audit: AuditService,
  ) {}

  async create(body: Body): Promise<PublicInquiryResponse> {
    const rawIp = requestContext.getStore()?.ip;
    const ip = canonicalIp(rawIp);
    const net = networkOf(rawIp);
    const trap = body.website !== undefined && body.website !== '';

    const kept = await this.database.withScope({ kind: 'platform' }, async (tx) => {
      if (!(await tryLock(tx, `fv-inquiry-net:${net}`))) return false;
      if (await this.overLimit(tx, ip, net)) return false;
      await this.audit.logIn(tx, ATTEMPT, { type: 'website_inquiry' }, { ip, net });
      if (trap) return true;

      const row = await tx.websiteInquiry.create({
        data: rowOf(body),
        select: { id: true, kind: true },
      });
      // A platform event: no firm, no actor, and none of the visitor's details.
      await this.audit.logIn(
        tx,
        'website_inquiry.received',
        { type: 'website_inquiry', id: row.id },
        { kind: row.kind, form: body.kind },
      );
      return true;
    });
    if (!kept) throw rateLimited();
    return { ok: true };
  }

  async list(query: WebsiteInquiriesQuery): Promise<WebsiteInquiryList> {
    const where = {
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    return this.admin.transaction(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.websiteInquiry.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: WEBSITE_INQUIRIES_PAGE,
          select: SELECT,
        }),
        tx.websiteInquiry.count({ where }),
      ]);
      return { items: rows.map(toItem), total };
    });
  }

  async update(id: string, body: UpdateWebsiteInquiryRequest): Promise<WebsiteInquiry> {
    return this.admin.transaction(async (tx) => {
      const current = await tx.websiteInquiry.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!current) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'This inquiry no longer exists.',
        });
      }
      const row = await tx.websiteInquiry.update({
        where: { id },
        data: { status: body.status },
        select: SELECT,
      });
      if (current.status !== body.status) {
        await this.audit.logIn(
          tx,
          'website_inquiry.status_changed',
          { type: 'website_inquiry', id },
          { from: current.status, to: body.status },
          { businessId: null },
        );
      }
      return toItem(row);
    });
  }

  private async overLimit(tx: TxClient, ip: string, net: string): Promise<boolean> {
    const attempts = (field: 'ip' | 'net', value: string) =>
      tx.auditLog.count({
        where: {
          businessId: null,
          action: ATTEMPT,
          createdAt: { gt: new Date(Date.now() - HOUR_MS) },
          metadata: { path: [field], equals: value },
        },
      });
    return (
      (await attempts('ip', ip)) >= INQUIRY_LIMITS.perIpPerHour ||
      (await attempts('net', net)) >= INQUIRY_LIMITS.perNetworkPerHour
    );
  }
}
