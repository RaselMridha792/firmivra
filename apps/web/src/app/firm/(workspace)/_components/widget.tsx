'use client';

import { Button, Skeleton } from '@firmivra/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { DashboardLink as Link } from './dashboard-link';
import type { ReactNode } from 'react';
import { errorMessage } from '../../../../lib/errors';

/** A dashboard card: title, optional "View all" link, and the loading, error and empty states. */
export function Widget<T>({
  title,
  query,
  link,
  empty,
  isEmpty,
  denied,
  className = '',
  navy = false,
  action,
  children,
}: {
  title: string;
  query: UseQueryResult<T>;
  link?: { href: string; label: string };
  /** Shown when `isEmpty(data)`; it says what to do next. */
  empty: string;
  isEmpty: (data: T) => boolean;
  /**
   * Dashboard Review Two V5: the module whose view the member lacks, when the API left this
   * widget's numbers out; the widget says so and offers no link.
   */
  denied?: (data: T) => string | undefined;
  className?: string;
  /** The design's filled navy title bar (Upcoming Appointments). */
  navy?: boolean;
  /** A control in the title bar, such as the widget's period selector. */
  action?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const noAccess = query.data !== undefined && denied ? denied(query.data) : undefined;
  return (
    <section
      aria-label={title}
      data-testid="dashboard-widget"
      className={`flex min-w-0 flex-col gap-3 rounded-xl bg-surface p-5 shadow-md ${className}`}
    >
      <div
        className={`flex flex-wrap items-center justify-between ${action ? 'gap-x-2 gap-y-3 sm:gap-3' : 'gap-3'} ${navy ? '-mx-5 -mt-5 rounded-t-xl bg-navigation px-5 py-3 text-on-action' : 'text-heading'}`}
      >
        {/* With a control (the period selector), the title gives way so the control always
            stays on its row, as the designs draw it, whatever the font's width on a phone. */}
        <h2 className={`text-xl font-bold ${action ? 'min-w-0 flex-1' : ''}`}>{title}</h2>
        {action}
        {link && !noAccess ? (
          <Link
            href={link.href}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap text-sm font-medium ${navy ? '' : 'text-link'}`}
          >
            {link.label}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        ) : null}
      </div>
      {query.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-3">
          <span className="sr-only">Loading…</span>
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : query.isError && query.data === undefined ? (
        // A failed background refresh keeps the last good data on screen (react-query keeps it).
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className="text-danger">{errorMessage(query.error)}</p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : query.data === undefined ? null : noAccess ? (
        <p className="text-sm text-muted" data-testid="widget-no-access">
          You don&apos;t have access to {noAccess}.
        </p>
      ) : isEmpty(query.data) ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        children(query.data)
      )}
    </section>
  );
}
