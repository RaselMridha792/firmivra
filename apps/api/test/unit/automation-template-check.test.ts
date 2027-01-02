// Templates M15: what the check says of a template its step could never use. Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { TxClient } from '@firmivra/db';
import { STARTER_TEMPLATES } from '@firmivra/types';
import { templateProblem } from '../../src/automations/template-words.js';

const tx = {
  customMergeField: { findMany: async () => [{ key: 'Office Hours' }] },
} as unknown as TxClient;
const problem = (
  type: string,
  config: Record<string, unknown>,
  t: { kind?: string; subject?: string | null; body: string; taskTemplateId?: string | null },
  recordKind = 'client',
) =>
  templateProblem(
    tx,
    'firm',
    { type, config },
    { kind: 'EMAIL', subject: null, taskTemplateId: null, ...t },
    recordKind,
  );

describe('a template an automation could never use', () => {
  it('names the fields of the organizer starter that Send intake form cannot fill', async () => {
    const starter = STARTER_TEMPLATES.find((s) => s.name === 'Tax Organizer Ready')!;
    const own = { subject: 'Your organizer' };
    const emailed = await problem('SEND_INTAKE', { ...own, channel: 'EMAIL' }, starter);
    expect(emailed).toContain('[Tax Year]');
    expect(emailed).not.toContain('[Organizer Link]');
    expect(await problem('SEND_INTAKE', { ...own, channel: 'PORTAL' }, starter)).toContain(
      '[Organizer Link]',
    );
    // The rule's own message is used instead of the template's.
    expect(await problem('SEND_INTAKE', { ...own, message: 'Ours' }, starter)).toBeNull();
  });

  it('counts the words against what the step takes', async () => {
    const body = 'word '.repeat(200);
    expect(await problem('SEND_INTAKE', {}, { body })).toContain('500 characters');
    expect(await problem('SEND_CLIENT_EMAIL', {}, { body })).toBeNull();
  });

  it("knows the trigger's record, the firm's own fields and what a text never carries", async () => {
    const body = 'Hi [Client First Name], [Office Hours]: [Balance Due]';
    expect(await problem('SEND_CLIENT_EMAIL', {}, { body }, 'invoice')).toBeNull();
    expect(await problem('SEND_CLIENT_EMAIL', {}, { body })).toContain('uses [Balance Due],');
    expect(await problem('SEND_CLIENT_SMS', {}, { kind: 'SMS', body }, 'invoice')).toContain(
      '[Balance Due]',
    );
  });

  it('reads a checklist’s own steps, not those of the task template it stands for', async () => {
    const t = { kind: 'TASK', body: 'Call about [Service Name]' };
    expect(await problem('CREATE_TASK', {}, t)).toContain('[Service Name]');
    expect(await problem('CREATE_TASK', {}, { ...t, taskTemplateId: 'task' })).toBeNull();
  });
});
