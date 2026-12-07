import type { Metadata } from 'next';
import { HomeScreen } from './_components/home-screen';

export const metadata: Metadata = { title: 'Home' };

/**
 * Home (Client Portal Review 3 R01): the client's dashboard, Needs Your Attention first, then the
 * Invoices, Documents, Appointments, Messages and Intake Forms cards. Intake Forms has its own
 * tab; while the address is /home, only Home is lit in the menu and no folder tab is.
 */
export default function PortalHomePage() {
  return <HomeScreen />;
}
