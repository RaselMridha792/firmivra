import type { TaxPlanDetail } from '@firmivra/types';

interface Line {
  tail: Promise<unknown>;
  waiting: number;
  /** The plan the next save works from: as its first save saw it, then as each save answered. */
  plan: TaxPlanDetail;
}
const lines = new Map<string, Line>();

/** True while a save of this plan is on its way or waiting. */
export const savesWaiting = (planId: string): boolean => lines.has(planId);

/**
 * One person's quick changes to a plan, saved one after another: each works from the plan the one
 * before it answered with, so a second change is not refused as somebody else's. A change that
 * somebody else saved in between is in no answer, so its etag still refuses the ones waiting.
 * `work` answers nothing when its call sends no etag: the plan it answers may hold a change not
 * seen here yet.
 */
export function saveInTurn(
  plan: TaxPlanDetail,
  work: (now: TaxPlanDetail) => Promise<TaxPlanDetail | void>,
): Promise<TaxPlanDetail | void> {
  const line: Line = lines.get(plan.id) ?? { tail: Promise.resolve(), waiting: 0, plan };
  lines.set(plan.id, line);
  line.waiting += 1;
  const saved = line.tail.then(async () => {
    try {
      const answer = await work(line.plan);
      if (answer) line.plan = answer;
      return answer;
    } finally {
      line.waiting -= 1;
      if (line.waiting === 0) lines.delete(plan.id);
    }
  });
  line.tail = saved.catch(() => undefined);
  return saved;
}
