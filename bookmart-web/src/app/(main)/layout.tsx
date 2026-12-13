'use client';

import { usePathname } from 'next/navigation';
import { STORE_TAB_ROUTES, TAB_ROUTES, TabBar } from '@/components/app/tab-bar';
import { usePlatformMode } from '@/lib/platform-mode';
import { cn } from '@/lib/utils';

/**
 * App shell: like bookmart-app, the floating tab bar shows only on the tab screens.
 * Store pages get the store tabs; Profile shows the tabs of the side the user is on.
 */
export default function MainLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const mode = usePlatformMode();
  const store = STORE_TAB_ROUTES.includes(pathname) && (pathname !== '/profile' || mode === 'B2C');
  const showTabs = store || TAB_ROUTES.includes(pathname);
  return (
    <div className="min-h-screen bg-app-bg">
      <main className={cn('mx-auto w-full max-w-[1100px]', showTabs ? 'pb-28' : 'pb-10')}>
        {children}
      </main>
      {showTabs && <TabBar store={store} />}
    </div>
  );
}
