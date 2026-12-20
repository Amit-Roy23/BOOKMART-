'use client';

import { StatusBadge, adminApi, useAdminAction, useConfirm } from './admin-ui';

export interface UserRow {
  id: number;
  email: string;
  full_name: string;
  provider: string;
  is_active: boolean;
  role: 'OWNER' | 'ADMIN' | 'USER';
  suspension_reason: string | null;
  created_at: string;
  listings: number;
  orders: number;
  store: { id: number; name: string; status: string } | null;
}

export function RoleBadge({ role }: { role: UserRow['role'] }) {
  if (role === 'USER') return null;
  return <StatusBadge status={role} label={role === 'OWNER' ? 'Owner' : 'Admin'} />;
}

/** Suspend / reactivate / role buttons, shared by the users list and the team page. */
export function useUserActions() {
  const confirm = useConfirm();
  const update = useAdminAction(
    ({ id, body }: { id: number; body: Record<string, unknown>; msg: string }) =>
      adminApi.patch(`/admin/users/${id}/`, body),
    (v) => v.msg
  );
  const suspend = (u: { id: number; email: string }) =>
    confirm.ask({
      title: 'Suspend this account?',
      message: `${u.email} will be signed out of everything, cannot log in, and their marketplace listings will be hidden until you reactivate them.`,
      confirmLabel: 'Suspend account',
      danger: true,
      reason: {
        label: 'Reason (shown to the user)',
        min: 5,
        placeholder: 'e.g. Repeated fake listings',
      },
      onConfirm: (reason) =>
        update.mutateAsync({
          id: u.id,
          body: { is_active: false, reason },
          msg: 'Account suspended',
        }),
    });
  const reactivate = (u: { id: number; email: string }) =>
    confirm.ask({
      title: 'Reactivate this account?',
      message: `${u.email} can log in again and their hidden listings come back.`,
      confirmLabel: 'Reactivate',
      onConfirm: () =>
        update.mutateAsync({ id: u.id, body: { is_active: true }, msg: 'Account reactivated' }),
    });
  const setRole = (u: { id: number; email: string }, role: 'ADMIN' | 'USER') =>
    confirm.ask({
      title: role === 'ADMIN' ? 'Make this person an admin?' : 'Remove admin access?',
      message:
        role === 'ADMIN'
          ? `${u.email} will be able to open this panel and manage users, listings, orders and the store. Only owners can add or remove admins.`
          : `${u.email} will lose access to this panel.`,
      confirmLabel: role === 'ADMIN' ? 'Make admin' : 'Remove admin',
      danger: role === 'USER',
      onConfirm: () =>
        update.mutateAsync({
          id: u.id,
          body: { role },
          msg: role === 'ADMIN' ? 'Admin added' : 'Admin removed',
        }),
    });
  return { suspend, reactivate, setRole, dialog: confirm.dialog };
}
