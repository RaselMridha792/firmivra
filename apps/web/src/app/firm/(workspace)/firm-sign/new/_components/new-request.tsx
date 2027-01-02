'use client';

import {
  ApiRequestError,
  ClientId,
  DocumentId,
  CreateEsignRequestBody,
  ESIGN_ERRORS,
  EsignTemplateId,
  type EsignRequestDetail,
  UseEsignTemplateBody,
} from '@firmivra/types';
import { Button, Card, Input, Select } from '@firmivra/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { EsignGate } from '../../../../../../components/esign/esign-gate';
import { canCreate, isOwnerOrAdmin } from '../../../../../../components/esign/esign-role';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../../lib/origin';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { requestKey, stepHref, type StepId } from '../../requests/[id]/prepare/_components/steps';
import { ClientPicker } from './client-picker';
import type { StartWay } from './start-ways';
import { TEMPLATES, templateKey } from '../../templates/_components/keys';
import {
  askedRoles,
  draftOf,
  memberOptions,
  needsCode,
  type RoleDraft,
  roleErrorKey,
  TemplateRoles,
  toWho,
} from './template-roles';

/** Step 0 of a request (/firm-sign/new): its name, client and service; then the wizard. */
export function NewRequest({
  clientId,
  templateId,
  agreementId,
  documentId,
  engagementId,
  taxReturnId,
  authorizationId,
  step,
  start,
}: {
  /** Upload Document opens with Upload chosen; Upload a Template also says how it is saved. */
  start?: StartWay;
  clientId?: string;
  templateId?: string;
  /**
   * Templates M09: Use in Firm Sign on an approved Engagement Agreement (Templates) names it; its
   * words, filled for the client, become the request's email.
   */
  agreementId?: string;
  /** The wizard step the new draft opens on (FS-R36: a template's content edit, 'fields'). */
  step?: StepId;
  /** The service the request is for (a tax return's Signatures). */
  engagementId?: string;
  /** F03db: a tax return's signature line (Form 8879, ...) the new request is linked to. */
  taxReturnId?: string;
  authorizationId?: string;
  /** Documents' Request e-sign (Clients C2-051): this client file goes into the new request. */
  documentId?: string;
}) {
  return (
    <EsignGate>
      {(role) =>
        canCreate(role) ? (
          <StartForm
            fromClient={ClientId.safeParse(clientId).success ? clientId : undefined}
            fromTemplate={EsignTemplateId.safeParse(templateId).success ? templateId : undefined}
            fromAgreement={
              EsignTemplateId.safeParse(templateId).success &&
              agreementId &&
              /^[0-9a-f-]{36}$/i.test(agreementId)
                ? agreementId
                : undefined
            }
            fromDocument={DocumentId.safeParse(documentId).success ? documentId : undefined}
            fromEngagement={
              engagementId && /^[0-9a-f-]{36}$/i.test(engagementId) ? engagementId : undefined
            }
            forReturn={
              taxReturnId && /^[0-9a-f-]{36}$/i.test(taxReturnId)
                ? {
                    taxReturnId,
                    authorizationId:
                      authorizationId && /^[0-9a-f-]{36}$/i.test(authorizationId)
                        ? authorizationId
                        : undefined,
                  }
                : undefined
            }
            canListMembers={isOwnerOrAdmin(role)}
            step={step}
            start={start}
          />
        ) : (
          <Card>
            <p className="text-text">You can view signature requests, but not send them.</p>
          </Card>
        )
      }
    </EsignGate>
  );
}

