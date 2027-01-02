'use client';

import { NO_EXPIRY_CHOICE, useFirmTimeZone } from '../../_components/expiry';
import { ArrowLeft, CaretRight } from '@phosphor-icons/react';
import {
  ApiRequestError,
  type FormDeliveryChannel,
  type SaveSendDraftRequest,
  SendIntakeFormRequest,
  type SendIntakeFormResult,
} from '@firmivra/types';
import { PageHeader } from '@firmivra/ui';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useFirm } from '../../../../../../components/firm-context';
import { useMe } from '../../../../../../components/signed-in';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { DeliveryPanel } from './delivery-panel';
import { FormPanel } from './form-panel';
import { MessagePanel } from './message-panel';
import { clientReturnName } from '../../../tax-returns/_components/return-name';
import { fromClient, RecipientPanel } from './recipient-panel';
import { ReviewPanel } from './review-panel';
import { ScheduleModal } from './schedule-modal';
import {
  defaultMessage,
  defaultSubject,
  draftBody,
  type FieldErrors,
  type FieldKey,
  missingSteps,
  type Recipient,
  type SendChoices,
  type SendNotice,
  sendBody,
  today,
  usableChannel,
  validate,
  unfilledFields,
} from './send-model';

/** The screen's own reads, under the module's key so a send refreshes the dashboard too. */
const INTAKE_KEY = ['intake-forms'];
const FORMS_KEY = ['intake-forms', 'send', 'forms'];

/**
 * The API's codes for Send Form, in the words the screen shows (Octavia's review, I2: a code with
 * no words here showed "Something went wrong. Try again in a moment.").
 */
const SEND_ERRORS: Record<string, string> = {
  FORM_ALREADY_OPEN:
    'This recipient already has this form open. Open it from Intake Forms to resend it instead.',
  PORTAL_UNAVAILABLE:
    'This client has no client portal sign-in yet, so the form can’t reach them. They can sign up on your portal, and you approve it under Sign-ups.',
  LEAD_LINK_UNAVAILABLE:
    'Forms can’t be sent to new contacts yet. Add them as a lead first, then send.',
  SMS_UNAVAILABLE:
    'Text messages are not available for intake forms yet. Choose Email or Client Portal.',
  FORM_NOT_PUBLISHED: 'This form is not published yet. Publish it in Form Templates, then send.',
  VALIDATION_FAILED: 'Some details need fixing. Check the highlighted fields.',
};

/** Where to fix a refused send, when there is one place for it. */
function fixLink(code: string | undefined, recipient: Recipient): SendNotice['link'] {
  if (recipient.kind !== 'CLIENT') return undefined;
  if (code === 'PORTAL_UNAVAILABLE') return { href: '/sign-ups', label: 'Open Sign-ups' };
  return undefined;
}

/** The request's field errors from a 400 (`details`: path and message), by the screen's fields. */
function fieldErrorsOf(error: unknown): FieldErrors {
  const found: FieldErrors = {};
  if (!(error instanceof ApiRequestError)) return found;
  for (const detail of error.details ?? []) {
    const first = detail.path.split('.')[0];
    // EXPIRY-01: the API names expiresAt or expiresOn; the screen has one Expiration field.
    const field = first === 'expiresAt' || first === 'expiresOn' ? 'expiry' : first;
    if (isFieldKey(field) && !found[field]) found[field] = detail.message;
  }
  return found;
}

const FIELD_KEYS: readonly string[] = [
  'recipient',
  'formId',
  'channel',
  'subject',
  'message',
  'dueOn',
  'expiry',
] satisfies FieldKey[];
const isFieldKey = (key: unknown): key is FieldKey =>
  typeof key === 'string' && FIELD_KEYS.includes(key);

/** Subject and message are null until edited: until then they follow the recipient and form. */
interface State extends Omit<SendChoices, 'subject' | 'message'> {
  subject: string | null;
  message: string | null;
}

