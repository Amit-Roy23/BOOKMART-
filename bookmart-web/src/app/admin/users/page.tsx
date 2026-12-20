'use client';

import { useState } from 'react';
import { Button, Modal, Spinner } from '@/components/ui/primitives';
import { useAdmin } from '@/components/admin/admin-shell';
import {
  Badge,
  DataTable,
  PageHeader,
  Pager,
  SearchBox,
  StatusBadge,
  Tabs,
  Toolbar,
  inr,
  shortDate,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';
import { RoleBadge, useUserActions, type UserRow } from '@/components/admin/user-actions';

interface UserDetail extends Omit<UserRow, 'listings' | 'orders'> {
  phone: string | null;
  city: string | null;
  last_login: string | null;
  store: { id: number; name: string; status: string; trust_level: string } | null;
  listings: { id: number; title: string; price: string; status: string; created_at: string }[];
  orders: { id: number; number: string; status: string; total: string; created_at: string }[];
  reports_against: { id: number; reason: string; status: string; created_at: string }[];
}

type Filter = '' | 'active' | 'suspended' | 'admins';

function UserModal({
  id,
  onClose,
  actions,
}: {
  id: number;
  onClose: () => void;
  actions: ReturnType<typeof useUserActions>;
}) {
  const me = useAdmin();
  const { data: u, isLoading } = useAdminQuery<UserDetail>(`/admin/users/${id}/`);
  const self = u?.id === me.id;
  return (
    <Modal open onClose={onClose} title="User" className="sm:max-w-xl">
      {isLoading || !u ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-5 text-sm">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-base font-bold text-ink">{u.full_name || 'No name'}</p>
              <RoleBadge role={u.role} />
              {!u.is_active && <StatusBadge status="SUSPENDED" />}
            </div>
            <p className="text-muted">{u.email}</p>
            {!u.is_active && u.suspension_reason && (
              <p className="mt-2 rounded-xl bg-app-red-light p-3 text-[#b91c1c]">
                Suspended: {u.suspension_reason}
              </p>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-[#f8fbfb] p-4">
            {[
              ['User ID', `#${u.id}`],
              ['Signed up with', u.provider],
              ['Phone', u.phone || '—'],
              ['City', u.city || '—'],
              ['Joined', shortDate(u.created_at)],
              ['Last login', shortDate(u.last_login)],
              ['Store seller', u.store ? `${u.store.name} (${u.store.status.toLowerCase()})` : '—'],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <Section title={`Marketplace listings (${u.listings.length})`}>
            {u.listings.map((l) => (
              <Line
                key={l.id}
                left={l.title}
                right={<StatusBadge status={l.status} />}
                sub={inr(l.price)}
              />
            ))}
          </Section>
          <Section title={`Store orders (${u.orders.length})`}>
            {u.orders.map((o) => (
              <Line
                key={o.id}
                left={o.number}
                right={<StatusBadge status={o.status} />}
                sub={`${inr(o.total)} · ${shortDate(o.created_at)}`}
              />
            ))}
          </Section>
          <Section title={`Reports against this user (${u.reports_against.length})`}>
            {u.reports_against.map((r) => (
              <Line
                key={r.id}
                left={r.reason}
                right={<StatusBadge status={r.status} />}
                sub={shortDate(r.created_at)}
              />
            ))}
          </Section>

          {!self && u.role !== 'OWNER' && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-[#eef2f2] pt-4">
              {me.is_owner &&
                (u.role === 'ADMIN' ? (
                  <Button size="md" variant="outline" onClick={() => actions.setRole(u, 'USER')}>
                    Remove admin
                  </Button>
                ) : (
                  u.is_active && (
                    <Button size="md" variant="outline" onClick={() => actions.setRole(u, 'ADMIN')}>
                      Make admin
                    </Button>
                  )
                ))}
              {u.is_active ? (
                (me.is_owner || u.role === 'USER') && (
                  <Button size="md" variant="danger" onClick={() => actions.suspend(u)}>
                    Suspend
                  </Button>
                )
              ) : (
                <Button size="md" onClick={() => actions.reactivate(u)}>
                  Reactivate
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode[] }) {
  return (
    <div>
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">{title}</p>
      {children.length ? (
        <div className="divide-y divide-[#f1f5f5] rounded-2xl border border-[#eef2f2]">
          {children}
        </div>
      ) : (
        <p className="text-muted">None</p>
      )}
    </div>
  );
}

function Line({ left, sub, right }: { left: string; sub?: string; right: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-ink">{left}</p>
        {sub && <p className="text-xs text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export default function AdminUsers() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<Filter>('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const actions = useUserActions();
  const { data, isLoading, error } = useAdminQuery<Page<UserRow>>('/admin/users/', {
    search,
    status,
    page,
  });

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="Everyone with a Bookmart account. Click a row for details."
      />
      <Toolbar>
        <Tabs
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All' },
            { value: 'active', label: 'Active' },
            { value: 'suspended', label: 'Suspended' },
            { value: 'admins', label: 'Admins' },
          ]}
        />
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search name, email or ID"
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No users match."
        onRowClick={(u) => setOpen(u.id)}
        columns={[
          {
            key: 'user',
            label: 'User',
            render: (u) => (
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink">{u.full_name || 'No name'}</span>
                  <RoleBadge role={u.role} />
                </div>
                <p className="text-xs text-muted">{u.email}</p>
              </div>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (u) =>
              u.is_active ? <Badge tone="green">Active</Badge> : <StatusBadge status="SUSPENDED" />,
          },
          { key: 'listings', label: 'Listings', render: (u) => u.listings },
          { key: 'orders', label: 'Orders', render: (u) => u.orders },
          {
            key: 'store',
            label: 'Seller',
            render: (u) =>
              u.store ? <StatusBadge status={u.store.status} label={u.store.name} /> : '—',
          },
          { key: 'joined', label: 'Joined', render: (u) => shortDate(u.created_at) },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} />
      {open != null && <UserModal id={open} onClose={() => setOpen(null)} actions={actions} />}
      {actions.dialog}
    </>
  );
}
