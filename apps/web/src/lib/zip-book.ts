'use client';

import { parseZipBook, setZipBook, zipBook } from '@firmivra/types';
import { useCallback, useEffect, useState } from 'react';

// Clients Review 3 R03 (city, Dec 26): the ZIP, city and state list (GeoNames, CC BY 4.0, about
// 200 KB compressed) is its own chunk, loaded once when an address form opens. Until it loads, or
// if it fails to, the forms check only the ZIP's prefix and the server checks the rest on save.

let loading: Promise<void> | undefined;

/** Loads the ZIP book once; a failed load is tried again on the next call. */
export function loadZipBook(
  load: () => Promise<{ ZIP_DATA: string }> = () => import('@firmivra/types/zip-data'),
): Promise<void> {
  loading ??= load().then(
    ({ ZIP_DATA }) => setZipBook(parseZipBook(ZIP_DATA)),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

export type ZipBookStatus = 'loading' | 'ready' | 'failed';

/** The ZIP book's state for a form, and Try again after a failed load. */
export function useZipBook(): { status: ZipBookStatus; retry: () => void } {
  const [status, setStatus] = useState<ZipBookStatus>(() => (zipBook() ? 'ready' : 'loading'));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadZipBook().then(
      () => live && setStatus('ready'),
      () => live && setStatus('failed'),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);
  return { status, retry };
}