const start = (formId: string): State => ({
  recipient: undefined,
  formId,
  channel: 'EMAIL',
  subject: null,
  message: null,
  dueOn: '',
  expiry: NO_EXPIRY_CHOICE,
  assignee: undefined,
  reminders: true,
  allowSave: true,
  sendMeCopy: true,
});

/**
 * Send Intake Form (Frame 2): pick a client or lead, a published form, the route, the message
 * and settings, then Send Form or Save as Draft. The summary follows every change. Each frame
 * loads its own data and keeps its frame with a quiet line when that data is missing or the API
 * is unreachable. Opened as /intake-forms/send?formId=... (Use Template, Save & Send) the form is
 * chosen already.
 */
export function SendIntakeScreen({
  initialFormId,
  initialLeadId = '',
  initialClientId = '',
  initialEngagementId = '',
  initialTaxReturnId = '',
}: {
  initialFormId: string;
  /** Leads R2 3: opened from this lead's profile; it is the recipient, and Back returns to it. */
  initialLeadId?: string;
  /** The Client Portal module's Request Form: this client is the recipient. */
  initialClientId?: string;
  /**
   * TX-F11: a tax return's Send an Intake Form names its service. The form goes on that
   * engagement when the form is for the same service; otherwise the API picks the open one.
   */
  initialEngagementId?: string;
  /**
   * Review 3 Missing 05: the tax return Send an Intake Form was opened from. The form is linked to
   * it while that return's client is the recipient.
   */
  initialTaxReturnId?: string;
}) {
  const { me } = useMe();
  const { firm } = useFirm();
  // EXPIRY-01: dates and times are the firm's.
  const timeZone = useFirmTimeZone() ?? 'America/New_York';
  // M10: the return's year and type, for the organizer's words, while its client is the recipient.
  const forReturn = useApiQuery(['intake-forms', 'send', 'tax-return', initialTaxReturnId], () =>
    initialTaxReturnId ? api.taxReturnWorkspace.get(initialTaxReturnId) : Promise.resolve(null),
  );
  const forms = useApiQuery(FORMS_KEY, () =>
    api.intakeForms.forms({ templates: 'all', status: 'PUBLISHED' }),
  );
  const queryClient = useQueryClient();
  const send = useApiMutation(
    async (body: SendIntakeFormRequest) => {
      const sent = await api.intakeForms.send(body);
      // Request Form from the Client Portal module: its forms tab lists the new form on return.
      void queryClient.invalidateQueries({ queryKey: ['client-portal'] });
      return sent;
    },
    { invalidate: INTAKE_KEY },
  );
  const saveDraft = useApiMutation((input: { body: SaveSendDraftRequest; id?: string }) =>
    api.intakeForms.saveSendDraft(input.body, input.id),
  );

  const [kind, setKind] = useState<Recipient['kind']>(initialLeadId ? 'LEAD' : 'CLIENT');
  const [state, setState] = useState<State>(() => start(initialFormId));
  // R2 3: the lead it was opened from, chosen once it loads (choosing never sends anything).
  const fromLead = useQuery({
    queryKey: ['intake-forms', 'send', 'from-lead', initialLeadId],
    queryFn: () => api.leadPipeline.profile(initialLeadId),
    enabled: !!initialLeadId,
  });
  const [preset, setPreset] = useState(false);
  if (!preset && fromLead.data && !state.recipient) {
    setPreset(true);
    const l = fromLead.data;
    const lead: Recipient = {
      kind: 'LEAD',
      id: l.id,
      name: `${l.firstName} ${l.lastName}`.trim(),
      firstName: l.firstName,
      email: l.email,
      phone: l.phone,
      portal: false,
    };
    setState((s) => ({ ...s, recipient: lead, channel: usableChannel(lead, s.channel) }));
  }
  const fromClientRecord = useQuery({
    queryKey: ['intake-forms', 'send', 'from-client', initialClientId],
    queryFn: () => api.clients.get(initialClientId),
    enabled: !!initialClientId && !initialLeadId,
  });
  if (!preset && fromClientRecord.data && !state.recipient) {
    setPreset(true);
    const client = fromClient(fromClientRecord.data);
    setState((s) => ({ ...s, recipient: client, channel: usableChannel(client, s.channel) }));
  }
  const leadName = fromLead.data
    ? `${fromLead.data.firstName} ${fromLead.data.lastName}`.trim()
    : 'the lead';
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<SendNotice>();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [draftId, setDraftId] = useState<string>();
  const [result, setResult] = useState<SendIntakeFormResult>();
  /** The last Send Form attempt: a retry after a network failure keeps its idempotency key. */
  const attemptRef = useRef<{ key: string; body: string; retry: boolean } | undefined>(undefined);

  const form = forms.data?.find((f) => f.id === state.formId);
  const fromEngagement = useApiQuery(
    ['intake-forms', 'send', 'from-engagement', initialEngagementId],
    async () => (initialEngagementId ? api.engagements.get(initialEngagementId) : null),
  );
  const boundEngagement =
    fromEngagement.data &&
    state.recipient?.kind === 'CLIENT' &&
    state.recipient.id === fromEngagement.data.clientId &&
    form?.service?.id === fromEngagement.data.service.id
      ? fromEngagement.data
      : null;
  const choices: SendChoices = {
    ...state,
    subject: state.subject ?? defaultSubject(form?.name),
    message: state.message ?? defaultMessage(state.recipient, form?.name, me.user.name, firm.name),
  };
  const notPublished =
    !!initialFormId && state.formId === initialFormId && forms.isSuccess && !form;

  /** Changes some choices and drops the errors of the fields that changed. */
  function set(patch: Partial<State>) {
    setState((s) => ({ ...s, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(patch)) if (isFieldKey(key)) delete next[key];
      return next;
    });
    setNotice(undefined);
  }

  function chooseKind(next: Recipient['kind']) {
    if (next === kind) return;
    setKind(next);
    set({ recipient: undefined, ...forget() });
  }

  /** M05: a template's words name the person they were filled for: another one starts again. */
  const forget = (): Partial<State> =>
    state.template ? { template: undefined, subject: null, message: null } : {};

  function chooseRecipient(recipient: Recipient | undefined) {
    set({
      ...(recipient?.id === state.recipient?.id ? {} : forget()),
      ...(recipient
        ? { recipient, channel: usableChannel(recipient, state.channel) }
        : { recipient: undefined }),
    });
  }

  function onSend() {
    const found = validate(choices, kind, !!form, today(), timeZone);
    const open = unfilledFields(choices);
    if (open.length > 0) found.message ??= `Replace ${open.map((f) => `[${f}]`).join(', ')} first.`;
    const recipient = choices.recipient;
    if (!recipient || Object.keys(found).length > 0) {
      setErrors(found);
      setNotice({ text: 'Check the highlighted fields.', tone: 'error' });
      return;
    }
    const fingerprint = JSON.stringify(sendBody(choices, recipient, '', timeZone));
    const last = attemptRef.current;
    const key = last?.retry && last.body === fingerprint ? last.key : crypto.randomUUID();
    const body = {
      ...sendBody(choices, recipient, key, timeZone),
      ...(boundEngagement ? { engagementId: boundEngagement.id } : {}),
      ...(initialTaxReturnId && recipient.kind === 'CLIENT' && recipient.id === initialClientId
        ? { taxReturnId: initialTaxReturnId }
        : {}),
    };
    const parsed = SendIntakeFormRequest.safeParse(body);
    if (!parsed.success) {
      const fromSchema: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (isFieldKey(field) && !fromSchema[field]) fromSchema[field] = issue.message;
      }
      setErrors(fromSchema);
      setNotice({ text: 'Check the highlighted fields.', tone: 'error' });
      return;
    }
    setErrors({});
    setNotice(undefined);
    attemptRef.current = { key, body: fingerprint, retry: false };
    send.mutate(body, {
      onSuccess: (sent) => {
        attemptRef.current = undefined;
        setResult(sent);
      },
      onError: (error) => {
        // fetch rejects with a TypeError when the API can't be reached: the send may have
        // happened, so the same request keeps its key and the API answers it only once.
        attemptRef.current = { key, body: fingerprint, retry: error instanceof TypeError };
        const fields = fieldErrorsOf(error);
        if (Object.keys(fields).length) setErrors(fields);
        setNotice({
          text: errorMessage(error, SEND_ERRORS),
          tone: 'error',
          link: fixLink(errorCode(error), recipient),
        });
      },
    });
  }

  function onDraft() {
    setNotice(undefined);
    saveDraft.mutate(
      { body: draftBody(choices, timeZone), id: draftId },
      {
        onSuccess: (draft) => {
          setDraftId(draft.id);
          setNotice({ text: 'Draft saved. Nothing was sent.', tone: 'success' });
        },
        onError: (error) => setNotice({ text: errorMessage(error), tone: 'error' }),
      },
    );
  }

  function sendAnother() {
    setKind('CLIENT');
    setState(start(''));
    setErrors({});
    setNotice(undefined);
    setDraftId(undefined);
    setResult(undefined);
    attemptRef.current = undefined;
    send.reset();
  }

  return (
    <div className="flex flex-col gap-4" data-testid="send-intake-page">
      <PageHeader
        title="Send Intake Form"
        subtitle="Choose a client or lead, select a form, customize your message, and send it via email, SMS, or client portal."
        above={
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-base">
            <Link href="/intake-forms" className="text-heading hover:underline">
              Intake Forms
            </Link>
            <CaretRight aria-hidden weight="bold" className="size-3.5 text-heading" />
            <span aria-current="page" className="font-semibold text-heading">
              Send Intake Form
            </span>
            {boundEngagement ? (
              <span className="text-sm text-text" data-testid="send-for-engagement">
                For {boundEngagement.title}
              </span>
            ) : null}
            {initialLeadId ? (
              <Link
                href={`/leads/${initialLeadId}/documents`}
                className="ml-auto inline-flex min-h-9 items-center gap-2 rounded-control border border-action bg-surface px-3 text-sm font-medium text-action hover:bg-accent-soft"
              >
                <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to {leadName}
              </Link>
            ) : null}
          </nav>
        }
      />
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-3">
          <RecipientPanel
            kind={kind}
            onKind={chooseKind}
            recipient={state.recipient}
            onRecipient={chooseRecipient}
            error={errors.recipient}
          />
          <FormPanel
            forms={forms}
            formId={state.formId}
            onForm={(formId) => set({ formId })}
            error={errors.formId}
            notPublished={notPublished}
          />
          <DeliveryPanel
            recipient={state.recipient}
            channel={state.channel}
            onChannel={(channel: FormDeliveryChannel) => set({ channel })}
            error={errors.channel}
          />
        </div>
        <div className="flex min-w-0 flex-col">
          <MessagePanel
            values={choices}
            set={set}
            errors={errors}
            onEditSchedule={() => setScheduleOpen(true)}
            formId={form ? choices.formId : ''}
            recipient={choices.recipient}
            emailed={choices.channel === 'EMAIL'}
            taxReturn={
              forReturn.data &&
              choices.recipient?.kind === 'CLIENT' &&
              choices.recipient.id === initialClientId
                ? { taxYear: forReturn.data.taxYear, title: clientReturnName(forReturn.data) }
                : undefined
            }
          />
        </div>
        <div className="flex min-w-0 flex-col lg:col-span-2 xl:col-span-1">
          <ReviewPanel
            choices={choices}
            formName={form?.name}
            missing={missingSteps(choices, !!form)}
            myEmail={me.user.email}
            onSendMeCopy={(sendMeCopy) => set({ sendMeCopy })}
            onEditSchedule={() => setScheduleOpen(true)}
            onSend={onSend}
            onDraft={onDraft}
            sending={send.isPending}
            drafting={saveDraft.isPending}
            notice={notice}
            result={result}
            onAnother={sendAnother}
          />
        </div>
      </div>
      <ScheduleModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        formId={choices.formId}
        expiry={choices.expiry}
      />
    </div>
  );
}
