import type { Metadata } from 'next';
import { LegalDocument } from '../_components/legal-document';
import { REFUND_POLICY } from '../_components/refund-policy';

export const metadata: Metadata = { title: 'Refund Policy' };

export default function RefundPolicyPage() {
  return <LegalDocument doc={REFUND_POLICY} page="refund" />;
}
