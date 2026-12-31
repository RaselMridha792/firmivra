import {
  ApiRequestError,
  AuditEntry,
  type AuditLogClient,
  AuditLogQuery,
  parseInput,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { clientFixtures, firstClientId, type MockFirmRole, mockStaff } from './clients';
import { mockOffset } from './tasks';

/**
 * Mock data for `api.auditLog` (R12): a few synthetic entries of the kinds the API writes, one of
 * them by Firmivra Support, and (Audit Log Review 3) a Firm Sign signer before and after
 * verifying and an applicability rule. Owner and Admin, as in the API: Staff get 403 FORBIDDEN,
 * before any other check.
 */
const owner = {
  userId: '00000000-0000-4000-8000-000000000101',
  name: 'Mock User',
  kind: 'STAFF' as const,
};
const entryId = (n: number) => `0199b6d3-0000-7000-8000-${String(n).padStart(12, '0')}`;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

let fixtures: readonly AuditEntry[] | undefined;

/** Built on first use (times relative to now): importing this file runs nothing. */
export function auditFixtures(): readonly AuditEntry[] {
  /** A fixture's fields; the record's name and `deleted` default as the contract does. */
  type Fields = Partial<Omit<AuditEntry, 'entity'>> &
    Pick<AuditEntry, 'action'> & {
      entity: Pick<AuditEntry['entity'], 'type' | 'id'> & Partial<AuditEntry['entity']>;
    };
  const entry = (n: number, fields: Fields) =>
    // Parsed, so a fixture that breaks the contract fails on first use.
    AuditEntry.parse({
      id: entryId(n),
      at: minutesAgo(n * 37),
      actor: owner,
      metadata: {},
      ip: '203.0.113.10',
      requestId: `mock-request-${n}`,
      ...fields,
    });
  fixtures ??= [
    // A change of each kind of value: null to empty text, true to false, zero to a number.
    entry(1, {
      action: 'appointment.rescheduled',
      entity: {
        type: 'appointment',
        id: '0199b6c3-0000-7000-8000-000000000001',
        name: 'Tax Planning with Jamie Sample',
        linked: true,
      },
      actor: { ...mockStaff, kind: 'STAFF' },
      metadata: {
        changes: {
          location: { from: null, to: '' },
          reminderSent: { from: true, to: false },
          bufferMinutes: { from: 0, to: 15 },
        },
      },
    }),
    entry(2, {
      action: 'client_account.approved',
      entity: {
        type: 'client_account',
        id: '0199b6a1-0000-7000-8000-0000000000a1',
        name: 'Jamie Sample',
      },
      metadata: { clientId: firstClientId, linked: false },
    }),
    entry(3, {
      action: 'client.created',
      entity: { type: 'client', id: firstClientId, name: 'Jamie Sample', linked: true },
      metadata: { from: 'portal_sign_up' },
    }),
    entry(4, {
      action: 'auth.signed_in',
      entity: { type: 'user', id: firstClientId },
      actor: {
        userId: '0199b6a1-0000-7000-8000-0000000000c1',
        name: 'Jamie Sample',
        kind: 'CLIENT',
      },
      metadata: { pool: 'CLIENT' },
    }),
    entry(5, {
      action: 'membership.invited',
      // The invitation was withdrawn since: the record is gone (M01a).
      entity: {
        type: 'membership',
        id: '0199b6a0-0000-7000-8000-0000000000e1',
        name: 'Deleted team member',
        deleted: true,
      },
      metadata: { role: 'STAFF', resent: false },
    }),
    // A Super Admin's read through a support grant: never the person or their IP.
    entry(6, {
      action: 'client.viewed',
      entity: { type: 'client', id: firstClientId },
      actor: { userId: null, name: 'Firmivra Support', kind: 'PLATFORM' },
      metadata: { via: 'support_grant' },
      ip: null,
    }),
    // AL-R01: a signer once verified, by the name on the request; before that, a visitor.
    entry(7, {
      action: 'esign.signer_signed',
      entity: {
        type: 'esign_recipient',
        id: '0199b6e1-0000-7000-8000-0000000000f1',
        name: 'Jamie Sample (2026 Engagement Letter)',
      },
      actor: { userId: null, name: 'Jamie Sample', kind: 'SIGNER' },
      metadata: { requestId: '0199b6e0-0000-7000-8000-0000000000f0' },
      ip: '203.0.113.40',
      requestId: 'mock-request-7',
    }),
    entry(8, {
      action: 'esign.signer_link_opened',
      entity: {
        type: 'esign_recipient',
        id: '0199b6e1-0000-7000-8000-0000000000f1',
        name: 'Jamie Sample (2026 Engagement Letter)',
      },
      actor: { userId: null, name: 'Unverified visitor', kind: 'VISITOR' },
      metadata: { requestId: '0199b6e0-0000-7000-8000-0000000000f0' },
      ip: '203.0.113.40',
    }),
    // AL-R02: an applicability rule links to its setup page.
    entry(9, {
      action: 'compliance.rule_updated',
      entity: {
        type: 'compliance_rule',
        id: '0199b6f1-0000-7000-8000-0000000000d1',
        name: 'S corporations file Form 1120-S',
        linked: true,
      },
      metadata: { changes: { active: { from: false, to: true } } },
    }),
    // Templates M20: a template's use, only when a spec asks for it (sessionStorage
    // 'firmivra-mock:audit-template-use'), so the other specs keep their nine entries.
    ...(typeof window !== 'undefined' &&
    window.sessionStorage.getItem('firmivra-mock:audit-template-use') === '1'
      ? [
          entry(10, {
            action: 'message_template.used',
            entity: {
              type: 'message_template',
              id: '0199b6f2-0000-7000-8000-0000000000e1',
              name: 'Appointment Reminder Text',
              linked: true,
            },
            actor: { ...mockStaff, kind: 'STAFF' },
            metadata: {
              version: 2,
              purpose: 'MESSAGE',
              usedFor: 'outbound_message',
              usedForId: '0199b6f2-0000-7000-8000-0000000000e2',
            },
          }),
        ]
      : []),
  ];
  return fixtures;
}

const DAY_MS = 24 * 60 * 60_000;
/** The API's default view without from and to: the last 30 days (audit-log.logic.ts). */
const DEFAULT_RANGE_DAYS = 30;
/** Firmivra's audit retention policy, as the API reads it (7 years). */
const RETENTION_DAYS = 2555;

/**
 * Compliance Review 3, D03: a spec gives the firm its own audit history period, in days, with
 * sessionStorage 'firmivra-mock:audit-retention-days'.
 */
function mockRetention() {
  const own = Number(sessionStorage.getItem('firmivra-mock:audit-retention-days') ?? 0);
  return own
    ? { days: own, source: 'FIRM' as const, appDeletes: false as const }
    : { days: RETENTION_DAYS, source: 'FIRMIVRA' as const, appDeletes: false as const };
}

let retained: readonly AuditEntry[] | undefined;

/**
 * AL-R12: two entries kept from long before the default view (one 400 days old, one about three
 * years old), built on first use like the others. Only a range that reaches back to them shows
 * them, as in the API.
 */
export function retainedFixtures(): readonly AuditEntry[] {
  const base = auditFixtures()[2]!;
  const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
  retained ??= [
    AuditEntry.parse({
      ...base,
      id: entryId(201),
      at: daysAgo(400),
      action: 'client.updated',
      metadata: { changes: { phone: { from: null, to: 'added' } } },
      requestId: 'mock-request-201',
    }),
    AuditEntry.parse({
      ...base,
      id: entryId(202),
      at: daysAgo(1100),
      action: 'client.created',
      metadata: { from: 'firm' },
      requestId: 'mock-request-202',
    }),
  ];
  return retained;
}

const copy = <T>(value: T): T => structuredClone(value);

/** The fixtures a query matches, as the API filters them. */
function matching(q: ReturnType<typeof parseInput<typeof AuditLogQuery>>) {
  const base = auditFixtures()[0]!;
  const compliance = auditFixtures()[8]!;
  const legacyDenied =
    q.action === 'access.'
      ? [
          AuditEntry.parse({
            ...base,
            id: entryId(91),
            action: 'access.denied',
            entity: { type: 'route', id: 'GET /business/audit-log/export' },
            outcome: undefined,
            metadata: {},
          }),
        ]
      : null;
  const pageRestore =
    q.action === 'mock.history.'
      ? Array.from({ length: 55 }, (_, i) =>
          AuditEntry.parse({
            ...compliance,
            id: entryId(100 + i),
            at: new Date(Date.now() - (i + 1) * 60_000).toISOString(),
            action: 'mock.history.page_viewed',
            metadata: { page: i + 1 },
          }),
        )
      : null;
  const exportCap =
    q.action === 'mock.exportcap.'
      ? [
          AuditEntry.parse({
            ...base,
            id: entryId(90),
            action: 'mock.exportcap.entry',
          }),
        ]
      : null;
  const source = legacyDenied ??
    pageRestore ??
    exportCap ?? [...auditFixtures(), ...retainedFixtures()];
  // Without from and to, the last 30 days, as the API reads it.
  const from = q.from ?? new Date(Date.now() - DEFAULT_RANGE_DAYS * DAY_MS).toISOString();
  const to = q.to ?? new Date().toISOString();
  return source.filter(
    (e) =>
      (!q.action ||
        (q.action.endsWith('.') ? e.action.startsWith(q.action) : e.action === q.action)) &&
      (!q.actorUserId || e.actor?.userId === q.actorUserId) &&
      (!q.entityType || e.entity.type === q.entityType) &&
      (!q.entityId || e.entity.id === q.entityId) &&
      // AL-R04: the client's own record, the rows naming them, and what they did themselves.
      (!q.clientId ||
        e.entity.id === q.clientId ||
        e.metadata['clientId'] === q.clientId ||
        (e.actor?.kind === 'CLIENT' && e.entity.id === q.clientId)) &&
      Date.parse(e.at) >= Date.parse(from) &&
      Date.parse(e.at) <= Date.parse(to),
  );
}

/** One CSV cell, quoted when it holds a comma, a quote or a line break (as the API writes). */
const cell = (value: string | null) =>
  value === null ? '' : /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** "2026-11-15 15:50:22 EST": the mock firm's zone (America/New_York), as the API writes it. */
function zoned(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).formatToParts(new Date(iso));
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value;
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')}:${p('second')} ${p('timeZoneName')}`;
}

