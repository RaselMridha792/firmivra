import { beforeEach, describe, expect, it, vi } from 'vitest';

// Client Portal Review 3 R16: the mock keeps the API's rule. Clients see, book and move to only
// the free times of a type's assigned staff; with no one chosen, any active staff member's.
const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('a type’s assigned staff in the portal mock', () => {
  beforeEach(() => vi.resetModules());

  it('limits free times, booking and moving to them', async () => {
    const { createAppointmentTypesMock, createMyAppointmentsMock, mockMe, mockStaff } =
      await import('../mocks/appointments').then(async (m) => ({
        ...m,
        mockStaff: (await import('../mocks/clients')).mockStaff,
      }));
    const types = createAppointmentTypesMock();
    const portal = createMyAppointmentsMock();
    const type = (await types.list()).find((t) => t.name === 'Tax consultation');
    if (!type) throw new Error('no type');
    const range = {
      typeId: type.id,
      from: iso(new Date(Date.now() + 20 * 86_400_000)),
      to: iso(new Date(Date.now() + 34 * 86_400_000)),
    };
    const starts = async () => (await portal.slots(range)).slots.map((s) => s.startsAt);

    const everyone = await starts();
    await types.update(type.id, { staffUserIds: [mockMe.userId] });
    const mine = await starts();
    await types.update(type.id, { staffUserIds: [mockStaff.userId] });
    const sams = await starts();
    expect(sams.length).toBeGreaterThan(0);
    // Mock User starts earlier in the day than Sam Staff, so the lists differ.
    const onlyMine = mine.filter((s) => !sams.includes(s));
    expect(onlyMine.length).toBeGreaterThan(0);
    expect(new Set([...mine, ...sams])).toEqual(new Set(everyone));

    const refused = { typeId: type.id, startsAt: onlyMine[0]! };
    await expect(portal.book(refused)).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
    const both = sams.filter((s) => mine.includes(s));
    const booked = await portal.book({ typeId: type.id, startsAt: both[0]! });
    expect(booked.staffName).toBe(mockStaff.name);

    await types.update(type.id, { staffUserIds: [mockMe.userId] });
    const moved = await portal.reschedule(booked.id, { startsAt: both.at(-1)! });
    expect(moved.staffName).toBe(mockMe.name);
  });
});
