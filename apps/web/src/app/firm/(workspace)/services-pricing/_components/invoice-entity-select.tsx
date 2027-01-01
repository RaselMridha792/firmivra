'use client';

import { Select } from '@firmivra/ui';
import { useEffect, useRef } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

export function InvoiceEntitySelect({
  value,
  initialId,
  autoDefault = false,
  onDefault,
  onChange,
  error,
}: {
  value: string | null | undefined;
  initialId?: string | null;
  autoDefault?: boolean;
  onDefault?: (value: string) => void;
  onChange: (value: string | null) => void;
  error?: string;
}) {
  const entities = useApiQuery(['business-entities'], () => api.businessEntities.list(true));
  const defaultAppliedRef = useRef(false);
  const manuallyChangedRef = useRef(false);
  const defaultEntity = entities.data?.items.find(
    (entity) => entity.isDefault && !entity.archivedAt,
  );
  useEffect(() => {
    if (
      !autoDefault ||
      defaultAppliedRef.current ||
      manuallyChangedRef.current ||
      (value !== null && value !== undefined) ||
      !defaultEntity
    )
      return;
    defaultAppliedRef.current = true;
    if (onDefault) onDefault(defaultEntity.id);
    else onChange(defaultEntity.id);
  }, [autoDefault, defaultEntity, onChange, onDefault, value]);
  const options = [
    { value: '', label: 'Use firm invoice identity' },
    ...(entities.data?.items ?? [])
      .filter((entity) => !entity.archivedAt || entity.id === initialId)
      .map((entity) => ({
        value: entity.id,
        label: `${entity.legalName}${entity.isDefault ? ' · Default' : ''}${entity.archivedAt ? ' · Archived' : ''}`,
      })),
  ];
  return (
    <div className="space-y-1">
      <Select
        label="Invoice identity"
        name="entityId"
        options={options}
        value={value ?? ''}
        onChange={(event) => {
          manuallyChangedRef.current = true;
          onChange(event.target.value || null);
        }}
        error={
          error ??
          (entities.isError && !entities.data ? 'Entities could not load. Try again.' : undefined)
        }
        data-testid="service-invoice-entity"
      />
      <p className="text-xs text-muted">
        The invoice uses this entity&apos;s legal name, address, and logo. Payments use the firm
        account.
      </p>
    </div>
  );
}
