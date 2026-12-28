'use client';

import { ArrowRight, Phone } from '@phosphor-icons/react';
import {
  CALLBACK_TIMES,
  CONTACT_TOPICS,
  type CallbackTime,
  type ContactTopic,
} from '@firmivra/types';
import { Button, Input, Select } from '@firmivra/ui';
import { COMPANY } from '../../../../lib/company';
import {
  CALLBACK_FIELDS,
  callbackBody,
  CONTACT_FIELDS,
  contactBody,
  type DepartmentId,
  departmentName,
  EMPTY_CALLBACK_FORM,
  EMPTY_CONTACT_FORM,
  telHref,
  type CallbackForm,
  type ContactForm,
} from '../../../../lib/site-contact';
import {
  CountedTextarea,
  Detail,
  DialogHeading,
  Honeypot,
  SendError,
  SensitiveNote,
  SiteDialog,
  useStepFocus,
} from '../../_components/site-dialog';
import { useInquiryForm } from '../../_components/use-inquiry-form';

export const CONTACT_EMAIL_DIALOG_ID = 'contact-email-dialog';
export const CONTACT_CALL_DIALOG_ID = 'contact-call-dialog';
export const CONTACT_CALLBACK_DIALOG_ID = 'contact-callback-dialog';

/**
 * FIR-70 H12: Contact Us > Email us, the contact form. Details, then review, then send: it is
 * kept as a website inquiry for Super Admin (POST /public/inquiries, kind CONTACT).
 */
export function ContactEmailDialog({ onClose }: { onClose: () => void }) {
  const f = useInquiryForm<ContactForm>({
    empty: EMPTY_CONTACT_FORM,
    build: contactBody,
    idPrefix: 'contact',
    order: CONTACT_FIELDS,
    what: 'inquiry',
  });
  const headingRef = useStepFocus(f.step);
  const titleId = 'contact-form-title';

  return (
    <SiteDialog
      id={CONTACT_EMAIL_DIALOG_ID}
      labelledBy={titleId}
      describedBy="contact-form-intro"
      closeLabel="Close email inquiry"
      onClose={onClose}
    >
      {f.step === 'details' ? (
        <>
          <DialogHeading id={titleId} eyebrow="INQUIRY" headingRef={headingRef}>
            Contact form
          </DialogHeading>
          <p id="contact-form-intro" className="mt-2 text-muted">
            Tell us about your question, your firm’s needs or a workflow you want to improve.
          </p>
          <SensitiveNote>
            Do not enter sensitive client, tax, payroll, financial, identification or account
            information.
          </SensitiveNote>
          <form noValidate onSubmit={f.submit} className="relative mt-5 flex flex-col gap-4">
            <p className="text-sm text-muted">
              Every field is required unless it is marked optional.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="contact-name"
                label="Name"
                required
                maxLength={120}
                autoComplete="name"
                placeholder="Your name"
                value={f.form.name}
                error={f.errors.name}
                onChange={(e) => f.set('name', e.target.value)}
              />
              <Input
                id="contact-firmName"
                label="Firm (optional)"
                maxLength={160}
                autoComplete="organization"
                placeholder="Your firm"
                value={f.form.firmName}
                error={f.errors.firmName}
                onChange={(e) => f.set('firmName', e.target.value)}
              />
              <Input
                id="contact-email"
                label="Email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                placeholder="Your email address"
                hint="Use your preferred contact email."
                value={f.form.email}
                error={f.errors.email}
                onChange={(e) => f.set('email', e.target.value)}
              />
              <Select
                id="contact-topic"
                label="Topic"
                required
                value={f.form.topic}
                error={f.errors.topic}
                onChange={(e) => f.set('topic', e.target.value as ContactTopic | '')}
                options={[
                  { value: '', label: 'Choose a topic' },
                  ...(Object.keys(CONTACT_TOPICS) as ContactTopic[]).map((value) => ({
                    value,
                    label: CONTACT_TOPICS[value],
                  })),
                ]}
              />
            </div>
            <CountedTextarea
              id="contact-message"
              label="Message"
              required
              rows={6}
              max={2000}
              placeholder="Describe your question or priority…"
              hint="Do not include sensitive personal information or client records."
              value={f.form.message}
              error={f.errors.message}
              onChange={(e) => f.set('message', e.target.value)}
            />
            <Honeypot value={f.form.website} onChange={(v) => f.set('website', v)} />
            <div className="flex flex-wrap gap-3">
              <Button type="submit">
                Review inquiry <ArrowRight size={16} weight="bold" aria-hidden />
              </Button>
              <Button variant="ghost" onClick={f.clear}>
                Clear fields
              </Button>
            </div>
          </form>
        </>
      ) : f.step === 'review' ? (
        <>
          <DialogHeading id={titleId} eyebrow="INQUIRY REVIEW" headingRef={headingRef}>
            Check your inquiry.
          </DialogHeading>
          <p id="contact-form-intro" className="mt-2 text-muted">
            Review the details below, then send your inquiry.
          </p>
          <dl className="mt-6 grid gap-x-6 gap-y-4 rounded-xl border border-border bg-subtle p-5 sm:grid-cols-2">
            <Detail term="Name" value={f.form.name.trim()} />
            <Detail term="Firm" value={f.form.firmName.trim() || 'Not included'} />
            <Detail term="Email" value={f.form.email.trim()} />
            <Detail term="Topic" value={f.form.topic ? CONTACT_TOPICS[f.form.topic] : ''} />
            <Detail term="Message" value={f.form.message.trim()} wide />
          </dl>
          <SendError message={f.sendError} />
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => void f.send()} disabled={f.sending}>
              {f.sending ? 'Sending…' : 'Send inquiry'}
            </Button>
            <Button variant="secondary" onClick={() => f.setStep('details')} disabled={f.sending}>
              Edit inquiry
            </Button>
          </div>
        </>
      ) : (
        <>
          <DialogHeading id={titleId} eyebrow="INQUIRY STATUS" headingRef={headingRef} sent>
            Inquiry sent.
          </DialogHeading>
          <p id="contact-form-intro" className="mt-2 text-muted">
            Thank you. The Firmivra team will reply to {f.form.email.trim()}.
          </p>
          <div className="mt-6">
            <Button onClick={onClose}>Back to contact options</Button>
          </div>
        </>
      )}
    </SiteDialog>
  );
}

