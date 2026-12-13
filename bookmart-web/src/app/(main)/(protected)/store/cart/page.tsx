'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IoCarOutline, IoCartOutline, IoTrashOutline, IoWarningOutline } from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { PriceSummary, ProductRow, QtyStepper } from '@/components/store/store-ui';
import { Button, EmptyState, ErrorState, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { formatINR, MAX_QTY, storeApi, useCart, useCartMutation } from '@/lib/store';
import { useToast } from '@/providers/toast-provider';

export default function StoreCartPage() {
  const router = useRouter();
  const toast = useToast();
  const { data: cart, isLoading, isError, error, refetch } = useCart();
  const setQty = useCartMutation((v: { id: number; qty: number }) =>
    storeApi.setCartQuantity(v.id, v.qty)
  );
  const remove = useCartMutation((id: number) => storeApi.removeFromCart(id));
  const busy = setQty.isPending || remove.isPending;

  const run = (p: Promise<unknown>) => p.catch((err) => toast.error(getErrorMessage(err)));

  if (isLoading) return <PageLoader />;

  return (
    <>
      <ScreenHeader title="My cart" back={false} />
      <div className="px-6">
        {isError || !cart ? (
          <ErrorState message={getErrorMessage(error)} onRetry={() => refetch()} />
        ) : cart.items.length === 0 ? (
          <EmptyState
            icon={IoCartOutline}
            title="Your cart is empty"
            description="Add new books from the Bookmart Store and they'll show up here."
            action={
              <Link href="/store">
                <Button size="md">Start shopping</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-5 md:grid-cols-[1fr_340px] md:items-start">
            <div className="space-y-3">
              <FreeDeliveryBar
                remaining={parseFloat(cart.amount_to_free_delivery)}
                above={parseFloat(cart.free_delivery_above)}
                subtotal={parseFloat(cart.subtotal)}
              />
              {cart.items.map((line) => (
                <div key={line.product.id}>
                  <ProductRow
                    product={line.product}
                    right={
                      <div className="flex shrink-0 flex-col items-end justify-between gap-2">
                        <button
                          aria-label={`Remove ${line.product.title}`}
                          disabled={busy}
                          onClick={() => {
                            if (confirm(`Remove “${line.product.title}” from your cart?`))
                              run(remove.mutateAsync(line.product.id));
                          }}
                          className="text-muted hover:text-app-red"
                        >
                          <IoTrashOutline size={18} />
                        </button>
                        <span className="font-heading text-sm font-bold text-ink">
                          {formatINR(line.line_total)}
                        </span>
                        <QtyStepper
                          value={line.quantity}
                          max={Math.max(1, Math.min(MAX_QTY, line.product.stock || line.quantity))}
                          busy={busy}
                          onChange={(qty) => run(setQty.mutateAsync({ id: line.product.id, qty }))}
                        />
                      </div>
                    }
                  />
                  {line.issue && (
                    <div className="mt-1 flex items-center justify-between gap-3 rounded-xl bg-app-red-light px-3 py-2 text-xs font-semibold text-app-red">
                      <span className="flex items-center gap-1.5">
                        <IoWarningOutline size={15} /> {line.issue}
                      </span>
                      {line.available_quantity > 0 ? (
                        <button
                          className="underline"
                          disabled={busy}
                          onClick={() =>
                            run(
                              setQty.mutateAsync({
                                id: line.product.id,
                                qty: line.available_quantity,
                              })
                            )
                          }
                        >
                          Set to {line.available_quantity}
                        </button>
                      ) : (
                        <button
                          className="underline"
                          disabled={busy}
                          onClick={() => run(remove.mutateAsync(line.product.id))}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-3 md:sticky md:top-24">
              <PriceSummary pricing={cart} />
              <Button
                className="w-full"
                disabled={!cart.can_checkout}
                onClick={() => router.push('/store/checkout')}
              >
                Checkout · {formatINR(cart.total)}
              </Button>
              {cart.has_issues && (
                <p className="text-center text-xs font-semibold text-app-red">
                  Fix the items marked above to continue.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function FreeDeliveryBar({
  remaining,
  above,
  subtotal,
}: {
  remaining: number;
  above: number;
  subtotal: number;
}) {
  const pct = Math.min(100, (subtotal / above) * 100);
  return (
    <div className="rounded-2xl bg-white p-4 shadow-card">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink">
        <IoCarOutline size={18} className="text-primary" />
        {remaining > 0 ? (
          <>
            Add {formatINR(remaining)} more for{' '}
            <span className="text-app-green">FREE delivery</span>
          </>
        ) : (
          <span className="text-app-green">Yay! Your order gets FREE delivery</span>
        )}
      </p>
      <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
