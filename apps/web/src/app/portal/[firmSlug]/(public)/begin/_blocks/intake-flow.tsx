'use client';

import {
  ApiRequestError,
  BEGIN_ONLINE_ERRORS,
  BEGIN_ONLINE_SERVICES,
  type BeginDraft,
  type BeginOnlineForm,
  fillIntakeText,
  type IntakeFormKey,
  type IntakeSignatureInput,
  type IntakeStep,
  type IntakeUpload,
  type LegalAcceptanceInput,
  ShareCampaign,
  intakeStepFields,
  shownIntakeKeys,
  StartBeginDraftRequest,
  UPLOAD_LIMITS,
} from '@firmivra/types';
import { Button, Checkbox, Input, PageContainer } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle, LockKeyhole, Save } from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { FormColorScope } from '../../../../../../components/form-colors';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { portalAuth } from '../../../../../../lib/auth';
import { refreshSession } from '../../../../../../lib/session';
import { uploadFile } from '../../../../../../lib/upload';
import { startFrameBridge } from '../../../../../../lib/frame-bridge';
import { usePortal } from '../../../layout';
import { IntakeStepper, SectionPanel, StepLine, stepperHint } from './form-blocks';
import {
  AgreementPanel,
  type AgreementState,
  agreementSignature,
  emptyAgreement,
  LegalAcceptanceField,
  legalAcceptance,
} from './intake-agreement';
import { type Fill, InfoNote } from './intake-fields';
import { IntakeReview, SubmitBand, UploadedFiles } from './intake-review';
import { StepSections } from './intake-step';
import { NO_LOOK } from './intake-layout';
import { formLook } from './looks';
import { myAppointmentsKey } from '../../../(client)/appointments/_components/shared';
import {
  allAnswers,
  shownTaxYear,
  checkFirmFileSize,
  clearHidden,
  isAddedReview,
  resumeStep,
  issueKey,
  screenValues,
  type ScreenValue,
  type ScreenValues,
  saveIssues,
  stepAnswers,
  stepIssues,
  withoutSigning,
  withReviewStep,
} from './intake-values';
import { returnTypeLabel } from './return-type';

export const draftKey = (slug: string, form: IntakeFormKey) => [
  'begin-online',
  slug,
  form,
  'draft',
];

/** The service's form as its mockups head it: the title with its last two words in orange. */
export function FormHeader({
  title,
  subtitle,
  titleBreak = false,
  eyebrow = false,
  tagline,
  hero,
  heroTail = false,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  /** The accent words on a line of their own (Bookkeeping's mockup). */
  titleBreak?: boolean | undefined;
  /** The words before "Intake Form" as a spaced line over it (Payroll's mockup). */
  eyebrow?: boolean | undefined;
  /** A second line under the subtitle. */
  tagline?: string | undefined;
  /** Set left: the title, this bold tagline, and the subtitle under it. */
  hero?: string | undefined;
  /** The title's last two words as a spaced line under the rest. */
  heroTail?: boolean | undefined;
  children?: ReactNode;
}) {
  const words = title.split(' ');
  const tail = words.length > 2 ? words.splice(-2).join(' ') : '';
  if (hero !== undefined) {
    // The subtitle without the tagline it may open with (it is already the bold line above).
    const plain = (text: string) => text.replace(/’/g, "'");
    const rest =
      subtitle && hero && plain(subtitle).startsWith(plain(hero))
        ? subtitle.slice(hero.length).trim()
        : subtitle;
    return (
      <header className="mb-3 max-w-xl">
        <h1 className="font-display text-4xl leading-tight font-bold text-heading sm:text-5xl">
          {heroTail && tail ? (
            <>
              {words.join(' ')}{' '}
              <span className="mt-1 block font-sans text-2xl font-semibold tracking-brand uppercase">
                {tail}
              </span>
              <span aria-hidden="true" className="mt-2 block h-1 w-16 rounded-pill bg-accent" />
            </>
          ) : (
            title
          )}
        </h1>
        {hero && (
          <p className="mt-2 font-display text-2xl leading-tight font-bold text-heading">{hero}</p>
        )}
        {rest && <p className="mt-1 text-base text-heading">{rest}</p>}
        {children}
      </header>
    );
  }
  if (eyebrow && tail) {
    return (
      <header className="mb-3 text-center">
        {/* The dots are drawn beside the heading, so its text is the form's title alone. */}
        <p
          aria-hidden="true"
          className="mb-1 flex items-center justify-center gap-2 text-sm font-semibold tracking-eyebrow text-heading uppercase"
        >
          <span className="text-accent">·</span>
          {words.join(' ')}
          <span className="text-accent">·</span>
        </p>
        <h1 className="font-display text-4xl leading-none font-bold text-heading sm:text-6xl">
          <span className="sr-only">{words.join(' ')} </span>
          {tail}
        </h1>
        {subtitle && <p className="mt-1 text-lg text-heading">{subtitle}</p>}
        {tagline && <p className="text-sm text-heading">{tagline}</p>}
        {children}
      </header>
    );
  }
  return (
    <header className="mb-3 text-center">
      <h1
        className={`font-display text-3xl font-bold text-heading sm:text-5xl ${titleBreak ? 'leading-none' : 'leading-tight'}`}
      >
        {words.join(' ')}{' '}
        {tail && <span className={`text-accent ${titleBreak ? 'block' : ''}`}>{tail}</span>}
      </h1>
      {subtitle && <p className="mx-auto mt-1 max-w-2xl text-sm">{subtitle}</p>}
      <div className="mx-auto mt-2 flex max-w-2xl items-center justify-center gap-2 rounded-control bg-folder-surface px-3 py-1 text-sm">
        <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
        <p>
          This is a <strong>secure and encrypted form.</strong> Your information is protected using
          industry-standard encryption.
        </p>
      </div>
      {children}
    </header>
  );
}

