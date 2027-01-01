// Bookkeeping Review 3 Flow-N6: a client login's acknowledgment of one agreement version, made in
// the portal from an announcement that links that version. Insert-only; the database sets the
// time and refuses other hashes, an archived agreement, another client's login and an unticked
// required acknowledgment. Runs as the app role, except where the owner role shows that even it
// cannot change one.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, createPrismaClient, runInScope } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const db = createDatabase(urls.app, TEST_CLIENT_OPTIONS);

const run = randomUUID().slice(0, 8);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ids = {
  firmA: '',
  firmB: '',
  ownerA: randomUUID(),
  ownerB: randomUUID(),
  userA1: randomUUID(),
  userA2: randomUUID(),
  userB: randomUUID(),
  serviceA: '',
  serviceB: '',
  clientA1: '',
  clientA2: '',
  clientB: '',
  accountA1: '',
  accountA2: '',
  accountB: '',
};

const firmA = () => db.forBusiness(ids.firmA);
const firmB = () => db.forBusiness(ids.firmB);

const ACKS = [
  { key: 'read', label: 'I read it', text: 'Synthetic acknowledgment one.', required: true },
  { key: 'terms', label: 'Terms', text: 'Synthetic acknowledgment two.', required: true },
  { key: 'news', label: 'News', text: 'Synthetic optional consent.', required: false },
];
type Ack = (typeof ACKS)[number];
const ticked = (acks: Ack[] = ACKS) => acks.map((a) => ({ ...a, checked: true }));

type Version = { id: string; agreementId: string; bodySha256: string; pdfSha256: string | null };

/** A new service agreement of firm A, with its version 1 published. */
const newVersion = async (): Promise<Version> => {
  const agreement = await firmA().firmAgreement.create({
    data: {
      businessId: ids.firmA,
      scope: 'SERVICE',
      serviceId: ids.serviceA,
      createdByUserId: ids.ownerA,
    },
  });
  return firmA().firmAgreementVersion.create({
    data: {
      businessId: ids.firmA,
      agreementId: agreement.id,
      version: 1,
      title: 'Bookkeeping terms',
      bodyMarkdown: `# Synthetic terms ${randomUUID()}\n\nNot legal text.`,
      acknowledgments: ACKS,
      publishedByUserId: ids.ownerA,
    },
  });
};

/** What the portal sends for client A1's login, with `data` changed. */
const ack = (v: Version, data: Record<string, unknown> = {}) => ({
  businessId: ids.firmA,
  agreementVersionId: v.id,
  clientId: ids.clientA1,
  clientAccountId: ids.accountA1,
  printedName: 'Jamie Sample',
  acknowledgments: ticked(),
  bodySha256: v.bodySha256,
  pdfSha256: v.pdfSha256,
  ip: '203.0.113.7',
  userAgent: 'Test browser',
  ...data,
});
const acknowledge = (v: Version, data: Record<string, unknown> = {}) =>
  firmA().agreementAcknowledgment.create({ data: ack(v, data) });

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [id, pool] of [
      [ids.ownerA, 'STAFF'],
      [ids.ownerB, 'STAFF'],
      [ids.userA1, 'CLIENT'],
      [ids.userA2, 'CLIENT'],
      [ids.userB, 'CLIENT'],
    ] as const) {
      await tx.user.create({
        data: { id, cognitoSub: id, pool, email: `${id}@acknowledge.test`, name: 'Fake Person' },
      });
    }
    ids.firmA = (await tx.business.create({ data: { slug: `ack-a-${run}`, name: 'A' } })).id;
    ids.firmB = (await tx.business.create({ data: { slug: `ack-b-${run}`, name: 'B' } })).id;
  });
  for (const [firm, ownerId] of [
    ['firmA', ids.ownerA],
    ['firmB', ids.ownerB],
  ] as const) {
    await runInScope(owner, { kind: 'business', businessId: ids[firm] }, async (tx) => {
      const businessId = ids[firm];
      await tx.membership.create({
        data: { businessId, userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
      });
      const service = await tx.service.create({
        data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      });
      const client = (displayName: string) =>
        tx.client.create({ data: { businessId, displayName } });
      const account = (userId: string, clientId: string) =>
        tx.clientAccount.create({
          data: {
            businessId,
            userId,
            clientId,
            email: `${userId}@acknowledge.test`,
            status: 'ACTIVE',
          },
        });
      if (firm === 'firmA') {
        ids.serviceA = service.id;
        ids.clientA1 = (await client('Jamie Sample')).id;
        ids.clientA2 = (await client('Other Sample')).id;
        ids.accountA1 = (await account(ids.userA1, ids.clientA1)).id;
        ids.accountA2 = (await account(ids.userA2, ids.clientA2)).id;
      } else {
        ids.serviceB = service.id;
        ids.clientB = (await client('Firm B Client')).id;
        ids.accountB = (await account(ids.userB, ids.clientB)).id;
      }
    });
  }
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), db.disconnect()]);
});

