'use client';

import {
  SERVICE_TEMPLATE_KINDS,
  type ServiceTemplateKind,
  type ServiceTemplateLink,
} from '@firmivra/types';
import { Badge, Button } from '@firmivra/ui';
import Link from 'next/link';
import { api } from '../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../lib/errors';
import { useFirm } from '../../../../../components/firm-context';
import { TemplatePicker } from '../../../../../components/template-picker';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';

type Target = { serviceId: string } | { packageId: string };

const SLOTS: readonly { kind: ServiceTemplateKind; title: string; none: string; pick: string }[] = [
  {
    kind: 'INTAKE',
    title: 'Intake',
    none: 'No intake template yet.',
    pick: 'Choose one of your active Intake & Organizer templates.',
  },
  {
    kind: 'AGREEMENT',
    title: 'Agreement',
    none: 'No agreement template yet.',
    pick: 'Choose one of your active Engagement Agreement templates.',
  },
  {
    kind: 'WORKFLOW',
    title: 'Workflow',
    none: 'No workflow template yet.',
    pick: 'Choose one of your active Tax Workflow, Bookkeeping or Task templates.',
  },
];

const ERRORS = {
  INVALID_LINK: 'That template is already here.',
  TEMPLATE_NOT_ACTIVE: 'That template is no longer active. Activate it in Templates first.',
  TEMPLATE_KIND_MISMATCH: 'That kind of template does not fit here.',
};

/**
 * Templates Review 3 M18: the firm's approved intake, agreement and workflow templates mapped to
 * a service or a package. A mapping only records what fits: it sends and starts nothing, and it
 * changes neither the template nor what clients sign. Owners and Admins change it.
 */
export function ServiceTemplates({ target, noun }: { target: Target; noun: string }) {
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  const key = ['templates', 'service-links', target] as const;
  const links = useApiQuery(key, () => api.templateLinks.services(target));
  const add = useApiMutation(
    (body: { kind: ServiceTemplateKind; templateId: string }) =>
      'serviceId' in target
        ? api.templateLinks.addToService({ ...target, ...body })
        : api.templateLinks.addToPackage({ ...target, ...body }),
    { invalidate: key },
  );
  const remove = useApiMutation((id: string) => api.templateLinks.removeService(id), {
    invalidate: key,
  });
  const problem = add.error ?? remove.error;

  if (links.isPending) return <p className="text-sm text-muted">Loading templates…</p>;
  if (links.isError) {
    return (
      <p className="text-sm text-muted">
        {errorCode(links.error) === 'FORBIDDEN'
          ? "Your role can't see templates. Ask an Owner or Admin for access."
          : errorMessage(links.error)}
      </p>
    );
  }
  return (
    <div className="space-y-4" data-testid="service-templates">
      <p className="text-sm text-muted">
        The approved templates your team uses for this {noun}. Nothing is sent or started by itself.
      </p>
      {SLOTS.map((slot) => {
        const rows = links.data.filter((l) => l.kind === slot.kind);
        return (
          <section
            key={slot.kind}
            aria-label={slot.title}
            className="space-y-2 border-t border-divider pt-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-heading">{slot.title}</h3>
              {manager ? (
                <TemplatePicker
                  kind={SERVICE_TEMPLATE_KINDS[slot.kind]}
                  context={{}}
                  target={slot.title}
                  channel=""
                  maxLength={0}
                  subtitle={`${slot.pick} It is added to this ${noun}; the template itself is not changed.`}
                  onPick={() => undefined}
                  onChoose={(t) => {
                    remove.reset();
                    add.mutate({ kind: slot.kind, templateId: t.id });
                  }}
                />
              ) : null}
            </div>
            {rows.length ? (
              <ul className="space-y-2">
                {rows.map((l) => (
                  <Mapped
                    key={l.id}
                    link={l}
                    busy={remove.isPending}
                    onRemove={
                      manager
                        ? () => {
                            add.reset();
                            remove.mutate(l.id);
                          }
                        : undefined
                    }
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{slot.none}</p>
            )}
          </section>
        );
      })}
      {problem ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(problem, ERRORS)}
        </p>
      ) : null}
    </div>
  );
}

function Mapped({
  link,
  busy,
  onRemove,
}: {
  link: ServiceTemplateLink;
  busy: boolean;
  onRemove?: (() => void) | undefined;
}) {
  const t = link.template;
  const name = t?.name ?? 'A private template';
  return (
    <li className="flex items-center justify-between gap-2 text-sm">
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        {t ? (
          <Link
            href={`/templates/${link.templateId}/edit`}
            className="min-w-0 break-words font-medium text-link"
          >
            {name}
          </Link>
        ) : (
          <span className="text-muted">{name}</span>
        )}
        {t && t.status !== 'ACTIVE' ? (
          <Badge tone="warning">{t.status === 'ARCHIVED' ? 'Archived' : 'Not active'}</Badge>
        ) : null}
      </span>
      {onRemove ? (
        <Button variant="ghost" disabled={busy} aria-label={`Remove ${name}`} onClick={onRemove}>
          Remove
        </Button>
      ) : null}
    </li>
  );
}
