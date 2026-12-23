'use client';

import { type Department, GroupStatusFilter } from '@firmivra/types';
import { Button, SearchField, Select, Table } from '@firmivra/ui';
import { Plus } from '@phosphor-icons/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { useFirm } from '../../../../../../components/firm-context';
import { api } from '../../../../../../lib/api';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { GroupFormModal, PersonModal, StatusModal } from '../../_components/group-dialogs';
import { GroupsHeader } from '../../_components/groups-header';
import { GroupsKpis } from '../../_components/groups-kpis';
import {
  GROUPS,
  GroupIcon,
  GroupStatusBadge,
  PersonCell,
  STATUS_OPTIONS,
} from '../../_components/groups-shared';
import { GroupsTabs } from '../../_components/groups-tabs';
import { NeedHelpCard } from '../../_components/need-help-card';
import { NOT_LOADED, QuietCard } from '../../_components/quiet-card';
import { BackToWorkflow } from '../../../settings/workflow/_components/back-to-workflow';
import { RowMenu } from '../../_components/row-menu';
import { DepartmentMembersModal } from './department-members';
import { DepartmentDetails } from './department-details';
import { STAFF_COUNT_RULE } from '../../_components/staff-counts';
import { StaffCountsCell } from '../../_components/staff-counts-cell';

const PAGE_SIZE = 10;

type Dialog =
  | { kind: 'add' }
  | { kind: 'edit' | 'head' | 'members'; department: Department }
  | { kind: 'status'; department: Department; action: 'Deactivate' | 'Archive' };

/**
 * Teams & Departments, Departments tab (teams-and-departments.jpg, docx §13): the counts, the
 * Department List with search and status, and the chosen department's details and teams. Owner
 * and Admin change; a Manager reads (R42 contract). Nothing is deleted. Opened from Settings >
 * Workflow & Automations (`fromWorkflow`), the header also offers the way back there.
 */
