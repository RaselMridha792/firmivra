import type { Metadata } from 'next';
import { CustomFieldsScreen } from './_components/custom-fields-screen';

export const metadata: Metadata = { title: 'Client custom fields' };

export default function ClientCustomFieldsPage() {
  return <CustomFieldsScreen />;
}
