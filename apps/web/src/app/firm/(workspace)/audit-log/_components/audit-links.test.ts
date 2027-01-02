import { describe, expect, it } from 'vitest';
import { recordHref } from './audit-links';

const id = '0199B6A1-0000-7000-8000-000000000001';
const entity = (
  type: string,
  extra: { id?: string | null; deleted?: boolean; linked?: boolean } = {},
) => ({
  type,
  id: extra.id === undefined ? id : extra.id,
  name: 'Fake',
  deleted: extra.deleted ?? false,
  linked: extra.linked ?? true,
});

// Audit Log Review 2, M01b: a record opens on its own page, which checks the viewer's access.
describe('audit record links', () => {
  it('opens each record type on its workspace page', () => {
    expect(recordHref(entity('client'))).toBe(`/clients/${id.toLowerCase()}`);
    expect(recordHref(entity('compliance_deadline'))).toBe(`/compliance/${id.toLowerCase()}`);
    expect(recordHref(entity('appointment'))).toBe(`/calendar/${id.toLowerCase()}`);
    expect(recordHref(entity('membership'))).toBe(`/team/${id.toLowerCase()}`);
  });

  it('has no link for a gone record, a type without a page, or an id that is not a UUID', () => {
    expect(recordHref(entity('client', { deleted: true }))).toBeNull();
    expect(recordHref(entity('rtest_thing'))).toBeNull();
    expect(recordHref(entity('client', { id: 'thing-1' }))).toBeNull();
    expect(recordHref(entity('client', { id: null }))).toBeNull();
    expect(recordHref(entity('payroll_run'))).toBeNull();
  });

  it('AL-R02: rules and recurring deadlines open in setup; nothing the API does not link', () => {
    const lower = id.toLowerCase();
    expect(recordHref(entity('compliance_rule'))).toBe(
      `/compliance/recurring/new?tab=rules&rule=${lower}`,
    );
    expect(recordHref(entity('compliance_recurrence'))).toBe(
      `/compliance/recurring/new?tab=setup&edit=${lower}`,
    );
    expect(recordHref(entity('esign_request'))).toBe(`/firm-sign/requests/${lower}`);
    // A reader the API does not let open the record gets no link, even for a known page.
    expect(recordHref(entity('compliance_rule', { linked: false }))).toBeNull();
    expect(recordHref(entity('client', { linked: false }))).toBeNull();
  });

  it('Templates M20: a template entry, its use among them, opens the template', () => {
    expect(recordHref(entity('message_template'))).toBe(`/templates/${id.toLowerCase()}/edit`);
    expect(recordHref(entity('message_template', { linked: false }))).toBeNull();
    expect(recordHref(entity('message_template', { deleted: true }))).toBeNull();
  });
});
