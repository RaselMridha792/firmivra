'use client';

import type { CrmDemo } from '@firmivra/types';
import {
  Badge,
  Button,
  Card,
  Modal,
  Input,
  Textarea,
  Select,
  Table,
  type Column,
} from '@firmivra/ui';
import { Plus, Calendar, Video, CheckCircle, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';

export function DemosPanel() {
  const demosQuery = useApiQuery(['admin-crm', 'demos'], () => api.adminCrm.demos());
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [bookingDemo, setBookingDemo] = useState<CrmDemo | null>(null);

  const items = demosQuery.data?.items ?? [];

  const columns: Column<CrmDemo>[] = [
    {
      id: 'contact',
      label: 'Prospect / Firm',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-heading">{r.contact.name}</span>
          <span className="text-xs text-muted">{r.contact.email || '—'}</span>
        </span>
      ),
    },
    {
      id: 'topic',
      label: 'Topic & Preferred Time',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-sm font-medium text-heading">
            {r.topic || 'General Platform Demo'}
          </span>
          <span className="text-xs text-muted">{r.preferredTime || 'No preference stated'}</span>
        </span>
      ),
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => {
        const tone =
          r.status === 'SCHEDULED'
            ? 'info'
            : r.status === 'COMPLETED'
              ? 'success'
              : r.status === 'CANCELLED' || r.status === 'NO_SHOW'
                ? 'danger'
                : 'warning';
        return <Badge tone={tone}>{r.status}</Badge>;
      },
    },
    {
      id: 'appointment',
      label: 'Appointment',
      cell: (r) => {
        const appt = r.appointments[0];
        if (!appt) return <span className="text-xs text-muted">Not booked yet</span>;
        const date = new Date(appt.scheduledAt).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        });
        return (
          <span className="flex flex-col text-xs">
            <span className="font-semibold text-heading">
              {date} ({appt.durationMinutes} min)
            </span>
            {appt.videoLink ? (
              <a
                href={appt.videoLink}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-action hover:underline"
              >
                <Video className="size-3" /> Meeting Link
              </a>
            ) : null}
          </span>
        );
      },
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) => {
        const appt = r.appointments[0];
        return (
          <div className="flex items-center gap-1">
            {r.status === 'PENDING' && (
              <Button
                variant="secondary"
                className="text-xs"
                onClick={() => setBookingDemo(r)}
                data-testid={`book-demo-${r.id}`}
              >
                <Calendar className="size-3.5" /> Book Demo
              </Button>
            )}
            {appt && r.status === 'SCHEDULED' && (
              <CompleteAppointmentButton appointmentId={appt.id} />
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="crm-demos-panel">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-heading">Demo Requests &amp; Bookings</h2>
          <p className="text-sm text-muted">
            Manage incoming firm demo requests, schedule appointments, and coordinate product
            walkthroughs.
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)} data-testid="create-demo-button">
          <Plus className="size-4" /> New Demo Request
        </Button>
      </div>

      {demosQuery.isPending ? (
        <Card className="p-8 text-center text-muted">Loading demo requests...</Card>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-muted">
          No demo requests found. Click New Demo Request to add one.
        </Card>
      ) : (
        <Table caption="Sales Demo Requests" columns={columns} rows={items} rowKey={(r) => r.id} />
      )}

      {showCreateModal && (
        <CreateDemoModal
          onClose={() => setShowCreateModal(false)}
          onCreated={() => setShowCreateModal(false)}
        />
      )}

      {bookingDemo && (
        <BookDemoModal
          demo={bookingDemo}
          onClose={() => setBookingDemo(null)}
          onBooked={() => setBookingDemo(null)}
        />
      )}
    </div>
  );
}