export function DepartmentsScreen({ fromWorkflow = false }: { fromWorkflow?: boolean }) {
  const { role } = useFirm();
  const canChange = role === 'OWNER' || role === 'ADMIN';
  const router = useRouter();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  // R02: Staff Management's Departments card counts the active departments and opens them
  // (?status=active), so the list it opens is the number it showed.
  const params = useSearchParams();
  const [status, setStatus] = useState<GroupStatusFilter>(() => {
    const asked = GroupStatusFilter.safeParse(params.get('status'));
    return asked.success ? asked.data : 'all';
  });
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const list = useApiQuery([...GROUPS, 'list', query, status, page], () =>
    api.departments.list({ search: query || undefined, status, page, pageSize: PAGE_SIZE }),
  );
  // Every active department, for "Move its staff to".
  const active = useApiQuery([...GROUPS, 'list', 'active'], () =>
    api.departments.list({ status: 'active', pageSize: 100 }),
  );
  const create = useApiMutation(
    (body: Parameters<typeof api.departments.create>[0]) => api.departments.create(body),
    { invalidate: GROUPS },
  );
  const update = useApiMutation(
    ({ id, body }: { id: string; body: Parameters<typeof api.departments.update>[1] }) =>
      api.departments.update(id, body),
    { invalidate: GROUPS },
  );
  const data = list.data;
  const rows = data?.items ?? [];
  const filtered = Boolean(query) || status !== 'all';
  const selectedId = picked && rows.some((d) => d.id === picked) ? picked : rows[0]?.id;
  const open = (next: Dialog) => {
    create.reset();
    update.reset();
    setDialog(next);
  };
  const close = () => setDialog(null);
  const done = { onSuccess: close };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <GroupsHeader back={fromWorkflow ? <BackToWorkflow /> : undefined} />
      <GroupsKpis />
      <GroupsTabs current="/team/departments">
        <SearchField
          label="Search departments"
          placeholder="Search departments..."
          value={search}
          minWidth="12rem"
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <Select
          label="Status"
          hideLabel
          options={[...STATUS_OPTIONS]}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as GroupStatusFilter);
            setPage(1);
          }}
        />
        {canChange ? (
          <Button data-testid="add-department" onClick={() => open({ kind: 'add' })}>
            <Plus aria-hidden weight="bold" className="size-4" />
            Add Department
          </Button>
        ) : null}
      </GroupsTabs>

      {/* The design's two-to-one split needs 1440 px; narrower, the cards go under the list. */}
      <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-3">
        <section
          aria-labelledby="department-list"
          className="min-w-0 rounded-xl border border-divider bg-surface p-4 shadow-sm min-[1440px]:col-span-2"
        >
          <h2 id="department-list" className="text-xl font-bold text-heading">
            Department List
          </h2>
          <p className="mb-4 text-sm text-link">
            Manage your departments. Click on a department to view teams, members, and settings.
          </p>
          {/* The table's frame stays when the call fails or finds nothing (design-match rule 2). */}
          <Table
            rows={rows}
            loading={list.isPending}
            rowKey={(d) => d.id}
            caption="Departments"
            noun="departments"
            pageSize={PAGE_SIZE}
            tableClassName="[&_td]:py-1.5 [&_tbody_tr:has([aria-pressed=true])]:bg-folder-surface"
            emptyTitle={
              list.isError
                ? 'Departments are not available'
                : filtered
                  ? 'No matching departments'
                  : 'No departments yet'
            }
            emptyText={
              list.isError
                ? NOT_LOADED
                : filtered
                  ? 'Try another search or status.'
                  : 'Add your first department to group your staff.'
            }
            server={
              data && {
                page: data.page,
                total: data.total,
                hasNext: data.page * data.pageSize < data.total,
                hasPrevious: data.page > 1,
                onNext: () => setPage(data.page + 1),
                onPrevious: () => setPage(data.page - 1),
                onPage: setPage,
                onSort: () => undefined,
              }
            }
            columns={[
              {
                id: 'name',
                label: 'Department Name',
                cell: (d) => (
                  <button
                    type="button"
                    aria-pressed={d.id === selectedId}
                    data-testid="department-row"
                    onClick={() => setPicked(d.id)}
                    className="flex items-center gap-3 text-left font-semibold whitespace-nowrap text-heading"
                  >
                    <GroupIcon name={d.name} />
                    {d.name}
                  </button>
                ),
              },
              {
                id: 'head',
                label: 'Department Head',
                // Narrower than before (R09): the Staff column now holds two labelled counts.
                className: 'max-w-40',
                cell: (d) => <PersonCell person={d.head} />,
              },
              { id: 'teams', label: 'Teams', cell: (d) => d.teamCount },
              {
                id: 'staff',
                label: 'Staff',
                cell: (d) => <StaffCountsCell counts={d.assigned} />,
              },
              {
                id: 'status',
                label: 'Status',
                cell: (d) => <GroupStatusBadge status={d.status} />,
              },
            ]}
            rowActions={(d) => (
              <RowMenu
                label={`Actions for ${d.name}`}
                items={[
                  ...(canChange
                    ? [
                        {
                          label: 'Edit',
                          onSelect: () => open({ kind: 'edit', department: d }),
                        },
                        {
                          label: 'Change Head',
                          onSelect: () => open({ kind: 'head', department: d }),
                        },
                      ]
                    : []),
                  ...(canChange && d.status === 'ACTIVE'
                    ? [
                        {
                          label: 'Manage Members',
                          onSelect: () => open({ kind: 'members', department: d }),
                        },
                      ]
                    : []),
                  {
                    label: 'Manage Teams',
                    onSelect: () => router.push(`/team/teams?departmentId=${d.id}`),
                  },
                  ...(canChange && d.status === 'ACTIVE'
                    ? [
                        {
                          label: 'Deactivate',
                          onSelect: () =>
                            open({ kind: 'status', department: d, action: 'Deactivate' }),
                        },
                      ]
                    : []),
                  ...(canChange && d.status !== 'ACTIVE'
                    ? [
                        {
                          label: 'Reactivate',
                          onSelect: () => update.mutate({ id: d.id, body: { status: 'ACTIVE' } }),
                        },
                      ]
                    : []),
                  ...(canChange && d.status !== 'ARCHIVED'
                    ? [
                        {
                          label: 'Archive',
                          danger: true,
                          onSelect: () =>
                            open({ kind: 'status', department: d, action: 'Archive' }),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          />
          <p className="mt-3 text-xs text-muted" data-testid="staff-count-rule">
            {STAFF_COUNT_RULE}
          </p>
        </section>

        <aside className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2 min-[1440px]:grid-cols-1">
          {selectedId ? (
            <DepartmentDetails
              id={selectedId}
              canChange={canChange}
              onEdit={(d) => open({ kind: 'edit', department: d })}
              onChangeHead={(d) => open({ kind: 'head', department: d })}
            />
          ) : (
            // No department to open: the two cards keep their frames.
            <>
              <QuietCard
                title="Department Details"
                testId="department-details"
                loading={list.isPending}
                line={
                  list.isError
                    ? NOT_LOADED
                    : filtered
                      ? 'No department matches. Its details show here.'
                      : 'Add a department to see its head, teams and staff here.'
                }
              />
              <QuietCard
                title="Teams in This Department"
                testId="department-teams"
                loading={list.isPending}
                line={list.isError ? NOT_LOADED : 'The teams of the chosen department show here.'}
              />
            </>
          )}
          <NeedHelpCard />
        </aside>
      </div>

      {dialog?.kind === 'add' || dialog?.kind === 'edit' ? (
        <GroupFormModal
          open
          title={dialog.kind === 'add' ? 'Add Department' : `Edit ${dialog.department.name}`}
          personLabel="Department Head"
          submitLabel={dialog.kind === 'add' ? 'Add Department' : 'Save Changes'}
          initial={
            dialog.kind === 'add'
              ? { name: '', description: '', personId: '' }
              : {
                  name: dialog.department.name,
                  description: dialog.department.description ?? '',
                  personId: dialog.department.head?.id ?? '',
                }
          }
          pending={create.isPending || update.isPending}
          error={create.error ?? update.error}
          onClose={close}
          onSubmit={(v) => {
            const body = {
              name: v.name,
              description: v.description || null,
              headMembershipId: v.personId || null,
            };
            if (dialog.kind === 'add') {
              create.mutate(body, { onSuccess: (d) => (setPicked(d.id), close()) });
            } else {
              update.mutate({ id: dialog.department.id, body }, done);
            }
          }}
        />
      ) : null}
      {dialog?.kind === 'head' ? (
        <PersonModal
          open
          title={`Change Head of ${dialog.department.name}`}
          label="Department Head"
          current={dialog.department.head?.id ?? ''}
          pending={update.isPending}
          error={update.error}
          onClose={close}
          onSubmit={(headMembershipId) =>
            update.mutate({ id: dialog.department.id, body: { headMembershipId } }, done)
          }
        />
      ) : null}
      {dialog?.kind === 'members' ? (
        <DepartmentMembersModal department={dialog.department} onClose={close} />
      ) : null}
      {dialog?.kind === 'status' ? (
        <StatusModal
          open
          action={dialog.action}
          name={dialog.department.name}
          inUse={dialog.department.assignedCount > 0}
          moveOptions={(active.data?.items ?? []).filter((d) => d.id !== dialog.department.id)}
          pending={update.isPending}
          error={update.error}
          onClose={close}
          onConfirm={(moveTo) =>
            update.mutate(
              {
                id: dialog.department.id,
                body: { status: dialog.action === 'Archive' ? 'ARCHIVED' : 'INACTIVE', moveTo },
              },
              done,
            )
          }
        />
      ) : null}
    </div>
  );
}
