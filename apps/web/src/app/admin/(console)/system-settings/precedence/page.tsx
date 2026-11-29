import type { Metadata } from 'next';
import { SettingsPrecedence } from './_components/settings-precedence';

export const metadata: Metadata = { title: 'Settings precedence' };

export default function SettingsPrecedencePage() {
  return <SettingsPrecedence />;
}
