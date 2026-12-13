'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { IoChevronForward, IoDocumentTextOutline, IoReceiptOutline } from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { Cover, StatusChip } from '@/components/store/store-ui';
import { Button, Chip, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { formatDay, formatINR, useOrders, type OrderSummary } from '@/lib/store';
import { formatDate } from '@/lib/utils';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function MyOrdersPage() {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, error, refetch, isPlaceholderData } = useOrders(filter, page);
  const pages = data ? Math.max(1, Math.ceil(data.count / 10)) : 1;

  return (
    <>
      <ScreenHeader
        title="My orders"
        back={false}
        right={
          <Link
            href="/store/requests"
            className="font-heading flex items-center gap-1 text-sm font-semibold text-primary"
          >
            <IoDocumentTextOutline size={16} /> Requests
          </Link>
        }
      />
      <div className="px-6">
        <div className="scrollbar-hide -mx-6 mb-4 flex gap-2 overflow-x-auto px-6">
          {FILTERS.map((f) => (
            <Chip
              key={f.key}
              active={filter === f.key}
              onClick={() => {
                setFilter(f.key);
                setPage(1);
              }}
            >
              {f.label}
            </Chip>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-36" />
            ))}
          </div>
        ) : isError || !data ? (
          <ErrorState message={getErrorMessage(error)} onRetry={() => refetch()} />
        ) : data.results.length === 0 ? (
          <EmptyState
            icon={IoReceiptOutline}
            title={filter === 'all' ? 'No orders yet' : `No ${filter} orders`}
            description="Books you buy from the Bookmart Store will show up here."
            action={
              <Link href="/store">
                <Button size="md">Start shopping</Button>
              </Link>
            }
          />
        ) : (
          <>
            <div className={isPlaceholderData ? 'space-y-3 opacity-60' : 'space-y-3'}>
              {data.results.map((o) => (
                <OrderCard key={o.id} order={o} />
              ))}
            </div>
            {pages > 1 && (
              <div className="mt-6 flex items-center justify-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <span className="text-sm text-muted">
                  Page {page} of {pages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!data.next}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

function OrderCard({ order }: { order: OrderSummary }) {
  const router = useRouter();
  const shown = order.preview_items.reduce((s, i) => s + i.quantity, 0);
  const extra = order.items_count - shown;
  const subtitle =
    order.status === 'DELIVERED'
      ? `Delivered on ${formatDate(order.delivered_at)}`
      : order.can_track && order.estimated_delivery
        ? `Arriving by ${formatDay(order.estimated_delivery)}`
        : order.can_pay
          ? 'Complete the payment to confirm this order'
          : `Ordered on ${formatDate(order.created_at)}`;

  return (
    <div className="rounded-2xl bg-white p-4 shadow-card">
      <Link href={`/store/orders/${order.id}`} className="block">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted">Order {order.order_number}</p>
            <p className="mt-0.5 text-sm font-semibold text-ink">{subtitle}</p>
          </div>
          <StatusChip status={order.status} label={order.status_label} />
        </div>
        <div className="mt-3 flex items-center gap-2">
          {order.preview_items.slice(0, 3).map((it, i) => (
            <Cover key={i} src={it.cover_url} title={it.title} className="h-16 w-11 shrink-0" />
          ))}
          <div className="min-w-0 flex-1 pl-1">
            <p className="truncate text-sm text-text">
              {order.preview_items.map((i) => i.title).join(', ')}
            </p>
            {extra > 0 && <p className="text-xs text-muted">+{extra} more</p>}
          </div>
          <IoChevronForward className="text-muted" />
        </div>
      </Link>
      <div className="mt-3 flex items-center justify-between border-t border-gray-light pt-3">
        <span className="font-heading text-base font-bold text-ink">{formatINR(order.total)}</span>
        {order.can_pay ? (
          <Button
            size="sm"
            onClick={() =>
              router.push(`/store/orders/${order.id}/pay?method=${order.payment_method}`)
            }
          >
            Pay now
          </Button>
        ) : order.can_track ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => router.push(`/store/orders/${order.id}/track`)}
          >
            Track
          </Button>
        ) : (
          <span className="text-xs font-semibold text-muted">{order.payment_status_label}</span>
        )}
      </div>
    </div>
  );
}
