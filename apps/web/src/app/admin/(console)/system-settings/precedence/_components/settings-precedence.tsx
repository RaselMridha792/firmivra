'use client';

import type { AdminSettingPrecedenceItem, SettingValue } from '@firmivra/types';
import { Badge, Button, Modal, Select, Textarea, Toast } from '@firmivra/ui';
import { ListNumbers, Lock, MapTrifold, TreeStructure } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import {
  Body,
  QuickLinks,
  SectionCard,
  SETTINGS_ERRORS,
  SettingsHeader,
  SS,
  stamp,
} from '../../_components/settings-kit';

const KEY = [...SS, 'precedence'] as const;

/** The value a restriction may force, per restrictable setting (the catalog allows only these). */
const FORCED_VALUES: Record<string, { label: string; value: SettingValue }[]> = {
  'notifications.sms': [{ label: 'Off for everyone', value: false }],
};

/** "The next page load" to "the next page load", inside a sentence. */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** A setting's value in words. */
export function valueText(key: string, value: SettingValue): string {
  if (key === 'notifications.sms') return value === false ? 'Off' : 'On';
  return String(value);
}

const ORDER = [
  {
    title: 'Platform restriction',
    text: 'Set here by a Super Admin, with a reason. It wins for every firm and every person.',
  },
  {
    title: 'Firm lock',
    text: 'A firm’s Owner or Admin sets the firm’s value and locks it, so its people can’t change it.',
  },
  {
    title: 'Person’s choice',
    text: 'What the person picked for themselves, where the setting allows it.',
  },
  {
    title: 'Firm value',
    text: 'The firm’s own value when it isn’t locked: the firm’s default for its people.',
  },
  { title: 'Default', text: 'The platform default when no level above sets a value.' },
];

type Dialog = { kind: 'restrict' | 'lift'; item: AdminSettingPrecedenceItem };

/**
 * SA-SYS-F8 with F2 and A1: which level decides each governed setting (the settings catalog in
 * packages/types), what it reaches, and the platform restrictions a Super Admin sets or lifts.
 * Generated from the same catalog the API enforces, so there is no second list to keep in step.
 */
