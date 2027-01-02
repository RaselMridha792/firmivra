import type { PlanDoc } from '@firmivra/types';

// Undo and redo over the whole document. Changes of one kind that follow each other closely
// (typing in one text, a drag) are one step.

export interface DocHistory {
  past: PlanDoc[];
  doc: PlanDoc;
  future: PlanDoc[];
  last: { key: string; at: number } | null;
}
export type DocAction =
  | { type: 'change'; change: (doc: PlanDoc) => PlanDoc; key?: string | undefined; at: number }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load'; doc: PlanDoc };

const STEPS = 100;
const TOGETHER_MS = 1_000;

export const startHistory = (doc: PlanDoc): DocHistory => ({
  past: [],
  doc,
  future: [],
  last: null,
});

export function docHistory(h: DocHistory, action: DocAction): DocHistory {
  if (action.type === 'load') return startHistory(action.doc);
  if (action.type === 'undo') {
    const doc = h.past.at(-1);
    return doc ? { past: h.past.slice(0, -1), doc, future: [h.doc, ...h.future], last: null } : h;
  }
  if (action.type === 'redo') {
    const [doc, ...future] = h.future;
    return doc ? { past: [...h.past, h.doc], doc, future, last: null } : h;
  }
  const doc = action.change(h.doc);
  if (doc === h.doc) return h;
  const goesOn =
    action.key !== undefined && h.last?.key === action.key && action.at - h.last.at < TOGETHER_MS;
  return {
    past: goesOn ? h.past : [...h.past, h.doc].slice(-STEPS),
    doc,
    future: [],
    last: action.key === undefined ? null : { key: action.key, at: action.at },
  };
}