/** An in-memory `api.auditLog`; Owner (the default) and Admin read it. */
export function createAuditLogMock(options: { role?: MockFirmRole } = {}): AuditLogClient {
  const refuseStaff = () => {
    if (options.role === 'STAFF') {
      throw new ApiRequestError(403, 'FORBIDDEN', 'Only the Owner and Admins read the audit log');
    }
  };
  return {
    list: async (query = {}) => {
      await mockDelay();
      refuseStaff();
      const q = parseInput(AuditLogQuery, query);
      const all = matching(q);
      const start = mockOffset(q.cursor);
      const items = all.slice(start, start + q.limit);
      // AL-R04: the filtered client's name, as the API reads it with the filter (the Owner and
      // Admins reach every client); null for an id that is no mock client.
      const chosen = q.clientId ? clientFixtures().find((c) => c.id === q.clientId) : undefined;
      return copy({
        items,
        nextCursor: start + q.limit < all.length ? String(start + q.limit) : null,
        ...(q.action === 'access.'
          ? {}
          : { total: q.action === 'mock.exportcap.' ? 12_345 : all.length }),
        retention: mockRetention(),
        client: chosen ? { id: chosen.id, name: chosen.displayName } : null,
      });
    },
    // The same filters as the list, every page, as the API's CSV columns.
    export: async (query = {}) => {
      await mockDelay();
      refuseStaff();
      const rows = matching(parseInput(AuditLogQuery, query));
      const lines = [
        'Entry id,Time (UTC),Time (America/New_York),Actor,Actor type,Action,Outcome,Record type,Record id,Record,IP,Request id,Details',
        ...rows.map((e) =>
          [
            e.id,
            e.at,
            zoned(e.at),
            e.actor?.name ?? 'System',
            e.actor?.kind ?? 'SYSTEM',
            e.action,
            e.outcome,
            e.entity.type,
            e.entity.id,
            e.entity.name,
            e.ip,
            e.requestId,
            Object.keys(e.metadata).length ? JSON.stringify(e.metadata) : null,
          ]
            .map((value) => cell(value ?? null))
            .join(','),
        ),
      ];
      const crlf = String.fromCharCode(13, 10);
      return {
        name: 'audit-log.csv',
        type: 'text/csv; charset=utf-8',
        text: `${lines.join(crlf)}${crlf}`,
        entries: query.action === 'mock.exportcap.' ? 10_000 : rows.length,
      };
    },
  };
}
