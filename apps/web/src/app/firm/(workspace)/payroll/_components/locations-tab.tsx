'use client';

import type { PayrollClientWorkspace, PayrollLocation } from '@firmivra/types';
import { Badge, Button, type Column, Input, Modal, Select, Table } from '@firmivra/ui';
import { Archive, MapPin, PencilSimple, Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { PAYROLL_ERRORS, PAYROLL_KEY, card, companyWord, outlined } from './payroll-shared';

type Notice = (text: string, tone: 'success' | 'error') => void;

/**
 * Payroll Review 3 Flow-N4: the work locations of this legal employer. Each belongs to this
 * payroll company and its provider account; a location is never an employer of its own. Owner
 * and Admin add, edit and archive; everyone who reaches the client sees them.
 */
export function LocationsTab({ w, notice }: { w: PayrollClientWorkspace; notice: Notice }) {
  const list = useApiQuery([...PAYROLL_KEY, 'locations', w.id], () => api.payroll.locations(w.id));
  const [editing, setEditing] = useState<PayrollLocation | 'new'>();
  const archive = useApiMutation((l: PayrollLocation) => api.payroll.archiveLocation(w.id, l.id), {
    invalidate: [...PAYROLL_KEY],
  });
  const employer = w.mode === 'EMPLOYER';
  const provider = w.provider
    ? `${w.provider.label}${w.provider.connected ? '' : ' (not connected yet)'}`
    : 'no provider chosen yet';
  const columns: Column<PayrollLocation>[] = [
    {
      id: 'name',
      label: 'Name',
      cell: (l) => <span className="font-semibold text-heading">{l.name}</span>,
    },
    { id: 'state', label: 'State', cell: (l) => l.state },
    { id: 'city', label: 'City', cell: (l) => l.city ?? '—' },
    { id: 'workers', label: 'Workers', cell: (l) => String(l.workerCount) },
    { id: 'responsible', label: 'Responsible', cell: (l) => l.responsible?.name ?? '—' },
    {
      id: 'status',
      label: 'Status',
      cell: (l) => (
        <Badge tone={l.archivedAt ? 'neutral' : 'success'}>
          {l.archivedAt ? 'Archived' : 'Open'}
        </Badge>
      ),
    },
  ];
  return (
    <section className={card} aria-label="Locations" data-testid="tab-locations">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-heading">
            <MapPin aria-hidden weight="fill" className="size-5 text-action" /> Locations
          </h2>
          <p className="max-w-2xl text-sm text-muted" data-testid="locations-rule">
            {employer
              ? `Each location belongs to ${w.client.displayName}, the legal employer, and to its provider account (${provider}). A location is not a separate employer.`
              : `Where ${w.client.displayName}'s workers work. Each location belongs to this ${companyWord(w.mode).toLowerCase()} and its provider account (${provider}).`}
          </p>
        </div>
        <button type="button" className={outlined} onClick={() => setEditing('new')}>
          <Plus aria-hidden weight="bold" className="size-4" /> Add Location
        </button>
      </div>
      <Table
        rows={list.data?.items ?? []}
        columns={columns}
        rowKey={(l) => l.id}
        caption="Work locations"
        dense
        noun="locations"
        pageSize={20}
        loading={list.isPending}
        emptyTitle={list.isError ? 'Locations are not available' : 'No locations yet'}
        emptyText={
          list.isError
            ? 'We could not load the locations. Try again in a moment.'
            : "Add the places where this employer's workers work, such as an office in each state."
        }
        rowActions={(l) =>
          l.archivedAt ? null : (
            <span className="flex gap-2">
              <button
                type="button"
                aria-label={`Edit ${l.name}`}
                onClick={() => setEditing(l)}
                className="inline-flex size-8 items-center justify-center rounded-lg border border-divider bg-surface text-heading hover:bg-canvas"
              >
                <PencilSimple aria-hidden weight="fill" className="size-4" />
              </button>
              <button
                type="button"
                aria-label={`Archive ${l.name}`}
                disabled={archive.isPending}
                onClick={() =>
                  archive.mutate(l, {
                    onSuccess: () => notice(`${l.name} archived.`, 'success'),
                    onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
                  })
                }
                className="inline-flex size-8 items-center justify-center rounded-lg border border-divider bg-surface text-heading hover:bg-canvas"
              >
                <Archive aria-hidden weight="fill" className="size-4" />
              </button>
            </span>
          )
        }
      />
      {editing ? (
        <LocationDialog
          payrollClientId={w.id}
          location={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onDone={(text) => {
            setEditing(undefined);
            notice(text, 'success');
          }}
        />
      ) : null}
    </section>
  );
}

function LocationDialog({
  payrollClientId,
  location,
  onClose,
  onDone,
}: {
  payrollClientId: string;
  location?: PayrollLocation;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const team = useApiQuery([...PAYROLL_KEY, 'members'], () => api.team.list());
  const [f, setF] = useState({
    name: location?.name ?? '',
    state: location?.state ?? '',
    city: location?.city ?? '',
    responsible: location?.responsible?.userId ?? '',
  });
  const [error, setError] = useState<string>();
  const send = useApiMutation(
    () =>
      location
        ? api.payroll.updateLocation(payrollClientId, location.id, {
            name: f.name.trim(),
            state: f.state.trim(),
            city: f.city.trim() || null,
            assignedUserId: f.responsible || null,
          })
        : api.payroll.addLocation(payrollClientId, {
            name: f.name.trim(),
            state: f.state.trim(),
            ...(f.city.trim() ? { city: f.city.trim() } : {}),
            ...(f.responsible ? { assignedUserId: f.responsible } : {}),
          }),
    { invalidate: [...PAYROLL_KEY] },
  );
  return (
    <Modal
      open
      title={location ? 'Edit Location' : 'Add Location'}
      subtitle="A work location of this legal employer, not an employer of its own."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={send.isPending}
            onClick={() => {
              if (!f.name.trim()) return setError('Enter the location name');
              if (!/^[A-Za-z]{2}$/.test(f.state.trim()))
                return setError('Enter the two-letter state code, such as TX');
              setError(undefined);
              send.mutate(undefined, {
                onSuccess: () => onDone(location ? 'Location saved.' : `${f.name.trim()} added.`),
                onError: (e) => setError(errorMessage(e, PAYROLL_ERRORS)),
              });
            }}
          >
            {location ? 'Save Changes' : 'Add Location'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2" data-testid="location-form">
        <Input
          label="Location name *"
          value={f.name}
          maxLength={120}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
        <Input
          label="State *"
          value={f.state}
          maxLength={2}
          hint="Two-letter code, such as TX."
          onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })}
        />
        <Input
          label="City"
          value={f.city}
          maxLength={120}
          onChange={(e) => setF({ ...f, city: e.target.value })}
        />
        <Select
          label="Responsible"
          value={f.responsible}
          onChange={(e) => setF({ ...f, responsible: e.target.value })}
          options={[
            { value: '', label: 'No one yet' },
            ...(team.data ?? [])
              .filter((m) => m.status === 'ACTIVE')
              .map((m) => ({ value: m.user.id, label: m.user.name })),
            ...(location?.responsible &&
            !(team.data ?? []).some((m) => m.user.id === location.responsible?.userId)
              ? [{ value: location.responsible.userId, label: location.responsible.name }]
              : []),
          ]}
        />
        {error ? (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
