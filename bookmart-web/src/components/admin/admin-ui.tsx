'use client';

/* eslint-disable @next/next/no-img-element -- media comes from the API host */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { IoChevronBack, IoChevronForward, IoSearch } from 'react-icons/io5';
import { Button, Modal, Spinner, Textarea } from '@/components/ui/primitives';
import { api, getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useToast } from '@/providers/toast-provider';

// ── Data ───────────────────────────────────────────────────

export interface Page<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

/** GET an admin endpoint. `path` is relative to /api/v1, e.g. "/admin/users/". */
export function useAdminQuery<T>(
  path: string,
  params: Record<string, unknown> = {},
  enabled = true
) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  return useQuery({
    queryKey: ['admin', path, clean],
    queryFn: async () => (await api.get<T>(path, { params: clean })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Run a change, show a toast and refresh every admin list. */
export function useAdminAction<V, R = unknown>(
  run: (vars: V) => Promise<R>,
  success: string | ((vars: V) => string)
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: run,
    onSuccess: (_d, vars) => {
      toast.success(typeof success === 'function' ? success(vars) : success);
      qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });
}

export const adminApi = {
  get: api.get,
  post: <T = unknown,>(url: string, body?: unknown) => api.post<T>(url, body),
  patch: <T = unknown,>(url: string, body?: unknown) => api.patch<T>(url, body),
  put: <T = unknown,>(url: string, body?: unknown) => api.put<T>(url, body),
};

// ── Formatting ─────────────────────────────────────────────

export const inr = (v: string | number | null | undefined) =>
  v == null || v === ''
    ? '—'
    : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export const shortDate = (v?: string | null) =>
  v
    ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

export const dateTime = (v?: string | null) =>
  v
    ? new Date(v).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

export const titleCase = (s?: string | null) =>
  (s ?? '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());

// ── Layout pieces ──────────────────────────────────────────

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-ink md:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Panel({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('rounded-2xl border border-[#e6eeee] bg-white shadow-card', className)}>
      {children}
    </div>
  );
}

const TONES = {
  green: 'bg-app-green-light text-[#047857]',
  red: 'bg-app-red-light text-[#b91c1c]',
  yellow: 'bg-app-yellow-light text-[#92400e]',
  blue: 'bg-app-blue-light text-[#1d4ed8]',
  teal: 'bg-brand-light text-brand-dark',
  gray: 'bg-gray-100 text-gray-600',
  purple: 'bg-app-purple-light text-[#7e22ce]',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'gray', children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
        TONES[tone]
      )}
    >
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  AVAILABLE: 'green',
  ACTIVE: 'green',
  CONFIRMED: 'blue',
  PACKED: 'blue',
  SHIPPED: 'purple',
  OUT_FOR_DELIVERY: 'purple',
  DELIVERED: 'green',
  RESOLVED: 'green',
  OPEN: 'yellow',
  PENDING: 'yellow',
  UNDER_REVIEW: 'yellow',
  SOURCING: 'blue',
  PENDING_PAYMENT: 'yellow',
  SOLD: 'gray',
  CLOSED: 'gray',
  DISMISSED: 'gray',
  CANCELLED: 'red',
  PAYMENT_FAILED: 'red',
  REMOVED: 'red',
  SUSPENDED: 'red',
  OWNER: 'purple',
  ADMIN: 'teal',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'gray'}>{label ?? titleCase(status)}</Badge>;
}

export function Thumb({ src, alt }: { src?: string | null; alt: string }) {
  return src ? (
    <img src={src} alt={alt} className="h-12 w-9 shrink-0 rounded-md bg-gray-100 object-cover" />
  ) : (
    <div className="h-12 w-9 shrink-0 rounded-md bg-gray-100" />
  );
}

// ── Filters ────────────────────────────────────────────────

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <label className="flex h-10 w-full items-center gap-2 rounded-full border border-gray-heavy bg-white px-4 text-sm focus-within:border-primary sm:w-72">
      <IoSearch className="shrink-0 text-muted" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-transparent outline-none placeholder:text-muted"
      />
    </label>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count?: number | null }[];
}) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-full bg-[#eef4f4] p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            'whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
            value === o.value ? 'bg-white text-primary shadow-sm' : 'text-muted hover:text-text'
          )}
        >
          {o.label}
          {o.count != null && o.count > 0 && (
            <span className="ml-1.5 rounded-full bg-primary/10 px-1.5 text-[10px] text-primary">
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center justify-between gap-3">{children}</div>;
}

// ── Table ──────────────────────────────────────────────────

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => React.ReactNode;
  className?: string;
}

export function DataTable<T extends { id: number | string }>({
  rows,
  columns,
  loading,
  error,
  empty,
  onRowClick,
}: {
  rows?: T[];
  columns: Column<T>[];
  loading?: boolean;
  error?: unknown;
  empty: string;
  onRowClick?: (row: T) => void;
}) {
  if (error)
    return <Panel className="p-8 text-center text-sm text-app-red">{getErrorMessage(error)}</Panel>;
  if (loading && !rows)
    return (
      <Panel className="flex justify-center p-10">
        <Spinner />
      </Panel>
    );
  if (!rows?.length) return <Panel className="p-10 text-center text-sm text-muted">{empty}</Panel>;
  return (
    <Panel className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-[#eef2f2] bg-[#f8fbfb] text-[11px] uppercase tracking-wide text-muted">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={cn('px-4 py-3 font-semibold', c.className)}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  'border-b border-[#f1f5f5] last:border-0',
                  onRowClick && 'cursor-pointer hover:bg-[#f8fbfb]'
                )}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-4 py-3 align-middle', c.className)}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function Pager({
  page,
  setPage,
  data,
  size = 20,
}: {
  page: number;
  setPage: (p: number) => void;
  data?: { count: number; next: string | null; previous: string | null };
  size?: number;
}) {
  if (!data || data.count <= size) return null;
  const pages = Math.ceil(data.count / size);
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-muted">
      <span>
        {data.count.toLocaleString('en-IN')} total · page {page} of {pages}
      </span>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!data.previous}
          onClick={() => setPage(page - 1)}
        >
          <IoChevronBack /> Prev
        </Button>
        <Button size="sm" variant="outline" disabled={!data.next} onClick={() => setPage(page + 1)}>
          Next <IoChevronForward />
        </Button>
      </div>
    </div>
  );
}

// ── Confirm with an optional reason ────────────────────────

export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel: string;
  danger?: boolean;
  /** Ask for a reason; the number is its minimum length. */
  reason?: { label: string; min: number; placeholder?: string };
  onConfirm: (reason: string) => Promise<unknown> | void;
}

export function useConfirm() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setReq(null);
    setReason('');
  };
  const tooShort = !!req?.reason && reason.trim().length < req.reason.min;
  const dialog = (
    <Modal open={!!req} onClose={close} title={req?.title ?? ''}>
      {req?.message && <p className="mb-4 text-sm text-text">{req.message}</p>}
      {req?.reason && (
        <Textarea
          label={req.reason.label}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={req.reason.placeholder}
          rows={3}
          hint={req.reason.min > 0 ? `At least ${req.reason.min} characters.` : undefined}
        />
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button size="md" variant="outline" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button
          size="md"
          variant={req?.danger ? 'danger' : 'primary'}
          loading={busy}
          disabled={tooShort}
          onClick={async () => {
            if (!req) return;
            setBusy(true);
            try {
              await req.onConfirm(reason.trim());
              setReq(null);
              setReason('');
            } catch {
              // the action's own toast explains the error
            } finally {
              setBusy(false);
            }
          }}
        >
          {req?.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
  return { ask: setReq, dialog };
}
