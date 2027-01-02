import { describe, expect, it } from 'vitest';
import type { PermissionCapability, PermissionModule } from '@firmivra/types';
import { templateGrants } from './template-grants';

const grid =
  (cells: Partial<Record<PermissionModule, PermissionCapability[]>>) =>
  (module: PermissionModule, capability: PermissionCapability) =>
    cells[module]?.includes(capability) ?? false;

describe('Templates M19: what the library offers a member', () => {
  it('Staff by their role; Owner and Admin by the grants the server gives them', () => {
    const all = { canUse: true, canCreate: true, canEdit: true };
    expect(templateGrants('STAFF', grid({}))).toEqual(all);
    const full = grid({ TEMPLATES: ['VIEW', 'CREATE', 'EDIT'] });
    expect(templateGrants('OWNER', full)).toEqual(all);
    // An Admin whose firm took Templates create away.
    expect(templateGrants('ADMIN', grid({ TEMPLATES: ['VIEW', 'EDIT'] })).canCreate).toBe(false);
  });

  it('a view-only grid uses templates but never makes or changes one', () => {
    expect(templateGrants('MANAGER', grid({ TEMPLATES: ['VIEW'] }))).toEqual({
      canUse: true,
      canCreate: false,
      canEdit: false,
    });
  });

  it('a grid without Templates offers nothing; a fuller grid offers what it gives', () => {
    expect(templateGrants('BOOKKEEPER', grid({ MESSAGES: ['VIEW'] }))).toEqual({
      canUse: false,
      canCreate: false,
      canEdit: false,
    });
    expect(templateGrants('CLIENT_SUPPORT', grid({ TEMPLATES: ['VIEW', 'CREATE'] }))).toEqual({
      canUse: true,
      canCreate: true,
      canEdit: false,
    });
    // Before the member's grants arrive, only the role decides.
    expect(templateGrants(undefined, grid({})).canCreate).toBe(false);
  });
});
