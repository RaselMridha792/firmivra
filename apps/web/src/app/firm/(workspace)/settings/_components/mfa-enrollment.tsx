'use client';

import type { MfaEnrollment } from '@firmivra/types';
import { Button, Skeleton } from '@firmivra/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

/** What a screen says while the sign-in service does not answer: never a number. */
export const MFA_NOT_CHECKED = 'Could not check right now';
/** The names shown before "Show all". */
const SHOWN = 5;

/** Who has two-factor sign-in set up (Security & Access, and Users & Roles' MFA column). */
export const useMfaEnrollment = (): UseQueryResult<MfaEnrollment> =>
  useApiQuery(['users', 'mfa'], () => api.users.mfaEnrollment());

/** "3 of 7 active staff", or that it could not be checked, with Retry. */
export function MfaCount({ query }: { query: UseQueryResult<MfaEnrollment> }) {
  if (query.isPending) return <Skeleton className="h-5 w-32" />;
  if (!query.data)
    return (
      <span role="status" className="flex flex-wrap items-center justify-end gap-2">
        {MFA_NOT_CHECKED}
        <Button
          variant="outline"
          aria-label="Retry the two-factor check"
          onClick={() => void query.refetch()}
        >
          Retry
        </Button>
      </span>
    );
  const { members } = query.data;
  return <>{`${members.filter((m) => m.enabled).length} of ${members.length} active staff`}</>;
}

/** Who has not set it up yet, each opening their Login & Security page. */
export function MfaNotSetUp({ query }: { query: UseQueryResult<MfaEnrollment> }) {
  const [all, setAll] = useState(false);
  const missing = query.data?.members.filter((m) => !m.enabled) ?? [];
  if (!missing.length) return null;
  const names = all ? missing : missing.slice(0, SHOWN);
  return (
    <div data-testid="mfa-not-set-up" className="flex flex-col gap-2 rounded-lg bg-subtle p-3">
      <h3 className="text-sm font-semibold text-heading">2FA not set up yet</h3>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {names.map((m) => (
          <li key={m.id} className="min-w-0 break-words">
            <Link href={`/team/${m.id}/security/login`} className="text-link hover:underline">
              {m.name}
            </Link>
          </li>
        ))}
      </ul>
      {missing.length > SHOWN ? (
        <Button
          variant="ghost"
          className="w-fit"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? 'Show fewer' : `Show all ${missing.length}`}
        </Button>
      ) : null}
      <p className="text-xs text-muted">They set it up the next time they sign in.</p>
    </div>
  );
}
