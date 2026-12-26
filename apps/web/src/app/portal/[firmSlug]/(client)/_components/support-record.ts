'use client';

import { useEffect, useSyncExternalStore } from 'react';

/** The record open on the page, as the client knows it ("Invoice INV-0012"), or null. */
let open: string | null = null;
const listeners = new Set<() => void>();

function show(record: string | null) {
  open = record;
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/**
 * Client Portal Review 3 R13: a page with one record on it says its name, so Contact Support can
 * offer to mention it. It stays in this page's memory: nothing is sent or put in the address, and
 * leaving the page forgets it. Null while the record loads.
 */
export function useSupportRecord(record: string | null): void {
  useEffect(() => {
    if (!record) return;
    show(record);
    return () => show(null);
  }, [record]);
}

/** The record Contact Support may offer to mention now. */
export const useOpenSupportRecord = (): string | null =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
