// End-to-end: R55, Super Admin System Settings (contract in packages/types/src/admin-settings):
// the landing, the versioned sections, brand images, secret references, features and firm
// overrides, retention policies, runs and holds, maintenance windows and jobs, and defaults.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AdminBrandAsset,
  AdminBrandingSection,
  AdminEmailSection,
  AdminRestorePreview,
  AdminRestoreResult,
  AdminSettingsHistory,
  AdminEmailStatus,
  AdminFeature,
  AdminFeatureList,
  AdminFeatureOverride,
  AdminFirmDefaultSet,
  AdminGeneralSection,
  AdminLegalHold,
  AdminMaintenanceWindow,
  AdminRetentionPolicyList,
  AdminRetentionRun,
  AdminSecretRef,
  AdminSettingsOverview,
  AdminSystemHealth,
  AdminTestEmailResult,
  PortalInfo,
  type UploadPutTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { DEFAULT_PLATFORM_SUPPORT_PHONE } from '../../src/client-auth/portal-info.controller.js';
import { LOCAL_PASSWORD } from '../../src/auth/identity/local-identity.provider.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import { DOCUMENT_STORAGE } from '../../src/storage/document-storage.js';
import { MemoryStorage } from '../isolation/admin-support-writes.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const people = {
  super1: { id: randomUUID(), email: `r55s-super1-${run}@r55.test`, pool: 'ADMIN' as const },
  ownerA: { id: randomUUID(), email: `r55s-owner-${run}@r55.test`, pool: 'STAFF' as const },
};
const storage = new MemoryStorage();
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake'),
]);
let firm = '';
let app: INestApplication;
const tokens = new Map<string, string>();

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}
async function tokenFor(email: string) {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email })
    .expect(200);
  tokens.set(email, (res.body as { token: string }).token);
  return tokens.get(email)!;
}
async function call(
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  path: string,
  body?: object,
  email = people.super1.email,
  /** Another address, for the throttled routes (Restore counts 5 tries in 15 minutes per address). */
  ip?: string,
) {
  let req = request(app.getHttpServer())
    [method](`/api/v1/admin/system-settings${path}`)
    .set('authorization', `Bearer ${await tokenFor(email)}`);
  if (ip) req = req.set('x-forwarded-for', ip);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people))
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: p.pool,
          email: p.email,
          name: `Fake R55s ${p.pool}`,
        },
      });
    await tx.platformAdmin.create({ data: { userId: people.super1.id } });
    firm = (
      await tx.business.create({
        data: { slug: `r55s-${run}`, name: `Firm r55s ${run}`, status: 'ACTIVE' },
        select: { id: true },
      })
    ).id;
    await tx.platformJobControl.create({ data: { jobKey: `r55s_job_${run}`, name: 'Fake job' } });
  });
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue(storage)
    // Files are scanned at once (SCAN_MODE=local), as on a developer's machine.
    .overrideProvider(DOCUMENTS_CONFIG)
    .useValue({ bucket: 'unused', region: 'us-east-1', forcePathStyle: true, scanMode: 'local' })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('sections', () => {
  it('saves General with its version, refuses a stale one, and shows it on the landing', async () => {
    const before = AdminGeneralSection.parse(ok(await call('get', '/general')));
    const value = { ...before.value, tagline: `Fake tagline ${run}`, timeFormat: '24H' as const };
    const saved = AdminGeneralSection.parse(
      ok(await call('put', '/general', { version: before.version, value })),
    );
    expect(saved).toMatchObject({
      version: before.version + 1,
      value: { tagline: `Fake tagline ${run}`, timeFormat: '24H' },
    });
    expect(saved.updatedBy).toBe('Fake R55s ADMIN');
    expectError(
      await call('put', '/general', { version: before.version, value }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('put', '/general', {
        version: saved.version,
        value: { ...value, defaultTimeZone: 'Mars/Base' },
      }),
      400,
      'VALIDATION_FAILED',
    );
    const landing = AdminSettingsOverview.parse(ok(await call('get', '')));
    expect(landing.categories.find((c) => c.key === 'GENERAL')?.lastChangedBy).toBe(
      'Fake R55s ADMIN',
    );
    expect(landing.recentChanges[0]).toMatchObject({ label: 'Section saved' });
    expect(landing.system.totalFirms).toBeGreaterThan(0);
    ok(await call('put', '/general', { version: saved.version, value: before.value }));
  });

  // Prelaunch-N1 (#67): the public package pages show Firmivra's support contact from this
  // section. This file owns the `general` row, so the exact values are asserted here, where no
  // other file's save can land between a write and a read.
  it('Prelaunch-N1: the portal serves the support phone, the company number until General saves one, never the email', async () => {
    const rawInfo = async () =>
      ok(await request(app.getHttpServer()).get(`/api/v1/portal/r55s-${run}/info`));
    const portalInfo = async () => PortalInfo.parse(await rawInfo());
    // Nothing saved yet: the company phone, never a 555 placeholder.
    expect((await portalInfo()).platformContact).toEqual({
      phone: DEFAULT_PLATFORM_SUPPORT_PHONE,
    });
    expect(DEFAULT_PLATFORM_SUPPORT_PHONE).toBe('(770) 238-9815');
    // A Super Admin saves Support Email and Support Phone in General: the portal shows the phone only.
    const before = AdminGeneralSection.parse(ok(await call('get', '/general')));
    const saved = AdminGeneralSection.parse(
      ok(
        await call('put', '/general', {
          version: before.version,
          value: {
            ...before.value,
            supportEmail: `fake-support-${run}@firmivra.test`,
            supportPhone: '(404) 555-0199',
          },
        }),
      ),
    );
    expect((await portalInfo()).platformContact).toEqual({
      phone: '(404) 555-0199',
    });
    // The support email stays inside Super Admin (Octavia, Dec 31).
    expect(JSON.stringify(await rawInfo())).not.toContain(`fake-support-${run}`);
    // Cleared again: back to the company phone, never an empty contact card.
    ok(await call('put', '/general', { version: saved.version, value: before.value }));
    expect((await portalInfo()).platformContact).toEqual({
      phone: DEFAULT_PLATFORM_SUPPORT_PHONE,
    });
  });

  it('saves Branding colours and Email, and answers a test send without a sender', async () => {
    const b = AdminBrandingSection.parse(ok(await call('get', '/branding')));
    const saved = AdminBrandingSection.parse(
      ok(
        await call('put', '/branding', {
          version: b.version,
          value: {
            ...b.value,
            colors: { ...b.value.colors, primary: '#0066FF', sidebar: '#0B2A52' },
          },
        }),
      ),
    );
    expect(saved.value.colors).toMatchObject({ primary: '#0066FF', sidebar: '#0B2A52' });
    const e = AdminEmailSection.parse(ok(await call('get', '/email')));
    expect(e.smtpConfigured).toBe(false);
    ok(await call('put', '/email', { version: e.version, value: { ...e.value, digest: true } }));
    // Sent through the configured sender (Mailpit locally), or answered without one (CI): never a save.
    const test = AdminTestEmailResult.parse(
      ok(await call('post', '/email/test', { to: 'admin@firmivra.test' })),
    );
    expect(typeof test.accepted).toBe('boolean');
    const sent = await asOwner({ kind: 'platform' }, (tx) =>
      tx.auditLog.count({
        where: { action: 'system_settings.email_test_sent', actorUserId: people.super1.id },
      }),
    );
    expect(sent).toBe(1);
  });

  it('rejects Nobody for billing and security alert recipients', async () => {
    const email = AdminEmailSection.parse(ok(await call('get', '/email')));
    for (const key of ['billing', 'securityAlerts'] as const) {
      const res = await call('put', '/email', {
        version: email.version,
        value: { ...email.value, recipients: { ...email.value.recipients, [key]: 'NOBODY' } },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(400);
    }
  });

  it('reports the email status (the last test from its audit row) and the system health', async () => {
    const status = AdminEmailStatus.parse(ok(await call('get', '/email/status')));
    expect(['SES', 'SMTP', 'LOG']).toContain(status.sender);
    expect(status).toMatchObject({ customSmtp: false, deliveryRate24h: null, bounced24h: null });
    // The test above wrote its audit row unless no sender is configured (log mode answers first).
    if (status.sender !== 'LOG') {
      expect(status.lastTest).not.toBeNull();
      expect(Date.now() - Date.parse(status.lastTest!.at)).toBeLessThan(5 * 60_000);
    }
    const health = AdminSystemHealth.parse(ok(await call('get', '/health')));
    const by = Object.fromEntries(health.services.map((x) => [x.key, x.status]));
    expect(by).toMatchObject({ api: 'ONLINE', database: 'ONLINE', storage: 'ONLINE' });
    for (const key of ['email', 'sms', 'payments'])
      expect(['CONFIGURED', 'NOT_CONFIGURED']).toContain(by[key]);
    const firm = await request(app.getHttpServer())
      .get('/api/v1/admin/system-settings/health')
      .set('authorization', `Bearer ${await tokenFor(people.ownerA.email)}`);
    expect([401, 403]).toContain(firm.status);
  });

  it('is for Super Admins only', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/system-settings/general')
      .set('authorization', `Bearer ${await tokenFor(people.ownerA.email)}`);
    expect([401, 403]).toContain(res.status);
  });
});

describe('history and restore (SA-SYS-A2)', () => {
  it('restores one save’s kept fields, names the text it could not keep, and leaves the rest', async () => {
    const start = AdminEmailSection.parse(ok(await call('get', '/email')));
    const original = start.value;
    // Save A: a nested switch, a number, and a long text (named in the audit, never kept).
    const a = AdminEmailSection.parse(
      ok(
        await call('put', '/email', {
          version: start.version,
          value: {
            ...original,
            channels: { ...original.channels, sms: !original.channels.sms },
            maxRetries: original.maxRetries === 7 ? 6 : 7,
            signature: `Fake signature for the restore test ${run} `.repeat(3).trim(),
          },
        }),
      ),
    );
    // Save B, after it: another field, which a restore of A must leave alone.
    const b = AdminEmailSection.parse(
      ok(
        await call('put', '/email', {
          version: a.version,
          value: { ...a.value, includeSignature: !a.value.includeSignature },
        }),
      ),
    );

    const history = AdminSettingsHistory.parse(ok(await call('get', '/history?section=email')));
    expect(history.version).toBe(b.version);
    const saveA = history.items.find((i) => i.fromVersion === start.version);
    expect(saveA).toMatchObject({ kind: 'SAVED', by: 'Fake R55s ADMIN' });
    expect(saveA?.changes).toEqual(
      expect.arrayContaining([
        {
          field: 'channels.sms',
          kept: true,
          from: original.channels.sms,
          to: !original.channels.sms,
        },
        { field: 'maxRetries', kept: true, from: original.maxRetries, to: a.value.maxRetries },
        { field: 'signature', kept: false, from: null, to: null },
      ]),
    );

    const preview = AdminRestorePreview.parse(
      ok(await call('post', '/restore/preview', { eventId: saveA?.eventId })),
    );
    expect(preview).toMatchObject({ section: 'email', version: b.version, notKept: ['signature'] });
    expect(preview.fields).toEqual([
      { field: 'channels.sms', current: !original.channels.sms, restoreTo: original.channels.sms },
      { field: 'maxRetries', current: a.value.maxRetries, restoreTo: original.maxRetries },
    ]);

    // The password again, every time; the version the preview saw.
    const body = { eventId: preview.eventId, version: preview.version, password: LOCAL_PASSWORD };
    expectError(
      await call('post', '/restore', { ...body, password: 'wrong' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/restore', { ...body, version: start.version }),
      409,
      'SAVE_CONFLICT',
    );
    expect(AdminEmailSection.parse(ok(await call('get', '/email'))).version).toBe(b.version);
    const result = AdminRestoreResult.parse(ok(await call('post', '/restore', body)));
    expect(result).toEqual({
      section: 'email',
      version: b.version + 1,
      restored: ['channels.sms', 'maxRetries'],
    });
    const now = AdminEmailSection.parse(ok(await call('get', '/email')));
    expect(now.value).toEqual({
      ...b.value,
      channels: { ...b.value.channels, sms: original.channels.sms },
      maxRetries: original.maxRetries,
    });
    // A restore is in the history too, and is audited against the save it restored.
    const after = AdminSettingsHistory.parse(ok(await call('get', '/history?section=email')));
    expect(after.items[0]).toMatchObject({ kind: 'RESTORED', fromVersion: b.version });
    const audit = await asOwner({ kind: 'platform' }, (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'system_settings.section_restored', parentEventId: saveA?.eventId },
      }),
    );
    expect(audit?.metadata).toMatchObject({ restoredFrom: saveA?.eventId });
    expect(JSON.stringify(audit?.metadata)).not.toContain('Fake signature');
    // Nothing left to restore from A; an unknown save is not in the history.
    expectError(
      await call('post', '/restore', { ...body, version: now.version }),
      409,
      'NOTHING_TO_RESTORE',
    );
    expectError(
      await call('post', '/restore/preview', { eventId: randomUUID() }),
      400,
      'VALIDATION_FAILED',
    );
    ok(await call('put', '/email', { version: now.version, value: original }));
  });

  it('restores Branding colours by their stored paths, and is for Super Admins only', async () => {
    const start = AdminBrandingSection.parse(ok(await call('get', '/branding')));
    const changed = AdminBrandingSection.parse(
      ok(
        await call('put', '/branding', {
          version: start.version,
          value: {
            ...start.value,
            colors: { ...start.value.colors, primary: '#123456', accent: '#654321' },
          },
        }),
      ),
    );
    const history = AdminSettingsHistory.parse(ok(await call('get', '/history?section=branding')));
    const save = history.items.find((i) => i.fromVersion === start.version);
    const preview = AdminRestorePreview.parse(
      ok(await call('post', '/restore/preview', { eventId: save?.eventId })),
    );
    expect(preview.fields.map((f) => f.field).sort()).toEqual(['colors.accent', 'primaryAccent']);
    ok(
      await call(
        'post',
        '/restore',
        { eventId: preview.eventId, version: changed.version, password: LOCAL_PASSWORD },
        undefined,
        '203.0.113.21',
      ),
    );
    const now = AdminBrandingSection.parse(ok(await call('get', '/branding')));
    expect(now.value.colors).toEqual(start.value.colors);
    for (const res of [
      await call('get', '/history?section=branding', undefined, people.ownerA.email),
      await call(
        'post',
        '/restore',
        { eventId: preview.eventId, version: now.version, password: LOCAL_PASSWORD },
        people.ownerA.email,
        '203.0.113.22',
      ),
    ])
      expect([401, 403]).toContain(res.status);
  });
});

describe('brand images and secrets', () => {
  it('uploads, checks, puts in use and resets a logo', async () => {
    const ticket = ok(
      await call('post', '/branding/assets/uploads', {
        kind: 'LOGO',
        fileName: 'logo.png',
        contentType: 'image/png',
        sizeBytes: PNG.length,
        sha256: sha256(PNG),
      }),
      201,
    ) as UploadPutTicket;
    storage.put(ticket, PNG);
    const asset = AdminBrandAsset.parse(
      ok(
        await call('post', '/branding/assets/uploads/confirm', { uploadToken: ticket.uploadToken }),
        201,
      ),
    );
    expect(asset).toMatchObject({ kind: 'LOGO', scanStatus: 'CLEAN' });
    expectError(
      await call('post', '/branding/assets/uploads/confirm', { uploadToken: ticket.uploadToken }),
      410,
      'UPLOAD_EXPIRED',
    );
    const used = AdminBrandingSection.parse(
      ok(await call('put', '/branding/current/LOGO', { assetId: asset.id })),
    );
    expect(used.assets.LOGO?.id).toBe(asset.id);
    expectError(
      await call('put', '/branding/current/FAVICON', { assetId: asset.id }),
      409,
      'UPLOAD_MISMATCH',
    );
    expect(
      AdminBrandingSection.parse(ok(await call('delete', '/branding/current/LOGO'))).assets.LOGO,
    ).toBeNull();
    const bad = ok(
      await call('post', '/branding/assets/uploads', {
        kind: 'LOGO',
        fileName: 'x.png',
        contentType: 'image/png',
        sizeBytes: 4,
        sha256: sha256(Buffer.from('nope')),
      }),
      201,
    ) as UploadPutTicket;
    storage.put(bad, Buffer.from('nope'));
    expectError(
      await call('post', '/branding/assets/uploads/confirm', { uploadToken: bad.uploadToken }),
      409,
      'UPLOAD_MISMATCH',
    );
  });

  it('keeps a secret reference, never a secret', async () => {
    const key = `smtp_${run}`;
    const saved = AdminSecretRef.parse(
      ok(await call('put', `/secrets/${key}`, { reference: 'local:fake_smtp', hint: '4f2a' })),
    );
    expect(saved).toMatchObject({ key, hint: '4f2a', configured: true });
    expect(JSON.stringify(ok(await call('get', '/secrets')))).not.toContain('local:fake_smtp');
    expectError(
      await call('put', `/secrets/${key}`, { reference: 'hunter2' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(ok(await call('delete', `/secrets/${key}`))).toEqual({ ok: true });
    expectError(await call('delete', `/secrets/${key}`), 404, 'NOT_FOUND');
  });
});

describe('features', () => {
  it('creates with dependencies, refuses a cycle, switches off in an emergency, and overrides per firm', async () => {
    const base = `r55s_${run}`;
    AdminFeature.parse(
      ok(
        await call('post', '/features', {
          key: `${base}.core`,
          name: 'Fake core',
          defaultState: 'ON',
        }),
        201,
      ),
    );
    const extra = AdminFeature.parse(
      ok(
        await call('post', '/features', {
          key: `${base}.extra`,
          name: 'Fake extra',
          defaultState: 'ON',
          dependsOn: [`${base}.core`],
        }),
        201,
      ),
    );
    expect(extra.dependsOn).toEqual([`${base}.core`]);
    expectError(
      await call('post', '/features', { key: `${base}.core`, name: 'Again', defaultState: 'ON' }),
      409,
      'CONFLICT',
    );
    expectError(
      await call('patch', `/features/${base}.core`, { dependsOn: [`${base}.extra`] }),
      409,
      'FEATURE_DEPENDENCY',
    );
    expectError(
      await call('post', '/features', {
        key: `${base}.x`,
        name: 'X',
        defaultState: 'ON',
        dependsOn: ['nope.none'],
      }),
      409,
      'FEATURE_DEPENDENCY',
    );
    const over = AdminFeatureOverride.parse(
      ok(
        await call('put', `/features/${base}.extra/firms/${firm}`, {
          state: 'ON',
          reason: 'Pilot',
        }),
      ),
    );
    expect(over).toMatchObject({ state: 'ON', effective: 'ON', firmName: `Firm r55s ${run}` });
    const off = AdminFeature.parse(
      ok(
        await call('post', `/features/${base}.core/emergency`, {
          disabled: true,
          reason: 'Fake outage',
        }),
      ),
    );
    expect(off.emergencyDisabled).toBe(true);
    const list = ok(await call('get', `/features/${base}.extra/firms`)) as {
      items: { effective: string }[];
    };
    // The core it needs is off: the firm's own ON does not win.
    expect(list.items[0]!.effective).toBe('OFF');
    const filtered = AdminFeatureList.parse(
      ok(await call('get', `/features?search=${base}&state=EMERGENCY_OFF`)),
    );
    expect(filtered.items.map((f) => f.key)).toEqual([`${base}.core`]);
    expect(ok(await call('delete', `/features/${base}.extra/firms/${firm}`))).toEqual({ ok: true });
  });
});

describe('retention, holds, maintenance and jobs', () => {
  it('changes a policy above its floor with its version, and queues and cancels a dry run', async () => {
    const list = AdminRetentionPolicyList.parse(ok(await call('get', '/retention')));
    const p = list.items.find((i) => i.category === 'declined_firm_applications')!;
    expectError(
      await call('patch', `/retention/${p.category}`, {
        version: p.version,
        retentionDays: p.minimumDays - 1,
        disposition: p.disposition,
        archiveAfterDays: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    ok(
      await call('patch', `/retention/${p.category}`, {
        version: p.version,
        retentionDays: p.retentionDays + 1,
        disposition: p.disposition,
        archiveAfterDays: null,
      }),
    );
    expectError(
      await call('patch', `/retention/${p.category}`, {
        version: p.version,
        retentionDays: p.retentionDays,
        disposition: p.disposition,
        archiveAfterDays: null,
      }),
      409,
      'SAVE_CONFLICT',
    );
    const runRow = AdminRetentionRun.parse(
      ok(await call('post', `/retention/${p.category}/runs`, {}), 201),
    );
    expect(runRow).toMatchObject({ dryRun: true, status: 'QUEUED' });
    expect(
      AdminRetentionRun.parse(ok(await call('post', `/retention/runs/${runRow.id}/cancel`))).status,
    ).toBe('CANCELLED');
    expectError(await call('post', `/retention/runs/${runRow.id}/cancel`), 409, 'STATE');
  });

  it('holds a firm and releases it once', async () => {
    const hold = AdminLegalHold.parse(
      ok(
        await call('post', '/holds', {
          name: 'Fake matter',
          reason: 'Fake litigation',
          businessId: firm,
        }),
        201,
      ),
    );
    expect(hold.firm?.id).toBe(firm);
    expect(
      AdminLegalHold.parse(
        ok(await call('post', `/holds/${hold.id}/release`, { reason: 'Closed' })),
      ).releasedAt,
    ).toBeTruthy();
    expectError(await call('post', `/holds/${hold.id}/release`, { reason: 'Again' }), 409, 'STATE');
  });

  it('schedules, edits, starts and completes maintenance, and refuses wrong moves', async () => {
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const w = AdminMaintenanceWindow.parse(
      ok(
        await call('post', '/maintenance', {
          title: 'Fake upgrade',
          message: 'Back soon',
          startsAt: at(48),
          endsAt: at(50),
        }),
        201,
      ),
    );
    expect(w.status).toBe('SCHEDULED');
    ok(await call('patch', `/maintenance/${w.id}`, { title: 'Fake upgrade 2' }));
    expectError(await call('post', `/maintenance/${w.id}/complete`), 409, 'STATE');
    expect(
      AdminMaintenanceWindow.parse(ok(await call('post', `/maintenance/${w.id}/start`))).status,
    ).toBe('ACTIVE');
    expectError(await call('patch', `/maintenance/${w.id}`, { title: 'No' }), 409, 'STATE');
    expect(
      AdminMaintenanceWindow.parse(ok(await call('post', `/maintenance/${w.id}/complete`))).status,
    ).toBe('COMPLETED');
    const landing = AdminSettingsOverview.parse(ok(await call('get', '')));
    expect(landing.recentChanges.map((c) => c.label)).toContain('Maintenance completed');
  });

  it('pauses and resumes a job', async () => {
    const key = `r55s_job_${run}`;
    expect(ok(await call('post', `/jobs/${key}/pause`, { reason: 'Fake' }))).toMatchObject({
      enabled: false,
      pausedReason: 'Fake',
    });
    expect(ok(await call('post', `/jobs/${key}/resume`))).toMatchObject({
      enabled: true,
      pausedReason: null,
    });
  });
});

describe('defaults', () => {
  it('saves a new version, refuses a stale base or a feature switched off', async () => {
    const now = AdminFirmDefaultSet.parse(ok(await call('get', '/defaults/firm')));
    const saved = AdminFirmDefaultSet.parse(
      ok(
        await call('post', '/defaults/firm', {
          basedOnVersion: now.version,
          values: { ...now.values, trialDays: 30 },
          note: 'Fake longer trial',
        }),
        201,
      ),
    );
    expect(saved).toMatchObject({ version: now.version + 1, values: { trialDays: 30 } });
    expectError(
      await call('post', '/defaults/firm', { basedOnVersion: now.version, values: now.values }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('post', '/defaults/firm', {
        basedOnVersion: saved.version,
        values: { ...saved.values, features: ['nope.none'] },
      }),
      409,
      'FEATURE_DEPENDENCY',
    );
    const versions = ok(await call('get', '/defaults/firm/versions')) as {
      items: { version: number }[];
    };
    expect(versions.items[0]!.version).toBe(saved.version);
    const user = ok(await call('get', '/defaults/user')) as { values: { role: string } };
    expect(user.values.role).toBe('STAFF');
  });
});
