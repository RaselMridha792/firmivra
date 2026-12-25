import type { Metadata } from 'next';
import { PackageCheckoutScreen } from './_components/package-checkout-screen';

export const metadata: Metadata = { title: 'Checkout' };

type Props = {
  params: Promise<{ packageId: string }>;
  searchParams: Promise<{ order?: string | string[] }>;
};

/**
 * /{firm}/packages/{packageId}/checkout (Services & Pricing Review 3 R3/R10, R13): the signed-in
 * client buys one of the firm's packages. With `?order=` it shows that order of theirs again (the
 * address the checkout leaves behind and the confirmation email opens).
 */
export default async function PackageCheckoutPage({ params, searchParams }: Props) {
  const { packageId } = await params;
  const { order } = await searchParams;
  return (
    <PackageCheckoutScreen
      packageId={packageId}
      orderId={typeof order === 'string' && order ? order : null}
    />
  );
}
