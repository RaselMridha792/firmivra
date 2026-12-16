'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { onDataChange } from '../lib/data-changes';
import { shouldRetry } from '../lib/query';

/**
 * The data cache for useApiQuery and useApiMutation. One per page load, in the root layout:
 * each site is its own host, so admin, firm and portal never share a cache. Nothing is
 * stored in localStorage or cookies.
 */
export function ApiProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: shouldRetry, staleTime: 30_000, refetchOnWindowFocus: false },
          mutations: { retry: false },
        },
      }),
  );
  // Dashboard Review 3 (R03, refs V4): a change saved here or in another tab of this browser
  // (lib/data-changes.ts) makes the dashboard's numbers and lists stale: an open Dashboard
  // refetches them at once, and one opened later does not show the older copy.
  useEffect(
    () =>
      onDataChange((area) => {
        // A person's own notices and profile (`/business/me/…`) are not on the dashboard.
        if (area !== 'me') void client.invalidateQueries({ queryKey: ['dashboard'] });
      }),
    [client],
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
