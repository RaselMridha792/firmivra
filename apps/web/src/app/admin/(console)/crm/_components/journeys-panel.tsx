'use client';

import type { CrmJourney, CrmEnrollment } from '@firmivra/types';
import { Badge, Button, Card, Modal, Input, Textarea, Table, type Column } from '@firmivra/ui';
import { Plus, Users, StopCircle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';

export function JourneysPanel() {
  const journeysQuery = useApiQuery(['admin-crm', 'journeys'], () => api.adminCrm.journeys());
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [showEnrollmentsModal, setShowEnrollmentsModal] = useState<CrmJourney | null>(null);

  const items = journeysQuery.data?.items ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="crm-journeys-panel">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-heading">Nurture Journeys</h2>
          <p className="text-sm text-muted">
            Automated multi-step email sequences for prospective accounting firms.
          </p>
        </div>
        <Button onClick={() => setShowNewModal(true)} data-testid="create-journey-button">
          <Plus className="size-4" /> Create Journey
        </Button>
      </div>

      {journeysQuery.isPending ? (
        <Card className="p-8 text-center text-muted">Loading nurture journeys...</Card>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-muted">
          No nurture journeys created yet. Click Create Journey to begin.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((j) => (
            <JourneyCard
              key={j.id}
              journey={j}
              onSelect={() => setSelectedJourneyId(j.id)}
              onViewEnrollments={() => setShowEnrollmentsModal(j)}
            />
          ))}
        </div>
      )}

      {showNewModal && (
        <CreateJourneyModal
          onClose={() => setShowNewModal(false)}
          onCreated={(id) => {
            setShowNewModal(false);
            setSelectedJourneyId(id);
          }}
        />
      )}

      {selectedJourneyId && (
        <JourneyDetailModal
          journeyId={selectedJourneyId}
          onClose={() => setSelectedJourneyId(null)}
        />
      )}

      {showEnrollmentsModal && (
        <EnrollmentsModal
          journey={showEnrollmentsModal}
          onClose={() => setShowEnrollmentsModal(null)}
        />
      )}
    </div>
  );
}

function JourneyCard({
  journey,
  onSelect,
  onViewEnrollments,
}: {
  journey: CrmJourney;
  onSelect: () => void;
  onViewEnrollments: () => void;
}) {
  const badgeTone =
    journey.status === 'ACTIVE'
      ? 'success'
      : journey.status === 'PAUSED'
        ? 'warning'
        : journey.status === 'ARCHIVED'
          ? 'danger'
          : 'neutral';

  return (
    <Card className="flex flex-col justify-between gap-4 p-5">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-heading">{journey.name}</h3>
          <Badge tone={badgeTone}>{journey.status}</Badge>
        </div>
        <p className="text-sm text-muted line-clamp-2">
          {journey.description || 'No description provided.'}
        </p>
      </div>

      <div className="flex flex-col gap-3 border-t border-divider pt-3">
        <div className="flex items-center justify-between text-xs text-muted">
          <span>Active Enrollments</span>
          <span className="font-semibold text-heading">{journey.activeEnrollments}</span>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" className="flex-1 text-xs" onClick={onSelect}>
            Configure Steps
          </Button>
          <Button variant="ghost" className="text-xs" onClick={onViewEnrollments}>
            <Users className="size-3.5" /> Enrollments
          </Button>
        </div>
      </div>
    </Card>
  );
}

function CreateJourneyModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const createMutation = useApiMutation(
    (body: { name: string; description?: string | null }) => api.adminCrm.createJourney(body),
    { invalidate: ['admin-crm', 'journeys'] },
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createMutation.mutate(
      { name: name.trim(), description: description.trim() || undefined },
      { onSuccess: (res) => onCreated(res.id) },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Create Nurture Journey"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!name.trim() || createMutation.isPending}
            onClick={handleSubmit}
            data-testid="submit-create-journey"
          >
            {createMutation.isPending ? 'Creating...' : 'Create'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Journey Name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Inbound Tax Lead Welcome Series"
        />
        <Textarea
          label="Description (Optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the audience and goal of this nurture journey..."
        />
      </form>
    </Modal>
  );
}

function JourneyDetailModal({ journeyId, onClose }: { journeyId: string; onClose: () => void }) {
  const detailQuery = useApiQuery(['admin-crm', 'journey', journeyId], () =>
    api.adminCrm.journey(journeyId),
  );
  const publishMutation = useApiMutation(
    ({ jId, vId }: { jId: string; vId: string }) => api.adminCrm.publishVersion(jId, vId),
    { invalidate: ['admin-crm', 'journey', journeyId] },
  );
  const statusMutation = useApiMutation(
    ({ status }: { status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED' }) =>
      api.adminCrm.updateJourney(journeyId, { status }),
    { invalidate: ['admin-crm', 'journey', journeyId] },
  );

  const journey = detailQuery.data;
  const versions = journey?.versions ?? [];
  const latestVersion = versions[versions.length - 1];

  return (
    <Modal
      open
      onClose={onClose}
      title={journey ? `${journey.name}` : 'Journey Configuration'}
      footer={
        <div className="flex justify-between w-full items-center">
          <div className="flex items-center gap-2">
            {journey && journey.status === 'ACTIVE' && (
              <Button
                variant="secondary"
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ status: 'PAUSED' })}
              >
                Pause Journey
              </Button>
            )}
            {journey && journey.status === 'PAUSED' && (
              <Button
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ status: 'ACTIVE' })}
              >
                Resume Journey
              </Button>
            )}
          </div>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {detailQuery.isPending || !journey ? (
        <p className="p-4 text-center text-muted">Loading journey details...</p>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface p-3 text-sm">
            <div>
              <span className="text-muted">Status: </span>
              <span className="font-semibold text-heading">{journey.status}</span>
            </div>
            <div>
              <span className="text-muted">Active Enrollments: </span>
              <span className="font-semibold text-heading">{journey.activeEnrollments}</span>
            </div>
            <div>
              <span className="text-muted">Current Published Version: </span>
              <span className="font-semibold text-heading">
                {journey.currentVersionId
                  ? `Version ${versions.find((v) => v.id === journey.currentVersionId)?.version ?? 1}`
                  : 'None (Unpublished)'}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h4 className="font-semibold text-heading">Journey Sequence Steps</h4>
            {!latestVersion || latestVersion.steps.length === 0 ? (
              <p className="text-sm text-muted">No steps configured yet.</p>
            ) : (
              <ol className="flex flex-col gap-3">
                {latestVersion.steps.map((step, idx) => (
                  <li
                    key={`${step.templateId}_delay_${step.delayDays}`}
                    className="flex items-center justify-between rounded-lg border border-divider p-3 text-sm"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex size-6 items-center justify-center rounded-full bg-action text-xs font-semibold text-on-action">
                        {idx + 1}
                      </span>
                      <span>
                        Wait <strong>{step.delayDays} day(s)</strong> then send{' '}
                        <strong>Email Template</strong>
                      </span>
                    </div>
                    <span className="font-mono text-xs text-muted">
                      {step.templateId.slice(0, 18)}...
                    </span>
                  </li>
                ))}
              </ol>
            )}

            {latestVersion && !latestVersion.publishedAt && (
              <div className="mt-2 flex justify-end">
                <Button
                  disabled={publishMutation.isPending || latestVersion.steps.length === 0}
                  onClick={() => publishMutation.mutate({ jId: journey.id, vId: latestVersion.id })}
                >
                  <CheckCircle2 className="size-4" /> Publish Version {latestVersion.version}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function EnrollmentsModal({ journey, onClose }: { journey: CrmJourney; onClose: () => void }) {
  const enrollmentsQuery = useApiQuery(['admin-crm', 'enrollments', journey.id], () =>
    api.adminCrm.enrollments(journey.id),
  );
  const stopMutation = useApiMutation(
    ({ eId, reason }: { eId: string; reason: string }) =>
      api.adminCrm.stopEnrollment(eId, { reason }),
    { invalidate: ['admin-crm', 'enrollments', journey.id] },
  );

  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [stopReason, setStopReason] = useState('Manual admin stop');

  const items = enrollmentsQuery.data?.items ?? [];

  const columns: Column<CrmEnrollment>[] = [
    {
      id: 'contact',
      label: 'Contact',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-heading">{r.contact.name}</span>
          <span className="text-xs text-muted">{r.contact.email || 'No email'}</span>
        </span>
      ),
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <Badge
          tone={r.status === 'ACTIVE' ? 'info' : r.status === 'COMPLETED' ? 'success' : 'neutral'}
        >
          {r.status}
        </Badge>
      ),
    },
    {
      id: 'progress',
      label: 'Current Step',
      cell: (r) => {
        const lastSent = r.steps.filter((s) => s.status === 'SENT').length;
        return (
          <span className="text-xs text-muted">
            Step {lastSent} of {r.steps.length}
          </span>
        );
      },
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) =>
        r.status === 'ACTIVE' ? (
          <Button
            variant="ghost"
            className="text-xs text-danger"
            onClick={() => setStoppingId(r.id)}
          >
            <StopCircle className="size-3.5" /> Stop
          </Button>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={`Active Enrollments: ${journey.name}`}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {enrollmentsQuery.isPending ? (
          <p className="p-4 text-center text-muted">Loading enrollments...</p>
        ) : items.length === 0 ? (
          <p className="p-4 text-center text-muted">
            No contacts currently enrolled in this journey.
          </p>
        ) : (
          <Table
            caption="Active Journey Enrollments"
            columns={columns}
            rows={items}
            rowKey={(r) => r.id}
          />
        )}
      </div>

      {stoppingId && (
        <Modal
          open
          onClose={() => setStoppingId(null)}
          title="Stop Enrollment"
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setStoppingId(null)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                className="bg-danger text-on-danger hover:bg-danger/90"
                disabled={stopMutation.isPending || !stopReason.trim()}
                onClick={() => {
                  stopMutation.mutate(
                    { eId: stoppingId, reason: stopReason.trim() },
                    { onSuccess: () => setStoppingId(null) },
                  );
                }}
              >
                {stopMutation.isPending ? 'Stopping...' : 'Stop Enrollment'}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-text">
              Stopping an enrollment halts all scheduled upcoming email sequence steps immediately.
            </p>
            <Input
              label="Reason for Stopping"
              required
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
              placeholder="e.g. Contact requested opt-out or scheduled a direct meeting"
            />
          </div>
        </Modal>
      )}
    </Modal>
  );
}
