'use client';

import { formatTaxId, type RevealedTaxId, type TaxIdField } from '@firmivra/types';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/errors';

/** How long a full number stays on screen before it is masked again. */
export const TAX_ID_SHOWN_MS = 60_000;

const LABEL: Record<TaxIdField, string> = { ssn: 'SSN', ein: 'EIN' };

/** The API's own plain text for each refusal, so the screen says what the API says. */
const ERRORS: Record<string, string> = {
  TAX_ID_FULL_VIEW_DENIED: 'Only the Owner, an Admin or a Tax Preparer can see the full number.',
  ENCRYPTION_UNAVAILABLE: "The full number can't be shown right now. Try again later.",
  NOT_FOUND: 'No full number is on file.',
};

/**
 * Tax Returns F31/F32: a masked SSN or EIN, with Show for a member whose role may see it in full
 * (`allowed`: the record's `taxIdFullViewAllowed`). Show asks the API for one view (audited
 * there); the number stays only in this component's state: never in the query cache, the
 * address, storage or a log. It is masked again by Hide, after 60 seconds, when the tab is hidden
 * and when the page is left (the component unmounts). Without `allowed`, only the masked value,
 * as before.
 */
export function TaxIdReveal({
  field,
  masked,
  allowed,
  reveal,
  label = LABEL[field],
}: {
  field: TaxIdField;
  /** What is shown today: the last 4 behind dots. */
  masked: string;
  allowed: boolean | undefined;
  reveal: () => Promise<RevealedTaxId>;
  /** The number's name in the buttons' accessible names ("Show full SSN"). */
  label?: string;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);

  const hide = () => {
    clearTimeout(timerRef.current);
    setShown(null);
  };

  useEffect(() => {
    mountedRef.current = true;
    const onHidden = () => {
      if (!document.hidden) return;
      clearTimeout(timerRef.current);
      setShown(null);
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      mountedRef.current = false;
      clearTimeout(timerRef.current);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, []);

  const show = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await reveal();
      if (!mountedRef.current) return;
      setShown(formatTaxId(field, out.value));
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(hide, TAX_ID_SHOWN_MS);
    } catch (e) {
      if (mountedRef.current) setError(errorMessage(e, ERRORS));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (!allowed) return <>{masked}</>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span
        data-testid={`tax-id-${field}`}
        className={shown ? 'font-mono tabular-nums' : undefined}
      >
        {shown ?? masked}
      </span>
      <button
        type="button"
        className="min-h-8 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-text hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:text-muted"
        aria-label={`${shown ? 'Hide' : 'Show'} full ${label}`}
        disabled={busy}
        onClick={shown ? hide : () => void show()}
      >
        {shown ? 'Hide' : busy ? 'Showing…' : 'Show'}
      </button>
      {error ? (
        <span role="alert" className="basis-full text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
