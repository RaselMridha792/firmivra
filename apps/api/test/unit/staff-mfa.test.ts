// Settings > Security & Access: who has two-factor sign-in set up, asked of the sign-in service a
// few at a time, kept for a minute, and never a part of the count.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AT_ONCE, KEEP_MS, StaffMfaService } from '../../src/staff/staff-mfa.service.js';

type Scope = { kind: string; businessId: string };
type Where = { where: { businessId: string; status: string } };

const PEOPLE = 7;
const member = (firm: string, n: number) => ({
  id: `${firm}-m${n}`,
  user: { name: `Person ${n}`, cognitoSub: `${firm}-s${n}` },
});

function setup(answer: (sub: string) => Promise<boolean>) {
  const asked: string[] = [];
  let open = 0;
  let most = 0;
  const identity = {
    mfaEnabled: async (pool: string, sub: string) => {
      expect(pool).toBe('STAFF');
      asked.push(sub);
      most = Math.max(most, ++open);
      try {
        return await answer(sub);
      } finally {
        open--;
      }
    },
  };
  const database = {
    withScope: async (scope: Scope, work: (tx: unknown) => unknown) =>
      work({
        membership: {
          findMany: async ({ where }: Where) => {
            // The firm's own scope and its own active members only.
            expect(where).toEqual({ businessId: scope.businessId, status: 'ACTIVE' });
            return Array.from({ length: PEOPLE }, (_, i) => member(scope.businessId, i + 1));
          },
        },
      }),
  };
  const service = new StaffMfaService(database as never, identity as never);
  const firm = (businessId: string) => service.enrollment({ businessId } as never);
  return { service, firm, asked, most: () => most };
}
const soon = <T>(value: T) => new Promise<T>((done) => setTimeout(() => done(value), 10));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function settled<T>(work: Promise<T>, ms = 20_000): Promise<T> {
  work.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(ms);
  return work;
}

describe('enrollment', () => {
  it('counts the real answers, a few at a time', async () => {
    const t = setup((sub) => soon(['a-s1', 'a-s2', 'a-s3'].includes(sub)));
    const { members } = await settled(t.firm('a'));
    expect(members).toHaveLength(7);
    expect(members.filter((m) => m.enabled).map((m) => m.id)).toEqual(['a-m1', 'a-m2', 'a-m3']);
    expect(t.most()).toBe(AT_ONCE);
  });

  it('asks once for two screens at a time, keeps the answers a minute, and keeps firms apart', async () => {
    const t = setup(() => soon(true));
    await settled(Promise.all([t.firm('a'), t.firm('a')]), 1_000);
    expect(t.asked).toHaveLength(PEOPLE);
    await settled(t.firm('a'), 1_000);
    expect(t.asked).toHaveLength(PEOPLE);
    await settled(t.firm('b'), 1_000);
    expect(t.asked.filter((s) => s.startsWith('b-'))).toHaveLength(PEOPLE);
    await vi.advanceTimersByTimeAsync(KEEP_MS);
    await settled(t.firm('a'), 1_000);
    expect(t.asked.filter((s) => s.startsWith('a-'))).toHaveLength(2 * PEOPLE);
  });

  it('refuses rather than count a part, and a new try asks only about the rest', async () => {
    let down = true;
    const t = setup(async (sub) => {
      await soon(null);
      if (down && sub === 'a-s5') throw new Error('throttled');
      return true;
    });
    await expect(settled(t.firm('a'), 1_000)).rejects.toMatchObject({
      status: 503,
      response: { code: 'MFA_CHECK_FAILED' },
    });
    const first = new Set(t.asked);
    down = false;
    t.asked.length = 0;
    const { members } = await settled(t.firm('a'), 1_000);
    expect(members.every((m) => m.enabled)).toBe(true);
    expect(t.asked).toContain('a-s5');
    expect(t.asked.some((s) => first.has(s) && s !== 'a-s5' && s !== 'a-s6')).toBe(false);
  });

  it('gives up on a sign-in service that never answers', async () => {
    const t = setup(() => new Promise<boolean>(() => undefined));
    await expect(settled(t.firm('a'))).rejects.toMatchObject({ status: 503 });
  });
});

describe('one member', () => {
  it('is asked only when they could have it, and is not "off" when nothing answers', async () => {
    let down = false;
    const t = setup(() => (down ? Promise.reject(new Error('down')) : soon(true)));
    const of = (status: string, sub: string) => settled(t.service.of('a', { status, sub }), 5_000);
    expect(await of('INVITED', 'x1')).toBe('PENDING');
    expect(await of('DEACTIVATED', 'x2')).toBeNull();
    expect(t.asked).toEqual([]);
    expect(await of('LOCKED', 'x3')).toBe('ENABLED');
    down = true;
    expect(await of('ACTIVE', 'x4')).toBeNull();
    // Known a moment ago; after a reset it is asked again.
    expect(await of('ACTIVE', 'x3')).toBe('ENABLED');
    t.service.forget('a', 'x3');
    expect(await of('ACTIVE', 'x3')).toBeNull();
  });
});
