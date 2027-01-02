// Templates Review 3 M03 (migration fir100_kept_names_type_templates_resources): an appointment
// type's default message template for a moment and a channel. One for each, of the firm's own type,
// template and member; another firm never sees or writes them; they go with their type or template
// and never block deleting either. Runs as the app role under RLS. Synthetic.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppointmentTemplateMoment, ReminderChannel } from '../src/generated/prisma/client.js';
import { r39Fixtures, type Firm } from './r39-fixtures.js';

const { A, B, as, owner, ownerIn, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
const MOMENTS: AppointmentTemplateMoment[] = [
  'BOOKING',
  'CONFIRMATION',
  'REMINDER',
  'RESCHEDULE',
  'CANCELLATION',
  'NO_SHOW',
];
const CHANNELS: ReminderChannel[] = ['EMAIL', 'SMS', 'PORTAL'];
const ids = { type: '', tpl: '', typeB: '', tplB: '' };

let n = 0;
const type = (f: Firm = A) =>
  as(f)
    .appointmentType.create({
      data: { businessId: f.id, name: `Consultation ${++n}`, durationMinutes: 30 },
    })
    .then((t) => t.id);
const template = (f: Firm = A) =>
  as(f)
    .messageTemplate.create({
      data: {
        businessId: f.id,
        kind: 'APPOINTMENT',
        name: `Appointment words ${++n}`,
        body: 'Hello',
        ownerUserId: f.owner,
      },
    })
    .then((t) => t.id);
type Default = {
  typeId?: string;
  templateId?: string;
  moment?: AppointmentTemplateMoment;
  channel?: ReminderChannel;
  updatedByUserId?: string;
};
const choose = (data: Default = {}, f: Firm = A) =>
  as(f).appointmentTypeTemplate.create({
    data: {
      businessId: f.id,
      typeId: ids.type,
      templateId: ids.tpl,
      moment: 'REMINDER',
      channel: 'EMAIL',
      ...data,
    },
  });

beforeAll(async () => {
  await setup();
  ids.type = await type();
  ids.tpl = await template();
  ids.typeB = await type(B);
  ids.tplB = await template(B);
});
afterAll(close);

describe('a default template', () => {
  it('is kept for every moment and channel of a type', async () => {
    const typeId = await type();
    for (const moment of MOMENTS) {
      for (const channel of CHANNELS) await choose({ typeId, moment, channel });
    }
    const rows = await as(A).appointmentTypeTemplate.findMany({ where: { typeId } });
    expect(rows).toHaveLength(MOMENTS.length * CHANNELS.length);
    expect(rows.every((r) => r.templateId === ids.tpl && r.updatedByUserId === null)).toBe(true);
  });

  it('is one per type, moment and channel', async () => {
    const typeId = await type();
    await choose({ typeId });
    expect(await outcome(choose({ typeId }))).toMatch(/Unique/i);
    expect(await outcome(choose({ typeId, templateId: await template() }))).toMatch(/Unique/i);
    // Another channel, moment or type has its own.
    await choose({ typeId, channel: 'SMS' });
    await choose({ typeId, moment: 'NO_SHOW' });
    await choose({ typeId: await type() });
  });

  it("refuses another firm's type, template or member", async () => {
    const typeId = await type();
    expect(await outcome(choose({ typeId: ids.typeB }))).toMatch(/Foreign key/);
    expect(await outcome(choose({ typeId, templateId: ids.tplB }))).toMatch(/Foreign key/);
    expect(await outcome(choose({ typeId, updatedByUserId: B.owner }))).toMatch(/Foreign key/);
    await choose({ typeId, updatedByUserId: A.owner });
  });
});

describe('access', () => {
  it('has RLS forced, and the app role may read, add, change and remove', async () => {
    const [table] = await owner.$queryRaw<{ rls: boolean; forced: boolean; grants: string[] }[]>`
      SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                    WHERE has_table_privilege('firmivra_app', c.oid, p)) AS grants
      FROM pg_class c WHERE c.oid = 'appointment_type_templates'::regclass`;
    expect(table).toEqual({
      rls: true,
      forced: true,
      grants: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    });

    const row = await choose({ typeId: await type() });
    const other = await template();
    const changed = await as(A).appointmentTypeTemplate.update({
      where: { id: row.id },
      data: { templateId: other, updatedByUserId: A.owner },
    });
    expect(changed).toMatchObject({ templateId: other, updatedByUserId: A.owner });
    await as(A).appointmentTypeTemplate.delete({ where: { id: row.id } });
    expect(await as(A).appointmentTypeTemplate.count({ where: { id: row.id } })).toBe(0);
  });

  it("hides firm A's defaults from firm B, which cannot add, change or remove them", async () => {
    const row = await choose({ typeId: await type() });
    const b = as(B).appointmentTypeTemplate;
    expect(await b.findMany()).toEqual([]);
    const intoA = b.create({
      data: {
        businessId: A.id,
        typeId: ids.type,
        templateId: ids.tpl,
        moment: 'BOOKING',
        channel: 'EMAIL',
      },
    });
    expect(await outcome(intoA)).toMatch(/row-level security/);
    expect((await b.updateMany({ data: { channel: 'SMS' } })).count).toBe(0);
    expect((await b.deleteMany()).count).toBe(0);
    expect(
      await as(A).appointmentTypeTemplate.findUniqueOrThrow({ where: { id: row.id } }),
    ).toEqual(row);
  });
});

describe('what removes a default', () => {
  it('goes with its type or its template, and blocks neither', async () => {
    const [kept, goneType, goneTemplate] = [await type(), await type(), await template()];
    await choose({ typeId: kept });
    await choose({ typeId: kept, channel: 'SMS', templateId: goneTemplate });
    await choose({ typeId: goneType });
    // The app itself deletes a type that was never used.
    await as(A).appointmentType.delete({ where: { id: goneType } });
    await ownerIn(A, (tx) => tx.messageTemplate.delete({ where: { id: goneTemplate } }));
    const left = await as(A).appointmentTypeTemplate.findMany({
      where: { typeId: { in: [kept, goneType] } },
    });
    expect(left.map((r) => [r.typeId, r.channel, r.templateId])).toEqual([
      [kept, 'EMAIL', ids.tpl],
    ]);
  });
});
