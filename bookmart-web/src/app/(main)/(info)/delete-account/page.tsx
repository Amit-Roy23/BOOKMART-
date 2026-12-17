import type { Metadata } from 'next';
import { DeleteAccountForm } from '@/components/profile/delete-account-form';
import { InfoDocView } from '@/components/layout/info-doc';
import { infoDoc } from '@/server/legal';

export const metadata: Metadata = { title: 'Delete your account' };

export default function DeleteAccountPage() {
  return (
    <InfoDocView doc={infoDoc('delete-account')!}>
      <DeleteAccountForm />
    </InfoDocView>
  );
}
