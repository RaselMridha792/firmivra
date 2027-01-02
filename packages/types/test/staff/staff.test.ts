import { describe, expect, it } from 'vitest';
import {
  ApiRequestError,
  CreateStaffPhotoUploadRequest,
  CreateStaffRequest,
  createDepartmentsClient,
  createRequest,
  createRolesClient,
  createStaffClient,
  CreateCustomRoleRequest,
  SaveStaffDraftRequest,
  SaveStaffSecurityDefaultsRequest,
  SendStaffInvitationRequest,
  SetStaffOverridesRequest,
  SetStaffTeamMembersRequest,
  StaffAccessInput,
  StaffDraftData,
  StaffImportResult,
  staffInviteExpired,
  STAFF_PHOTO_LIMITS,
  StaffJobTitleListQuery,
  UpdateCustomRoleRequest,
  UpdateStaffRequest,
} from '../../src/index.js';

describe('staffInviteExpired', () => {
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  const invite = (sentAt: string | null, expiresAt: string) => ({ sentAt, expiresAt });
  const sent = '2026-12-01T10:00:00.000Z';
  it('is an emailed link that has ended, and nothing else', () => {
    expect(staffInviteExpired(invite(sent, '2026-12-08T10:00:00.000Z'), now)).toBe(true);
    expect(staffInviteExpired(invite(sent, '2026-12-10T10:00:00.000Z'), now)).toBe(true);
    expect(staffInviteExpired(invite(sent, '2026-12-10T10:00:01.000Z'), now)).toBe(false);
    // Nobody was emailed this one: it was never sent, so it has not expired for anyone.
    expect(staffInviteExpired(invite(null, '2026-12-08T10:00:00.000Z'), now)).toBe(false);
    expect(staffInviteExpired(null, now)).toBe(false);
  });
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const bodyOf = (init: RequestInit | undefined): unknown =>
  init?.body === undefined ? undefined : JSON.parse(init.body as string);

const id = '0199c0a0-0a00-7000-8000-000000000001';
const other = '0199c0a0-0a00-7000-8000-000000000002';
const dept = '0199c0a0-0d00-7000-8000-000000000001';
const at = '2026-10-14T09:00:00.000Z';
const ref = { id, userId: other, name: 'Morgan Avery', jobTitle: 'Owner / CEO' };
const detail = {
  id,
  userId: other,
  name: 'Morgan Avery',
  firstName: 'Morgan',
  lastName: 'Avery',
  email: 'morgan.avery@lvp.test',
  phone: null,
  role: 'OWNER',
  status: 'ACTIVE',
  jobTitle: 'Owner / CEO',
  departments: [{ id: dept, name: 'Administration' }],
  serviceAreas: [],
  accessLevel: 'ADMINISTRATOR',
  accessStartsOn: null,
  memberSince: at,
  profile: {
    employmentType: 'W2',
    workSchedule: null,
    office: null,
    hireDate: '2024-03-15',
    workStartDate: '2024-04-01',
    endDate: null,
    supervisor: null,
    timeZone: 'America/New_York',
    employeeId: null,
    primaryTeam: null,
    backupTeam: null,
    primarySpecialty: null,
    maxWorkload: null,
    workloadLimitEnabled: false,
    acceptsNewClients: true,
  },
  mfa: 'ENABLED',
  lastLogin: { at, device: 'Chrome on macOS', place: null },
  invite: null,
  notes: null,
  isYou: true,
  // SM14: one's own record, the Original Owner's: no actions.
  authority: {
    originalOwner: true,
    edit: false,
    changeRole: false,
    resetPassword: false,
    resetMfa: false,
    resendInvitation: false,
    signOutSessions: false,
    lock: false,
    deactivate: false,
    roles: [],
  },
  version: 'v1',
};
const account = {
  firstName: 'Nora',
  lastName: 'Ellison',
  email: ' Nora.Ellison@LVP.test ',
  departmentIds: [dept],
  jobTitle: 'Tax Preparer',
  role: 'TAX_PREPARER' as const,
};
const staff = (fn: typeof fetch) =>
  createStaffClient(createRequest({ baseUrl: '/api/v1', fetch: fn }), '/api/v1');

describe('api.staff', () => {
  it('lists with the filters in the query and pages by number', async () => {
    const { fn, calls } = fakeFetch(200, { items: [], total: 0, page: 2, pageSize: 25 });
    await staff(fn).list({
      search: 'nora',
      status: 'active',
      departmentId: dept,
      page: 2,
      pageSize: 25,
    });
    expect(calls[0]?.url).toBe(
      `/api/v1/business/staff?search=nora&departmentId=${dept}&status=active&page=2&pageSize=25`,
    );
  });

  it('refuses a page size the design does not offer', async () => {
    const { fn, calls } = fakeFetch(200, {});
    await expect(staff(fn).list({ pageSize: 7 })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    expect(calls).toHaveLength(0);
  });

  it('creates with an idempotency key and a normalised email', async () => {
    const { fn, calls } = fakeFetch(200, {
      staff: { ...detail, status: 'INVITED' },
      invitation: { status: 'SENT', sentAt: at, expiresAt: at },
    });
    const key = '0199c0a0-1111-7000-8000-000000000001';
    const result = await staff(fn).create({ idempotencyKey: key, account });
    expect(calls[0]?.url).toBe('/api/v1/business/staff');
    expect(calls[0]?.init.method).toBe('POST');
    expect(bodyOf(calls[0]?.init)).toMatchObject({
      idempotencyKey: key,
      account: { email: 'nora.ellison@lvp.test' },
      sendWelcomeEmail: true,
    });
    expect(result.invitation.status).toBe('SENT');
  });

  it('never accepts a business id, a password or a department-less member', () => {
    const key = '0199c0a0-1111-7000-8000-000000000001';
    expect(
      CreateStaffRequest.safeParse({ idempotencyKey: key, account, businessId: dept }).success,
    ).toBe(false);
    expect(
      CreateStaffRequest.safeParse({ idempotencyKey: key, account: { ...account, password: 'x' } })
        .success,
    ).toBe(false);
    expect(
      CreateStaffRequest.safeParse({
        idempotencyKey: key,
        account: { ...account, departmentIds: [] },
      }).success,
    ).toBe(false);
    expect(StaffDraftData.safeParse({ compensation: { rateCents: 1 } }).success).toBe(false);
  });

  it('needs a version and a change to update', () => {
    expect(UpdateStaffRequest.safeParse({ version: 'v1' }).success).toBe(false);
    expect(UpdateStaffRequest.safeParse({ account: { jobTitle: 'CPA' } }).success).toBe(false);
    expect(
      UpdateStaffRequest.safeParse({ version: 'v1', account: { jobTitle: 'CPA' } }).success,
    ).toBe(true);
  });

  it('bounds the sign-in rules', () => {
    expect(StaffAccessInput.safeParse({ autoLogoutMinutes: 2 }).success).toBe(false);
    expect(StaffAccessInput.safeParse({ allowedIps: ['203.0.113.0/24'] }).success).toBe(true);
    expect(StaffAccessInput.safeParse({ allowedIps: ['not an ip'] }).success).toBe(false);
  });

  it('asks for a confirm on high-risk actions', async () => {
    const { fn, calls } = fakeFetch(200, {
      ok: true,
      status: 'ACTIVE',
      sessionsRevoked: 2,
      invitation: null,
    });
    await expect(staff(fn).resetMfa(id, { confirm: false as never })).rejects.toBeInstanceOf(
      ApiRequestError,
    );
    const result = await staff(fn).resetMfa(id, { confirm: true, reason: 'Lost phone' });
    expect(calls[0]?.url).toBe(`/api/v1/business/staff/${id}/reset-mfa`);
    expect(result.sessionsRevoked).toBe(2);
  });

  it('Staff Review 3 R05: sends a photo by ticket, confirm and remove, JPG, PNG or WebP up to 5 MB', async () => {
    const file = {
      fileName: 'fake-photo.png',
      contentType: 'image/png' as const,
      sizeBytes: 1200,
      sha256: 'a'.repeat(64),
    };
    const ticket = fakeFetch(201, {
      uploadToken: 'fake-token',
      method: 'PUT',
      url: 'https://files.example.test/put',
      headers: {},
      expiresAt: at,
    });
    await staff(ticket.fn).createPhotoUpload(id, file);
    expect(ticket.calls[0]?.url).toBe(`/api/v1/business/staff/${id}/photo/uploads`);
    expect(bodyOf(ticket.calls[0]?.init)).toEqual(file);

    const confirm = fakeFetch(200, { avatarUrl: 'https://files.example.test/photo' });
    await expect(
      staff(confirm.fn).confirmPhotoUpload(id, { uploadToken: 'fake-token' }),
    ).resolves.toEqual({ avatarUrl: 'https://files.example.test/photo' });
    expect(confirm.calls[0]?.url).toBe(`/api/v1/business/staff/${id}/photo/uploads/confirm`);

    const remove = fakeFetch(200, { avatarUrl: null });
    await expect(staff(remove.fn).removePhoto(id)).resolves.toEqual({ avatarUrl: null });
    expect(remove.calls[0]?.init.method).toBe('DELETE');

    expect(
      CreateStaffPhotoUploadRequest.safeParse({ ...file, contentType: 'image/gif' }).success,
    ).toBe(false);
    expect(
      CreateStaffPhotoUploadRequest.safeParse({
        ...file,
        sizeBytes: STAFF_PHOTO_LIMITS.maxBytes + 1,
      }).success,
    ).toBe(false);
    expect(
      CreateStaffPhotoUploadRequest.safeParse({ ...file, sizeBytes: STAFF_PHOTO_LIMITS.maxBytes })
        .success,
    ).toBe(true);
  });

  it('Staff Review 3 R06: the Workload Limit switch is its own field of the details', () => {
    const body = { version: at, details: { workloadLimitEnabled: false } };
    expect(UpdateStaffRequest.safeParse(body).success).toBe(true);
    expect(
      UpdateStaffRequest.safeParse({ version: at, details: { workloadLimitEnabled: 'on' } })
        .success,
    ).toBe(false);
  });

  it('refuses a bad id before sending', async () => {
    const { fn, calls } = fakeFetch(200, detail);
    await expect(staff(fn).get('../settings')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(calls).toHaveLength(0);
  });

  it('reads the note as null when there is none, and builds the template link', async () => {
    const { fn } = fakeFetch(200, { note: null });
    expect(await staff(fn).note(id)).toBeNull();
    expect(staff(fn).importTemplateUrl()).toBe('/api/v1/business/staff/import/template');
  });

  it('copies permissions from another member', async () => {
    const { fn, calls } = fakeFetch(200, { role: 'STAFF', cells: [], updatedAt: null });
    await staff(fn).copyPermissions(id, other);
    expect(calls[0]?.url).toBe(`/api/v1/business/staff/${id}/permissions/copy-from/${other}`);
  });

  it('sets individual permissions: Inherit, Allow or Deny per cell, each cell once', async () => {
    const { fn, calls } = fakeFetch(200, { role: 'STAFF', cells: [], updatedAt: null });
    await staff(fn).setOverrides(id, {
      overrides: [
        { module: 'REPORTS', capability: 'EXPORT', mode: 'ALLOW' },
        { module: 'CLIENTS', capability: 'DELETE', mode: 'INHERIT' },
      ],
    });
    expect(calls[0]?.url).toBe(`/api/v1/business/staff/${id}/permissions`);
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(bodyOf(calls[0]?.init)).toEqual({
      overrides: [
        { module: 'REPORTS', capability: 'EXPORT', mode: 'ALLOW' },
        { module: 'CLIENTS', capability: 'DELETE', mode: 'INHERIT' },
      ],
    });
    const twice = { module: 'REPORTS', capability: 'EXPORT', mode: 'DENY' } as const;
    expect(SetStaffOverridesRequest.safeParse({ overrides: [twice, twice] }).success).toBe(false);
    expect(SetStaffOverridesRequest.safeParse({ overrides: [] }).success).toBe(false);
    expect(
      SetStaffOverridesRequest.safeParse({ overrides: [{ ...twice, mode: 'MAYBE' }] }).success,
    ).toBe(false);
    await expect(staff(fn).setOverrides(id, { overrides: [] })).rejects.toBeInstanceOf(
      ApiRequestError,
    );
    expect(calls).toHaveLength(1);
  });

  it('parses a member', async () => {
    const { fn } = fakeFetch(200, detail);
    expect((await staff(fn).get(id)).name).toBe('Morgan Avery');
  });
});

describe('api.departments', () => {
  const client = (fn: typeof fetch) =>
    createDepartmentsClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));

  it('lists departments and reads the org chart', async () => {
    const { fn, calls } = fakeFetch(200, { items: [], total: 0, page: 1, pageSize: 10 });
    await client(fn).list({ status: 'active' });
    expect(calls[0]?.url).toBe('/api/v1/business/departments?status=active&page=1&pageSize=10');
    const chart = fakeFetch(200, {
      nodes: [{ ...ref, supervisorId: null, departments: [], heads: [] }],
    });
    expect((await client(chart.fn).orgChart()).nodes).toHaveLength(1);
  });

  it('refuses a member twice in a team', () => {
    const m = { membershipId: id, kind: 'MEMBER' };
    expect(SetStaffTeamMembersRequest.safeParse({ members: [m, m] }).success).toBe(false);
  });
});

describe('api.roles', () => {
  it('saves a role grid by role name', async () => {
    const { fn, calls } = fakeFetch(200, {
      role: 'TAX_PREPARER',
      cells: [],
      updatedAt: null,
      updatedBy: null,
    });
    const client = createRolesClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
    await client.savePermissions('TAX_PREPARER', {
      grants: [{ module: 'CLIENTS', capability: 'VIEW', granted: true }],
    });
    expect(calls[0]?.url).toBe('/api/v1/business/roles/TAX_PREPARER/permissions');
    expect(calls[0]?.init.method).toBe('PUT');
    await expect(client.permissions('NOBODY' as never)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  const customRole = {
    id,
    name: 'Senior Bookkeeper',
    description: null,
    basedOn: 'BOOKKEEPER',
    memberCount: 0,
    archivedAt: null,
    updatedAt: at,
  };

  it('creates a custom role with its grid, never from the Owner', async () => {
    const { fn, calls } = fakeFetch(201, customRole);
    const client = createRolesClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
    const created = await client.createCustom({
      name: ' Senior Bookkeeper ',
      basedOn: 'BOOKKEEPER',
      grants: [{ module: 'REPORTS', capability: 'EXPORT', granted: true }],
      acknowledgeEscalation: true,
    });
    expect(created.archivedAt).toBeNull();
    expect(calls[0]?.url).toBe('/api/v1/business/roles/custom');
    expect(bodyOf(calls[0]?.init)).toMatchObject({ name: 'Senior Bookkeeper' });
    expect(CreateCustomRoleRequest.safeParse({ name: 'X', basedOn: 'OWNER' }).success).toBe(false);
    expect(CreateCustomRoleRequest.safeParse({ name: ' ', basedOn: 'STAFF' }).success).toBe(false);
    expect(
      CreateCustomRoleRequest.safeParse({ name: 'X', basedOn: 'STAFF', businessId: id }).success,
    ).toBe(false);
  });

  it('reads, edits and archives a custom role by id', async () => {
    const { fn, calls } = fakeFetch(200, { role: customRole, cells: [], updatedBy: null });
    const client = createRolesClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
    await client.customRole(id);
    await client.updateCustom(id, { description: null });
    expect(calls[0]?.url).toBe(`/api/v1/business/roles/custom/${id}`);
    expect(calls[1]?.init.method).toBe('PATCH');
    expect(UpdateCustomRoleRequest.safeParse({}).success).toBe(false);
    expect(UpdateCustomRoleRequest.safeParse({ basedOn: 'ADMIN' }).success).toBe(false);
    await expect(client.customRole('nope')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const archive = fakeFetch(200, { ...customRole, archivedAt: at });
    await createRolesClient(createRequest({ baseUrl: '/api/v1', fetch: archive.fn })).archiveCustom(
      id,
    );
    expect(archive.calls[0]?.url).toBe(`/api/v1/business/roles/custom/${id}/archive`);
    expect(archive.calls[0]?.init.method).toBe('POST');
  });

  it('gives a member a custom role through Edit Staff', () => {
    expect(
      UpdateStaffRequest.safeParse({ version: 'v1', account: { customRoleId: id } }).success,
    ).toBe(true);
    expect(
      UpdateStaffRequest.safeParse({ version: 'v1', account: { customRoleId: null } }).success,
    ).toBe(true);
    expect(
      UpdateStaffRequest.safeParse({ version: 'v1', account: { customRoleId: 'x' } }).success,
    ).toBe(false);
  });
});

describe('saved job titles (Offices & Job Titles)', () => {
  const title = {
    id,
    name: 'Tax Preparer',
    staffCount: 2,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
  };

  it('lists, adds, renames, archives and restores on their own routes', async () => {
    const list = fakeFetch(200, { items: [title] });
    expect(await staff(list.fn).jobTitles()).toEqual([title]);
    expect(list.calls[0]?.url).toBe('/api/v1/business/staff-job-titles');
    const all = fakeFetch(200, { items: [] });
    await staff(all.fn).jobTitles(true);
    expect(all.calls[0]?.url).toBe('/api/v1/business/staff-job-titles?includeArchived=true');

    const one = fakeFetch(200, title);
    await staff(one.fn).createJobTitle({ name: '  Tax Preparer ' });
    await staff(one.fn).renameJobTitle(id, { name: 'Senior Tax Preparer' });
    await staff(one.fn).archiveJobTitle(id);
    await staff(one.fn).restoreJobTitle(id);
    expect(one.calls.map((c) => [c.init.method, c.url, bodyOf(c.init)])).toEqual([
      ['POST', '/api/v1/business/staff-job-titles', { name: 'Tax Preparer' }],
      ['PATCH', `/api/v1/business/staff-job-titles/${id}`, { name: 'Senior Tax Preparer' }],
      ['POST', `/api/v1/business/staff-job-titles/${id}/archive`, undefined],
      ['POST', `/api/v1/business/staff-job-titles/${id}/restore`, undefined],
    ]);
  });

  it('refuses an empty, long or multi-line name and a bad id before sending', async () => {
    const { fn, calls } = fakeFetch(200, title);
    for (const name of ['', '   ', 'x'.repeat(81), 'Two\nlines']) {
      await expect(staff(fn).createJobTitle({ name })).rejects.toBeInstanceOf(ApiRequestError);
    }
    await expect(staff(fn).archiveJobTitle('not-a-uuid')).rejects.toBeInstanceOf(ApiRequestError);
    expect(calls).toEqual([]);
    expect(StaffJobTitleListQuery.parse({ includeArchived: 'true' })).toEqual({
      includeArchived: true,
    });
    expect(StaffJobTitleListQuery.parse({})).toEqual({ includeArchived: false });
  });
});

describe('security defaults for new accounts (New Accounts & Security)', () => {
  const settings: SaveStaffSecurityDefaultsRequest = {
    version: 'none',
    allowedAuthMethods: ['AUTHENTICATOR_APP', 'BACKUP_CODES'],
    restrictDevices: false,
    autoLogoutMinutes: null,
    accessLocation: 'ANYWHERE',
    allowedIps: [],
    allowedCountries: [],
    maxConcurrentSessions: 1,
    signOutOtherSessions: false,
    allowTrustedDevices: false,
    notices: {
      newDeviceLogin: true,
      failedLogins: true,
      passwordChanges: true,
      securityAlerts: true,
      lockouts: true,
    },
  };
  const answer = {
    ...settings,
    existingAccounts: 4,
    updatedAt: null,
    updatedBy: null,
  };

  it('reads and saves on one route', async () => {
    const { fn, calls } = fakeFetch(200, answer);
    await staff(fn).securityDefaults();
    await staff(fn).saveSecurityDefaults({ ...settings, allowedCountries: [] });
    expect(calls.map((c) => [c.init.method ?? 'GET', c.url])).toEqual([
      ['GET', '/api/v1/business/staff-security-defaults'],
      ['PUT', '/api/v1/business/staff-security-defaults'],
    ]);
  });

  it('keeps each list with its access choice and needs a sign-in method', () => {
    const ok = (over: object) =>
      SaveStaffSecurityDefaultsRequest.safeParse({ ...settings, ...over }).success;
    expect(ok({})).toBe(true);
    expect(ok({ accessLocation: 'ALLOWED_IPS', allowedIps: ['203.0.113.0/24'] })).toBe(true);
    expect(ok({ accessLocation: 'ALLOWED_IPS' })).toBe(false);
    expect(ok({ allowedIps: ['203.0.113.10'] })).toBe(false);
    expect(ok({ accessLocation: 'ALLOWED_COUNTRIES', allowedCountries: ['us'] })).toBe(true);
    expect(ok({ accessLocation: 'ALLOWED_COUNTRIES', allowedCountries: ['USA'] })).toBe(false);
    expect(ok({ allowedAuthMethods: [] })).toBe(false);
    expect(ok({ allowedAuthMethods: ['EMAIL', 'EMAIL'] })).toBe(false);
    expect(ok({ autoLogoutMinutes: 4 })).toBe(false);
    expect(ok({ maxConcurrentSessions: 11 })).toBe(false);
  });
});

describe('Staff Review 3 contracts (R01, R04, R07)', () => {
  it('keeps pay beside the draft form, never inside it', () => {
    const pay = { payType: 'HOURLY', rateCents: 4250 };
    expect(SaveStaffDraftRequest.safeParse({ step: 4, data: {}, compensation: pay }).success).toBe(
      true,
    );
    expect(SaveStaffDraftRequest.safeParse({ step: 4, data: {}, compensation: null }).success).toBe(
      true,
    );
    expect(SaveStaffDraftRequest.safeParse({ step: 4, data: {} }).success).toBe(true);
    expect(StaffDraftData.safeParse({ compensation: pay }).success).toBe(false);
    expect(
      SaveStaffDraftRequest.safeParse({ step: 4, data: {}, compensation: { rateCents: -1 } })
        .success,
    ).toBe(false);
  });

  it('sends an invitation only with the confirmed recipient', async () => {
    expect(SendStaffInvitationRequest.safeParse({}).success).toBe(false);
    expect(SendStaffInvitationRequest.safeParse({ confirmEmail: 'not-an-email' }).success).toBe(
      false,
    );
    const { fn, calls } = fakeFetch(200, {
      ok: true,
      status: 'INVITED',
      sessionsRevoked: 0,
      invitation: { status: 'SENT', sentAt: '2026-12-22T08:00:00.000Z', expiresAt: null },
    });
    const id = '0190a000-0000-7000-8000-000000000001';
    const staff = createStaffClient(createRequest({ baseUrl: '/api/v1', fetch: fn }), '/api/v1');
    await staff.sendInvite(id, { confirmEmail: 'fake.hire@example.test' });
    expect(calls[0]?.url).toContain(`/business/staff/${id}/invite/send`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      confirmEmail: 'fake.hire@example.test',
    });
  });

  it('reports the four import outcomes apart', () => {
    const result = {
      created: 2,
      updated: 1,
      skipped: 3,
      failed: 1,
      invitationsSent: 0,
      invitationsNotSent: 2,
      problems: [
        { row: 4, outcome: 'SKIPPED', message: 'Enter a valid email address' },
        { row: 6, outcome: 'FAILED', message: 'Choose an active department' },
      ],
      errorFileUrl: 'data:text/csv;base64,AA==',
    };
    expect(StaffImportResult.safeParse(result).success).toBe(true);
    const { skipped: _skipped, ...old } = result;
    expect(StaffImportResult.safeParse(old).success).toBe(false);
  });
});
