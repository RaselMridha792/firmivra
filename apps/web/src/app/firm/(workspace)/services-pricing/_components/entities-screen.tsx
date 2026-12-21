'use client';

import type {
  BusinessEntity,
  BusinessEntityLogoUploadRequest,
  CreateBusinessEntityRequest,
} from '@firmivra/types';
import { LOGO_ERRORS } from '@firmivra/types';
import { Button, Input, Toast, Toggle } from '@firmivra/ui';
import { Buildings, PencilSimple, Plus, UploadSimple } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { PageState } from '../../../../../components/page-state';
import { errorMessage } from '../../../../../lib/errors';
import { uploadLogo as uploadLogoFile } from '../../../../../lib/upload';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { api } from '../../../../../lib/api';
import { CatalogFrame } from './catalog-frame';

const KEY = ['business-entities'] as const;
const EMPTY: CreateBusinessEntityRequest = {
  legalName: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'US',
  isDefault: false,
};
const ERRORS = {
  ...LOGO_ERRORS,
  DUPLICATE_ENTITY_NAME: 'An active entity already uses this legal name.',
  ENTITY_CHANGED: 'This entity changed. Reload it and try again.',
};
type SaveInput = { entity: BusinessEntity | null; values: CreateBusinessEntityRequest };
type LogoInput = { entityId: string; variant: 'dark' | 'light'; file: File };

function normalized(values: CreateBusinessEntityRequest): CreateBusinessEntityRequest {
  return {
    ...values,
    legalName: values.legalName.trim(),
    addressLine1: values.addressLine1?.trim() || null,
    addressLine2: values.addressLine2?.trim() || null,
    city: values.city?.trim() || null,
    state: values.state?.trim() || null,
    postalCode: values.postalCode?.trim() || null,
    country: values.country?.trim().toUpperCase() || 'US',
  };
}

