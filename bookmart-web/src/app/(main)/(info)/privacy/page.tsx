import type { Metadata } from 'next';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'Privacy policy' };

export default function PrivacyPage() {
  return <InfoDocView doc={infoDoc('privacy')!} />;
}
