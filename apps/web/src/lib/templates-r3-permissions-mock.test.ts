// Templates R3-R09 and R3-R10 in the mock, as the API: Staff are not offered the sensitive merge
// fields and may not type one in (one already there may stay); restoring an older version that
// changes what an active automation sends asks to confirm first. Runs the mock directly.
import { describe, expect, it } from 'vitest';
import { createTemplatesMock } from '../mocks/templates';

// The mock waits a little on every call, as the network would.
const SLOW = { timeout: 30_000 };
// The sensitive fields the mock lists (the API also has Filing Status, which the mock has not).
const SENSITIVE = ['Balance Due', 'Payment Link', 'Payment Status'];
const codeOf = async (work: Promise<unknown>) =>
  work.then(
    () => null,
    (e: unknown) => (e as { code?: string }).code ?? 'NO_CODE',
  );

describe('templates mock: R3-R09 sensitive fields', () => {
  it('an Owner is offered them; Staff are not, and may not add one', SLOW, async () => {
    const owner = createTemplatesMock({ role: 'OWNER' });
    const ownerFields = (await owner.mergeFields()).map((f) => f.key);
    expect(ownerFields).toEqual(expect.arrayContaining(SENSITIVE));

    const staff = createTemplatesMock({ role: 'STAFF' });
    const staffFields = (await staff.mergeFields()).map((f) => f.key);
    for (const key of SENSITIVE) expect(staffFields).not.toContain(key);
    expect(staffFields).toContain('Client First Name');

    expect(
      await codeOf(
        staff.create({ kind: 'EMAIL', name: 'Fake balance', body: '<p>[balance due]</p>' }),
      ),
    ).toBe('SENSITIVE_FIELD_NOT_ALLOWED');
    const plain = await staff.create({
      kind: 'EMAIL',
      name: 'Fake plain',
      body: '<p>Hi [Client First Name]</p>',
    });
    expect(
      await codeOf(staff.update(plain.id, { etag: plain.etag, body: '<p>[Payment Link]</p>' })),
    ).toBe('SENSITIVE_FIELD_NOT_ALLOWED');
  });
});

describe('templates mock: R3-R10 rollback with automations', () => {
  it('asks to confirm a restore that changes the text an automation sends', SLOW, async () => {
    const mock = createTemplatesMock({ role: 'OWNER' });
    // A seeded template one automation uses.
    const page = await mock.list({ tab: 'all', search: 'Tax Season Reminder', pageSize: 100 });
    const used = await mock.get(page.items[0]!.id);
    expect(used.automationCount).toBeGreaterThan(0);
    const changed = await mock.update(used.id, {
      etag: used.etag,
      body: `${used.body}<p>Fake change</p>`,
      confirmAutomationImpact: true,
    });
    expect(await codeOf(mock.restoreVersion(changed.id, used.version))).toBe('AUTOMATION_IN_USE');
    const back = await mock.restoreVersion(changed.id, used.version, {
      confirmAutomationImpact: true,
    });
    expect(back.body).toBe(used.body);
  });
});
