'use client';

import {
  FIRM_ROLE_LABELS,
  ROLES_MANAGED_BY,
  type FirmUser,
  type MembershipRole,
  staffInviteExpired,
  type StaffStatusFilter,
} from '@firmivra/types';
import {
  Avatar,
  BulkBar,
  Button,
  Modal,
  SearchField,
  Select,
  Skeleton,
  Table,
  type Column,
  tileTones,
} from '@firmivra/ui';
import {
  DownloadSimple,
  EnvelopeSimple,
  FileText,
  GearSix,
  type Icon,
  LockSimple,
  Plus,
  Shield,
  ShieldCheck,
  User,
  UserPlus,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, createElement, useDeferredValue, useState } from 'react';
import { useFirm } from '../../../../../../components/firm-context';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { exportFailure, saveFile } from '../../../../../../lib/save-file';
import { RowMenu, type RowMenuItem } from '../../../team/_components/row-menu';
import { ExpiredMark } from '../../../team/_components/staff-list-parts';
import { ActionModal, type StaffAction } from '../../../team/[id]/_components/staff-actions';
import { MEMBER_ERRORS } from '../../../team/[id]/_components/staff-parts';
import { useFirmTimeZone } from '../../../team/[id]/_components/firm-time';
import { useMfaEnrollment } from '../../_components/mfa-enrollment';
import { BandCard, NotLoaded, SettingsHeader, SettingsKpi } from '../../_components/settings-parts';
import { type BulkAction, BulkDialog } from './bulk-dialog';
import { AccessModal } from './access-modal';
import { ChangeRoleModal } from './change-role-modal';
import { InviteUserModal } from './invite-user-modal';
import { customTone, roleChoices } from './custom-roles';
import { PermissionsModal } from './permissions-modal';
import { RolePanel } from './role-panel';
import { RoleTemplates } from './role-templates';

const PAGE_SIZES = [10, 25, 50];

type MfaLook = { label: string; tone: string; icon: Icon };
const MFA: Record<NonNullable<FirmUser['mfa']>, MfaLook> = {
  ENABLED: { label: 'Enabled', tone: 'text-success', icon: ShieldCheck },
  DISABLED: { label: 'Not set up', tone: 'text-warning', icon: Shield },
  PENDING: { label: 'Pending', tone: 'text-muted', icon: WarningCircle },
};
const MFA_CHECKING: MfaLook = { label: 'Checking…', tone: 'text-muted', icon: Shield };
/** Not "off": nobody asked, or the sign-in service did not answer. */
const MFA_UNKNOWN: MfaLook = { label: 'Not checked', tone: 'text-muted', icon: Shield };

/** The design's role chips: one tint per role (Administrator amber, Tax Preparer blue, ...). */
const ROLE_CHIPS: Record<MembershipRole, string> = {
  OWNER: 'bg-info-soft text-heading',
  ADMIN: 'bg-warning-soft text-warning',
  MANAGER: 'bg-purple-soft text-purple',
  STAFF: 'bg-info-soft text-action',
  BOOKKEEPER: 'bg-warning-soft text-warning',
  TAX_PREPARER: 'bg-info-soft text-action',
  CLIENT_SUPPORT: 'bg-success-soft text-success',
  BUSINESS_CONSULTANT: 'bg-purple-soft text-purple',
  READ_ONLY: 'bg-disabled text-text',
};

/** The design's status chips; an invited user is "Pending" in amber. */
const STATUS_CHIPS: Record<FirmUser['status'], [string, string]> = {
  ACTIVE: ['Active', 'bg-success-soft text-success'],
  INVITED: ['Pending', 'bg-warning-soft text-gold'],
  LOCKED: ['Locked', 'bg-danger-soft text-danger'],
  DEACTIVATED: ['Deactivated', 'bg-disabled text-muted'],
};

const chip =
  'inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap';

const day = (iso: string, timeZone: string | undefined) =>
  new Date(iso).toLocaleDateString('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** A counter that filters the table (Octavia's review): pressed while its filter is on. */
function KpiFilter({
  on,
  label,
  onClick,
  children,
}: {
  on: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={`block h-full rounded-xl ${on ? 'ring-2 ring-action' : ''}`}
    >
      {children}
    </button>
  );
}

