'use client';

import type { ComplianceSettings } from '@firmivra/types';
import Link from 'next/link';
import { Button, Checkbox, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RequireRole } from '../../../../../components/require-role';
import { api } from '../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../lib/errors';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation } from '../../../../../lib/query';
import { useSettings } from './compliance-data';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, Label, field, quiet } from './compliance-shared';
import {
  type ReminderDraft,
  RemindersEditor,
  draftsToReminders,
  remindersToDrafts,
} from './deadline-dialogs';
import { ComplianceHelp } from './compliance-help';
import {
  leadError,
  POLICY,
  type PolicyEdits,
  type PolicyField,
  policyValue,
} from './firm-policies';
import { FirmPolicyFields, SETTING_POLICIES } from './firm-policy-fields';

const SETTINGS_ERRORS = {
  ...COMPLIANCE_ERRORS,
  SAVE_CONFLICT:
    'Someone else saved this setting while you were editing. The saved value is shown now: make your change again.',
};

/** Saves one changed setting policy; an emptied one goes back to not set. */
function savePolicy(
  f: PolicyField,
  { text, version, locked }: NonNullable<PolicyEdits[PolicyField]>,
) {
  const key = POLICY[f];
  const value = policyValue(f, text);
  if (value !== null) return api.settingPolicies.set({ key, value, locked, version });
  return version === null ? undefined : api.settingPolicies.reset({ key, version });
}
import { FirmSchedulesDialog } from './target-date-card';

interface Draft {
  dueSoonDays: string;
  atRiskDays: string;
  staleCalendarDays: string;
  escalateAfterDays: string;
  sendPastDueNotice: boolean;
  escalateToManager: boolean;
  reminders: ReminderDraft[];
}
const draftOf = (s: ComplianceSettings): Draft => ({
  dueSoonDays: String(s.dueSoonDays),
  atRiskDays: String(s.atRiskDays),
  staleCalendarDays: String(s.staleCalendarDays),
  escalateAfterDays: String(s.escalateAfterDays),
  sendPastDueNotice: s.sendPastDueNotice,
  escalateToManager: s.escalateToManager,
  reminders: remindersToDrafts(s.defaultReminders),
});

/**
 * Settings: Due Soon and At Risk thresholds, stale calendars, default reminders, escalation, tax
 * payment lead time and cut-off, and the audit history period.
 */
export function SettingsDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const settings = useSettings();
  if (!settings.data) {
    return (
      <Modal
        open
        title="Compliance Settings"
        subtitle="Reminder, escalation and calendar defaults for the whole firm."
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p className={quiet}>
          {settings.isError ? 'Settings are not available right now.' : 'Loading…'}
        </p>
      </Modal>
    );
  }
  return <SettingsForm initial={draftOf(settings.data)} onClose={onClose} onDone={onDone} />;
}

