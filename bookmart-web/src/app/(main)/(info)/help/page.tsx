import type { Metadata } from 'next';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'Help & support' };

export default function HelpPage() {
  return <InfoDocView doc={infoDoc('help')!} />;
}
