'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { IoCheckmark, IoClose, IoTime } from 'react-icons/io5';
import { CardBox, Cover, PriceSummary, SummaryLine } from '@/components/store/store-ui';
import { Button, ErrorState, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import {
  addressLines,
  formatDateTime,
  formatDay,
  formatINR,
  invalidateStore,
  paymentOutcome,
  type PaymentResult,
  STORE_KEYS,
  storeApi,
  useOrder,
} from '@/lib/store';
import { cn } from '@/lib/utils';

const LOOK = {
  SUCCESS: { icon: IoCheckmark, ring: 'bg-app-green-light', dot: 'bg-app-green' },
  FAILED: { icon: IoClose, ring: 'bg-app-red-light', dot: 'bg-app-red' },
  PENDING: { icon: IoTime, ring: 'bg-app-yellow-light', dot: 'bg-[#D69E2E]' },
};

const METHOD_LABEL = {
  UPI: 'UPI',
  CARD: 'Card',
  NETBANKING: 'Netbanking',
  COD: 'Cash on delivery',
};

function ResultPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: order, isLoading, error, refetch } = useOrder(id);
  const [checking, setChecking] = useState(false);
  const outcome = paymentOutcome(order, (params.get('result') as PaymentResult) || 'PENDING');

  const checkStatus = async (manual: boolean) => {
    if (manual) setChecking(true);
    try {
      const res = await storeApi.paymentStatus(id);
      qc.setQueryData(STORE_KEYS.order(id), res.order);
      if (res.result !== 'PENDING') invalidateStore(qc);
    } catch {
      // Keep the current state; the next check may succeed.
    } finally {
      if (manual) setChecking(false);
    }
  };

  // Pending: ask the server every few seconds until the bank confirms either way.
  useEffect(() => {
    if (outcome !== 'PENDING') return;
    const t = setInterval(() => checkStatus(false), 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- checkStatus only uses stable values
  }, [outcome, id]);

  if (isLoading) return <PageLoader />;
  if (!order) {
    return (
      <div className="px-6 pt-10">
        <ErrorState message={getErrorMessage(error)} onRetry={() => refetch()} />
      </div>
    );
  }

  const look = LOOK[outcome];
  const Icon = look.icon;
  const cod = order.payment.method === 'COD';
  const cancelled = order.status === 'CANCELLED';

  const title =
    outcome === 'SUCCESS'
      ? 'Order placed successfully!'
      : outcome === 'PENDING'
        ? 'Payment is processing'
        : cancelled
          ? 'Order cancelled'
          : 'Payment failed';
  const message =
    outcome === 'SUCCESS'
      ? cod
        ? `Pay ${formatINR(order.total)} when your books arrive.`
        : `We received your payment of ${formatINR(order.total)}.`
      : outcome === 'PENDING'
        ? "Your bank hasn't confirmed yet. This usually takes under a minute. Don't pay again."
        : cancelled
          ? order.cancel_reason || 'This order was cancelled.'
          : `${order.payment.failure_reason || 'The payment did not go through.'} No money was taken.`;

  return (
    <div className="mx-auto max-w-2xl px-6 pt-8">
      <div className="flex flex-col items-center text-center animate-fade-in">
        <div className={cn('flex h-28 w-28 items-center justify-center rounded-full', look.ring)}>
          <div
            className={cn(
              'flex h-20 w-20 items-center justify-center rounded-full text-white shadow-float',
              look.dot,
              outcome === 'PENDING' && 'animate-pulse'
            )}
          >
            <Icon size={44} />
          </div>
        </div>
        <h1 className="mt-5 text-2xl font-bold text-ink" aria-live="polite">
          {title}
        </h1>
        <p className="mt-2 max-w-sm text-sm text-muted">{message}</p>
        <p className="mt-2 text-xs font-semibold text-text">Order {order.order_number}</p>
        {outcome === 'SUCCESS' && order.estimated_delivery && (
          <p className="mt-3 rounded-full bg-app-green-light px-4 py-1.5 text-sm font-semibold text-app-green">
            Arriving by {formatDay(order.estimated_delivery)}
          </p>
        )}
      </div>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        {outcome === 'SUCCESS' && (
          <>
            <Button
              className="flex-1"
              size="md"
              onClick={() => router.push(`/store/orders/${order.id}/track`)}
            >
              Track order
            </Button>
            <Button
              className="flex-1"
              size="md"
              variant="outline"
              onClick={() => router.push(`/store/orders/${order.id}`)}
            >
              View details
            </Button>
          </>
        )}
        {outcome === 'FAILED' && (
          <>
            {order.can_pay ? (
              <Button
                className="flex-1"
                size="md"
                onClick={() =>
                  router.push(`/store/orders/${order.id}/pay?method=${order.payment.method}`)
                }
              >
                Retry payment
              </Button>
            ) : (
              <Button className="flex-1" size="md" onClick={() => router.push('/store/cart')}>
                Go to cart
              </Button>
            )}
            <Button
              className="flex-1"
              size="md"
              variant="outline"
              onClick={() => router.push(`/store/orders/${order.id}`)}
            >
              View details
            </Button>
          </>
        )}
        {outcome === 'PENDING' && (
          <Button
            className="flex-1"
            size="md"
            variant="secondary"
            loading={checking}
            onClick={() => checkStatus(true)}
          >
            Check status now
          </Button>
        )}
      </div>
      <Link
        href="/store"
        className="font-heading mt-3 block text-center text-sm font-semibold text-primary"
      >
        Continue shopping
      </Link>

      <div className="mt-8 space-y-4">
        <CardBox title="Order summary">
          <ul className="space-y-3">
            {order.items.map((it) => (
              <li key={it.product_id} className="flex items-center gap-3">
                <Cover src={it.cover_url} title={it.title} className="h-16 w-11 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{it.title}</p>
                  <p className="text-xs text-muted">
                    {formatINR(it.unit_price)} × {it.quantity}
                  </p>
                </div>
                <span className="font-heading text-sm font-bold text-ink">
                  {formatINR(it.line_total)}
                </span>
              </li>
            ))}
          </ul>
        </CardBox>
        <PriceSummary pricing={order.pricing} />
        <CardBox title="Payment">
          <div className="space-y-2">
            <SummaryLine label="Method" value={METHOD_LABEL[order.payment.method]} />
            <SummaryLine label="Status" value={order.payment.status_label} />
            {order.payment.transaction_id && (
              <SummaryLine label="Transaction ID" value={order.payment.transaction_id} />
            )}
            {order.payment.paid_at && (
              <SummaryLine label="Paid on" value={formatDateTime(order.payment.paid_at)} />
            )}
          </div>
        </CardBox>
        <CardBox title="Delivering to">
          <p className="text-sm font-semibold text-ink">{order.address.full_name}</p>
          <p className="text-sm text-muted">{addressLines(order.address)}</p>
          <p className="text-sm text-muted">Phone: {order.address.phone}</p>
        </CardBox>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ResultPage />
    </Suspense>
  );
}
