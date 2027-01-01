// Templates Review 3 R3-R09 (migration fir75_template_group_shares): a template shared with a
// whole group (a location, a role or a team). Each row names exactly one group of the template's
// own firm, once; another firm never sees or writes them; they go with their template, location or
// team. Runs as the app role under RLS. Synthetic.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { r39Fixtures, type Firm } from './r39-fixtures.js';

const { A, B, as, ownerIn, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
const ids = { tpl: '', office: '', team: '', officeB: '', teamB: '' };

const template = (f: Firm, name = 'Welcome') =>
  as(f)
    .messageTemplate.create({
      data: { businessId: f.id, kind: 'EMAIL', name, body: 'Hello', ownerUserId: f.owner },
    })
    .then((t) => t.id);
const office = (f: Firm, name: string) =>
  as(f)
    .firmOffice.create({ data: { businessId: f.id, name } })
    .then((o) => o.id);
const team = async (f: Firm, name: string) => {
  const dept = await as(f).department.create({ data: { businessId: f.id, name: `${name} dept` } });
  const t = await as(f).team.create({ data: { businessId: f.id, departmentId: dept.id, name } });
  return t.id;
};
type Group = { officeId?: string; role?: 'MANAGER' | 'TAX_PREPARER'; teamId?: string };
const share = (group: Group, templateId = ids.tpl, f: Firm = A) =>
  as(f).messageTemplateGroupShare.create({ data: { businessId: f.id, templateId, ...group } });

beforeAll(async () => {
  await setup();
  ids.tpl = await template(A);
  ids.office = await office(A, 'Main office');
  ids.team = await team(A, 'Tax team');
  ids.officeB = await office(B, 'Firm B office');
  ids.teamB = await team(B, 'Firm B team');
});
afterAll(close);

describe('a group share', () => {
  it('names a location, a role or a team of the firm', async () => {
    const tpl = await template(A, 'Each group');
    await share({ officeId: ids.office }, tpl);
    await share({ role: 'MANAGER' }, tpl);
    await share({ teamId: ids.team }, tpl);
    const rows = await as(A).messageTemplateGroupShare.findMany({ where: { templateId: tpl } });
    expect(rows.map((r) => r.officeId ?? r.role ?? r.teamId).sort()).toEqual(
      [ids.office, 'MANAGER', ids.team].sort(),
    );
  });

  it('names exactly one group', async () => {
    expect(await outcome(share({}))).toMatch(/one_group/);
    expect(await outcome(share({ officeId: ids.office, role: 'MANAGER' }))).toMatch(/one_group/);
    expect(await outcome(share({ role: 'MANAGER', teamId: ids.team }))).toMatch(/one_group/);
  });

  it('shares with the same group only once per template', async () => {
    const tpl = await template(A, 'Once');
    await share({ officeId: ids.office }, tpl);
    await share({ role: 'TAX_PREPARER' }, tpl);
    await share({ teamId: ids.team }, tpl);
    expect(await outcome(share({ officeId: ids.office }, tpl))).toMatch(/Unique/i);
    expect(await outcome(share({ role: 'TAX_PREPARER' }, tpl))).toMatch(/Unique/i);
    expect(await outcome(share({ teamId: ids.team }, tpl))).toMatch(/Unique/i);
    // The same group on another template is fine.
    await share({ officeId: ids.office });
  });

  it("refuses another firm's location, team or template", async () => {
    expect(await outcome(share({ officeId: ids.officeB }))).toMatch(/Foreign key/);
    expect(await outcome(share({ teamId: ids.teamB }))).toMatch(/Foreign key/);
    const tplB = await template(B);
    expect(await outcome(share({ role: 'MANAGER' }, tplB))).toMatch(/Foreign key/);
  });
});

describe('row-level security', () => {
  it("hides firm A's group shares from firm B, which cannot write or remove them", async () => {
    await share({ role: 'TAX_PREPARER' });
    const b = as(B).messageTemplateGroupShare;
    expect(await b.findMany()).toEqual([]);
    const intoA = b.create({ data: { businessId: A.id, templateId: ids.tpl, role: 'MANAGER' } });
    expect(await outcome(intoA)).toMatch(/row-level security/);
    expect((await b.deleteMany()).count).toBe(0);
    expect(await as(A).messageTemplateGroupShare.count({ where: { templateId: ids.tpl } })).toBe(2);
  });

  it('lets the app add and remove a share, never change one', async () => {
    const row = await share({ teamId: ids.team });
    const change = as(A).messageTemplateGroupShare.update({
      where: { id: row.id },
      data: { teamId: null, role: 'MANAGER' },
    });
    expect(await outcome(change)).toMatch(/permission denied/);
    await as(A).messageTemplateGroupShare.delete({ where: { id: row.id } });
  });
});

describe('what removes a group share', () => {
  it('goes with its template, its location or its team', async () => {
    const [tpl, gone] = [await template(A, 'Kept'), await template(A, 'Deleted')];
    const [o, t] = [await office(A, 'Closing office'), await team(A, 'Closing team')];
    await share({ officeId: o }, tpl);
    await share({ teamId: t }, tpl);
    await share({ role: 'MANAGER' }, tpl);
    await share({ role: 'MANAGER' }, gone);
    await ownerIn(A, async (tx) => {
      await tx.messageTemplate.delete({ where: { id: gone } });
      await tx.firmOffice.delete({ where: { id: o } });
      await tx.team.delete({ where: { id: t } });
    });
    const left = await as(A).messageTemplateGroupShare.findMany({
      where: { templateId: { in: [tpl, gone] } },
    });
    expect(left.map((r) => [r.templateId, r.role])).toEqual([[tpl, 'MANAGER']]);
  });
});
