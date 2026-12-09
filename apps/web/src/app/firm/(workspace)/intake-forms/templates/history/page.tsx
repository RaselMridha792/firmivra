import type { Metadata } from 'next';
import { TemplateHistory } from '../_components/template-history';

export const metadata: Metadata = { title: 'Template history' };

export default function IntakeFormsTemplateHistoryPage() {
  return <TemplateHistory />;
}
