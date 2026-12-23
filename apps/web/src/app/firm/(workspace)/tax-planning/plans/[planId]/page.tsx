import { redirect } from 'next/navigation';

/**
 * C20 (Review 3 R06): a plan's canonical address. Links from outside the module (a client's
 * Services tab, a task's Related To) point at /tax-planning/plans/{id}; the plan itself lives on
 * its editor, so this opens it there instead of "Page not found".
 */
export default async function Page({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  redirect(`/tax-planning/plans/${encodeURIComponent(planId)}/edit`);
}
