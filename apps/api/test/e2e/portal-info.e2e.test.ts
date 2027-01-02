// End-to-end: the client portal's public reads (R3 step 2): GET /portal/{firmSlug}/info and
// /legal/{kind}. Contract: docs/api/client-auth.yaml.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { LegalDocument, PortalInfo } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_PRIMARY_COLOR,
} from '../../src/client-auth/portal-info.controller.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
let app: INestApplication;
/** A firm of this file only, with its own settings and legal documents. */
const slug = `r3-portal-${randomUUID().slice(0, 8)}`;
/** A firm whose Company Profile has no contact details: its main office fills them. */
const officeSlug = `r55-portal-${randomUUID().slice(0, 8)}`;
/** Intake Review 2 23-g: a firm whose intake forms outside the portal carry no branding. */
const plainSlug = `r1-plain-${randomUUID().slice(0, 8)}`;
const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

const get = (path: string) => request(app.getHttpServer()).get(path);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  const firm = await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.business.create({
      data: { slug, name: 'R3 Test Firm', status: 'ACTIVE' },
      select: { id: true },
    }),
  );
  await runInScope(owner, { kind: 'business', businessId: firm.id }, async (tx) => {
    await tx.businessSettings.create({
      data: {
        businessId: firm.id,
        brandColor: '#123456',
        accentColor: '#e8742c',
        sidebarColor: '#001f4b',
        textSecondaryColor: '#485677',
        portalName: 'R3 Portal',
        portalHeader: 'Welcome to R3',
        welcomeMessage: 'Your documents, in one place.',
        loginMessage: 'Hello from R3 (fake).',
        // CP-1g: the landing page's button text (the other keeps its default).
        portalSignInLabel: 'Log In',
        contactPhone: '(555) 010-0001',
        contactEmail: 'front@r3.example.test',
        addressLine1: '1 Profile Way',
        addressLine2: 'Suite 2',
        city: 'Testville',
        state: 'GA',
        postalCode: '30011',
        // SM10: the portal header's clock shows the firm's zone.
        timezone: 'America/Chicago',
      },
    });
    // Company Profile wins over the main office, whose hours are the portal's.
    const main = await tx.firmOffice.create({
      data: {
        businessId: firm.id,
        name: 'Main',
        isMain: true,
        phone: '+15550100002',
        addressLine1: '9 Office Rd',
        city: 'Elsewhere',
      },
    });
    for (const [weekday, opensAt, closesAt] of [
      [2, '13:00', '17:00'],
      [2, '09:00', '12:00'],
      [1, '09:00', '18:00'],
    ] as const) {
      await tx.firmOfficeHours.create({
        data: {
          businessId: firm.id,
          officeId: main.id,
          weekday,
          opensAt: time(opensAt),
          closesAt: time(closesAt),
        },
      });
    }
    for (const [kind, version] of [
      ['TERMS', 1],
      ['TERMS', 2],
      ['PRIVACY', 1],
    ] as const) {
      await tx.firmLegalDocument.create({
        data: {
          businessId: firm.id,
          kind,
          version,
          body: `# ${kind} v${version}`,
          publishedByUserId: fx.users.ownerA.id,
        },
      });
    }
  });
  const other = await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.business.create({
      data: { slug: officeSlug, name: 'R55 Office Firm', status: 'ACTIVE' },
      select: { id: true },
    }),
  );
  await runInScope(owner, { kind: 'business', businessId: other.id }, async (tx) => {
    await tx.businessSettings.create({ data: { businessId: other.id, city: 'Not a street' } });
    await tx.firmOffice.create({
      data: { businessId: other.id, name: 'Branch', phone: '+15550100009', city: 'Branchton' },
    });
    await tx.firmOffice.create({
      data: {
        businessId: other.id,
        name: 'Head Office',
        isMain: true,
        phone: '+15550100003',
        email: 'office@r55.example.test',
        addressLine1: '3 Main Office St',
        state: 'NY',
        postalCode: '10001',
      },
    });
  });
  const plain = await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.business.create({
      data: { slug: plainSlug, name: 'R1 Plain Forms Firm', status: 'ACTIVE' },
      select: { id: true },
    }),
  );
  await runInScope(owner, { kind: 'business', businessId: plain.id }, (tx) =>
    tx.intakeSettings.create({ data: { businessId: plain.id, useFirmBranding: false } }),
  );
  await owner.$disconnect();

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('GET /portal/{firmSlug}/info', () => {
  it("gives the layout the firm's branding and the current legal versions, signed out", async () => {
    for (const path of [
      `/api/v1/portal/${slug}/info`,
      `/api/v1/portal/${slug.toUpperCase()}/info`,
    ]) {
      const res = await get(path).expect(200);
      expect(PortalInfo.parse(res.body)).toEqual({
        business: { slug, name: 'R3 Test Firm' },
        branding: {
          logoUrl: null,
          logoLightUrl: null,
          sidebarSlogan: null,
          sidebarMotto: null,
          primaryColor: '#123456',
          accentColor: '#E8742C',
          sidebarColor: '#001F4B',
          textPrimaryColor: null,
          textSecondaryColor: '#485677',
          buttonColor: null,
          portalName: 'R3 Portal',
          header: 'Welcome to R3',
          welcomeMessage: 'Your documents, in one place.',
          signInLabel: 'Log In',
          signUpLabel: null,
          // Intake Review 2 23-g: no intake settings yet, so the forms carry the firm's branding.
          formBranding: true,
          // CC-4: the sign-in page's own message; no images were added.
          faviconUrl: null,
          loginBackgroundUrl: null,
          loginMessage: 'Hello from R3 (fake).',
        },
        signUpOpen: true,
        legal: {
          terms: { version: 2, publishedAt: expect.any(String) },
          privacy: { version: 1, publishedAt: expect.any(String) },
        },
        contact: {
          phone: '(555) 010-0001',
          email: 'front@r3.example.test',
          addressLines: ['1 Profile Way', 'Suite 2', 'Testville, GA 30011'],
          hours: [
            { weekday: 1, opensAt: '09:00', closesAt: '18:00' },
            { weekday: 2, opensAt: '09:00', closesAt: '12:00' },
            { weekday: 2, opensAt: '13:00', closesAt: '17:00' },
          ],
        },
        // Prelaunch-N1: always set (a placeholder until a Super Admin saves one); never the email.
        // The exact values are admin-settings.e2e's to assert: that file owns the `general` row,
        // so this one never reads it mid-save.
        platformContact: { phone: expect.any(String) },
        timezone: 'America/Chicago',
      });
      // Nothing beyond the contract, such as the documents' ids.
      expect(Object.keys((res.body as { legal: { terms: object } }).legal.terms).sort()).toEqual([
        'publishedAt',
        'version',
      ]);
    }
  });

  it("falls back to defaults, never another firm's accent, and keeps sign-up closed without Terms and Privacy", async () => {
    const res = await get(`/api/v1/portal/${fx.firmB.slug}/info`).expect(200);
    expect(PortalInfo.parse(res.body)).toMatchObject({
      branding: {
        primaryColor: DEFAULT_PRIMARY_COLOR,
        accentColor: DEFAULT_ACCENT_COLOR,
        portalName: `${fx.firmB.slug} Client Portal`,
        header: null,
        welcomeMessage: null,
      },
      signUpOpen: false,
      legal: { terms: null, privacy: null },
    });
  });

  it("23-g: says when the firm's intake forms outside the portal carry no branding", async () => {
    const res = await get(`/api/v1/portal/${plainSlug}/info`).expect(200);
    expect(PortalInfo.parse(res.body).branding.formBranding).toBe(false);
    expect((res.body as { branding: { formBranding: boolean } }).branding.formBranding).toBe(false);
  });

  it("fills the contact Company Profile leaves empty from the main office, never a branch's", async () => {
    const res = await get(`/api/v1/portal/${officeSlug}/info`).expect(200);
    expect(PortalInfo.parse(res.body).contact).toEqual({
      phone: '+15550100003',
      email: 'office@r55.example.test',
      // The profile has a city but no street: the office's address is used whole.
      addressLines: ['3 Main Office St', 'NY 10001'],
      hours: [],
    });
  });

  it('answers 404 for a firm that is not active, or does not exist', async () => {
    for (const s of [fx.suspended.slug, 'no-such-firm']) {
      const res = await get(`/api/v1/portal/${s}/info`).expect(404);
      expect((res.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    }
  });
});

describe('GET /portal/{firmSlug}/legal/{kind}', () => {
  it('gives the current text of each document', async () => {
    const terms = LegalDocument.parse(
      (await get(`/api/v1/portal/${slug}/legal/terms`).expect(200)).body,
    );
    expect(terms).toMatchObject({ kind: 'terms', version: 2, body: '# TERMS v2' });
    const privacy = LegalDocument.parse(
      (await get(`/api/v1/portal/${slug}/legal/privacy`).expect(200)).body,
    );
    expect(privacy).toMatchObject({ kind: 'privacy', version: 1 });
  });

  it('answers 404 for an unknown kind, or a document the firm has not published', async () => {
    await get(`/api/v1/portal/${slug}/legal/cookies`).expect(404);
    await get(`/api/v1/portal/${fx.firmB.slug}/legal/terms`).expect(404);
    await get(`/api/v1/portal/${fx.suspended.slug}/legal/terms`).expect(404);
  });
});
