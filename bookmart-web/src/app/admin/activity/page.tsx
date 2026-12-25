'use client';

import { useState } from 'react';
import {
  DataTable,
  PageHeader,
  Pager,
  Tabs,
  Toolbar,
  dateTime,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';

interface LogRow {
  id: number;
  admin_email: string;
  action: string;
  target_type: string;
  target_id: number | string | null;
  target_label: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

const ACTION_LABEL: Record<string, string> = {
  'user.suspend': 'Suspended user',
  'user.reactivate': 'Reactivated user',
  'user.make_admin': 'Made admin',
  'user.remove_admin': 'Removed admin',
  'listing.remove': 'Removed listing',
  'listing.restore': 'Restored listing',
  'report.resolved': 'Resolved report',
  'report.dismissed': 'Dismissed report',
  'report.under_review': 'Reviewing report',
  'product.create': 'Added store product',
  'product.update': 'Edited store product',
  'order.status': 'Updated order',
  'book_request.sourcing': 'Sourcing book request',
  'book_request.closed': 'Closed book request',
  'banners.update': 'Edited home banners',
  'broadcast.send': 'Sent announcement',
  'seller.update': 'Updated seller',
};

const label = (a: string) =>
  ACTION_LABEL[a] ??
  (a.startsWith('review.') ? `Review: ${a.slice(7).toLowerCase().replace(/_/g, ' ')}` : a);

function details(d: Record<string, unknown>) {
  return Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(
      ([k, v]) =>
        `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`
    )
    .join(' · ');
}

export default function AdminActivity() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useAdminQuery<Page<LogRow>>('/admin/audit/', { action, page });
  return (
    <>
      <PageHeader
        title="Activity log"
        subtitle="Every change made by the admin team, newest first."
      />
      <Toolbar>
        <Tabs
          value={action}
          onChange={(v) => {
            setAction(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'Everything' },
            { value: 'user', label: 'Users' },
            { value: 'listing', label: 'Listings' },
            { value: 'report', label: 'Reports' },
            { value: 'order', label: 'Orders' },
            { value: 'product', label: 'Products' },
            { value: 'seller', label: 'Sellers' },
            { value: 'review', label: 'Reviews' },
          ]}
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No activity yet."
        columns={[
          {
            key: 'when',
            label: 'When',
            render: (l) => <span className="whitespace-nowrap">{dateTime(l.created_at)}</span>,
          },
          {
            key: 'who',
            label: 'Admin',
            render: (l) => <span className="text-ink">{l.admin_email}</span>,
          },
          {
            key: 'what',
            label: 'Action',
            render: (l) => <span className="font-semibold text-ink">{label(l.action)}</span>,
          },
          {
            key: 'target',
            label: 'On',
            render: (l) => (
              <div className="max-w-xs">
                <p className="truncate text-ink">
                  {l.target_label || `${l.target_type} #${l.target_id}`}
                </p>
                <p className="line-clamp-2 text-xs text-muted">{details(l.details)}</p>
              </div>
            ),
          },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} size={30} />
    </>
  );
}