/** A step's navy band: its number in an accent circle, its title and its subtitle. */
export function StepBanner({
  number,
  title,
  subtitle,
}: {
  number: number;
  title: string;
  subtitle: string | undefined;
}) {
  return (
    <div
      data-testid="step-banner"
      className="mb-3 flex items-center gap-4 rounded-card bg-navigation px-4 py-3 text-on-action"
    >
      <span
        aria-hidden="true"
        className="grid size-14 shrink-0 place-items-center rounded-full bg-action font-display text-4xl leading-none font-bold text-(--color-step-number,var(--color-heading)) lining-nums"
      >
        {number}
      </span>
      <div className="min-w-0">
        {/* Intake guide B TP-01.2: the step's heading, also for a screen reader. */}
        <h2 className="font-display text-2xl leading-tight font-bold sm:text-3xl">{title}</h2>
        {subtitle && <p className="text-sm">{subtitle}</p>}
      </div>
    </div>
  );
}

/**
 * A Begin Online service page (/{firm}/begin/{service}): the form from its definition. Without a
 * draft in this browser it opens with "Let's get started" (name and email start the draft); then
 * the steps, saved as the person moves between them, the review with Edit links, the agreement
 * and the submit, which opens the success page.
 */
export function IntakePage({
  firmSlug,
  form,
  className = '',
}: {
  firmSlug: string;
  form: IntakeFormKey;
  className?: string;
}) {
  const client = api.beginOnline(firmSlug);
  const draft = useApiQuery(draftKey(firmSlug, form), async (): Promise<DraftState> => {
    try {
      return await client.get(form);
    } catch (e) {
      // No draft in this browser, or the one it has was sent or has expired: start a new one.
      if (e instanceof ApiRequestError) {
        if (e.status === 404 && e.code === 'NOT_FOUND') return null;
        if (e.code === 'DRAFT_SUBMITTED') return 'SUBMITTED';
        if (e.code === 'DRAFT_EXPIRED') return 'EXPIRED';
      }
      throw e;
    }
  });
  return (
    <>
      <PublicIntakeFrameBridge />
      <div
        data-theme="begin-online"
        data-testid="intake-page"
        className={`bg-surface py-4 text-sm text-firm-primary ${className}`}
      >
        <PageContainer>
          <PageState query={draft} isEmpty={() => false}>
            {(found) =>
              found && typeof found === 'object' ? (
                <FormColorScope colors={found.definition.colors}>
                  <IntakeFlow key={found.form} firmSlug={firmSlug} draft={found} />
                </FormColorScope>
              ) : (
                <StartCard firmSlug={firmSlug} form={form} ended={found} />
              )
            }
          </PageState>
        </PageContainer>
      </div>
    </>
  );
}

/**
 * A shared form (INTAKE-ACCESS-02, /{firm}/start/{token}): the firm's link to one published form,
 * for anyone. Its start card (with a honeypot) starts a Begin Online draft of exactly that form,
 * which then goes on as any draft of its kind (steps, files, the review and its agreements, the
 * submit). A draft of the same form already in this browser opens again; any other draft of the
 * kind is replaced only when this one starts. A link turned off, a draft or archived form says
 * so, the same way for each.
 */
export function SharedIntakePage({
  firmSlug,
  token,
  className = '',
}: {
  firmSlug: string;
  token: string;
  className?: string;
}) {
  const client = api.beginOnline(firmSlug);
  const shared = useApiQuery(['begin-online', firmSlug, 'share', token], () =>
    client.shareForm(token),
  );
  const gone =
    shared.error instanceof ApiRequestError &&
    (shared.error.code === 'LINK_INVALID' || shared.error.status === 400);
  return (
    <>
      <PublicIntakeFrameBridge />
      <div
        data-theme="begin-online"
        data-testid="intake-page"
        className={`bg-surface py-4 text-sm text-firm-primary ${className}`}
      >
        <PageContainer>
          {gone ? (
            <p
              role="alert"
              data-testid="share-invalid"
              className="mx-auto max-w-2xl rounded-control border border-folder-border bg-folder-surface p-4 text-sm text-heading"
            >
              This form link is not available any more. Ask the firm for a new one.
            </p>
          ) : (
            <>
              <SignedInStart firmSlug={firmSlug} token={token} />
              <PageState query={shared} isEmpty={() => false}>
                {(found) => <SharedForm firmSlug={firmSlug} token={token} found={found} />}
              </PageState>
            </>
          )}
        </PageContainer>
      </div>
    </>
  );
}

/** Public intake pages inside a firm's site report their height and open portal links in a tab. */
function PublicIntakeFrameBridge() {
  useEffect(() => startFrameBridge(window, document), []);
  return null;
}

/** Whether this page is inside another page's frame (a firm's embed); a foreign top counts. */
function inFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
const noChange = () => () => {};
/** A draft started inside a firm's embed: its cookie must work in that frame. */
const framedStart = () => (inFrame() ? { framed: true as const } : {});

/** This browser's client session at the firm, refreshed once as the portal's pages do. */
async function clientSession(slug: string) {
  const auth = portalAuth(slug);
  try {
    return await auth.me();
  } catch (e) {
    const unauthorized = e instanceof ApiRequestError && e.status === 401;
    if (!unauthorized || !(await refreshSession(() => auth.refresh()))) throw e;
    return auth.me();
  }
}

