'use client';

import type { AdvisoryActionItemRow, AdvisoryRecommendationRow } from '@firmivra/types';
import {
  ActionMenu,
  Badge,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Table,
  Textarea,
  type ActionMenuItem,
  type Column,
} from '@firmivra/ui';
import {
  ArrowRight,
  CheckCircle,
  DotsThreeVertical,
  Eye,
  EyeSlash,
  Flag,
  ListChecks,
  NotePencil,
  PencilSimple,
  Play,
  Plus,
  Prohibit,
  Target,
  XCircle,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useDeferredValue, useId, useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { ErrorLine, useMembers } from './ba-dialogs';
import { FilterSelect, SearchBox, serverPaging, useAct } from './ba-list-kit';
import { BaShell } from './ba-shell';
import { catalogMatches } from './catalog-matches';
import { PROPOSED_HELP } from './field-help';
import {
  ACTION_STATUS,
  AREA_LABEL,
  ASSIGNEE_KIND,
  ActionStatusPill,
  BASE,
  BA_KEY,
  PRIORITY,
  PriorityPill,
  REC_STATUS,
  RecStatusPill,
  SectionHead,
  card,
  centsOf,
  dayText,
  errorText,
  money,
  primary,
} from './ba-shared';

const SIZE = 8;

type Ask = ReturnType<typeof useAct>['ask'];
/**
 * Show or hide a recommendation or task on the client portal (a row menu item). A-X05: a change
 * of what the client can see is confirmed first, either way.
 */
const visibilityItem = (
  ask: Ask,
  label: string,
  on: boolean,
  work: (clientVisible: boolean) => Promise<unknown>,
): ActionMenuItem =>
  on
    ? {
        label: 'Hide from Client Portal',
        icon: EyeSlash,
        onSelect: () =>
          ask(
            {
              title: 'Hide from the client?',
              message: `${label} will no longer show on the client portal.`,
              confirm: 'Hide from Client',
            },
            () => work(false),
            `${label} hidden from the client.`,
          ),
      }
    : {
        label: 'Show on Client Portal',
        icon: Eye,
        onSelect: () =>
          ask(
            {
              title: 'Show to the client?',
              message: `${label} will show on the client portal, where the client can see it.`,
              confirm: 'Show to Client',
            },
            () => work(true),
            `${label} shown to the client.`,
          ),
      };

/** /business-advisory/action-plans: recommendations and the action items that carry them out. */
export function ActionPlans() {
  const clients = useApiQuery([...BA_KEY, 'pick-clients'], () =>
    api.advisory.clients({ pageSize: 100 }),
  );
  const [clientId, setClientId] = useState('');
  const one = clientId ? { advisoryClientId: clientId } : {};
  return (
    <BaShell>
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect
          label="Client"
          all="All Clients"
          value={clientId}
          onChange={setClientId}
          options={(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.client.name }))}
          width="w-56"
        />
      </div>
      <RecommendationsSection key={`recs-${clientId}`} {...one} />
      <ActionItemsSection key={`tasks-${clientId}`} {...one} />
      <section
        className={`${card} flex flex-wrap items-center justify-between gap-3`}
        aria-label="Milestones"
        data-testid="ba-milestones-note"
      >
        <SectionHead
          icon={Flag}
          title="Milestones"
          subtitle="Milestones are tracked with their goals: target dates, owners, status and progress."
        />
        <Link
          href={`${BASE}/goals`}
          className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline"
        >
          Open Goals &amp; Milestones <ArrowRight aria-hidden weight="bold" className="size-4" />
        </Link>
      </section>
    </BaShell>
  );
}

/**
 * Recommendations: every client's (the Action Plans tab, or one picked there) or one client's
 * (their Recommendations tab: no client column, and new ones are theirs).
 */