function StartForm({
  fromClient,
  fromTemplate,
  fromAgreement,
  fromDocument,
  fromEngagement,
  forReturn,
  canListMembers,
  step,
  start,
}: {
  start?: StartWay;
  fromClient?: string;
  fromTemplate?: string;
  fromAgreement?: string;
  fromDocument?: string;
  fromEngagement?: string;
  forReturn?: { taxReturnId: string; authorizationId?: string };
  canListMembers: boolean;
  step?: StepId;
}) {
  const router = useRouter();
  // FS-R33 / FS-D02: one entry, three clear ways to start. 'upload' means add files in the
  // wizard, 'vault' picks one of this client's documents, 'template' copies a saved template.
  const [source, setSource] = useState<'upload' | 'vault' | 'template'>(
    fromTemplate || start === 'template'
      ? 'template'
      : start === 'upload' || start === 'new-template'
        ? 'upload'
        : 'vault',
  );
  const [templateId, setTemplateId] = useState(fromTemplate ?? '');
  // Templates M09: the agreement counts only while its own Firm Sign template stays chosen.
  const [standardEmail, setStandardEmail] = useState(false);
  const agreementId =
    fromAgreement && !standardEmail && source === 'template' && templateId === fromTemplate
      ? fromAgreement
      : '';
  const agreement = useQuery({
    queryKey: ['templates', 'agreement', agreementId],
    queryFn: () => api.templates.get(agreementId),
    enabled: !!agreementId,
  });
  const [roles, setRoles] = useState<Record<string, RoleDraft>>({});
  const [roleErrors, setRoleErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const templates = useApiQuery([...TEMPLATES, 'list', '', false], () =>
    api.esign.templates.list(),
  );
  const template = useQuery({
    queryKey: templateKey(templateId),
    queryFn: () => api.esign.templates.get(templateId),
    enabled: !!templateId,
  });
  const members = useQuery({
    queryKey: ['esign', 'roles'],
    queryFn: () => api.esign.roles.list(),
    enabled: !!templateId && canListMembers,
  });
  // F07: undefined until typed, so a form opened from a return shows that return's name.
  const [typedTitle, setTitle] = useState<string>();
  const [clientId, setClientId] = useState(fromClient ?? '');
  // FS-R33: pick one of the client's documents when starting from the vault.
  const [documentId, setDocumentId] = useState(fromDocument ?? '');
  const [engagementId, setEngagementId] = useState(fromEngagement ?? '');
  const clientDocuments = useQuery({
    queryKey: ['documents', clientId, 'esign-start'],
    queryFn: () => api.documents.list(clientId, { limit: 100 }),
    enabled: !!clientId && source === 'vault',
  });
  const [titleError, setTitleError] = useState<string>();
  const services = useQuery({
    queryKey: ['engagements', clientId],
    queryFn: () => api.engagements.listForClient(clientId),
    enabled: !!clientId,
  });
  // Tax Returns Review 3 F07: the return's own service stays offered whatever its status.
  const open = (services.data ?? []).filter(
    (e) => ['PENDING', 'ACTIVE'].includes(e.status) || e.id === fromEngagement,
  );
  // F07: started from a tax return, the form says which return, and names the request for it.
  const forReturnDetail = useQuery({
    queryKey: ['tax-returns', 'detail', forReturn?.taxReturnId],
    queryFn: () => api.taxReturnWorkspace.get(forReturn!.taxReturnId),
    enabled: !!forReturn,
  });
  const returnName = forReturnDetail.data
    ? `${forReturnDetail.data.taxYear} ${forReturnDetail.data.formType ?? 'tax return'}`
    : null;
  const title = typedTitle ?? (returnName ? `${returnName} e-file signature` : '');
  // F07: the page that opened this form (the return), kept as Back on the wizard.
  const back = safeOrigin(useSearchParams().get(ORIGIN_PARAM));
  const [linkFailed, setLinkFailedState] = useState<{ id: string; message: string }>();
  const linkFailedRef = useRef<{ id: string; message: string } | undefined>(undefined);
  // FS-R33 (#71 item 6): the chosen file could not be added; the draft waits here with why.
  const [fileFailed, setFileFailed] = useState<{ id: string; message: string }>();
  const setLinkFailed = (v: { id: string; message: string }) => {
    linkFailedRef.current = v;
    setLinkFailedState(v);
  };
  const queryClient = useQueryClient();
  const create = useApiMutation((body: CreateEsignRequestBody) => api.esign.create(body));
  const use = useApiMutation((body: UseEsignTemplateBody) =>
    api.esign.templates.use(templateId, body),
  );
  const pending = create.isPending || use.isPending;
  const error = create.error ?? use.error;
  // Why the agreement's words cannot be the email; the request can still go with the standard one.
  const agreementProblem =
    agreementId && error instanceof ApiRequestError
      ? error.details?.find((d) => d.path === 'agreementTemplateId')?.message
      : undefined;

  async function opened(made: EsignRequestDetail) {
    let r = made;
    let fileFailedId: string | undefined;
    // From Documents' Request e-sign: the chosen file is the request's first document. If it
    // can't be added, the wizard still opens, where Add from Documents is one step.
    const startingDocument = fromDocument || (source === 'vault' ? documentId : '');
    if (startingDocument) {
      try {
        await api.esign.addFromVault(r.id, { documentId: startingDocument });
        r = await api.esign.get(r.id);
      } catch (e) {
        // The draft stands without it, and the user is told the file was not added and why.
        setFileFailed({ id: r.id, message: errorMessage(e, ESIGN_ERRORS) });
        fileFailedId = r.id;
      }
    }
    // F03db: from a tax return's Signatures, the request is that return's signature line from
    // the start. If it can't be linked, the draft stands and Link Firm Sign request still works.
    // Tax Returns Review 3 F07: only a line still waiting for a signature, never one already
    // signed; a link that fails is said, not hidden.
    if (forReturn) {
      try {
        let authId = forReturn.authorizationId;
        if (!authId) {
          const auths = await api.taxReturnWorkspace.authorizations(forReturn.taxReturnId);
          authId = auths.find((a) => a.status !== 'SIGNED' && !a.esignRequestId)?.id;
        }
        if (authId) {
          await api.taxReturnWorkspace.linkAuthorization(forReturn.taxReturnId, authId, {
            esignRequestId: r.id,
          });
          void queryClient.invalidateQueries({ queryKey: ['tax-returns'] });
        } else {
          setLinkFailed({
            id: r.id,
            message: 'This return has no signature line waiting for a request.',
          });
        }
      } catch (e) {
        setLinkFailed({ id: r.id, message: errorMessage(e) });
      }
    }
    // The wizard opens on the draft just made; the lists and counters catch up behind it.
    queryClient.setQueryData(requestKey(r.id), r);
    void queryClient.invalidateQueries({ queryKey: ['esign', 'requests', 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['esign', 'summary'] });
    if (fileFailedId === r.id) return;
    if (forReturn && !linked(r.id)) return;
    router.push(prepareHref(r.id));
  }
  // A request made for a return but not linked waits on this page with what happened.
  function linked(id: string) {
    return !(linkFailedRef.current && linkFailedRef.current.id === id);
  }
  function prepareHref(id: string) {
    const href = step ? stepHref(id, step) : `/firm-sign/requests/${id}/prepare`;
    return back ? withOrigin(href, back) : href;
  }

  function fromTemplateSubmit(agreementTemplateId: string) {
    const t = template.data;
    if (!t || t.archivedAt) return;
    const chosen = askedRoles(t.roles).map((r) => {
      const d = draftOf(roles, r, clientId);
      return { r, who: toWho(d), code: needsCode(r) ? d.accessCode.trim() : '' };
    });
    const missing: Record<string, string> = {};
    for (const c of chosen) {
      if (c.who === null) missing[c.r.key] = 'Choose who';
      if (needsCode(c.r) && !c.code) missing[`${c.r.key}.accessCode`] = 'Set an access code';
    }
    if (Object.keys(missing).length) return setRoleErrors(missing);
    const given = chosen.filter((c) => c.who || c.code);
    const parsed = UseEsignTemplateBody.safeParse({
      ...(title.trim() && { title }),
      ...(clientId && { clientId }),
      ...(engagementId && { engagementId }),
      ...(agreementTemplateId && { agreementTemplateId }),
      roles: given.map((c) => ({
        key: c.r.key,
        ...(c.who && { who: c.who }),
        ...(c.code && { accessCode: c.code }),
      })),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = roleErrorKey(issue.path, given);
        if (key) next[key] ??= issue.message;
        else if (issue.path[0] === 'title') setTitleError(issue.message);
        else setFormError(issue.message);
      }
      return setRoleErrors(next);
    }
    use.mutate(parsed.data, { onSuccess: opened });
  }

  function submit(agreementTemplateId = agreementId) {
    setTitleError(undefined);
    setFormError(undefined);
    setRoleErrors({});
    create.reset();
    use.reset();
    if (source === 'template' && templateId) return fromTemplateSubmit(agreementTemplateId);
    const parsed = CreateEsignRequestBody.safeParse({
      title,
      source: fromClient && clientId === fromClient ? 'CLIENT_RECORD' : 'TAB',
      ...(clientId && { clientId }),
      ...(engagementId && { engagementId }),
    });
    if (!parsed.success) {
      setTitleError(parsed.error.issues[0]?.message);
      return;
    }
    create.mutate(parsed.data, { onSuccess: opened });
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 data-testid="page-title" className="font-display text-3xl text-heading">
        New signature request
      </h1>
      <Card>
        <form
          noValidate
          className="flex max-w-xl flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {start === 'new-template' ? (
            // FS-R33 (#71 item 5): Upload a Template opens this form, so it says how a template is made.
            <div
              className="rounded-control border border-border bg-canvas p-3 text-sm text-text"
              data-testid="esign-new-template-note"
            >
              <p className="font-medium text-heading">Making a reusable template</p>
              <p>
                Start a request with the document, place its signers&apos; fields, then choose{' '}
                <strong>Save as template</strong> on the request&apos;s page. Nothing is sent until
                you send it.
              </p>
            </div>
          ) : null}
          {/* FS-R33 / FS-D02: one entry with three explicit ways to start. */}
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium text-text">Start from</legend>
            <div className="flex flex-wrap gap-4" data-testid="esign-start-options">
              {(
                [
                  ['upload', 'Upload Document'],
                  ['vault', 'Choose from Documents'],
                  ['template', 'Use Template'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="inline-flex items-center gap-2 text-sm text-heading">
                  <input
                    type="radio"
                    name="esign-start"
                    value={value}
                    checked={source === value}
                    onChange={() => {
                      setSource(value);
                      if (value !== 'template') setTemplateId('');
                      setRoles({});
                      setRoleErrors({});
                      use.reset();
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {source === 'template' && (
            <Select
              label="Template"
              value={templateId}
              onChange={(e) => {
                setTemplateId(e.target.value);
                setRoles({});
                setRoleErrors({});
                use.reset();
              }}
              options={[
                { value: '', label: 'Choose a template…' },
                ...(templates.data?.items ?? []).map((t) => ({ value: t.id, label: t.name })),
                ...(templateId && !templates.data?.items.some((t) => t.id === templateId)
                  ? [{ value: templateId, label: template.data?.name ?? 'not available' }]
                  : []),
              ]}
            />
          )}
          {source === 'vault' && clientId && (
            <Select
              label="Client document"
              value={documentId}
              onChange={(e) => setDocumentId(e.target.value)}
              options={[
                { value: '', label: clientDocuments.isPending ? 'Loading…' : 'Choose a document…' },
                ...(clientDocuments.data?.items ?? []).map((d) => ({
                  value: d.id,
                  label: d.fileName,
                })),
              ]}
            />
          )}
          {forReturn ? (
            <p
              className="rounded-lg bg-info-soft px-3 py-2 text-sm text-text"
              data-testid="for-return"
            >
              {returnName && forReturnDetail.data
                ? `For ${forReturnDetail.data.client.name}'s ${returnName} return. The request is linked to its signature line when you create it.`
                : 'For a tax return: the request is linked to its signature line when you create it.'}
            </p>
          ) : null}
          {fileFailed ? (
            <div
              role="alert"
              className="rounded-lg bg-danger-soft px-3 py-2 text-sm"
              data-testid="file-not-added"
            >
              <p className="font-semibold text-danger">
                The draft was made, but the chosen file was not added.
              </p>
              <p className="text-text">
                {fileFailed.message} In the draft, add it again with Add from Documents, or upload
                it.
              </p>
              <Button className="mt-2" onClick={() => router.push(prepareHref(fileFailed.id))}>
                Continue to the draft
              </Button>
            </div>
          ) : null}
          {linkFailed ? (
            <div
              role="alert"
              className="rounded-lg bg-danger-soft px-3 py-2 text-sm"
              data-testid="link-failed"
            >
              <p className="font-semibold text-danger">
                The request was made, but it is not linked to the return.
              </p>
              <p className="text-text">
                {linkFailed.message} On the return, use Link Firm Sign request to link it.
              </p>
              <Button className="mt-2" onClick={() => router.push(prepareHref(linkFailed.id))}>
                Continue to the request
              </Button>
            </div>
          ) : null}
          <Input
            label={templateId ? 'Document name (optional)' : 'Document name'}
            placeholder={template.data?.name}
            maxLength={200}
            value={title}
            error={titleError}
            onChange={(e) => setTitle(e.target.value)}
          />
          <ClientPicker
            value={clientId}
            fromClient={fromClient}
            onChange={(id) => {
              setClientId(id);
              setEngagementId('');
            }}
          />
          {clientId && (
            <Select
              label="Service (optional)"
              value={engagementId}
              onChange={(e) => setEngagementId(e.target.value)}
              options={[
                { value: '', label: 'Not for a particular service' },
                ...open.map((e) => ({ value: e.id, label: e.title })),
              ]}
            />
          )}
          {templateId && template.data && (
            <TemplateRoles
              roles={template.data.roles}
              clientId={clientId}
              drafts={roles}
              errors={roleErrors}
              members={memberOptions(members.data)}
              onChange={(key, draft) => {
                setRoles((x) => ({ ...x, [key]: draft }));
                setRoleErrors(({ [key]: _, ...rest }) => rest);
              }}
            />
          )}
          {agreementId ? (
            <p className="text-sm text-text" data-testid="agreement-note">
              {agreement.data
                ? `The email to the signers comes from the agreement “${agreement.data.name}”, filled for the client.`
                : 'The email to the signers comes from the engagement agreement, filled for the client.'}{' '}
              You choose who signs here, and check everything before it is sent; the email can still
              be changed in Settings.
            </p>
          ) : null}
          {templateId && (template.isError || template.data?.archivedAt) && (
            <p role="alert" className="text-sm text-danger">
              {template.data?.archivedAt
                ? ESIGN_ERRORS.TEMPLATE_ARCHIVED
                : errorMessage(template.error, ESIGN_ERRORS)}
            </p>
          )}
          <p className="text-sm text-muted">
            {templateId && step === 'fields'
              ? "The template's documents, fields and settings are copied into a draft. Next you change its fields; Save as template on that request publishes them as the template's next version."
              : templateId
                ? "The template's documents, fields and settings are copied; the template itself doesn't change. Next you check them and send."
                : "The signed copy is filed in the client's documents. Next you add the documents and the people who sign."}
          </p>
          {agreementProblem && (
            <div
              role="alert"
              className="flex flex-col items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm"
              data-testid="agreement-problem"
            >
              <p className="text-danger">{agreementProblem}.</p>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setStandardEmail(true);
                  submit('');
                }}
              >
                Use the standard email instead
              </Button>
            </div>
          )}
          {(formError || (error && !agreementProblem)) && (
            <p role="alert" className="text-sm text-danger">
              {formError ?? errorMessage(error, ESIGN_ERRORS)}
            </p>
          )}
          <div>
            <Button
              type="submit"
              disabled={pending || (!!templateId && (!template.data || !!template.data.archivedAt))}
            >
              Continue
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
