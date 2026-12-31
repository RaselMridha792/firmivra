'use client';

import { PublicInquiry, SUPPORT_CATEGORIES } from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';

const EMPTY = { name: '', email: '', category: '', message: '', website: '' };
type Field = keyof typeof EMPTY;
/** The endpoint takes 2,000 characters; the page the visitor wrote from is added at the end. */
const MESSAGE_MAX = 1_700;

/**
 * Firmivra support on the public package pages: a form in place of an email address (Octavia,
 * Dec 31). It sends the website's own support request (POST /public/inquiries), with its limits
 * and its hidden field for bots.
 */
export function SupportForm() {
  const { business } = usePortal();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [sent, setSent] = useState(false);
  const send = useApiMutation((body: PublicInquiry) => api.publicInquiries.create(body), {});
  const set = (field: Field) => (event: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [field]: event.target.value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  function submit() {
    if (send.isPending) return;
    const message = form.message.trim();
    const parsed = PublicInquiry.safeParse({
      kind: 'SUPPORT',
      name: form.name,
      email: form.email,
      category: form.category,
      message: message && `${message}\n\nSent from a package page of ${business.name}.`,
      website: form.website,
    });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as Field] ??= issue.message;
      setErrors(next);
      return;
    }
    send.mutate(parsed.data, {
      onSuccess: () => {
        setOpen(false);
        setForm(EMPTY);
        setSent(true);
      },
    });
  }

  return (
    <div className="mt-2">
      {sent ? (
        <p role="status" className="mb-2 text-sm text-text" data-testid="support-sent">
          Your request was sent. Firmivra support will answer by email.
        </p>
      ) : null}
      <Button
        variant="secondary"
        onClick={() => {
          setSent(false);
          setErrors({});
          send.reset();
          setOpen(true);
        }}
      >
        Contact Firmivra Support
      </Button>
      <Modal
        open={open}
        title="Contact Firmivra Support"
        subtitle={`For help with this website. For questions about services or prices, contact ${business.name}.`}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={send.isPending} onClick={submit}>
              {send.isPending ? 'Sending…' : 'Send Request'}
            </Button>
          </>
        }
      >
        <form
          noValidate
          className="flex flex-col gap-3"
          data-testid="support-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Input
            label="Your name *"
            autoComplete="name"
            maxLength={120}
            value={form.name}
            error={errors.name}
            onChange={set('name')}
          />
          <Input
            label="Your email *"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={form.email}
            error={errors.email}
            onChange={set('email')}
          />
          <Select
            label="Topic *"
            value={form.category}
            error={errors.category}
            onChange={set('category')}
            options={[
              { value: '', label: 'Choose a topic' },
              ...Object.entries(SUPPORT_CATEGORIES).map(([value, label]) => ({ value, label })),
            ]}
          />
          <Textarea
            label="How can we help? *"
            hint="Please don’t include tax IDs, passwords or bank numbers."
            rows={5}
            maxLength={MESSAGE_MAX}
            value={form.message}
            error={errors.message}
            onChange={set('message')}
          />
          {/* People never see this; a bot that fills it is answered and not kept. */}
          <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
            <label>
              Website
              <input
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={set('website')}
              />
            </label>
          </div>
          {send.error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(send.error, {
                RATE_LIMITED: 'Too many requests were sent from here. Please try again later.',
              })}
            </p>
          ) : null}
        </form>
      </Modal>
    </div>
  );
}
