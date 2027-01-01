'use client';

import type { MembershipRole, PermissionCapability, PermissionModule } from '@firmivra/types';
import { useFirm } from '../../../../../components/firm-context';
import { useMyGrants } from '../../../../../lib/my-grants';

type Can = (module: PermissionModule, capability: PermissionCapability) => boolean;

/**
 * Templates M19: what the member may do in the library, as the API's roles guard decides it.
 * Staff by their role (the API's `@Roles` lets them in, though the Staff grid names no Templates
 * cell); everyone else by the grants the server resolved: an Owner every cell, an Admin every cell
 * the firm did not take away, the other roles (or a custom role) their Templates cells in Staff
 * Management. Use (preview) and favorites need
 * view; a new template, a duplicate, an archive or a restore need create; edit and share need edit.
 */
export function templateGrants(role: MembershipRole | undefined, can: Can) {
  const has = (capability: PermissionCapability) =>
    role === 'STAFF' || can('TEMPLATES', capability);
  return { canUse: has('VIEW'), canCreate: has('CREATE'), canEdit: has('EDIT') };
}

export function useTemplateGrants() {
  const { role } = useFirm();
  const can = useMyGrants();
  return templateGrants(role, can);
}
