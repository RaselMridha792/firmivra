import type { Metadata } from 'next';
import { PackageCheckoutScreen } from './_components/package-checkout-screen';

export const metadata: Metadata = { title: 'Checkout' };

type Props = { params: Promise<{ packageId: string }> };

/**
 * /{firm}/packages/{packageId}/checkout (Services & Pricing Review 3 R3/R10, R13): the signed-in
 * client buys one of the firm's packages.
 */
export default async function PackageCheckoutPage({ params }: Props) {
  const { packageId } = await params;
  return <PackageCheckoutScreen packageId={packageId} />;
}