/** FIR-70 H12: a department's phone details, with the number to call. */
export function ContactCallDialog({
  department,
  onClose,
}: {
  department: DepartmentId;
  onClose: () => void;
}) {
  const name = departmentName(department);
  return (
    <SiteDialog
      id={CONTACT_CALL_DIALOG_ID}
      labelledBy="contact-call-department contact-call-title"
      describedBy="contact-call-note"
      closeLabel="Close phone details"
      onClose={onClose}
      size="sm"
    >
      <span
        aria-hidden
        className="flex size-12 items-center justify-center rounded-full bg-brand-50 text-action"
      >
        <Phone size={24} weight="bold" />
      </span>
      <p
        id="contact-call-department"
        className="mt-4 text-xs font-bold tracking-eyebrow text-site-teal uppercase"
      >
        {name} · Phone details
      </p>
      <h2 id="contact-call-title" className="mt-2 text-2xl font-bold text-heading">
        Call Firmivra.
      </h2>
      <p className="mt-3 text-3xl font-extrabold text-heading">{COMPANY.phone}</p>
      <p id="contact-call-note" className="mt-3 text-muted">
        You can use this number to contact Firmivra.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <a
          href={telHref(COMPANY.phone)}
          className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-5 font-semibold text-on-action hover:bg-action-hover"
        >
          <Phone size={18} weight="bold" aria-hidden />
          Call {COMPANY.phone}
        </a>
        <Button variant="secondary" onClick={onClose}>
          Back to contact options
        </Button>
      </div>
    </SiteDialog>
  );
}

/**
 * FIR-70 H12: Request a Call. Details, then review, then send: it is kept as a website inquiry
 * for Super Admin (POST /public/inquiries, kind CALLBACK).
 */
