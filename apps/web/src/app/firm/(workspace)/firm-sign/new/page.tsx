import type { Metadata } from 'next';
import { STEP_IDS } from '../requests/[id]/prepare/_components/steps';
import { NewRequest } from './_components/new-request';
import { START_WAYS } from './_components/start-ways';

export const metadata: Metadata = { title: 'New signature request' };

export default async function NewSignatureRequestPage({
  searchParams,
}: {
  searchParams: Promise<{
    clientId?: string;
    templateId?: string;
    /** Templates M09: the approved Engagement Agreement the request is made from. */
    agreement?: string;
    documentId?: string;
    engagementId?: string;
    taxReturnId?: string;
    authorizationId?: string;
    step?: string;
    // FS-R33 / FS-D02: which way to start (the dashboard's Upload Document, Upload a Template).
    start?: string;
  }>;
}) {
  // Send for Signature on a client record opens this page with the client chosen, Use template
  // with the template chosen.
  // A tax return's Signatures (Review 2, TX-F03) also names its service (the engagement).
  // F03db: and the return's signature line, which the new request is linked to.
  // FS-R36: a template's Edit content and publish version also names the wizard step to open.
  const {
    clientId,
    templateId,
    agreement,
    documentId,
    engagementId,
    taxReturnId,
    authorizationId,
    step,
    start,
  } = await searchParams;
  return (
    <NewRequest
      clientId={typeof clientId === 'string' ? clientId : undefined}
      templateId={typeof templateId === 'string' ? templateId : undefined}
      agreementId={typeof agreement === 'string' ? agreement : undefined}
      documentId={typeof documentId === 'string' ? documentId : undefined}
      engagementId={typeof engagementId === 'string' ? engagementId : undefined}
      taxReturnId={typeof taxReturnId === 'string' ? taxReturnId : undefined}
      authorizationId={typeof authorizationId === 'string' ? authorizationId : undefined}
      step={STEP_IDS.find((s) => s === step)}
      start={START_WAYS.find((s) => s === start)}
    />
  );
}
