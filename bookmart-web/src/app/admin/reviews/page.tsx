'use client';

import { useState } from 'react';
import { Button, Select, Spinner } from '@/components/ui/primitives';
import {
  Badge,
  PageHeader,
  Pager,
  Panel,
  StatusBadge,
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
import { getErrorMessage } from '@/lib/api';

interface Summary {
  queues: { key: string; label: string; count: number | null }[];
}
interface ReviewRow {
  id: number;
  type: string;
  status: string;
  flags: { code: string; label: string }[];
  decision: string | null;
  reason: string | null;
  age_hours: number;
  decided_at: string | null;
  listing: {
    id: number;
    title: string;
    listing_type: string;
    condition_label: string;
    price: string;
    stock: number;
    cover_url: string | null;
    verification_status: string;
  } | null;
  seller: { id: number; store_name: string; trust_level: string; status: string } | null;
}

type Decision = 'APPROVE' | 'CHANGES_REQUIRED' | 'REJECT';

const age = (h: number) =>
  h < 1 ? 'just now' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;

export default function AdminReviews() {
  const [queue, setQueue] = useState('all');
  const [page, setPage] = useState(1);
  const confirm = useConfirm();
  const summary = useAdminQuery<Summary>('/store/admin/review/summary/');
  const { data, isLoading, error } = useAdminQuery<Page<ReviewRow>>('/store/admin/review/', {
    queue,
    page,
  });

  const decide = useAdminAction(
    ({ row, decision, reason }: { row: ReviewRow; decision: Decision; reason: string }) =>
      row.type === 'CATALOGUE_CORRECTION'
        ? adminApi.post(`/store/admin/review/${row.id}/correction/`, {
            decision: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
            reason,
          })
        : adminApi.post(`/store/admin/review/${row.id}/decision/`, { decision, reason }),
    (v) =>
      v.decision === 'APPROVE'
        ? 'Approved'
        : v.decision === 'REJECT'
          ? 'Rejected'
          : 'Sent back for changes'
  );

  const ask = (row: ReviewRow, decision: Decision) =>
    confirm.ask({
      title:
        decision === 'APPROVE'
          ? 'Approve this listing?'
          : decision === 'REJECT'
            ? 'Reject this listing?'
            : 'Ask the seller for changes?',
      message:
        decision === 'APPROVE'
          ? 'It goes live in the Bookmart Store.'
          : 'The seller sees your reason and can fix or appeal.',
      confirmLabel:
        decision === 'APPROVE' ? 'Approve' : decision === 'REJECT' ? 'Reject' : 'Request changes',
      danger: decision === 'REJECT',
      reason:
        decision === 'APPROVE'
          ? undefined
          : {
              label: 'Reason (sent to the seller)',
              min: 10,
              placeholder: 'e.g. Photos do not show the actual copy',
            },
      onConfirm: (reason) => decide.mutateAsync({ row, decision, reason }),
    });

  const queues = summary.data?.queues ?? [];
  return (
    <>
      <PageHeader
        title="Listing reviews"
        subtitle="Seller listings waiting for a check before they appear in the Bookmart Store."
      />
      <Toolbar>
        <div className="w-full sm:w-80">
          <Select
            aria-label="Queue"
            value={queue}
            className="h-11 text-sm"
            onChange={(e) => {
              setQueue(e.target.value);
              setPage(1);
            }}
          >
            {(queues.length ? queues : [{ key: 'all', label: 'All pending', count: null }]).map(
              (q) => (
                <option key={q.key} value={q.key}>
                  {q.label}
                  {q.count ? ` (${q.count})` : ''}
                </option>
              )
            )}
          </Select>
        </div>
      </Toolbar>

      {error ? (
        <Panel className="p-8 text-center text-sm text-app-red">{getErrorMessage(error)}</Panel>
      ) : isLoading && !data ? (
        <Panel className="flex justify-center p-10">
          <Spinner />
        </Panel>
      ) : !data?.results.length ? (
        <Panel className="p-10 text-center text-sm text-muted">
          Nothing waiting in this queue.
        </Panel>
      ) : (
        <div className="space-y-3">
          {data.results.map((r) => (
            <Panel key={r.id} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 gap-3">
                <Thumb src={r.listing?.cover_url} alt={r.listing?.title ?? ''} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-ink">
                      {r.listing?.title ?? 'Listing removed'}
                    </p>
                    <Badge tone="gray">{titleCase(r.type)}</Badge>
                  </div>
                  {r.listing && (
                    <p className="text-xs text-muted">
                      {r.listing.listing_type === 'USED'
                        ? `Used · ${r.listing.condition_label}`
                        : 'New'}{' '}
                      · {inr(r.listing.price)} · stock {r.listing.stock}
                    </p>
                  )}
                  <p className="text-xs text-muted">
                    {r.seller?.store_name} ({r.seller?.trust_level.toLowerCase()}) ·{' '}
                    {r.status === 'OPEN' ? age(r.age_hours) : `decided ${shortDate(r.decided_at)}`}
                  </p>
                  {r.flags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {r.flags.map((f) => (
                        <Badge key={f.code} tone="yellow">
                          {f.label}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {r.status !== 'OPEN' && r.decision && (
                    <p className="mt-1.5 text-xs">
                      <StatusBadge
                        status={r.decision === 'APPROVE' ? 'ACTIVE' : 'CANCELLED'}
                        label={titleCase(r.decision)}
                      />{' '}
                      <span className="text-muted">{r.reason}</span>
                    </p>
                  )}
                </div>
              </div>
              {r.status === 'OPEN' && (
                <div className="flex shrink-0 flex-wrap gap-2">
                  {r.type !== 'CATALOGUE_CORRECTION' && (
                    <Button size="sm" variant="outline" onClick={() => ask(r, 'CHANGES_REQUIRED')}>
                      Needs changes
                    </Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => ask(r, 'REJECT')}>
                    Reject
                  </Button>
                  <Button size="sm" onClick={() => ask(r, 'APPROVE')}>
                    Approve
                  </Button>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      <Pager page={page} setPage={setPage} data={data} />
      {confirm.dialog}
    </>
  );
}
