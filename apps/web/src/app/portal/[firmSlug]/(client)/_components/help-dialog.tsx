'use client';

import { Modal } from '@firmivra/ui';
import { ButtonLink } from '../../(public)/_components/button-link';
import { MyContactCard, useAppointmentsAllowed, useMessagesAllowed } from './my-contact';

/**
 * Client Portal Review 3 R13: Help, beside Log Out on every portal page, opens Contact Support: the
 * firm's offices as it shows them, and Send a Message and Book Appointment where the firm allows.
 */
export function HelpDialog({
  slug,
  open,
  onClose,
}: {
  slug: string;
  open: boolean;
  onClose: () => void;
}) {
  const messages = useMessagesAllowed(slug);
  const booking = useAppointmentsAllowed(slug);
  return (
    <Modal
      open={open}
      title="Contact Support"
      subtitle="Our team is here for you."
      onClose={onClose}
    >
      <div data-testid="help-dialog" className="grid gap-4">
        <MyContactCard slug={slug} />
        {messages || booking ? (
          <div className="grid gap-2">
            {messages ? (
              <ButtonLink href={`/${slug}/messages`} onClick={onClose}>
                Send a Message
              </ButtonLink>
            ) : null}
            {booking ? (
              <ButtonLink href={`/${slug}/appointments`} onClick={onClose}>
                Book Appointment
              </ButtonLink>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
