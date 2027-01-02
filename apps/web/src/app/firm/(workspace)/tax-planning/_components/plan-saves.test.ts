import { ApiRequestError, type TaxPlanDetail } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { saveInTurn, savesWaiting } from './plan-saves';

const plan = (etag: string, id = 'plan-1') => ({ id, etag }) as TaxPlanDetail;

/** A server that refuses an old etag, as the API does, and answers after a moment. */
function server(first: string) {
  let etag = first;
  let n = 0;
  const done: string[] = [];
  return {
    done,
    /** Somebody else's save. */
    other: () => {
      etag = `other-${++n}`;
    },
    save: (what: string) => async (now: TaxPlanDetail) => {
      await new Promise((r) => setTimeout(r, 5));
      if (now.etag !== etag) throw new ApiRequestError(409, 'SAVE_CONFLICT', 'Somebody saved');
      etag = `own-${++n}`;
      done.push(what);
      return plan(etag);
    },
  };
}

describe('saveInTurn (one person’s quick changes to a plan)', () => {
  it('saves them in order, each from the plan the one before it answered with', async () => {
    const s = server('e0');
    const seen = plan('e0');
    const saves = [
      saveInTurn(seen, s.save('priority')),
      saveInTurn(seen, s.save('untick')),
      saveInTurn(seen, s.save('override')),
    ];
    expect(savesWaiting('plan-1')).toBe(true);
    await Promise.all(saves);
    expect(s.done).toEqual(['priority', 'untick', 'override']);
    expect(savesWaiting('plan-1')).toBe(false);
  });

  it('refuses the ones waiting when somebody else saved in between', async () => {
    const s = server('e0');
    const seen = plan('e0');
    const first = saveInTurn(seen, s.save('priority'));
    const second = saveInTurn(seen, s.save('untick'));
    const third = saveInTurn(seen, s.save('override'));
    await first;
    s.other();
    await expect(second).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
    await expect(third).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
    expect(s.done).toEqual(['priority']);
    // A new change works from the plan on the page, not from what an old line held.
    await expect(saveInTurn(seen, s.save('again'))).rejects.toMatchObject({
      code: 'SAVE_CONFLICT',
    });
  });

  it('goes on after one that failed, and a call without an etag does not move it', async () => {
    const s = server('e0');
    const seen = plan('e0');
    const failed = saveInTurn(seen, () => Promise.reject(new Error('offline')));
    const shared = saveInTurn(seen, async () => {
      s.other();
    });
    const late = saveInTurn(seen, s.save('status'));
    await expect(failed).rejects.toThrow('offline');
    await shared;
    await expect(late).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
  });

  it('keeps each plan its own line', async () => {
    const s = server('e0');
    const never = saveInTurn(plan('x', 'plan-2'), () => new Promise<void>(() => undefined));
    void never;
    await saveInTurn(plan('e0'), s.save('priority'));
    expect(s.done).toEqual(['priority']);
    expect(savesWaiting('plan-2')).toBe(true);
  });
});
