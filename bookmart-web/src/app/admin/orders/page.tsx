'use client';

import { useState } from 'react';
import { Button, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import {
  DataTable,
  PageHeader,
  Pager,
  StatusBadge,
  Tabs,
  Thumb,
  Toolbar,
  adminApi,
  dateTime,
  inr,
  useAdminAction,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';

interface Order {
  id: number;
  order_number: string;
  status: string;
  status_label: string;
  items_count: number;
  total: string;
  payment_method: string;
  payment_status_label: string;
  created_at: string;
  items: {
    product_id: number;
    title: string;
    author: string;
    cover_url: string | null;
    quantity: number;
    line_total: string;
    seller_name: string;
    condition_label: string;
  }[];
  pricing: Record<string, string>;
  address: {
    full_name: string;
    phone: string;
    line1?: string;
    line2?: string;
    landmark?: string;
    city: string;
    state: string;
    pincode: string;
  };
  courier: string | null;
  tracking_number: string | null;
  timeline: { status: string; label: string; note: string; at: string }[];
}

const STEPS = ['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STEP_LABEL: Record<string, string> = {
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
};

function OrderModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const at = STEPS.indexOf(order.status);
  const next = at >= 0 ? STEPS.slice(at + 1) : [];
  const [status, setStatus] = useState(next[0] ?? '');
  const [courier, setCourier] = useState(order.courier ?? '');
  const [tracking, setTracking] = useState(order.tracking_number ?? '');
  const [note, setNote] = useState('');
  const advance = useAdminAction(
    () =>
      adminApi.patch(`/store/admin/orders/${order.id}/status/`, {
        status,
        courier: courier.trim() || undefined,
        tracking_number: tracking.trim() || undefined,
        note: note.trim() || undefined,
      }),
    () => `Order marked ${STEP_LABEL[status]?.toLowerCase()}`
  );
  const a = order.address;
  return (
    <Modal open onClose={onClose} title={`Order ${order.order_number}`} className="sm:max-w-xl">
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} label={order.status_label} />
          <span className="text-muted">
            {order.payment_method} · {order.payment_status_label} · {dateTime(order.created_at)}
          </span>
        </div>

        <div className="divide-y divide-[#f1f5f5] rounded-2xl border border-[#eef2f2]">
          {order.items.map((i) => (
            <div key={i.product_id} className="flex items-center gap-3 p-3">
              <Thumb src={i.cover_url} alt={i.title} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">{i.title}</p>
                <p className="text-xs text-muted">
                  {i.author} · {i.condition_label} · from {i.seller_name}
                </p>
              </div>
              <div className="text-right">
                <p className="font-semibold text-ink">{inr(i.line_total)}</p>
                <p className="text-xs text-muted">× {i.quantity}</p>
              </div>
            </div>
          ))}
          <div className="flex justify-between p-3 font-bold text-ink">
            <span>Total</span>
            <span>{inr(order.total)}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-[#f8fbfb] p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Deliver to</p>
          <p className="mt-1 font-semibold text-ink">
            {a.full_name} · {a.phone}
          </p>
          <p className="text-text">
            {[a.line1, a.line2, a.landmark, a.city, a.state, a.pincode].filter(Boolean).join(', ')}
          </p>
          {(order.courier || order.tracking_number) && (
            <p className="mt-2 text-xs text-muted">
              {order.courier} {order.tracking_number && `· Tracking ${order.tracking_number}`}
            </p>
          )}
        </div>

        {order.timeline.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Timeline</p>
            <ol className="space-y-1.5">
              {order.timeline.map((t, i) => (
                <li key={i} className="flex gap-2 text-xs">
                  <span className="w-28 shrink-0 text-muted">{dateTime(t.at)}</span>
                  <span className="font-medium text-ink">{t.label}</span>
                  {t.note && <span className="text-muted">— {t.note}</span>}
                </li>
              ))}
            </ol>
          </div>
        )}

        {next.length > 0 ? (
          <form
            className="space-y-3 border-t border-[#eef2f2] pt-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await advance.mutateAsync(undefined);
              onClose();
            }}
          >
            <p className="font-semibold text-ink">Move order forward</p>
            <Select label="New status" value={status} onChange={(e) => setStatus(e.target.value)}>
              {next.map((s) => (
                <option key={s} value={s}>
                  {STEP_LABEL[s]}
                </option>
              ))}
            </Select>
            {status !== 'PACKED' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Courier"
                  value={courier}
                  onChange={(e) => setCourier(e.target.value)}
                  placeholder="e.g. Delhivery"
                />
                <Input
                  label="Tracking number"
                  value={tracking}
                  onChange={(e) => setTracking(e.target.value)}
                />
              </div>
            )}
            <Textarea
              label="Note for the buyer (optional)"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex justify-end">
              <Button size="md" type="submit" loading={advance.isPending}>
                Update order
              </Button>
            </div>
          </form>
        ) : (
          <p className="border-t border-[#eef2f2] pt-4 text-xs text-muted">
            {order.status === 'DELIVERED'
              ? 'This order is delivered.'
              : 'Nothing to do: this order is not paid or was cancelled.'}
          </p>
        )}
      </div>
    </Modal>
  );
}

export default function AdminOrders() {
  const [status, setStatus] = useState('CONFIRMED');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Order | null>(null);
  const { data, isLoading, error } = useAdminQuery<Page<Order>>('/store/admin/orders/', {
    status,
    page,
  });
  return (
    <>
      <PageHeader title="Store orders" subtitle="Pack, ship and deliver Bookmart Store orders." />
      <Toolbar>
        <Tabs
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'CONFIRMED', label: 'To pack' },
            { value: 'PACKED', label: 'To ship' },
            { value: 'SHIPPED', label: 'Shipped' },
            { value: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
            { value: 'DELIVERED', label: 'Delivered' },
            { value: 'CANCELLED', label: 'Cancelled' },
            { value: '', label: 'All' },
          ]}
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No orders here."
        onRowClick={setOpen}
        columns={[
          {
            key: 'order',
            label: 'Order',
            render: (o) => (
              <div>
                <p className="font-semibold text-ink">{o.order_number}</p>
                <p className="text-xs text-muted">{dateTime(o.created_at)}</p>
              </div>
            ),
          },
          {
            key: 'buyer',
            label: 'Customer',
            render: (o) => (
              <div>
                <p className="text-ink">{o.address?.full_name}</p>
                <p className="text-xs text-muted">{o.address?.city}</p>
              </div>
            ),
          },
          {
            key: 'items',
            label: 'Items',
            render: (o) => (
              <p className="line-clamp-1 max-w-[220px]">
                {o.items_count} · {o.items.map((i) => i.title).join(', ')}
              </p>
            ),
          },
          {
            key: 'total',
            label: 'Total',
            render: (o) => <span className="font-semibold text-ink">{inr(o.total)}</span>,
          },
          {
            key: 'pay',
            label: 'Payment',
            render: (o) => <span className="text-xs">{o.payment_method}</span>,
          },
          {
            key: 'status',
            label: 'Status',
            render: (o) => <StatusBadge status={o.status} label={o.status_label} />,
          },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} />
      {open && <OrderModal order={open} onClose={() => setOpen(null)} />}
    </>
  );
}