/**
 * "Today 9:12 AM", "Sep 28, 2026", "Invited Sep 25, 2026" or "Link ended Oct 2, 2026" (the date
 * never breaks), in the firm's time zone, as Staff Management says it.
 */
function lastLogin(u: FirmUser, now: number, timeZone: string | undefined): ReactNode {
  if (u.status === 'INVITED' && u.invite) {
    // SM21: "Invited" only once the email went out.
    if (!u.invite.sentAt) return 'Account created · invitation not sent';
    if (staffInviteExpired(u.invite, now))
      return (
        <span className="text-danger">
          Link ended <span className="whitespace-nowrap">{day(u.invite.expiresAt, timeZone)}</span>
        </span>
      );
    return (
      <>
        Invited <span className="whitespace-nowrap">{day(u.invite.sentAt, timeZone)}</span>
      </>
    );
  }
  if (!u.lastLoginAt) return 'Never';
  const text =
    day(u.lastLoginAt, timeZone) === day(new Date(now).toISOString(), timeZone)
      ? `Today ${new Date(u.lastLoginAt).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })}`
      : day(u.lastLoginAt, timeZone);
  return <span className="whitespace-nowrap">{text}</span>;
}

type Dialog =
  | { kind: 'invite' }
  | { kind: 'action'; action: StaffAction; user: FirmUser }
  | { kind: 'revoke'; user: FirmUser }
  | { kind: 'permissions'; user: FirmUser }
  | { kind: 'access'; action: 'unlock' | 'reactivate'; user: FirmUser }
  | { kind: 'role'; user: FirmUser }
  | { kind: 'pick'; action: 'resetPassword' | 'deactivate' };

/**
 * Settings > Users & Roles (users-and-role.jpg, guide §5-8): the KPIs (`api.users.summary`), User
 * Management (`api.users.list`: search, company, role, status, Export, selection, pages, row menu
 * through `api.staff`), the role grid (`api.roles`), Quick Actions and Role Templates. Owner and
 * Admin only. A firm has one company, so All Companies offers the firm itself.
 */
