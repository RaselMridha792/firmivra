// Firm Sign Review 3 (FS-N10): the initiating staff member gets one status email per event.
// Synthetic data only; the notify port is a recorder, and the directory is a fake.
import { describe, expect, it } from 'vitest';
import type { EsignRequestRecord } from '../../src/esign/requests/esign.repository.js';
import type { EsignDirectory } from '../../src/esign/requests/esign-directory.js';
import { EsignStaffUpdateService } from '../../src/esign/staff-update.service.js';
import type { NotifyMessage, NotifyService } from '../../src/notify/notify.types.js';

const request: EsignRequestRecord = {
  id: '0199b6e0-0000-7000-8000-000000000010',
  title: 'Review 3 staff notices',
  status: 'SENT',
  source: 'TAB',
  clientId: null,
  engagementId: null,
  senderUserId: '0199b6a0-0000-7000-8000-0000000000f1',
  internalNote: null,
  emailSubject: null,
  emailMessage: null,
  routing: 'SEQUENTIAL',
  expiryDays: 30,
  reminders: { firstAfterDays: 3, everyDays: 3, max: 2 },
  expiryWarningDays: 3,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  lastActivityAt: new Date('2026-12-01T10:00:00Z'),
  sentAt: new Date('2026-12-01T10:00:00Z'),
  expiresAt: new Date('2026-12-31T10:00:00Z'),
  completedAt: null,
  originalSha256: null,
  finalSha256: null,
  certificateSha256: null,
  finalDocumentId: null,
  certificateDocumentId: null,
  expiredAt: null,
  voidedAt: null,
  voidReason: null,
  voidedByUserId: null,
  replacesRequestId: null,
  replacedByRequestId: null,
  expiryWarnedAt: null,
  template: null,
};

class Recorder implements NotifyService {
  readonly sent: NotifyMessage[] = [];
  fail = false;
  async send(message: NotifyMessage): Promise<void> {
    if (this.fail) throw new Error('fake send failed');
    this.sent.push(structuredClone(message));
  }
}

function service(active = true, email: string | null = 'sender@example.test') {
  const notify = new Recorder();
  const directory = {
    member: async () => ({
      userId: request.senderUserId,
      name: 'Fake Sender',
      email,
      active,
      role: 'OWNER',
    }),
  } as unknown as EsignDirectory;
  const svc = new EsignStaffUpdateService(directory, notify, {
    APP_BASE_URL: 'https://app.example.test',
  });
  return { svc, notify };
}

describe('Firm Sign staff status notices', () => {
  it('sends SENT, VIEWED and SIGNED with the request link and signer details', async () => {
    const { svc, notify } = service();
    await svc.sent('firm-a', request);
    await svc.viewed('firm-a', request, 'Fake Signer');
    await svc.signed('firm-a', request, 'Fake Signer', ['Fake Second']);
    expect(notify.sent).toHaveLength(3);
    expect(notify.sent.map((m) => (m.data as { event: string }).event)).toEqual([
      'SENT',
      'VIEWED',
      'SIGNED',
    ]);
    expect(notify.sent.every((m) => m.template === 'esign.staff-update')).toBe(true);
    expect(notify.sent.every((m) => m.to === 'sender@example.test')).toBe(true);
    const viewed = notify.sent[1]!.data as { signerName: string; link: string };
    expect(viewed.signerName).toBe('Fake Signer');
    expect(viewed.link).toBe('https://app.example.test/firm-sign/requests/' + request.id);
    const signed = notify.sent[2]!.data as { waitingOn: string[] };
    expect(signed.waitingOn).toEqual(['Fake Second']);
  });

  it('does not email an inactive sender or one without a work email', async () => {
    for (const [active, email] of [
      [false, 'sender@example.test'],
      [true, null],
    ] as const) {
      const { svc, notify } = service(active, email);
      await svc.sent('firm-a', request);
      expect(notify.sent).toHaveLength(0);
    }
  });

  it('does not fail the caller when delivery fails', async () => {
    const { svc, notify } = service();
    notify.fail = true;
    await expect(svc.viewed('firm-a', request, 'Fake Signer')).resolves.toBeUndefined();
  });
});
