import { STARTER_TEMPLATES } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { isDocumentMessage } from '../app/firm/(workspace)/clients/[id]/documents/_components/document-message-fit';

// Templates M06: the client's Message About Documents suggests the Email starters about
// documents, and not Firm Sign's signature request.
describe('isDocumentMessage', () => {
  it('suggests the document follow-ups among the Email starters', () => {
    const emails = STARTER_TEMPLATES.filter((s) => s.kind === 'EMAIL').map((s) => s.name);
    expect(emails.filter(isDocumentMessage).sort()).toEqual([
      'Document Received Confirmation',
      'Missing Documents Follow-Up',
      'Tax Documents Still Needed',
    ]);
    expect(isDocumentMessage('Document Signature Request')).toBe(false);
  });
});
