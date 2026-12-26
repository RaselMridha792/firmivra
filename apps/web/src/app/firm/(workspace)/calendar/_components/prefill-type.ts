import type { ServiceKind } from '@firmivra/types';

// What a workspace's Schedule link fills in: the appointment type and service the form starts on.
// Advisory A-04/A-10 picked a type for a kind of service; Tax Planning Review 3 R07 (C02, C12):
// a Related Service sent alone (Schedule a Planning Consultation, Schedule Client Discussion) must
// also preselect its appointment type when one fits, not leave the required field blank.

/** The parts of SchedulingOptions this choice reads (structural, so the full options fit). */
export interface PrefillOptions {
  types: readonly { id: string; name: string; serviceId: string | null }[];
  /** BA-01: the service's name, so a type named for that very service fits it. */
  services: readonly { id: string; kind: ServiceKind; name?: string }[];
}

/** A type named for a kind of service, when none is linked to one. */
// Business Advisory Review 3 BA-01: every kind of service has its name, so a Schedule link for any
// service preselects the required Appointment Type when the firm has one named for it.
export const KIND_NAMES: Partial<Record<ServiceKind, RegExp>> = {
  ANNUAL_TAX: /annual tax|tax prep|tax return/i,
  QUARTERLY_TAX: /quarterly|estimated tax/i,
  BOOKKEEPING: /bookkeeping|books review|monthly close/i,
  PAYROLL: /payroll/i,
  BUSINESS_DEVELOPMENT: /advisory|business development|business plan/i,
  // R07: the firm's planning types in dev are not linked to the service, only named for it.
  TAX_PLANNING: /tax[ -]?plan|planning consultation|plan discussion/i,
};

/**
 * The service and appointment type a Schedule link starts the form on: the first type of the
 * chosen service; without one, the first type of a service of the same kind, else one named for
 * that kind (R07: the chosen service's own kind counts too, so Tax Planning's Consultation and
 * Plan Discussion preselect their type); with no service chosen, the type's own service (else the
 * first of that kind). `typeId` is null when nothing fits.
 */
export function pickPrefill(
  o: PrefillOptions,
  p: { serviceId?: string | undefined; kind?: ServiceKind | undefined },
): { serviceId: string; typeId: string | null } {
  const chosen = p.serviceId && o.services.some((x) => x.id === p.serviceId) ? p.serviceId : '';
  const kindOf = (id: string | null) => o.services.find((x) => x.id === id)?.kind;
  const kind = p.kind ?? (chosen ? kindOf(chosen) : undefined);
  const named = kind ? KIND_NAMES[kind] : undefined;
  // BA-01: a type named for the chosen service itself ("Cash Flow Review" for Cash Flow Review).
  const ownName = chosen
    ? o.services
        .find((x) => x.id === chosen)
        ?.name?.trim()
        .toLowerCase()
    : '';
  const type =
    (chosen ? o.types.find((t) => t.serviceId === chosen) : undefined) ??
    (ownName
      ? o.types.find((t) => !t.serviceId && t.name.toLowerCase().includes(ownName))
      : undefined) ??
    (kind ? o.types.find((t) => t.serviceId && kindOf(t.serviceId) === kind) : undefined) ??
    (named ? o.types.find((t) => named.test(t.name)) : undefined);
  const serviceId =
    chosen ||
    (type?.serviceId && kindOf(type.serviceId) ? type.serviceId : '') ||
    (kind ? (o.services.find((x) => x.kind === kind)?.id ?? '') : '');
  return { serviceId, typeId: type?.id ?? null };
}
