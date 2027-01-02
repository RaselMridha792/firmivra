// LOC-Edit-06: Reassign Manager > Create New Manager opens Create Staff, whose steps and drafts are
// pages of their own. The location it was opened for is in the address, and kept for this tab from
// there, so the page that says the person was saved can lead back to it with them chosen.
const KEY = 'firmivra:new-manager-for';
/** Longer ago than this, the person is not for that location any more. */
const KEPT_MS = 2 * 60 * 60 * 1000;

export interface ManagerReturn {
  id: string;
  name: string;
}

export function keepManagerReturn(location: ManagerReturn, now = Date.now()): void {
  try {
    const { id, name } = location;
    window.sessionStorage.setItem(KEY, JSON.stringify({ id, name, at: now }));
  } catch {
    // No storage: the person is created all the same, and the location opened by hand.
  }
}

/** The location a new manager is being created for in this tab, or null. */
export function managerReturn(now = Date.now()): ManagerReturn | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as
      (ManagerReturn & { at: number }) | null;
    if (!kept?.id || !kept.name || now - kept.at > KEPT_MS) return null;
    return { id: kept.id, name: kept.name };
  } catch {
    return null;
  }
}

export function clearManagerReturn(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/** Create Staff, for a new manager of this location. */
export const newManagerHref = (locationId: string): string =>
  `/team/new?managerFor=${encodeURIComponent(locationId)}`;

export const managerReturnHref = (location: ManagerReturn, userId: string): string =>
  `/settings/locations/${encodeURIComponent(location.id)}/edit?manager=${encodeURIComponent(userId)}`;
