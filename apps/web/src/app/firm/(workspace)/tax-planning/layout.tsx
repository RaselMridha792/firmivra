'use client';

import { PageHeader } from '@firmivra/ui';
import type { ReactNode } from 'react';
import { NoAccess } from '../../../../components/page-state';
import { api } from '../../../../lib/api';
import { errorCode } from '../../../../lib/errors';
import { useApiQuery } from '../../../../lib/query';

/** Every Tax Planning page. A member whose role does not include it is told so, once, here. */
export default function TaxPlanningLayout({ children }: { children: ReactNode }) {
  // A fixed list that every member with Tax Planning may read: only its 403 matters here.
  const access = useApiQuery(['tax-planning-access'], () => api.taxPlanning.inputCatalog());
  if (errorCode(access.error) !== 'FORBIDDEN') return children;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Tax Planning & Strategy" />
      <NoAccess />
    </div>
  );
}
