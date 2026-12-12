'use client';

import { notFound, useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { AssignedIntake } from './assigned-intake';
import { FORMS } from './forms';
import { legacyIntakeTarget } from './legacy-target';

const INTAKE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One intake form by its id (its email, its portal notice, the list): the form the firm sent. */
export function IntakeFrame() {
  const { firmSlug: slug, form } = useParams<{ firmSlug: string; form: string }>();
  if (INTAKE_ID.test(form)) return <AssignedIntake slug={slug} id={form} />;
  return <LegacyRedirect slug={slug} path={form} />;
}

/** R03: an old per-service address opens the real form or the list, replacing itself in history. */
function LegacyRedirect({ slug, path }: { slug: string; path: string }) {
  const router = useRouter();
  if (!FORMS.some((f) => f.path === path)) notFound();
  const list = useApiQuery(['portal', slug, 'intakes', 'list'], () => api.myIntakes(slug).list());
  const settled = !list.isPending;
  const target = settled ? legacyIntakeTarget(slug, path, list.data ?? []) : null;
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
  return (
    <p role="status" className="text-sm text-muted">
      Opening your intake form…
    </p>
  );
}
