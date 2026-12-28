'use client';

import { ArrowRight } from '@phosphor-icons/react';
import { SUPPORT_CATEGORIES, type SupportRequestCategory } from '@firmivra/types';
import { Button, Input, Select } from '@firmivra/ui';
import { createContext, type ReactNode, use, useMemo, useState } from 'react';
import {
  EMPTY_SUPPORT_REQUEST,
  SUPPORT_REQUEST_FIELDS,
  SUPPORT_TOPICS,
  supportCategoryOf,
  supportRequestBody,
  type SupportRequestForm,
} from '../../../../lib/site-support';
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

export const SUPPORT_REQUEST_DIALOG_ID = 'support-request-dialog';

interface SupportContext {
  /** The selected topic tab (an index into SUPPORT_TOPICS). */
  selected: number;
  setSelected: (index: number) => void;
  /** Opens Request Support with this category, or with the selected tab's. */
  open: (category?: SupportRequestCategory) => void;
}

const Context = createContext<SupportContext | null>(null);

/**
 * FIR-70 H13: Help & Support's shared state: the selected topic tab, and the Request Support
 * dialog that the hero, each topic and the closing section open. A request is sent through
 * POST /public/inquiries and kept as a contact inquiry "Support: <category>" for Super Admin.
 */
export function SupportRequestProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState(0);
  const [opened, setOpened] = useState<SupportRequestCategory | '' | null>(null);
  const value = useMemo<SupportContext>(
    () => ({
      selected,
      setSelected,
      open: (category) =>
        setOpened(category ?? supportCategoryOf(SUPPORT_TOPICS[selected]?.id ?? '')),
    }),
    [selected],
  );
  return (
    <Context value={value}>
      {children}
      {opened !== null ? (
        <SupportRequestDialog category={opened} onClose={() => setOpened(null)} />
      ) : null}
    </Context>
  );
}

export function useSupportTopics(): SupportContext {
  const value = use(Context);
  if (!value) throw new Error('useSupportTopics outside SupportRequestProvider');
  return value;
}

/** A Request Support button; without `category` it uses the selected topic tab. */
export function SupportRequestButton({
  category,
  className,
  children,
}: {
  category?: SupportRequestCategory;
  className: string;
  children: ReactNode;
}) {
  const { open } = useSupportTopics();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-controls={SUPPORT_REQUEST_DIALOG_ID}
      className={className}
      onClick={() => open(category)}
    >
      {children}
    </button>
  );
}

function SupportRequestDialog({
  category,
  onClose,
}: {
  category: SupportRequestCategory | '';
  onClose: () => void;
}) {
  const f = useInquiryForm<SupportRequestForm>({
    empty: { ...EMPTY_SUPPORT_REQUEST, category },
    build: supportRequestBody,
    idPrefix: 'support',
    order: SUPPORT_REQUEST_FIELDS,
    what: 'support request',
  });
  const headingRef = useStepFocus(f.step);
  const titleId = 'support-request-title';
  const categoryLabel = f.form.category ? SUPPORT_CATEGORIES[f.form.category] : '';

  return (
    <SiteDialog
      id={SUPPORT_REQUEST_DIALOG_ID}
      labelledBy={titleId}
      describedBy="support-request-notice"
      closeLabel="Close support request"
      onClose={onClose}
    >
      {f.step === 'details' ? (
        <>
          <DialogHeading id={titleId} eyebrow="SUPPORT REQUEST" headingRef={headingRef}>
            Let’s outline the question.
          </DialogHeading>
          <p id="support-request-notice" className="mt-2 text-muted">
            Choose a category and describe what you need help with.
          </p>
          <SensitiveNote>
            Do not enter passwords, security codes, client tax records or other sensitive personal
            or financial information.
          </SensitiveNote>
          <form noValidate onSubmit={f.submit} className="relative mt-5 flex flex-col gap-4">
            <p className="text-sm text-muted">
              Every field is required unless it is marked optional.
            </p>
            <Select
              id="support-category"
              label="Category"
              required
              value={f.form.category}
              error={f.errors.category}
              onChange={(e) => f.set('category', e.target.value as SupportRequestCategory | '')}
              options={[
                { value: '', label: 'Choose a topic' },
                ...(Object.keys(SUPPORT_CATEGORIES) as SupportRequestCategory[]).map((value) => ({
                  value,
                  label: SUPPORT_CATEGORIES[value],
                })),
              ]}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="support-name"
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
                id="support-email"
                label="Email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                placeholder="Your email address"
                value={f.form.email}
                error={f.errors.email}
                onChange={(e) => f.set('email', e.target.value)}
              />
            </div>
            <CountedTextarea
              id="support-message"
              label="Question"
              required
              rows={5}
              max={2000}
              placeholder="Describe your question and the result you expected…"
              hint="Do not include sensitive information."
              value={f.form.message}
              error={f.errors.message}
              onChange={(e) => f.set('message', e.target.value)}
            />
            <Honeypot value={f.form.website} onChange={(v) => f.set('website', v)} />
            <div className="flex flex-wrap gap-3">
              <Button type="submit">
                Review support request <ArrowRight size={16} weight="bold" aria-hidden />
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
            Check your support request.
          </DialogHeading>
          <p id="support-request-notice" className="mt-2 text-muted">
            Review the details below, then send your request.
          </p>
          <dl className="mt-6 grid gap-x-6 gap-y-4 rounded-xl border border-border bg-subtle p-5 sm:grid-cols-2">
            <Detail term="Category" value={categoryLabel} />
            <Detail term="Name" value={f.form.name.trim()} />
            <Detail term="Email" value={f.form.email.trim()} wide />
            <Detail term="Question" value={f.form.message.trim()} wide />
          </dl>
          <SendError message={f.sendError} />
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => void f.send()} disabled={f.sending}>
              {f.sending ? 'Sending…' : 'Send support request'}
            </Button>
            <Button variant="secondary" onClick={() => f.setStep('details')} disabled={f.sending}>
              Edit request
            </Button>
          </div>
        </>
      ) : (
        <>
          <DialogHeading id={titleId} eyebrow="REQUEST STATUS" headingRef={headingRef} sent>
            Support request sent.
          </DialogHeading>
          <p id="support-request-notice" className="mt-2 text-muted">
            Thank you. The Firmivra team will reply to {f.form.email.trim()}.
          </p>
          <div className="mt-6">
            <Button onClick={onClose}>Back to support</Button>
          </div>
        </>
      )}
    </SiteDialog>
  );
}
