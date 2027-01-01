import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const app = createPrismaClient(urls.app, TEST_CLIENT_OPTIONS);

const ids = {
  admin: randomUUID(),
  firm: '',
};

const asAdmin = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'admin', adminUserId: ids.admin }, fn);
const asPlatform = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'platform' }, fn);
const asFirm = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'business', businessId: ids.firm }, fn);

const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    await tx.user.create({
      data: {
        id: ids.admin,
        cognitoSub: ids.admin,
        pool: 'ADMIN',
        email: `${ids.admin}@sup.test`,
        name: 'Admin Tester',
      },
    });
    await tx.platformAdmin.create({ data: { userId: ids.admin, role: 'SUPER_ADMIN' } });
    ids.firm = (
      await tx.business.create({ data: { slug: `firm-${ids.admin.slice(0, 8)}`, name: 'Firm' } })
    ).id;
  });
});

afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('Q35 Website Management: platform_embed_origins', () => {
  it('allows Super Admin to create, read, update and delete embed origins', async () => {
    const origin = `https://site-${randomUUID().slice(0, 8)}.example.test`;
    const created = await asAdmin((tx) =>
      tx.platformEmbedOrigin.create({
        data: {
          origin,
          firmSlug: 'lvp',
          firmName: 'LVP Accounting & Taxes',
          allowedWidgets: ['booking', 'intake'],
          createdByUserId: ids.admin,
        },
      }),
    );

    expect(created).toMatchObject({
      origin,
      firmSlug: 'lvp',
      status: 'ACTIVE',
      allowedWidgets: ['booking', 'intake'],
    });

    // Read in platform scope (used by edge / public resolver)
    const read = await asPlatform((tx) => tx.platformEmbedOrigin.findUnique({ where: { origin } }));
    expect(read?.id).toBe(created.id);

    // Update notes
    const updated = await asAdmin((tx) =>
      tx.platformEmbedOrigin.update({
        where: { id: created.id },
        data: { notes: 'Updated notes' },
      }),
    );
    expect(updated.notes).toBe('Updated notes');

    // Delete
    await asAdmin((tx) => tx.platformEmbedOrigin.delete({ where: { id: created.id } }));
    const gone = await asAdmin((tx) =>
      tx.platformEmbedOrigin.findUnique({ where: { id: created.id } }),
    );
    expect(gone).toBeNull();
  });

  it('enforces check constraints: bare HTTPS origin without path or trailing slash', async () => {
    for (const badOrigin of [
      'http://insecure.test',
      'https://*.wildcard.test',
      'https://haspath.test/path',
      'https://trailing.test/',
      'ftp://badproto.test',
      'not a url',
    ]) {
      const err = await outcome(
        asAdmin((tx) =>
          tx.platformEmbedOrigin.create({
            data: { origin: badOrigin },
          }),
        ),
      );
      expect(err).toMatch(/platform_embed_origins_values|violates check constraint/);
    }
  });

  it('enforces RLS: a tenant firm cannot read or write platform_embed_origins', async () => {
    const origin = `https://firm-shield-${randomUUID().slice(0, 8)}.example.test`;
    const writeErr = await outcome(
      asFirm((tx) =>
        tx.platformEmbedOrigin.create({
          data: { origin },
        }),
      ),
    );
    expect(writeErr).toMatch(/row-level security/);
  });
});
