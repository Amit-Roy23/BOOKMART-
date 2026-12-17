import type { Metadata } from 'next';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'FAQs' };

export default function FaqsPage() {
  return <InfoDocView doc={infoDoc('faqs')!} />;
}
