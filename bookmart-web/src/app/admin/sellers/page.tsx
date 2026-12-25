'use client';

import { useState } from 'react';
import { Button, Select } from '@/components/ui/primitives';
import {
  Badge,
  DataTable,
  PageHeader,
  Pager,
  SearchBox,
  StatusBadge,
  Tabs,
  Toolbar,
  adminApi,
  shortDate,
  useAdminAction,
  useAdminQuery,
  useConfirm,
  type Page,
} from '@/components/admin/admin-ui';

interface Seller {
  id: number;
  store_name: string;
  status: 'ACTIVE' | 'SUSPENDED';
  trust_level: 'NEW' | 'STANDARD' | 'TRUSTED';
  joined_at: string;
  owner_name: string;
  email: string;
  phone: string;
  suspension_reason: string | null;
  listings: { active: number; pending: number; rejected: number };
}

const TRUST_TONE = { NEW: 'yellow', STANDARD: 'blue', TRUSTED: 'green' } as const;

export default function AdminSellers() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const confirm = useConfirm();
  const { data, isLoading, error } = useAdminQuery<Page<Seller>>('/store/admin/sellers/', {
    search,
    status,
    page,
  });
  const update = useAdminAction(
    ({ id, body }: { id: number; body: Record<string, string>; msg: string }) =>
      adminApi.patch(`/store/admin/sellers/${id}/`, body),
    (v) => v.msg
  );
  return (
    <>
      <PageHeader
        title="Store sellers"
        subtitle="Businesses and people selling through the Bookmart Store. Trust level decides how much of their stock is reviewed."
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
            { value: 'ACTIVE', label: 'Active' },
            { value: 'SUSPENDED', label: 'Suspended' },
          ]}
        />
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search store, owner, email or phone"
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No sellers yet."
        columns={[
          {
            key: 'store',
            label: 'Store',
            render: (s) => (
              <div>
                <p className="font-semibold text-ink">{s.store_name}</p>
                <p className="text-xs text-muted">
                  {s.owner_name} · {s.email} · {s.phone}
                </p>
                {s.suspension_reason && s.status === 'SUSPENDED' && (
                  <p className="mt-1 text-[11px] text-app-red">{s.suspension_reason}</p>
                )}
              </div>
            ),
          },
          {
            key: 'listings',
            label: 'Listings',
            render: (s) => (
              <span className="whitespace-nowrap text-xs">
                <b className="text-ink">{s.listings.active}</b> live · {s.listings.pending} pending
                · {s.listings.rejected} rejected
              </span>
            ),
          },
          {
            key: 'trust',
            label: 'Trust',
            render: (s) => (
              <Select
                aria-label="Trust level"
                value={s.trust_level}
                className="h-9 w-32 rounded-full text-xs"
                onChange={(e) =>
                  update.mutate({
                    id: s.id,
                    body: { trust_level: e.target.value },
                    msg: 'Trust level updated',
                  })
                }
              >
                <option value="NEW">New</option>
                <option value="STANDARD">Standard</option>
                <option value="TRUSTED">Trusted</option>
              </Select>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (s) => (
              <div className="flex flex-col items-start gap-1">
                <StatusBadge status={s.status} />
                <Badge tone={TRUST_TONE[s.trust_level]}>{s.trust_level.toLowerCase()}</Badge>
              </div>
            ),
          },
          { key: 'joined', label: 'Joined', render: (s) => shortDate(s.joined_at) },
          {
            key: 'act',
            label: '',
            className: 'text-right',
            render: (s) =>
              s.status === 'ACTIVE' ? (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    confirm.ask({
                      title: `Suspend ${s.store_name}?`,
                      message:
                        'All their store listings are paused and they cannot sell until you reactivate them.',
                      confirmLabel: 'Suspend seller',
                      danger: true,
                      reason: { label: 'Reason (sent to the seller)', min: 10 },
                      onConfirm: (reason) =>
                        update.mutateAsync({
                          id: s.id,
                          body: { status: 'SUSPENDED', reason },
                          msg: 'Seller suspended',
                        }),
                    })
                  }
                >
                  Suspend
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() =>
                    confirm.ask({
                      title: `Reactivate ${s.store_name}?`,
                      confirmLabel: 'Reactivate',
                      onConfirm: () =>
                        update.mutateAsync({
                          id: s.id,
                          body: { status: 'ACTIVE' },
                          msg: 'Seller reactivated',
                        }),
                    })
                  }
                >
                  Reactivate
                </Button>
              ),
          },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} />
      {confirm.dialog}
    </>
  );
}
