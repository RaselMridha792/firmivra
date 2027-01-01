'use client';

import { MY_ADVISORY_PLAN_STATE_LABELS, type MyAdvisoryPlan } from '@firmivra/types';
import { Badge, Button, Card, Modal, Textarea } from '@firmivra/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AdvisoryPlanContent } from '../../../../../../../components/advisory-plan-content';
import { LinkDownload, planPdfName } from '../../../../../../../components/link-download';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { useSupportRecord } from '../../../_components/support-record';
import { PLAN_STATE_TONE, dayText } from './advisory-parts';

/**
 * BA-CP (Client Portal Review One): /{slug}/services/advisory/plans/{id}, one business plan
 * read-only, exactly as the version the firm delivered: its summary and focus, goals, the
 * recommendations shown to the client and the services. Never figures or the firm's notes. B10:
 * a plan the firm sent for the client's approval is approved here, at exactly that version.
 */
export function AdvisoryPlanScreen() {
  const { firmSlug, planId } = useParams<{ firmSlug: string; planId: string }>();
  const key = ['my-advisory', firmSlug, 'plan', planId];
  const plan = useApiQuery(key, () => api.myAdvisory(firmSlug).plan(planId));
  useSupportRecord(plan.data ? `the business plan “${plan.data.name}”` : null);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <Link
        href={`/${firmSlug}/services/advisory`}
        className="text-sm font-medium text-link hover:underline"
      >
        ← Business Advisory
      </Link>
      <PageState query={plan}>{(p) => <PlanView plan={p} slug={firmSlug} />}</PageState>
    </div>
  );
}

function PlanView({ plan: p, slug }: { plan: MyAdvisoryPlan; slug: string }) {
  const [approving, setApproving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState('');
  // BP-10: an earlier version they approved stays theirs while a revision is with them.
  const earlier =
    p.approvedVersion && p.approvedVersion.version !== p.version ? p.approvedVersion : null;
  return (
    <>
      <header className="flex flex-wrap items-start gap-3" data-testid="advisory-plan-header">
        <div className="min-w-0 flex-1">
          <h1 data-testid="page-title" className="font-display text-3xl font-bold text-heading">
            {p.name}
          </h1>
          <p className="text-sm text-muted">
            {p.businessName ? `${p.businessName} · ` : ''}
            {p.planType ? `${p.planType} · ` : ''}
            {p.targetYear} · Version {p.version} · Delivered {dayText(p.deliveredAt)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={PLAN_STATE_TONE[p.state]}>{MY_ADVISORY_PLAN_STATE_LABELS[p.state]}</Badge>
          {/* BA-07: this version as a PDF, the same words as here. */}
          <LinkDownload
            label="Download PDF"
            name={`${p.name}, version ${p.version}, as a PDF`}
            fileName={planPdfName(p.name, p.version)}
            fetchLink={() => api.myAdvisory(slug).planPdf(p.id)}
          />
        </div>
      </header>
      {notice ? (
        <p
          role="status"
          data-testid="plan-notice"
          className="rounded-card bg-success-soft px-4 py-3 text-sm text-text"
        >
          {notice}
        </p>
      ) : null}
      {p.can.approve || p.approval || p.changeRequest || earlier ? (
        <Card title="Your approval">
          {p.changeRequest ? (
            <div className="text-sm text-text" data-testid="plan-change-request">
              <p>
                You asked for changes to version {p.version} on{' '}
                {dayText(p.changeRequest.requestedAt)}. Your firm will send you a new version.
              </p>
              <p className="mt-2 border-l-2 border-divider pl-3 whitespace-pre-wrap">
                {p.changeRequest.comment}
              </p>
            </div>
          ) : null}
          {earlier ? (
            <div
              className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm text-text"
              data-testid="plan-approved-earlier"
            >
              <p>
                You approved version {earlier.version} on {dayText(earlier.approvedAt)}. It stays
                your approved plan until you approve a new version.
              </p>
              <LinkDownload
                label={`Download Version ${earlier.version} (PDF)`}
                name={`${p.name}, version ${earlier.version}, which you approved, as a PDF`}
                fileName={planPdfName(p.name, earlier.version)}
                fetchLink={() => api.myAdvisory(slug).planPdf(p.id, { version: earlier.version })}
              />
            </div>
          ) : null}
          {p.approval && !earlier ? (
            <p className="text-sm text-text" data-testid="plan-approval">
              You approved version {p.approval.version} on {dayText(p.approval.approvedAt)}.
            </p>
          ) : null}
          {p.can.approve ? (
            <div className="flex flex-col items-start gap-3" data-testid="plan-approve">
              <p className="text-sm text-text">
                Your firm sent this plan for your approval. Read it below, then approve it; your
                firm finalizes it with your approval. If something should change, ask for it here:
                your firm answers with a new version.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setApproving(true)}>Approve Plan</Button>
                {p.can.requestChanges ? (
                  <Button variant="secondary" onClick={() => setAsking(true)}>
                    Request Changes
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <AdvisoryPlanContent plan={p} version={p.version} />
      {asking ? (
        <ChangesDialog
          plan={p}
          slug={slug}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            setNotice(`Your request on version ${p.version} was sent. Your firm has been told.`);
          }}
        />
      ) : null}
      {approving ? (
        <ApproveDialog
          plan={p}
          slug={slug}
          onClose={() => setApproving(false)}
          onDone={() => {
            setApproving(false);
            setNotice(`You approved version ${p.version}. Your firm has been told.`);
          }}
        />
      ) : null}
    </>
  );
}

/** BA-13: what should change, kept on exactly the version they read. */
function ChangesDialog({
  plan: p,
  slug,
  onClose,
  onDone,
}: {
  plan: MyAdvisoryPlan;
  slug: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [comment, setComment] = useState('');
  const [tried, setTried] = useState(false);
  const ask = useApiMutation(
    () => api.myAdvisory(slug).requestChanges(p.id, { version: p.version, comment }),
    { invalidate: ['my-advisory', slug] },
  );
  return (
    <Modal
      open
      title="Request Changes"
      subtitle={`${p.name}, version ${p.version}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={ask.isPending}
            onClick={() => {
              setTried(true);
              if (comment.trim()) ask.mutate(undefined, { onSuccess: onDone });
            }}
          >
            {ask.isPending ? 'Sending…' : 'Send Request'}
          </Button>
        </>
      }
    >
      <Textarea
        label="What should change? *"
        hint="Your firm reads this next to the version you have open."
        rows={5}
        maxLength={2000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        {...(tried && !comment.trim() ? { error: 'Say what should change.' } : {})}
      />
      {ask.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(ask.error)}
        </p>
      ) : null}
    </Modal>
  );
}

function ApproveDialog({
  plan: p,
  slug,
  onClose,
  onDone,
}: {
  plan: MyAdvisoryPlan;
  slug: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const approve = useApiMutation(
    () => api.myAdvisory(slug).approve(p.id, { version: p.version }),
    // The overview and this plan: both show where it stands.
    { invalidate: ['my-advisory', slug] },
  );
  return (
    <Modal
      open
      title="Approve Plan"
      subtitle={`${p.name}, version ${p.version}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={approve.isPending}
            onClick={() => approve.mutate(undefined, { onSuccess: onDone })}
          >
            {approve.isPending ? 'Approving…' : 'Approve'}
          </Button>
        </>
      }
    >
      <p className="text-sm text-text">
        You approve version {p.version} exactly as your firm sent it, dated today. Your firm then
        finalizes the plan.
      </p>
      {approve.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(approve.error)}
        </p>
      ) : null}
    </Modal>
  );
}
