'use client';

import type { MessageTemplateRow } from '@firmivra/types';
import { ActionMenu, type ActionMenuItem, Button, Checkbox, Modal } from '@firmivra/ui';
import {
  Archive,
  ArrowCounterClockwise,
  PauseCircle,
  CheckCircle,
  Copy,
  DotsThreeVertical,
  Eye,
  PencilSimple,
  ShareNetwork,
  Star,
} from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { OriginLink, useOriginNavigate } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { ApiRequestError } from '@firmivra/types';
import { errorMessage } from '../../../../../lib/errors';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { DialogLead, PreviewDialog } from './template-dialogs';
import { TEMPLATES_KEY, TEMPLATE_ERRORS, dayText, quiet } from './templates-shared';
import { useTemplateGrants } from './template-grants';
import { blockedUseReason, templateUse, type TemplateUse } from './use-template';

type Dialog = 'preview' | 'share' | 'archive' | 'deactivate';

/**
 * The three-dot menu of one template: Edit, Preview, Activate (a draft, CM-F12), Deactivate (an
 * active one, C22), Duplicate, Share, Favorite, Archive. Activate and Deactivate are an Owner's or
 * Admin's; Staff see who can do them. Deactivate and Archive ask first (TP-F10).
 */
export function TemplateMenu({
  row,
  onNotice,
}: {
  row: Pick<MessageTemplateRow, 'id' | 'name' | 'kind' | 'status' | 'favorite'>;
  onNotice: (text: string, tone: 'success' | 'error') => void;
}) {
  // TP-F01: Edit and a duplicate open with this list as their origin, so Cancel comes back to it.
  const open = useOriginNavigate();
  const [dialog, setDialog] = useState<Dialog>();
  const options = { invalidate: [...TEMPLATES_KEY] };
  const fail = (e: unknown) => onNotice(errorMessage(e, TEMPLATE_ERRORS), 'error');
  const duplicate = useApiMutation(() => api.templates.duplicate(row.id), options);
  const favorite = useApiMutation(
    () => (row.favorite ? api.templates.unfavorite(row.id) : api.templates.favorite(row.id)),
    options,
  );
  const restore = useApiMutation(() => api.templates.restore(row.id), options);
  const { role } = useFirm();
  const can = useMyGrants();
  // M19: who holds Approve on Templates (by default the Owner and Admins).
  const canActivate = role === 'OWNER' || can('TEMPLATES', 'APPROVE');
  const activate = useApiMutation(async () => {
    const t = await api.templates.get(row.id);
    return api.templates.update(row.id, { status: 'ACTIVE', etag: t.etag });
  }, options);
  // C22: an active template back to draft: no longer offered for use until it is activated again.
  const deactivate = useApiMutation(async (confirm: boolean) => {
    const t = await api.templates.get(row.id);
    return api.templates.update(row.id, {
      status: 'DRAFT',
      etag: t.etag,
      ...(confirm ? { confirmAutomationImpact: true } : {}),
    });
  }, options);
  // An active automation sends it: the dialog says so, and its next press is the confirmation.
  const [inUse, setInUse] = useState<string>();
  const closeDeactivate = () => {
    setDialog(undefined);
    setInUse(undefined);
  };
  const item = (
    label: string,
    icon: typeof Eye,
    onSelect: () => void,
    danger?: boolean,
  ): ActionMenuItem => ({
    label,
    icon,
    onSelect,
    ...(danger ? { danger } : {}),
  });
  // M19: what the grid's Templates cells give (view only: preview and favorites).
  const { canCreate, canEdit } = useTemplateGrants();
  const all: (ActionMenuItem & { needs?: 'CREATE' | 'EDIT' })[] = [
    { ...item('Edit', PencilSimple, () => open(`/templates/${row.id}/edit`)), needs: 'EDIT' },
    item('Preview', Eye, () => setDialog('preview')),
    ...(row.status === 'DRAFT'
      ? [
          canActivate
            ? // Awaited, not mutate's callbacks: those are dropped when the list reloads under the
              // menu (a search still loading), and the reason would never show.
              item('Activate', CheckCircle, () => {
                activate
                  .mutateAsync(undefined)
                  .then(
                    () => onNotice(`${row.name} is active and can be used now.`, 'success'),
                    fail,
                  );
              })
            : {
                ...item('Activate', CheckCircle, () =>
                  onNotice('Ask an Owner or Admin to activate this template.', 'error'),
                ),
                restricted: 'Owner or Admin',
              },
        ]
      : []),
    ...(row.status === 'ACTIVE'
      ? [
          canActivate
            ? item('Deactivate', PauseCircle, () => setDialog('deactivate'))
            : {
                ...item('Deactivate', PauseCircle, () =>
                  onNotice('Ask an Owner or Admin to deactivate this template.', 'error'),
                ),
                restricted: 'Owner or Admin',
              },
        ]
      : []),
    {
      ...item('Duplicate', Copy, () =>
        duplicate.mutate(undefined, {
          onSuccess: (d) => open(`/templates/${d.id}/edit`),
          onError: fail,
        }),
      ),
      needs: 'CREATE',
    },
    { ...item('Share', ShareNetwork, () => setDialog('share')), needs: 'EDIT' },
    item(row.favorite ? 'Remove Favorite' : 'Add to Favorites', Star, () =>
      favorite.mutate(undefined, { onError: fail }),
    ),
    {
      ...(row.status === 'ARCHIVED'
        ? item('Restore', ArrowCounterClockwise, () => {
            restore
              .mutateAsync(undefined)
              .then(() => onNotice(`${row.name} restored as a draft.`, 'success'), fail);
          })
        : item('Archive', Archive, () => setDialog('archive'), true)),
      needs: 'CREATE',
    },
  ];
  const items: ActionMenuItem[] = all
    .filter(({ needs }) => (needs === 'CREATE' ? canCreate : needs === 'EDIT' ? canEdit : true))
    .map(({ needs: _needs, ...rest }) => rest);
  return (
    <>
      <ActionMenu
        label={`Actions for ${row.name}`}
        sections={[{ items }]}
        trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-4" />}
      />
      {dialog === 'preview' ? (
        <PreviewDialog template={row} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'share' ? (
        <ShareDialog
          row={row}
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setDialog(undefined);
            onNotice('Sharing saved.', 'success');
          }}
        />
      ) : null}
      {dialog === 'deactivate' ? (
        <Modal
          open
          title="Deactivate this template?"
          subtitle={row.name}
          onClose={closeDeactivate}
          footer={
            <>
              <Button variant="secondary" onClick={closeDeactivate}>
                Keep Active
              </Button>
              <Button
                disabled={deactivate.isPending}
                onClick={() => {
                  deactivate.mutateAsync(inUse !== undefined).then(
                    () => {
                      closeDeactivate();
                      onNotice(`${row.name} is a draft again.`, 'success');
                    },
                    (e: unknown) => {
                      if (e instanceof ApiRequestError && e.code === 'AUTOMATION_IN_USE')
                        setInUse(e.message);
                      else fail(e as Error);
                    },
                  );
                }}
              >
                {inUse === undefined ? 'Deactivate' : 'Deactivate Anyway'}
              </Button>
            </>
          }
        >
          <DialogLead area="archive">
            Deactivating makes it a draft again; what was already sent stays as it was.
          </DialogLead>
          <p className="text-sm text-text" data-testid="deactivate-note">
            It goes back to draft: New Message, Communications and automations stop offering it
            until an Owner or Admin activates it again. What was already sent stays as it is.
          </p>
          {inUse === undefined ? null : (
            <p role="alert" className="mt-3 text-sm text-warning" data-testid="automation-warning">
              {inUse} Deactivating it stops them from sending it.
            </p>
          )}
        </Modal>
      ) : null}
      {dialog === 'archive' ? (
        <ArchiveDialog
          template={row}
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setDialog(undefined);
            onNotice(`${row.name} archived.`, 'success');
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Archive, asked first (TP-F10): the template's name, what archiving does, how often it was used and
 * the active automations that use it. Its versions and the messages already sent stay; Restore
 * brings it back as a draft. Used by the row menu and the editor.
 */
export function ArchiveDialog({
  template,
  onClose,
  onDone,
}: {
  template: Pick<MessageTemplateRow, 'id' | 'name'>;
  onClose: () => void;
  onDone: () => void;
}) {
  const detail = useApiQuery([...TEMPLATES_KEY, 'detail', template.id], () =>
    api.templates.get(template.id),
  );
  const [warn, setWarn] = useState<string>();
  const archive = useApiMutation(
    (confirm: boolean) =>
      api.templates.archive(template.id, confirm ? { confirmAutomationImpact: true } : {}),
    { invalidate: [...TEMPLATES_KEY] },
  );
  const d = detail.data;
  const automations = d?.automationCount ?? 0;
  // The automations were shown (or the API named them since): this Archive is the confirmation.
  const impact = automations > 0 || warn !== undefined;
  // mutateAsync, not mutate's callbacks: the refetch after an archive drops the row, which can
  // unmount this dialog (and its menu) first, and mutate's callbacks then never run.
  const go = () =>
    void archive.mutateAsync(impact).then(onDone, (e: unknown) => {
      if (e instanceof ApiRequestError && e.code === 'AUTOMATION_IN_USE') setWarn(e.message);
    });
  const usage = detail.isPending
    ? 'Checking where it is used…'
    : !d
      ? 'We could not check where it is used.'
      : d.useCount === 0
        ? 'It has not been used yet.'
        : `Used ${d.useCount} time${d.useCount === 1 ? '' : 's'}${d.lastUsedAt ? `, last on ${dayText(d.lastUsedAt)}` : ''}.`;
  const failed =
    archive.isError &&
    !(archive.error instanceof ApiRequestError && archive.error.code === 'AUTOMATION_IN_USE');
  return (
    <Modal
      open
      title="Archive template?"
      subtitle={template.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep
          </Button>
          <Button disabled={archive.isPending || detail.isPending} onClick={go}>
            {impact ? 'Archive Anyway' : 'Archive'}
          </Button>
        </>
      }
    >
      <DialogLead area="archive">What was already sent stays as it was.</DialogLead>
      <div className="flex flex-col gap-3 text-sm text-text" data-testid="archive-dialog">
        <p>
          It leaves the library and every template picker, so no one can use it in a new message or
          automation. The messages already sent with it and its versions stay, and Restore brings it
          back as a draft.
        </p>
        <p data-testid="archive-usage">{usage}</p>
        {impact ? (
          <p role="alert" className="text-warning" data-testid="automation-warning">
            {warn ?? `${automations} active automation${automations === 1 ? ' uses' : 's use'} it.`}{' '}
            Archiving it stops them from sending it.
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="text-danger">
            {errorMessage(archive.error, TEMPLATE_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * Use on a template's row (`templateUse`): an Email or SMS template opens a Communications draft
 * copied from it; a Task, Document Request or Intake template starts its module's own task,
 * request or send from the template it stands for (TP-F08). When it can't be used (a draft, an
 * archived one, nothing chosen yet, Tax Workflow or Bookkeeping) Use stays in place switched off,
 * with the reason on hover, for screen readers and on a press (TP-F13, TP-F14).
 */
export function UseTemplate({
  row,
  className,
  onNotice,
}: {
  row: Pick<MessageTemplateRow, 'id' | 'name' | 'kind' | 'status' | 'linkedTemplateId'>;
  className: string;
  onNotice: (text: string, tone: 'success' | 'error') => void;
}) {
  const { role } = useFirm();
  const reasonId = useId();
  const can = useMyGrants();
  // M19: who holds Approve on Templates (by default the Owner and Admins).
  const canActivate = role === 'OWNER' || can('TEMPLATES', 'APPROVE');
  const links = useApiQuery([...TEMPLATES_KEY, 'esign-links'], () => api.templateLinks.esign());
  const base = templateUse(row, canActivate);
  // R3-R02: an Engagement Agreement opens a Firm Sign draft from its linked esign template,
  // never from the message template's own id (which would 404).
  const use: TemplateUse | null =
    row.kind === 'ENGAGEMENT_AGREEMENT'
      ? blockedUseReason(row.status, canActivate)
        ? { reason: blockedUseReason(row.status, canActivate)! }
        : (() => {
            const link = links.data?.find((l) => l.templateId === row.id);
            return link
              ? {
                  // Templates M09: the agreement too, so its words become the request's email.
                  href: `/firm-sign/new?templateId=${link.esignTemplateId}&agreement=${row.id}`,
                  label: 'Use in Firm Sign',
                }
              : {
                  reason:
                    'Link this agreement to a Firm Sign template under Structure in the editor first.',
                };
          })()
      : base;
  if (!use) return null;
  if ('href' in use) {
    const text = use.label ?? 'Use';
    return (
      // TP-F01: the page Use opens offers Back to this list, also when it can't start.
      <OriginLink href={use.href} aria-label={`${text} ${row.name}`} className={className}>
        {text}
      </OriginLink>
    );
  }
  const { reason } = use;
  return (
    <>
      <button
        type="button"
        aria-disabled="true"
        aria-label={`Use ${row.name}`}
        aria-describedby={reasonId}
        title={reason}
        onClick={() => onNotice(reason, 'error')}
        data-testid="use-blocked"
        className="inline-flex min-h-9 cursor-not-allowed items-center rounded-control border border-divider bg-canvas px-4 text-sm font-semibold text-muted"
      >
        Use
      </button>
      <span id={reasonId} hidden>
        {reason}
      </span>
    </>
  );
}

function ShareDialog({
  row,
  onClose,
  onDone,
}: {
  row: Pick<MessageTemplateRow, 'id' | 'name'>;
  onClose: () => void;
  onDone: () => void;
}) {
  const detail = useApiQuery([...TEMPLATES_KEY, 'detail', row.id], () => api.templates.get(row.id));
  const team = useApiQuery([...TEMPLATES_KEY, 'members'], () => api.team.list());
  const [picked, setPicked] = useState<string[]>();
  const chosen = picked ?? (detail.data?.sharedWith ?? []).map((m) => m.userId);
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  const save = useApiMutation(() => api.templates.setShares(row.id, { userIds: chosen }), {
    invalidate: [...TEMPLATES_KEY],
  });
  return (
    <Modal
      open
      title="Share Template"
      subtitle={row.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending || !detail.data}
            onClick={() => save.mutate(undefined, { onSuccess: onDone })}
          >
            Save Sharing
          </Button>
        </>
      }
    >
      <DialogLead area="share">Choose who may use this template.</DialogLead>
      <div className="flex flex-col gap-2" data-testid="share-dialog">
        {members.length === 0 ? (
          <p className={quiet}>{team.isPending ? 'Loading…' : 'No team members to share with.'}</p>
        ) : (
          members.map((m) => (
            <Checkbox
              key={m.user.id}
              label={m.user.name}
              checked={chosen.includes(m.user.id)}
              onChange={(e) =>
                setPicked(
                  e.target.checked ? [...chosen, m.user.id] : chosen.filter((x) => x !== m.user.id),
                )
              }
            />
          ))
        )}
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error, TEMPLATE_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
