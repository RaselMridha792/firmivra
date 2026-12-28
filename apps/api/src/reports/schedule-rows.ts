import type { Prisma, TxClient } from '@firmivra/db';
import type { ReportScheduleRow } from '@firmivra/types';
import { memberNames } from '../workspaces/common.js';
import { SYSTEM_REPORTS } from './reports.common.js';
import { describeSchedule, nextRun, ruleOf, type ScheduleRule } from './schedule-math.js';

/**
 * The schedule's next time after `after` that has no run yet: one canceled or already run is
 * passed over, so saving a schedule again never brings a canceled run back.
 */
export async function nextFree(
  tx: TxClient,
  schedule: { businessId: string; id: string; timezone: string },
  rule: ScheduleRule,
  after = new Date(),
): Promise<Date> {
  let at = nextRun(rule, schedule.timezone, after);
  for (let i = 0; i < 60; i += 1) {
    const taken = await tx.reportRun.findFirst({
      where: { businessId: schedule.businessId, scheduleId: schedule.id, scheduledFor: at },
      select: { id: true },
    });
    if (!taken) break;
    at = nextRun(rule, schedule.timezone, at);
  }
  return at;
}

export const scheduleInclude = {
  definition: { select: { id: true, name: true, category: true, dataSource: true } },
  recipients: { select: { userId: true, email: true } },
} satisfies Prisma.ReportScheduleInclude;
export type ScheduleShape = Prisma.ReportScheduleGetPayload<{ include: typeof scheduleInclude }>;

/** The name of the report a schedule runs. */
export const reportNameOf = (r: Pick<ScheduleShape, 'definition' | 'systemKey'>): string =>
  r.definition?.name ?? SYSTEM_REPORTS.find((s) => s.key === r.systemKey)?.name ?? 'Report';

/** The rows of the dashboard's Scheduled Reports and the schedules list. */
export async function toScheduleRows(
  tx: TxClient,
  businessId: string,
  rows: ScheduleShape[],
): Promise<ReportScheduleRow[]> {
  const names = await memberNames(
    tx,
    businessId,
    rows.map((r) => r.ownerUserId),
  );
  return rows.map((r) => {
    const sys = r.systemKey ? SYSTEM_REPORTS.find((s) => s.key === r.systemKey) : undefined;
    return {
      id: r.id,
      name: r.name,
      reportName: reportNameOf(r),
      category: r.definition?.category ?? sys?.category ?? 'FINANCIAL',
      frequency: r.frequency,
      description: describeSchedule(ruleOf(r)),
      nextRunAt: r.nextRunAt?.toISOString() ?? null,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      lastStatus: r.lastStatus,
      recipientCount: r.recipients.length,
      formats: r.formats,
      owner: { userId: r.ownerUserId, name: names.get(r.ownerUserId) ?? 'Former member' },
      active: r.active,
    };
  });
}
