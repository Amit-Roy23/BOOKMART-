'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  IoArrowForward,
  IoBookOutline,
  IoCarOutline,
  IoRefreshOutline,
  IoSearchOutline,
  IoShieldCheckmarkOutline,
  IoSparklesOutline,
} from 'react-icons/io5';
import { ModeSwitch, Shelf, StoreHeader } from '@/components/store/store-ui';
import { ErrorState, Skeleton } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { setPlatformMode } from '@/lib/platform-mode';
import { useStoreHome } from '@/lib/store';

const BANNER_STYLES = [
  'from-[#008080] to-[#00a3a3]',
  'from-[#0b5c73] to-[#1c8aa6]',
  'from-[#6b4ce6] to-[#9a7bff]',
];

const BANNER_LINKS: Record<string, string> = {
  products: '/store/products',
  deals: '/store/products?ordering=-discount&title=Top+deals',
  request: '/store/requests',
};

export default function StoreHomePage() {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch } = useStoreHome();
  const [query, setQuery] = useState('');

  // Visiting the store makes it the remembered side.
  useEffect(() => setPlatformMode('B2C'), []);

  return (
    <>
      <StoreHeader />
      <div className="mb-4 px-6">
        <ModeSwitch mode="B2C" className="mx-auto max-w-md" />
      </div>

      <form
        role="search"
        className="mb-5 px-6"
        onSubmit={(e) => {
          e.preventDefault();
          const q = query.trim();
          router.push(q ? `/store/products?search=${encodeURIComponent(q)}` : '/store/products');
        }}
      >
        <label className="flex h-12 items-center gap-2.5 rounded-3xl bg-white px-4 shadow-search focus-within:ring-2 focus-within:ring-primary/30">
          <IoSearchOutline size={20} className="text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search new books, authors, ISBN…"
            aria-label="Search the store"
            className="h-full w-full bg-transparent text-sm font-medium text-ink placeholder:text-muted focus:outline-none"
          />
        </label>
      </form>

      {isLoading ? (
        <div className="space-y-4 px-6">
          <Skeleton className="h-36" />
          <Skeleton className="h-16" />
          <div className="flex gap-3">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-64 w-[150px] shrink-0" />
            ))}
          </div>
        </div>
      ) : isError || !data ? (
        <div className="px-6">
          <ErrorState message={getErrorMessage(error)} onRetry={() => refetch()} />
        </div>
      ) : (
        <>
          <div className="scrollbar-hide mb-5 flex snap-x gap-3 overflow-x-auto px-6 pb-1">
            {data.banners.map((b, i) => (
              <Link
                key={b.id}
                href={BANNER_LINKS[b.action] ?? '/store/products'}
                className={`flex min-h-[140px] w-[85%] shrink-0 snap-start flex-col justify-between rounded-3xl bg-gradient-to-br p-5 text-white shadow-float md:w-[48%] ${BANNER_STYLES[i % BANNER_STYLES.length]}`}
              >
                <div>
                  <h2 className="text-lg font-bold leading-snug">{b.title}</h2>
                  <p className="mt-1 text-sm text-white/85">{b.subtitle}</p>
                </div>
                <span className="font-heading mt-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-white/20 px-3.5 py-1.5 text-xs font-semibold">
                  {b.action === 'request' ? 'Request a book' : 'Shop now'}{' '}
                  <IoArrowForward size={14} />
                </span>
              </Link>
            ))}
          </div>

          <div className="mb-6 grid grid-cols-2 gap-2 px-6 md:grid-cols-4">
            {[
              {
                icon: IoCarOutline,
                text: `Free delivery above ₹${parseInt(data.stats.free_delivery_above)}`,
              },
              { icon: IoShieldCheckmarkOutline, text: '100% original books' },
              { icon: IoRefreshOutline, text: 'Cancel before shipping' },
              { icon: IoSparklesOutline, text: `Delivered in ${data.stats.delivery_days} days` },
            ].map(({ icon: Icon, text }) => (
              <div
                key={text}
                className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2.5 text-xs font-semibold text-text shadow-card"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-primary">
                  <Icon size={16} />
                </span>
                {text}
              </div>
            ))}
          </div>

          {data.categories.length > 0 && (
            <section className="mb-7">
              <h2 className="mb-3 px-6 text-[17px] font-bold text-ink">Shop by category</h2>
              <div className="scrollbar-hide flex gap-2 overflow-x-auto px-6 pb-1">
                {data.categories.map((c) => (
                  <Link
                    key={c.id}
                    href={`/store/products?genre=${c.slug}&title=${encodeURIComponent(c.name)}`}
                    className="font-heading flex shrink-0 items-center gap-2 rounded-full border border-[#e5eaea] bg-white px-4 py-2 text-xs font-semibold text-text hover:border-primary hover:text-primary"
                  >
                    {c.name}
                    <span className="rounded-full bg-secondary px-1.5 text-[10px] text-primary">
                      {c.total_books_count}
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <Shelf
            title="Bestsellers"
            subtitle="What readers are buying"
            href="/store/products?ordering=-sold_count&title=Bestsellers"
            products={data.bestsellers}
          />
          <Shelf
            title="Top deals"
            subtitle="Biggest discounts right now"
            href="/store/products?ordering=-discount&title=Top+deals"
            products={data.deals}
          />
          <Shelf
            title="New arrivals"
            subtitle="Fresh on the shelves"
            href="/store/products?ordering=-created_at&title=New+arrivals"
            products={data.new_arrivals}
          />
          <Shelf
            title="Under ₹299"
            subtitle="Great reads on a budget"
            href="/store/products?max_price=299&ordering=price&title=Under+%E2%82%B9299"
            products={data.under_299}
          />

          {data.stats.total_products === 0 && (
            <p className="px-6 pb-6 text-center text-sm text-muted">
              The store has no books yet. Check back soon.
            </p>
          )}

          <div className="px-6">
            <Link
              href="/store/requests"
              className="flex items-center gap-4 rounded-3xl border border-dashed border-primary/40 bg-secondary p-5 hover:bg-darker-teal"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-primary shadow-card">
                <IoBookOutline size={22} />
              </span>
              <span className="flex-1">
                <span className="block font-heading text-[15px] font-bold text-ink">
                  Can&apos;t find your book?
                </span>
                <span className="block text-xs text-muted">
                  Request it and we&apos;ll notify you when it&apos;s in stock.
                </span>
              </span>
              <IoArrowForward size={20} className="text-primary" />
            </Link>
          </div>
        </>
      )}
    </>
  );
}
