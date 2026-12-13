'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import {
  IoAdd,
  IoBusinessOutline,
  IoCardOutline,
  IoCartOutline,
  IoCashOutline,
  IoLocationOutline,
  IoPhonePortraitOutline,
} from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { AddressFormModal } from '@/components/store/address-form';
import { CardBox, Cover, PriceSummary } from '@/components/store/store-ui';
import { Button, EmptyState, ErrorState, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import {
  type Address,
  addressLines,
  COD_LIMIT,
  computePricing,
  formatDay,
  formatINR,
  invalidateStore,
  MAX_QTY,
  PAYMENT_OPTIONS,
  type PaymentMethod,
  type Pricing,
  storeApi,
  useAddresses,
  useCart,
  useStoreProduct,
} from '@/lib/store';
import { cn } from '@/lib/utils';
import { useToast } from '@/providers/toast-provider';

const METHOD_ICONS: Record<PaymentMethod, React.ComponentType<{ size?: number }>> = {
  UPI: IoPhonePortraitOutline,
  CARD: IoCardOutline,
  NETBANKING: IoBusinessOutline,
  COD: IoCashOutline,
};

interface Line {
  id: number;
  title: string;
  author: string;
  cover: string | null;
  price: number;
  quantity: number;
}

function CheckoutPage() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();

  // "Buy now" orders one book directly and leaves the cart untouched.
  const buyId = params.get('buy');
  const buyQty = Math.min(MAX_QTY, Math.max(1, parseInt(params.get('qty') ?? '1') || 1));
  const buyNow = useStoreProduct(buyId ?? undefined);
  const cart = useCart(!buyId);
  const addresses = useAddresses();

  const [chosenAddress, setChosenAddress] = useState<number | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [editing, setEditing] = useState<Address | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [now] = useState(() => Date.now());

  const list = addresses.data ?? [];
  const addressId =
    chosenAddress && list.some((a) => a.id === chosenAddress)
      ? chosenAddress
      : (list.find((a) => a.is_default) ?? list[0])?.id;

  const { lines, pricing, problem } = useMemo((): {
    lines: Line[];
    pricing: Pricing | null;
    problem: string | null;
  } => {
    if (buyId) {
      const p = buyNow.data;
      if (!p) return { lines: [], pricing: null, problem: null };
      const quantity = Math.min(buyQty, p.stock);
      return {
        lines: [
          {
            id: p.id,
            title: p.title,
            author: p.author,
            cover: p.cover_url,
            price: parseFloat(p.price),
            quantity,
          },
        ],
        pricing: computePricing([{ price: parseFloat(p.price), mrp: parseFloat(p.mrp), quantity }]),
        problem: !p.in_stock ? 'This book just went out of stock.' : null,
      };
    }
    const c = cart.data;
    if (!c) return { lines: [], pricing: null, problem: null };
    return {
      lines: c.items.map((l) => ({
        id: l.product.id,
        title: l.product.title,
        author: l.product.author,
        cover: l.product.cover_url,
        price: parseFloat(l.product.price),
        quantity: l.quantity,
      })),
      pricing: c,
      problem: c.has_issues ? 'Some items in your cart need attention.' : null,
    };
  }, [buyId, buyNow.data, buyQty, cart.data]);

  const loading = (buyId ? buyNow.isLoading : cart.isLoading) || addresses.isLoading;
  const loadError = buyId ? buyNow.error : cart.error;
  const total = pricing ? parseFloat(pricing.total) : 0;
  const codBlocked = total > COD_LIMIT;
  const payMethod = method === 'COD' && codBlocked ? 'UPI' : method;
  const delivery = new Date(now + 5 * 86400000).toISOString();

  const placeOrder = async () => {
    if (!addressId) return toast.error('Add a delivery address first.');
    setPlacing(true);
    try {
      const order = await storeApi.createOrder({
        address_id: addressId,
        payment_method: payMethod,
        items: buyId ? lines.map((l) => ({ product_id: l.id, quantity: l.quantity })) : undefined,
      });
      invalidateStore(qc);
      router.replace(
        payMethod === 'COD'
          ? `/store/orders/${order.id}/result`
          : `/store/orders/${order.id}/pay?method=${payMethod}`
      );
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not place the order. Please try again.'));
      setPlacing(false);
    }
  };

  if (loading) return <PageLoader />;
  if (loadError) {
    return (
      <>
        <ScreenHeader title="Checkout" fallback="/store/cart" />
        <div className="px-6">
          <ErrorState message={getErrorMessage(loadError)} />
        </div>
      </>
    );
  }
  if (!lines.length || !pricing) {
    return (
      <>
        <ScreenHeader title="Checkout" fallback="/store/cart" />
        <EmptyState
          icon={IoCartOutline}
          title="Nothing to check out"
          description="Your cart is empty."
          action={
            <Link href="/store">
              <Button size="md">Continue shopping</Button>
            </Link>
          }
        />
      </>
    );
  }

  return (
    <>
      <ScreenHeader title="Checkout" fallback="/store/cart" />
      <div className="px-6">
        <ol className="mb-5 flex items-center justify-center gap-2 text-xs font-semibold">
          {['Cart', 'Address & payment', 'Done'].map((s, i) => (
            <li key={s} className="flex items-center gap-2">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full',
                  i <= 1 ? 'bg-primary text-white' : 'bg-secondary text-muted'
                )}
              >
                {i + 1}
              </span>
              <span className={i <= 1 ? 'text-ink' : 'text-muted'}>{s}</span>
              {i < 2 && <span className="h-px w-6 bg-gray-heavy" />}
            </li>
          ))}
        </ol>

        <div className="grid gap-5 md:grid-cols-[1fr_340px] md:items-start">
          <div className="space-y-4">
            <CardBox
              title="Delivery address"
              action={
                <button
                  onClick={() => {
                    setEditing(null);
                    setFormOpen(true);
                  }}
                  className="font-heading flex items-center gap-1 text-sm font-semibold text-primary"
                >
                  <IoAdd size={16} /> Add new
                </button>
              }
            >
              {list.length === 0 ? (
                <button
                  onClick={() => setFormOpen(true)}
                  className="flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-primary/40 py-8 text-sm font-semibold text-primary hover:bg-secondary"
                >
                  <IoLocationOutline size={26} />
                  Add a delivery address
                </button>
              ) : (
                <div className="space-y-2" role="radiogroup" aria-label="Delivery address">
                  {list.map((a) => (
                    <label
                      key={a.id}
                      className={cn(
                        'flex cursor-pointer gap-3 rounded-2xl border p-3 transition',
                        a.id === addressId
                          ? 'border-primary bg-secondary'
                          : 'border-gray-light hover:border-primary/40'
                      )}
                    >
                      <input
                        type="radio"
                        name="address"
                        checked={a.id === addressId}
                        onChange={() => setChosenAddress(a.id)}
                        className="mt-1 h-4 w-4 accent-primary"
                      />
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{a.full_name}</span>
                          <span className="rounded bg-white px-1.5 text-[10px] font-bold text-muted">
                            {a.address_type}
                          </span>
                          {a.is_default && (
                            <span className="text-[10px] font-bold text-primary">DEFAULT</span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-muted">{addressLines(a)}</span>
                        <span className="block text-muted">Phone: {a.phone}</span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setEditing(a);
                          setFormOpen(true);
                        }}
                        className="self-start text-xs font-semibold text-primary"
                      >
                        Edit
                      </button>
                    </label>
                  ))}
                </div>
              )}
            </CardBox>

            <CardBox title={`Order summary (${pricing.items_count})`}>
              <p className="mb-3 text-xs font-semibold text-app-green">
                Estimated delivery by {formatDay(delivery)}
              </p>
              <ul className="space-y-3">
                {lines.map((l) => (
                  <li key={l.id} className="flex items-center gap-3">
                    <Cover src={l.cover} title={l.title} className="h-16 w-11 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{l.title}</p>
                      <p className="truncate text-xs text-muted">
                        {l.author} · Qty {l.quantity}
                      </p>
                    </div>
                    <span className="font-heading text-sm font-bold text-ink">
                      {formatINR(l.price * l.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
            </CardBox>

            <CardBox title="Payment method">
              <div className="space-y-2" role="radiogroup" aria-label="Payment method">
                {PAYMENT_OPTIONS.map((o) => {
                  const Icon = METHOD_ICONS[o.key];
                  const disabled = o.key === 'COD' && codBlocked;
                  return (
                    <label
                      key={o.key}
                      className={cn(
                        'flex items-center gap-3 rounded-2xl border p-3 transition',
                        disabled
                          ? 'cursor-not-allowed opacity-50'
                          : 'cursor-pointer hover:border-primary/40',
                        payMethod === o.key ? 'border-primary bg-secondary' : 'border-gray-light'
                      )}
                    >
                      <input
                        type="radio"
                        name="method"
                        disabled={disabled}
                        checked={payMethod === o.key}
                        onChange={() => setMethod(o.key)}
                        className="h-4 w-4 accent-primary"
                      />
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-primary shadow-card">
                        <Icon size={18} />
                      </span>
                      <span className="flex-1">
                        <span className="block text-sm font-semibold text-ink">{o.title}</span>
                        <span className="block text-xs text-muted">
                          {disabled
                            ? `Not available for orders above ${formatINR(COD_LIMIT)}`
                            : o.subtitle}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </CardBox>
          </div>

          <div className="space-y-3 md:sticky md:top-24">
            <PriceSummary pricing={pricing} />
            {problem && (
              <p className="rounded-xl bg-app-red-light px-3 py-2 text-xs font-semibold text-app-red">
                {problem}{' '}
                {!buyId && (
                  <Link href="/store/cart" className="underline">
                    Review cart
                  </Link>
                )}
              </p>
            )}
            <Button
              className="w-full"
              loading={placing}
              disabled={!addressId || !!problem}
              onClick={placeOrder}
            >
              {payMethod === 'COD' ? 'Place order' : 'Continue to pay'} · {formatINR(total)}
            </Button>
            <p className="text-center text-xs text-muted">
              By placing the order you agree to Bookmart&apos;s{' '}
              <Link href="/terms" className="underline">
                terms
              </Link>
              .
            </p>
          </div>
        </div>
      </div>

      <AddressFormModal
        open={formOpen}
        initial={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(a) => {
          setFormOpen(false);
          setChosenAddress(a.id);
          toast.success('Address saved');
        }}
      />
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <CheckoutPage />
    </Suspense>
  );
}
