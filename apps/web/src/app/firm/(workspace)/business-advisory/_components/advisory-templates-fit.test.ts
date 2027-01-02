import { describe, expect, it } from 'vitest';
import {
  advisoryChecklistHref,
  advisoryMessageHref,
  checklistTemplates,
} from './advisory-templates-fit';

const client = '0199d2b0-6c00-7000-8000-0000000000c1';
const engagement = '0199d2b0-6c00-7000-8000-0000000000e1';
const task = '0199d2b0-6c00-7000-8000-0000000000a1';

describe('Advisory templates (M14)', () => {
  it('a Task template starts a checklist only once it names its task template', () => {
    const rows = [
      { id: '1', name: 'Advisory Onboarding', linkedTemplateId: task },
      { id: '2', name: 'Not set up yet', linkedTemplateId: null },
    ];
    const { ready, unlinked } = checklistTemplates(rows);
    expect(ready.map((r) => r.name)).toEqual(['Advisory Onboarding']);
    expect(unlinked.map((r) => r.name)).toEqual(['Not set up yet']);
  });

  it('starts the tasks on this client and their advisory engagement', () => {
    expect(advisoryChecklistHref(task, client, engagement)).toBe(
      `/tasks/new?template=${task}&clientId=${client}&engagementId=${engagement}`,
    );
    expect(advisoryChecklistHref(task, client, null)).toBe(
      `/tasks/new?template=${task}&clientId=${client}`,
    );
  });

  it('a follow-up message opens New Message on this client', () => {
    expect(advisoryMessageHref(client)).toBe(`/messages/new?clientId=${client}`);
  });
});
