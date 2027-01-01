'use client';

import { useParams } from 'next/navigation';
import { HomeDashboard } from './home-dashboard';

/** The Home page's client part: the dashboard for this firm's portal. */
export function HomeScreen() {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  return <HomeDashboard slug={firmSlug} />;
}
