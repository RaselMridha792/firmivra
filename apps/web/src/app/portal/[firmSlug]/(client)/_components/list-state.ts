'use client';

import type { Column, TableServerControl, TableSort } from '@firmivra/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

/**
 * The address last asked for, until the router has made it the address: router.replace lands a
 * moment later, so two quick changes (clear one filter, then pick another) must build on the
 * first, not on the old address. Back and Forward drop it.
 */
let asked: { pathname: string; search: string } | null = null;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => (asked = null));

/**
 * Client Portal Review 3 R02: a portal list keeps its filters, search, page and sort in the
 * address, so Back (and a reload) bring the list back as the client left it.
 */
export function useListParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = params.toString();
  useEffect(() => {
    if (asked && asked.pathname === pathname && asked.search === current) asked = null;
  }, [pathname, current]);
  const get = (key: string) => params.get(key) ?? '';
  /** Sets or (with '' or null) removes keys, keeping the others; the page does not scroll. */
  const set = (changes: Record<string, string | number | null>) => {
    // The address as last asked for: typing sets the search several times before the next render.
    const next = new URLSearchParams(
      asked?.pathname === pathname ? asked.search : window.location.search,
    );
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    const query = next.toString();
    asked = { pathname, search: query };
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return { get, set };
}

/**
 * The rows of one page, sorted by the column chosen, with the page and sort kept in the address
 * (`page`, `sort`, `dir`). Pass `server` and `pageSize` to the Table. A page with two tables gives
 * the second a `prefix` (`pastPage`, `pastSort`, `pastDir`), so each keeps its own page.
 */
export function usePagedRows<T>(rows: T[], columns: Column<T>[], pageSize = 10, prefix = '') {
  const { get: read, set: write } = useListParams();
  const key = (name: 'page' | 'sort' | 'dir') =>
    prefix ? `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}` : name;
  const get = (name: 'page' | 'sort' | 'dir') => read(key(name));
  const set = (changes: Partial<Record<'page' | 'sort' | 'dir', string | number | null>>) =>
    write(
      Object.fromEntries(
        Object.entries(changes).map(([name, value]) => [key(name as 'page'), value ?? null]),
      ),
    );
  const sortId = get('sort');
  const sort: TableSort | undefined = sortId
    ? { id: sortId, descending: get('dir') === 'desc' }
    : undefined;
  const sorter = columns.find((column) => column.id === sortId)?.sortValue;
  const ordered = sorter
    ? [...rows].sort((a, b) => {
        const left = sorter(a);
        const right = sorter(b);
        const compared =
          typeof left === 'number' && typeof right === 'number'
            ? left - right
            : String(left).localeCompare(String(right));
        return compared * (sort?.descending ? -1 : 1);
      })
    : rows;
  const pages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const page = Math.min(Math.max(1, Number(get('page')) || 1), pages);
  const goTo = (next: number) => set({ page: next > 1 ? next : null });
  const server: TableServerControl = {
    page,
    total: ordered.length,
    hasNext: page < pages,
    hasPrevious: page > 1,
    onNext: () => goTo(page + 1),
    onPrevious: () => goTo(page - 1),
    onPage: goTo,
    sort,
    onSort: (next) => set({ sort: next.id, dir: next.descending ? 'desc' : null, page: null }),
  };
  return { rows: ordered.slice((page - 1) * pageSize, page * pageSize), server, pageSize };
}

/**
 * When Back or Forward last ran: only then does a list return to where the client had scrolled. A
 * Back that landed on another page doesn't count for a list opened later.
 */
let backAt = 0;
/** The page that Back or Forward landed on: only that page's list scrolls back (the lead's review). */
let backTo = '';
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    backAt = Date.now();
    backTo = window.location.pathname;
  });
}

/**
 * Client Portal Review 3 R02: Back brings a list back to where the client had scrolled. The
 * position is kept per page while the client scrolls, and put back once the rows (`ready`) are on
 * screen, which the browser's own restore can't wait for.
 */
export function useScrollRestore(ready: boolean) {
  const pathname = usePathname();
  const key = `firmivra_portal_scroll:${pathname}`;
  useEffect(() => {
    let frame = 0;
    const keep = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => sessionStorage.setItem(key, String(window.scrollY)));
    };
    window.addEventListener('scroll', keep, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', keep);
    };
  }, [key]);
  useEffect(() => {
    if (!ready || Date.now() - backAt > 5000 || backTo !== pathname) return;
    backAt = 0;
    const saved = Number(sessionStorage.getItem(key));
    if (saved > 0) window.scrollTo({ top: saved });
  }, [ready, key, pathname]);
}
