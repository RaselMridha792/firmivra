'use client';

import type { SavedReportRow } from '@firmivra/types';
import { Badge, Button, Modal, Pagination } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import type { Notice } from './report-dialogs';
import { RP_ERRORS, RP_KEY, linkBtn, useReportTime } from './reports-shared';
import { versionChanges } from './version-changes';

/**
 * A saved report's earlier definitions (Reports Review 3 row 14): who saved each one and when, what
 * going back to one would change, and Restore, which keeps the report's id, name, schedules and
 * sharing and is itself a new version.
 */
export function VersionHistoryDialog({
  report,
  onClose,
  onNotice,
}: {
  report: Pick<SavedReportRow, 'id' | 'name'>;
  onClose: () => void;
  onNotice: Notice;
}) {
  const qc = useQueryClient();
  const timeText = useReportTime();
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const list = useApiQuery([...RP_KEY, 'versions', report.id, page], () =>
    api.reports.versions(report.id, { page }),
  );
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / (list.data?.pageSize ?? 10)));
  const restore = async (etag: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api.reports.restoreVersion(report.id, chosen!, { etag });
      await qc.invalidateQueries({ queryKey: [...RP_KEY] });
      onNotice(`Version ${chosen} restored. Schedules and sharing are unchanged.`, 'success');
      onClose();
    } catch (e) {
      setError(errorMessage(e, RP_ERRORS));
      // Someone else may have saved: the preview shows the report as it is now.
      await qc.invalidateQueries({ queryKey: [...RP_KEY] });
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title="Version History"
      subtitle={report.name}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="version-history">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {chosen !== undefined ? (
          <VersionPreview
            reportId={report.id}
            version={chosen}
            busy={busy}
            onBack={() => {
              setChosen(undefined);
              setError(undefined);
            }}
            onRestore={(etag) => void restore(etag)}
          />
        ) : list.isPending ? (
          <p role="status" className="text-sm text-muted">
            Loading the versions…
          </p>
        ) : list.isError ? (
          <p role="alert" className="text-sm text-danger">
            The versions could not be loaded. Close this and try again.
          </p>
        ) : list.data.items.length === 0 ? (
          <p className="text-sm text-muted">
            No versions yet. One is kept each time the report’s definition changes.
          </p>
        ) : (
          <>
            <ul aria-label="Versions">
              {list.data.items.map((v) => (
                <li
                  key={v.version}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-3 first:border-t-0"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-sm font-semibold text-heading">
                      Version {v.version}
                      {v.current ? <Badge tone="success">Current</Badge> : null}
                    </span>
                    <span className="block text-sm text-muted">
                      {v.savedBy
                        ? `Saved by ${v.savedBy.name} on ${timeText(v.savedAt)}`
                        : `Kept by Firmivra on ${timeText(v.savedAt)}`}
                      {v.restoredFrom ? `. Restored from version ${v.restoredFrom}` : ''}
                    </span>
                  </span>
                  {v.current ? null : (
                    <button
                      type="button"
                      aria-label={`Preview changes of version ${v.version}`}
                      className={linkBtn}
                      onClick={() => setChosen(v.version)}
                    >
                      Preview Changes
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {pages > 1 ? (
              <Pagination
                page={page}
                onPage={setPage}
                pageCount={pages}
                hasNext={page < pages}
                summary={`${list.data.total} versions`}
              />
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}

function VersionPreview({
  reportId,
  version,
  busy,
  onBack,
  onRestore,
}: {
  reportId: string;
  version: number;
  busy: boolean;
  onBack: () => void;
  onRestore: (etag: string) => void;
}) {
  const one = useApiQuery([...RP_KEY, 'version', reportId, version], () =>
    api.reports.version(reportId, version),
  );
  const sources = useApiQuery([...RP_KEY, 'sources'], () => api.reports.sources());
  const now = useApiQuery([...RP_KEY, 'saved-one', reportId], () =>
    api.reports.savedReport(reportId),
  );
  if (one.isError || sources.isError || now.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        This version could not be loaded. Close this and try again.
      </p>
    );
  if (!one.data || !sources.data || !now.data)
    return (
      <p role="status" className="text-sm text-muted">
        Loading the changes…
      </p>
    );
  const changes = versionChanges(now.data.definition, one.data.definition, sources.data);
  return (
    <div className="flex flex-col gap-3" data-testid="version-preview">
      <h3 className="text-sm font-semibold text-heading">If you restore version {version}</h3>
      {changes.length === 0 ? (
        <p className="text-sm text-text">Nothing changes: the report is already like this.</p>
      ) : (
        <ul aria-label="Changes" className="flex flex-col gap-2 text-sm">
          {changes.map((c) => (
            <li key={c.label} className="rounded-control bg-canvas p-3">
              <span className="block font-semibold text-heading">{c.label}</span>
              <span className="block break-words text-muted">Now: {c.now}</span>
              <span className="block break-words text-text">After: {c.then}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">
        The report keeps its name, schedules and sharing. Its next scheduled runs use the restored
        definition, and the one you have now stays in this list.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={onBack}>
          Back
        </Button>
        <Button disabled={busy || changes.length === 0} onClick={() => onRestore(now.data!.etag)}>
          Restore Version {version}
        </Button>
      </div>
    </div>
  );
}
