'use client';

import type { SignUpCandidate } from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { ArrowSquareOut } from '@phosphor-icons/react';
import Link from 'next/link';
import { formatPhone } from '../../clients/_components/client-parts';
import { comparisonRows } from './sign-up-parts';

/**
 * Clients Review 3 R23: the request and one matching record, side by side, field by field. The
 * record's values are what the server gave this person: in full for Owner and Admin, partly
 * hidden for Staff, none for a record they may not open. The fields that matched say Same.
 */
export function MatchComparison({
  request,
  candidate: c,
}: {
  request: { name: string; email: string; phone: string };
  candidate: SignUpCandidate;
}) {
  const e = c.existing;
  const isPhone = (label: string) => label === 'Phone' || label === 'Business contact phone';
  const asPhone = (v: string) => formatPhone(v) ?? v;
  return (
    <div className="mt-2 min-w-0" data-testid={`compare-${c.clientNumber}`}>
      <table className="w-full table-fixed border-collapse text-xs">
        <caption className="sr-only">
          This request beside {c.clientNumber}, {c.displayName}
        </caption>
        <thead>
          <tr className="text-left text-muted">
            <th scope="col" className="w-1/4 pb-1 font-medium">
              Field
            </th>
            <th scope="col" className="pb-1 font-medium">
              This request
            </th>
            <th scope="col" className="pb-1 font-medium">
              {c.clientNumber}
            </th>
          </tr>
        </thead>
        <tbody>
          {comparisonRows(request, c).map((row) => (
            <tr key={row.label} className="border-t border-divider align-top">
              <th scope="row" className="py-1 pr-2 text-left font-medium text-text">
                {row.label}
                {row.same ? (
                  <span className="mt-0.5 block">
                    <Badge tone="navy">Same</Badge>
                  </span>
                ) : null}
              </th>
              <td className="py-1 pr-2 text-text wrap-anywhere">
                {row.request
                  ? isPhone(row.label)
                    ? asPhone(row.request)
                    : row.request
                  : 'Not given'}
              </td>
              <td className="py-1 text-text wrap-anywhere">
                {row.record
                  ? // A partly hidden phone is shown as the server wrote it.
                    isPhone(row.label) && !e?.masked
                    ? asPhone(row.record)
                    : row.record
                  : e
                    ? 'Not on file'
                    : 'Not shown'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">
        {!e
          ? 'You cannot open this record, so only its name, Client ID and the fields that matched are shown.'
          : e.masked
            ? 'The email and phone on the record are partly hidden for your role.'
            : 'Values from the client record. SSN, EIN and date of birth are never shown here.'}
      </p>
    </div>
  );
}

/**
 * R23: the matching record in a new tab, so the words typed in a decision stay where they are.
 */
export function RecordTabLink({ candidate: c }: { candidate: SignUpCandidate }) {
  return (
    <Link
      href={`/clients/${c.clientId}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-10 w-fit items-center gap-2 text-sm font-medium text-link hover:underline"
    >
      <ArrowSquareOut aria-hidden weight="bold" className="size-4" />
      Open {c.clientNumber} in a new tab
      <span className="sr-only"> ({c.displayName}; what you typed here stays)</span>
    </Link>
  );
}
