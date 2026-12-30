import type { ReportRunStatusView } from '@firmivra/types';
import { api } from '../../../../../lib/api';

/** Saves one of a run's files: a fresh short-lived link, opened as a download. */
export async function downloadRun(
  runId: string,
  format: ReportRunStatusView['formats'][number],
): Promise<void> {
  const link = await api.reports.download(runId, { format });
  const save = document.createElement('a');
  save.href = link.url;
  save.download = '';
  save.rel = 'noopener';
  save.click();
}
