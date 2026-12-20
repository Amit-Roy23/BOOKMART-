'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import {
  Badge,
  PageHeader,
  Pager,
  Panel,
  StatusBadge,
  Tabs,
  Toolbar,
  adminApi,
  dateTime,
  titleCase,
  useAdminAction,
  useAdminQuery,
  useConfirm,
  type Page,
} from '@/components/admin/admin-ui';
import { Spinner } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';

interface Person {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
}
interface ReportRow {
  id: number;
  type: string;
  reason: string;
  details: string;
  status: string;
  review_notes: string | null;
  reporter: Person | null;
  reported_user: Person | null;
  reported_listing: { id: number; title: string; status: string; seller_id: number } | null;
  created_at: string;
}

export default function AdminReports() {
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const confirm = useConfirm();
  const { data, isLoading, error } = useAdminQuery<Page<ReportRow>>('/admin/reports/', {
    status,
    page,
  });

  const close = useAdminAction(
    ({ id, status, notes }: { id: number; status: string; notes: string }) =>
      adminApi.patch(`/admin/reports/${id}/`, { status, notes }),
    (v) =>
      v.status === 'RESOLVED'
        ? 'Report resolved'
        : v.status === 'DISMISSED'
          ? 'Report dismissed'
          : 'Marked under review'
  );
  const removeListing = useAdminAction(
    ({ id, reason }: { id: number; reason: string }) =>
      adminApi.post(`/admin/listings/${id}/moderate/`, { action: 'remove', reason }),
    'Listing removed'
  );
  const suspendUser = useAdminAction(
    ({ id, reason }: { id: number; reason: string }) =>
      adminApi.patch(`/admin/users/${id}/`, { is_active: false, reason }),
    'Account suspended'
  );

  const resolveWith =
    (r: ReportRow, extra?: (reason: string) => Promise<unknown>) => async (reason: string) => {
      if (extra) await extra(reason);
      await close.mutateAsync({ id: r.id, status: 'RESOLVED', notes: reason });
    };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Things users flagged. Act on the listing or the person, then resolve or dismiss."
      />
      <Toolbar>
        <Tabs
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'OPEN', label: 'Open' },
            { value: 'RESOLVED', label: 'Resolved' },
            { value: 'DISMISSED', label: 'Dismissed' },
            { value: 'ALL', label: 'All' },
          ]}
        />
      </Toolbar>

      {error ? (
        <Panel className="p-8 text-center text-sm text-app-red">{getErrorMessage(error)}</Panel>
      ) : isLoading && !data ? (
        <Panel className="flex justify-center p-10">
          <Spinner />
        </Panel>
      ) : !data?.results.length ? (
        <Panel className="p-10 text-center text-sm text-muted">
          {status === 'OPEN' ? 'No open reports. Nice.' : 'Nothing here.'}
        </Panel>
      ) : (
        <div className="space-y-3">
          {data.results.map((r) => {
            const open = r.status === 'PENDING' || r.status === 'UNDER_REVIEW';
            return (
              <Panel key={r.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.type === 'LISTING' ? 'blue' : 'purple'}>{titleCase(r.type)}</Badge>
                  <span className="font-semibold text-ink">{titleCase(r.reason)}</span>
                  <StatusBadge status={r.status} />
                  <span className="ml-auto text-xs text-muted">
                    #{r.id} · {dateTime(r.created_at)}
                  </span>
                </div>
                {r.details && <p className="mt-2 text-sm text-text">“{r.details}”</p>}
                <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                  <Info
                    label="Reported by"
                    value={r.reporter ? `${r.reporter.name || ''} ${r.reporter.email}` : '—'}
                  />
                  {r.reported_listing && (
                    <Info
                      label="Listing"
                      value={`#${r.reported_listing.id} ${r.reported_listing.title}`}
                      badge={r.reported_listing.status}
                    />
                  )}
                  {r.reported_user && (
                    <Info
                      label="Reported user"
                      value={`${r.reported_user.name || ''} ${r.reported_user.email}`}
                      badge={r.reported_user.is_active ? undefined : 'SUSPENDED'}
                    />
                  )}
                </div>
                {r.review_notes && (
                  <p className="mt-3 rounded-xl bg-[#f8fbfb] p-3 text-xs text-muted">
                    Note: {r.review_notes}
                  </p>
                )}
                {open && (
                  <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[#f1f5f5] pt-3">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        confirm.ask({
                          title: 'Dismiss this report?',
                          message: 'Use this when nothing was wrong.',
                          confirmLabel: 'Dismiss',
                          reason: { label: 'Note for the team', min: 3 },
                          onConfirm: (notes) =>
                            close.mutateAsync({ id: r.id, status: 'DISMISSED', notes }),
                        })
                      }
                    >
                      Dismiss
                    </Button>
                    {r.reported_listing && r.reported_listing.status !== 'REMOVED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          confirm.ask({
                            title: 'Remove the listing and resolve?',
                            message: `"${r.reported_listing!.title}" will be taken down and the seller told why.`,
                            confirmLabel: 'Remove listing',
                            danger: true,
                            reason: { label: 'Reason (sent to the seller)', min: 5 },
                            onConfirm: resolveWith(r, (reason) =>
                              removeListing.mutateAsync({ id: r.reported_listing!.id, reason })
                            ),
                          })
                        }
                      >
                        Remove listing
                      </Button>
                    )}
                    {r.reported_user && r.reported_user.is_active && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          confirm.ask({
                            title: 'Suspend the user and resolve?',
                            message: `${r.reported_user!.email} will not be able to log in and their listings will be hidden.`,
                            confirmLabel: 'Suspend user',
                            danger: true,
                            reason: { label: 'Reason (shown to the user)', min: 5 },
                            onConfirm: resolveWith(r, (reason) =>
                              suspendUser.mutateAsync({ id: r.reported_user!.id, reason })
                            ),
                          })
                        }
                      >
                        Suspend user
                      </Button>
                    )}
                    <Button
                      size="sm"
                      onClick={() =>
                        confirm.ask({
                          title: 'Resolve this report?',
                          confirmLabel: 'Resolve',
                          reason: { label: 'What did you do?', min: 3 },
                          onConfirm: (notes) =>
                            close.mutateAsync({ id: r.id, status: 'RESOLVED', notes }),
                        })
                      }
                    >
                      Resolve
                    </Button>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
      <Pager page={page} setPage={setPage} data={data} />
      {confirm.dialog}
    </>
  );
}

function Info({ label, value, badge }: { label: string; value: string; badge?: string }) {
  return (
    <div className="rounded-xl bg-[#f8fbfb] p-2.5">
      <p className="text-muted">{label}</p>
      <div className="mt-0.5 flex items-center gap-1.5">
        <p className="truncate font-medium text-ink">{value}</p>
        {badge && <StatusBadge status={badge} />}
      </div>
    </div>
  );
}