function SettingsForm({
  initial,
  onClose,
  onDone,
}: {
  initial: Draft;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [form, setForm] = useState<Draft>(initial);
  // Compliance Review 3, D01: opened over the settings, so an edit in progress here is kept.
  const [schedules, setSchedules] = useState(false);
  const can = useMyGrants();
  const [policies, setPolicies] = useState<PolicyEdits>({});
  const client = useQueryClient();
  const save = useApiMutation(
    async () => {
      for (const f of Object.keys(policies) as PolicyField[]) {
        await savePolicy(f, policies[f]!);
        // Saved: a retry after a later failure must not send it again with its old version.
        setPolicies(({ [f]: _saved, ...rest }) => rest);
      }
      return api.compliance.updateSettings({
        dueSoonDays: Number(form.dueSoonDays),
        atRiskDays: Number(form.atRiskDays),
        staleCalendarDays: Number(form.staleCalendarDays),
        escalateAfterDays: Number(form.escalateAfterDays),
        sendPastDueNotice: form.sendPastDueNotice,
        escalateToManager: form.escalateToManager,
        defaultReminders: draftsToReminders(form.reminders),
      });
    },
    { invalidate: [...COMPLIANCE_KEY] },
  );
  const submit = () => {
    const changed = Object.keys(policies).length > 0;
    save.mutate(undefined, {
      onSuccess: () => onDone('Settings saved.'),
      onError: (e) => {
        if (errorCode(e) === 'SAVE_CONFLICT') setPolicies({});
      },
      onSettled: () => {
        if (!changed) return;
        void client.invalidateQueries({ queryKey: [...SETTING_POLICIES] });
        void client.invalidateQueries({ queryKey: ['audit-log'] });
      },
    });
  };
  const number = (
    label: string,
    key: 'dueSoonDays' | 'atRiskDays' | 'staleCalendarDays' | 'escalateAfterDays',
    hint: string,
  ) => (
    <Label text={label}>
      <input
        type="number"
        min={1}
        aria-label={label}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className={field}
      />
      <p className="text-xs text-muted">{hint}</p>
    </Label>
  );
  return (
    <Modal
      open
      title="Compliance Settings"
      subtitle="Reminder, escalation and calendar defaults for the whole firm."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending || leadError(policies.lead?.text ?? '') !== undefined}
            onClick={submit}
          >
            Save Settings
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="settings-form">
        <p className="flex items-center gap-2 text-sm text-muted">
          What these settings change <ComplianceHelp area="settings" />
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {number(
            'Due Soon (days)',
            'dueSoonDays',
            'An upcoming deadline within this many days shows as Due Soon.',
          )}
          {number(
            'At Risk (days)',
            'atRiskDays',
            'A High priority or Waiting on Client deadline this close puts a client at risk.',
          )}
          {number(
            'Stale calendar (days)',
            'staleCalendarDays',
            'Warn when a calendar was last verified longer ago.',
          )}
          {number(
            'Escalate after (days)',
            'escalateAfterDays',
            'Days past due before the manager is told.',
          )}
        </div>
        <Checkbox
          label="Send a past due notice"
          checked={form.sendPastDueNotice}
          onChange={(e) => setForm({ ...form, sendPastDueNotice: e.target.checked })}
        />
        <Checkbox
          label="Escalate past due deadlines to a manager"
          checked={form.escalateToManager}
          onChange={(e) => setForm({ ...form, escalateToManager: e.target.checked })}
        />
        <div>
          <h3 className="mb-2 text-sm font-semibold text-heading">Default reminders</h3>
          <RemindersEditor
            value={form.reminders}
            onChange={(reminders) => setForm({ ...form, reminders })}
          />
          <p className="mt-2 text-xs text-muted" data-testid="default-reminders-hint">
            Open deadlines that use the firm default follow this change. Closed deadlines, and those
            with reminders of their own, do not.
          </p>
        </div>
        <RequireRole roles={['OWNER', 'ADMIN']}>
          <FirmPolicyFields edits={policies} onEdit={setPolicies} />
        </RequireRole>
        {/* CD-Y03 (Octavia, Oct 28): the defaults these settings do not hold, and where they are. */}
        <div data-testid="settings-elsewhere">
          <h3 className="mb-2 text-sm font-semibold text-heading">Set elsewhere</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text">
            <li>
              Which day counts as today (the firm's time zone):{' '}
              <Link href="/settings/preferences" className="text-link underline">
                Settings › Preferences
              </Link>
            </li>
            <li>
              Weekends and holidays: each recurring deadline's own rule (the next business day
              unless changed), with the US federal holidays the IRS observes built in:{' '}
              <Link href="/compliance/recurring/new" className="text-link underline">
                Recurring Deadline Setup
              </Link>
            </li>
            <li>
              When your team does the work on each service (target dates):{' '}
              <button
                type="button"
                className="text-link underline"
                onClick={() => setSchedules(true)}
              >
                Firm Default Schedules
              </button>
            </li>
            <li>
              Which clients a deadline applies to:{' '}
              <Link href="/compliance/recurring/new?tab=rules" className="text-link underline">
                Applicability Rules
              </Link>
            </li>
            <li>
              Official dates and when they were verified:{' '}
              <Link href="/compliance/recurring/new?tab=library" className="text-link underline">
                Calendar Library
              </Link>
            </li>
          </ul>
        </div>
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error, SETTINGS_ERRORS)}
          </p>
        ) : null}
        {schedules ? (
          <FirmSchedulesDialog
            edit={can('COMPLIANCE', 'EDIT')}
            onClose={() => setSchedules(false)}
          />
        ) : null}
      </div>
    </Modal>
  );
}
