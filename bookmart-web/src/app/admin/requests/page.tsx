'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import {
  DataTable,
  PageHeader,
  Pager,
  StatusBadge,
  Tabs,
  Toolbar,
  adminApi,
  inr,
  shortDate,
  useAdminAction,
  useAdminQuery,
  useConfirm,
  type Page,
} from '@/components/admin/admin-ui';

interface BookRequest {
  id: number;
  title: string;
  author: string;
  isbn: string;
  quantity: number;
  max_price: string | null;
  notes: string;
  status: string;
  admin_note: string;
  user: { id: number; name: string; email: string } | null;
  created_at: string;
}

export default function AdminBookRequests() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const confirm = useConfirm();
  const { data, isLoading, error } = useAdminQuery<Page<BookRequest>>(
    '/admin/store/book-requests/',
    {
      status,
      page,
    }
  );
  const update = useAdminAction(
    ({
      id,
      status,
      admin_note,
    }: {
      id: number;
      status: 'SOURCING' | 'CLOSED';
      admin_note: string;
    }) => adminApi.patch(`/store/admin/book-requests/${id}/`, { status, admin_note }),
    (v) => (v.status === 'SOURCING' ? 'Marked as sourcing' : 'Request closed')
  );
  return (
    <>
      <PageHeader
        title="Book requests"
        subtitle="Books customers asked for. When you add a matching book to the store they are told automatically."
      />
      <Toolbar>
        <Tabs
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'Open' },
            { value: 'SOURCING', label: 'Sourcing' },
            { value: 'AVAILABLE', label: 'Available' },
            { value: 'CLOSED', label: 'Closed' },
          ]}
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No requests here."
        columns={[
          {
            key: 'book',
            label: 'Book',
            render: (r) => (
              <div className="max-w-xs">
                <p className="font-semibold text-ink">{r.title}</p>
                <p className="text-xs text-muted">
                  {[r.author, r.isbn && `ISBN ${r.isbn}`].filter(Boolean).join(' · ')}
                </p>
                {r.notes && <p className="mt-1 line-clamp-2 text-xs text-text">“{r.notes}”</p>}
              </div>
            ),
          },
          {
            key: 'who',
            label: 'Asked by',
            render: (r) => (
              <div>
                <p className="text-ink">{r.user?.name || '—'}</p>
                <p className="text-xs text-muted">{r.user?.email}</p>
              </div>
            ),
          },
          {
            key: 'qty',
            label: 'Qty / budget',
            render: (r) =>
              `${r.quantity} · ${r.max_price ? `up to ${inr(r.max_price)}` : 'any price'}`,
          },
          {
            key: 'status',
            label: 'Status',
            render: (r) => (
              <div>
                <StatusBadge status={r.status} />
                {r.admin_note && (
                  <p className="mt-1 max-w-[160px] truncate text-[11px] text-muted">
                    {r.admin_note}
                  </p>
                )}
              </div>
            ),
          },
          { key: 'date', label: 'Asked', render: (r) => shortDate(r.created_at) },
          {
            key: 'act',
            label: '',
            className: 'text-right',
            render: (r) =>
              (r.status === 'OPEN' || r.status === 'SOURCING') && (
                <div className="flex justify-end gap-2">
                  {r.status === 'OPEN' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        confirm.ask({
                          title: 'Start sourcing this book?',
                          message: 'The customer sees that you are looking for it.',
                          confirmLabel: 'Mark sourcing',
                          reason: { label: 'Note for the customer (optional)', min: 0 },
                          onConfirm: (note) =>
                            update.mutateAsync({ id: r.id, status: 'SOURCING', admin_note: note }),
                        })
                      }
                    >
                      Sourcing
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      confirm.ask({
                        title: 'Close this request?',
                        confirmLabel: 'Close request',
                        danger: true,
                        reason: {
                          label: 'Tell the customer why',
                          min: 5,
                          placeholder: 'e.g. Out of print, not available',
                        },
                        onConfirm: (note) =>
                          update.mutateAsync({ id: r.id, status: 'CLOSED', admin_note: note }),
                      })
                    }
                  >
                    Close
                  </Button>
                </div>
              ),
          },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} />
      {confirm.dialog}
    </>
  );
}
