'use client';

import Image from 'next/image';
import { usePortal } from '../../layout';
import lvpLogo from './lvp-logo.png';

/**
 * The firm's logo as its portal shows it: the logo from its branding settings, LVP's own file
 * until LVP uploads one, else the firm's name. Client Portal Review 3 R10: the invoice preview
 * shows it too.
 */
export function FirmLogo({ className = 'h-16 w-auto object-contain' }: { className?: string }) {
  const { business, branding } = usePortal();
  if (branding.logoUrl) {
    return (
      <Image
        unoptimized
        src={branding.logoUrl}
        alt={business.name}
        width={176}
        height={56}
        className={className}
      />
    );
  }
  if (business.slug === 'lvp') {
    return <Image src={lvpLogo} alt={business.name} sizes="192px" className={className} />;
  }
  return <>{business.name}</>;
}
