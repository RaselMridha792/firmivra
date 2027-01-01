import type { Metadata } from 'next';
import { EntitiesScreen } from '../_components/entities-screen';

export const metadata: Metadata = { title: 'Services & pricing: Business Entities' };

export default function BusinessEntitiesPage() {
  return <EntitiesScreen />;
}
