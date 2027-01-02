'use client';

import { Select } from '@firmivra/ui';
import { useState } from 'react';
import { PageState } from '../../../../../../components/page-state';
import { useFirm } from '../../../../../../components/firm-context';
import { useMe } from '../../../../../../components/signed-in';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { AVAILABILITY } from '../../../calendar/_components/shared';
import { BlockedTimes, readsOwnOnly } from './blocked-times';
import { MeetingLink } from './meeting-link';
import { WorkingHours } from './working-hours';

/**
 * Settings > Availability: regular hours and time away, in the firm's time zone. Owner and Admin
 * read and change anyone's; Staff their own, or read everyone's with Manage on Appointments (AV-19,
 * the API checks again).
 */
export function AvailabilityScreen() {
  const { role } = useFirm();
  const { me } = useMe();
  const availability = useApiQuery(AVAILABILITY, () => api.availability.get());
  const manager = role === 'OWNER' || role === 'ADMIN';
  // One person's week at a time; yours first.
  const [who, setWho] = useState(me.user.id);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 data-testid="page-title" className="text-2xl font-semibold text-text">
          Availability
        </h1>
        <p className="text-sm text-muted">
          Working hours and blocked time decide which times clients and staff can book.
        </p>
      </div>
      <PageState query={availability}>
        {({ timezone, members }) => {
          const shown = members.find(({ member }) => member.userId === who) ?? members[0];
          return (
            <>
              <p className="text-sm text-muted">Times are in {timezone}.</p>
              {readsOwnOnly(members, manager) ? null : (
                <Select
                  label="Whose hours"
                  value={shown?.member.userId ?? ''}
                  onChange={(event) => setWho(event.target.value)}
                  options={members.map(({ member }) => ({
                    value: member.userId,
                    label: member.name,
                  }))}
                />
              )}
              {shown ? (
                <WorkingHours key={shown.member.userId} member={shown} editable={manager} />
              ) : null}
              {manager ? null : (
                <p className="text-sm text-muted">
                  Working hours are set by an Owner or Admin. Ask them for a change.
                </p>
              )}
              {shown ? (
                <MeetingLink
                  key={`link-${shown.member.userId}`}
                  member={shown}
                  editable={manager || shown.member.userId === me.user.id}
                />
              ) : null}
              <BlockedTimes
                members={members}
                timeZone={timezone}
                me={me.user.id}
                manager={manager}
              />
            </>
          );
        }}
      </PageState>
    </div>
  );
}
