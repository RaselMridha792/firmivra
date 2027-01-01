import { describe, expect, it } from 'vitest';
import { filedFiles, filedPath } from './filed-to';

const client = { id: '0199b6a8-0000-7000-8000-000000000001', displayName: 'Sample Client LLC' };
const engagement = { id: '0199b6a8-0000-7000-8000-000000000002', title: '2025 Tax Return' };
const final = '0199b6a8-0000-7000-8000-000000000003';
const cert = '0199b6a8-0000-7000-8000-000000000004';

type Arg = Parameters<typeof filedFiles>[0];
const req = (over: Partial<Record<keyof Arg, unknown>>) =>
  ({
    status: 'COMPLETED',
    client,
    engagement,
    finalDocumentId: final,
    certificateDocumentId: cert,
    ...over,
  }) as Arg;

describe('FS-R32 where the signed copy is filed', () => {
  it('names the client, Documents, the service and the signed category', () => {
    expect(filedPath(req({}))).toBe(
      'Sample Client LLC › Documents › 2025 Tax Return › Signed Documents',
    );
  });

  it('has no path before a client and a service are chosen', () => {
    expect(filedPath(req({ client: null }))).toBeNull();
    expect(filedPath(req({ engagement: null }))).toBeNull();
  });

  it('links the signed PDF and certificate only once completed and filed', () => {
    expect(filedFiles(req({})).map((f) => [f.id, f.testId])).toEqual([
      [final, 'filed-final'],
      [cert, 'filed-certificate'],
    ]);
    expect(filedFiles(req({ status: 'PARTIALLY_SIGNED' }))).toEqual([]);
    expect(filedFiles(req({ finalDocumentId: null, certificateDocumentId: null }))).toEqual([]);
  });
});
