'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  IoBookOutline,
  IoCarOutline,
  IoCartOutline,
  IoCheckmarkCircle,
  IoNotificationsOutline,
  IoShieldCheckmarkOutline,
} from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import {
  BottomBar,
  Cover,
  Price,
  QtyStepper,
  Shelf,
  useLoginRedirect,
} from '@/components/store/store-ui';
import { Button, EmptyState, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import {
  formatDay,
  MAX_QTY,
  storeApi,
  useCart,
  useCartMutation,
  useStoreProduct,
} from '@/lib/store';
import { useAuth } from '@/providers/auth-provider';
import { useToast } from '@/providers/toast-provider';

export default function StoreProductPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const login = useLoginRedirect();
  const { status } = useAuth();
  const authed = status === 'authenticated';
  const { data: product, isLoading, error } = useStoreProduct(id);
  const { data: cart } = useCart(authed);
  const [qty, setQty] = useState(1);
  const [now] = useState(() => Date.now());
  const add = useCartMutation((v: { id: number; qty: number }) => storeApi.addToCart(v.id, v.qty));

  if (isLoading) return <PageLoader />;
  if (!product) {
    return (
      <>
        <ScreenHeader title="Book" fallback="/store" />
        <EmptyState
          icon={IoBookOutline}
          title="Book not found"
          description={error ? getErrorMessage(error) : 'It may have been removed from the store.'}
          action={
            <Link href="/store">
              <Button size="md">Back to store</Button>
            </Link>
          }
        />
      </>
    );
  }

  const inCart = cart?.items.find((l) => l.product.id === product.id)?.quantity ?? 0;
  const maxQty = Math.max(1, Math.min(MAX_QTY, product.stock) - inCart);
  const canAdd = product.in_stock && inCart < Math.min(MAX_QTY, product.stock);
  const delivery = new Date(now + product.delivery_days * 86400000).toISOString();

  const addToCart = async (thenCheckout: boolean) => {
    if (!authed) return login();
    if (thenCheckout) {
      router.push(`/store/checkout?buy=${product.id}&qty=${qty}`);
      return;
    }
    try {
      await add.mutateAsync({ id: product.id, qty });
      toast.success(`Added ${qty} ${qty === 1 ? 'copy' : 'copies'} to your cart`);
      setQty(1);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const details = [
    ['Format', product.format === 'HARDCOVER' ? 'Hardcover' : 'Paperback'],
    ['Publisher', product.publisher],
    ['Language', product.language],
    ['Pages', product.pages ? String(product.pages) : ''],
    ['ISBN-13', product.isbn_13 ?? ''],
  ].filter(([, v]) => v);

  return (
    <>
      <ScreenHeader
        title=""
        fallback="/store"
        right={
          <Link href="/store/cart" aria-label="Cart" className="text-text hover:text-primary">
            <IoCartOutline size={24} />
          </Link>
        }
      />
      <div className="grid gap-6 px-6 md:grid-cols-[300px_1fr] md:gap-10">
        <div className="mx-auto w-48 md:w-full">
          <Cover src={product.cover_url} title={product.title} className="aspect-[2/3]" />
        </div>

        <div className="min-w-0">
          {product.genres.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {product.genres.slice(0, 3).map((g) => (
                <Link
                  key={g.id}
                  href={`/store/products?genre=${g.slug}&title=${encodeURIComponent(g.name)}`}
                  className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-primary"
                >
                  {g.name}
                </Link>
              ))}
            </div>
          )}
          <h1 className="text-2xl font-bold leading-tight text-ink">{product.title}</h1>
          <p className="mt-1 text-sm text-muted">by {product.author || 'Unknown author'}</p>

          <div className="mt-4">
            <Price product={product} size="lg" />
            <p className="mt-0.5 text-xs text-muted">Inclusive of all taxes</p>
          </div>

          <p
            className={
              product.in_stock
                ? product.low_stock
                  ? 'mt-3 text-sm font-semibold text-app-red'
                  : 'mt-3 text-sm font-semibold text-app-green'
                : 'mt-3 text-sm font-semibold text-app-red'
            }
          >
            {!product.in_stock
              ? 'Out of stock'
              : product.low_stock
                ? `Hurry, only ${product.stock} left`
                : 'In stock'}
          </p>
          {inCart > 0 && (
            <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-primary">
              <IoCheckmarkCircle size={14} /> {inCart} in your cart
            </p>
          )}

          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-card">
              <IoCarOutline size={22} className="text-primary" />
              <div className="text-xs">
                <p className="font-semibold text-ink">Delivery by {formatDay(delivery)}</p>
                <p className="text-muted">Free above ₹499</p>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-card">
              <IoShieldCheckmarkOutline size={22} className="text-primary" />
              <div className="text-xs">
                <p className="font-semibold text-ink">Brand new &amp; original</p>
                <p className="text-muted">Sold by Bookmart</p>
              </div>
            </div>
          </div>

          {product.description && (
            <section className="mt-6">
              <h2 className="mb-2 text-[15px] font-bold text-ink">About this book</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-text">
                {product.description}
              </p>
            </section>
          )}

          {details.length > 0 && (
            <section className="mt-6">
              <h2 className="mb-2 text-[15px] font-bold text-ink">Details</h2>
              <dl className="divide-y divide-gray-light rounded-2xl bg-white px-4 shadow-card">
                {details.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 py-2.5 text-sm">
                    <dt className="text-muted">{k}</dt>
                    <dd className="text-right font-semibold text-text">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      </div>

      {product.related && product.related.length > 0 && (
        <div className="mt-8">
          <Shelf title="You may also like" products={product.related} />
        </div>
      )}

      <BottomBar>
        {product.in_stock ? (
          <>
            {canAdd && <QtyStepper value={qty} max={maxQty} onChange={setQty} />}
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              disabled={!canAdd}
              loading={add.isPending}
              onClick={() => addToCart(false)}
            >
              {canAdd ? 'Add to cart' : 'Max in cart'}
            </Button>
            <Button size="md" className="flex-1" onClick={() => addToCart(true)}>
              Buy now
            </Button>
          </>
        ) : (
          <Link
            href={`/store/requests?title=${encodeURIComponent(product.title)}&author=${encodeURIComponent(product.author)}`}
            className="flex-1"
          >
            <Button size="md" className="w-full">
              <IoNotificationsOutline size={18} /> Notify me when available
            </Button>
          </Link>
        )}
      </BottomBar>
    </>
  );
}
