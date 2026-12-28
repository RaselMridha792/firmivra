'use client';

import { ArrowRight, Check, Clock, ShieldCheck, X } from '@phosphor-icons/react';
import { ApiRequestError, type DemoTimeOfDay, type DemoTimeZone } from '@firmivra/types';
import { Button, Input, Select } from '@firmivra/ui';
import Image from 'next/image';
import {
  createContext,
  type ReactNode,
  useCallback,
  use,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api } from '../../../lib/api';
import {
  checkDemoForm,
  type DemoFieldErrors,
  type DemoForm,
  demoSelection,
  EMPTY_DEMO_FORM,
  TIME_OF_DAY_LABELS,
  TIME_ZONE_LABELS,
  TIME_ZONE_OPTIONS,
} from '../../../lib/schedule-demo';
import demoIcon from './art/footer/demo.svg';

export const SCHEDULE_DEMO_DIALOG_ID = 'schedule-demo-dialog';

const OpenContext = createContext<(() => void) | null>(null);

/**
 * FIR-70 H07: the website's Schedule Demo dialog, one per page, opened by any ScheduleDemoButton
 * (header, footer, page sections). Two steps: choose a preferred time and add your details, then
 * review and send. Sending keeps it as a Super Admin Leads & CRM demo request
 * (POST /public/demo-requests); the team emails available times.
 */
export function ScheduleDemoProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <OpenContext value={show}>
      {children}
      {open ? <ScheduleDemoDialog onClose={() => setOpen(false)} /> : null}
    </OpenContext>
  );
}

/** A button that opens the Schedule Demo dialog; style it like the place it sits in. */
export function ScheduleDemoButton({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const open = use(OpenContext);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-controls={SCHEDULE_DEMO_DIALOG_ID}
      className={className}
      onClick={() => open?.()}
    >
      {children}
    </button>
  );
}

type Step = 'details' | 'review' | 'sent';

function ScheduleDemoDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>('details');
  const [form, setForm] = useState<DemoForm>(EMPTY_DEMO_FORM);
  const [errors, setErrors] = useState<DemoFieldErrors>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    // The control that opened it gets focus back when it closes, however it closes.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) element.showModal();
    // After the browser's own dialog focus (its first control, the close button): the first field.
    const frame = requestAnimationFrame(() =>
      element.querySelector<HTMLElement>('select, input')?.focus(),
    );
    return () => {
      cancelAnimationFrame(frame);
      if (element.open) element.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // A new step moves focus to its heading, so a screen reader reads where the visitor is.
  const firstStepRef = useRef(true);
  useEffect(() => {
    if (firstStepRef.current) {
      firstStepRef.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const set = <K extends keyof DemoForm>(key: K, value: DemoForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const review = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = checkDemoForm(form);
    if (!checked.ok) {
      setErrors(checked.errors);
      const first = (['timeOfDay', 'timeZone', 'name', 'email', 'phone'] as const).find(
        (k) => checked.errors[k],
      );
      if (first) document.getElementById(`schedule-demo-${first}`)?.focus();
      return;
    }
    setSendError(null);
    setStep('review');
  };

  const send = async () => {
    const checked = checkDemoForm(form);
    if (!checked.ok) {
      setErrors(checked.errors);
      setStep('details');
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      await api.publicDemoRequests.create(checked.body);
      setStep('sent');
    } catch (error) {
      setSendError(
        error instanceof ApiRequestError && error.status === 429
          ? 'Too many requests. Please try again later.'
          : 'Your request could not be sent. Please try again.',
      );
    } finally {
      setSending(false);
    }
  };

  const selection = demoSelection(form);
  const titleId = 'schedule-demo-title';

  return (
    <dialog
      ref={dialogRef}
      id={SCHEDULE_DEMO_DIALOG_ID}
      aria-labelledby={titleId}
      aria-describedby="schedule-demo-intro"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[calc(100%-2rem)] w-[min(calc(100%-2rem),64rem)] overflow-auto rounded-2xl border border-border bg-surface p-0 text-text shadow-lg"
    >
      <div className="relative grid md:grid-cols-[minmax(0,20rem)_1fr]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close demo request form"
          className="absolute top-3 right-3 z-10 inline-flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10 md:text-heading md:hover:bg-subtle"
        >
          <X size={22} weight="bold" aria-hidden />
        </button>

        <aside
          aria-label="About demo requests"
          className="flex flex-col gap-6 bg-linear-to-br from-site-ink via-site-deep to-site-teal p-6 text-white md:p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <Image src={demoIcon} alt="" width={56} height={56} />
            <span className="inline-flex items-center gap-2 rounded-pill bg-white/10 px-3 py-1 text-xs font-bold tracking-eyebrow">
              <span aria-hidden className="size-2 rounded-full bg-site-mint" />
              DEMO REQUEST
            </span>
          </div>
          {step === 'details' ? (
            <>
              <div>
                <p className="text-sm font-bold text-site-mint">Firmivra</p>
                <h3 className="mt-2 text-2xl font-bold">
                  A closer look.
                  <br /> A clearer way forward.
                </h3>
                <p className="mt-3 text-sm text-white/80">
                  Explore the connected workspace experience with a product tour.
                </p>
              </div>
              <ol className="hidden flex-col gap-4 md:flex">
                {[
                  ['Choose a preferred time', 'Choose morning, afternoon or evening.'],
                  ['Add your details', 'Add your contact information.'],
                  ['Get available times', 'The team will email you with options.'],
                ].map(([title, note], i) => (
                  <li key={title} className="flex gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-bold">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <p className="text-sm font-bold">
                      {title}
                      <small className="block text-xs font-normal text-white/75">{note}</small>
                    </p>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <div>
              <p className="text-xs font-bold tracking-eyebrow text-site-mint">YOUR SELECTION</p>
              <p id="schedule-demo-selection" className="mt-2 text-xl font-bold">
                {selection}
              </p>
              <p className="mt-2 text-sm text-white/80">
                Preferred time of day
                <br />
                Not a confirmed appointment
              </p>
            </div>
          )}
          <div className="mt-auto hidden items-center gap-3 text-sm font-bold md:flex">
            <ShieldCheck size={28} aria-hidden />
            <p>
              Your firm. Your workflow.
              <br />
              Connected.
            </p>
          </div>
        </aside>

        <div className="p-6 md:p-8">
          {step === 'details' ? (
            <>
              <p className="pr-10 text-xs font-bold tracking-eyebrow text-site-teal">
                LET’S EXPLORE YOUR WORKFLOW
              </p>
              <h2
                id={titleId}
                ref={headingRef}
                tabIndex={-1}
                className="mt-2 text-3xl font-bold text-heading focus:outline-none"
              >
                Request a demo
              </h2>
              <p id="schedule-demo-intro" className="mt-2 text-muted">
                Choose morning, afternoon or evening and your time zone. The team will email you
                with available demo times.
              </p>
              <form noValidate onSubmit={review} className="mt-6 flex flex-col gap-5">
                <fieldset className="flex flex-col gap-4">
                  <legend className="mb-3 flex items-center gap-3">
                    <StepNumber n={1} />
                    <span className="font-bold text-heading">Choose a preferred time</span>
                    <small className="text-xs text-muted">
                      Time preference and time zone required
                    </small>
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Select
                      id="schedule-demo-timeOfDay"
                      label="Preferred time of day"
                      required
                      value={form.timeOfDay}
                      error={errors.timeOfDay}
                      onChange={(e) => set('timeOfDay', e.target.value as DemoTimeOfDay | '')}
                      options={[
                        { value: '', label: 'Choose a preference' },
                        ...(Object.keys(TIME_OF_DAY_LABELS) as DemoTimeOfDay[]).map((value) => ({
                          value,
                          label: TIME_OF_DAY_LABELS[value],
                        })),
                      ]}
                    />
                    <Select
                      id="schedule-demo-timeZone"
                      label="Time zone"
                      required
                      value={form.timeZone}
                      error={errors.timeZone}
                      onChange={(e) => set('timeZone', e.target.value as DemoTimeZone)}
                      options={TIME_ZONE_OPTIONS}
                    />
                  </div>
                  <p className="text-sm text-muted">
                    Your morning, afternoon or evening preference is interpreted in the time zone
                    you select.
                  </p>
                </fieldset>
                <fieldset className="flex flex-col gap-4">
                  <legend className="mb-3 flex items-center gap-3">
                    <StepNumber n={2} />
                    <span className="font-bold text-heading">Your details</span>
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      id="schedule-demo-name"
                      label="Name"
                      required
                      maxLength={120}
                      autoComplete="name"
                      placeholder="Alex Example"
                      value={form.name}
                      error={errors.name}
                      onChange={(e) => set('name', e.target.value)}
                    />
                    <Input
                      id="schedule-demo-email"
                      label="Email"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="email"
                      placeholder="alex@example.com"
                      value={form.email}
                      error={errors.email}
                      onChange={(e) => set('email', e.target.value)}
                    />
                    <div className="sm:col-span-2">
                      <Input
                        id="schedule-demo-phone"
                        label="Phone (optional)"
                        type="tel"
                        maxLength={40}
                        autoComplete="tel"
                        placeholder="Phone number"
                        value={form.phone}
                        error={errors.phone}
                        onChange={(e) => set('phone', e.target.value)}
                      />
                    </div>
                  </div>
                </fieldset>
                <Availability />
                <div>
                  <Button type="submit">
                    Review request <ArrowRight size={16} weight="bold" aria-hidden />
                  </Button>
                </div>
              </form>
            </>
          ) : step === 'review' ? (
            <>
              <p className="pr-10 text-xs font-bold tracking-eyebrow text-site-teal">
                REVIEW YOUR REQUEST
              </p>
              <h2
                id={titleId}
                ref={headingRef}
                tabIndex={-1}
                className="mt-2 text-3xl font-bold text-heading focus:outline-none"
              >
                Check your request.
              </h2>
              <p id="schedule-demo-intro" className="mt-2 text-muted">
                Here are the details you selected.
              </p>
              <dl className="mt-6 grid gap-x-6 gap-y-4 rounded-xl border border-border bg-subtle p-5 sm:grid-cols-2">
                <Detail
                  term="Preferred time of day"
                  value={form.timeOfDay ? TIME_OF_DAY_LABELS[form.timeOfDay] : ''}
                />
                <Detail term="Time zone" value={TIME_ZONE_LABELS[form.timeZone]} />
                <Detail term="Name" value={form.name.trim()} />
                <Detail term="Email" value={form.email.trim()} />
                <Detail term="Phone" value={form.phone.trim() || 'Not given'} />
              </dl>
              <div className="mt-5">
                <Availability />
              </div>
              {sendError ? (
                <p role="alert" className="mt-4 text-sm font-medium text-danger">
                  {sendError}
                </p>
              ) : null}
              <div className="mt-6 flex flex-wrap gap-3">
                <Button onClick={() => void send()} disabled={sending}>
                  {sending ? 'Sending…' : 'Send request'}
                </Button>
                <Button variant="secondary" onClick={() => setStep('details')} disabled={sending}>
                  Change preference
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-3 pr-10">
                <span
                  aria-hidden
                  className="flex size-9 items-center justify-center rounded-full bg-success-soft text-success"
                >
                  <Check size={20} weight="bold" />
                </span>
                <p className="text-xs font-bold tracking-eyebrow text-site-teal">REQUEST STATUS</p>
              </div>
              <h2
                id={titleId}
                ref={headingRef}
                tabIndex={-1}
                className="mt-3 text-3xl font-bold text-heading focus:outline-none"
              >
                Request sent.
              </h2>
              <p id="schedule-demo-intro" className="mt-2 text-muted">
                The team will email you with available demo times.
              </p>
              <div className="mt-6 flex flex-col gap-4 rounded-xl border border-border bg-subtle p-5">
                <p className="text-sm">
                  <strong className="block text-heading">Your demo request was sent.</strong>
                  The team will email {form.email.trim()} with available demo times.
                </p>
                <p className="text-sm">
                  <strong className="block text-heading">Not a confirmed appointment.</strong>
                  This is a request for available demo times, not a confirmed appointment.
                </p>
              </div>
              <div className="mt-6">
                <Button onClick={onClose}>Close</Button>
              </div>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-action text-xs font-bold text-on-action"
    >
      {String(n).padStart(2, '0')}
    </span>
  );
}

function Availability() {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-info-soft p-3 text-sm text-heading">
      <Clock size={18} className="mt-0.5 shrink-0" aria-hidden />
      <span>This is a request for available demo times, not a confirmed appointment.</span>
    </p>
  );
}

function Detail({ term, value }: { term: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-bold text-muted">{term}</dt>
      <dd className="mt-1 font-semibold wrap-anywhere text-heading">{value}</dd>
    </div>
  );
}
