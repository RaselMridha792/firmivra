'use client';

import { Card } from '@firmivra/ui';
import { type ReactNode, useState } from 'react';
import { PageState } from '../../../../../../components/page-state';
import { ScheduleRow } from '../../../../../../components/schedule-row';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';

/**
 * Compliance Review 3, D01: how often, and by which day, the client would like each service done.
 * The firm works to this preference before its own schedule; official due dates never change. The
 * main login changes it; a spouse login reads it.
 */
export function ServiceScheduleCard({
  slug,
  primary,
  heading,
  readOnlyNote,
}: {
  slug: string;
  primary: boolean;
  heading: ReactNode;
  readOnlyNote: string;
}) {
  const query = useApiQuery(['my-schedules', slug], () => api.mySchedules(slug).list());
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(() => new Set());
  useUnsavedChanges(unsaved.size > 0);
  const mark = (serviceId: string, dirty: boolean) =>
    setUnsaved((now) => {
      if (now.has(serviceId) === dirty) return now;
      const next = new Set(now);
      if (dirty) next.add(serviceId);
      else next.delete(serviceId);
      return next;
    });
  return (
    <Card className="grid min-w-0 content-start gap-3" data-testid="service-schedule-card">
      {heading}
      <PageState query={query} isEmpty={() => false}>
        {(s) =>
          s.items.length === 0 ? (
            <p className="text-sm text-muted">
              You can choose a schedule here once you have a service with your firm.
            </p>
          ) : (
            <>
              {s.items.map((i) => (
                <ScheduleRow
                  key={i.service.id}
                  service={i.service}
                  value={i.preference}
                  none="No preference"
                  disabled={!primary}
                  invalidate={['my-schedules', slug]}
                  onDirty={mark}
                  save={(serviceId, schedule) =>
                    schedule
                      ? api.mySchedules(slug).save(serviceId, schedule)
                      : api.mySchedules(slug).remove(serviceId)
                  }
                />
              ))}
              {primary ? null : <p className="text-sm text-muted">{readOnlyNote}</p>}
            </>
          )
        }
      </PageState>
    </Card>
  );
}
