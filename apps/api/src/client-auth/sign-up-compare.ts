// Clients Review 3 R23 (Rasel, Dec 29): the existing record's values beside a waiting sign-up's,
// for the side-by-side comparison in the firm's Sign-ups panel. The server decides what each
// person sees, so a full value never reaches a browser that may not have it.
import type { SignUpExistingValues } from '@firmivra/types';
import type { LegacyFirmRole } from '../common/request-context.js';
import type { SignUpCandidate } from './sign-up-decisions.js';

/** What the comparison reads from one candidate record (never an SSN, EIN or date of birth). */
export interface CandidateRecord {
  email: string | null;
  phone: string | null;
  assignedUserId: string | null;
  profile: { responsiblePartyEmail: string | null; responsiblePartyPhone: string | null } | null;
}

/** Who is looking: their role, and whether their own grid lets them open client records. */
export interface Viewer {
  userId: string;
  role: LegacyFirmRole;
  canViewClients: boolean;
}

/** "j***@example.com". */
export const partEmail = (email: string) => {
  const at = email.indexOf('@');
  return at > 0 ? `${email[0]}***${email.slice(at)}` : '***';
};

/** "***-***-0123": the last four digits only. */
export const partPhone = (phone: string) => `***-***-${phone.replace(/\D/g, '').slice(-4)}`;

/**
 * The record's values for this viewer, or null when they may not open the record (then the panel
 * keeps the name, Client ID and which fields matched). Owner and Admin open every client of the
 * firm and see the values in full; Staff open only the clients assigned to them, and see the email
 * and phone partly hidden. The contact person's email or phone is given only when it matched.
 */
export function existingValues(
  viewer: Viewer,
  candidate: Pick<SignUpCandidate, 'byContactEmail' | 'byContactPhone'>,
  record: CandidateRecord | undefined,
): SignUpExistingValues | null {
  if (!record || !viewer.canViewClients) return null;
  const full = viewer.role === 'OWNER' || viewer.role === 'ADMIN';
  if (!full && record.assignedUserId !== viewer.userId) return null;
  const email = (v: string | null | undefined) => (v ? (full ? v : partEmail(v)) : null);
  const phone = (v: string | null | undefined) => (v ? (full ? v : partPhone(v)) : null);
  return {
    email: email(record.email),
    phone: phone(record.phone),
    contactEmail: candidate.byContactEmail ? email(record.profile?.responsiblePartyEmail) : null,
    contactPhone: candidate.byContactPhone ? phone(record.profile?.responsiblePartyPhone) : null,
    masked: !full,
  };
}
