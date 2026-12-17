import type { Metadata } from 'next';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'About' };

export default function AboutPage() {
  return <InfoDocView doc={infoDoc('about')!} />;
}
