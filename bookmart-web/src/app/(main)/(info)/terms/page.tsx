import type { Metadata } from 'next';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'Terms & conditions' };

export default function TermsPage() {
  return <InfoDocView doc={infoDoc('terms')!} />;
}
