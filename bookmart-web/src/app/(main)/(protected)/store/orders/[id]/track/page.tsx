'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import {
  IoCheckmark,
  IoCloseCircle,
  IoCopyOutline,
  IoCubeOutline,
  IoLocationOutline,
} from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { CardBox } from '@/components/store/store-ui';
import { Button, ErrorState, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { addressLines, formatDateTime, formatDay, STORE_KEYS, storeApi } from '@/lib/store';
import { cn } from '@/lib/utils';

export default function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const [copied, setCopied] = useState(false);
  const {
    data: t,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: STORE_KEYS.tracking(id),
    queryFn: () => storeApi.tracking(id),
    // Keep the page live while the parcel moves.
    refetchInterval: (q) =>
      q.state.data && (q.state.data.status === 'DELIVERED' || q.state.data.is_cancelled)
        ? false
        : 30_000,
  });

  if (isLoading) return <PageLoader />;
  if (!t) {
    return (
      <>
        <ScreenHeader title="Track order" fallback={`/store/orders/${id}`} />
        <div className="px-6">
          <ErrorState message={getErrorMessage(error)} onRetry={() => refetch()} />
        </div>
      </>
    );
  }

  const copy = async () => {
    if (!t.tracking_number) return;
    try {
      await navigator.clipboard.writeText(t.tracking_number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the number is still selectable.
    }
  };

  return (
    <>
      <ScreenHeader title="Track order" fallback={`/store/orders/${id}`} />
      <div className="mx-auto max-w-2xl space-y-4 px-6">
        <div
          className={cn(
            'rounded-3xl p-5 text-white shadow-float',
            t.is_cancelled
              ? 'bg-gradient-to-br from-[#9b2c2c] to-[#e05252]'
              : t.status === 'DELIVERED'
                ? 'bg-gradient-to-br from-[#047857] to-[#10b981]'
                : 'bg-gradient-to-br from-[#008080] to-[#00a3a3]'
          )}
        >
          <p className="text-xs text-white/80">Order {t.order_number}</p>
          <h1 className="mt-1 text-2xl font-bold" aria-live="polite">
            {t.status_label}
          </h1>
          <p className="mt-1 text-sm text-white/90">
            {t.is_cancelled
              ? t.cancel_reason || 'This order was cancelled.'
              : t.status === 'DELIVERED'
                ? `Delivered on ${formatDay(t.delivered_at)}`
                : t.estimated_delivery
                  ? `Expected by ${formatDay(t.estimated_delivery)}`
                  : 'We will update you at every step.'}
          </p>
        </div>

        {(t.courier || t.tracking_number) && (
          <CardBox>
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-primary">
                <IoCubeOutline size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{t.courier ?? 'Courier'}</p>
                {t.tracking_number && (
                  <p className="select-all text-xs text-muted">
                    Tracking no.{' '}
                    <span className="font-semibold text-text">{t.tracking_number}</span>
                  </p>
                )}
              </div>
              {t.tracking_number && (
                <Button variant="outline" size="sm" onClick={copy}>
                  <IoCopyOutline size={14} /> {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
            </div>
          </CardBox>
        )}

        <CardBox title="Shipment progress">
          {t.is_cancelled ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-app-red">
              <IoCloseCircle size={20} /> Order cancelled
            </p>
          ) : (
            <ol>
              {t.steps.map((s, i) => {
                const last = i === t.steps.length - 1;
                return (
                  <li key={s.key} className="relative flex gap-4 pb-6 last:pb-0">
                    {!last && (
                      <span
                        className={cn(
                          'absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-0.5',
                          s.done && t.steps[i + 1]?.done ? 'bg-primary' : 'bg-gray-heavy'
                        )}
                      />
                    )}
                    <span
                      className={cn(
                        'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2',
                        s.done
                          ? 'border-primary bg-primary text-white'
                          : 'border-gray-heavy bg-white',
                        s.current && 'ring-4 ring-primary/20'
                      )}
                    >
                      {s.done && <IoCheckmark size={15} />}
                    </span>
                    <div className="min-w-0 pt-0.5">
                      <p
                        className={cn('text-sm font-semibold', s.done ? 'text-ink' : 'text-muted')}
                      >
                        {s.label}
                      </p>
                      <p className="text-xs text-muted">{s.description}</p>
                      {s.at && <p className="text-[11px] text-muted">{formatDateTime(s.at)}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </CardBox>

        {t.events.length > 0 && (
          <CardBox title="Updates">
            <ul className="space-y-3">
              {t.events.map((e, i) => (
                <li key={`${e.at}-${i}`} className="text-sm">
                  <p className="font-semibold text-ink">{e.label}</p>
                  {e.note && <p className="text-xs text-muted">{e.note}</p>}
                  <p className="text-[11px] text-muted">{formatDateTime(e.at)}</p>
                </li>
              ))}
            </ul>
          </CardBox>
        )}

        <CardBox title="Delivering to">
          <div className="flex gap-3">
            <IoLocationOutline size={20} className="mt-0.5 shrink-0 text-primary" />
            <div className="text-sm">
              <p className="font-semibold text-ink">{t.address.full_name}</p>
              <p className="text-muted">{addressLines(t.address)}</p>
              <p className="text-muted">Phone: {t.address.phone}</p>
            </div>
          </div>
        </CardBox>

        <Link href={`/store/orders/${id}`}>
          <Button variant="outline" size="md" className="w-full">
            View order details
          </Button>
        </Link>
      </div>
    </>
  );
}
