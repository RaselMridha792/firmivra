// Business Advisory Review 3 BP-03: a written section two people may have open at once.

/** Words being written in a section, and the saved text they started from. */
export interface SectionEdit {
  text: string;
  from: string | null;
}
const same = (a: string | null, b: string | null) => (a?.trim() || null) === (b?.trim() || null);
/** The saved text an edit starts from: kept while it goes on, the newest once it was saved itself. */
export const editedFrom = (edit: SectionEdit | undefined, saved: string | null) =>
  edit && !same(edit.text, saved) ? edit.from : saved;
/** BAP-14: the saved text, when it is neither what this edit started from nor what it says now. */
export const theirText = (edit: SectionEdit | undefined, saved: string | null) =>
  edit && !same(saved, edit.from) && !same(saved, edit.text) ? saved : undefined;
