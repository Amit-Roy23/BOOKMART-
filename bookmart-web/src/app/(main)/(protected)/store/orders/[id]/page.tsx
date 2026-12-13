'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { IoChevronForward, IoHelpCircleOutline, IoReceiptOutline } from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import {
  BottomBar,
  CardBox,
  Cover,
  PriceSummary,
  StatusChip,
  SummaryLine,
} from '@/components/store/store-ui';
import { Button, EmptyState, Modal, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import {
  addressLines,
  formatDateTime,
  formatDay,
  formatINR,
  invalidateStore,
  type OrderStatus,
  STORE_KEYS,
  storeApi,
  useOrder,
} from '@/lib/store';
import { cn } from '@/lib/utils';
import { useToast } from '@/providers/toast-provider';

const STEPS: OrderStatus[] = ['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'];

const CANCEL_REASONS = [
  'Ordered by mistake',
  'Found a better price',
  'Delivery is too slow',
  'Want to change the address',
  'Other',
];

const METHOD_LABEL = {
  UPI: 'UPI',
  CARD: 'Card',
  NETBANKING: 'Netbanking',
  COD: 'Cash on delivery',
};

export default function OrderDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: order, isLoading, error } = useOrder(id);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  const [busy, setBusy] = useState<'cancel' | 'reorder' | null>(null);

  if (isLoading) return <PageLoader />;
  if (!order) {
    return (
      <>
        <ScreenHeader title="Order details" fallback="/store/orders" />
        <EmptyState
          icon={IoReceiptOutline}
          title="Order not found"
          description={getErrorMessage(error)}
          action={
            <Link href="/store/orders">
              <Button size="md">My orders</Button>
            </Link>
          }
        />
      </>
    );
  }

  const stepIndex = STEPS.indexOf(order.status);
  const progress = stepIndex < 0 ? 0 : ((stepIndex + 1) / STEPS.length) * 100;

  const cancel = async () => {
    setBusy('cancel');
    try {
      const updated = await storeApi.cancelOrder(order.id, reason);
      qc.setQueryData(STORE_KEYS.order(order.id), updated);
      invalidateStore(qc);
      setCancelOpen(false);
      toast.success(
        updated.payment.status === 'REFUNDED'
          ? 'Order cancelled. Your refund is on its way.'
          : 'Order cancelled.'
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const reorder = async () => {
    setBusy('reorder');
    try {
      const res = await storeApi.reorder(order.id);
      qc.setQueryData(STORE_KEYS.cart, res.cart);
      if (res.added.length) {
        toast.success(
          res.skipped.length
            ? `Added ${res.added.length} to cart. ${res.skipped.length} unavailable.`
            : 'Added to your cart'
        );
        router.push('/store/cart');
      } else {
        toast.error('These books are not available right now.');
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ScreenHeader title="Order details" fallback="/store/orders" />
      <div className="mx-auto max-w-2xl space-y-4 px-6">
        <CardBox>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs text-muted">Order {order.order_number}</p>
              <p className="text-xs text-muted">Placed {formatDateTime(order.created_at)}</p>
            </div>
            <StatusChip status={order.status} label={order.status_label} />
          </div>
          {order.status === 'DELIVERED' ? (
            <p className="mt-3 text-sm font-semibold text-app-green">
              Delivered on {formatDay(order.delivered_at)}
            </p>
          ) : order.can_track && order.estimated_delivery ? (
            <p className="mt-3 text-sm font-semibold text-ink">
              Arriving by {formatDay(order.estimated_delivery)}
            </p>
          ) : order.can_pay ? (
            <p className="mt-3 text-sm font-semibold text-[#B7791F]">
              Payment pending. Pay before {formatDateTime(order.payment.pay_before)} or the order is
              cancelled.
            </p>
          ) : order.status === 'CANCELLED' && order.cancel_reason ? (
            <p className="mt-3 text-sm text-muted">Reason: {order.cancel_reason}</p>
          ) : null}
          {stepIndex >= 0 && (
            <>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
              </div>
              <Link
                href={`/store/orders/${order.id}/track`}
                className="font-heading mt-3 flex items-center justify-between text-sm font-semibold text-primary"
              >
                Track this order <IoChevronForward />
              </Link>
            </>
          )}
        </CardBox>

        <CardBox title={`Items (${order.items_count})`}>
          <ul className="space-y-3">
            {order.items.map((it) => (
              <li key={it.product_id} className="flex items-center gap-3">
                <Link href={`/store/products/${it.product_id}`}>
                  <Cover src={it.cover_url} title={it.title} className="h-20 w-14 shrink-0" />
                </Link>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/store/products/${it.product_id}`}
                    className="line-clamp-2 text-sm font-semibold text-ink hover:text-primary"
                  >
                    {it.title}
                  </Link>
                  <p className="truncate text-xs text-muted">{it.author}</p>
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
            <SummaryLine
              label="Status"
              value={order.payment.status_label}
              className={cn(
                order.payment.status === 'SUCCESS' && 'text-app-green',
                order.payment.status === 'FAILED' && 'text-app-red'
              )}
            />
            {order.payment.transaction_id && (
              <SummaryLine label="Transaction ID" value={order.payment.transaction_id} />
            )}
            {order.payment.paid_at && (
              <SummaryLine label="Paid on" value={formatDateTime(order.payment.paid_at)} />
            )}
            {order.payment.refunded_at && (
              <SummaryLine label="Refunded on" value={formatDateTime(order.payment.refunded_at)} />
            )}
            {order.payment.failure_reason && order.payment.status === 'FAILED' && (
              <p className="text-xs text-app-red">{order.payment.failure_reason}</p>
            )}
          </div>
        </CardBox>

        <CardBox title="Delivery address">
          <p className="text-sm font-semibold text-ink">{order.address.full_name}</p>
          <p className="text-sm text-muted">{addressLines(order.address)}</p>
          <p className="text-sm text-muted">Phone: {order.address.phone}</p>
        </CardBox>

        {order.timeline.length > 0 && (
          <CardBox title="Activity">
            <ol className="relative ml-2 space-y-4 border-l-2 border-secondary pl-5">
              {[...order.timeline].reverse().map((t, i) => (
                <li key={`${t.status}-${t.at}-${i}`} className="relative">
                  <span
                    className={cn(
                      'absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-white',
                      i === 0 ? 'bg-primary' : 'bg-gray-heavy'
                    )}
                  />
                  <p className="text-sm font-semibold text-ink">{t.label}</p>
                  {t.note && <p className="text-xs text-muted">{t.note}</p>}
                  <p className="text-[11px] text-muted">{formatDateTime(t.at)}</p>
                </li>
              ))}
            </ol>
          </CardBox>
        )}

        <Link
          href="/help"
          className="flex items-center gap-3 rounded-2xl bg-white p-4 text-sm font-semibold text-text shadow-card hover:text-primary"
        >
          <IoHelpCircleOutline size={20} className="text-primary" />
          Need help with this order?
          <IoChevronForward className="ml-auto text-muted" />
        </Link>
      </div>

      {(order.can_cancel ||
        order.can_pay ||
        order.can_track ||
        order.status === 'DELIVERED' ||
        order.status === 'CANCELLED') && (
        <BottomBar>
          {order.can_cancel && (
            <Button
              variant="outline"
              size="md"
              className="flex-1"
              onClick={() => setCancelOpen(true)}
            >
              Cancel order
            </Button>
          )}
          {order.can_pay ? (
            <Button
              size="md"
              className="flex-1"
              onClick={() =>
                router.push(`/store/orders/${order.id}/pay?method=${order.payment.method}`)
              }
            >
              {order.status === 'PAYMENT_FAILED' ? 'Retry payment' : 'Pay now'}
            </Button>
          ) : order.status === 'DELIVERED' || order.status === 'CANCELLED' ? (
            <Button size="md" className="flex-1" loading={busy === 'reorder'} onClick={reorder}>
              Buy again
            </Button>
          ) : (
            order.can_track && (
              <Button
                size="md"
                className="flex-1"
                onClick={() => router.push(`/store/orders/${order.id}/track`)}
              >
                Track order
              </Button>
            )
          )}
        </BottomBar>
      )}

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this order?">
        <p className="mb-3 text-sm text-muted">
          {order.payment.status === 'SUCCESS'
            ? `You'll get a full refund of ${formatINR(order.total)} to your original payment method.`
            : 'You have not been charged for this order.'}
        </p>
        <div className="space-y-2" role="radiogroup" aria-label="Reason">
          {CANCEL_REASONS.map((r) => (
            <label
              key={r}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm',
                reason === r ? 'border-primary bg-secondary' : 'border-gray-light'
              )}
            >
              <input
                type="radio"
                name="reason"
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-primary"
              />
              {r}
            </label>
          ))}
        </div>
        <div className="mt-5 flex gap-3">
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onClick={() => setCancelOpen(false)}
          >
            Keep order
          </Button>
          <Button
            variant="danger"
            size="md"
            className="flex-1"
            loading={busy === 'cancel'}
            onClick={cancel}
          >
            Cancel order
          </Button>
        </div>
      </Modal>
    </>
  );
}
