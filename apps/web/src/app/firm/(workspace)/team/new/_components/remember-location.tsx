'use client';

import { useEffect } from 'react';
import { api } from '../../../../../../lib/api';
import { keepManagerReturn } from '../../../../../../lib/manager-return';
import { useApiQuery } from '../../../../../../lib/query';

/** LOC-Edit-06: Create Staff was opened for a new manager of this location: kept for the way back. */
export function RememberLocation({ id }: { id: string }) {
  const { data } = useApiQuery(['locations', 'one', id], () => api.locations.get(id));
  useEffect(() => {
    if (data) keepManagerReturn(data);
  }, [data]);
  return null;
}
