import type { Metadata } from 'next';
import { ScheduledRun } from '../../_components/scheduled-run';

export const metadata: Metadata = { title: 'Scheduled Report' };

export default async function ScheduledRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <ScheduledRun runId={runId} />;
}
