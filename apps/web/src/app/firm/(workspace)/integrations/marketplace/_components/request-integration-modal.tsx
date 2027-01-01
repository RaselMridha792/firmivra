'use client';

import { CreateIntegrationRequest } from '@firmivra/types';
import { Badge, Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useFirm } from '../../../../../../components/firm-context';
import { useMe } from '../../../../../../components/signed-in';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import Link from 'next/link';
import {
  REQUEST_STATUS_LABELS,
  requestDay,
  requestReference,
} from '../../_components/requests-shared';
import { categoryOptions } from './marketplace-shared';

const BLANK: CreateIntegrationRequest = {
  providerName: '',
  websiteUrl: '',
  category: null,
  connectTo: '',
  businessReason: '',
};

/** Integrations Review 3 (R03): the draft kept by Save as Draft, for this firm and member only. */
function readSaved(key: string): CreateIntegrationRequest | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = CreateIntegrationRequest.partial().safeParse(JSON.parse(raw));
    return parsed.success ? { ...BLANK, ...parsed.data } : null;
  } catch {
    return null;
  }
}

export function RequestIntegrationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { firm } = useFirm();
  const { me } = useMe();
  const draftKey = `integration-request-draft:${firm.id}:${me.user.id}`;
  // Read once when the page mounts; Save as Draft and a submitted request change it.
  const [saved, setSaved] = useState<CreateIntegrationRequest | null>(() => readSaved(draftKey));
  const form = useForm<
    CreateIntegrationRequest,
    unknown,
    ReturnType<typeof CreateIntegrationRequest.parse>
  >({
    resolver: zodResolver(CreateIntegrationRequest),
    defaultValues: BLANK,
  });
  const create = useApiMutation(
    (body: CreateIntegrationRequest) => api.integrations.request(body),
    { invalidate: ['integration-requests'] },
  );
  // Integrations Review 3 (R03): Cancel, the close button and Escape keep nothing unsaved and no
  // earlier errors: the form goes back to the saved draft, or blank. Only Save as Draft keeps
  // entries, labelled Draft when the modal opens again.
  useEffect(() => {
    if (open) form.reset(saved ?? BLANK);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time it opens
  }, [open]);
  function close() {
    form.reset(create.isSuccess ? BLANK : (saved ?? BLANK));
    create.reset();
    onClose();
  }
  function saveDraft() {
    const values = form.getValues();
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(values));
    } catch {
      /* Not kept beyond this page. */
    }
    setSaved(values);
    form.clearErrors();
    onClose();
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title="Request an integration"
      subtitle="Tell us which tool you need and how it should work with your firm."
    >
      {create.isSuccess ? (
        <div role="status" className="space-y-4">
          <h3 className="text-lg font-semibold text-success">Request submitted</h3>
          <p className="text-sm text-text">
            Your request for {create.data.providerName} has been saved for review.
          </p>
          {/* I-UA03: a reference to quote, the day it was sent and where it stands. */}
          <dl data-testid="request-receipt" className="grid gap-1 rounded-lg bg-subtle p-3 text-sm">
            <div className="flex gap-1">
              <dt className="font-semibold text-heading">Reference:</dt>
              <dd className="font-mono">{requestReference(create.data.id)}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="font-semibold text-heading">Sent:</dt>
              <dd>{requestDay(create.data.createdAt)}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="font-semibold text-heading">Status:</dt>
              <dd>{REQUEST_STATUS_LABELS[create.data.status]}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted">
            You can keep working while the team reviews your request, and follow it under My
            requests.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={close}>Done</Button>
            <Link
              href="/integrations/requests"
              onClick={close}
              className="inline-flex min-h-10 items-center rounded-control border border-border px-4 text-sm font-semibold text-heading hover:bg-accent-soft"
            >
              View my requests
            </Link>
          </div>
        </div>
      ) : (
        <form
          noValidate
          onSubmit={form.handleSubmit((body) =>
            create.mutate(body, {
              onSuccess: () => {
                try {
                  sessionStorage.removeItem(draftKey);
                } catch {
                  /* Nothing kept. */
                }
                setSaved(null);
              },
            }),
          )}
          className="space-y-4"
        >
          {saved ? (
            <p data-testid="request-draft-label" className="flex items-center gap-2 text-sm">
              <Badge tone="warning">Draft</Badge>
              <span className="text-muted">Your saved draft. Submit it when it is ready.</span>
            </p>
          ) : null}
          <div className="rounded-lg bg-info-soft p-3 text-sm">
            <p className="font-semibold text-heading">Requested by</p>
            <p>
              {me.user.name} · {firm.name}
            </p>
          </div>
          <fieldset disabled={create.isPending} className="space-y-4">
            <Input
              label="Provider / software name"
              autoComplete="off"
              maxLength={100}
              required
              error={form.formState.errors.providerName?.message}
              {...form.register('providerName')}
            />
            <Input
              label="Website URL (optional)"
              type="url"
              placeholder="https://example.com"
              maxLength={300}
              error={form.formState.errors.websiteUrl?.message}
              {...form.register('websiteUrl')}
            />
            <Select
              label="Category"
              options={[{ value: '', label: 'Select a category (optional)' }, ...categoryOptions]}
              {...form.register('category', { setValueAs: (value: string) => value || null })}
              error={form.formState.errors.category?.message}
            />
            <Textarea
              label="What should it connect to?"
              required
              maxLength={1000}
              rows={3}
              error={form.formState.errors.connectTo?.message}
              {...form.register('connectTo')}
            />
            <Textarea
              label="Business reason / use case (optional)"
              maxLength={2000}
              rows={3}
              error={form.formState.errors.businessReason?.message}
              {...form.register('businessReason')}
            />
          </fieldset>
          {create.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(create.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button variant="outline" onClick={saveDraft} disabled={create.isPending}>
              Save as Draft
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Submitting...' : 'Submit request'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