function CompleteAppointmentButton({ appointmentId }: { appointmentId: string }) {
  const completeMutation = useApiMutation(
    (status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED') =>
      api.adminCrm.updateAppointment(appointmentId, { status }),
    { invalidate: ['admin-crm', 'demos'] },
  );

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        className="text-xs text-success"
        title="Mark Completed"
        disabled={completeMutation.isPending}
        onClick={() => completeMutation.mutate('COMPLETED')}
      >
        <CheckCircle className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        className="text-xs text-danger"
        title="Mark No Show"
        disabled={completeMutation.isPending}
        onClick={() => completeMutation.mutate('NO_SHOW')}
      >
        <XCircle className="size-3.5" />
      </Button>
    </div>
  );
}

function CreateDemoModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [contactId, setContactId] = useState('01936c50-0003-7000-8000-000000000003');
  const [topic, setTopic] = useState('');
  const [preferredTime, setPreferredTime] = useState('');
  const [notes, setNotes] = useState('');

  const createMutation = useApiMutation(
    (body: {
      contactId: string;
      topic?: string | null;
      preferredTime?: string | null;
      notes?: string | null;
    }) => api.adminCrm.createDemo(body),
    { invalidate: ['admin-crm', 'demos'] },
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createMutation.mutate(
      {
        contactId,
        topic: topic.trim() || undefined,
        preferredTime: preferredTime.trim() || undefined,
        notes: notes.trim() || undefined,
      },
      { onSuccess: onCreated },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Create Demo Request"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={createMutation.isPending} onClick={handleSubmit}>
            {createMutation.isPending ? 'Saving...' : 'Save Request'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Contact ID (UUID)"
          required
          value={contactId}
          onChange={(e) => setContactId(e.target.value)}
        />
        <Input
          label="Demo Topic / Focus"
          placeholder="e.g. Tax Preparation and Client Portal Walkthrough"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        />
        <Input
          label="Preferred Timing"
          placeholder="e.g. Weekdays after 2 PM EST"
          value={preferredTime}
          onChange={(e) => setPreferredTime(e.target.value)}
        />
        <Textarea
          label="Internal Notes (Optional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Firm size, software currently used, specific questions..."
        />
      </form>
    </Modal>
  );
}

function BookDemoModal({
  demo,
  onClose,
  onBooked,
}: {
  demo: CrmDemo;
  onClose: () => void;
  onBooked: () => void;
}) {
  const [scheduledAt, setScheduledAt] = useState(() =>
    new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 16),
  );
  const [duration, setDuration] = useState('30');
  const [videoLink, setVideoLink] = useState('https://meet.google.com/sample-meet-link');
  const [notes, setNotes] = useState('');

  const bookMutation = useApiMutation(
    (body: {
      scheduledAt: string;
      durationMinutes?: number;
      videoLink?: string | null;
      notes?: string | null;
    }) => api.adminCrm.bookDemo(demo.id, body),
    { invalidate: ['admin-crm', 'demos'] },
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    bookMutation.mutate(
      {
        scheduledAt: new Date(scheduledAt).toISOString(),
        durationMinutes: Number(duration),
        videoLink: videoLink.trim() || undefined,
        notes: notes.trim() || undefined,
      },
      { onSuccess: onBooked },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Book Demo: ${demo.contact.name}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={bookMutation.isPending}
            onClick={handleSubmit}
            data-testid="submit-book-demo"
          >
            {bookMutation.isPending ? 'Booking...' : 'Confirm Appointment'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Date & Time"
          type="datetime-local"
          required
          value={scheduledAt}
          onChange={(e) => setScheduledAt(e.target.value)}
        />
        <Select
          label="Duration"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          options={[
            { value: '15', label: '15 minutes' },
            { value: '30', label: '30 minutes' },
            { value: '45', label: '45 minutes' },
            { value: '60', label: '60 minutes' },
          ]}
        />
        <Input
          label="Video Meeting Link (HTTPS)"
          required
          value={videoLink}
          onChange={(e) => setVideoLink(e.target.value)}
          placeholder="https://meet.google.com/..."
        />
        <Textarea
          label="Appointment Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Meeting agenda, special focus points..."
        />
      </form>
    </Modal>
  );
}
