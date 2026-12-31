// Clients Review 3 R23 (Rasel, Dec 29): what each role sees of a record that matched a sign-up.
import { describe, expect, it } from 'vitest';
import {
  type CandidateRecord,
  existingValues,
  partEmail,
  partPhone,
  type Viewer,
} from '../../src/client-auth/sign-up-compare.js';

const record: CandidateRecord = {
  email: 'fake.record@example.com',
  phone: '+17705550113',
  assignedUserId: 'staff-1',
  profile: {
    responsiblePartyEmail: 'fake.contact@example.com',
    responsiblePartyPhone: '7705550142',
  },
};
const matched = { byContactEmail: false, byContactPhone: false };
const viewer = (role: Viewer['role'], userId = 'staff-1', canViewClients = true): Viewer => ({
  userId,
  role,
  canViewClients,
});

describe('R23: the matching record beside the sign-up', () => {
  it('Owner and Admin see the email and phone in full', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(existingValues(viewer(role, 'someone-else'), matched, record)).toEqual({
        email: 'fake.record@example.com',
        phone: '+17705550113',
        contactEmail: null,
        contactPhone: null,
        masked: false,
      });
    }
  });

  it('Staff see a client assigned to them with the email and phone partly hidden', () => {
    expect(existingValues(viewer('STAFF'), matched, record)).toEqual({
      email: 'f***@example.com',
      phone: '***-***-0113',
      contactEmail: null,
      contactPhone: null,
      masked: true,
    });
  });

  it('Staff see no values of a client not assigned to them', () => {
    expect(existingValues(viewer('STAFF', 'staff-2'), matched, record)).toBeNull();
    expect(
      existingValues(viewer('STAFF'), matched, { ...record, assignedUserId: null }),
    ).toBeNull();
  });

  it('no one sees values when their grid does not let them open client records', () => {
    for (const role of ['OWNER', 'ADMIN', 'STAFF'] as const) {
      expect(existingValues(viewer(role, 'staff-1', false), matched, record)).toBeNull();
    }
    expect(existingValues(viewer('OWNER'), matched, undefined)).toBeNull();
  });

  it("gives the contact person's email or phone only when it is what matched", () => {
    const both = { byContactEmail: true, byContactPhone: true };
    expect(existingValues(viewer('ADMIN'), both, record)).toMatchObject({
      contactEmail: 'fake.contact@example.com',
      contactPhone: '7705550142',
    });
    expect(existingValues(viewer('STAFF'), both, record)).toMatchObject({
      contactEmail: 'f***@example.com',
      contactPhone: '***-***-0142',
    });
    expect(
      existingValues(viewer('ADMIN'), { byContactEmail: true, byContactPhone: false }, record),
    ).toMatchObject({ contactEmail: 'fake.contact@example.com', contactPhone: null });
  });

  it('missing values stay missing, and hiding keeps only the first letter and last four digits', () => {
    expect(
      existingValues(viewer('STAFF'), matched, { ...record, email: null, phone: null }),
    ).toMatchObject({ email: null, phone: null });
    expect(partEmail('jane@example.com')).toBe('j***@example.com');
    expect(partEmail('no-at-sign')).toBe('***');
    expect(partPhone('(770) 555-0123')).toBe('***-***-0123');
  });
});