export function ContactCallbackDialog({ onClose }: { onClose: () => void }) {
  const f = useInquiryForm<CallbackForm>({
    empty: EMPTY_CALLBACK_FORM,
    build: callbackBody,
    idPrefix: 'contact-callback',
    order: CALLBACK_FIELDS,
    what: 'callback request',
  });
  const headingRef = useStepFocus(f.step);
  const titleId = 'contact-callback-title';

  const time = f.form.preferredTime ? CALLBACK_TIMES[f.form.preferredTime] : 'No preference';

  return (
    <SiteDialog
      id={CONTACT_CALLBACK_DIALOG_ID}
      labelledBy={titleId}
      describedBy="contact-callback-notice"
      closeLabel="Close callback request"
      onClose={onClose}
      size="sm"
    >
      {f.step === 'details' ? (
        <>
          <DialogHeading id={titleId} eyebrow="CALLBACK REQUEST" headingRef={headingRef}>
            Request a callback.
          </DialogHeading>
          <p id="contact-callback-notice" className="mt-2 text-muted">
            Enter your contact details and preferred time.
          </p>
          <form noValidate onSubmit={f.submit} className="relative mt-5 flex flex-col gap-4">
            <Input
              id="contact-callback-name"
              label="Name"
              required
              maxLength={120}
              autoComplete="name"
              placeholder="Your name"
              value={f.form.name}
              error={f.errors.name}
              onChange={(e) => f.set('name', e.target.value)}
            />
            <Input
              id="contact-callback-phone"
              label="Phone"
              type="tel"
              required
              maxLength={30}
              autoComplete="tel"
              placeholder="770-238-9815"
              hint="Include your area code and, if applicable, country code."
              value={f.form.phone}
              error={f.errors.phone}
              onChange={(e) => f.set('phone', e.target.value)}
            />
            <Input
              id="contact-callback-email"
              label="Email (optional)"
              type="email"
              maxLength={254}
              autoComplete="email"
              placeholder="Your email address"
              value={f.form.email}
              error={f.errors.email}
              onChange={(e) => f.set('email', e.target.value)}
            />
            <Select
              id="contact-callback-preferredTime"
              label="Preferred time (optional)"
              value={f.form.preferredTime}
              onChange={(e) => f.set('preferredTime', e.target.value as CallbackTime | '')}
              options={[
                { value: '', label: 'No preference' },
                ...(Object.keys(CALLBACK_TIMES) as CallbackTime[]).map((value) => ({
                  value,
                  label: CALLBACK_TIMES[value],
                })),
              ]}
            />
            <Honeypot value={f.form.website} onChange={(v) => f.set('website', v)} />
            <div className="flex flex-wrap gap-3">
              <Button type="submit">
                Review callback request <ArrowRight size={16} weight="bold" aria-hidden />
              </Button>
              <Button variant="ghost" onClick={f.clear}>
                Clear fields
              </Button>
            </div>
          </form>
        </>
      ) : f.step === 'review' ? (
        <>
          <DialogHeading id={titleId} eyebrow="REVIEW" headingRef={headingRef}>
            Check your callback request.
          </DialogHeading>
          <p id="contact-callback-notice" className="mt-2 text-muted">
            Review the details below, then send your request.
          </p>
          <dl className="mt-6 grid gap-4 rounded-xl border border-border bg-subtle p-5">
            <Detail term="Name" value={f.form.name.trim()} />
            <Detail term="Phone" value={f.form.phone.trim()} />
            <Detail term="Email" value={f.form.email.trim() || 'Not included'} />
            <Detail term="Preferred time" value={time} />
          </dl>
          <SendError message={f.sendError} />
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => void f.send()} disabled={f.sending}>
              {f.sending ? 'Sending…' : 'Send callback request'}
            </Button>
            <Button variant="secondary" onClick={() => f.setStep('details')} disabled={f.sending}>
              Edit request
            </Button>
          </div>
        </>
      ) : (
        <>
          <DialogHeading id={titleId} eyebrow="REQUEST STATUS" headingRef={headingRef} sent>
            Callback request sent.
          </DialogHeading>
          <p id="contact-callback-notice" className="mt-2 text-muted">
            The Firmivra team will call {f.form.phone.trim()}
            {f.form.preferredTime ? ` in the ${time.toLowerCase()}` : ''}.
          </p>
          <div className="mt-6">
            <Button onClick={onClose}>Back to contact options</Button>
          </div>
        </>
      )}
    </SiteDialog>
  );
}
