'use client';

import type { FirmUsersUsage as FirmUsersUsageData } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

const PAGE_SIZE = 25;
const timeText = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value),
      )
    : 'Never';

function Pager({
  label,
  page,
  pageSize,
  total,
  onPage,
}: {
  label: string;
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-end gap-2 text-sm text-muted">
      <span aria-live="polite">
        {total === 0 ? '0' : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)}`} of{' '}
        {total} {label}
      </span>
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}

function Summary({ data }: { data: FirmUsersUsageData }) {
  const cards = [
    ['Staff', data.staff.total],
    ['Active staff', data.staff.active],
    ['Invited staff', data.staff.invited],
    ['Clients', data.clients.total],
    ['Active clients', data.clients.active],
    ['Usable sessions', data.sessions.total],
    ['Active now', data.sessions.activeNow],
  ] as const;
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="firm-usage-summary">
      {cards.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-divider bg-canvas p-3">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="mt-1 text-2xl font-bold text-heading">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function StaffRoster({
  data,
  page,
  onPage,
}: {
  data: FirmUsersUsageData['staff'];
  page: number;
  onPage: (page: number) => void;
}) {
  return (
    <section aria-labelledby="firm-staff-roster-title" className="flex flex-col gap-3">
      <h3 id="firm-staff-roster-title" className="text-lg font-semibold text-heading">
        Staff roster
      </h3>
      <div className="overflow-x-auto rounded-lg border border-divider">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Firm staff roster and last sign-in</caption>
          <thead className="bg-canvas text-muted">
            <tr>
              <th className="p-3">Name</th>
              <th className="p-3">Email</th>
              <th className="p-3">Role</th>
              <th className="p-3">Status</th>
              <th className="p-3">Last sign-in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {data.items.map((row) => (
              <tr key={row.membershipId}>
                <td className="p-3 text-heading">{row.name || 'Unnamed staff member'}</td>
                <td className="p-3 text-text">{row.email}</td>
                <td className="p-3 text-text">{row.role.replaceAll('_', ' ')}</td>
                <td className="p-3 text-text">{row.status.replaceAll('_', ' ')}</td>
                <td className="p-3 text-text">{timeText(row.lastSignInAt)}</td>
              </tr>
            ))}
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4 text-muted">
                  No staff members.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <Pager
        label="staff members"
        page={page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={onPage}
      />
    </section>
  );
}

function ActiveSessions({
  data,
  page,
  onPage,
}: {
  data: FirmUsersUsageData['sessions'];
  page: number;
  onPage: (page: number) => void;
}) {
  return (
    <section aria-labelledby="firm-active-sessions-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 id="firm-active-sessions-title" className="text-lg font-semibold text-heading">
            Firm staff active sessions
          </h3>
          <p className="text-sm text-muted">Session activity checked {timeText(data.asOf)}.</p>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-divider">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Currently usable firm staff sessions</caption>
          <thead className="bg-canvas text-muted">
            <tr>
              <th className="p-3">Staff member</th>
              <th className="p-3">Started</th>
              <th className="p-3">Last seen</th>
              <th className="p-3">Device</th>
              <th className="p-3">Location</th>
              <th className="p-3">IP address</th>
              <th className="p-3">Freshness</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {data.items.map((row) => (
              <tr key={row.id}>
                <td className="p-3 text-heading">
                  {row.memberName || row.memberEmail}
                  <span className="block text-xs text-muted">{row.memberEmail}</span>
                </td>
                <td className="p-3 text-text">{timeText(row.startedAt)}</td>
                <td className="p-3 text-text">{timeText(row.lastSeenAt)}</td>
                <td className="p-3 text-text">{row.device}</td>
                <td className="p-3 text-text">{row.place || 'Unknown'}</td>
                <td className="p-3 text-text">{row.ip || 'Unknown'}</td>
                <td className="p-3 text-text">
                  {row.activeNow ? 'Active now' : 'Recently active'}
                </td>
              </tr>
            ))}
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-4 text-muted">
                  No usable staff sessions.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <Pager
        label="usable sessions"
        page={page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={onPage}
      />
    </section>
  );
}

export function FirmUsersUsagePanel({ firmId }: { firmId: string }) {
  const [staffPage, setStaffPage] = useState(1);
  const [sessionsPage, setSessionsPage] = useState(1);
  const query = useApiQuery(['admin', 'firm-users-usage', firmId, staffPage, sessionsPage], () =>
    api.firmApplications.usersUsage(firmId, { staffPage, sessionsPage, pageSize: PAGE_SIZE }),
  );
  return (
    <section
      aria-labelledby="firm-users-usage-title"
      className="flex flex-col gap-5 rounded-card bg-surface p-4 shadow-md md:p-5"
      data-testid="firm-users-usage"
    >
      <div>
        <h2 id="firm-users-usage-title" className="font-display text-2xl font-bold text-heading">
          Users &amp; Usage
        </h2>
        <p className="mt-1 text-sm text-muted">
          Read-only staff roster, last sign-in, firm usage and active staff sessions.
        </p>
      </div>
      {query.isPending ? <p className="text-sm text-muted">Loading users and usage…</p> : null}
      {query.isError ? (
        <p role="alert" className="text-sm text-danger">
          Users and usage are not available right now.
        </p>
      ) : null}
      {query.data ? (
        <>
          <Summary data={query.data} />
          <StaffRoster data={query.data.staff} page={staffPage} onPage={setStaffPage} />
          <ActiveSessions data={query.data.sessions} page={sessionsPage} onPage={setSessionsPage} />
        </>
      ) : null}
    </section>
  );
}
