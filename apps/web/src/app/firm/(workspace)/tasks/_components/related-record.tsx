'use client';

import type { ClientService } from '@firmivra/types';
import { OriginLink } from '../../../../../components/origin-link';
import { useClientServices, workspaceHref } from '../../clients/[id]/_components/client-services';
import { servicesTabHref, servicesTabTarget } from './new-task-href';

/**
 * Tasks Review 3 R02: an engagement's Services-tab href (`servicesTabHref`) as the service's own
 * record (a tax return, a tax plan, an advisory client) when the client's services name one the
 * member may open; otherwise the Services tab at that service. Any other href is returned as is.
 */
export function recordHref(href: string, services: readonly ClientService[] | undefined): string {
  const at = servicesTabTarget(href);
  if (!at) return href;
  const service = services?.find((s) => s.id.toLowerCase() === at.engagementId.toLowerCase());
  return service?.workspace?.id ? workspaceHref(service.workspace) : href;
}

/**
 * Related To's engagement link on the task page, for a `servicesTabHref` only: it opens the
 * service's record directly once the client's services are in (the Services tab until then).
 */
export function EngagementRecordLink({
  href,
  clientId,
  label,
  className,
}: {
  href: string;
  clientId: string;
  label: string;
  className: string;
}) {
  const services = useClientServices(clientId);
  return (
    <OriginLink
      href={recordHref(href, services.data)}
      className={className}
      data-testid="related-record-link"
    >
      {label}
    </OriginLink>
  );
}

/**
 * Tasks Review 3 R03: a series' Related To, its engagement by the service's name, opening the
 * service's record (or the client's Services tab at it), as a task's Related To does.
 */
export function SeriesEngagementLink({
  clientId,
  engagementId,
  className,
}: {
  clientId: string;
  engagementId: string;
  className: string;
}) {
  const services = useClientServices(clientId);
  const service = services.data?.find((s) => s.id.toLowerCase() === engagementId.toLowerCase());
  const href = servicesTabHref(clientId, engagementId);
  return (
    <OriginLink
      href={recordHref(href, services.data)}
      className={className}
      data-testid="series-related-link"
    >
      {service ? `${service.service.name}: ${service.title}` : 'The client’s service'}
    </OriginLink>
  );
}
