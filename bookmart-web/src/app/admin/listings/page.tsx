'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import {
  DataTable,
  PageHeader,
  Pager,
  SearchBox,
  StatusBadge,
  Tabs,
  Thumb,
  Toolbar,
  adminApi,
  inr,
  shortDate,
  titleCase,
  useAdminAction,
  useAdminQuery,
  useConfirm,
  type Page,
} from '@/components/admin/admin-ui';

interface ListingRow {
  id: number;
  title: string;
  price: string;
  condition: string;
  status: string;
  removed_reason: string | null;
  views: number;
  image: string | null;
  seller: { id: number; name: string; email: string } | null;
  created_at: string;
}

export default function AdminListings() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const confirm = useConfirm();
  const { data, isLoading, error } = useAdminQuery<Page<ListingRow>>('/admin/listings/', {
    search,
    status,
    page,
  });
  const moderate = useAdminAction(
    ({ id, action, reason }: { id: number; action: 'remove' | 'restore'; reason?: string }) =>
      adminApi.post(`/admin/listings/${id}/moderate/`, { action, reason }),
    (v) => (v.action === 'remove' ? 'Listing removed' : 'Listing restored')
  );

  return (
    <>
      <PageHeader
        title="Marketplace listings"
        subtitle="Books people are selling to each other. Remove anything fake, unsafe or against the rules."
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
            { value: 'AVAILABLE', label: 'Available' },
            { value: 'PENDING', label: 'Pending' },
            { value: 'SOLD', label: 'Sold' },
            { value: 'REMOVED', label: 'Removed' },
          ]}
        />
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search title or seller email"
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No listings match."
        columns={[
          {
            key: 'book',
            label: 'Listing',
            render: (l) => (
              <div className="flex items-center gap-3">
                <Thumb src={l.image} alt={l.title} />
                <div className="min-w-0">
                  <p className="line-clamp-1 font-semibold text-ink">{l.title}</p>
                  <p className="text-xs text-muted">
                    #{l.id} · {titleCase(l.condition)} · {l.views} views
                  </p>
                </div>
              </div>
            ),
          },
          { key: 'price', label: 'Price', render: (l) => inr(l.price) },
          {
            key: 'seller',
            label: 'Seller',
            render: (l) =>
              l.seller ? (
                <div>
                  <p className="text-ink">{l.seller.name || '—'}</p>
                  <p className="text-xs text-muted">{l.seller.email}</p>
                </div>
              ) : (
                '—'
              ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (l) => (
              <div>
                <StatusBadge status={l.status} />
                {l.removed_reason && (
                  <p
                    className="mt-1 max-w-[180px] truncate text-[11px] text-muted"
                    title={l.removed_reason}
                  >
                    {l.removed_reason === 'ACCOUNT_SUSPENDED'
                      ? 'Owner suspended'
                      : l.removed_reason}
                  </p>
                )}
              </div>
            ),
          },
          { key: 'date', label: 'Listed', render: (l) => shortDate(l.created_at) },
          {
            key: 'act',
            label: '',
            className: 'text-right',
            render: (l) =>
              l.status === 'REMOVED' ? (
                l.removed_reason !== 'ACCOUNT_SUSPENDED' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      confirm.ask({
                        title: 'Restore this listing?',
                        message: `"${l.title}" will be visible on the marketplace again.`,
                        confirmLabel: 'Restore',
                        onConfirm: () => moderate.mutateAsync({ id: l.id, action: 'restore' }),
                      })
                    }
                  >
                    Restore
                  </Button>
                )
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    confirm.ask({
                      title: 'Remove this listing?',
                      message: `"${l.title}" disappears from the marketplace and the seller is told why.`,
                      confirmLabel: 'Remove listing',
                      danger: true,
                      reason: {
                        label: 'Reason (sent to the seller)',
                        min: 5,
                        placeholder: 'e.g. Photos are not of the real book',
                      },
                      onConfirm: (reason) =>
                        moderate.mutateAsync({ id: l.id, action: 'remove', reason }),
                    })
                  }
                >
                  Remove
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
