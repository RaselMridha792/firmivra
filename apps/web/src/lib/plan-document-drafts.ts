import { PlanDoc } from '@firmivra/types';

/**
 * Business Advisory Review 3 BP-13: a business plan's changes that have not reached the API yet,
 * kept in this browser tab until they have, so a lost connection, a reload or a crash loses
 * nothing. One copy per person and plan, only in the tab's own storage: it never outlives the tab,
 * and signing out removes it (as the portal's message drafts, lib/message-drafts.ts).
 */
export const PLAN_DRAFT_PREFIX = 'firmivra.plan-document-draft.';

export interface PlanDocDraft {
  document: PlanDoc;
  /** The save it was written on top of. */
  revision: number;
  /** When it was last written. */
  at: string;
}

type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
function tabStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
const keyOf = (userId: string, planId: string) => `${PLAN_DRAFT_PREFIX}${userId}.${planId}`;

/** False when the browser could not keep it (storage blocked or full). */
export function keepPlanDraft(
  userId: string,
  planId: string,
  draft: PlanDocDraft,
  store: Store | null = tabStore(),
): boolean {
  try {
    store?.setItem(keyOf(userId, planId), JSON.stringify(draft));
    return store !== null;
  } catch {
    return false;
  }
}

/** The kept copy; null when there is none, or when it is not a document this version can read. */
export function readPlanDraft(
  userId: string,
  planId: string,
  store: Store | null = tabStore(),
): PlanDocDraft | null {
  try {
    const kept = JSON.parse(store?.getItem(keyOf(userId, planId)) ?? 'null') as Partial<
      Record<keyof PlanDocDraft, unknown>
    > | null;
    const document = PlanDoc.safeParse(kept?.document);
    return document.success &&
      typeof kept?.revision === 'number' &&
      typeof kept.at === 'string' &&
      !Number.isNaN(Date.parse(kept.at))
      ? { document: document.data, revision: kept.revision, at: kept.at }
      : null;
  } catch {
    return null;
  }
}

export function dropPlanDraft(
  userId: string,
  planId: string,
  store: Store | null = tabStore(),
): void {
  try {
    store?.removeItem(keyOf(userId, planId));
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

let dropped = 0;
/** Grows at each sign-out: an editor closed by it must not keep its copy again. */
export const planDraftEra = () => dropped;

/** Signing out: the next person to use the tab finds nothing of this one's. */
export function dropPlanDrafts(store: Store | null = tabStore()): void {
  dropped += 1;
  if (!store) return;
  try {
    const keys = Array.from({ length: store.length }, (_, n) => store.key(n));
    for (const key of keys) if (key?.startsWith(PLAN_DRAFT_PREFIX)) store.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}