/** /services-pricing/entities: legal invoice identities. Payment methods remain firm-wide. */
export function EntitiesScreen() {
  const list = useApiQuery(KEY, () => api.businessEntities.list(true));
  const [editing, setEditing] = useState<BusinessEntity | null>(null);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<CreateBusinessEntityRequest>(EMPTY);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const rows = list.data?.items ?? [];
  const options = { invalidate: [...KEY] };
  const fail = (error: unknown) => setMessage({ text: errorMessage(error, ERRORS), tone: 'error' });

  const save = useApiMutation(({ entity, values: input }: SaveInput) => {
    const body = normalized(input);
    return entity
      ? api.businessEntities.update(entity.id, { ...body, version: entity.version })
      : api.businessEntities.create(body);
  }, options);
  const archive = useApiMutation((id: string) => api.businessEntities.archive(id), options);
  const restore = useApiMutation((id: string) => api.businessEntities.restore(id), options);
  const uploadLogo = useApiMutation(
    ({ entityId, variant, file }: LogoInput) =>
      uploadLogoFile(file, {
        start: ({ contentType, sizeBytes, sha256 }) =>
          api.businessEntities.logoUpload(entityId, {
            variant,
            contentType: contentType as BusinessEntityLogoUploadRequest['contentType'],
            sizeBytes,
            sha256,
          }),
        finish: (uploadToken) => api.businessEntities.confirmLogoUpload(entityId, { uploadToken }),
      }),
    options,
  );
  const removeLogo = useApiMutation(
    (input: { entityId: string; variant: 'dark' | 'light' }) =>
      api.businessEntities.removeLogo(input.entityId, input.variant),
    options,
  );

  const startNew = () => {
    setEditing(null);
    setValues(EMPTY);
    setOpen(true);
  };
  const startEdit = (entity: BusinessEntity) => {
    setEditing(entity);
    setValues({
      legalName: entity.legalName,
      addressLine1: entity.addressLine1 ?? '',
      addressLine2: entity.addressLine2 ?? '',
      city: entity.city ?? '',
      state: entity.state ?? '',
      postalCode: entity.postalCode ?? '',
      country: entity.country,
      isDefault: entity.isDefault,
    });
    setOpen(true);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!values.legalName.trim()) {
      setMessage({ text: 'Enter the legal name.', tone: 'error' });
      return;
    }
    save.mutate(
      { entity: editing, values },
      {
        onSuccess: () => {
          setOpen(false);
          setEditing(null);
          setValues(EMPTY);
          setMessage({ text: editing ? 'Entity updated.' : 'Entity added.', tone: 'success' });
        },
        onError: fail,
      },
    );
  };

  return (
    <CatalogFrame tab="entities">
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      <section
        aria-label="Business entities"
        className="min-w-0 rounded-xl bg-surface p-4 shadow-md"
        data-testid="business-entities-card"
      >
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-full bg-info-soft text-action">
              <Buildings aria-hidden weight="fill" className="size-6" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold text-heading">Business Entities</h2>
              <p className="text-sm text-muted">
                Give invoices their own legal name, address, and logo. Payment accounts stay with
                the firm.
              </p>
            </div>
          </div>
          <Button onClick={startNew} data-testid="add-business-entity">
            <Plus aria-hidden weight="bold" className="size-4" /> Add Entity
          </Button>
        </header>

        {open ? (
          <form
            className="mb-5 space-y-3 rounded-lg border border-divider bg-canvas p-4"
            onSubmit={submit}
            data-testid="business-entity-form"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-heading">
                  {editing ? 'Edit Entity' : 'Add Business Entity'}
                </h3>
                <p className="text-sm text-muted">
                  This identity appears on invoices for assigned services.
                </p>
              </div>
              <Toggle
                label="Default for new services"
                checked={values.isDefault ?? false}
                onChange={(isDefault) => setValues((current) => ({ ...current, isDefault }))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Input
                label="Legal Name *"
                value={values.legalName}
                maxLength={200}
                onChange={(event) =>
                  setValues((current) => ({ ...current, legalName: event.target.value }))
                }
                data-testid="entity-legal-name"
              />
              <Input
                label="Address Line 1"
                value={values.addressLine1 ?? ''}
                maxLength={200}
                onChange={(event) =>
                  setValues((current) => ({ ...current, addressLine1: event.target.value }))
                }
              />
              <Input
                label="Address Line 2"
                value={values.addressLine2 ?? ''}
                maxLength={200}
                onChange={(event) =>
                  setValues((current) => ({ ...current, addressLine2: event.target.value }))
                }
              />
              <Input
                label="City"
                value={values.city ?? ''}
                maxLength={100}
                onChange={(event) =>
                  setValues((current) => ({ ...current, city: event.target.value }))
                }
              />
              <Input
                label="State / Region"
                value={values.state ?? ''}
                maxLength={100}
                onChange={(event) =>
                  setValues((current) => ({ ...current, state: event.target.value }))
                }
              />
              <Input
                label="Postal Code"
                value={values.postalCode ?? ''}
                maxLength={32}
                onChange={(event) =>
                  setValues((current) => ({ ...current, postalCode: event.target.value }))
                }
              />
              <Input
                label="Country Code"
                value={values.country ?? 'US'}
                maxLength={2}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    country: event.target.value.toUpperCase(),
                  }))
                }
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending} data-testid="save-business-entity">
                {save.isPending ? 'Saving…' : editing ? 'Save Changes' : 'Save Entity'}
              </Button>
            </div>
          </form>
        ) : null}

        {rows.length === 0 && !list.isPending && !list.isError ? (
          <div className="rounded-lg bg-canvas p-8 text-center">
            <p className="text-sm text-muted">
              No business entities yet. Add one to give invoices a separate legal identity.
            </p>
          </div>
        ) : null}
        {list.isPending || list.isError ? (
          <PageState
            query={list}
            empty="No entities yet. Add the first one to assign legal invoice details."
          >
            {() => null}
          </PageState>
        ) : null}
        <div className="grid min-w-0 gap-3 md:grid-cols-2" data-testid="business-entity-list">
          {rows.map((entity) => (
            <article
              key={entity.id}
              className={`min-w-0 rounded-lg border border-divider p-4 ${entity.archivedAt ? 'bg-canvas opacity-80' : 'bg-surface'}`}
              data-testid="business-entity-row"
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold text-heading">{entity.legalName}</h3>
                  <p className="mt-1 break-words text-sm text-muted">
                    {[
                      entity.addressLine1,
                      entity.addressLine2,
                      entity.city,
                      entity.state,
                      entity.postalCode,
                      entity.country,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'No invoice address added'}
                  </p>
                  <p className="mt-2 text-xs text-muted">
                    {entity.isDefault ? 'Default for new services · ' : ''}
                    {entity.archivedAt ? 'Archived' : 'Active'} · Dark logo{' '}
                    {entity.hasLogo ? 'uploaded' : 'not set'} · Light logo{' '}
                    {entity.hasLightLogo ? 'uploaded' : 'not set'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {!entity.archivedAt ? (
                    <Button
                      variant="outline"
                      onClick={() => startEdit(entity)}
                      aria-label={`Edit ${entity.legalName}`}
                    >
                      <PencilSimple aria-hidden className="size-4" /> Edit
                    </Button>
                  ) : null}
                  {entity.archivedAt ? (
                    <Button
                      variant="outline"
                      disabled={restore.isPending}
                      onClick={() =>
                        restore.mutate(entity.id, {
                          onSuccess: () =>
                            setMessage({ text: 'Entity restored.', tone: 'success' }),
                          onError: fail,
                        })
                      }
                    >
                      Restore
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() =>
                        archive.mutate(entity.id, {
                          onSuccess: () =>
                            setMessage({
                              text: 'Entity archived. Existing invoices keep this identity.',
                              tone: 'success',
                            }),
                          onError: fail,
                        })
                      }
                    >
                      Archive
                    </Button>
                  )}
                </div>
              </div>
              {!entity.archivedAt ? (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-divider pt-3">
                  {(['dark', 'light'] as const).map((variant) => (
                    <label
                      key={variant}
                      className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-divider px-3 text-sm font-medium text-action hover:bg-canvas"
                    >
                      <UploadSimple aria-hidden className="size-4" />
                      {uploadLogo.isPending ? 'Uploading…' : `Upload ${variant} logo`}
                      <input
                        className="sr-only"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label={`Upload ${variant} logo for ${entity.legalName}`}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file)
                            uploadLogo.mutate(
                              { entityId: entity.id, variant, file },
                              {
                                onSuccess: () =>
                                  setMessage({ text: `${variant} logo saved.`, tone: 'success' }),
                                onError: fail,
                              },
                            );
                          event.currentTarget.value = '';
                        }}
                      />
                    </label>
                  ))}
                  {entity.hasLogo ? (
                    <Button
                      variant="ghost"
                      disabled={removeLogo.isPending}
                      onClick={() =>
                        removeLogo.mutate(
                          { entityId: entity.id, variant: 'dark' },
                          {
                            onSuccess: () =>
                              setMessage({ text: 'Dark logo removed.', tone: 'success' }),
                            onError: fail,
                          },
                        )
                      }
                    >
                      Remove dark logo
                    </Button>
                  ) : null}
                  {entity.hasLightLogo ? (
                    <Button
                      variant="ghost"
                      disabled={removeLogo.isPending}
                      onClick={() =>
                        removeLogo.mutate(
                          { entityId: entity.id, variant: 'light' },
                          {
                            onSuccess: () =>
                              setMessage({ text: 'Light logo removed.', tone: 'success' }),
                            onError: fail,
                          },
                        )
                      }
                    >
                      Remove light logo
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      </section>
    </CatalogFrame>
  );
}