/**
 * INTAKE-ACCESS-02 decision 3: a client of the firm signed in on this browser can fill the shared
 * form in their portal instead (their own form, on a service the firm reviews). Nothing shows for
 * anyone else, and nothing here sends a visitor to sign in.
 */
function SignedInStart({ firmSlug, token }: { firmSlug: string; token: string }) {
  const router = useRouter();
  const me = useApiQuery(['portal-me', firmSlug, 'share'], () => clientSession(firmSlug));
  const start = useApiMutation(() => api.myIntakes(firmSlug).startShared(token));
  // R03: the visitor may fill the public form here instead; and a form embedded on the firm's
  // website never shows it (that page is the firm's, whoever is signed in on this browser).
  const [dismissed, setDismissed] = useState(false);
  const framed = useSyncExternalStore(noChange, inFrame, () => true);
  if (dismissed || framed || me.isPending) return null;
  // Intake Forms Review 3 (IF-N1): a signed-out visitor is never told they are signed in; they get
  // an optional sign-in, and the public form stays theirs to fill and submit.
  if (me.data?.clientAccounts[0]?.status !== 'ACTIVE') {
    return (
      <p data-testid="share-signed-out" className="mx-auto mb-3 max-w-2xl text-sm text-muted">
        Already a client?{' '}
        <button
          type="button"
          className="font-medium text-link underline"
          onClick={() => {
            const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            router.push(`/${firmSlug}/sign-in?next=${encodeURIComponent(here)}`);
          }}
        >
          Sign in to my client portal
        </button>{' '}
        (optional). You can also fill this form here without an account.
      </p>
    );
  }
  return (
    <div
      data-testid="share-signed-in"
      className="mx-auto mb-3 flex max-w-2xl flex-wrap items-center gap-3 rounded-control border border-folder-border bg-folder-surface p-3 text-sm text-heading"
    >
      <p className="min-w-0 flex-1">
        You are signed in to your portal. Fill this form there, with your account.
      </p>
      <Button
        disabled={start.isPending}
        onClick={() =>
          start.mutate(undefined, {
            onSuccess: (intake) => router.push(`/${firmSlug}/intake/${intake.id}`),
          })
        }
      >
        Open in My Portal
      </Button>
      <Button variant="secondary" onClick={() => setDismissed(true)}>
        Fill It Here
      </Button>
      {start.isError ? (
        <p role="alert" className="w-full text-sm text-danger">
          {errorMessage(start.error, {
            FORBIDDEN: 'Only the main account holder can start a form.',
          })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Leads Review Two, row 24: the campaign of the link the visitor came by (utm_source, utm_medium,
 * utm_campaign), sent with the start so the lead keeps it. A value that is not plain text is left
 * out rather than refusing the visitor.
 */
function campaignOf(): { utm?: ShareCampaign } {
  const params = new URLSearchParams(window.location.search);
  const utm: ShareCampaign = {};
  for (const key of ['source', 'medium', 'campaign'] as const) {
    const value = params.get(`utm_${key}`)?.trim();
    if (value && ShareCampaign.shape[key].safeParse(value).success) utm[key] = value;
  }
  return Object.keys(utm).length ? { utm } : {};
}

function SharedForm({
  firmSlug,
  token,
  found,
}: {
  firmSlug: string;
  token: string;
  found: BeginOnlineForm;
}) {
  const client = api.beginOnline(firmSlug);
  const queryClient = useQueryClient();
  const draft = useApiQuery(draftKey(firmSlug, found.form), async (): Promise<DraftState> => {
    try {
      return await client.get(found.form);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 404) return null;
      if (e instanceof ApiRequestError && ['DRAFT_SUBMITTED', 'DRAFT_EXPIRED'].includes(e.code))
        return null;
      throw e;
    }
  });
  return (
    <PageState query={draft} isEmpty={() => false}>
      {(d) =>
        d && typeof d === 'object' && d.version === found.version && d.title === found.title ? (
          <FormColorScope colors={d.definition.colors}>
            <IntakeFlow key={d.form} firmSlug={firmSlug} draft={d} />
          </FormColorScope>
        ) : (
          <FormColorScope colors={found.definition.colors}>
            <StartForm
              notice={null}
              unavailable={false}
              found={found}
              honeypot
              onStart={async (body) => {
                const started = await client.startShare(token, {
                  ...body,
                  ...framedStart(),
                  ...campaignOf(),
                });
                queryClient.setQueryData(draftKey(firmSlug, found.form), started);
              }}
            />
          </FormColorScope>
        )
      }
    </PageState>
  );
}

/** Each form's buttons, as its mockups word them. */
const WORDING: Record<
  IntakeFormKey,
  {
    back: (title: string, step: number) => string;
    /** Continue's words on each step (by its number), as each step's mockup words it. */
    next: string | ((step: number) => string);
    later: string;
    laterAsLink?: boolean;
    submit: string;
  }
> = {
  ANNUAL_TAX: {
    back: () => 'Back',
    next: (step) => (step === 3 ? 'Continue to Next Step' : 'Continue'),
    later: 'Save and Continue Later',
    submit: 'Submit Intake Form',
  },
  QUARTERLY_TAX: {
    back: () => 'Back',
    next: (step) =>
      ['', 'Continue', 'Continue to Business Expenses', 'Continue to Documents'][step] ??
      'Continue',
    later: 'Save and Continue Later',
    submit: 'Submit Intake Form',
  },
  BOOKKEEPING: {
    back: (title, step) => (step === 1 ? 'Back to Previous Step' : `Back to ${title}`),
    next: (step) =>
      [
        '',
        'Continue to Business Background Details',
        'Continue to Document Upload',
        'Continue to Review & Sign',
      ][step] ?? 'Continue',
    later: 'Save & Exit',
    submit: 'Submit Intake Form',
  },
  PAYROLL: {
    back: (_, step) => `Back to Step ${step}`,
    next: (step) =>
      step === 1 ? 'Continue to Step 2' : 'Continue to Review & Sign Service Agreement',
    later: 'Exit Form',
    submit: 'Submit Intake Form',
  },
  TAX_PLANNING: {
    back: () => 'Previous',
    next: 'Next Step',
    later: 'Save and Continue Later',
    laterAsLink: true,
    submit: 'Submit Intake Form',
  },
  BUSINESS_DEVELOPMENT: {
    back: () => 'Previous',
    next: 'Next Step',
    later: 'Save and Continue Later',
    laterAsLink: true,
    submit: 'Submit Intake Form',
  },
};

/** The firm's current agreements for this form (R14): signed on the review step. */
function useAgreements(firmSlug: string, form: IntakeFormKey) {
  return useApiQuery(['begin-online', firmSlug, form, 'agreements'], () =>
    api.publicAgreements(firmSlug).block({ form }),
  );
}

/** Shown before any step when the firm has no published agreement (submit would refuse). */
function UnavailableNote() {
  return (
    <p
      role="alert"
      className="mx-auto mb-3 max-w-2xl rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger"
    >
      This form isn&apos;t available to submit online yet. Please contact the firm.
    </p>
  );
}

/** The draft this browser has for the form, or why it has none to continue. */
type DraftState = BeginDraft | 'SUBMITTED' | 'EXPIRED' | null;

const ENDED_NOTICE = {
  SUBMITTED:
    'Your earlier form for this service was sent. Thank you! You can start a new one below.',
  EXPIRED: 'Your saved form expired and its answers were removed. Please start again below.',
} as const;

function useFill(taxYear: number | string): Fill {
  const { business } = usePortal();
  return (text: string) => fillIntakeText(text, { taxYear, firmName: business.name });
}

function StartCard({
  firmSlug,
  form,
  ended,
}: {
  firmSlug: string;
  form: IntakeFormKey;
  ended: 'SUBMITTED' | 'EXPIRED' | null;
}) {
  const client = api.beginOnline(firmSlug);
  const queryClient = useQueryClient();
  const definition = useApiQuery(['begin-online', firmSlug, form, 'form'], () => client.form(form));
  const _agreements = useAgreements(firmSlug, form);
  const notice = ended && (
    <p
      role="status"
      className="mx-auto mb-3 max-w-2xl rounded-control border border-folder-border bg-folder-surface p-3 text-sm text-heading"
    >
      {ENDED_NOTICE[ended]}
    </p>
  );
  return (
    <PageState query={definition} isEmpty={() => false}>
      {(found) => (
        <FormColorScope colors={found.definition.colors}>
          <StartForm
            notice={notice}
            unavailable={!found || !found.definition || !found.definition.steps?.length}
            found={found}
            onStart={async (body) => {
              const started = await client.start(form, { ...body, ...framedStart() });
              queryClient.setQueryData(draftKey(firmSlug, form), started);
            }}
          />
        </FormColorScope>
      )}
    </PageState>
  );
}

function StartForm({
  found,
  notice,
  unavailable,
  onStart,
  honeypot = false,
}: {
  found: BeginOnlineForm;
  notice: ReactNode;
  unavailable: boolean;
  onStart: (body: StartBeginDraftRequest & { website?: string }) => Promise<void>;
  /** A field people never see (a shared form's public link): a value in it is refused. */
  honeypot?: boolean;
}) {
  const fill = useFill(found.taxYear);
  const [values, setValues] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const start = useApiMutation(onStart);
  const steps = found.definition.steps.map((s, i) => ({ id: i + 1, label: fill(s.title) }));
  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = StartBeginDraftRequest.safeParse({ ...values, phone: values.phone || null });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    start.mutate(honeypot && website ? { ...parsed.data, website } : parsed.data);
  }
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues({ ...values, [key]: event.target.value });
  return (
    <>
      <FormHeader
        title={fill(found.definition.title)}
        subtitle={found.definition.subtitle ? fill(found.definition.subtitle) : undefined}
        titleBreak={formLook(found.definition.key).titleBreak}
        eyebrow={formLook(found.definition.key).eyebrow}
        tagline={formLook(found.definition.key).tagline}
        hero={formLook(found.definition.key).hero?.[found.definition.steps[0]?.key ?? '']}
        heroTail={formLook(found.definition.key).heroTail}
      />
      <IntakeStepper
        steps={steps}
        current={0}
        onEdit={() => undefined}
        boxed={formLook(found.definition.key).stepperBox}
      />
      {notice}
      {unavailable && <UnavailableNote />}
      <form noValidate onSubmit={submit} className="mx-auto max-w-2xl">
        <SectionPanel
          number={1}
          title="Let's get started"
          subtitle="Your name and email start your secure form. We'll use them to send you a link to continue later and a confirmation when you submit."
        >
          <div className="grid gap-2 sm:grid-cols-2 [&_label]:text-sm">
            <Input
              label="First Name *"
              autoComplete="given-name"
              value={values.firstName}
              onChange={set('firstName')}
              error={errors['firstName']}
            />
            <Input
              label="Last Name *"
              autoComplete="family-name"
              value={values.lastName}
              onChange={set('lastName')}
              error={errors['lastName']}
            />
            <Input
              label="Email Address *"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={values.email}
              onChange={set('email')}
              error={errors['email']}
            />
            <Input
              label="Phone Number"
              type="tel"
              autoComplete="tel"
              value={values.phone}
              onChange={set('phone')}
              error={errors['phone']}
            />
          </div>
          {honeypot ? (
            <div aria-hidden="true" className="sr-only">
              <label>
                Website
                <input
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(event) => setWebsite(event.target.value)}
                />
              </label>
            </div>
          ) : null}
          {start.error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {errorMessage(start.error, BEGIN_ONLINE_ERRORS)}
            </p>
          )}
          <div className="mt-3 flex justify-end">
            <Button type="submit" disabled={start.isPending} className="min-w-40">
              Start My Form
              <ArrowRight aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </SectionPanel>
      </form>
    </>
  );
}

function IntakeFlow({ firmSlug, draft }: { firmSlug: string; draft: BeginDraft }) {
  const { form } = draft;
  const { business } = usePortal();
  const client = useMemo(() => api.beginOnline(firmSlug), [firmSlug]);
  // The agreements this draft signs on the review step: its own service's (R14; a shared form's
  // service may not be the kind's Begin Online one, INTAKE-ACCESS-02).
  const agreements = useApiQuery(['begin-online', firmSlug, form, 'draft-agreements'], () =>
    client.agreements(form),
  );
  // Appointments Review 4 (R10): the firm turned this service's agreement off, so the review step
  // shows no agreement or signature and the form is sent without one; the Terms and Privacy
  // acceptance stays when the firm asks for it, sent on its own (`acceptLegal`).
  const unsigned = agreements.data?.signatureRequired === false;
  // Client Portal Review 3 R03: a form with no review step of its own gets one, so Continue
  // reaches the review, the agreement and Submit.
  const definition = useMemo(() => {
    const whole = withReviewStep(draft.definition);
    return unsigned ? withoutSigning(whole) : whole;
  }, [draft.definition, unsigned]);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<ScreenValues>(() => screenValues(definition, draft.answers));
  const fill = useFill(shownTaxYear(definition, values, draft.taxYear));
  const [uploads, setUploads] = useState<IntakeUpload[]>(draft.uploads);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [agreement, setAgreement] = useState<AgreementState>(emptyAgreement);
  const [agreementError, setAgreementError] = useState('');
  // The firm's consent checkbox, when Intake Form Settings asks for one.
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState('');
  const topRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const answers = useMemo(() => allAnswers(definition, values), [definition, values]);
  const shown = useMemo(() => shownIntakeKeys(definition, answers), [definition, answers]);
  const steps = definition.steps.filter((s) => shown.steps.has(s.key));
  const [stepKey, setStepKey] = useState(() =>
    resumeStep(definition, steps, draft.savedSteps, values, uploads),
  );

  // The cached draft is only what the page opened with: once the person leaves, drop it, so a
  // return within the cache's lifetime loads the saved answers instead of overwriting them.
  useEffect(() => {
    const key = draftKey(firmSlug, form);
    return () => {
      // After this render's unmounts: only when nothing shows the draft any more (React's
      // development double mount keeps the page's own observer, so the draft stays).
      queueMicrotask(() => {
        const query = queryClient.getQueryCache().find({ queryKey: key, exact: true });
        if (query && query.getObserversCount() === 0) {
          queryClient.removeQueries({ queryKey: key, exact: true });
        }
      });
    };
  }, [queryClient, firmSlug, form]);
  const index = Math.max(
    0,
    steps.findIndex((s) => s.key === stepKey),
  );
  const step = steps[index]!;

  // A file being checked turns READY or BLOCKED in a few seconds: ask again until none is. Each
  // answer changes `uploads`, which arms the next ask while a file is still being checked.
  const checking = uploads.some((u) => u.status === 'CHECKING');
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => {
      // Only the files on screen are updated: one added or removed meanwhile stays as it is.
      client.uploads(form).then(
        (fresh) =>
          setUploads((list) => {
            const byId = new Map(fresh.map((u) => [u.id, u]));
            return list.map((u) => byId.get(u.id) ?? u);
          }),
        // A failed ask tries again on the next timer.
        () => setUploads((list) => [...list]),
      );
    }, 3000);
    return () => clearTimeout(timer);
  }, [checking, client, form, uploads]);

  const save = useApiMutation((key: string) => {
    const s = definition.steps.find((x) => x.key === key)!;
    return client.saveStep(form, key, { answers: stepAnswers(s, values, shown.fields) });
  });
  const submit = useApiMutation(
    ({
      signature,
      acceptLegal,
    }: {
      signature: IntakeSignatureInput | undefined;
      acceptLegal?: LegalAcceptanceInput | undefined;
    }) =>
      client.submit(form, {
        // The added review step has no answers: the form's last step was saved by Continue.
        answers: isAddedReview(step) ? undefined : stepAnswers(step, values, shown.fields),
        ...(signature ? { signature } : {}),
        ...(acceptLegal ? { acceptLegal } : {}),
        ...(draft.consentRequired ? { consent: true as const } : {}),
      }),
  );
  const resumeLink = useApiMutation(() => client.emailResumeLink({ email: draft.contact.email }));

  const onChange = (key: string, value: ScreenValue) => {
    setValues((v) => ({ ...v, [key]: value }));
    // Clear the field's messages, its cells' and rows' included.
    setErrors((all) => {
      // BK-02.1: and those of the documents this answer makes optional.
      const freed = new Set(
        intakeStepFields(step)
          .filter((f) => f.type === 'upload' && f.optionalWhen?.field === key)
          .map((f) => f.key),
      );
      const left = Object.entries(all).filter(
        ([k]) => k !== key && !k.startsWith(`${key}.`) && !freed.has(k),
      );
      return left.length === Object.keys(all).length ? all : Object.fromEntries(left);
    });
  };

  /** A sent or expired draft: show the start card with its notice. */
  function draftEnded(error: unknown) {
    if (
      error instanceof ApiRequestError &&
      (error.code === 'DRAFT_SUBMITTED' || error.code === 'DRAFT_EXPIRED')
    ) {
      void queryClient.refetchQueries({ queryKey: draftKey(firmSlug, form), exact: true });
    }
  }

  /** Saves the step on screen; false (with the problems shown) when it can't be saved. */
  async function saveStep(): Promise<boolean> {
    const issues = saveIssues(definition, step, values, shown.fields);
    if (issues.length) {
      showIssues(issues);
      return false;
    }
    // The added review step has nothing of its own to save.
    if (isAddedReview(step)) return true;
    try {
      await save.mutateAsync(step.key);
      // What the save cleared (a hidden field, a row's hidden field) is cleared on screen too.
      setValues((v) => clearHidden(definition, step, v));
      return true;
    } catch (error) {
      draftEnded(error);
      if (error instanceof ApiRequestError && error.code === 'VALIDATION_FAILED') {
        // The API's issues aren't passed on, so mark what the step's own check finds.
        const found = stepIssues(definition, step, values, uploads);
        if (found.length) showIssues(found);
      }
      return false;
    }
  }

  /** Opens another step (the stepper, Edit on the review), saving this one first. */
  async function jump(key: string) {
    if (key === step.key) return;
    if (await saveStep()) go(key);
  }

  function go(key: string) {
    setStepKey(key);
    setErrors({});
    setNotice('');
    requestAnimationFrame(() => {
      topRef.current?.focus();
      topRef.current?.scrollIntoView({ block: 'start' });
    });
  }

  function showIssues(list: ReturnType<typeof stepIssues>) {
    const map: Record<string, string> = {};
    for (const issue of list) map[issueKey(issue.path)] ??= issue.message;
    setErrors(map);
    // Focus the first field with a problem (its message is tied to it); else the summary.
    requestAnimationFrame(() => {
      const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      (first ?? summaryRef.current)?.focus();
    });
  }

  async function next() {
    const issues = stepIssues(definition, step, values, uploads);
    if (issues.length) return showIssues(issues);
    if (!(await saveStep())) return;
    const following = steps[index + 1];
    if (following) go(following.key);
  }

  async function back() {
    const previous = steps[index - 1];
    if (!previous) return;
    if (await saveStep()) go(previous.key);
  }

  async function send() {
    for (const s of steps) {
      const issues = stepIssues(definition, s, values, uploads);
      if (issues.length) {
        if (s.key !== step.key) go(s.key);
        requestAnimationFrame(() => showIssues(issues));
        return;
      }
    }
    let signed:
      | { signature: IntakeSignatureInput | undefined; acceptLegal?: LegalAcceptanceInput }
      | { error: string };
    if (unsigned) {
      const legal = legalAcceptance(agreements.data, agreement);
      signed = 'error' in legal ? legal : { signature: undefined, acceptLegal: legal.acceptLegal };
    } else if (agreements.data) {
      signed = agreementSignature(agreements.data, agreement);
    } else if (agreements.isError || agreements.data === null) {
      signed = {
        signature: {
          agreements: [],
          acknowledgments: [],
          acceptLegal: null,
          signer: {
            printedName: agreement.printedName,
            method: 'TYPED',
            typedSignature: agreement.typedSignature,
          },
          title: agreement.title.trim() || null,
        },
      };
    } else {
      setAgreementError("The agreement couldn't be loaded. Please try again.");
      void agreements.refetch();
      return;
    }
    if ('error' in signed) {
      setAgreementError(signed.error);
      return;
    }
    setAgreementError('');
    if (draft.consentRequired && !consent) {
      setConsentError(BEGIN_ONLINE_ERRORS.CONSENT_REQUIRED);
      return;
    }
    try {
      const done = await submit.mutateAsync(signed);
      void queryClient.invalidateQueries({ queryKey: myAppointmentsKey(firmSlug) });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      const quiet = done.confirmationEmail ? '' : '&email=off';
      router.push(`/${firmSlug}/begin/done?form=${BEGIN_ONLINE_SERVICES[done.form].path}${quiet}`);
    } catch (error) {
      draftEnded(error);
      // A newer agreement or Terms version: show the current one to read and sign again.
      if (
        error instanceof ApiRequestError &&
        (error.code === 'AGREEMENT_OUTDATED' || error.code === 'TERMS_OUTDATED')
      ) {
        setAgreement((a) => ({ ...a, ticked: [], acceptLegal: false }));
        void agreements.refetch();
      }
      // The message is shown below the buttons.
    }
  }

  async function later() {
    if (!(await saveStep())) return;
    try {
      await resumeLink.mutateAsync();
      setNotice(
        `Your answers are saved. We've sent a link to ${draft.contact.email} so you can continue later.`,
      );
    } catch (error) {
      draftEnded(error);
    }
  }

  const failure = save.error ?? submit.error ?? resumeLink.error;
  const failureText = failure ? errorMessage(failure, BEGIN_ONLINE_ERRORS) : '';
  const previous = steps[index - 1];
  const words = WORDING[form];
  const look = formLook(form);
  const aside = step.review === true && look.review?.aside === true;
  const agreementRight = step.review === true && look.review?.agreementRight === true;
  const stepNumber = definition.steps.indexOf(step) + 1;
  const wordsNext = typeof words.next === 'string' ? words.next : words.next(stepNumber);
  // Appointments Review 4 (R10): nothing is signed, so "Continue to Review & Sign (Service
  // Agreement)" reads "Continue to Review".
  const nextWords = unsigned ? wordsNext.replace(/ & Sign\b.*$/, '') : wordsNext;
  // The note the mockup sets beside Continue ("Important: ..."), when this step shows it.
  const note = step.sections
    .flatMap((s) => s.fields)
    .find((f) => f.key === look.footerNote && shown.fields.has(f.key));
  // The review step's info-only panels ("Review Your Information...") come before the answers.
  const infoOnly = (sec: IntakeStep['sections'][number]) =>
    sec.fields.every((f) => f.type === 'info');
  const intro = { ...step, sections: step.review ? step.sections.filter(infoOnly) : [] };
  // PS-03.2: what is confirmed with the signature, once the agreement is read.
  const withSignature = (sec: IntakeStep['sections'][number]) =>
    step.review === true && !unsigned && look.confirmSections?.includes(sec.key) === true;
  const confirm = { ...step, sections: step.sections.filter(withSignature) };
  const rest = {
    ...step,
    sections: step.review
      ? step.sections.filter((sec) => !infoOnly(sec) && !withSignature(sec))
      : step.sections,
  };
  const sectionProps = {
    values,
    shown: shown.fields,
    onChange,
    errors,
    fill,
    actions: {
      uploads,
      maxFileSizeMb: draft.maxFileSizeMb,
      upload: async (slot: string, file: File) => {
        // The firm's own limit first, in the upload ticket's words ("Files can be at most 10
        // MB"); the platform's 100 MB stays the outer bound.
        checkFirmFileSize(file, draft.maxFileSizeMb);
        const saved = await uploadFile(file, {
          start: (facts) => client.createUpload(form, { slot, ...facts }),
          finish: (uploadToken) => client.confirmUpload(form, { uploadToken }),
          maxBytes: UPLOAD_LIMITS.maxBytes,
        });
        setUploads((list) => [...list, saved]);
      },
      remove: async (id: string) => {
        await client.removeUpload(form, id);
        setUploads((list) => list.filter((u) => u.id !== id));
      },
    },
  };
  return (
    <div ref={topRef} tabIndex={-1} className="outline-none">
      <FormHeader
        title={fill(definition.title)}
        // A hero header says the step's own words under its tagline.
        subtitle={
          look.hero &&
          step.subtitle &&
          step.subtitle.replace(/\u2019/g, "'") !==
            (look.hero[step.key] ?? '').replace(/\u2019/g, "'")
            ? fill(step.subtitle)
            : definition.subtitle
              ? fill(definition.subtitle)
              : undefined
        }
        titleBreak={look.titleBreak}
        eyebrow={look.eyebrow}
        tagline={look.tagline}
        hero={look.hero?.[step.key]}
        heroTail={look.heroTail}
      >
        {/* The step's own heading under the form's, as its mockup sets it, unless a panel of
            the step is its heading. */}
        {step.subtitle &&
          !look.stepperHints &&
          !look.allBanners &&
          !look.hero &&
          !(step.review && look.reviewHeading) &&
          !step.sections.some((s) => look.panels[s.key]?.intro) && (
            <div className="mt-2">
              {look !== NO_LOOK && (
                <p className="font-display text-xl leading-tight font-bold text-heading">
                  {fill(step.title)}
                </p>
              )}
              <p className="text-sm">{fill(step.subtitle)}</p>
            </div>
          )}
        {look.stepLine && (
          <StepLine number={stepNumber} total={definition.steps.length} title={fill(step.title)} />
        )}
      </FormHeader>
      {/* Every step of the form, as the mockups number them; one the answers leave out is marked. */}
      <IntakeStepper
        steps={definition.steps.map((s, i) => ({
          id: i + 1,
          label: fill(s.title),
          skipped: !shown.steps.has(s.key),
          hint: stepperHint(look, s, fill),
        }))}
        current={definition.steps.findIndex((s) => s.key === step.key) + 1}
        boxed={look.stepperBox}
        onEdit={(id) => {
          const target = definition.steps[id - 1];
          if (target && shown.steps.has(target.key)) void jump(target.key);
        }}
      />
      {(look.allBanners || look.banners?.includes(step.key)) && (
        <StepBanner
          number={stepNumber}
          title={fill(step.title)}
          subtitle={step.subtitle ? fill(step.subtitle) : undefined}
        />
      )}
      {(!definition || !definition.steps?.length) && <UnavailableNote />}
      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void (step.review ? send() : next());
        }}
      >
        {Object.keys(errors).length > 0 && (
          <div
            ref={summaryRef}
            tabIndex={-1}
            role="alert"
            className="mb-3 rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger"
          >
            Please complete the highlighted fields before continuing.
          </div>
        )}
        {step.review && intro.sections.length > 0 && (
          <div className="mb-3">
            <StepSections {...sectionProps} step={intro} look={look} />
          </div>
        )}
        {/* The mockup's two columns: the answers left; files, the step's panels and the
            agreement right. Otherwise one after another. */}
        <div className={aside || agreementRight ? 'grid items-start gap-3 lg:grid-cols-2' : ''}>
          {step.review && (
            <div className={agreementRight ? 'grid min-w-0 content-start gap-3' : 'contents'}>
              <IntakeReview
                definition={definition}
                values={values}
                shownSteps={shown.steps}
                shownFields={shown.fields}
                uploads={uploads}
                fill={fill}
                onEdit={(key) => void jump(key)}
                look={look}
                heading={
                  look.reviewHeading
                    ? { number: stepNumber, subtitle: step.subtitle && fill(step.subtitle) }
                    : undefined
                }
              />
              {agreementRight && <StepSections {...sectionProps} step={rest} look={look} />}
            </div>
          )}
          <div className={aside || agreementRight ? 'grid min-w-0 gap-3 [&>*]:mt-0!' : ''}>
            {aside && (
              <UploadedFiles
                definition={definition}
                uploads={uploads}
                fill={fill}
                onEdit={(key) => void jump(key)}
              />
            )}
            {!agreementRight && (
              <div className={step.review && !aside ? 'mt-3' : ''}>
                <StepSections {...sectionProps} step={rest} look={look} />
              </div>
            )}
            {aside && (
              <SubmitBand
                title={fill(step.title)}
                subtitle={
                  unsigned
                    ? agreements.data?.legal
                      ? 'Please review your answers, accept the Terms of Service and Privacy Policy, and submit your intake form.'
                      : 'Please review your answers and submit your intake form.'
                    : 'Please read the agreement below, certify, sign, and submit your intake form.'
                }
              />
            )}
            {step.review && unsigned && agreements.data?.legal && (
              <div className="mt-3">
                <LegalAcceptanceField
                  firmSlug={firmSlug}
                  checked={agreement.acceptLegal}
                  onChange={(acceptLegal) => {
                    setAgreement((a) => ({ ...a, acceptLegal }));
                    setAgreementError('');
                  }}
                />
              </div>
            )}
            {step.review && !unsigned && (
              <AgreementPanel
                firmSlug={firmSlug}
                block={agreements.data}
                failed={agreements.isError}
                onRetry={() => void agreements.refetch()}
                form={form}
                value={agreement}
                onChange={(next) => {
                  setAgreement(next);
                  setAgreementError('');
                }}
                error={agreementError}
                title={look.agreementTitle}
                viewFull={look.viewFullAgreement}
                returnType={returnTypeLabel(answers)}
                stacked={agreementRight}
                confirm={
                  confirm.sections.length > 0 && (
                    <StepSections {...sectionProps} step={confirm} look={look} />
                  )
                }
              />
            )}
            {step.review && draft.consentRequired && (
              <div className="mt-3 grid gap-1" data-testid="intake-consent">
                <Checkbox
                  label={`I confirm the information and files I've provided are accurate and complete, and I agree to ${business.name} using them to provide the requested services. *`}
                  className="gap-2! text-sm! sm:min-h-6"
                  checked={consent}
                  onChange={(event) => {
                    setConsent(event.target.checked);
                    setConsentError('');
                  }}
                />
                {consentError && (
                  <p role="alert" className="text-sm text-danger">
                    {consentError}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        {notice && (
          <p
            role="status"
            className="mt-3 rounded-control border border-folder-border bg-folder-surface p-3 text-sm text-heading"
          >
            {notice}
          </p>
        )}
        {(failureText || (step.review && agreementError)) && (
          <p role="alert" className="mt-3 text-sm font-semibold text-danger">
            {failureText || agreementError}
          </p>
        )}
        {note?.type === 'info' && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 [&>div]:bg-accent-soft [&>div]:p-3">
              <InfoNote label={`${fill(note.label)}:`} text={fill(note.text)} />
            </div>
            <Button
              type="submit"
              data-testid="intake-next"
              disabled={save.isPending || submit.isPending}
              className={`min-w-48 ${
                step.review ? 'bg-success font-bold text-on-action hover:bg-success/90' : ''
              }`}
            >
              {step.review ? words.submit : nextWords}
              {step.review ? (
                <CheckCircle aria-hidden="true" className="size-4" />
              ) : (
                <ArrowRight aria-hidden="true" className="size-4" />
              )}
            </Button>
          </div>
        )}
        <footer className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {previous && (
              <Button
                variant="outline"
                data-testid="intake-back"
                onClick={() => void back()}
                disabled={save.isPending}
                className="min-w-32"
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                {words.back(fill(previous.title), definition.steps.indexOf(previous) + 1)}
              </Button>
            )}
            {words.laterAsLink ? (
              <button
                type="button"
                onClick={() => void later()}
                disabled={save.isPending || resumeLink.isPending}
                className="min-h-11 px-2 text-sm underline"
              >
                {words.later}
              </button>
            ) : (
              <Button
                variant="outline"
                onClick={() => void later()}
                disabled={save.isPending || resumeLink.isPending}
                className="min-w-32 border-heading! text-heading!"
              >
                {/* "Exit Form" leaves, as its mockup's arrow says; the others save. */}
                {words.later === 'Exit Form' ? (
                  <ArrowLeft aria-hidden="true" className="size-4" />
                ) : (
                  <Save aria-hidden="true" className="size-4" />
                )}
                {words.later}
              </Button>
            )}
          </div>
          {!note && (
            <Button
              type="submit"
              data-testid="intake-next"
              disabled={save.isPending || submit.isPending}
              className={`min-w-40 ${
                step.review ? 'bg-success font-bold text-on-action hover:bg-success/90' : ''
              }`}
            >
              {step.review ? words.submit : nextWords}
              {step.review ? (
                <CheckCircle aria-hidden="true" className="size-4" />
              ) : (
                <ArrowRight aria-hidden="true" className="size-4" />
              )}
            </Button>
          )}
        </footer>
      </form>
    </div>
  );
}
