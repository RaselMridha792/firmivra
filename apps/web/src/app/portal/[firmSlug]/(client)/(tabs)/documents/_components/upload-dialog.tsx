'use client';

import { DOCUMENT_ERRORS, megabytes, UPLOAD_LIMITS, type UploadTargets } from '@firmivra/types';
import { Button, Modal, Select } from '@firmivra/ui';
import {
  BriefcaseBusiness,
  ChevronRight,
  FileUser,
  type LucideIcon,
  TrendingUp,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { type FormEvent, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { documentMaxBytes } from '../../../../../../../lib/document-limit';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { uploadFile } from '../../../../../../../lib/upload';
import { usePortal } from '../../../../layout';
import lvpLogo from '../../../_components/lvp-logo.png';
import { kindOfService, reasonTargets, type UploadKind } from './upload-reasons';

type Kind = UploadKind;
/** What a request's "Upload" button opens the form with. */
export interface Preset {
  serviceId: string;
  requestId: string;
  /**
   * Client Portal Review 3 R07: the request the file answers, named in the form from the request
   * itself. Upload targets list only some requests (open ones), so a dropdown could fall back to
   * "No request" (the lead's Dec 13 review); a request's own Upload never asks again.
   */
  request: { title: string; serviceTitle: string; taxYear: number | null };
  /** R07: Replace file on a request the firm hasn't reviewed yet (SUBMITTED). */
  replacing?: boolean;
}

const ACCEPT = Object.entries(UPLOAD_LIMITS.types)
  .flatMap(([type, endings]) => [type, ...endings])
  .join(',');

/**
 * The Upload Documents pop-up (docs/mockups/client-portal/Upload docs popup.png): the reason
 * first (an open tax or business service; none is the STOP card), then the file. The file
 * shows as "Checking…" in the list until its scan is done.
 */
export function UploadDialog({
  slug,
  open,
  preset,
  portalTabId,
  onClose,
  onUploaded,
}: {
  slug: string;
  open: boolean;
  preset?: Preset;
  /** CP-5d: an upload through one of the firm's custom document tabs; the file keeps the tab. */
  portalTabId?: string;
  onClose: () => void;
  onUploaded: (fileName: string) => void;
}) {
  const targets = useApiQuery(['my-upload-targets', slug], () =>
    api.myDocuments(slug).uploadTargets(),
  );
  const [kind, setKind] = useState<Kind | null>(null);
  const kindOf = (t: UploadTargets): Kind | null => {
    if (!preset) return kind;
    // A request's Upload skips the reason: its one service comes from the request (requestTarget).
    return kindOfService(t, preset.serviceId);
  };
  const close = () => {
    setKind(null);
    onClose();
  };
  const customTitleVisible = !preset && kind === null;
  return (
    <div
      className={`[&>dialog]:w-11/12 [&>dialog]:p-8 md:[&>dialog]:w-3/4 md:[&>dialog]:max-w-4xl ${customTitleVisible ? '[&>dialog>div:first-child]:mb-0 [&>dialog>div:first-child]:justify-end [&>dialog>div:first-child>h2]:sr-only [&>dialog>div:first-child>button]:text-firm-text' : ''}`}
    >
      <Modal open={open} title="Upload Documents" onClose={close}>
        <div className="grid grid-cols-1 gap-4">
          <PageState query={targets}>
            {(t) => {
              const chosen = kindOf(t);
              return chosen ? (
                <UploadForm
                  key={`${chosen}-${preset?.requestId ?? ''}`}
                  slug={slug}
                  targets={preset ? requestTarget(t, preset) : reasonTargets(t)[chosen]}
                  taxReturns={!preset && chosen === 'tax' ? (t.taxReturns ?? []) : []}
                  maxBytes={documentMaxBytes(t.maxFileSizeMb)}
                  preset={preset}
                  portalTabId={portalTabId}
                  onBack={preset ? close : () => setKind(null)}
                  onUploaded={(name) => {
                    close();
                    onUploaded(name);
                  }}
                />
              ) : (
                <Reasons targets={t} onPick={setKind} onClose={close} />
              );
            }}
          </PageState>
        </div>
      </Modal>
    </div>
  );
}

/** The one service a request's file goes to: as listed when it is, else named from the request. */
function requestTarget(t: UploadTargets, preset: Preset): UploadTargets['tax'] {
  const listed = [...t.tax, ...t.business].find((s) => s.serviceId === preset.serviceId);
  return [
    {
      serviceId: preset.serviceId,
      title: listed?.title ?? preset.request.serviceTitle,
      taxYear: listed?.taxYear ?? preset.request.taxYear,
      openRequests: [],
    },
  ];
}

function Reasons({
  targets,
  onPick,
  onClose,
}: {
  targets: UploadTargets;
  onPick: (kind: Kind) => void;
  onClose: () => void;
}) {
  const { business, branding } = usePortal();
  const lists = reasonTargets(targets);
  const reasons: [Kind, LucideIcon, string, string][] = [
    [
      'tax',
      FileUser,
      'Upload more tax documents for my tax preparer',
      `I am currently working with ${business.name} for an individual tax return or tax related service.`,
    ],
    [
      'business',
      BriefcaseBusiness,
      'Upload more documents for my business services',
      `I am currently working with ${business.name} for a business service (e.g., bookkeeping, payroll, business formation, etc.).`,
    ],
    // BA-04: offered only to a client with an open Business Development (advisory) service.
    ...(lists.advisory.length
      ? [
          [
            'advisory',
            TrendingUp,
            'Upload documents for my Business Development services',
            `I am currently working with ${business.name} on business advisory (e.g., a business plan, financial statements, funding, branding, banking or licenses).`,
          ] as [Kind, LucideIcon, string, string],
        ]
      : []),
  ];
  return (
    <div className="grid gap-4">
      <header className="grid gap-1">
        {branding.logoUrl ? (
          <Image
            unoptimized
            src={branding.logoUrl}
            alt={business.name}
            width={192}
            height={64}
            className="mb-2 h-12 w-auto object-contain object-left"
          />
        ) : business.slug === 'lvp' ? (
          <Image
            src={lvpLogo}
            alt={business.name}
            sizes="192px"
            className="mb-2 h-12 w-auto object-contain object-left"
          />
        ) : (
          <p className="mb-2 font-display text-2xl font-bold text-firm-text">{business.name}</p>
        )}
        <h1 className="font-display text-4xl leading-tight font-bold text-firm-text md:text-5xl">
          Upload <span className="text-firm-text">Documents</span>
        </h1>
        <p className="text-lg text-text">Please select the reason for your document upload.</p>
      </header>
      {reasons.map(([kind, Icon, title, text]) => (
        <button
          key={kind}
          type="button"
          disabled={lists[kind].length === 0}
          onClick={() => onPick(kind)}
          className="flex items-center gap-4 rounded-card border border-folder-border bg-folder-surface p-4 text-left hover:bg-folder-hover disabled:cursor-not-allowed disabled:opacity-60 md:p-5"
        >
          <Icon
            aria-hidden
            className="size-14 shrink-0 rounded-full bg-surface p-4 text-firm-text md:size-16"
          />
          <span className="flex-1">
            <span className="block font-display text-lg font-bold text-heading md:text-xl">
              {title}
            </span>
            <span className="block text-base text-text">
              {lists[kind].length === 0 ? 'You have no open service of this kind.' : text}
            </span>
          </span>
          <ChevronRight aria-hidden className="size-7 shrink-0 text-firm-text" />
        </button>
      ))}
      <div role="note" className="flex gap-4 rounded-card border border-danger bg-danger-soft p-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-full bg-danger text-on-action md:size-16">
          <X aria-hidden className="size-9" />
        </span>
        <div className="text-sm text-text">
          <p className="font-display text-lg font-bold text-heading md:text-xl">
            I don&apos;t have an open service with {business.name}
          </p>
          <p className="font-bold text-danger">STOP.</p>
          <p>
            <span aria-hidden className="font-bold text-firm-text">
              •{' '}
            </span>
            You cannot upload documents just for safekeeping to this portal.
          </p>
          <p>
            This document upload tab is only to upload documents so that we can provide services.
          </p>
        </div>
      </div>
      <Button
        variant="secondary"
        onClick={onClose}
        className="mx-auto w-2/3 bg-subtle! font-semibold"
      >
        Cancel
      </Button>
    </div>
  );
}

function UploadForm({
  slug,
  targets,
  taxReturns,
  maxBytes,
  preset,
  portalTabId,
  onBack,
  onUploaded,
}: {
  slug: string;
  targets: UploadTargets['tax'];
  /** Client Portal Review 3 R09: the client's own returns a tax upload may name. */
  taxReturns: NonNullable<UploadTargets['taxReturns']>;
  /** DOCUMENTS-LIMIT-01: the firm's own limit, not the platform's 100 MB. */
  maxBytes: number;
  preset?: Preset;
  portalTabId?: string;
  onBack: () => void;
  onUploaded: (fileName: string) => void;
}) {
  const [serviceId, setServiceId] = useState(preset?.serviceId ?? targets[0]?.serviceId ?? '');
  const [requestId, setRequestId] = useState(preset?.requestId ?? '');
  const [categoryId, setCategoryId] = useState('');
  const [taxReturnId, setTaxReturnId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState(0);
  const categories = useApiQuery(['my-document-categories', slug], () =>
    api.myDocuments(slug).categories(),
  );
  const service = targets.find((t) => t.serviceId === serviceId);
  const taxReturn = taxReturns.find((r) => r.id === taxReturnId);
  const upload = useApiMutation(
    (picked: File) =>
      uploadFile(picked, {
        start: (facts) =>
          api.myDocuments(slug).createUpload({
            serviceId,
            requestId: requestId || null,
            categoryId: categoryId || null,
            // R09: the file keeps the return the client picked, and takes its year.
            taxYear: taxReturn?.taxYear ?? service?.taxYear ?? null,
            ...(taxReturn ? { taxReturnId: taxReturn.id } : {}),
            ...(portalTabId ? { portalTabId } : {}),
            ...facts,
          }),
        finish: (uploadToken) => api.myDocuments(slug).confirmUpload({ uploadToken }),
        maxBytes,
        onProgress: setPercent,
      }),
    { invalidate: ['my-documents', slug] },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (file) upload.mutate(file, { onSuccess: (doc) => onUploaded(doc.fileName) });
  };
  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-4" data-testid="upload-form">
      <fieldset className="contents" disabled={upload.isPending}>
        {preset ? (
          <p
            className="text-sm text-text"
            data-testid={preset.replacing ? 'upload-replacing' : 'upload-for-request'}
          >
            <span className="font-medium">
              {preset.replacing ? 'Replacing your file for: ' : 'For your document request: '}
            </span>
            <span className="wrap-anywhere">
              {preset.request.title} ({preset.request.serviceTitle})
            </span>
            {preset.replacing ? (
              <span className="block text-xs text-muted">
                Your earlier file is kept. Your firm reviews the new one.
              </span>
            ) : null}
          </p>
        ) : (
          <>
            <Select
              label="Service"
              value={serviceId}
              onChange={(e) => {
                setServiceId(e.target.value);
                setRequestId('');
              }}
              options={targets.map((t) => ({ value: t.serviceId, label: t.title }))}
            />
            {service && service.openRequests.length > 0 ? (
              <Select
                label="For a document request (optional)"
                value={requestId}
                onChange={(e) => setRequestId(e.target.value)}
                options={[
                  { value: '', label: 'No request' },
                  ...service.openRequests.map((r) => ({ value: r.id, label: r.title })),
                ]}
              />
            ) : null}
            {taxReturns.length > 0 ? (
              <Select
                label="For a tax return (optional)"
                value={taxReturnId}
                onChange={(e) => setTaxReturnId(e.target.value)}
                options={[
                  { value: '', label: 'Not for one return' },
                  ...taxReturns.map((r) => ({ value: r.id, label: r.label })),
                ]}
              />
            ) : null}
          </>
        )}
        <Select
          label="Category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          options={[
            { value: '', label: 'Choose a category (optional)' },
            ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <label className="grid grid-cols-1 gap-1 text-sm font-medium text-text">
          File
          <input
            type="file"
            accept={ACCEPT}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="w-full min-w-0 rounded-control border border-border p-2 text-base"
          />
          <span className="text-xs font-normal text-muted">
            {UPLOAD_LIMITS.typeNames}, up to {megabytes(maxBytes)}.
          </span>
        </label>
        {upload.isPending ? (
          <progress max={100} value={percent} aria-label="Upload progress" className="w-full" />
        ) : null}
        {upload.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(upload.error, DOCUMENT_ERRORS)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={!file || !serviceId}
            className="bg-firm-button! hover:bg-firm-button-hover!"
          >
            {upload.isPending ? 'Uploading…' : 'Upload'}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
