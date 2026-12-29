import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import type { DemoTimeOfDay, PublicDemoRequest, PublicDemoRequestResponse } from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { canonicalIp, networkOf } from '../common/network.js';
import { requestContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';

type Body = z.output<typeof PublicDemoRequest>;

/**
 * Requests from one IP, and from one /24 (IPv4) or /48 (IPv6) network, in an hour, counted in the
 * database from this module's attempt rows (platform audit rows with the IP and network, never
 * the visitor's details), so every API task shares them. Mutable for tests.
 */
export const DEMO_REQUEST_LIMITS = { perIpPerHour: 5, perNetworkPerHour: 20 };
const HOUR_MS = 60 * 60_000;
const ATTEMPT = 'public_demo_request.attempt';
export const DEMO_TOPIC = 'Website demo request';
const TIME_OF_DAY: Record<DemoTimeOfDay, string> = {
  MORNING: 'Morning',
  AFTERNOON: 'Afternoon',
  EVENING: 'Evening',
};

const rateLimited = () =>
  new HttpException(
    { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** An advisory try-lock for this transaction: busy is a burst, refused (as R4's submit does). */
export async function tryLock(tx: TxClient, key: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS ok`;
  return row?.ok === true;
}

/**
 * The website's Schedule Demo (FIR-70 H07). In platform scope (RLS: app_is_sales_team lets the
 * signed-out platform scope use the sales tables), the visitor's sales contact is found by email
 * or added, and a PENDING demo request is added on it: Super Admin > Leads & CRM > Demos shows it
 * like one added there. An existing contact is never changed by a visitor. Nothing is returned
 * but `{ ok: true }`, so the form says nothing about who is already a contact.
 */
@Injectable()
export class PublicDemoRequestsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  async create(body: Body): Promise<PublicDemoRequestResponse> {
    const rawIp = requestContext.getStore()?.ip;
    const ip = canonicalIp(rawIp);
    const net = networkOf(rawIp);
    const trap = body.website !== undefined && body.website !== '';

    const kept = await this.database.withScope({ kind: 'platform' }, async (tx) => {
      if (!(await tryLock(tx, `fv-demo-request-net:${net}`))) return false;
      const attempts = (field: 'ip' | 'net', value: string) =>
        tx.auditLog.count({
          where: {
            businessId: null,
            action: ATTEMPT,
            createdAt: { gt: new Date(Date.now() - HOUR_MS) },
            metadata: { path: [field], equals: value },
          },
        });
      if (
        (await attempts('ip', ip)) >= DEMO_REQUEST_LIMITS.perIpPerHour ||
        (await attempts('net', net)) >= DEMO_REQUEST_LIMITS.perNetworkPerHour
      ) {
        return false;
      }
      await this.audit.logIn(tx, ATTEMPT, { type: 'sales_demo_request' }, { ip, net });
      if (trap) return true;

      const existing = await tx.salesContact.findFirst({
        where: { emailNormalized: body.email.toLowerCase() },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      const contact =
        existing ??
        (await tx.salesContact.create({
          data: { name: body.name, email: body.email, phone: body.phone ?? null },
          select: { id: true },
        }));
      const notes = [
        'Requested on the website: the visitor asks for available demo times by email.',
        existing ? `Name given: ${body.name}` : null,
        existing && body.phone ? `Phone given: ${body.phone}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      const row = await tx.salesDemoRequest.create({
        data: {
          contactId: contact.id,
          topic: DEMO_TOPIC,
          preferredTime: `${TIME_OF_DAY[body.timeOfDay]} (${body.timeZone})`,
          notes,
        },
        select: { id: true },
      });
      // A platform event: no firm, no actor, and none of the visitor's details.
      await this.audit.logIn(
        tx,
        'crm_demo.requested_on_website',
        { type: 'sales_demo_request', id: row.id },
        { contactId: contact.id, newContact: !existing },
      );
      return true;
    });
    if (!kept) throw rateLimited();
    return { ok: true };
  }
}
