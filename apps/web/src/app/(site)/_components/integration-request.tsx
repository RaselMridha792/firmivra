'use client';

import { ArrowRight } from '@phosphor-icons/react';
import { Button, Input, Toggle } from '@firmivra/ui';
import { useState } from 'react';
import {
  accountStatus,
  EMPTY_INTEGRATION_REQUEST,
  INTEGRATION_REQUEST_FIELDS,
  integrationRequestBody,
  type IntegrationRequestForm,
} from '../../../lib/site-integration-request';
import {
  CountedTextarea,
  Detail,
  DialogHeading,
  Honeypot,
  SendError,
  SiteDialog,
  useStepFocus,
} from './site-dialog';
import { useInquiryForm } from './use-inquiry-form';

export const INTEGRATIONS_DIALOG_ID = 'integrations-dialog';

/**
 * FIR-70 H08: Request a Custom Integration, beside "Something else in your toolkit?" on the home
 * page. Details, then review, then send: it is kept as a website integration request, shown to
 * Super Admin in Integrations > Requests and Leads & CRM > Website Inquiries.
 */
export function IntegrationRequestButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-controls={INTEGRATIONS_DIALOG_ID}
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-action px-6 font-bold text-on-action shadow-sm hover:bg-action-hover"
      >
        Request a Custom Integration <ArrowRight size={16} weight="bold" aria-hidden />
      </button>
      {open ? <IntegrationRequestDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function IntegrationRequestDialog({ onClose }: { onClose: () => void }) {
  const f = useInquiryForm<IntegrationRequestForm>({
    empty: EMPTY_INTEGRATION_REQUEST,
    build: integrationRequestBody,
    idPrefix: 'integrations',
    order: INTEGRATION_REQUEST_FIELDS,
    what: 'request',
  });
  const headingRef = useStepFocus(f.step);
  const titleId = 'integrations-dialog-title';

  return (
    <SiteDialog
      id={INTEGRATIONS_DIALOG_ID}
      labelledBy={titleId}
      describedBy="integrations-dialog-intro"
      closeLabel="Close integration request"
      onClose={onClose}
    >
      {f.step === 'details' ? (
        <>
          <DialogHeading id={titleId} eyebrow="INTEGRATION REQUEST" headingRef={headingRef}>
            What would you like to connect?
          </DialogHeading>
          <p id="integrations-dialog-intro" className="mt-2 text-muted">
            Describe the product and the connection you need. Custom integrations are subject to
            technical compatibility and service support.
          </p>
          <form noValidate onSubmit={f.submit} className="relative mt-5 flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="integrations-firstName"
                label="First name"
                required
                maxLength={100}
                autoComplete="given-name"
                placeholder="Alex"
                value={f.form.firstName}
                error={f.errors.firstName}
                onChange={(e) => f.set('firstName', e.target.value)}
              />
              <Input
                id="integrations-lastName"
                label="Last name"
                required
                maxLength={100}
                autoComplete="family-name"
                placeholder="Example"
                value={f.form.lastName}
                error={f.errors.lastName}
                onChange={(e) => f.set('lastName', e.target.value)}
              />
              <Input
                id="integrations-email"
                label="Email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                spellCheck={false}
                placeholder="alex@example.com"
                value={f.form.email}
                error={f.errors.email}
                onChange={(e) => f.set('email', e.target.value)}
              />
              <Input
                id="integrations-businessName"
                label="Business name (optional)"
                maxLength={160}
                autoComplete="organization"
                placeholder="Your business, if applicable"
                value={f.form.businessName}
                error={f.errors.businessName}
                onChange={(e) => f.set('businessName', e.target.value)}
              />
            </div>

            <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <legend className="px-1 text-sm font-bold text-heading">Your Firmivra account</legend>
              <div className="flex items-start gap-3">
                <Toggle
                  id="integrations-noAccount"
                  checked={f.form.noAccount}
                  onChange={(on) => f.set('noAccount', on)}
                  label="I don't have a Firmivra account yet"
                  aria-describedby="integrations-no-account-help"
                  aria-controls="integrations-account-field"
                  className="mt-0.5"
                />
                <div>
                  <p aria-hidden className="text-sm font-semibold text-heading">
                    I don&apos;t have a Firmivra account yet
                  </p>
                  <p id="integrations-no-account-help" className="text-sm text-muted">
                    Turn this on to check whether an integration is possible before creating an
                    account.
                  </p>
                </div>
              </div>
              <div id="integrations-account-field" hidden={f.form.noAccount}>
                {f.form.noAccount ? null : (
                  <Input
                    id="integrations-accountEmail"
                    label="Firmivra account email"
                    type="email"
                    required
                    maxLength={254}
                    spellCheck={false}
                    placeholder="Email used for your Firmivra account"
                    hint="This must match the email address on your current Firmivra account."
                    value={f.form.accountEmail}
                    error={f.errors.accountEmail}
                    onChange={(e) => f.set('accountEmail', e.target.value)}
                  />
                )}
              </div>
              <p role="status" className="text-sm text-heading">
                {accountStatus(f.form.noAccount)}
              </p>
            </fieldset>

            <Input
              id="integrations-productName"
              label="Product or platform name"
              required
              maxLength={120}
              placeholder="The tool you would like to connect"
              value={f.form.productName}
              error={f.errors.productName}
              onChange={(e) => f.set('productName', e.target.value)}
            />
            <CountedTextarea
              id="integrations-details"
              label="Product details and desired connection"
              required
              rows={3}
              max={1000}
              placeholder="Explain what the product does and how you want it to connect with Firmivra."
              value={f.form.details}
              error={f.errors.details}
              onChange={(e) => f.set('details', e.target.value)}
            />
            <Input
              id="integrations-websiteUrl"
              label="Product website (optional)"
              type="url"
              maxLength={263}
              placeholder="https://example.com"
              value={f.form.websiteUrl}
              error={f.errors.websiteUrl}
              onChange={(e) => f.set('websiteUrl', e.target.value)}
            />
            <Honeypot value={f.form.website} onChange={(v) => f.set('website', v)} />
            <p className="text-sm text-muted">
              Include the tool, platform and workflow you want to connect.
            </p>
            <div>
              <Button type="submit">
                Review request <ArrowRight size={16} weight="bold" aria-hidden />
              </Button>
            </div>
          </form>
        </>
      ) : f.step === 'review' ? (
        <>
          <DialogHeading id={titleId} eyebrow="REVIEW YOUR REQUEST" headingRef={headingRef}>
            Check your integration request.
          </DialogHeading>
          <p id="integrations-dialog-intro" className="mt-2 text-muted">
            Review the details below, then send your request.
          </p>
          <dl className="mt-6 grid gap-x-6 gap-y-4 rounded-xl border border-border bg-subtle p-5 sm:grid-cols-2">
            <Detail term="Name" value={`${f.form.firstName.trim()} ${f.form.lastName.trim()}`} />
            <Detail term="Email" value={f.form.email.trim()} />
            <Detail term="Business name" value={f.form.businessName.trim() || 'Not included'} />
            <Detail
              term="Firmivra account"
              value={f.form.noAccount ? 'No account yet' : f.form.accountEmail.trim()}
            />
            <Detail term="Product or platform" value={f.form.productName.trim()} />
            <Detail term="Product website" value={f.form.websiteUrl.trim() || 'Not included'} />
            <Detail
              term="Product details and desired connection"
              value={f.form.details.trim()}
              wide
            />
          </dl>
          <SendError message={f.sendError} />
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => void f.send()} disabled={f.sending}>
              {f.sending ? 'Sending…' : 'Send request'}
            </Button>
            <Button variant="secondary" onClick={() => f.setStep('details')} disabled={f.sending}>
              Edit request
            </Button>
          </div>
        </>
      ) : (
        <>
          <DialogHeading id={titleId} eyebrow="REQUEST STATUS" headingRef={headingRef} sent>
            Request sent.
          </DialogHeading>
          <p id="integrations-dialog-intro" className="mt-2 text-muted">
            Thank you. The Firmivra team will reply to {f.form.email.trim()}. A custom integration
            requires a discussion of provider support and feasibility.
          </p>
          <div className="mt-6">
            <Button onClick={onClose}>
              Back to exploring <ArrowRight size={16} weight="bold" aria-hidden />
            </Button>
          </div>
        </>
      )}
    </SiteDialog>
  );
}
