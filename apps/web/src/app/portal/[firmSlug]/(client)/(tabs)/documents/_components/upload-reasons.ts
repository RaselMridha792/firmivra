import type { UploadTargets } from '@firmivra/types';

/** The reasons the Upload Documents pop-up offers. */
export type UploadKind = 'tax' | 'business' | 'advisory';

/**
 * Business Advisory Review 3 BA-04: the services each reason lists. The Business Development
 * (advisory) services are their own reason, so the business reason leaves them out; a client with
 * none sees the two reasons of the mockup.
 */
export function reasonTargets(t: UploadTargets): Record<UploadKind, UploadTargets['tax']> {
  const advisory = t.advisory ?? [];
  const ids = new Set(advisory.map((x) => x.serviceId));
  return {
    tax: t.tax,
    business: t.business.filter((x) => !ids.has(x.serviceId)),
    advisory,
  };
}

/** The reason a request's own Upload opens on: the one listing its service. */
export function kindOfService(t: UploadTargets, serviceId: string): UploadKind {
  if (t.tax.some((s) => s.serviceId === serviceId)) return 'tax';
  if ((t.advisory ?? []).some((s) => s.serviceId === serviceId)) return 'advisory';
  return 'business';
}
