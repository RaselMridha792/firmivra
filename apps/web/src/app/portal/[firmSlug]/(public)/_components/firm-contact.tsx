'use client';

import { Mail, Phone } from 'lucide-react';
import { phoneLabel, telHref } from '../../../../../lib/firm-contact';
import { usePortal } from '../../layout';

/** A phone and an email as links; nothing when neither is set. The card's text colour. */
function ContactLinks({
  phone,
  email,
  testId,
  className = '',
}: {
  phone: string | null;
  email: string | null;
  testId: string;
  className?: string;
}) {
  if (!phone && !email) return null;
  return (
    <ul data-testid={testId} className={`space-y-1 text-sm ${className}`}>
      {phone ? (
        <li>
          <a
            href={telHref(phone)}
            className="inline-flex min-h-8 items-center gap-2 underline-offset-2 hover:underline"
          >
            <Phone aria-hidden className="size-4 shrink-0" />
            {phoneLabel(phone)}
          </a>
        </li>
      ) : null}
      {email ? (
        <li>
          <a
            href={`mailto:${email}`}
            className="inline-flex min-h-8 min-w-0 items-center gap-2 break-all underline-offset-2 hover:underline"
          >
            <Mail aria-hidden className="size-4 shrink-0" />
            {email}
          </a>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * The firm's phone and email from Company Profile (or the main office in Locations), as links
 * inside a "Need Help?" card. Takes the card's text colour; nothing when the firm set neither.
 */
export function FirmContactLinks({ className = '' }: { className?: string }) {
  const { contact } = usePortal();
  return (
    <ContactLinks
      phone={contact.phone}
      email={contact.email}
      testId="firm-contact"
      className={className}
    />
  );
}

/**
 * Prelaunch-N1: Firmivra's own support phone on the public package pages. It comes from the API
 * (System Settings > General, where a Super Admin edits it); an older API sends none, and then the
 * block shows nothing. The support email is never shown: visitors use the support form.
 */
export function PlatformContactLinks({ className = '' }: { className?: string }) {
  const { platformContact } = usePortal();
  return (
    <ContactLinks
      phone={platformContact.phone}
      email={null}
      testId="platform-contact"
      className={className}
    />
  );
}
