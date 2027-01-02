// What a Staff member is shown in the Tasks and Availability mocks, as the API shows it: a task on a
// colleague's client is read and acknowledged only, a colleague's blocked time has no reason, and
// their meeting link is not shown.
import { describe, expect, it } from 'vitest';
import { createAvailabilityMock } from '../mocks/appointments';
import { createTaskWorkMock } from '../mocks/tasks-work';

describe('mocks: what Staff see of their colleagues', () => {
  it('a task on a client that is not theirs is read only, without the client records', async () => {
    const staff = createTaskWorkMock({ role: 'STAFF' });
    const mine = await staff.overview({ view: 'mine', pageSize: 100 });
    const row = mine.items.find((t) => t.readOnly);
    expect(row).toMatchObject({ engagement: null, readOnly: true });
    expect((await staff.overview({ pageSize: 100 })).items.map((t) => t.id)).not.toContain(row!.id);
    expect(await staff.task(row!.id)).toMatchObject({ readOnly: true, attachments: [] });
    expect((await staff.acknowledge(row!.id)).mine).toBe('DONE');
    await expect(staff.complete(row!.id)).rejects.toMatchObject({ status: 404 });
    await expect(staff.addComment(row!.id, { body: 'Hello' })).rejects.toMatchObject({
      status: 404,
    });
    expect((await createTaskWorkMock().task(row!.id)).readOnly).toBeUndefined();
  });

  it("a colleague's blocked time shows no reason", async () => {
    const owner = createAvailabilityMock({ role: 'OWNER' });
    const staff = createAvailabilityMock({ role: 'STAFF' });
    const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const me = (await owner.get()).members.find((m) => m.member.name === 'Mock User')!;
    const block = await owner.block({
      userId: me.member.userId,
      startsAt: `${day}T02:00:00.000Z`,
      endsAt: `${day}T03:00:00.000Z`,
      reason: 'Fake: a private visit',
    });
    const q = { from: `${day}T00:00:00.000Z`, to: `${day}T23:00:00.000Z` };
    const seen = async (api: typeof owner) =>
      (await api.blockedTimes(q)).find((b) => b.id === block.id)?.reason;
    expect(await seen(owner)).toBe('Fake: a private visit');
    // AV-19: Staff read their own blocks and the whole firm's.
    expect(await seen(staff)).toBeUndefined();
  });

  it("a colleague's hours and meeting link are not listed for Staff", async () => {
    const link = async (role: 'OWNER' | 'STAFF') =>
      (await createAvailabilityMock({ role }).get()).members.find(
        (m) => m.member.name === 'Mock User',
      );
    expect((await link('OWNER'))?.meetingUrl).toMatch(/^https:/);
    expect(await link('STAFF')).toBeUndefined();
  });
});
