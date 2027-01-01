'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { listReturnHref, markReturning } from '../../../../../lib/list-return';
import { LAST_STAFF_LIST, STAFF_HOME } from '../../../../../lib/staff-place';

const never = () => () => undefined;

/**
 * The way back from a person's pages (Staff Management Review 3, R02): the Staff Directory as it
 * was left, with its search, filters and page, scrolled back to its row. Staff Management itself
 * when no list was open before. The address is the link's own, so the unsaved-changes question
 * (which reads the link) leads to the same place.
 */
export function BackToStaff({ className, children }: { className: string; children: ReactNode }) {
  const href = useSyncExternalStore(
    never,
    () => listReturnHref(LAST_STAFF_LIST, STAFF_HOME),
    () => STAFF_HOME,
  );
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // In the capture phase, as the unsaved-changes guard, which stops the click on its way down.
    const mark = (event: MouseEvent) => {
      if (ref.current?.contains(event.target as Node | null)) markReturning(LAST_STAFF_LIST);
    };
    document.addEventListener('click', mark, true);
    return () => document.removeEventListener('click', mark, true);
  }, []);
  return (
    <Link ref={ref} href={href} data-testid="back-to-staff" className={className}>
      {children}
    </Link>
  );
}
