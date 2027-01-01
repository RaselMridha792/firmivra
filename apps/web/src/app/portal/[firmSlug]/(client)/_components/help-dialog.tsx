'use client';

import { Button, Checkbox, Modal } from '@firmivra/ui';
import { CircleHelp } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useMe } from '../../../../../components/signed-in';
import { ButtonLink } from '../../(public)/_components/button-link';
import { MyContactCard, useAppointmentsAllowed, useMessagesAllowed } from './my-contact';
import { keepReference, supportHref, supportPage } from './support-context';
import { useOpenSupportRecord } from './support-record';

/**
 * Client Portal Review 3 R13: Help, beside Log Out on every portal page, opens Contact Support: the
 * firm's offices as it shows them, and Send a Message and Book Appointment where the firm allows.
 * Send a Message starts a message naming this page, and the record open on it only when the client
 * ticks that; nothing private is attached.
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
  const { me } = useMe();
  const page = supportPage(usePathname(), slug);
  const record = useOpenSupportRecord();
  const [withReference, setWithReference] = useState(false);
  return (
    <Modal
      open={open}
      title="Contact Support"
      subtitle="Our team is here for you."
      onClose={onClose}
    >
      {/* Only while open: a closed dialog leaves no hidden copy of the firm's contact lines. */}
      {open ? (
        <div data-testid="help-dialog" className="grid gap-4">
          <MyContactCard slug={slug} />
          {messages || booking ? (
            <div className="grid gap-2">
              {messages ? (
                <>
                  <p className="text-sm text-text">
                    Your message will say you need help with{' '}
                    <strong className="text-heading">{page}</strong>. You can change it before you
                    send it.
                  </p>
                  {record ? (
                    <Checkbox
                      label={`Also mention ${record}`}
                      checked={withReference}
                      onChange={(e) => setWithReference(e.target.checked)}
                    />
                  ) : null}
                  <ButtonLink
                    href={supportHref(slug, page, record !== null && withReference)}
                    onClick={() => {
                      if (record && withReference) {
                        keepReference(window.sessionStorage, slug, me.user.id, record);
                      }
                      onClose();
                    }}
                  >
                    Send a Message
                  </ButtonLink>
                </>
              ) : null}
              {booking ? (
                <ButtonLink href={`/${slug}/appointments`} onClick={onClose}>
                  Book Appointment
                </ButtonLink>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

/** Client Portal Review 3 R13: Contact Support where a client looks for it (Home, My Services). */
export function ContactSupportButton({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        className="border-firm-primary text-firm-text hover:bg-folder-surface"
        onClick={() => setOpen(true)}
        data-testid="contact-support"
      >
        <CircleHelp aria-hidden className="size-4" /> Contact Support
      </Button>
      <HelpDialog slug={slug} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
