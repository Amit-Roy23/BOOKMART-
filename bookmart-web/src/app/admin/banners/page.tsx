'use client';

import { useState } from 'react';
import { IoAdd, IoArrowDown, IoArrowUp, IoTrashOutline } from 'react-icons/io5';
import { Button, Input, Select, Spinner } from '@/components/ui/primitives';
import {
  PageHeader,
  Panel,
  adminApi,
  useAdminAction,
  useAdminQuery,
} from '@/components/admin/admin-ui';
import { cn } from '@/lib/utils';

interface Banner {
  id: string;
  title: string;
  subtitle: string;
  action: string;
  active: boolean;
}

const ACTION_LABEL: Record<string, string> = {
  products: 'Open all books',
  deals: 'Open deals',
  request: 'Open “Request a book”',
};

export default function AdminBanners() {
  const { data, isLoading } = useAdminQuery<{ banners: Banner[]; actions: string[] }>(
    '/admin/banners/'
  );
  const [edited, setEdited] = useState<Banner[] | null>(null);
  const rows = edited ?? data?.banners ?? null;
  const setRows = (next: Banner[] | ((r: Banner[]) => Banner[])) =>
    setEdited(typeof next === 'function' ? next(rows ?? []) : next);

  const save = useAdminAction(
    (banners: Banner[]) => adminApi.put('/admin/banners/', { banners }),
    'Banners saved. The store home shows them now.'
  );

  if (isLoading || !rows)
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );

  const patch = (i: number, p: Partial<Banner>) =>
    setRows((r) => r.map((b, j) => (j === i ? { ...b, ...p } : b)));
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const next = [...r];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });
  const dirty = JSON.stringify(rows) !== JSON.stringify(data?.banners);

  return (
    <>
      <PageHeader
        title="Store home banners"
        subtitle="The sliding banners at the top of the Bookmart Store in the app and on the website."
        action={
          <div className="flex gap-2">
            {dirty && (
              <Button size="md" variant="ghost" onClick={() => setEdited(null)}>
                Undo changes
              </Button>
            )}
            <Button
              size="md"
              disabled={!dirty}
              loading={save.isPending}
              onClick={() => save.mutate(rows, { onSuccess: () => setEdited(null) })}
            >
              Save
            </Button>
          </div>
        }
      />
      <div className="space-y-3">
        {rows.map((b, i) => (
          <Panel key={b.id} className={cn('p-4', !b.active && 'opacity-60')}>
            <div className="flex flex-col gap-4 md:flex-row">
              <div className="flex h-24 w-full shrink-0 flex-col justify-center rounded-2xl bg-gradient-to-br from-primary to-[#0b5d5d] px-5 text-white md:w-64">
                <p className="line-clamp-1 font-heading text-lg font-bold">{b.title || 'Title'}</p>
                <p className="line-clamp-2 text-xs text-white/80">{b.subtitle}</p>
              </div>
              <div className="grid flex-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Title"
                  value={b.title}
                  maxLength={60}
                  onChange={(e) => patch(i, { title: e.target.value })}
                />
                <Input
                  label="Subtitle"
                  value={b.subtitle}
                  maxLength={90}
                  onChange={(e) => patch(i, { subtitle: e.target.value })}
                />
                <Select
                  label="When tapped"
                  value={b.action}
                  onChange={(e) => patch(i, { action: e.target.value })}
                >
                  {(data?.actions ?? Object.keys(ACTION_LABEL)).map((a) => (
                    <option key={a} value={a}>
                      {ACTION_LABEL[a] ?? a}
                    </option>
                  ))}
                </Select>
                <div className="flex items-end justify-between gap-2 pb-1">
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={b.active}
                      onChange={(e) => patch(i, { active: e.target.checked })}
                      className="h-4 w-4 accent-primary"
                    />
                    Showing
                  </label>
                  <div className="flex gap-1">
                    <IconBtn label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      <IoArrowUp />
                    </IconBtn>
                    <IconBtn
                      label="Move down"
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <IoArrowDown />
                    </IconBtn>
                    <IconBtn
                      label="Delete"
                      onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
                    >
                      <IoTrashOutline className="text-app-red" />
                    </IconBtn>
                  </div>
                </div>
              </div>
            </div>
          </Panel>
        ))}
        {rows.length < 8 && (
          <button
            type="button"
            onClick={() =>
              setRows((r) => [
                ...r,
                {
                  id: `banner-${Date.now()}`,
                  title: '',
                  subtitle: '',
                  action: 'products',
                  active: true,
                },
              ])
            }
            className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-heavy p-5 text-sm font-semibold text-muted hover:border-primary hover:text-primary"
          >
            <IoAdd /> Add banner
          </button>
        )}
      </div>
    </>
  );
}

function IconBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-heavy text-ink hover:border-primary disabled:opacity-30"
    >
      {children}
    </button>
  );
}