export function UsersScreen({ initialRole }: { initialRole?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { role: me, firm } = useFirm();
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('');
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0] ?? 10);
  const [selected, setSelected] = useState<string[]>([]);
  const [chosen, setChosen] = useState<Map<string, FirmUser>>(() => new Map());
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  /** A built-in role, or `custom:<id>` for one of the firm's custom roles. */
  const [role, setRole] = useState('');
  const [status, setStatus] = useState<StaffStatusFilter>('all');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState<string | null>(initialRole ?? null);
  const customRoleId = role.startsWith('custom:') ? role.slice('custom:'.length) : '';
  const query = {
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(customRoleId ? { customRoleId } : role ? { role: role as MembershipRole } : {}),
    status,
    page,
    pageSize,
  };
  const summary = useApiQuery(['users', 'summary'], () => api.users.summary());
  const list = useApiQuery(['users', 'list', query], () => api.users.list(query));
  const roles = useApiQuery(['roles', 'list'], () => api.roles.list());
  const resend = useApiMutation((id: string) => api.staff.resendInvite(id), {
    invalidate: ['users'],
  });
  // The MFA column: asked apart, so the table never waits for the sign-in service.
  const enrollment = useMfaEnrollment();
  const timeZone = useFirmTimeZone();
  const [now] = useState(() => Date.now());
  // Audit Log Review 2, R02a: the export downloads through the session, never a plain link that
  // shows raw JSON once the access cookie expires; a failure says why.
  const exporter = useApiMutation((q: Parameters<typeof api.users.export>[0]) =>
    api.users.export(q),
  );
  const runExport = (q: Parameters<typeof api.users.export>[0]) => {
    setMessage('');
    exporter.mutate(q, {
      onSuccess: (file) => {
        saveFile(file);
        setMessage('The export downloaded.');
      },
    });
  };
  const s = summary.data;
  const roleItems = roles.data?.items ?? [];
  const choices = roleChoices(roles.data);
  const selectedRole =
    choices.find((c) => c.key === picked) ??
    choices.find((c) => c.kind === 'role' && !c.summary.locked) ??
    choices[0];
  const manages = me === 'OWNER' || me === 'ADMIN';
  const n = (v: number | undefined) =>
    summary.isPending ? <Skeleton className="h-8 w-12" /> : (v ?? '—');
  const filtered = Boolean(search.trim() || role || status !== 'all');
  function clearSelection() {
    setSelected([]);
    setChosen(new Map());
  }
  /** Rows picked on this page join the ones picked on other pages of the same filters. */
  const pick = (keys: string[]) => {
    const next = new Map<string, FirmUser>();
    for (const k of keys) {
      const u = chosen.get(k) ?? (list.data?.items ?? []).find((r) => r.id === k);
      if (u) next.set(k, u);
    }
    setSelected([...next.keys()]);
    setChosen(next);
  };
  /** A counter's click: that status alone, with the search and role cleared. */
  const showOnly = (next: StaffStatusFilter) => {
    setSearch('');
    setRole('');
    setStatus(next);
    setPage(1);
    clearSelection();
  };

  /** As the API: an Owner's invitations are all theirs to send again, an Admin's those below them. */
  const mayResend = (u: FirmUser) =>
    u.status === 'INVITED' &&
    !u.isYou &&
    (me === 'OWNER' || (me === 'ADMIN' && ROLES_MANAGED_BY[me].includes(u.role)));
  const sendAgain = (u: FirmUser) => {
    setMessage('');
    resend.mutate(u.id, {
      onSuccess: () => setMessage(`A fresh invitation was emailed to ${u.name}.`),
    });
  };
  const mfaOf = (u: FirmUser): MfaLook => {
    if (u.mfa) return MFA[u.mfa];
    if (u.status !== 'ACTIVE') return MFA_UNKNOWN;
    if (enrollment.isPending) return MFA_CHECKING;
    const known = enrollment.data?.members.find((m) => m.id === u.id);
    return known ? MFA[known.enabled ? 'ENABLED' : 'DISABLED'] : MFA_UNKNOWN;
  };

  const menu = (u: FirmUser): RowMenuItem[] => {
    const act = (action: StaffAction) => () => setDialog({ kind: 'action', action, user: u });
    const items: RowMenuItem[] = [
      { label: 'View Profile', onSelect: () => router.push(`/team/${u.id}/security`) },
    ];
    if (!manages || u.isYou) return items;
    items.push(
      { label: 'Edit User', onSelect: () => router.push(`/team/${u.id}`) },
      { label: 'Manage Access', onSelect: () => router.push(`/team/${u.id}/security/permissions`) },
      // Inherit, Allow or Deny per permission, for someone whose access you manage.
      ...(me && ROLES_MANAGED_BY[me].includes(u.role)
        ? [
            {
              label: 'Individual Permissions',
              onSelect: () => setDialog({ kind: 'permissions', user: u }),
            },
          ]
        : []),
      // Only someone whose role you may change (an Admin never changes an Admin or the Owner).
      ...(me && u.status !== 'DEACTIVATED' && ROLES_MANAGED_BY[me].includes(u.role)
        ? [{ label: 'Change Role', onSelect: () => setDialog({ kind: 'role', user: u }) }]
        : []),
    );
    if (u.status === 'INVITED') {
      if (mayResend(u)) items.push({ label: 'Resend Invitation', onSelect: () => sendAgain(u) });
      items.push({
        label: 'Revoke Invitation',
        danger: true,
        onSelect: () => setDialog({ kind: 'revoke', user: u }),
      });
    }
    if (u.status === 'LOCKED')
      items.push({
        label: 'Unlock Account',
        onSelect: () => setDialog({ kind: 'access', action: 'unlock', user: u }),
      });
    if (u.status === 'ACTIVE' || u.status === 'LOCKED') {
      items.push(
        { label: 'Reset Password', onSelect: act('resetPassword') },
        { label: 'Reset MFA', onSelect: act('resetMfa') },
        { label: 'Sign Out All Sessions', onSelect: act('signOutAll') },
      );
    }
    items.push(
      u.status === 'DEACTIVATED'
        ? {
            label: 'Reactivate User',
            onSelect: () => setDialog({ kind: 'access', action: 'reactivate', user: u }),
          }
        : { label: 'Deactivate User', danger: true, onSelect: act('deactivate') },
      { label: 'View Activity', onSelect: () => router.push(`/team/${u.id}/security/activity`) },
    );
    return items;
  };

  const columns: Column<FirmUser>[] = [
    {
      id: 'name',
      label: 'Name',
      cell: (u) => (
        <Link
          href={`/team/${u.id}/security`}
          className="flex items-center gap-2 font-semibold whitespace-nowrap text-heading hover:underline"
        >
          <Avatar name={u.name} src={u.avatarUrl ?? undefined} size="sm" />
          {u.name}
        </Link>
      ),
    },
    { id: 'email', label: 'Email', cell: (u) => u.email },
    {
      id: 'role',
      label: 'Role',
      cell: (u) => (
        <span
          className={`${chip} min-w-24 ${u.customRole ? tileTones[customTone(u.customRole.id)] : ROLE_CHIPS[u.role]}`}
          title={u.customRole ? `Based on ${FIRM_ROLE_LABELS[u.role]}` : undefined}
        >
          {u.customRole?.name ?? FIRM_ROLE_LABELS[u.role]}
        </span>
      ),
    },
    { id: 'company', label: 'Company', cell: (u) => u.company, className: 'min-w-24' },
    {
      id: 'status',
      label: 'Status',
      cell: (u) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={`${chip} min-w-18 ${STATUS_CHIPS[u.status][1]}`}>
            <span aria-hidden className="size-2 rounded-full bg-current" />
            {STATUS_CHIPS[u.status][0]}
          </span>
          <ExpiredMark member={u} now={now} className="text-xs" />
        </span>
      ),
    },
    {
      id: 'mfa',
      label: 'MFA',
      cell: (u) => {
        const mfa = mfaOf(u);
        return (
          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${mfa.tone}`}>
            {createElement(mfa.icon, { 'aria-hidden': true, weight: 'fill', className: 'size-5' })}
            {mfa.label}
          </span>
        );
      },
    },
    {
      id: 'last',
      label: 'Last Login',
      cell: (u) => (
        <span className="flex flex-wrap items-center gap-2">
          {lastLogin(u, now, timeZone)}
          {staffInviteExpired(u.invite, now) && mayResend(u) ? (
            <Button
              variant="outline"
              aria-label={`Resend the invitation to ${u.name}`}
              disabled={resend.isPending}
              onClick={() => sendAgain(u)}
            >
              {resend.isPending && resend.variables === u.id ? 'Sending…' : 'Resend'}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  const quick: [string, Icon, () => void][] = [
    ['Invite User', UserPlus, () => setDialog({ kind: 'invite' })],
    ['Manage Roles', GearSix, () => router.push('/team/roles')],
    ['View Audit Log', FileText, () => router.push('/audit-log')],
    [
      'Reset User Passwords',
      LockSimple,
      () => setDialog({ kind: 'pick', action: 'resetPassword' }),
    ],
    ['Deactivate User', LockSimple, () => setDialog({ kind: 'pick', action: 'deactivate' })],
  ];
  // One company per firm: choosing it shows the same users.
  const rows = company && company !== firm.name ? [] : (list.data?.items ?? []);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SettingsHeader
        icon={UsersThree}
        title="Users & Roles"
        subtitle="Manage staff access, assign roles, and control permissions across your Firmivra account."
        action={
          manages ? (
            <Button onClick={() => setDialog({ kind: 'invite' })}>
              <Plus aria-hidden weight="bold" className="size-4" />
              Invite User
            </Button>
          ) : null
        }
      />

      {summary.isError ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger"
          data-testid="users-kpis-error"
        >
          The user counts could not load. {errorMessage(summary.error, MEMBER_ERRORS)}
          <Button variant="outline" onClick={() => void summary.refetch()}>
            Retry
          </Button>
        </p>
      ) : null}
      <div
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1440px]:grid-cols-4 [&>button]:text-left [&>button>section]:h-full [&>section]:h-full"
        data-testid="users-kpis"
      >
        <KpiFilter on={!filtered} label="Show all users" onClick={() => showOnly('all')}>
          <SettingsKpi
            label="Total Users"
            icon={UsersThree}
            tone="blue"
            value={n(s?.total)}
            change={s?.addedThisMonth}
            note={summary.isError ? 'Could not load' : 'Active, locked and inactive'}
          />
        </KpiFilter>
        <KpiFilter
          on={status === 'active' && !search && !role}
          label="Show active users"
          onClick={() => showOnly('active')}
        >
          <SettingsKpi
            label="Active Users"
            icon={User}
            tone="green"
            value={n(s?.active)}
            noteTone="text-success"
            note={
              s
                ? `${s.total ? Math.round((s.active / s.total) * 100) : 0}% active`
                : summary.isError
                  ? 'Could not load'
                  : ' '
            }
          />
        </KpiFilter>
        <KpiFilter
          on={status === 'invited' && !search && !role}
          label="Show pending invitations"
          onClick={() => showOnly('invited')}
        >
          <SettingsKpi
            label="Pending Invitations"
            icon={EnvelopeSimple}
            tone="amber"
            value={n(s?.pendingInvitations)}
            note={summary.isError ? 'Could not load' : 'Awaiting response'}
          />
        </KpiFilter>
        <SettingsKpi
          label="Roles"
          icon={ShieldCheck}
          tone="purple"
          value={n(s?.roles)}
          note={
            s?.customRoles
              ? `${s.customRoles} custom role${s.customRoles === 1 ? '' : 's'}`
              : summary.isError
                ? 'Could not load'
                : 'Custom roles'
          }
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 min-[1700px]:grid-cols-[1fr_16rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <BandCard title="User Management" testId="user-management">
            <div className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-48 flex-1">
                  <SearchField
                    label="Search users"
                    placeholder="Search by name, email, or role..."
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(1);
                      clearSelection();
                    }}
                  />
                </div>
                <div className="w-40">
                  <Select
                    label="Company"
                    hideLabel
                    options={[
                      { value: '', label: 'All Companies' },
                      { value: firm.name, label: firm.name },
                    ]}
                    value={company}
                    onChange={(event) => {
                      setCompany(event.target.value);
                      clearSelection();
                    }}
                  />
                </div>
                <div className="w-36">
                  <Select
                    label="Role"
                    hideLabel
                    options={[
                      { value: '', label: 'All Roles' },
                      ...choices.map((c) => ({ value: c.key, label: c.label })),
                    ]}
                    value={role}
                    onChange={(event) => {
                      setRole(event.target.value);
                      setPage(1);
                      clearSelection();
                    }}
                  />
                </div>
                <div className="w-36">
                  <Select
                    label="Status"
                    hideLabel
                    options={[
                      { value: 'all', label: 'All Statuses' },
                      { value: 'active', label: 'Active' },
                      { value: 'invited', label: 'Pending' },
                      { value: 'locked', label: 'Locked' },
                      { value: 'inactive', label: 'Inactive' },
                    ]}
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value as StaffStatusFilter);
                      setPage(1);
                      clearSelection();
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => runExport(query)}
                  disabled={exporter.isPending}
                  data-testid="users-export"
                  className="ml-auto inline-flex min-h-10 items-center gap-2 rounded-lg border border-action px-4 text-sm font-semibold text-action hover:bg-folder-surface disabled:opacity-60"
                >
                  <DownloadSimple aria-hidden weight="bold" className="size-5" />
                  {exporter.isPending ? 'Exporting…' : 'Export'}
                </button>
              </div>
              {message || resend.error || exporter.error ? (
                <p
                  role={resend.error || exporter.error ? 'alert' : 'status'}
                  data-testid="users-result"
                  className={`text-sm ${resend.error || exporter.error ? 'text-danger' : 'text-success'}`}
                >
                  {resend.error
                    ? errorMessage(resend.error, MEMBER_ERRORS)
                    : exporter.error
                      ? exportFailure(exporter.error, MEMBER_ERRORS)
                      : message}
                </p>
              ) : null}
              {selected.length && manages ? (
                <BulkBar
                  count={selected.length}
                  noun={selected.length === 1 ? 'user' : 'users'}
                  actions={[
                    {
                      label: 'Export Selected',
                      icon: DownloadSimple,
                      onClick: () => runExport({ ids: selected }),
                    },
                    {
                      label: 'Resend Invitations',
                      icon: EnvelopeSimple,
                      onClick: () => setBulk('resend'),
                    },
                    {
                      label: 'Deactivate Selected',
                      icon: LockSimple,
                      danger: true,
                      onClick: () => setBulk('deactivate'),
                    },
                  ]}
                >
                  <button
                    type="button"
                    className="text-sm text-link hover:underline"
                    onClick={clearSelection}
                  >
                    Clear selection
                  </button>
                </BulkBar>
              ) : null}
              {enrollment.isError && !enrollment.data ? (
                <NotLoaded
                  text="Could not check who has two-factor sign-in right now."
                  retry={enrollment.refetch}
                />
              ) : null}
              {list.isError ? (
                <div
                  role="alert"
                  className="flex flex-col items-center gap-3 rounded-lg border border-divider px-4 py-10 text-center"
                  data-testid="users-error"
                >
                  <p className="font-semibold text-heading">Unable to load employees</p>
                  <p className="text-sm text-muted">{errorMessage(list.error, MEMBER_ERRORS)}</p>
                  <Button variant="outline" onClick={() => void list.refetch()}>
                    Retry
                  </Button>
                </div>
              ) : (
                <Table
                  rows={rows}
                  loading={list.isPending}
                  rowKey={(u) => u.id}
                  caption="Users"
                  noun="users"
                  dense
                  tableClassName="[&_td]:px-1.5 [&_th]:px-1.5 [&_thead_th]:font-bold [&_thead_th]:text-heading"
                  columns={columns}
                  selection={{ selected, onChange: pick }}
                  rowActions={(u) => (
                    <RowMenu vertical label={`Actions for ${u.name}`} items={menu(u)} />
                  )}
                  pageSize={pageSize}
                  pageSizes={PAGE_SIZES}
                  onPageSize={(size) => {
                    setPageSize(size);
                    setPage(1);
                  }}
                  server={
                    list.data && {
                      page: list.data.page,
                      total: list.data.total,
                      hasNext: list.data.page * list.data.pageSize < list.data.total,
                      hasPrevious: list.data.page > 1,
                      onNext: () => setPage(list.data.page + 1),
                      onPrevious: () => setPage(list.data.page - 1),
                      onPage: setPage,
                      onSort: () => undefined,
                    }
                  }
                  emptyTitle={
                    filtered || company
                      ? 'No employees match your filters'
                      : 'No employees added yet'
                  }
                  emptyText={
                    filtered || company
                      ? 'Try another search, company, role or status.'
                      : 'Add employees in Staff Management, then invite them here.'
                  }
                />
              )}
            </div>
          </BandCard>

          <RolePanel
            key={selectedRole?.key ?? 'none'}
            choices={choices}
            selected={selectedRole}
            onSelect={setPicked}
            onDone={(text) => {
              setPicked(null);
              setMessage(text);
            }}
          />
        </div>

        <aside className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2 min-[1700px]:grid-cols-1">
          <BandCard title="Quick Actions" testId="users-quick-actions">
            <div className="flex flex-col gap-1 p-3">
              {quick.map(([label, icon, run]) => (
                <button
                  key={label}
                  type="button"
                  disabled={!manages}
                  onClick={run}
                  className="flex min-h-11 items-center gap-3 rounded-lg px-1 text-left text-base text-heading hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-action text-on-action"
                  >
                    {createElement(icon, { weight: 'fill', className: 'size-5' })}
                  </span>
                  {label}
                </button>
              ))}
            </div>
          </BandCard>
          <RoleTemplates
            roles={roles.data ? roleItems : undefined}
            custom={roles.data?.custom}
            loading={roles.isPending}
            canChange={manages}
            onUse={(r) =>
              router.push(`/settings/users/roles/new?template=${encodeURIComponent(r)}`)
            }
            onCreate={() => router.push('/settings/users/roles/new')}
          />
        </aside>
      </div>

      {dialog?.kind === 'invite' ? (
        <InviteUserModal
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
          }}
        />
      ) : null}
      {dialog?.kind === 'action' ? (
        <ActionModal
          action={dialog.action}
          id={dialog.user.id}
          name={`${dialog.user.name} (${dialog.user.email})`}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
            void queryClient.invalidateQueries({ queryKey: ['users'] });
          }}
        />
      ) : null}
      {bulk ? (
        <BulkDialog
          action={bulk}
          users={[...chosen.values()]}
          me={me}
          onClose={() => setBulk(null)}
          onFinished={() => {
            setBulk(null);
            clearSelection();
          }}
        />
      ) : null}
      {dialog?.kind === 'permissions' ? (
        <PermissionsModal
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
          }}
        />
      ) : null}
      {dialog?.kind === 'access' ? (
        <AccessModal
          action={dialog.action}
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
          }}
        />
      ) : null}
      {dialog?.kind === 'role' ? (
        <ChangeRoleModal
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
          }}
        />
      ) : null}
      {dialog?.kind === 'revoke' ? (
        <RevokeModal
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage(text);
          }}
        />
      ) : null}
      {dialog?.kind === 'pick' ? (
        <PickUserModal
          action={dialog.action}
          onClose={() => setDialog(null)}
          onPick={(user) => setDialog({ kind: 'action', action: dialog.action, user })}
        />
      ) : null}
    </div>
  );
}

/** Revoke Invitation: the link stops working and the person is removed from pending. */
function RevokeModal({
  user,
  onClose,
  onDone,
}: {
  user: FirmUser;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const revoke = useApiMutation(() => api.staff.revokeInvite(user.id), { invalidate: ['users'] });
  return (
    <Modal open title="Revoke Invitation" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">
          {user.name}&apos;s invitation link stops working. You can invite them again later.
        </p>
        {revoke.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(revoke.error, MEMBER_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={revoke.isPending}
            className="bg-danger text-on-action hover:bg-danger"
            onClick={() =>
              revoke.mutate(undefined, {
                onSuccess: () => onDone(`${user.name}'s invitation was revoked.`),
              })
            }
          >
            Revoke Invitation
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Reset User Passwords and Deactivate User from Quick Actions: choose the user first. */
function PickUserModal({
  action,
  onClose,
  onPick,
}: {
  action: 'resetPassword' | 'deactivate';
  onClose: () => void;
  onPick: (user: FirmUser) => void;
}) {
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const [id, setId] = useState('');
  // Every user of the firm, not the table's page or filters (Octavia's review, sections 7 and 8).
  const all = useApiQuery(['users', 'pick', term], () =>
    api.users.list({ pageSize: 100, ...(term.length >= 2 ? { search: term } : {}) }),
  );
  const eligible = (all.data?.items ?? []).filter(
    (u) =>
      !u.isYou &&
      (action === 'deactivate'
        ? u.status !== 'DEACTIVATED'
        : u.status === 'ACTIVE' || u.status === 'LOCKED'),
  );
  const user = eligible.find((u) => u.id === id);
  const more = (all.data?.total ?? 0) > (all.data?.items.length ?? 0);
  return (
    <Modal
      open
      title={action === 'resetPassword' ? 'Reset User Password' : 'Deactivate User'}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4" data-testid="pick-user">
        <p className="text-sm text-text">
          {action === 'resetPassword'
            ? 'Choose who gets a secure link to set a new password. Active and locked accounts are listed.'
            : 'Choose whose access ends. Their records stay, and you can reactivate them later.'}
        </p>
        <SearchField
          label="Search users"
          placeholder="Search by name or email…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setId('');
          }}
        />
        {all.isError ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
            Users could not load. {errorMessage(all.error, MEMBER_ERRORS)}
            <Button variant="outline" onClick={() => void all.refetch()}>
              Retry
            </Button>
          </p>
        ) : all.isPending ? (
          <p className="text-sm text-muted">Loading users…</p>
        ) : eligible.length === 0 ? (
          <p className="rounded-lg bg-canvas px-3 py-2 text-sm text-text">
            {term ? 'No user matches this search.' : 'No other user can be chosen for this.'}
          </p>
        ) : (
          <ul
            role="listbox"
            aria-label="Users"
            className="flex max-h-64 flex-col overflow-y-auto rounded-lg border border-divider"
          >
            {eligible.map((u) => (
              <li key={u.id} role="option" aria-selected={u.id === id}>
                <button
                  type="button"
                  onClick={() => setId(u.id)}
                  className={`flex w-full flex-col items-start px-3 py-2 text-left text-sm ${u.id === id ? 'bg-accent-soft' : 'hover:bg-canvas'}`}
                >
                  <span className="font-medium text-heading">{u.name}</span>
                  <span className="text-muted">
                    {u.email} · {FIRM_ROLE_LABELS[u.role]} · {STATUS_CHIPS[u.status][0]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {more ? (
          <p className="text-xs text-muted">
            The first 100 users are listed. Search to find others.
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!user} onClick={() => user && onPick(user)}>
            Continue
          </Button>
        </div>
      </div>
    </Modal>
  );
}
