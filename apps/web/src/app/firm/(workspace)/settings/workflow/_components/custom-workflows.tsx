'use client';

import { FlowArrow } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { RuleMenu } from '../../../automations/_components/automation-dialogs';
import {
  AUTOMATIONS_KEY,
  RuleStatusPill,
  useAutomationRights,
} from '../../../automations/_components/automations-shared';
import { CardLink, Loaded, Quiet, SettingsCard } from '../../_components/settings-parts';
import { fromWorkflow } from './back-to-workflow';

/** The newest automations the card lists; the rest are on the Automations page. */
const SHOWN = 5;

/**
 * Custom Workflows (G-WF-3, for launch): the firm's own automations, each with its steps in the
 * order they run. Create, Edit, Duplicate and Pause follow the Automations page's rights, and the
 * row's menu is the same one.
 */
export function CustomWorkflowsCard() {
  const { write } = useAutomationRights();
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' }>();
  const rules = useApiQuery([...AUTOMATIONS_KEY, 'workflows'], () =>
    api.automations.rules({ pageSize: 100 }),
  );
  // As on Automations: a Tasks rule also needs the right to manage tasks.
  const overview = useApiQuery([...AUTOMATIONS_KEY, 'overview'], () => api.automations.overview());
  const manages = (r: { category: string }) =>
    write && (r.category !== 'TASKS' || (overview.data?.canManageTasks ?? true));
  return (
    <SettingsCard
      title="Custom Workflows"
      subtitle="Your firm's automations. The steps of each run in the order shown."
      icon={FlowArrow}
      testId="custom-workflows"
      action={
        write ? (
          <CardLink href={fromWorkflow('/automations/new')}>Create Workflow</CardLink>
        ) : undefined
      }
    >
      {notice ? (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`text-sm ${notice.tone === 'error' ? 'text-danger' : 'text-success'}`}
        >
          {notice.text}
        </p>
      ) : null}
      <Loaded query={rules}>
        {({ items, total }) =>
          items.length ? (
            <>
              <ul className="flex flex-col divide-y divide-divider">
                {items.slice(0, SHOWN).map((r) => (
                  <li key={r.id} className="flex items-start gap-3 py-2.5">
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/automations/${r.id}/edit`}
                          className="font-semibold text-link hover:underline"
                        >
                          {r.name}
                        </Link>
                        <RuleStatusPill status={r.status} />
                      </p>
                      <p className="text-muted">{r.triggerSummary}</p>
                      <p className="text-heading">Steps, in order: {r.actionsSummary}</p>
                    </div>
                    <RuleMenu
                      row={r}
                      canManage={manages(r)}
                      onNotice={(text, tone) => setNotice({ text, tone })}
                    />
                  </li>
                ))}
              </ul>
              {total > SHOWN ? (
                <CardLink href={fromWorkflow('/automations')}>See All {total} Automations</CardLink>
              ) : null}
            </>
          ) : (
            <Quiet>No automations yet. Create one to have its steps run on their own.</Quiet>
          )
        }
      </Loaded>
    </SettingsCard>
  );
}
