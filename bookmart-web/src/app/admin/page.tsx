'use client';

import Link from 'next/link';
import type { IconType } from 'react-icons';
import {
  IoBookOutline,
  IoCartOutline,
  IoCashOutline,
  IoChevronForward,
  IoCubeOutline,
  IoFlagOutline,
  IoHelpBuoyOutline,
  IoListOutline,
  IoPeopleOutline,
  IoStorefrontOutline,
} from 'react-icons/io5';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Spinner } from '@/components/ui/primitives';
import { useAdmin } from '@/components/admin/admin-shell';
import { PageHeader, Panel, inr, useAdminQuery } from '@/components/admin/admin-ui';
import { cn } from '@/lib/utils';

interface Dashboard {
  totals: {
    users: number;
    users_new_7d: number;
    users_suspended: number;
    listings_active: number;
    listings_sold: number;
    sellers_active: number;
    store_products_live: number;
    orders: number;
    orders_today: number;
    revenue: number;
  };
  todo: {
    reports_open: number;
    reviews_open: number;
    orders_to_ship: number;
    book_requests_open: number;
  };
  series: { date: string; signups: number; orders: number; revenue: number }[];
}

const n = (v: number) => v.toLocaleString('en-IN');
const day = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function Stat({
  icon: Icon,
  label,
  value,
  note,
  href,
}: {
  icon: IconType;
  label: string;
  value: string;
  note?: string;
  href: string;
}) {
  return (
    <Link href={href}>
      <Panel className="h-full p-4 transition hover:border-primary/40">
        <div className="flex items-center gap-2 text-xs font-semibold text-muted">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-light text-primary">
            <Icon />
          </span>
          {label}
        </div>
        <p className="mt-3 text-2xl font-bold text-ink">{value}</p>
        {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
      </Panel>
    </Link>
  );
}

function Todo({
  icon: Icon,
  label,
  count,
  href,
}: {
  icon: IconType;
  label: string;
  count: number;
  href: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-3 rounded-2xl border p-4 transition',
        count
          ? 'border-app-yellow/40 bg-[#fffbeb] hover:border-app-yellow'
          : 'border-[#e6eeee] bg-white hover:border-primary/40'
      )}
    >
      <Icon className={cn('text-xl', count ? 'text-[#b45309]' : 'text-muted')} />
      <div className="flex-1">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="text-xs text-muted">{count ? `${n(count)} waiting` : 'All clear'}</p>
      </div>
      <IoChevronForward className="text-muted" />
    </Link>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Panel className="p-4">
      <p className="mb-3 text-sm font-semibold text-ink">{title}</p>
      <div className="h-56">{children}</div>
    </Panel>
  );
}

const axis = { fontSize: 11, fill: '#7a8a8f' };

export default function AdminDashboard() {
  const me = useAdmin();
  const { data, isLoading, error } = useAdminQuery<Dashboard>('/admin/dashboard/');

  if (isLoading)
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  if (error || !data)
    return (
      <Panel className="p-8 text-center text-sm text-app-red">Could not load the dashboard.</Panel>
    );

  const { totals: t, todo, series } = data;
  return (
    <>
      <PageHeader
        title={`Hello, ${(me.full_name || 'there').split(' ')[0]}`}
        subtitle="Everything happening across Bookmart: marketplace, store and sellers."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          icon={IoCashOutline}
          label="Store revenue"
          value={inr(t.revenue)}
          note={`${n(t.orders)} orders · ${n(t.orders_today)} today`}
          href="/admin/orders"
        />
        <Stat
          icon={IoPeopleOutline}
          label="Users"
          value={n(t.users)}
          note={`+${n(t.users_new_7d)} this week · ${n(t.users_suspended)} suspended`}
          href="/admin/users"
        />
        <Stat
          icon={IoListOutline}
          label="Marketplace listings"
          value={n(t.listings_active)}
          note={`${n(t.listings_sold)} sold`}
          href="/admin/listings"
        />
        <Stat
          icon={IoCubeOutline}
          label="Store"
          value={n(t.store_products_live)}
          note={`books live · ${n(t.sellers_active)} active sellers`}
          href="/admin/products"
        />
      </div>

      <h2 className="mb-3 mt-7 text-sm font-bold uppercase tracking-wide text-muted">
        Needs attention
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Todo
          icon={IoCartOutline}
          label="Orders to ship"
          count={todo.orders_to_ship}
          href="/admin/orders"
        />
        <Todo
          icon={IoFlagOutline}
          label="Open reports"
          count={todo.reports_open}
          href="/admin/reports"
        />
        <Todo
          icon={IoBookOutline}
          label="Listing reviews"
          count={todo.reviews_open}
          href="/admin/reviews"
        />
        <Todo
          icon={IoHelpBuoyOutline}
          label="Book requests"
          count={todo.book_requests_open}
          href="/admin/requests"
        />
      </div>

      <h2 className="mb-3 mt-7 text-sm font-bold uppercase tracking-wide text-muted">
        Last 14 days
      </h2>
      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Store revenue">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ left: 0, right: 8, top: 4 }}>
              <defs>
                <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#008080" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="#008080" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#eef2f2" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={day}
                tick={axis}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={axis}
                tickLine={false}
                axisLine={false}
                width={56}
                tickFormatter={(v) => inr(v)}
              />
              <Tooltip
                labelFormatter={(l) => day(String(l))}
                formatter={(v) => [inr(Number(v)), 'Revenue']}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="#008080"
                strokeWidth={2}
                fill="url(#rev)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="New users and orders">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ left: 0, right: 8, top: 4 }}>
              <CartesianGrid stroke="#eef2f2" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={day}
                tick={axis}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={axis}
                tickLine={false}
                axisLine={false}
                width={32}
                allowDecimals={false}
              />
              <Tooltip labelFormatter={(l) => day(String(l))} />
              <Bar dataKey="signups" name="New users" fill="#008080" radius={[4, 4, 0, 0]} />
              <Bar dataKey="orders" name="Orders" fill="#f5c518" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <div className="mt-7 grid gap-3 sm:grid-cols-2">
        <Link href="/admin/sellers">
          <Panel className="flex items-center gap-3 p-4 hover:border-primary/40">
            <IoStorefrontOutline className="text-xl text-primary" />
            <span className="flex-1 text-sm font-semibold text-ink">Manage store sellers</span>
            <IoChevronForward className="text-muted" />
          </Panel>
        </Link>
        <Link href="/admin/activity">
          <Panel className="flex items-center gap-3 p-4 hover:border-primary/40">
            <IoListOutline className="text-xl text-primary" />
            <span className="flex-1 text-sm font-semibold text-ink">
              See what the admin team changed
            </span>
            <IoChevronForward className="text-muted" />
          </Panel>
        </Link>
      </div>
    </>
  );
}
