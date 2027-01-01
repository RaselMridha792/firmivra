'use client';

import { StaffAccountInput } from '@firmivra/types';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { STAFF_ERRORS } from './wizard-parts';

/**
 * A work email that a member or an open invitation of this firm already has, said on its own field
 * when leaving it. The API still decides when the record is saved; a failed check says nothing.
 */
export function useTakenEmail(value: string) {
  const email = value.trim().toLowerCase();
  const [taken, setTaken] = useState('');
  return {
    error: taken !== '' && taken === email ? STAFF_ERRORS.DUPLICATE_EMAIL : undefined,
    /** The API refused this email: the field says so. */
    mark: () => setTaken(email),
    check: async (): Promise<boolean> => {
      if (!StaffAccountInput.shape.email.safeParse(email).success) return false;
      const found = await api.staff.list({ search: email, pageSize: 100 }).then(
        (page) => page.items.some((m) => m.email.toLowerCase() === email),
        () => false,
      );
      if (found) setTaken(email);
      return found;
    },
  };
}
