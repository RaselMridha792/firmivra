'use client';

import { Button, Card, Input } from '@firmivra/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Review 3 (Review & Publish Reports): make an editable draft from the provider's result, approve
 * it, then publish it to the client's portal. In mock mode the publish is a toast and the portal
 * link opens the client's documents, where the firm's files are shown.
 */
export function ReportPublishDraft({ clientId }: { clientId: string }) {
  const router = useRouter();
  const [title, setTitle] = useState('Payroll register — draft');
  const [stage, setStage] = useState<'DRAFT' | 'APPROVED' | 'PUBLISHED'>('DRAFT');
  return (
    <Card className="flex flex-col gap-3" data-testid="report-publish-draft">
      <h2 className="font-display text-lg font-bold text-heading">Review & Publish a Report</h2>
      <Input
        label="Draft title (from the provider's result)"
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        disabled={stage !== 'DRAFT'}
      />
      <p className="text-xs text-muted">
        Stage: <strong>{stage.toLowerCase()}</strong>. Approve the draft before publishing it to the
        client portal.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          data-testid="report-approve"
          disabled={stage !== 'DRAFT' || !title.trim()}
          onClick={() => setStage('APPROVED')}
        >
          Approve draft
        </Button>
        <Button
          data-testid="report-publish"
          disabled={stage !== 'APPROVED'}
          onClick={() => {
            setStage('PUBLISHED');
            router.push(`/payroll/clients/${clientId}?tab=reports`);
          }}
        >
          Publish to client portal
        </Button>
      </div>
    </Card>
  );
}
