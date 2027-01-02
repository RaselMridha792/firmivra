import type { Metadata } from 'next';
import { AccountStep } from './_components/account-step';
import { RememberLocation } from './_components/remember-location';

export const metadata: Metadata = { title: 'Create staff: Account information' };

export default async function TeamNewPage({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string; managerFor?: string }>;
}) {
  // Save as Draft and Back from step 2 open this step with the draft.
  const { draft, managerFor } = await searchParams;
  return (
    <>
      {typeof managerFor === 'string' ? <RememberLocation id={managerFor} /> : null}
      <AccountStep draftId={typeof draft === 'string' ? draft : undefined} />
    </>
  );
}
