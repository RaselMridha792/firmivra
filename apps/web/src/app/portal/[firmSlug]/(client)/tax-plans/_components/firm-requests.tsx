'use client';

import type { MyTaxPlanFirmRequest } from '@firmivra/types';
import { Badge, Button, Card, Modal, Select, Textarea } from '@firmivra/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { dayText } from './tax-plans-screen';

const KIND = { INFORMATION: 'Information', DOCUMENT: 'Document' } as const;
const STATUS = { OPEN: 'Waiting for your answer', ANSWERED: 'Answered', CLOSED: 'Closed' } as const;

/**
 * Tax Planning Review 3 R12: what the firm asked of the client on their tax plans (information or
 * a document), and the client's answer. A plan the firm has not sent yet shows only its year. The
 * answer goes to the plan's staff, who take the plan up again.
 */
export function FirmRequests({
  items,
  slug,
  queryKey,
  showPlan,
  onAnswered,
}: {
  items: MyTaxPlanFirmRequest[];
  slug: string;
  /** The queries to read again after an answer. */
  queryKey: string[];
  /** The list of every plan names the plan of each request. */
  showPlan: boolean;
  onAnswered?: () => void;
}) {
  const [answering, setAnswering] = useState<MyTaxPlanFirmRequest | null>(null);
  if (items.length === 0) return null;
  return (
    <Card title="Requested by your firm">
      <ul className="flex flex-col" aria-label="Requested by your firm" data-testid="firm-requests">
        {items.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t border-divider py-3 first:border-t-0"
            data-testid="firm-request"
          >
            <div className="w-full min-w-0 sm:w-auto sm:flex-1">
              <p className="text-sm font-semibold text-heading">
                {KIND[r.kind]} · Asked {dayText(r.createdAt)}
                {showPlan ? (
                  <>
                    {' · '}
                    {r.planId && r.planName ? (
                      <Link
                        href={`/${slug}/tax-plans/${r.planId}`}
                        className="text-link hover:underline"
                      >
                        {r.planName}
                      </Link>
                    ) : (
                      `Your ${r.planYear} tax plan`
                    )}
                  </>
                ) : null}
              </p>
              <p className="text-sm break-words whitespace-pre-wrap text-text">{r.body}</p>
              {r.response ? (
                <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted">
                  Your answer{r.answeredAt ? ` (${dayText(r.answeredAt)})` : ''}: {r.response}
                  {r.documentId ? ' · with a document' : ''}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={r.status === 'OPEN' ? 'warning' : 'neutral'}>{STATUS[r.status]}</Badge>
              {r.canAnswer ? (
                <Button variant="secondary" onClick={() => setAnswering(r)}>
                  Answer
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {answering ? (
        <AnswerDialog
          request={answering}
          slug={slug}
          queryKey={queryKey}
          onClose={() => setAnswering(null)}
          onDone={() => {
            setAnswering(null);
            onAnswered?.();
          }}
        />
      ) : null}
    </Card>
  );
}

function AnswerDialog({
  request: r,
  slug,
  queryKey,
  onClose,
  onDone,
}: {
  request: MyTaxPlanFirmRequest;
  slug: string;
  queryKey: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const wantsDocument = r.kind === 'DOCUMENT';
  const [response, setResponse] = useState('');
  const [documentId, setDocumentId] = useState('');
  const send = useApiMutation(
    () =>
      api
        .myTaxPlans(slug)
        .answer(r.onPlanId, r.id, { response, ...(documentId ? { documentId } : {}) }),
    { invalidate: queryKey },
  );
  return (
    <Modal
      open
      title="Answer Your Firm"
      subtitle={r.body}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={send.isPending || !response.trim()}
            onClick={() => send.mutate(undefined, { onSuccess: onDone })}
          >
            {send.isPending ? 'Sending…' : 'Send Answer'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="answer-firm-request">
        <Textarea
          label="Your answer"
          hint={
            wantsDocument
              ? 'Say which document you are giving, or where the firm can find it.'
              : 'Give the firm the information it asked for.'
          }
          rows={5}
          maxLength={4000}
          value={response}
          onChange={(e) => setResponse(e.target.value)}
        />
        {wantsDocument ? (
          <DocumentChoice slug={slug} value={documentId} onChange={setDocumentId} />
        ) : null}
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** The client's own uploads, to give one with the answer to a document request. */
function DocumentChoice({
  slug,
  value,
  onChange,
}: {
  slug: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const documents = useApiQuery(['my-documents', slug, 'tax-plan-answer'], () =>
    api.myDocuments(slug).list({ source: 'MINE', limit: 100 }),
  );
  const files = documents.data?.items ?? [];
  return (
    <>
      <Select
        label="Document (optional)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        options={[
          { value: '', label: files.length ? 'No document' : 'No uploaded documents yet' },
          ...files.map((d) => ({ value: d.id, label: d.fileName })),
        ]}
      />
      <p className="text-xs text-muted">
        Not uploaded yet?{' '}
        <Link href={`/${slug}/documents`} className="text-link hover:underline">
          Upload it in Documents
        </Link>{' '}
        first, then choose it here.
      </p>
    </>
  );
}
