import type { Metadata } from 'next';
import { UnsubscribeScreen } from './_components/unsubscribe-screen';

export const metadata: Metadata = { title: 'Announcement emails' };

export default function UnsubscribePage() {
  return <UnsubscribeScreen />;
}
