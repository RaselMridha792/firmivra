import { describe, expect, it } from 'vitest';
import { usedInHref, usedInName } from './template-homes';
import { blockedUseReason, templateUse } from './use-template';

const id = '0199d2b0-6c00-7000-8000-000000000001';
const linked = '0199d2b0-6c00-7000-8000-000000000002';
const row = (kind: Parameters<typeof templateUse>[0]['kind'], over = {}) => ({
  id,
  kind,
  status: 'ACTIVE' as const,
  linkedTemplateId: null,
  ...over,
});

describe('templateUse', () => {
  it('opens a Communications draft copied from an Email or SMS template', () => {
    expect(templateUse(row('EMAIL'), true)).toEqual({
      href: `/communications/new?channel=EMAIL&template=${id}`,
    });
    expect(templateUse(row('SMS'), true)).toEqual({
      href: `/communications/new?channel=SMS&template=${id}`,
    });
  });

  it('opens an email draft from a Campaign, and an announcement from an Announcement (P03, P04)', () => {
    expect(templateUse(row('CAMPAIGN'), true)).toEqual({
      href: `/communications/new?channel=EMAIL&template=${id}`,
    });
    expect(templateUse(row('ANNOUNCEMENT'), true)).toEqual({
      href: `/communications/new?channel=ANNOUNCEMENT&template=${id}`,
    });
    expect(templateUse(row('ANNOUNCEMENT', { status: 'DRAFT' }), false)).toEqual({
      reason: 'A draft cannot be used yet. Ask an Owner or Admin to activate it.',
    });
    expect(templateUse(row('LETTER_NOTICE'), true)).toBeNull();
  });

  it('starts a task, a request or a form from the template it stands for (TP-F08)', () => {
    const on = { linkedTemplateId: linked };
    expect(templateUse(row('TASK', on), true)).toEqual({ href: `/tasks/new?template=${linked}` });
    expect(templateUse(row('DOCUMENT_REQUEST', on), true)).toEqual({
      href: `/documents/requests/new?template=${linked}`,
    });
    expect(templateUse(row('INTAKE_ORGANIZER', on), true)).toEqual({
      href: `/intake-forms/send?formId=${linked}`,
    });
  });

  it('says what is missing when nothing is chosen, and why Tax Workflow and Bookkeeping wait', () => {
    expect(templateUse(row('TASK'), true)).toEqual({
      reason: 'Choose the task template it stands for under Structure in the editor first.',
    });
    expect(templateUse(row('TAX_WORKFLOW'), true)).toEqual({
      href: '/tax-returns',
      label: 'Open Tax Returns',
    });
    // Review 3 M11: it starts on a client's Bookkeeping page.
    expect(templateUse(row('BOOKKEEPING'), true)).toEqual({
      href: '/bookkeeping',
      label: 'Open Bookkeeping',
    });
    // Review 3 M12: a pay run's own actions use it.
    expect(templateUse(row('PAYROLL'), true)).toEqual({ href: '/payroll', label: 'Open Payroll' });
  });

  it('only an active template is used; the other kinds have no Use here', () => {
    expect(templateUse(row('TASK', { status: 'DRAFT', linkedTemplateId: linked }), false)).toEqual({
      reason: 'A draft cannot be used yet. Ask an Owner or Admin to activate it.',
    });
    expect(templateUse(row('LETTER_NOTICE'), true)).toBeNull();
  });

  it('opens the module where an Appointment, Invoice & Payment or Portal Message one is chosen (M01)', () => {
    expect(templateUse(row('APPOINTMENT'), true)).toEqual({
      href: '/calendar/new',
      label: 'Open in Appointments',
    });
    expect(templateUse(row('LEAD_FOLLOW_UP'), true)).toEqual({
      href: '/leads',
      label: 'Open in Leads',
    });
    expect(templateUse(row('INVOICE_PAYMENT'), true)).toEqual({
      href: '/invoices',
      label: 'Open in Invoices',
    });
    expect(templateUse(row('PORTAL_MESSAGE'), true)).toEqual({
      href: '/messages/new',
      label: 'Open in Messages',
    });
    // A draft or an archived one still says why it cannot be used.
    expect(templateUse(row('APPOINTMENT', { status: 'ARCHIVED' }), true)).toEqual({
      reason: expect.stringMatching(/archived template cannot be used/) as string,
    });
  });
});

describe('usedInHref (M01)', () => {
  it('opens the record a template was used on, where it has a page', () => {
    expect(usedInHref({ module: 'message_thread', id })).toBe(`/messages?thread=${id}`);
    expect(usedInHref({ module: 'esign_request', id })).toBe(`/firm-sign/requests/${id}`);
    expect(usedInHref({ module: 'communication', id })).toBe(`/communications/${id}`);
    expect(usedInName('esign_request')).toBe('Firm Sign');
  });

  it.each([
    ['appointment', 'Appointments', `/calendar/${id}`],
    ['bookkeeping_period', 'Bookkeeping', `/bookkeeping/periods/${id}`],
    ['client', 'Clients', `/clients/${id}`],
    ['client_account', 'Client Sign-Ups', `/sign-ups?request=${id}`],
    ['document_request_packet', 'Documents', `/documents/requests/${id}`],
    ['intake', 'Intake Forms', `/intake-forms/${id}`],
    ['lead', 'Leads', `/leads/${id}`],
    ['report_schedule', 'Reports', '/reports/library?tab=scheduled'],
    ['task', 'Tasks', `/tasks/${id}`],
    ['tax_return', 'Tax Returns', `/tax-returns/${id}`],
    // One requested document has no page of its own.
    ['document_request', 'Documents', null],
  ])('a use on %s is named and opens', (module, name, href) => {
    expect(usedInName(module)).toBe(name);
    expect(usedInHref({ module, id })).toBe(href);
  });

  it('gives no link without a page, an id, or with an id that is not one', () => {
    expect(usedInHref({ module: 'outbound_message', id })).toBeNull();
    expect(usedInHref({ module: 'message_thread', id: null })).toBeNull();
    expect(usedInHref({ module: 'message_thread', id: '../admin' })).toBeNull();
    expect(usedInHref(null)).toBeNull();
  });
});

describe('blockedUseReason', () => {
  it('lets an active template be used', () => {
    expect(blockedUseReason('ACTIVE', false)).toBeNull();
  });

  it('says why a draft or an archived one cannot be (TP-F13, TP-F14)', () => {
    expect(blockedUseReason('DRAFT', true)).toMatch(/Activate it/);
    expect(blockedUseReason('DRAFT', false)).toMatch(/Ask an Owner or Admin/);
    expect(blockedUseReason('ARCHIVED', true)).toMatch(/archived template cannot be used/);
  });
});
