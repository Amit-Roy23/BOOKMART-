'use client';

import axios from 'axios';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { IconType } from 'react-icons';
import {
  IoArrowBack,
  IoBookOutline,
  IoCartOutline,
  IoClose,
  IoCubeOutline,
  IoPersonCircleOutline,
  IoFlagOutline,
  IoGridOutline,
  IoHelpBuoyOutline,
  IoImagesOutline,
  IoListOutline,
  IoMegaphoneOutline,
  IoMenu,
  IoPeopleOutline,
  IoShieldCheckmarkOutline,
  IoStorefrontOutline,
  IoTimeOutline,
} from 'react-icons/io5';
import { Button, PageLoader } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAdminQuery } from './admin-ui';

export interface AdminMe {
  id: number;
  email: string;
  full_name: string;
  is_owner: boolean;
}

interface Todo {
  reports_open: number;
  reviews_open: number;
  orders_to_ship: number;
  book_requests_open: number;
}

const AdminContext = createContext<AdminMe | null>(null);
export const useAdmin = () => useContext(AdminContext)!;

type NavItem = { href: string; label: string; icon: IconType; badge?: keyof Todo; owner?: boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Overview', items: [{ href: '/admin', label: 'Dashboard', icon: IoGridOutline }] },
  {
    group: 'People',
    items: [
      { href: '/admin/users', label: 'Users', icon: IoPeopleOutline },
      { href: '/admin/sellers', label: 'Store sellers', icon: IoStorefrontOutline },
      { href: '/admin/team', label: 'Admin team', icon: IoShieldCheckmarkOutline },
    ],
  },
  {
    group: 'Marketplace',
    items: [
      { href: '/admin/listings', label: 'Listings', icon: IoListOutline },
      { href: '/admin/reports', label: 'Reports', icon: IoFlagOutline, badge: 'reports_open' },
    ],
  },
  {
    group: 'Bookmart Store',
    items: [
      { href: '/admin/orders', label: 'Orders', icon: IoCartOutline, badge: 'orders_to_ship' },
      { href: '/admin/products', label: 'Products', icon: IoCubeOutline },
      {
        href: '/admin/reviews',
        label: 'Listing reviews',
        icon: IoBookOutline,
        badge: 'reviews_open',
      },
      {
        href: '/admin/requests',
        label: 'Book requests',
        icon: IoHelpBuoyOutline,
        badge: 'book_requests_open',
      },
      { href: '/admin/authors', label: 'Authors', icon: IoPersonCircleOutline },
      { href: '/admin/banners', label: 'Home banners', icon: IoImagesOutline },
    ],
  },
  {
    group: 'Company',
    items: [
      { href: '/admin/announce', label: 'Announcements', icon: IoMegaphoneOutline, owner: true },
      { href: '/admin/activity', label: 'Activity log', icon: IoTimeOutline },
    ],
  },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname; // the drawer closes itself on navigation
  const setOpen = (v: boolean) => setOpenAt(v ? pathname : null);

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);

  const me = useAdminQuery<AdminMe>('/admin/me/', {}, status === 'authenticated');
  const dash = useAdminQuery<{ todo: Todo }>('/admin/dashboard/', {}, !!me.data);

  if (status !== 'authenticated' || me.isLoading) return <PageLoader />;
  if (me.error) {
    const denied = axios.isAxiosError(me.error) && me.error.response?.status === 403;
    return (
      <div className="flex min-h-screen items-center justify-center bg-app-bg p-6">
        <div className="max-w-sm rounded-3xl bg-white p-8 text-center shadow-card">
          <IoShieldCheckmarkOutline className="mx-auto mb-3 text-4xl text-primary" />
          <h1 className="text-lg font-bold text-ink">
            {denied ? 'Admins only' : 'Could not open the admin panel'}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {denied
              ? 'This account does not have admin access. Ask the company owner to add you to the admin team.'
              : 'Please check your connection and try again.'}
          </p>
          <Link href="/" className="mt-5 inline-block">
            <Button size="md" variant="outline">
              Back to Bookmart
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const todo = dash.data?.todo;
  const nav = (
    <nav className="flex flex-col gap-5 px-3 py-4">
      {NAV.map((g) => (
        <div key={g.group}>
          <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-widest text-white/40">
            {g.group}
          </p>
          {g.items
            .filter((i) => !i.owner || me.data!.is_owner)
            .map((item) => {
              const active =
                item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href);
              const count = item.badge ? todo?.[item.badge] : 0;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition',
                    active
                      ? 'bg-white text-ink'
                      : 'text-white/75 hover:bg-white/10 hover:text-white'
                  )}
                >
                  <Icon className="text-lg" />
                  <span className="flex-1">{item.label}</span>
                  {!!count && (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold',
                        active ? 'bg-primary text-white' : 'bg-app-yellow text-ink'
                      )}
                    >
                      {count}
                    </span>
                  )}
                </Link>
              );
            })}
        </div>
      ))}
    </nav>
  );

  const brand = (
    <div className="flex items-center gap-3 px-6 pb-2 pt-6">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white font-heading text-lg font-extrabold text-primary">
        B
      </div>
      <div>
        <p className="text-sm font-bold text-white">Bookmart</p>
        <p className="text-[11px] text-white/50">Company admin</p>
      </div>
    </div>
  );

  return (
    <AdminContext.Provider value={me.data!}>
      <div className="min-h-screen bg-[#f3f7f7]">
        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 overflow-y-auto bg-ink lg:block">
          {brand}
          {nav}
        </aside>

        {/* Mobile drawer */}
        {open && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-ink">
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setOpen(false)}
                className="absolute right-3 top-5 rounded-full p-2 text-white/70 hover:bg-white/10"
              >
                <IoClose className="text-xl" />
              </button>
              {brand}
              {nav}
            </aside>
          </div>
        )}

        <div className="lg:pl-64">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[#e6eeee] bg-white/90 px-4 backdrop-blur md:px-8">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Open menu"
                onClick={() => setOpen(true)}
                className="rounded-full p-2 text-ink hover:bg-gray-100 lg:hidden"
              >
                <IoMenu className="text-xl" />
              </button>
              <Link
                href="/"
                className="flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-primary"
              >
                <IoArrowBack /> Back to site
              </Link>
            </div>
            <div className="flex items-center gap-2 text-right">
              <div className="hidden sm:block">
                <p className="text-xs font-semibold text-ink">
                  {me.data!.full_name || me.data!.email}
                </p>
                <p className="text-[11px] text-muted">{me.data!.email}</p>
              </div>
              <span
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11px] font-bold',
                  me.data!.is_owner
                    ? 'bg-app-purple-light text-[#7e22ce]'
                    : 'bg-brand-light text-brand-dark'
                )}
              >
                {me.data!.is_owner ? 'Owner' : 'Admin'}
              </span>
            </div>
          </header>
          <main className="mx-auto max-w-6xl px-4 py-6 md:px-8">{children}</main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