export function SettingsPrecedence() {
  const q = useApiQuery(KEY, () => api.adminSettings.precedence());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      <SettingsHeader
        title="Settings Precedence"
        subtitle="Which level decides each governed setting, and what a change reaches."
        icon={TreeStructure}
      />
      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard
            id="order"
            title="How a value is chosen"
            subtitle="The first level that sets a value decides it. Lower levels only apply when the ones above are empty."
            icon={ListNumbers}
          >
            <ol className="flex flex-col gap-3" data-testid="precedence-order">
              {ORDER.map((o, i) => (
                <li key={o.title} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-info-soft text-sm font-semibold text-action">
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-heading">{o.title}</span>
                    <span className="block text-sm text-text">{o.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </SectionCard>

          <SectionCard
            id="map"
            title="Control & Impact Map"
            subtitle="Each governed setting: who controls it, where its values live, and what a change reaches."
            icon={MapTrifold}
          >
            <Body query={q} rows={6}>
              {(data) => (
                <ul className="flex flex-col gap-4">
                  {data.items.map((item) => (
                    <SettingRow
                      key={item.key}
                      item={item}
                      onRestrict={() => setDialog({ kind: 'restrict', item })}
                      onLift={() => setDialog({ kind: 'lift', item })}
                    />
                  ))}
                </ul>
              )}
            </Body>
          </SectionCard>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <QuickLinks current="/system-settings/precedence" />
        </div>
      </div>

      {dialog ? (
        <RestrictionDialog
          dialog={dialog}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setToast({ message, tone: 'success' });
          }}
        />
      ) : null}
      {toast ? (
        <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />
      ) : null}
    </div>
  );
}

function Level({ on, label }: { on: boolean; label: string }) {
  return (
    <Badge tone={on ? 'info' : 'neutral'}>
      {label}: {on ? 'Yes' : 'No'}
    </Badge>
  );
}

function SettingRow({
  item,
  onRestrict,
  onLift,
}: {
  item: AdminSettingPrecedenceItem;
  onRestrict: () => void;
  onLift: () => void;
}) {
  const r = item.restriction;
  const fact = (label: string, value: string) => (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="break-words text-sm text-text">{value}</dd>
    </div>
  );
  return (
    <li
      className="flex flex-col gap-3 rounded-lg border border-divider p-4"
      data-testid="precedence-setting"
      aria-label={item.label}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-heading">{item.label}</h3>
          <p className="text-sm text-text">{item.description}</p>
        </div>
        {r ? (
          <Badge tone="warning" icon={Lock}>
            Restricted: {valueText(item.key, r.value)}
          </Badge>
        ) : (
          <Badge tone="success">Not restricted</Badge>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Level on={item.platformRestriction} label="Platform restriction" />
        <Level on={item.firmLock} label="Firm lock" />
        <Level on={item.userChoice} label="Person’s choice" />
      </div>
      {r ? (
        <div className="rounded-lg bg-warning-soft p-3 text-sm text-text" data-testid="restriction">
          <p>
            <span className="font-semibold">Reason:</span> {r.reason}
          </p>
          <p className="text-muted">
            Version {r.version} · {stamp(r.updatedAt)} · {r.updatedBy ?? 'Firmivra team'}
          </p>
        </div>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact('Default', item.defaultLabel)}
        {fact(
          'Firms',
          item.firmLock
            ? `${item.firmPolicies.total} set their own value · ${item.firmPolicies.locked} lock it`
            : 'Firms can’t lock this setting',
        )}
        {fact('Firm value lives in', item.firmValueAt ?? 'No firm value')}
        {fact('Person’s choice lives in', item.userValueAt ?? 'No personal choice')}
        {fact('Affects', item.modules.join(', '))}
        {fact('Takes effect', item.takesEffect)}
        {fact('Rolls back', item.rollbackOwner)}
      </dl>
      {item.platformRestriction ? (
        <div className="flex flex-wrap gap-2 border-t border-divider pt-3">
          {r ? (
            <>
              <Button variant="secondary" onClick={onRestrict}>
                Change Reason
              </Button>
              <Button variant="ghost" onClick={onLift}>
                Lift Restriction
              </Button>
            </>
          ) : (
            <Button onClick={onRestrict}>
              <Lock aria-hidden weight="bold" className="size-4" />
              Restrict for Everyone
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

function RestrictionDialog({
  dialog,
  onClose,
  onDone,
}: {
  dialog: Dialog;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { item, kind } = dialog;
  const options = FORCED_VALUES[item.key] ?? [];
  const [choice, setChoice] = useState(0);
  const [reason, setReason] = useState(kind === 'restrict' ? (item.restriction?.reason ?? '') : '');
  const [error, setError] = useState<string | null>(null);
  const save = useApiMutation(
    () =>
      kind === 'lift'
        ? api.adminSettings.liftRestriction({
            key: item.key,
            reason: reason.trim(),
            version: item.restriction!.version,
          })
        : api.adminSettings.setRestriction({
            key: item.key,
            value: item.restriction?.value ?? options[choice]!.value,
            reason: reason.trim(),
            version: item.restriction?.version ?? null,
          }),
    { invalidate: SS },
  );

  function submit() {
    if (!reason.trim()) {
      setError('Enter the reason. Firms see it next to the locked setting.');
      return;
    }
    setError(null);
    save.mutate(undefined, {
      onSuccess: () =>
        onDone(
          kind === 'lift'
            ? `${item.label}: restriction lifted.`
            : item.restriction
              ? `${item.label}: reason saved.`
              : `${item.label}: restricted for everyone.`,
        ),
      onError: (e) => setError(errorMessage(e, SETTINGS_ERRORS)),
    });
  }

  const title =
    kind === 'lift'
      ? 'Lift Restriction'
      : item.restriction
        ? 'Change Reason'
        : 'Restrict for Everyone';
  return (
    <Modal
      open
      title={title}
      subtitle={item.label}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            variant={kind === 'lift' ? 'primary' : 'danger'}
            onClick={submit}
            disabled={save.isPending}
          >
            {save.isPending ? 'Saving…' : title}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {kind === 'restrict' && !item.restriction ? (
          <>
            <Select
              label="Value for every firm and person"
              value={String(choice)}
              onChange={(e) => setChoice(Number(e.target.value))}
              options={options.map((o, i) => ({ value: String(i), label: o.label }))}
            />
            <p className="text-sm text-text">
              It reaches every firm at once ({item.modules.join(', ')}). Takes effect:{' '}
              {lowerFirst(item.takesEffect)}.
            </p>
          </>
        ) : null}
        {kind === 'lift' ? (
          <p className="text-sm text-text">
            Firms and people go back to their own choices. Takes effect:{' '}
            {lowerFirst(item.takesEffect)}.
          </p>
        ) : null}
        <Textarea
          label="Reason"
          hint={
            kind === 'lift' ? 'Kept in the audit log.' : 'Firms see it next to the locked setting.'
          }
          value={reason}
          maxLength={500}
          rows={3}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Modal>
  );
}
