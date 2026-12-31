'use client';

import { zipCityCheck, type ZipCityWarning } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { useState } from 'react';
import { useZipBook, type ZipBookStatus } from '../../../../../lib/zip-book';

/** What useZipCity tells a client form about its address's city. */
export interface ZipCity {
  /** False when the form has nothing to check (Edit with no address change). */
  active: boolean;
  status: ZipBookStatus;
  retry: () => void;
  /** The city differs from the ZIP's listed place (only once the ZIP list has loaded). */
  warning: ZipCityWarning | undefined;
  /** The user kept this city for this ZIP and state (sent as `confirmCity`). */
  confirmed: boolean;
  keep: () => void;
}

/**
 * Clients Review 3 R03 (city, the lead's answer of Dec 26), for Add New Client and Edit: a city
 * other than the place the ZIP code list gives for the ZIP asks the user to use the listed city or
 * keep theirs (one ZIP can have several accepted names). Keeping it lasts until the ZIP, state or
 * city changes. `active` false (Edit with no address change) checks nothing.
 */
export function useZipCity(zip: string, state: string, city: string, active = true): ZipCity {
  const { status, retry } = useZipBook();
  const [kept, setKept] = useState<string | null>(null);
  const key = `${zip.trim()}|${state.trim().toUpperCase()}|${city.trim()}`;
  const warning = active && status === 'ready' ? zipCityCheck(zip, state, city) : undefined;
  return {
    active,
    status,
    retry,
    warning,
    confirmed: Boolean(warning) && kept === key,
    keep: () => setKept(key),
  };
}

/**
 * Under the address: Use the listed city or Keep the typed one; once kept, a note that it was;
 * and if the ZIP code list didn't load, says so with Try again (what was typed stays, and the
 * server checks the address on save).
 */
export function ZipCityNotice({
  check,
  city,
  onUse,
  onKeep,
}: {
  check: ZipCity;
  city: string;
  onUse: (listedCity: string) => void;
  onKeep: () => void;
}) {
  if (check.active && check.status === 'failed') {
    return (
      <div
        role="status"
        data-testid="zip-list-failed"
        className="flex flex-wrap items-center gap-3 text-sm text-muted sm:col-span-2"
      >
        <span>
          We couldn&apos;t load the ZIP code list, so the city and ZIP code are checked when you
          save. What you typed is kept.
        </span>
        <Button type="button" variant="secondary" onClick={check.retry}>
          Try again
        </Button>
      </div>
    );
  }
  const warning = check.warning;
  if (!warning) return null;
  if (check.confirmed) {
    return (
      <p role="status" data-testid="zip-city-kept" className="text-sm text-muted sm:col-span-2">
        {`You kept ${city.trim()} for this ZIP code (listed as ${warning.listedCity}).`}
      </p>
    );
  }
  return (
    <div
      role="status"
      data-testid="zip-city-check"
      className="flex flex-col gap-3 rounded-control border border-warning bg-warning-soft p-3 sm:col-span-2"
    >
      <p className="text-sm text-text">{warning.message}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={() => onUse(warning.listedCity)}>
          {`Use ${warning.listedCity}`}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            check.keep();
            onKeep();
          }}
        >
          {`Keep ${city.trim()}`}
        </Button>
      </div>
    </div>
  );
}
