import type { Prisma, TxClient } from '@firmivra/db';
import { diffEntries, type DiffEntryData } from './compliance.diff.js';
import { day } from './compliance.shared.js';

export type LibraryEntry = Prisma.ComplianceCalendarEntryGetPayload<{
  include: { calendar: true };
}>;

const compared = (e: Omit<LibraryEntry, 'calendar'>): DiffEntryData => ({
  id: e.id,
  name: e.name,
  form: e.form,
  type: e.type,
  description: e.description,
  ruleKind: e.ruleKind,
  dueOn: day(e.dueOn),
  rule: e.rule,
});

/**
 * A rule's library entry in the published version of its calendar: the entry itself while its own
 * version is published, else the same entry (as Compare pairs them) of the version that replaced
 * it, with the ids it had in the earlier versions. Null while no published version has it.
 */
export async function publishedEntry(
  tx: TxClient,
  entry: LibraryEntry,
): Promise<{ entry: LibraryEntry; earlierIds: string[] } | null> {
  const { businessId, family, authority, state, effectiveYear, status } = entry.calendar;
  if (status === 'PUBLISHED') return { entry, earlierIds: [] };
  if (status !== 'SUPERSEDED' && status !== 'ARCHIVED') return null;
  const versions = await tx.complianceCalendar.findMany({
    where: {
      businessId,
      family,
      authority,
      state,
      effectiveYear,
      status: { in: ['PUBLISHED', 'SUPERSEDED', 'ARCHIVED'] },
    },
    include: { entries: true },
  });
  const live = versions.find((v) => v.status === 'PUBLISHED');
  const own = versions.find((v) => v.id === entry.calendarId);
  if (!live || !own) return null;
  const pairs = (v: typeof own) => diffEntries(v.entries.map(compared), live.entries.map(compared));
  const id = pairs(own).find((r) => r.before?.id === entry.id)?.after?.id;
  const found = live.entries.find((e) => e.id === id);
  if (!found) return null;
  const { entries: _entries, ...calendar } = live;
  return {
    entry: { ...found, calendar },
    earlierIds: versions
      .filter((v) => v.id !== live.id)
      .flatMap((v) =>
        pairs(v).flatMap((r) => (r.after?.id === id && r.before?.id ? [r.before.id] : [])),
      ),
  };
}
