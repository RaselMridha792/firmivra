'use client';

import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react';
import { Button, Input } from '@firmivra/ui';
import { useState } from 'react';
import {
  EMPTY_FAQ_QUESTION,
  FAQ_QUESTION_FIELDS,
  faqQuestionBody,
  type FaqQuestionForm,
} from '../../../../lib/site-faq';
import {
  CountedTextarea,
  DialogHeading,
  Honeypot,
  SendError,
  SiteDialog,
  useStepFocus,
} from '../../_components/site-dialog';
import { useInquiryForm } from '../../_components/use-inquiry-form';

export const FAQ_QUESTION_DIALOG_ID = 'faq-question-dialog';

/**
 * FIR-70 H11: the FAQ's closing section and its Ask a Question dialog. The question is sent at
 * once, as the design does, and kept as a website inquiry for Super Admin (POST /public/inquiries,
 * kind FAQ_QUESTION).
 */
export function AskQuestion() {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-labelledby="faq-next-title"
      className="bg-linear-to-br from-site-ink via-site-deep to-site-teal px-6 py-16 text-white"
    >
      <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 md:flex-row md:items-center">
        <div>
          <p className="text-xs font-bold tracking-eyebrow text-site-mint">
            KEEP THE CONVERSATION CONNECTED
          </p>
          <h2 id="faq-next-title" className="mt-3 text-3xl font-extrabold sm:text-4xl">
            Your question deserves a clear answer.
          </h2>
          <p className="mt-4 max-w-xl text-white/85">
            Ask about the platform, your firm’s needs or the next step.
          </p>
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-controls={FAQ_QUESTION_DIALOG_ID}
          onClick={() => setOpen(true)}
          className="inline-flex min-h-12 items-center gap-3 self-start rounded-xl bg-site-mint px-6 font-bold text-on-site-mint shadow-md hover:bg-site-mint-hover focus-visible:outline-white md:self-auto"
        >
          Ask a Question <ArrowUpRight size={16} weight="bold" aria-hidden />
        </button>
      </div>
      {open ? <AskQuestionDialog onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function AskQuestionDialog({ onClose }: { onClose: () => void }) {
  const f = useInquiryForm<FaqQuestionForm>({
    empty: EMPTY_FAQ_QUESTION,
    build: faqQuestionBody,
    idPrefix: 'faq-question',
    order: FAQ_QUESTION_FIELDS,
    what: 'question',
    skipReview: true,
  });
  const headingRef = useStepFocus(f.step);
  const titleId = 'faq-question-title';

  return (
    <SiteDialog
      id={FAQ_QUESTION_DIALOG_ID}
      labelledBy={titleId}
      describedBy="faq-question-intro"
      closeLabel="Close question form"
      onClose={onClose}
    >
      {f.step !== 'sent' ? (
        <>
          <DialogHeading id={titleId} eyebrow="FAQ QUESTION" headingRef={headingRef}>
            What would you like to ask?
          </DialogHeading>
          <p id="faq-question-intro" className="mt-2 text-muted">
            Tell us what you would like to know about Firmivra.
          </p>
          <form noValidate onSubmit={f.submit} className="relative mt-5 flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="faq-question-name"
                label="Name"
                required
                maxLength={120}
                autoComplete="name"
                placeholder="Alex Morgan"
                value={f.form.name}
                error={f.errors.name}
                onChange={(e) => f.set('name', e.target.value)}
              />
              <Input
                id="faq-question-email"
                label="Email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                placeholder="alex@example.com"
                value={f.form.email}
                error={f.errors.email}
                onChange={(e) => f.set('email', e.target.value)}
              />
              <div className="sm:col-span-2">
                <Input
                  id="faq-question-phone"
                  label="Phone (optional)"
                  type="tel"
                  maxLength={40}
                  autoComplete="tel"
                  placeholder="Your phone number"
                  value={f.form.phone}
                  error={f.errors.phone}
                  onChange={(e) => f.set('phone', e.target.value)}
                />
              </div>
            </div>
            <CountedTextarea
              id="faq-question-message"
              label="Your question"
              required
              rows={4}
              max={2000}
              placeholder="Write your question about the Firmivra platform."
              value={f.form.message}
              error={f.errors.message}
              onChange={(e) => f.set('message', e.target.value)}
            />
            <Honeypot value={f.form.website} onChange={(v) => f.set('website', v)} />
            <p className="text-sm text-muted">
              Do not include passwords, sensitive client records or financial information.
            </p>
            <SendError message={f.sendError} />
            <div>
              <Button type="submit" disabled={f.sending}>
                {f.sending ? 'Sending…' : 'Send question'}
                {f.sending ? null : <ArrowRight size={16} weight="bold" aria-hidden />}
              </Button>
            </div>
          </form>
        </>
      ) : (
        <>
          <DialogHeading id={titleId} eyebrow="SUBMISSION STATUS" headingRef={headingRef} sent>
            Question sent.
          </DialogHeading>
          <p id="faq-question-intro" className="mt-2 text-muted">
            Thank you. The Firmivra team will reply to {f.form.email.trim()}.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={f.restart}>Ask another question</Button>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      )}
    </SiteDialog>
  );
}
