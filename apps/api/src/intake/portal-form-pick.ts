/** A form the firm published in the client portal, as `IntakeSelfService.forms` reads it. */
export type PortalFormCandidate = {
  templateId: string;
  serviceId: string;
  /** The firm's default form of its service. */
  serviceDefault: boolean;
  /** When its live version was published (null for a version with no time kept). */
  publishedAt: Date | null;
  createdAt: Date;
};

/**
 * Client Portal Review 3 R03 (lead, Dec 11): the portal shows one form per service, so an older
 * form of the same service (a test form, say) never opens in place of the firm's own. Per service:
 * the form the client already has open (they finish what they started), else the firm's default
 * form, else the newest published one. Returns the chosen ones in the order given.
 */
export function pickPortalForms<T extends PortalFormCandidate>(
  candidates: readonly T[],
  openTemplateIds: ReadonlySet<string>,
): T[] {
  const time = (c: PortalFormCandidate) => (c.publishedAt ?? c.createdAt).getTime();
  const rank = (c: PortalFormCandidate) => [
    openTemplateIds.has(c.templateId) ? 1 : 0,
    c.serviceDefault ? 1 : 0,
    time(c),
  ];
  const better = (a: T, b: T) => {
    const [ra, rb] = [rank(a), rank(b)];
    for (let i = 0; i < ra.length; i++) {
      if (ra[i] !== rb[i]) return ra[i]! > rb[i]!;
    }
    return a.templateId > b.templateId;
  };
  const chosen = new Map<string, T>();
  for (const c of candidates) {
    const held = chosen.get(c.serviceId);
    if (!held || better(c, held)) chosen.set(c.serviceId, c);
  }
  const keep = new Set(chosen.values());
  return candidates.filter((c) => keep.has(c));
}
