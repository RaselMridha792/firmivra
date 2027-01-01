'use client';

import type { CrmConsent } from '@firmivra/types';
import { Badge, Button, Card, Input, Toggle } from '@firmivra/ui';
import { Search, Check } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';

export function ConsentPanel() {
  const [searchId, setSearchId] = useState('01936c50-0003-7000-8000-000000000003');
  const [activeId, setActiveId] = useState('01936c50-0003-7000-8000-000000000003');

  const consentQuery = useApiQuery(['admin-crm', 'consent', activeId], () =>
    api.adminCrm.getConsent(activeId),
  );

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchId.trim()) return;
    setActiveId(searchId.trim());
  };

  const data = consentQuery.data;

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="crm-consent-panel">
      <div>
        <h2 className="text-xl font-semibold text-heading">Contact Consent &amp; Suppression</h2>
        <p className="text-sm text-muted">
          Lookup and manage opt-in consent and email suppression status for sales leads and
          prospective contacts.
        </p>
      </div>

      <Card className="p-4">
        <form onSubmit={handleSearch} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-64">
            <Input
              label="Contact ID (UUID)"
              value={searchId}
              onChange={(e) => setSearchId(e.target.value)}
              placeholder="e.g. 01936c50-0003-7000-8000-000000000003"
            />
          </div>
          <Button type="submit" variant="secondary">
            <Search className="size-4" /> Lookup Consent
          </Button>
        </form>
      </Card>

      {consentQuery.isPending ? (
        <Card className="p-8 text-center text-muted">Loading contact consent record...</Card>
      ) : data ? (
        <div className="grid gap-6 md:grid-cols-2">
          {/* Current Status Card */}
          <Card className="flex flex-col gap-4 p-5">
            <h3 className="font-semibold text-heading">Current Record</h3>
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between border-b border-divider pb-2">
                <span className="text-muted">Marketing Opt-in Consent</span>
                <Badge tone={data.consented ? 'success' : 'neutral'}>
                  {data.consented ? 'Consented' : 'No Consent'}
                </Badge>
              </div>
              <div className="flex items-center justify-between border-b border-divider pb-2">
                <span className="text-muted">Consent Source</span>
                <span className="font-medium text-heading">{data.consentSource || 'None'}</span>
              </div>
              <div className="flex items-center justify-between border-b border-divider pb-2">
                <span className="text-muted">Consent Timestamp</span>
                <span className="text-xs text-muted">
                  {data.consentedAt ? new Date(data.consentedAt).toLocaleString() : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-divider pb-2">
                <span className="text-muted">Suppression Status</span>
                <Badge tone={data.suppressed ? 'danger' : 'success'}>
                  {data.suppressed ? 'Suppressed (Blocked)' : 'Clean (Active)'}
                </Badge>
              </div>
              {data.suppressed && (
                <div className="flex flex-col gap-1 border-b border-divider pb-2">
                  <span className="text-muted">Suppression Reason</span>
                  <span className="text-xs font-semibold text-danger">
                    {data.suppressionReason}
                  </span>
                </div>
              )}
            </div>
          </Card>

          {/* Update Status Card */}
          <ConsentUpdateCard
            key={`${activeId}-${data.updatedAt ?? 'init'}`}
            contactId={activeId}
            initialData={data}
          />
        </div>
      ) : null}
    </div>
  );
}

function ConsentUpdateCard({
  contactId,
  initialData,
}: {
  contactId: string;
  initialData: CrmConsent;
}) {
  const [consented, setConsented] = useState(initialData.consented);
  const [consentSource, setConsentSource] = useState(initialData.consentSource || 'website_form');
  const [suppressed, setSuppressed] = useState(initialData.suppressed);
  const [suppressionReason, setSuppressionReason] = useState(initialData.suppressionReason || '');

  const saveMutation = useApiMutation(
    (body: {
      consented: boolean;
      consentSource?: string | null;
      suppressed: boolean;
      suppressionReason?: string | null;
    }) => api.adminCrm.saveConsent(contactId, body),
    {
      invalidate: ['admin-crm', 'consent', contactId],
    },
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveMutation.mutate({
      consented,
      consentSource: consentSource.trim() || undefined,
      suppressed,
      suppressionReason: suppressed ? suppressionReason.trim() : undefined,
    });
  };

  return (
    <Card className="flex flex-col gap-4 p-5">
      <h3 className="font-semibold text-heading">Update Consent / Suppression</h3>
      <form onSubmit={handleSave} className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium text-heading text-sm">Opt-In Consent</p>
            <p className="text-xs text-muted">
              Has the contact provided affirmative marketing consent?
            </p>
          </div>
          <Toggle checked={consented} onChange={setConsented} label="Opt-in consent" />
        </div>

        {consented && (
          <Input
            label="Consent Source"
            value={consentSource}
            onChange={(e) => setConsentSource(e.target.value)}
            placeholder="e.g. website_form, manual_inbound"
          />
        )}

        <div className="flex items-center justify-between border-t border-divider pt-3">
          <div>
            <p className="font-medium text-heading text-sm text-danger">Suppress Contact</p>
            <p className="text-xs text-muted">
              Blocks this contact from all future nurture emails and campaigns
            </p>
          </div>
          <Toggle checked={suppressed} onChange={setSuppressed} label="Suppress contact" />
        </div>

        {suppressed && (
          <Input
            label="Suppression Reason *"
            required
            value={suppressionReason}
            onChange={(e) => setSuppressionReason(e.target.value)}
            placeholder="e.g. Unsubscribe request, spam complaint, invalid domain"
          />
        )}

        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            disabled={saveMutation.isPending || (suppressed && !suppressionReason.trim())}
            data-testid="save-consent-button"
          >
            <Check className="size-4" /> {saveMutation.isPending ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