describe('agreement acknowledgments', () => {
  it('saves one per login and version, at the database time, from the announcement that linked it', async () => {
    const v = await newVersion();
    const announcement = await firmA().communication.create({
      data: {
        businessId: ids.firmA,
        channel: 'ANNOUNCEMENT',
        name: 'New bookkeeping terms',
        body: 'Please review the new terms.',
        agreementVersionId: v.id,
        createdByUserId: ids.ownerA,
      },
    });
    expect(announcement.agreementVersionId).toBe(v.id);

    const before = Date.now();
    const row = await acknowledge(v, {
      communicationId: announcement.id,
      // Only the required ones: the optional consent may stay unticked.
      acknowledgments: [...ticked(ACKS.slice(0, 2)), { ...ACKS[2], checked: false }],
      acknowledgedAt: new Date('2000-01-01'),
    });
    expect(row.communicationId).toBe(announcement.id);
    expect(row.acknowledgedAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);

    // A second try for the same login and version is refused; another login of the firm may.
    await expect(acknowledge(v)).rejects.toThrow(/unique/i);
    await expect(
      acknowledge(v, { clientId: ids.clientA2, clientAccountId: ids.accountA2 }),
    ).resolves.toMatchObject({ clientAccountId: ids.accountA2 });
  });

  it('is insert-only, even for the owner role', async () => {
    const row = await acknowledge(await newVersion());
    await expect(
      firmA().agreementAcknowledgment.update({
        where: { id: row.id },
        data: { printedName: 'Someone Else' },
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(firmA().agreementAcknowledgment.delete({ where: { id: row.id } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
        tx.agreementAcknowledgment.update({
          where: { id: row.id },
          data: { printedName: 'Someone Else' },
        }),
      ),
    ).rejects.toThrow(/insert-only/);
    await expect(
      runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
        tx.agreementAcknowledgment.delete({ where: { id: row.id } }),
      ),
    ).rejects.toThrow(/insert-only/);
  });

  it("refuses hashes other than the version's", async () => {
    const v = await newVersion();
    await expect(acknowledge(v, { bodySha256: sha('another text') })).rejects.toThrow(
      /hashes must be the version's/,
    );
    await expect(acknowledge(v, { pdfSha256: sha('a pdf') })).rejects.toThrow(
      /hashes must be the version's/,
    );
    await expect(acknowledge(v, { bodySha256: 'not-a-hash' })).rejects.toThrow(
      /hashes must be the version's/,
    );
  });

  it('refuses an archived agreement', async () => {
    const v = await newVersion();
    await firmA().firmAgreement.update({
      where: { id: v.agreementId },
      data: { archivedAt: new Date() },
    });
    await expect(acknowledge(v)).rejects.toThrow(/agreement is archived/);
  });

  it('refuses a login of another client', async () => {
    const v = await newVersion();
    await expect(acknowledge(v, { clientAccountId: ids.accountA2 })).rejects.toThrow(
      /login must belong to the client/,
    );
  });

  it('needs every required acknowledgment of the version, with its exact words, ticked', async () => {
    const v = await newVersion();
    await expect(acknowledge(v, { acknowledgments: ticked(ACKS.slice(1)) })).rejects.toThrow(
      /every required acknowledgment/,
    );
    await expect(
      acknowledge(v, {
        acknowledgments: [{ ...ACKS[0], checked: false }, ...ticked(ACKS.slice(1))],
      }),
    ).rejects.toThrow(/every required acknowledgment/);
    await expect(
      acknowledge(v, {
        acknowledgments: [
          { ...ACKS[0], text: 'Other words.', checked: true },
          ...ticked(ACKS.slice(1)),
        ],
      }),
    ).rejects.toThrow(/every required acknowledgment/);
    await expect(acknowledge(v, { acknowledgments: {} })).rejects.toThrow(/check constraint/i);
  });

  it('checks the typed name and the browser', async () => {
    const v = await newVersion();
    await expect(acknowledge(v, { printedName: '   ' })).rejects.toThrow(/check constraint/i);
    await expect(acknowledge(v, { printedName: 'Jamie\u202eSample' })).rejects.toThrow(
      /check constraint/i,
    );
    await expect(acknowledge(v, { printedName: 'x'.repeat(201) })).rejects.toThrow(
      /check constraint/i,
    );
    await expect(acknowledge(v, { userAgent: 'x'.repeat(513) })).rejects.toThrow(
      /check constraint/i,
    );
  });
});

describe('agreement acknowledgments: isolation', () => {
  it("another firm neither reads nor writes a firm's acknowledgments", async () => {
    const v = await newVersion();
    const row = await acknowledge(v);
    // Row-level security: firm B sees none of firm A's rows.
    expect(await firmB().agreementAcknowledgment.findMany({ where: { id: row.id } })).toEqual([]);
    expect(await firmB().agreementAcknowledgment.count({ where: { businessId: ids.firmA } })).toBe(
      0,
    );
    // Firm B cannot write a row for firm A: it sees none of firm A's logins, and RLS refuses it.
    await expect(
      firmB().agreementAcknowledgment.create({
        data: ack(v, { clientAccountId: ids.accountA2, clientId: ids.clientA2 }),
      }),
    ).rejects.toThrow(/row-level security|must belong to the client/i);
    // Nor point its own login at firm A's version: the version is looked up in firm B.
    await expect(
      firmB().agreementAcknowledgment.create({
        data: ack(v, {
          businessId: ids.firmB,
          clientId: ids.clientB,
          clientAccountId: ids.accountB,
        }),
      }),
    ).rejects.toThrow(/foreign key/i);
  });

  it("a firm's announcement cannot link another firm's version, nor its login another firm's", async () => {
    const v = await newVersion();
    await expect(
      firmB().communication.create({
        data: {
          businessId: ids.firmB,
          channel: 'ANNOUNCEMENT',
          name: 'Borrowed terms',
          agreementVersionId: v.id,
          createdByUserId: ids.ownerB,
        },
      }),
    ).rejects.toThrow(/foreign key/i);
    await expect(
      acknowledge(v, { clientId: ids.clientB, clientAccountId: ids.accountB }),
    ).rejects.toThrow(/must belong to the client|foreign key/i);
  });
});