export function RecommendationsSection({ advisoryClientId: fixed }: { advisoryClientId?: string }) {
  const { ask, toast, say } = useAct();
  const clients = useApiQuery([...BA_KEY, 'pick-clients'], () =>
    api.advisory.clients({ pageSize: 100 }),
  );
  const nameOf = (advisoryClientId: string) =>
    clients.data?.items.find((c) => c.id === advisoryClientId)?.client.name ?? '—';
  const clientId = fixed ?? '';
  const [adding, setAdding] = useState(false);
  // Recommendations.
  const [recSearch, setRecSearch] = useState('');
  const [recStatus, setRecStatus] = useState('');
  const [visible, setVisible] = useState('');
  const [recPage, setRecPage] = useState(1);
  const recTerm = useDeferredValue(recSearch.trim());
  const recs = useApiQuery(
    [...BA_KEY, 'recommendations', clientId, recTerm, recStatus, visible, recPage],
    () =>
      api.advisory.recommendations({
        ...(clientId ? { advisoryClientId: clientId } : {}),
        ...(recTerm ? { search: recTerm } : {}),
        ...(recStatus ? { status: recStatus as never } : {}),
        ...(visible ? { clientVisible: visible === 'yes' } : {}),
        page: recPage,
        pageSize: SIZE,
      }),
  );
  const recFilter = (set: (v: string) => void) => (v: string) => {
    set(v);
    setRecPage(1);
  };
  const recMoves = (r: AdvisoryRecommendationRow): ActionMenuItem[] => {
    const to = (status: string, label: string, icon: ActionMenuItem['icon']) => ({
      label,
      icon,
      // A-X05: a status change is confirmed first.
      onSelect: () =>
        ask(
          {
            title: `${label}?`,
            message: `${r.title} moves from ${REC_STATUS[r.status] ?? r.status} to ${REC_STATUS[status] ?? status}.`,
            confirm: label,
          },
          () => api.advisory.updateRecommendation(r.id, { status: status as never }),
          `${r.title}: ${REC_STATUS[status]?.toLowerCase()}.`,
        ),
    });
    const moves: ActionMenuItem[] = [];
    if (r.status === 'PROPOSED')
      moves.push(to('ACCEPTED', 'Accept', CheckCircle), to('DECLINED', 'Decline', XCircle));
    if (r.status === 'ACCEPTED') moves.push(to('IN_PROGRESS', 'Start', Play));
    if (r.status === 'ACCEPTED' || r.status === 'IN_PROGRESS')
      moves.push(to('IMPLEMENTED', 'Mark Implemented', Flag));
    if (r.status !== 'NOT_APPLICABLE' && r.status !== 'IMPLEMENTED')
      moves.push(to('NOT_APPLICABLE', 'Not Applicable', Prohibit));
    if (r.status !== 'PROPOSED') moves.push(to('PROPOSED', 'Back to Proposed', ArrowRight));
    return moves;
  };
  const visibility = (label: string, on: boolean, work: (v: boolean) => Promise<unknown>) =>
    visibilityItem(ask, label, on, work);
  const recCols: Column<AdvisoryRecommendationRow>[] = [
    {
      id: 'title',
      label: 'Recommendation',
      cell: (r) => (
        <span className="flex max-w-80 flex-col">
          <span className="font-semibold text-heading">{r.title}</span>
          {r.rationale ? <span className="line-clamp-2 text-muted">{r.rationale}</span> : null}
        </span>
      ),
    },
    {
      id: 'client',
      label: 'Client',
      cell: (r) => (
        <Link
          href={`${BASE}/clients/${r.advisoryClientId}/recommendations`}
          className="hover:underline"
        >
          {nameOf(r.advisoryClientId)}
        </Link>
      ),
    },
    { id: 'category', label: 'Category', cell: (r) => r.category ?? '—' },
    {
      id: 'impact',
      label: 'Potential Impact',
      className: 'whitespace-nowrap',
      cell: (r) => r.impactLabel ?? (r.impactCents === null ? '—' : money(r.impactCents)),
    },
    {
      id: 'status',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (r) => <RecStatusPill status={r.status} />,
    },
    {
      id: 'visible',
      label: 'Client Portal',
      className: 'whitespace-nowrap',
      cell: (r) =>
        r.clientVisible ? (
          <Badge tone="success">Visible</Badge>
        ) : (
          <Badge tone="neutral">Staff only</Badge>
        ),
    },
    {
      id: 'updated',
      label: 'Updated',
      className: 'whitespace-nowrap',
      cell: (r) => dayText(r.updatedAt),
    },
  ];
  const recColsShown = fixed ? recCols.filter((c) => c.id !== 'client') : recCols;
  return (
    <>
      {toast}
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Recommendations"
        data-testid="ba-recommendations"
      >
        <SectionHead
          icon={Target}
          title="Recommendations"
          subtitle="What the advisor proposes, its potential impact and where it stands."
        />
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox
            value={recSearch}
            onChange={recFilter(setRecSearch)}
            label="Search recommendations"
          />
          <FilterSelect
            label="Recommendation status"
            all="All Statuses"
            value={recStatus}
            onChange={recFilter(setRecStatus)}
            options={Object.entries(REC_STATUS).map(([value, label]) => ({ value, label }))}
          />
          <FilterSelect
            label="Client portal"
            all="Visible or Not"
            value={visible}
            onChange={recFilter(setVisible)}
            options={[
              { value: 'yes', label: 'Visible to client' },
              { value: 'no', label: 'Staff only' },
            ]}
          />
          <button
            type="button"
            className={`${primary} ml-auto`}
            disabled={recs.isError}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Add Recommendation
          </button>
        </div>
        <Table
          rows={recs.data?.items ?? []}
          columns={recColsShown}
          rowKey={(r) => r.id}
          caption="Recommendations"
          dense
          noun="recommendations"
          pageSize={SIZE}
          loading={recs.isPending}
          emptyTitle={recs.isError ? 'Recommendations are not available' : 'No recommendations'}
          emptyText={
            recs.isError
              ? 'We could not load them. Try again in a moment.'
              : 'Add a recommendation for an advisory client.'
          }
          rowActions={(r) => (
            <ActionMenu
              label={`Actions for ${r.title}`}
              trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-5" />}
              sections={[
                { items: recMoves(r) },
                {
                  items: [
                    visibility(r.title, r.clientVisible, (clientVisible) =>
                      api.advisory.updateRecommendation(r.id, { clientVisible }),
                    ),
                  ],
                },
              ]}
            />
          )}
          server={serverPaging(recs.data, SIZE, recPage, setRecPage)}
        />
      </section>
      {adding ? (
        <AddRecommendationDialog
          {...(clientId ? { advisoryClientId: clientId } : {})}
          onClose={() => setAdding(false)}
          onAdded={(title) => {
            setAdding(false);
            say(`Recommendation added: ${title}`);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Action items and tasks: every client's (the Action Plans tab) or one client's (their Tasks
 * tab: no client column, and new ones are theirs).
 */
export function ActionItemsSection({ advisoryClientId: fixed }: { advisoryClientId?: string }) {
  const { ask, toast, say } = useAct();
  const members = useMembers();
  const clientId = fixed ?? '';
  const [adding, setAdding] = useState(false);
  // A-X11 (B30): Edit Action Item.
  const [editing, setEditing] = useState<AdvisoryActionItemRow>();
  // Action items.
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatus, setTaskStatus] = useState('');
  const [kind, setKind] = useState('');
  const [assignee, setAssignee] = useState('');
  const [dueBefore, setDueBefore] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [taskPage, setTaskPage] = useState(1);
  const taskTerm = useDeferredValue(taskSearch.trim());
  const tasks = useApiQuery(
    [
      ...BA_KEY,
      'action-items',
      clientId,
      taskTerm,
      taskStatus,
      kind,
      assignee,
      dueBefore,
      overdue,
      taskPage,
    ],
    () =>
      api.advisory.actionItems({
        ...(clientId ? { advisoryClientId: clientId } : {}),
        ...(taskTerm ? { search: taskTerm } : {}),
        ...(taskStatus ? { status: taskStatus as never } : {}),
        ...(kind ? { assigneeKind: kind as never } : {}),
        ...(assignee ? { assigneeUserId: assignee } : {}),
        ...(dueBefore ? { dueBefore } : {}),
        ...(overdue ? { overdue: true } : {}),
        page: taskPage,
        pageSize: SIZE,
      }),
  );
  const taskFilter = (set: (v: string) => void) => (v: string) => {
    set(v);
    setTaskPage(1);
  };
  const taskMoves = (a: AdvisoryActionItemRow): ActionMenuItem[] => {
    const to = (status: string, label: string, icon: ActionMenuItem['icon']) => ({
      label,
      icon,
      // A-X05: a status change (Cancel among them) is confirmed first.
      onSelect: () =>
        ask(
          {
            title: `${label}?`,
            message: `${a.title} moves from ${ACTION_STATUS[a.status] ?? a.status} to ${ACTION_STATUS[status] ?? status}.`,
            confirm: label,
            ...(status === 'CANCELLED' ? { danger: true } : {}),
          },
          () => api.advisory.updateActionItem(a.id, { status: status as never }),
          `${a.title}: ${ACTION_STATUS[status]?.toLowerCase()}.`,
        ),
    });
    const moves: ActionMenuItem[] = [];
    if (a.status === 'NOT_STARTED') moves.push(to('IN_PROGRESS', 'Start', Play));
    if (a.status === 'NOT_STARTED' || a.status === 'IN_PROGRESS')
      moves.push(to('DONE', 'Mark Done', CheckCircle), to('CANCELLED', 'Cancel', XCircle));
    if (a.status === 'DONE' || a.status === 'CANCELLED')
      moves.push(to('IN_PROGRESS', 'Reopen', ArrowRight));
    return moves;
  };
  const visibility = (label: string, on: boolean, work: (v: boolean) => Promise<unknown>) =>
    visibilityItem(ask, label, on, work);
  // A-X11 (B30): the item whose progress notes are open.
  const [notesFor, setNotesFor] = useState<AdvisoryActionItemRow>();
  const taskCols: Column<AdvisoryActionItemRow>[] = [
    {
      id: 'title',
      label: 'Action Item',
      cell: (a) => (
        <span className="flex max-w-80 flex-col">
          <span className="font-semibold text-heading">{a.title}</span>
          {a.details ? <span className="line-clamp-2 text-muted">{a.details}</span> : null}
        </span>
      ),
    },
    {
      id: 'client',
      label: 'Client',
      cell: (a) => (
        <Link href={`${BASE}/clients/${a.advisoryClientId}/tasks`} className="hover:underline">
          {a.client.name}
        </Link>
      ),
    },
    {
      id: 'assignee',
      label: 'Assigned To',
      cell: (a) => (
        <span className="flex flex-col leading-snug">
          <span>
            {a.assignee?.name ?? (a.assigneeKind === 'CLIENT' ? a.client.name : 'Advisory team')}
          </span>
          <span className="text-muted">{ASSIGNEE_KIND[a.assigneeKind]}</span>
        </span>
      ),
    },
    {
      id: 'due',
      label: 'Due Date',
      className: 'whitespace-nowrap',
      cell: (a) => (
        <span className="flex flex-col items-start gap-1">
          <span>{dayText(a.dueOn)}</span>
          {a.overdue ? <Badge tone="danger">Overdue</Badge> : null}
        </span>
      ),
    },
    { id: 'priority', label: 'Priority', cell: (a) => <PriorityPill priority={a.priority} /> },
    {
      id: 'status',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (a) => <ActionStatusPill status={a.status} />,
    },
    {
      id: 'visible',
      label: 'Client Portal',
      className: 'whitespace-nowrap',
      cell: (a) =>
        a.clientVisible ? (
          <Badge tone="success">Visible</Badge>
        ) : (
          <Badge tone="neutral">Staff only</Badge>
        ),
    },
  ];
  const taskColsShown = fixed ? taskCols.filter((c) => c.id !== 'client') : taskCols;
  return (
    <>
      {toast}
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Action items"
        data-testid="ba-action-items"
      >
        <SectionHead
          icon={ListChecks}
          title="Action Items & Tasks"
          subtitle="Who does what by when: staff, the client or the advisory team."
        />
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox
            value={taskSearch}
            onChange={taskFilter(setTaskSearch)}
            label="Search action items"
          />
          <FilterSelect
            label="Action item status"
            all="All Statuses"
            value={taskStatus}
            onChange={taskFilter(setTaskStatus)}
            options={Object.entries(ACTION_STATUS).map(([value, label]) => ({ value, label }))}
          />
          <FilterSelect
            label="Assigned to"
            all="Anyone"
            value={kind}
            onChange={taskFilter(setKind)}
            options={Object.entries(ASSIGNEE_KIND).map(([value, label]) => ({ value, label }))}
            width="w-36"
          />
          {members.length ? (
            <FilterSelect
              label="Advisor"
              all="All Staff"
              value={assignee}
              onChange={taskFilter(setAssignee)}
              options={members}
            />
          ) : null}
          <span className="flex items-center gap-2">
            <span aria-hidden className="text-sm text-muted">
              Due by
            </span>
            <Input
              label="Due by"
              hideLabel
              type="date"
              value={dueBefore}
              onChange={(e) => taskFilter(setDueBefore)(e.target.value)}
            />
          </span>
          <Checkbox
            label="Overdue only"
            checked={overdue}
            onChange={(e) => {
              setOverdue(e.target.checked);
              setTaskPage(1);
            }}
          />
          <button
            type="button"
            className={`${primary} ml-auto`}
            disabled={tasks.isError}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Add Action Item
          </button>
        </div>
        <Table
          rows={tasks.data?.items ?? []}
          columns={taskColsShown}
          rowKey={(a) => a.id}
          caption="Action items"
          dense
          noun="action items"
          pageSize={SIZE}
          loading={tasks.isPending}
          emptyTitle={tasks.isError ? 'Action items are not available' : 'No action items'}
          emptyText={
            tasks.isError
              ? 'We could not load them. Try again in a moment.'
              : 'Add an action item to carry out a plan or a recommendation.'
          }
          rowActions={(a) => (
            <ActionMenu
              label={`Actions for ${a.title}`}
              trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-5" />}
              sections={[
                {
                  items: [
                    {
                      label: 'Edit Action Item',
                      icon: PencilSimple,
                      onSelect: () => setEditing(a),
                    },
                  ],
                },
                { items: taskMoves(a) },
                {
                  items: [
                    visibility(a.title, a.clientVisible, (clientVisible) =>
                      api.advisory.updateActionItem(a.id, { clientVisible }),
                    ),
                  ],
                },
                {
                  items: [
                    {
                      label: 'Progress Notes',
                      icon: NotePencil,
                      onSelect: () => setNotesFor(a),
                    },
                  ],
                },
              ]}
            />
          )}
          server={serverPaging(tasks.data, SIZE, taskPage, setTaskPage)}
        />
      </section>
      {notesFor ? (
        <ProgressNotesDialog item={notesFor} onClose={() => setNotesFor(undefined)} onAdded={say} />
      ) : null}
      {adding ? (
        <AddActionItemDialog
          {...(clientId ? { advisoryClientId: clientId } : {})}
          onClose={() => setAdding(false)}
          onAdded={(title) => {
            setAdding(false);
            say(`Action item added: ${title}`);
          }}
        />
      ) : null}
      {editing ? (
        <AddActionItemDialog
          editing={editing}
          onClose={() => setEditing(undefined)}
          onAdded={(title) => {
            setEditing(undefined);
            say(`Action item saved: ${title}`);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * The client and, optionally, one of their plans and goals; shared by the add dialogs and Edit
 * Action Item (A-X11), where the client is fixed and the item's plan and goal come preset.
 */
function useClientLinks(
  preset?: string,
  presetPlan?: string,
  presetGoal?: string,
  clientFixed = false,
) {
  const clients = useApiQuery([...BA_KEY, 'pick-clients'], () =>
    api.advisory.clients({ pageSize: 100 }),
  );
  const [clientId, setClientId] = useState(preset ?? '');
  const [planId, setPlanId] = useState(presetPlan ?? '');
  const [goalId, setGoalId] = useState(presetGoal ?? '');
  const plans = useApiQuery([...BA_KEY, 'pick-plans', clientId], () =>
    clientId
      ? api.advisory.plans({ advisoryClientId: clientId, pageSize: 100 })
      : Promise.resolve(null),
  );
  const goals = useApiQuery([...BA_KEY, 'pick-goals', clientId], () =>
    clientId
      ? api.advisory.goals({ advisoryClientId: clientId, pageSize: 100 })
      : Promise.resolve(null),
  );
  const fields = (
    <>
      <Select
        label="Advisory client"
        required
        disabled={clientFixed}
        value={clientId}
        onChange={(e) => {
          setClientId(e.target.value);
          setPlanId('');
          setGoalId('');
        }}
        options={[
          {
            value: '',
            label: clients.isError ? 'Advisory clients could not be loaded' : 'Choose a client…',
          },
          ...(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.client.name })),
        ]}
      />
      {plans.data?.items.length || goals.data?.items.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Business plan"
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            options={[
              { value: '', label: 'Not in a plan' },
              ...(plans.data?.items ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <Select
            label="Goal"
            value={goalId}
            onChange={(e) => setGoalId(e.target.value)}
            options={[
              { value: '', label: 'No goal' },
              ...(goals.data?.items ?? []).map((g) => ({ value: g.id, label: g.title })),
            ]}
          />
        </div>
      ) : null}
    </>
  );
  return {
    clientId,
    planId,
    goalId,
    links: { ...(planId ? { planId } : {}), ...(goalId ? { goalId } : {}) },
    fields,
  };
}

export function AddRecommendationDialog({
  advisoryClientId,
  planId,
  onClose,
  onAdded,
}: {
  advisoryClientId?: string;
  planId?: string;
  onClose: () => void;
  onAdded: (title: string) => void;
}) {
  const qc = useQueryClient();
  const { clientId, links, fields } = useClientLinks(advisoryClientId, planId);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [rationale, setRationale] = useState('');
  const [impactLabel, setImpactLabel] = useState('');
  const [impact, setImpact] = useState('');
  const [visible, setVisible] = useState(false);
  const categoriesId = useId();
  const titlesId = useId();
  const portalHintId = useId();
  // Advisory Review 2 A-X04 (B24): the Recommendation field suggests as you type, from the firm's
  // own words only (its advisory services in Services & Pricing and the recommendations it has
  // made), and any other recommendation can still be typed.
  const services = useApiQuery([...BA_KEY, 'services'], () => api.advisory.serviceOptions());
  const made = useApiQuery([...BA_KEY, 'recommendation-titles'], () =>
    api.advisory.recommendations({ pageSize: 100 }),
  );
  const suggestions = [
    ...new Set([
      ...(services.data ?? []).map((s) => s.name),
      ...(made.data?.items ?? []).map((r) => r.title),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  // BA-05: the catalog's matches (services and their packages) to choose from, while typed words
  // that match nothing stay the recommendation.
  const typed = useDeferredValue(title);
  const matches = catalogMatches(services.data ?? [], typed).filter(
    (m) => m.name.toLowerCase() !== title.trim().toLowerCase(),
  );
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const cents = centsOf(impact);
    if (cents !== undefined && Number.isNaN(cents)) {
      setError('Enter the impact as a number, for example 25000.');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await api.advisory.createRecommendation({
        advisoryClientId: clientId,
        title: title.trim(),
        clientVisible: visible,
        ...links,
        ...(category.trim() ? { category: category.trim() } : {}),
        ...(rationale.trim() ? { rationale: rationale.trim() } : {}),
        ...(impactLabel.trim() ? { impactLabel: impactLabel.trim() } : {}),
        ...(cents !== undefined ? { impactCents: cents } : {}),
      });
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      onAdded(title.trim());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      title="Add Recommendation"
      subtitle="An advisory recommendation, not a guarantee. It starts as proposed."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!clientId || !title.trim() || saving} onClick={() => void save()}>
            Add Recommendation
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="add-recommendation">
        <ErrorLine text={error} />
        {fields}
        <Input
          label="Recommendation"
          hint={PROPOSED_HELP.recommendation}
          required
          maxLength={300}
          list={titlesId}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <datalist id={titlesId} data-testid="recommendation-suggestions">
          {suggestions.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        {matches.length ? (
          <div className="-mt-1 flex flex-col gap-1" data-testid="catalog-matches">
            <p className="text-xs font-medium text-heading">From your Services &amp; Pricing</p>
            <ul className="flex flex-col divide-y divide-divider rounded-control border border-border">
              {matches.map((m) => (
                <li key={`${m.kind}-${m.name}`}>
                  <button
                    type="button"
                    aria-label={`Use ${m.name}`}
                    className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-canvas"
                    onClick={() => {
                      setTitle(m.name);
                      if (!category.trim() && m.category) setCategory(m.category);
                    }}
                  >
                    <span className="font-medium text-heading">{m.name}</span>
                    <span className="text-xs text-muted">{m.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="-mt-2 text-xs text-muted">
          Type to search your services and earlier recommendations, or write your own.
        </p>
        {/* A focus area to choose, or any category typed in. */}
        <Input
          label="Category"
          hint={PROPOSED_HELP.category}
          maxLength={60}
          list={categoriesId}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <datalist id={categoriesId}>
          {Object.values(AREA_LABEL).map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
        <Input
          label="Impact Text"
          hint={PROPOSED_HELP.impactText}
          maxLength={100}
          value={impactLabel}
          onChange={(e) => setImpactLabel(e.target.value)}
        />
        <Input
          label="Estimated Financial Impact ($)"
          hint={PROPOSED_HELP.impactAmount}
          inputMode="decimal"
          value={impact}
          onChange={(e) => setImpact(e.target.value)}
        />
        <Textarea
          label="Rationale"
          hint={PROPOSED_HELP.rationale}
          rows={3}
          maxLength={3000}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
        <div>
          <Checkbox
            label="Show on Client Portal"
            checked={visible}
            aria-describedby={portalHintId}
            onChange={(e) => setVisible(e.target.checked)}
          />
          <p id={portalHintId} className="pl-8 text-sm text-muted">
            {PROPOSED_HELP.showOnPortal}
          </p>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Add Action Item, and A-X11 (B30) Edit Action Item (`editing`): the same form, filled from the
 * item, its client fixed. Saving an edit sends every field, so a cleared one is cleared.
 */
export function AddActionItemDialog({
  advisoryClientId,
  planId,
  editing,
  onClose,
  onAdded,
}: {
  advisoryClientId?: string;
  planId?: string;
  editing?: AdvisoryActionItemRow;
  onClose: () => void;
  onAdded: (title: string) => void;
}) {
  const qc = useQueryClient();
  const members = useMembers();
  const links = useClientLinks(
    editing?.advisoryClientId ?? advisoryClientId,
    editing ? (editing.planId ?? undefined) : planId,
    editing?.goalId ?? undefined,
    Boolean(editing),
  );
  const { clientId, fields } = links;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [details, setDetails] = useState(editing?.details ?? '');
  const [kind, setKind] = useState<string>(editing?.assigneeKind ?? 'STAFF');
  const [assignee, setAssignee] = useState(editing?.assignee?.userId ?? '');
  const [due, setDue] = useState(editing?.dueOn ?? '');
  const [priority, setPriority] = useState<string>(editing?.priority ?? 'NORMAL');
  const [visible, setVisible] = useState(editing?.clientVisible ?? false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  // An edit to a staff item names the person: the form has no "Me" then.
  const needsPerson = Boolean(editing) && kind === 'STAFF' && !assignee;
  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      if (editing) {
        await api.advisory.updateActionItem(editing.id, {
          title: title.trim(),
          details: details.trim(),
          assigneeKind: kind as never,
          ...(kind === 'STAFF' ? { assigneeUserId: assignee } : {}),
          dueOn: due || null,
          priority: priority as never,
          clientVisible: visible,
          planId: links.planId || null,
          goalId: links.goalId || null,
        });
      } else {
        await api.advisory.createActionItem({
          advisoryClientId: clientId,
          title: title.trim(),
          assigneeKind: kind as never,
          priority: priority as never,
          clientVisible: visible,
          ...links.links,
          ...(kind === 'STAFF' && assignee ? { assigneeUserId: assignee } : {}),
          ...(details.trim() ? { details: details.trim() } : {}),
          ...(due ? { dueOn: due } : {}),
        });
      }
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      onAdded(title.trim());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      title={editing ? 'Edit Action Item' : 'Add Action Item'}
      subtitle={editing ? editing.title : 'A task for staff, the client or the advisory team.'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!clientId || !title.trim() || needsPerson || saving}
            onClick={() => void save()}
          >
            {editing ? 'Save Action Item' : 'Add Action Item'}
          </Button>
        </>
      }
    >
      <div
        className="flex flex-col gap-3"
        data-testid={editing ? 'edit-action-item' : 'add-action-item'}
      >
        <ErrorLine text={error} />
        {fields}
        <Input
          label="Action item"
          required
          maxLength={300}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Assigned to"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={Object.entries(ASSIGNEE_KIND).map(([value, label]) => ({ value, label }))}
          />
          {kind === 'STAFF' && members.length ? (
            <Select
              label="Staff member"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              options={[{ value: '', label: editing ? 'Choose…' : 'Me' }, ...members]}
            />
          ) : null}
          <Input
            label="Due date"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            options={Object.entries(PRIORITY).map(([value, label]) => ({ value, label }))}
          />
        </div>
        <Textarea
          label="Details"
          rows={3}
          maxLength={2000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
        <Checkbox
          label="Show on the client portal"
          checked={visible}
          onChange={(e) => setVisible(e.target.checked)}
        />
      </div>
    </Modal>
  );
}

/**
 * A-X11 (Business Advisory Review Two, B30): an action item's progress notes, newest first, each
 * with the item's status then, who wrote it and when; and a note to add, with the item's new
 * status when it changes. Notes are kept: never edited or deleted. The firm's only.
 */
function ProgressNotesDialog({
  item,
  onClose,
  onAdded,
}: {
  item: AdvisoryActionItemRow;
  onClose: () => void;
  onAdded: (text: string) => void;
}) {
  const qc = useQueryClient();
  const notes = useApiQuery([...BA_KEY, 'action-notes', item.id], () =>
    api.advisory.actionNotes(item.id),
  );
  const [current, setCurrent] = useState<string>(item.status);
  const [status, setStatus] = useState<string>(item.status);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await api.advisory.addActionNote(item.id, {
        body: body.trim(),
        ...(status !== current ? { status: status as never } : {}),
      });
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      onAdded(
        status !== current
          ? `Progress note added; ${item.title} is now ${ACTION_STATUS[status]?.toLowerCase() ?? status}.`
          : `Progress note added to ${item.title}.`,
      );
      setCurrent(status);
      setBody('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  const items = notes.data?.items ?? [];
  return (
    <Modal
      open
      title="Progress Notes"
      subtitle={item.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button disabled={!body.trim() || saving} onClick={() => void save()}>
            Add Note
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="progress-notes">
        <ErrorLine text={error} />
        <Textarea
          label="Progress note *"
          rows={3}
          maxLength={2000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <Select
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={Object.entries(ACTION_STATUS).map(([value, label]) => ({ value, label }))}
        />
        <section aria-label="Progress history" className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-heading">History</h3>
          {items.length ? (
            <ol className="divide-y divide-divider" data-testid="progress-history">
              {items.map((n) => (
                <li key={n.id} className="flex flex-col gap-1 py-2 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <ActionStatusPill status={n.status} />
                    <span className="text-muted">
                      {n.author?.name ?? 'A former member'},{' '}
                      {new Date(n.at).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  <p className="whitespace-pre-wrap text-text">{n.body}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">
              {notes.isError
                ? 'The notes are not available right now.'
                : notes.isPending
                  ? 'Loading…'
                  : 'No progress notes yet.'}
            </p>
          )}
        </section>
      </div>
    </Modal>
  );
}
