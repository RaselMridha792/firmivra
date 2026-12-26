import type { Metadata } from 'next';
import { HomeScreen } from './_components/home-screen';

export const metadata: Metadata = { title: 'Home' };

/**
 * Home (Client Portal Review 3 R01): the client's dashboard, Needs Your Attention first, then the
 * Invoices, Documents, Appointments and Messages cards, two to a row, then the Intake Forms area.
 * Intake Forms has its own tab; while the address is /home, only Home is lit in the menu and no
 * folder tab is.
 */
export default function PortalHomePage() {
  return <HomeScreen />;
}
