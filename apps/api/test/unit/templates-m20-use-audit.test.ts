// Templates M20: a template's use writes its use row and, in the same transaction, one Audit Log
// entry naming the template, the version, the purpose and the record, never the words.
import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@firmivra/db';
import { recordTemplateUse } from '../../src/templates/template-use.js';

const businessId = '0199e000-0000-7000-8000-000000000001';
const templateId = '0199e000-0000-7000-8000-000000000002';
const entityId = '0199e000-0000-7000-8000-000000000003';
const userId = '0199e000-0000-7000-8000-000000000004';

const fakeTx = (version: number | null) =>
  ({
    messageTemplate: {
      findFirst: vi.fn().mockResolvedValue(version === null ? null : { version }),
    },
    messageTemplateUse: { create: vi.fn().mockResolvedValue({}) },
  }) as unknown as TxClient & {
    messageTemplateUse: { create: ReturnType<typeof vi.fn> };
  };

describe('Templates M20: each template use is audited', () => {
  it('a person’s use: the entry names them, the version and the record', async () => {
    const tx = fakeTx(3);
    const audit = { logIn: vi.fn().mockResolvedValue(undefined) };
    await recordTemplateUse(
      tx,
      {
        businessId,
        templateId,
        purpose: 'MESSAGE',
        entityType: 'outbound_message',
        entityId,
        usedByUserId: userId,
      },
      audit,
    );
    expect(tx.messageTemplateUse.create).toHaveBeenCalledOnce();
    expect(audit.logIn).toHaveBeenCalledWith(
      tx,
      'message_template.used',
      { type: 'message_template', id: templateId },
      { version: 3, purpose: 'MESSAGE', usedFor: 'outbound_message', usedForId: entityId },
      { businessId, actorUserId: userId },
    );
  });

  it('an automation’s use has no person; a gone template records nothing', async () => {
    const audit = { logIn: vi.fn().mockResolvedValue(undefined) };
    const use = {
      businessId,
      templateId,
      version: 5,
      purpose: 'AUTOMATION' as const,
      entityType: 'automation_run',
      entityId,
      usedByUserId: null,
    };
    await recordTemplateUse(fakeTx(5), use, audit);
    expect(audit.logIn.mock.calls[0]![3]).toEqual({
      version: 5,
      purpose: 'AUTOMATION',
      usedFor: 'automation_run',
      usedForId: entityId,
      automated: true,
    });
    expect(audit.logIn.mock.calls[0]![4]).toEqual({ businessId });

    const gone = fakeTx(null);
    await recordTemplateUse(gone, { ...use, version: undefined }, audit);
    expect(gone.messageTemplateUse.create).not.toHaveBeenCalled();
    expect(audit.logIn).toHaveBeenCalledOnce();
  });
});
