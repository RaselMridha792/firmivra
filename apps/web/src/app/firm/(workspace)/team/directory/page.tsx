import type { Metadata } from 'next';
import { DirectoryScreen } from './_components/directory-screen';

export const metadata: Metadata = { title: 'Staff directory' };

/**
 * The directory reads its place from its address (lib/staff-place.ts): a summary card opens it on
 * its status (?status=active, inactive), and its search, filters and page come back with it.
 */
export default function StaffDirectoryPage() {
  return <DirectoryScreen />;
}
