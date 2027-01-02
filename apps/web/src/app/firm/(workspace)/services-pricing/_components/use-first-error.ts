'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * After a save is refused, by the form or by the API, the first field marked invalid takes the
 * focus, in the order the form shows them, once its message is drawn. The form library's own focus
 * misses the fields it has no element for (the category, the base price), so the editor turns it
 * off. `submitCount` is the form's; call `showFirstError` after setting the API's errors.
 */
export function useFirstError(submitCount: number) {
  const formRef = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (submitCount + refusals === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [submitCount, refusals]);
  return { formRef, showFirstError: () => setRefusals((n) => n + 1) };
}
