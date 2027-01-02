import type { Metadata } from 'next';
import { ProfileScreen } from './_components/profile-screen';

export const metadata: Metadata = { title: 'Firm profile' };

export default function FirmProfilePage() {
  // The portal's address comes from config (PORTAL_BASE_URL), read on the server.
  return <ProfileScreen portalBase={process.env['PORTAL_BASE_URL'] ?? ''} />;
}
