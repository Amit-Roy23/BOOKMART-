'use client';

/* eslint-disable @next/next/no-img-element -- static SVG logo */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  IoAdd,
  IoBagHandleOutline,
  IoCartOutline,
  IoNotificationsOutline,
  IoPeopleOutline,
  IoRemove,
  IoStorefrontOutline,
} from 'react-icons/io5';
import { BookCover } from '@/components/ui/primitives';
import { useNotifications } from '@/hooks/use-api';
import { MODE_HOME, type PlatformMode, setPlatformMode } from '@/lib/platform-mode';
import {
  formatINR,
  storeCover,
  useCart,
  type OrderStatus,
  type Pricing,
  type StoreProduct,
} from '@/lib/store';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';

// ── Marketplace / Store switch ──────────────────────────────

export function ModeSwitch({ mode, className }: { mode: PlatformMode; className?: string }) {
  const router = useRouter();
  const options = [
    { key: 'C2C' as const, label: 'Marketplace', icon: IoPeopleOutline },
    { key: 'B2C' as const, label: 'Bookmart Store', icon: IoStorefrontOutline },
  ];
  return (
    <div
      role="tablist"
      aria-label="Choose Marketplace or Bookmart Store"
      className={cn(
        'flex rounded-full border border-[rgba(0,128,128,0.15)] bg-white p-1 shadow-card',
        className
      )}
    >
      {options.map(({ key, label, icon: Icon }) => {
        const active = key === mode;
        return (
          <button
            key={key}
            role="tab"
            aria-selected={active}
            onClick={() => {
              setPlatformMode(key);
              if (!active) router.push(MODE_HOME[key]);
            }}
            className={cn(
              'font-heading flex h-10 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold transition',
              active ? 'bg-primary text-white shadow-float' : 'text-primary hover:bg-secondary'
            )}
          >
            <Icon size={17} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

// ── Header with cart badge ──────────────────────────────────

export function StoreHeader() {
  const { status } = useAuth();
  const authed = status === 'authenticated';
  const { data: cart } = useCart(authed);
  const { data: notifications } = useNotifications(authed);
  const unread = notifications?.filter((n) => !n.is_read).length ?? 0;
  const count = cart?.items_count ?? 0;

  return (
    <header className="sticky top-0 z-40 flex items-center justify-between border-b border-[rgba(0,128,128,0.04)] bg-app-bg/95 px-6 pb-4 pt-2 backdrop-blur">
      <Link href="/store" aria-label="Bookmart Store home" className="-ml-2.5 flex items-center">
        <img
          src="/logo.svg"
          alt="Bookmart"
          width={140}
          height={45}
          className="h-[45px] w-[140px]"
        />
        <span className="font-heading -ml-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
          Store
        </span>
      </Link>
      <div className="flex items-center gap-1">
        {authed ? (
          <>
            <Link
              href="/notifications"
              aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
              className="relative flex h-10 w-10 items-center justify-center rounded-full text-text hover:text-primary"
            >
              <IoNotificationsOutline size={22} />
              {unread > 0 && <Badge value={unread} />}
            </Link>
            <Link
              href="/store/cart"
              aria-label={`Cart${count ? `, ${count} items` : ''}`}
              className="relative flex h-10 w-10 items-center justify-center rounded-full text-text hover:text-primary"
            >
              <IoCartOutline size={24} />
              {count > 0 && <Badge value={count} />}
            </Link>
          </>
        ) : (
          status === 'anonymous' && (
            <Link
              href="/login?next=/store"
              className="font-heading rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white"
            >
              Sign In
            </Link>
          )
        )}
      </div>
    </header>
  );
}

function Badge({ value }: { value: number }) {
  return (
    <span className="font-heading absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full border-[1.5px] border-white bg-app-red px-0.5 text-[9px] font-bold leading-none text-white">
      {value > 9 ? '9+' : value}
    </span>
  );
}

// ── Products ────────────────────────────────────────────────

export function Price({ product, size = 'md' }: { product: StoreProduct; size?: 'md' | 'lg' }) {
  const discounted = product.discount_percentage > 0;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span
        className={cn('font-heading font-bold text-ink', size === 'lg' ? 'text-2xl' : 'text-base')}
      >
        {formatINR(product.price)}
      </span>
      {discounted && (
        <>
          <span className={cn('text-muted line-through', size === 'lg' ? 'text-base' : 'text-xs')}>
            {formatINR(product.mrp)}
          </span>
          <span className={cn('font-bold text-app-green', size === 'lg' ? 'text-base' : 'text-xs')}>
            {product.discount_percentage}% off
          </span>
        </>
      )}
    </div>
  );
}

export function Cover({
  src,
  title,
  className,
}: {
  src: string | null | undefined;
  title: string;
  className?: string;
}) {
  return (
    <div className={cn('overflow-hidden rounded-xl bg-white shadow-card', className)}>
      <BookCover src={storeCover(src)} alt={title} />
    </div>
  );
}

export function ProductCard({ product, className }: { product: StoreProduct; className?: string }) {
  return (
    <Link
      href={`/store/products/${product.id}`}
      className={cn(
        'group flex flex-col rounded-2xl bg-white p-2.5 shadow-card transition hover:-translate-y-0.5 hover:shadow-float',
        className
      )}
    >
      <div className="relative">
        <Cover src={product.cover_url} title={product.title} className="aspect-[2/3] shadow-none" />
        {product.discount_percentage > 0 && (
          <span className="absolute left-1.5 top-1.5 rounded-md bg-app-green px-1.5 py-0.5 text-[10px] font-bold text-white">
            {product.discount_percentage}% OFF
          </span>
        )}
        {!product.in_stock && (
          <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-center text-[11px] font-bold text-white">
            Out of stock
          </span>
        )}
      </div>
      <h3 className="mt-2 line-clamp-2 text-[13px] font-semibold leading-snug text-ink group-hover:text-primary">
        {product.title}
      </h3>
      <p className="mb-1 truncate text-xs text-muted">{product.author}</p>
      <div className="mt-auto">
        <Price product={product} />
        {product.low_stock && product.in_stock && (
          <p className="mt-0.5 text-[11px] font-semibold text-app-red">Only {product.stock} left</p>
        )}
      </div>
    </Link>
  );
}

export function ProductRow({ product, right }: { product: StoreProduct; right?: React.ReactNode }) {
  return (
    <div className="flex gap-3 rounded-2xl bg-white p-3 shadow-card">
      <Link href={`/store/products/${product.id}`} className="shrink-0">
        <Cover src={product.cover_url} title={product.title} className="h-24 w-16" />
      </Link>
      <div className="min-w-0 flex-1">
        <Link
          href={`/store/products/${product.id}`}
          className="line-clamp-2 text-sm font-semibold text-ink hover:text-primary"
        >
          {product.title}
        </Link>
        <p className="truncate text-xs text-muted">{product.author}</p>
        <div className="mt-1">
          <Price product={product} />
        </div>
        <p
          className={cn(
            'mt-0.5 text-xs font-semibold',
            product.in_stock ? 'text-app-green' : 'text-app-red'
          )}
        >
          {product.in_stock ? 'In stock' : 'Out of stock'}
        </p>
      </div>
      {right}
    </div>
  );
}

export function Shelf({
  title,
  subtitle,
  href,
  products,
}: {
  title: string;
  subtitle?: string;
  href?: string;
  products: StoreProduct[];
}) {
  if (!products.length) return null;
  return (
    <section className="mb-7">
      <div className="mb-3 flex items-end justify-between gap-3 px-6">
        <div>
          <h2 className="text-[17px] font-bold text-ink">{title}</h2>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {href && (
          <Link href={href} className="font-heading text-sm font-semibold text-primary">
            See all
          </Link>
        )}
      </div>
      <div className="scrollbar-hide flex gap-3 overflow-x-auto px-6 pb-2">
        {products.map((p) => (
          <ProductCard key={p.id} product={p} className="w-[150px] shrink-0 md:w-[170px]" />
        ))}
      </div>
    </section>
  );
}

// ── Cart & order bits ───────────────────────────────────────

export function QtyStepper({
  value,
  min = 1,
  max,
  onChange,
  busy,
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (v: number) => void;
  busy?: boolean;
}) {
  return (
    <div className="inline-flex h-9 items-center rounded-full border border-[rgba(0,128,128,0.25)] bg-white">
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={busy || value <= min}
        onClick={() => onChange(value - 1)}
        className="flex h-full w-9 items-center justify-center text-primary disabled:text-gray-heavy"
      >
        <IoRemove size={16} />
      </button>
      <span className="font-heading w-7 text-center text-sm font-bold text-ink" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={busy || value >= max}
        onClick={() => onChange(value + 1)}
        className="flex h-full w-9 items-center justify-center text-primary disabled:text-gray-heavy"
      >
        <IoAdd size={16} />
      </button>
    </div>
  );
}

export function SummaryLine({
  label,
  value,
  bold,
  className,
}: {
  label: string;
  value: string;
  bold?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex justify-between gap-4 text-sm', bold && 'text-base font-bold')}>
      <span className={bold ? 'text-ink' : 'text-muted'}>{label}</span>
      <span className={cn(bold ? 'text-ink' : 'font-semibold text-text', className)}>{value}</span>
    </div>
  );
}

export function PriceSummary({
  pricing,
  title = 'Price details',
}: {
  pricing: Pricing;
  title?: string;
}) {
  const free = parseFloat(pricing.delivery_fee) === 0;
  const savings = parseFloat(pricing.savings);
  return (
    <div className="rounded-2xl bg-white p-4 shadow-card">
      <h2 className="mb-3 text-[15px] font-bold text-ink">{title}</h2>
      <div className="space-y-2">
        <SummaryLine
          label={`Price (${pricing.items_count} ${pricing.items_count === 1 ? 'item' : 'items'})`}
          value={formatINR(pricing.mrp_total)}
        />
        {savings > 0 && (
          <SummaryLine
            label="Discount"
            value={`− ${formatINR(pricing.savings)}`}
            className="text-app-green"
          />
        )}
        <SummaryLine
          label="Delivery"
          value={free ? 'FREE' : formatINR(pricing.delivery_fee)}
          className={free ? 'text-app-green' : undefined}
        />
        <div className="my-2 border-t border-dashed border-gray-heavy" />
        <SummaryLine label="Total amount" value={formatINR(pricing.total)} bold />
      </div>
      {savings > 0 && (
        <p className="mt-3 rounded-xl bg-app-green-light px-3 py-2 text-xs font-semibold text-app-green">
          You save {formatINR(pricing.savings)} on this order
        </p>
      )}
    </div>
  );
}

const STATUS_STYLES: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'bg-app-yellow-light text-[#B7791F]',
  PAYMENT_FAILED: 'bg-app-red-light text-app-red',
  CONFIRMED: 'bg-secondary text-primary',
  PACKED: 'bg-app-blue-light text-app-blue',
  SHIPPED: 'bg-app-blue-light text-app-blue',
  OUT_FOR_DELIVERY: 'bg-app-purple-light text-app-purple',
  DELIVERED: 'bg-app-green-light text-app-green',
  CANCELLED: 'bg-gray-light text-muted',
};

export function StatusChip({ status, label }: { status: OrderStatus; label: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-bold',
        STATUS_STYLES[status]
      )}
    >
      {label}
    </span>
  );
}

/** Sticky action bar at the bottom of a page (checkout, product, order). */
export function BottomBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-30 -mx-0 mt-6 border-t border-gray-light bg-white/95 px-6 py-3 backdrop-blur md:rounded-t-2xl">
      <div className="mx-auto flex max-w-[1100px] items-center gap-3">{children}</div>
    </div>
  );
}

export function CardBox({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-2xl bg-white p-4 shadow-card', className)}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-[15px] font-bold text-ink">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Send a logged-out visitor to login and back here. */
export function useLoginRedirect() {
  const router = useRouter();
  const pathname = usePathname();
  return () => router.push(`/login?next=${encodeURIComponent(pathname)}`);
}

export const EmptyBagIcon = IoBagHandleOutline;
