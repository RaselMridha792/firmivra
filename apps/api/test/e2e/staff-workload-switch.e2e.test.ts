// End-to-end: Staff Review 3 R05 and R06 (migration staff_photo_and_workload_switch).
// R06: the Workload Limit switch is what the screen sends on PATCH /api/v1/business/staff/:id. On
// needs a maximum, Off keeps the number and stops the warning (the team list then shows no limit),
// and clearing the maximum turns the switch off instead of failing the database rule.
// R05: the profile photo, on /business/me/photo (everyone, their own) and /business/staff/:id/photo
// (Owner and Admin, an account they may edit): ticket, confirm with the type and size check,
// replace deletes the old file, remove, audit. Firm B reaches none of firm A's members.
// Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  StaffDetail,
  StaffListResponse,
  StaffMyProfile,
  StaffPhoto,
  ListTeamResponse,
  UploadPutTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/storage/document-storage.js';
import { sha256 } from '../office-files.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

class MemoryStorage implements DocumentStorage {
  readonly objects = new Map<string, Buffer>();
  presignUpload(file: { key: string; contentType: string }) {
    return Promise.resolve({
      method: 'PUT' as const,
      url: `memory:${file.key}`,
      headers: { 'content-type': file.contentType },
    });
  }
  completeUpload() {
    return Promise.resolve('MISSING' as const);
  }
  abortUpload() {
    return Promise.resolve();
  }
  head(key: string) {
    const b = this.objects.get(key);
    return Promise.resolve(b ? { sizeBytes: b.length, sha256: null, contentEncoding: null } : null);
  }
  read(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
  presignDownload(file: { key: string }) {
    return Promise.resolve(`memory:${file.key}?download`);
  }
  put(ticket: UploadPutTicket, bytes: Buffer) {
    this.objects.set(keyOf(ticket), bytes);
  }
}
const keyOf = (ticket: UploadPutTicket) => ticket.url.slice('memory:'.length);
const storage = new MemoryStorage();

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3wl-${key}-${run}@r3wl.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  admin2A: person('admin2-a'),
  staffA: person('staff-a'),
  staff2A: person('staff2-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const member = {} as Record<keyof typeof people, string>;

let app: INestApplication;
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const inFirmA = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(db, { kind: 'business', businessId: firms.a }, work);

async function call(
  method: 'get' | 'patch' | 'post' | 'delete',
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const expectError = (res: Response, status: number, code: string) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect((res.body as { error: { code: string } }).error.code).toBe(code);
};
const file = (bytes: Buffer, contentType = 'image/png') => ({
  fileName: 'photo.png',
  contentType,
  sizeBytes: bytes.length,
  sha256: sha256(bytes),
});
/** Uploads and confirms a photo on `base` ("/me/photo" or "/staff/{id}/photo") as `who`. */
async function upload(base: string, who: Who, bytes: Buffer, firm: 'a' | 'b' = 'a') {
  const ticket = UploadPutTicket.parse(
    ok(await call('post', `${base}/uploads`, who, file(bytes), firm), 201),
  );
  storage.put(ticket, bytes);
  const photo = StaffPhoto.parse(
    ok(
      await call('post', `${base}/uploads/confirm`, who, { uploadToken: ticket.uploadToken }, firm),
    ),
  );
  return { ticket, key: keyOf(ticket), photo };
}
const photoKey = async (id: string) =>
  (
    await inFirmA((tx) =>
      tx.membership.findUniqueOrThrow({ where: { id }, select: { photoKey: true } }),
    )
  ).photoKey;
const auditOf = (entityId: string) =>
  inFirmA((tx) =>
    tx.auditLog.findMany({
      where: { entityId, action: { startsWith: 'staff.photo' } },
      select: { action: true, metadata: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  );
const limitOf = async (id: string) =>
  ListTeamResponse.parse(ok(await call('get', '/team', people.ownerA))).items.find(
    (m) => m.id === id,
  )?.workload?.maxActiveClients;
const detail = async (id: string) =>
  StaffDetail.parse(ok(await call('get', `/staff/${id}`, people.ownerA)));
const save = async (id: string, details: object) =>
  StaffDetail.parse(
    ok(
      await call('patch', `/staff/${id}`, people.ownerA, {
        version: (await detail(id)).version,
        details,
      }),
    ),
  );
const row = (id: string) =>
  inFirmA((tx) =>
    tx.staffProfile.findUnique({
      where: { businessId_membershipId: { businessId: firms.a, membershipId: id } },
      select: { maxWorkload: true, workloadLimitEnabled: true },
    }),
  );

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.createMany({
      data: Object.entries(people).map(([key, p]) => ({
        id: p.id,
        email: p.email,
        cognitoSub: p.id,
        pool: 'STAFF' as const,
        name: `Fake R3wl ${key}`,
      })),
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `r3wl-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, key, role] of [
    ['a', 'ownerA', 'OWNER'],
    ['a', 'adminA', 'ADMIN'],
    ['a', 'admin2A', 'ADMIN'],
    ['a', 'staffA', 'STAFF'],
    ['a', 'staff2A', 'STAFF'],
    ['b', 'ownerB', 'OWNER'],
  ] as const) {
    member[key] = (
      await runInScope(db, { kind: 'business', businessId: firms[firm] }, (tx) =>
        tx.membership.create({
          data: { businessId: firms[firm], userId: people[key].id, role, status: 'ACTIVE' },
          select: { id: true },
        }),
      )
    ).id;
  }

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
    .overrideProvider(DOCUMENTS_CONFIG)
    .useValue({ bucket: 'test', region: 'us-east-1', forcePathStyle: true, scanMode: 'local' })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('Staff Review 3 R06: the Workload Limit switch', () => {
  it('reads a member with no photo, no maximum and the switch off', async () => {
    const d = await detail(member.staffA);
    expect(d.avatarUrl).toBeNull();
    expect(d.profile).toMatchObject({
      maxWorkload: null,
      workloadLimitEnabled: false,
      acceptsNewClients: true,
    });
    expect(await photoKey(member.staffA)).toBeNull();
  });

  it('refuses the switch on without a maximum', async () => {
    const res = await call('patch', `/staff/${member.staffA}`, people.ownerA, {
      version: (await detail(member.staffA)).version,
      details: { workloadLimitEnabled: true },
    });
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).toContain('details.workloadLimitEnabled');
    const cleared = await call('patch', `/staff/${member.staffA}`, people.ownerA, {
      version: (await detail(member.staffA)).version,
      details: { workloadLimitEnabled: true, maxWorkload: null },
    });
    expectError(cleared, 400, 'VALIDATION_FAILED');
    expect(await row(member.staffA)).toBeNull();
  });

  it('saves the maximum with the switch off: a number alone turns nothing on', async () => {
    const saved = await save(member.staffA, { maxWorkload: 40 });
    expect(saved.profile).toMatchObject({ maxWorkload: 40, workloadLimitEnabled: false });
    expect(await row(member.staffA)).toEqual({ maxWorkload: 40, workloadLimitEnabled: false });
    // Off: the team list gives the assignment screens no limit, so nothing warns.
    expect(await limitOf(member.staffA)).toBeNull();
  });

  it('turns the switch on with the saved maximum, and keeps it through other changes', async () => {
    const on = await save(member.staffA, { workloadLimitEnabled: true });
    expect(on.profile).toMatchObject({ maxWorkload: 40, workloadLimitEnabled: true });
    // On: the limit the warning compares with.
    expect(await limitOf(member.staffA)).toBe(40);

    const other = await save(member.staffA, { office: `North ${run}`, acceptsNewClients: false });
    expect(other.profile).toMatchObject({
      office: `North ${run}`,
      maxWorkload: 40,
      workloadLimitEnabled: true,
      acceptsNewClients: false,
    });
    const changed = await save(member.staffA, { maxWorkload: 25 });
    expect(changed.profile).toMatchObject({ maxWorkload: 25, workloadLimitEnabled: true });
    expect(await limitOf(member.staffA)).toBe(25);
  });

  it('turns the switch off and keeps the number; receiving new clients is its own setting', async () => {
    const off = await save(member.staffA, { workloadLimitEnabled: false });
    expect(off.profile).toMatchObject({
      maxWorkload: 25,
      workloadLimitEnabled: false,
      acceptsNewClients: false,
    });
    expect(await limitOf(member.staffA)).toBeNull();
    const both = await save(member.staffA, {
      maxWorkload: 30,
      workloadLimitEnabled: true,
      acceptsNewClients: true,
    });
    expect(both.profile).toMatchObject({
      maxWorkload: 30,
      workloadLimitEnabled: true,
      acceptsNewClients: true,
    });
  });

  it('turns the switch off when the maximum is cleared', async () => {
    const cleared = await save(member.staffA, { maxWorkload: null });
    expect(cleared.profile).toMatchObject({ maxWorkload: null, workloadLimitEnabled: false });
    expect(await row(member.staffA)).toEqual({ maxWorkload: null, workloadLimitEnabled: false });
  });

  it('shows the member their own switch on My Profile', async () => {
    await save(member.staffA, { maxWorkload: 12, workloadLimitEnabled: true });
    const mine = StaffMyProfile.parse(ok(await call('get', '/me/profile', people.staffA)));
    expect(mine.employment).toMatchObject({ maxWorkload: 12, workloadLimitEnabled: true });
  });

  it('saves a member who has no job title or department: only what is sent is checked', async () => {
    // R05 live check: someone added without the two (an import's update, an invitation).
    const id = member.admin2A;
    const before = await detail(id);
    expect(before.jobTitle).toBeNull();
    expect(before.departments).toEqual([]);
    const saved = await save(id, { maxWorkload: 25 });
    expect(saved.profile.maxWorkload).toBe(25);
    expect(saved.jobTitle).toBeNull();
    expect(saved.departments).toEqual([]);
    const patch = async (account: object) =>
      call('patch', `/staff/${id}`, people.ownerA, {
        version: (await detail(id)).version,
        account,
      });
    // A job title alone is saved, still with no department.
    const titled = StaffDetail.parse(ok(await patch({ jobTitle: 'Fake Tax Associate' })));
    expect(titled.jobTitle).toBe('Fake Tax Associate');
    expect(titled.departments).toEqual([]);
    // Taking either away on purpose is refused, on its own field.
    const noTitle = await patch({ jobTitle: '' });
    expectError(noTitle, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(noTitle.body)).toContain('account.jobTitle');
    const noDepartment = await patch({ departmentIds: [] });
    expectError(noDepartment, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(noDepartment.body)).toContain('account.departmentIds');
    expect((await detail(id)).jobTitle).toBe('Fake Tax Associate');
  });

  it("firm B reads and changes none of firm A's members", async () => {
    const read = await call('get', `/staff/${member.staffA}`, people.ownerB, undefined, 'b');
    expect(read.status).toBe(404);
    const write = await call(
      'patch',
      `/staff/${member.staffA}`,
      people.ownerB,
      { version: 'x', details: { maxWorkload: null, workloadLimitEnabled: false } },
      'b',
    );
    expect(write.status).toBe(404);
    expect(await row(member.staffA)).toEqual({ maxWorkload: 12, workloadLimitEnabled: true });
  });
});

describe('Staff Review 3 R05: the profile photo', () => {
  it('lets every member set, replace and remove their own photo', async () => {
    const first = await upload('/me/photo', people.staffA, PNG);
    expect(first.key).toMatch(new RegExp(`^tenant/${firms.a}/staff-photos/[0-9a-f-]{36}\\.png$`));
    expect(first.photo.avatarUrl).toBe(`memory:${first.key}?download`);
    expect(await photoKey(member.staffA)).toBe(first.key);
    // My Profile, Edit Staff and the directory show the same photo.
    const mine = StaffMyProfile.parse(ok(await call('get', '/me/profile', people.staffA)));
    expect(mine.avatarUrl).toBe(first.photo.avatarUrl);
    expect((await detail(member.staffA)).avatarUrl).toBe(first.photo.avatarUrl);
    const list = StaffListResponse.parse(ok(await call('get', '/staff', people.ownerA)));
    expect(list.items.find((m) => m.id === member.staffA)?.avatarUrl).toBe(first.photo.avatarUrl);
    expect(list.items.find((m) => m.id === member.staff2A)?.avatarUrl).toBeNull();

    // A new photo replaces the old one, whose file is deleted.
    const second = await upload('/me/photo', people.staffA, PNG2);
    expect(await photoKey(member.staffA)).toBe(second.key);
    expect(storage.objects.has(first.key)).toBe(false);
    expect(storage.objects.has(second.key)).toBe(true);

    const removed = StaffPhoto.parse(ok(await call('delete', '/me/photo', people.staffA)));
    expect(removed.avatarUrl).toBeNull();
    expect(await photoKey(member.staffA)).toBeNull();
    expect(storage.objects.has(second.key)).toBe(false);
    // Removing again is harmless.
    ok(await call('delete', '/me/photo', people.staffA));

    const audit = await auditOf(member.staffA);
    expect(audit.map((r) => r.action)).toEqual([
      'staff.photo_set',
      'staff.photo_set',
      'staff.photo_removed',
    ]);
    // Ids only: no file name, no address.
    expect(JSON.stringify(audit)).not.toMatch(/photo\.png|memory:|tenant\//);
  });

  it('refuses a wrong type, a file over 5 MB and a file that is not the image it claims', async () => {
    expectError(
      await call('post', '/me/photo/uploads', people.staffA, file(PNG, 'image/gif')),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/me/photo/uploads', people.staffA, {
        ...file(PNG),
        sizeBytes: 5 * 1024 * 1024 + 1,
      }),
      400,
      'VALIDATION_FAILED',
    );
    const bad = UploadPutTicket.parse(
      ok(await call('post', '/me/photo/uploads', people.staffA, file(SVG)), 201),
    );
    storage.put(bad, SVG);
    const refused = await call('post', '/me/photo/uploads/confirm', people.staffA, {
      uploadToken: bad.uploadToken,
    });
    expectError(refused, 400, 'VALIDATION_FAILED');
    // R05 live check: a file that is not an image inside is named on the photo field.
    expect((refused.body as { error: { details: unknown } }).error.details).toEqual([
      { path: 'photo', message: 'Choose a JPG, PNG or WebP image.' },
    ]);
    expect(storage.objects.has(keyOf(bad))).toBe(false);
    // A text file renamed .png, on Edit Staff: the same answer.
    const base = `/staff/${member.staff2A}/photo`;
    const text = Buffer.from('This is a plain text file, not a picture.\n');
    const renamed = UploadPutTicket.parse(
      ok(await call('post', `${base}/uploads`, people.ownerA, file(text)), 201),
    );
    storage.put(renamed, text);
    const again = await call('post', `${base}/uploads/confirm`, people.ownerA, {
      uploadToken: renamed.uploadToken,
    });
    expectError(again, 400, 'VALIDATION_FAILED');
    expect((again.body as { error: { details: unknown } }).error.details).toEqual([
      { path: 'photo', message: 'Choose a JPG, PNG or WebP image.' },
    ]);
    expect(storage.objects.has(keyOf(renamed))).toBe(false);
    expect(await photoKey(member.staff2A)).toBeNull();
    // Other bytes than the ticket's are a different refusal: not the photo field's words.
    const swapped = UploadPutTicket.parse(
      ok(await call('post', '/me/photo/uploads', people.staffA, file(PNG)), 201),
    );
    storage.put(swapped, PNG2);
    const mismatch = await call('post', '/me/photo/uploads/confirm', people.staffA, {
      uploadToken: swapped.uploadToken,
    });
    expectError(mismatch, 400, 'VALIDATION_FAILED');
    expect(
      (mismatch.body as { error: { details: { path: string }[] } }).error.details[0]?.path,
    ).toBe('uploadToken');
    expect(await photoKey(member.staffA)).toBeNull();
  });

  it("lets an Owner or Admin change another member's photo from Edit Staff", async () => {
    const base = `/staff/${member.staffA}/photo`;
    const set = await upload(base, people.adminA, PNG);
    expect(await photoKey(member.staffA)).toBe(set.key);
    // The member sees it on My Profile and replaces it themselves: one row, either way.
    const mine = StaffMyProfile.parse(ok(await call('get', '/me/profile', people.staffA)));
    expect(mine.avatarUrl).toBe(set.photo.avatarUrl);
    const own = await upload('/me/photo', people.staffA, PNG2);
    expect(storage.objects.has(set.key)).toBe(false);
    expect((await detail(member.staffA)).avatarUrl).toBe(own.photo.avatarUrl);

    const removed = StaffPhoto.parse(ok(await call('delete', base, people.ownerA)));
    expect(removed.avatarUrl).toBeNull();
    expect(await photoKey(member.staffA)).toBeNull();
    expect(storage.objects.has(own.key)).toBe(false);
  });

  it("refuses someone else's photo without the authority to edit them", async () => {
    // A Staff member has no Staff Management edit: only their own photo.
    for (const res of [
      await call('post', `/staff/${member.staff2A}/photo/uploads`, people.staffA, file(PNG)),
      await call('post', `/staff/${member.staff2A}/photo/uploads/confirm`, people.staffA, {
        uploadToken: 'x'.repeat(40),
      }),
      await call('delete', `/staff/${member.staff2A}/photo`, people.staffA),
    ])
      expect(res.status, JSON.stringify(res.body)).toBe(403);
    // An Admin does not edit another Admin or the Owner.
    for (const id of [member.admin2A, member.ownerA])
      expect(
        (await call('post', `/staff/${id}/photo/uploads`, people.adminA, file(PNG))).status,
      ).toBe(403);
    // Their own row by its id is still their own photo.
    const own = await upload(`/staff/${member.adminA}/photo`, people.adminA, PNG);
    expect(await photoKey(member.adminA)).toBe(own.key);
    ok(await call('delete', '/me/photo', people.adminA));
  });

  it('takes a ticket only for the member and the person it was made for', async () => {
    const ticket = UploadPutTicket.parse(
      ok(
        await call('post', `/staff/${member.staffA}/photo/uploads`, people.ownerA, file(PNG)),
        201,
      ),
    );
    storage.put(ticket, PNG);
    const body = { uploadToken: ticket.uploadToken };
    expectError(
      await call('post', `/staff/${member.staff2A}/photo/uploads/confirm`, people.ownerA, body),
      410,
      'UPLOAD_EXPIRED',
    );
    expectError(
      await call('post', `/staff/${member.staffA}/photo/uploads/confirm`, people.adminA, body),
      410,
      'UPLOAD_EXPIRED',
    );
    expectError(
      await call('post', '/me/photo/uploads/confirm', people.staffA, body),
      410,
      'UPLOAD_EXPIRED',
    );
    expect(await photoKey(member.staffA)).toBeNull();
    expect(await photoKey(member.staff2A)).toBeNull();
  });

  it("firm B reaches none of firm A's photos", async () => {
    const set = await upload('/me/photo', people.staffA, PNG);
    const base = `/staff/${member.staffA}/photo`;
    for (const res of [
      await call('post', `${base}/uploads`, people.ownerB, file(PNG), 'b'),
      await call(
        'post',
        `${base}/uploads/confirm`,
        people.ownerB,
        { uploadToken: 'x'.repeat(40) },
        'b',
      ),
      await call('delete', base, people.ownerB, undefined, 'b'),
    ])
      expect(res.status, JSON.stringify(res.body)).toBe(404);
    expect(await photoKey(member.staffA)).toBe(set.key);
    expect(storage.objects.has(set.key)).toBe(true);
    // Firm B's own photo lands under firm B's prefix.
    const theirs = await upload('/me/photo', people.ownerB, PNG2, 'b');
    expect(theirs.key.startsWith(`tenant/${firms.b}/staff-photos/`)).toBe(true);
    const list = StaffListResponse.parse(
      ok(await call('get', '/staff', people.ownerB, undefined, 'b')),
    );
    expect(JSON.stringify(list)).not.toContain(firms.a);
  });
});
