'use client';

import {
  ApiRequestError,
  type PlanDoc,
  type PlanDocView,
  SavePlanDocRequest,
} from '@firmivra/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode } from '../../../../../../lib/errors';
import {
  dropPlanDraft,
  keepPlanDraft,
  type PlanDocDraft,
  planDraftEra,
  readPlanDraft,
} from '../../../../../../lib/plan-document-drafts';
import { errorText } from '../ba-shared';

// Business Advisory Review 3 BP-13: the document saves itself a moment after the last change, one
// save at a time. Until a save has gone through, a copy stays in this browser tab, offered back
// when the document is opened again.

/** After the last change; while the writing goes on, at least every `MOST_MS`. */
const QUIET_MS = 3_000;
const MOST_MS = 20_000;
const RETRY_MS = 15_000;
const COPY_MS = 300;

/**
 * - `failed`: did not reach the API; tried again by itself.
 * - `refused`: the API (or a limit) says no to this document; tried again after a change.
 * - `conflict`: someone else saved first; the writer chooses.
 */
export type SaveProblem = { kind: 'failed' | 'refused' | 'conflict'; text: string };

/** The saves still on their way, by plan: a document opened again waits for its own. */
const underWay = new Map<string, Promise<unknown>>();
export const savesDone = async (planId: string) => {
  await underWay.get(planId)?.catch(() => undefined);
};

function problemOf(e: unknown): SaveProblem {
  if (errorCode(e) === 'SAVE_CONFLICT') return { kind: 'conflict', text: errorText(e) };
  if (e instanceof ApiRequestError) {
    const passing = e.status === 0 || e.status >= 500 || [401, 408, 429].includes(e.status);
    return { kind: passing ? 'failed' : 'refused', text: errorText(e) };
  }
  return { kind: 'failed', text: errorText(e) };
}
class Refused extends Error {}

export function useDocSaving({
  planId,
  userId,
  initial,
  doc,
  replace,
}: {
  planId: string;
  userId: string;
  initial: PlanDocView;
  doc: PlanDoc;
  /** Puts another document on the pages, as a change Undo takes back. */
  replace: (doc: PlanDoc) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  /** Changes of an earlier visit that never reached the API. */
  const [draft, setDraft] = useState<PlanDocDraft | null>(() => {
    const kept = readPlanDraft(userId, planId);
    return kept && JSON.stringify(kept.document) !== JSON.stringify(initial.document) ? kept : null;
  });
  const [kept, setKept] = useState(true);
  const [era] = useState(planDraftEra);

  const dirty = doc !== saved.document;
  const docRef = useRef(doc);
  const savedRef = useRef(saved);
  const problemRef = useRef(problem);
  const triedRef = useRef<{ doc: PlanDoc; at: number } | null>(null);
  const dirtySinceRef = useRef<number | null>(null);
  const tailRef = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  const take = useCallback((view: PlanDocView) => {
    savedRef.current = view;
    setSaved(view);
  }, []);
  const report = useCallback((p: SaveProblem | null) => {
    problemRef.current = p;
    setProblem(p);
  }, []);

  const keepCopy = useCallback(() => {
    if (planDraftEra() !== era || docRef.current === savedRef.current.document) return;
    setKept(
      keepPlanDraft(userId, planId, {
        document: docRef.current,
        revision: savedRef.current.revision,
        at: new Date().toISOString(),
      }),
    );
  }, [era, planId, userId]);

  /** Saves what is written now; saves asked for meanwhile follow one another. */
  const save = useCallback((): Promise<void> => {
    const send = async () => {
      const sent = docRef.current;
      if (sent === savedRef.current.document) return;
      triedRef.current = { doc: sent, at: Date.now() };
      setSaving(true);
      try {
        const body = { revision: savedRef.current.revision, document: sent };
        const checked = SavePlanDocRequest.safeParse(body);
        if (!checked.success)
          throw new Refused(checked.error.issues[0]?.message ?? 'Check the document.');
        const view = await api.advisory.savePlanDocument(planId, body);
        // What was written since it was sent stays unsaved.
        take({ ...view, document: sent });
        dirtySinceRef.current = null;
        if (docRef.current === sent) dropPlanDraft(userId, planId);
        report(null);
      } catch (e) {
        report(e instanceof Refused ? { kind: 'refused', text: e.message } : problemOf(e));
        throw e;
      } finally {
        setSaving(false);
      }
    };
    const next = tailRef.current.catch(() => undefined).then(send);
    tailRef.current = next;
    underWay.set(planId, next);
    void next
      .catch(() => undefined)
      .then(() => {
        if (underWay.get(planId) === next) underWay.delete(planId);
      });
    return next;
  }, [planId, report, take, userId]);

  // ---------- By itself ----------
  useEffect(() => {
    if (!dirty || !saved.canEdit || saving || problem?.kind === 'conflict') return;
    const tried = triedRef.current;
    if (problem?.kind === 'refused' && tried?.doc === doc) return;
    const now = Date.now();
    dirtySinceRef.current ??= now;
    const wait =
      problem?.kind === 'failed' && tried
        ? tried.at + RETRY_MS - now
        : Math.min(QUIET_MS, dirtySinceRef.current + MOST_MS - now);
    const go = () => void save().catch(() => undefined);
    const timer = setTimeout(go, Math.max(0, wait));
    if (problem?.kind === 'failed') window.addEventListener('online', go);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', go);
    };
  }, [dirty, doc, problem, save, saved.canEdit, saving]);

  // ---------- The copy in this tab ----------
  const touchedRef = useRef(false);
  useEffect(() => {
    if (dirty) {
      touchedRef.current = true;
      const timer = setTimeout(keepCopy, COPY_MS);
      return () => clearTimeout(timer);
    }
    // Undone back to what is saved. A copy found at the start stays until it is chosen.
    if (touchedRef.current && !draft) dropPlanDraft(userId, planId);
    return undefined;
  }, [dirty, doc, draft, keepCopy, planId, userId]);
  // Leaving: the copy first, then a last save, which goes on after the page is gone.
  useEffect(() => {
    const isDirty = () => savedRef.current.canEdit && docRef.current !== savedRef.current.document;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      keepCopy();
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', keepCopy);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', keepCopy);
      if (!isDirty() || planDraftEra() !== era) return;
      keepCopy();
      if (problemRef.current?.kind !== 'conflict') void save().catch(() => undefined);
    };
  }, [era, keepCopy, save]);

  // ---------- What the writer chooses ----------
  const readAgain = useCallback(async () => {
    const view = await api.advisory.planDocument(planId);
    take(view);
    report(null);
    return view;
  }, [planId, report, take]);

  return {
    saved,
    dirty,
    saving,
    problem,
    /** False when this tab could not keep a copy: leaving would lose the changes. */
    kept,
    save,
    /** After a conflict: the other person's document on the pages (Undo brings one's own back). */
    loadTheirs: useCallback(async () => {
      replace((await readAgain()).document);
    }, [readAgain, replace]),
    /** After a conflict: one's own document over the other person's. */
    keepMine: useCallback(async () => {
      await readAgain();
      await save();
    }, [readAgain, save]),
    draft,
    restoreDraft: () => {
      if (draft) replace(draft.document);
      setDraft(null);
    },
    discardDraft: () => {
      setDraft(null);
      if (!dirty) dropPlanDraft(userId, planId);
    },
  };
}
