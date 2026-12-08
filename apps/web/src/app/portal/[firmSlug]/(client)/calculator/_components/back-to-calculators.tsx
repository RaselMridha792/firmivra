import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';

/**
 * Client Portal Review 3 R14: every calculator leads back to the list of calculators, the portal's
 * own (`/{firm}/calculator`) or, signed out, the public one (`/{firm}/calculators`).
 */
export function BackToCalculators({ slug, publicPage }: { slug: string; publicPage: boolean }) {
  return (
    <Link
      href={`/${slug}/${publicPage ? 'calculators' : 'calculator'}`}
      className="inline-flex w-fit items-center gap-2 text-link underline"
    >
      <ArrowLeft aria-hidden className="size-4" /> Back to Calculators
    </Link>
  );
}
