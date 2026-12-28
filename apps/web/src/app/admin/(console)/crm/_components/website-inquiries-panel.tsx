'use client';

import type { WebsiteInquiry, WebsiteInquiryKind, WebsiteInquiryStatus } from '@firmivra/types';
import { Badge, Button, Card, Modal, Select, Table, type Column } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';

/** What each form is called in Super Admin; a support request is a contact inquiry "Support: …". */
export const INQUIRY_KIND_LABELS: Record<WebsiteInquiryKind, string> = {
  FAQ_QUESTION: 'FAQ question',
  CONTACT: 'Contact inquiry',
  CALLBACK: 'Callback request',
  INTEGRATION_REQUEST: 'Integration request',
};

const STATUS_LABELS: Record<WebsiteInquiryStatus, string> = { NEW: 'New', HANDLED: 'Handled' };

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * FIR-70 H08, H11, H12, H13: what visitors sent from the public website (GET
 * /admin/website-inquiries), newest first, with Mark handled and Reopen. With `kind`, one form
 * only (Integrations > Requests shows the integration requests).
 */
export function WebsiteInquiriesTable({ kind }: { kind?: WebsiteInquiryKind }) {
  const [kindFilter, setKindFilter] = useState<WebsiteInquiryKind | ''>('');
  const [status, setStatus] = useState<WebsiteInquiryStatus | ''>('NEW');
  const [viewing, setViewing] = useState<WebsiteInquiry | null>(null);
  const shownKind = kind ?? (kindFilter || undefined);
  const query = useApiQuery(['admin-website-inquiries', shownKind ?? 'all', status || 'all'], () =>
    api.adminWebsiteInquiries.list({ kind: shownKind, status: status || undefined }),
  );
  const update = useApiMutation(
    (input: { id: string; status: WebsiteInquiryStatus }) =>
      api.adminWebsiteInquiries.update(input.id, { status: input.status }),
    { invalidate: ['admin-website-inquiries'], onSuccess: () => setViewing(null) },
  );

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;

  const toggle = (row: WebsiteInquiry) => (
    <Button
      variant="secondary"
      className="text-xs whitespace-nowrap"
      disabled={update.isPending}
      onClick={() =>
        update.mutate({ id: row.id, status: row.status === 'NEW' ? 'HANDLED' : 'NEW' })
      }
    >
      {row.status === 'NEW' ? 'Mark handled' : 'Reopen'}
      <span className="sr-only"> for {row.name}</span>
    </Button>
  );

  const columns: Column<WebsiteInquiry>[] = [
    {
      id: 'received',
      label: 'Received',
      cell: (r) => (
        <span className="text-sm whitespace-nowrap text-heading">{when(r.createdAt)}</span>
      ),
    },
    {
      id: 'from',
      label: 'From',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-heading">{r.name}</span>
          {r.email ? <span className="text-xs text-muted">{r.email}</span> : null}
          {r.phone ? <span className="text-xs text-muted">{r.phone}</span> : null}
          {r.firmName ? <span className="text-xs text-muted">{r.firmName}</span> : null}
        </span>
      ),
    },
    ...(kind
      ? []
      : [
          {
            id: 'form',
            label: 'Form',
            cell: (r: WebsiteInquiry) => (
              <span className="flex flex-col">
                <span className="text-sm font-medium text-heading">
                  {INQUIRY_KIND_LABELS[r.kind]}
                </span>
                {r.topic ? <span className="text-xs text-muted">{r.topic}</span> : null}
              </span>
            ),
          },
        ]),
    {
      id: 'message',
      label: kind === 'INTEGRATION_REQUEST' ? 'Product and connection' : 'Message',
      cell: (r) => (
        <span className="flex max-w-md flex-col">
          {r.productName ? (
            <span className="text-sm font-semibold text-heading">{r.productName}</span>
          ) : null}
          <span className="line-clamp-2 text-sm text-text">
            {r.message ?? (r.kind === 'CALLBACK' ? 'Asks for a call.' : '—')}
          </span>
        </span>
      ),
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <Badge tone={r.status === 'NEW' ? 'warning' : 'success'}>{STATUS_LABELS[r.status]}</Badge>
      ),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className="text-xs whitespace-nowrap"
            onClick={() => setViewing(r)}
          >
            View
            <span className="sr-only">
              {' '}
              {r.name}’s {INQUIRY_KIND_LABELS[r.kind].toLowerCase()}
            </span>
          </Button>
          {toggle(r)}
        </div>
      ),
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        {kind ? null : (
          <div className="w-56">
            <Select
              label="Form"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as WebsiteInquiryKind | '')}
              options={[
                { value: '', label: 'All forms' },
                ...(Object.keys(INQUIRY_KIND_LABELS) as WebsiteInquiryKind[]).map((value) => ({
                  value,
                  label: INQUIRY_KIND_LABELS[value],
                })),
              ]}
            />
          </div>
        )}
        <div className="w-44">
          <Select
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as WebsiteInquiryStatus | '')}
            options={[
              { value: 'NEW', label: 'New' },
              { value: 'HANDLED', label: 'Handled' },
              { value: '', label: 'All statuses' },
            ]}
          />
        </div>
        <p className="pb-2 text-sm text-muted" aria-live="polite">
          {query.isPending ? '' : `${total} ${total === 1 ? 'inquiry' : 'inquiries'}`}
          {total > items.length ? ` · newest ${items.length} shown` : ''}
        </p>
      </div>

      {update.isError ? (
        <p role="alert" className="text-sm font-medium text-danger">
          The status could not be changed. Please try again.
        </p>
      ) : null}

      {query.isError ? (
        <Card className="p-8 text-center">
          <p className="text-danger">Website inquiries could not be loaded.</p>
          <Button variant="secondary" className="mt-3" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </Card>
      ) : (
        <Table
          caption={
            kind ? `Website ${INQUIRY_KIND_LABELS[kind].toLowerCase()}s` : 'Website inquiries'
          }
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          loading={query.isPending}
          emptyTitle={status === 'NEW' ? 'Nothing new' : 'No inquiries'}
          emptyText="What visitors send from the website’s forms appears here."
        />
      )}

      {viewing ? (
        <Modal
          open
          title={INQUIRY_KIND_LABELS[viewing.kind]}
          subtitle={`Received ${when(viewing.createdAt)}`}
          onClose={() => setViewing(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setViewing(null)}>
                Close
              </Button>
              {toggle(viewing)}
            </>
          }
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <Item term="Name" value={viewing.name} />
            <Item term="Status" value={STATUS_LABELS[viewing.status]} />
            <Item term="Email" value={viewing.email} />
            <Item term="Phone" value={viewing.phone} />
            <Item
              term={viewing.kind === 'INTEGRATION_REQUEST' ? 'Business' : 'Firm'}
              value={viewing.firmName}
            />
            <Item
              term={viewing.kind === 'CALLBACK' ? 'Preferred time' : 'Topic'}
              value={viewing.topic ?? (viewing.kind === 'CALLBACK' ? 'No preference' : null)}
            />
            {viewing.kind === 'INTEGRATION_REQUEST' ? (
              <>
                <Item term="Product or platform" value={viewing.productName} />
                <Item
                  term="Firmivra account email"
                  value={viewing.accountEmail ?? 'No Firmivra account yet'}
                />
                <Item term="Product website" value={viewing.websiteUrl} />
              </>
            ) : null}
            <Item
              term={viewing.kind === 'INTEGRATION_REQUEST' ? 'Details' : 'Message'}
              value={viewing.message}
              wide
            />
          </dl>
        </Modal>
      ) : null}
    </div>
  );
}

function Item({
  term,
  value,
  wide = false,
}: {
  term: string;
  value: string | null;
  wide?: boolean;
}) {
  if (!value) return null;
  return (
    <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <dt className="text-xs font-bold text-muted">{term}</dt>
      <dd className="mt-1 whitespace-pre-line wrap-anywhere text-heading">{value}</dd>
    </div>
  );
}

/** Leads & CRM > Website Inquiries. */
export function WebsiteInquiriesPanel() {
  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="crm-website-inquiries-panel">
      <div>
        <h2 className="text-xl font-semibold text-heading">Website Inquiries</h2>
        <p className="text-sm text-muted">
          Questions, contact and support inquiries, callback requests and integration requests sent
          from the public website. Mark each one handled when the team has replied.
        </p>
      </div>
      <WebsiteInquiriesTable />
    </div>
  );
}
