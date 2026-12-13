'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { IoBookOutline, IoSearchOutline } from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { ProductCard } from '@/components/store/store-ui';
import { Button, Chip, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { STORE_KEYS, storeApi, useStoreHome, type ProductQuery } from '@/lib/store';

const SORTS = [
  { key: '', label: 'Relevance' },
  { key: '-sold_count', label: 'Bestselling' },
  { key: 'price', label: 'Price: low to high' },
  { key: '-price', label: 'Price: high to low' },
  { key: '-discount', label: 'Biggest discount' },
  { key: '-created_at', label: 'Newest' },
  { key: '-rating', label: 'Top rated' },
];

function ProductsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: home } = useStoreHome();

  const search = params.get('search') ?? '';
  const genre = params.get('genre') ?? '';
  const ordering = params.get('ordering') ?? '';
  const inStock = params.get('in_stock') === 'true';
  const maxPrice = params.get('max_price');
  const title = params.get('title') ?? (search ? 'Search' : 'All books');

  const [text, setText] = useState(search);
  // Follow the URL when it changes (back/forward, chips, links).
  const [lastSearch, setLastSearch] = useState(search);
  if (search !== lastSearch) {
    setLastSearch(search);
    setText(search);
  }

  /** Change one or more filters in the URL, so the page can be shared and survives a reload. */
  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`/store/products?${next.toString()}`, { scroll: false });
  };

  // Search as the user types (debounced).
  useEffect(() => {
    if (text.trim() === search) return;
    const t = setTimeout(() => update({ search: text.trim() || null }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- update reads the latest params
  }, [text]);

  const query: ProductQuery = useMemo(
    () => ({
      search: search || undefined,
      genre: genre || undefined,
      ordering: ordering || undefined,
      in_stock: inStock || undefined,
      max_price: maxPrice ? Number(maxPrice) : undefined,
      page_size: 20,
    }),
    [search, genre, ordering, inStock, maxPrice]
  );

  const products = useInfiniteQuery({
    queryKey: STORE_KEYS.products(query),
    queryFn: ({ pageParam }) => storeApi.products({ ...query, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (last.next ? all.length + 1 : undefined),
  });
  const items = products.data?.pages.flatMap((p) => p.results) ?? [];
  const count = products.data?.pages[0]?.count ?? 0;

  return (
    <>
      <ScreenHeader title={title} fallback="/store" />
      <div className="px-6">
        <label className="mb-4 flex h-12 items-center gap-2.5 rounded-3xl bg-white px-4 shadow-search focus-within:ring-2 focus-within:ring-primary/30">
          <IoSearchOutline size={20} className="text-muted" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search new books, authors, ISBN…"
            aria-label="Search the store"
            className="h-full w-full bg-transparent text-sm font-medium text-ink placeholder:text-muted focus:outline-none"
          />
        </label>

        <div className="scrollbar-hide -mx-6 mb-3 flex gap-2 overflow-x-auto px-6 pb-1">
          <Chip active={!genre} onClick={() => update({ genre: null, title: null })}>
            All
          </Chip>
          {home?.categories.map((c) => (
            <Chip
              key={c.id}
              active={genre === c.slug}
              onClick={() =>
                update(genre === c.slug ? { genre: null } : { genre: c.slug, title: null })
              }
            >
              {c.name}
            </Chip>
          ))}
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {products.isLoading ? 'Loading…' : `${count} ${count === 1 ? 'book' : 'books'}`}
            {maxPrice && ` under ₹${maxPrice}`}
          </p>
          <div className="flex items-center gap-2">
            <Chip active={inStock} onClick={() => update({ in_stock: inStock ? null : 'true' })}>
              In stock only
            </Chip>
            <select
              value={ordering}
              onChange={(e) => update({ ordering: e.target.value || null })}
              aria-label="Sort by"
              className="font-heading h-9 rounded-full border border-[#e5eaea] bg-white px-3 text-xs font-semibold text-text focus:border-primary focus:outline-none"
            >
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {products.isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-72" />
            ))}
          </div>
        ) : products.isError ? (
          <ErrorState
            message={getErrorMessage(products.error)}
            onRetry={() => products.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={IoBookOutline}
            title={search ? `No results for “${search}”` : 'No books here yet'}
            description="Tell us which book you need and we'll source a new copy for you."
            action={
              <Link href={`/store/requests${search ? `?title=${encodeURIComponent(search)}` : ''}`}>
                <Button size="md">Request this book</Button>
              </Link>
            }
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
              {items.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
            {products.hasNextPage && (
              <div className="mt-6 flex justify-center">
                <Button
                  variant="outline"
                  size="md"
                  loading={products.isFetchingNextPage}
                  onClick={() => products.fetchNextPage()}
                >
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ProductsPage />
    </Suspense>
  );
}
