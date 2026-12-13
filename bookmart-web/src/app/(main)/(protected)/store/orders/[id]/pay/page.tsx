'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import {
  IoAlertCircle,
  IoChevronDown,
  IoLockClosed,
  IoShieldCheckmarkOutline,
  IoTimeOutline,
} from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { CardBox } from '@/components/store/store-ui';
import { Button, Input, PageLoader } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import {
  BANKS,
  COD_LIMIT,
  fieldErrors,
  formatINR,
  invalidateStore,
  PAYMENT_OPTIONS,
  type PayInput,
  type PaymentMethod,
  STORE_KEYS,
  storeApi,
  useOrder,
} from '@/lib/store';
import { cn } from '@/lib/utils';

const UPI_HANDLES = ['okaxis', 'oksbi', 'okhdfcbank', 'ybl', 'paytm'];

function luhn(num: string): boolean {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = Number(num[num.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return num.length >= 12 && sum % 10 === 0;
}

function expiryOk(v: string): boolean {
  const m = /^(\d{2})\/(\d{2})$/.exec(v);
  if (!m) return false;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return false;
  const end = new Date(2000 + Number(m[2]), month, 1);
  return end.getTime() > Date.now();
}

function useCountdown(until?: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until) return null;
  const left = Math.max(0, new Date(until).getTime() - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}:${String(s).padStart(2, '0')}` };
}

function PaymentPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: order, isLoading } = useOrder(id);

  const initialMethod = (params.get('method') as PaymentMethod) || 'UPI';
  const [method, setMethod] = useState<PaymentMethod>(initialMethod);
  const [upi, setUpi] = useState('');
  const [card, setCard] = useState({ number: '', expiry: '', cvv: '', name: '' });
  const [bank, setBank] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [paying, setPaying] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const countdown = useCountdown(order?.payment.pay_before);

  // Nothing to pay (already paid, cancelled or COD): show the result instead.
  useEffect(() => {
    if (order && !order.can_pay && !paying) router.replace(`/store/orders/${order.id}/result`);
  }, [order, paying, router]);

  if (isLoading || !order || !order.can_pay) return <PageLoader />;

  const total = parseFloat(order.total);
  const codAllowed = total <= COD_LIMIT;
  const lastFailed = order.status === 'PAYMENT_FAILED' && order.payment.failure_reason;

  const validate = (): PayInput | null => {
    const e: Record<string, string> = {};
    let input: PayInput | null = null;
    if (method === 'UPI') {
      if (!/^[\w.-]{1,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(upi.trim()))
        e.upi_id = 'Enter a valid UPI ID, e.g. name@okaxis.';
      else input = { payment_method: 'UPI', upi_id: upi.trim() };
    } else if (method === 'CARD') {
      const num = card.number.replace(/\s/g, '');
      if (!luhn(num)) e.card_number = 'Enter a valid card number.';
      if (!expiryOk(card.expiry)) e.expiry = 'Enter a valid expiry (MM/YY).';
      if (!/^\d{3,4}$/.test(card.cvv)) e.cvv = 'Enter the 3 or 4 digit CVV.';
      if (!card.name.trim()) e.name_on_card = 'Enter the name on the card.';
      if (!Object.keys(e).length)
        input = {
          payment_method: 'CARD',
          card: { card_number: num, expiry: card.expiry, cvv: card.cvv, name_on_card: card.name },
        };
    } else if (method === 'NETBANKING') {
      if (!bank) e.bank = 'Choose your bank.';
      else input = { payment_method: 'NETBANKING', bank };
    } else {
      input = { payment_method: 'COD' };
    }
    setErrors(e);
    return input;
  };

  const pay = async () => {
    setFormError('');
    const input = validate();
    if (!input) return;
    setPaying(true);
    try {
      const res = await storeApi.pay(order.id, input);
      qc.setQueryData(STORE_KEYS.order(order.id), res.order);
      invalidateStore(qc);
      router.replace(`/store/orders/${order.id}/result?result=${res.result}`);
    } catch (err) {
      const fields = fieldErrors(err);
      setErrors(fields);
      setFormError(Object.keys(fields).length ? '' : getErrorMessage(err));
      setPaying(false);
      qc.invalidateQueries({ queryKey: STORE_KEYS.order(order.id) });
    }
  };

  return (
    <>
      <ScreenHeader title="Payment" fallback={`/store/orders/${order.id}`} />
      <div className="mx-auto max-w-xl space-y-4 px-6">
        <div className="rounded-3xl bg-gradient-to-br from-[#008080] to-[#00a3a3] p-5 text-white shadow-float">
          <p className="text-sm text-white/80">Amount to pay</p>
          <p className="font-heading text-3xl font-bold">{formatINR(order.total)}</p>
          <p className="mt-1 text-xs text-white/80">
            Order {order.order_number} · {order.items_count}{' '}
            {order.items_count === 1 ? 'item' : 'items'}
          </p>
          {countdown && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold">
              <IoTimeOutline size={14} />
              {countdown.left > 0
                ? `Complete payment in ${countdown.text}`
                : 'Payment time is over'}
            </p>
          )}
        </div>

        {lastFailed && (
          <div className="flex gap-2 rounded-2xl bg-app-red-light p-3 text-sm text-app-red">
            <IoAlertCircle size={20} className="shrink-0" />
            <div>
              <p className="font-semibold">Last payment failed: {order.payment.failure_reason}</p>
              <p className="text-xs">
                No money was taken. {order.payment.attempts_left}{' '}
                {order.payment.attempts_left === 1 ? 'attempt' : 'attempts'} left.
              </p>
            </div>
          </div>
        )}

        <div className="scrollbar-hide flex gap-2 overflow-x-auto" role="tablist">
          {PAYMENT_OPTIONS.filter((o) => o.key !== 'COD' || codAllowed).map((o) => (
            <button
              key={o.key}
              role="tab"
              aria-selected={method === o.key}
              onClick={() => {
                setMethod(o.key);
                setErrors({});
                setFormError('');
              }}
              className={cn(
                'font-heading shrink-0 rounded-full border px-4 py-2 text-xs font-semibold transition',
                method === o.key
                  ? 'border-primary bg-primary text-white'
                  : 'border-[#e5eaea] bg-white text-muted hover:border-primary hover:text-primary'
              )}
            >
              {o.key === 'CARD' ? 'Card' : o.key === 'COD' ? 'Cash on delivery' : o.title}
            </button>
          ))}
        </div>

        <CardBox>
          {method === 'UPI' && (
            <div className="space-y-3">
              <Input
                label="UPI ID"
                placeholder="yourname@okaxis"
                value={upi}
                onChange={(e) => setUpi(e.target.value)}
                error={errors.upi_id}
                autoComplete="off"
              />
              <div className="flex flex-wrap gap-1.5">
                {UPI_HANDLES.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setUpi((v) => `${v.split('@')[0] || ''}@${h}`)}
                    className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-primary"
                  >
                    @{h}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted">
                You&apos;ll get a payment request in your UPI app. Approve it to finish.
              </p>
            </div>
          )}

          {method === 'CARD' && (
            <div className="space-y-3">
              <Input
                label="Card number"
                inputMode="numeric"
                autoComplete="cc-number"
                placeholder="1234 5678 9012 3456"
                value={card.number}
                onChange={(e) =>
                  setCard((c) => ({
                    ...c,
                    number: e.target.value
                      .replace(/\D/g, '')
                      .slice(0, 19)
                      .replace(/(\d{4})(?=\d)/g, '$1 '),
                  }))
                }
                error={errors.card_number}
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Expiry"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="MM/YY"
                  value={card.expiry}
                  onChange={(e) => {
                    const d = e.target.value.replace(/\D/g, '').slice(0, 4);
                    setCard((c) => ({
                      ...c,
                      expiry: d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d,
                    }));
                  }}
                  error={errors.expiry}
                />
                <Input
                  label="CVV"
                  type="password"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder="•••"
                  value={card.cvv}
                  onChange={(e) =>
                    setCard((c) => ({ ...c, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) }))
                  }
                  error={errors.cvv}
                />
              </div>
              <Input
                label="Name on card"
                autoComplete="cc-name"
                value={card.name}
                onChange={(e) => setCard((c) => ({ ...c, name: e.target.value }))}
                error={errors.name_on_card}
              />
            </div>
          )}

          {method === 'NETBANKING' && (
            <div>
              <div className="grid grid-cols-2 gap-2">
                {BANKS.map((b) => (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setBank(b.key)}
                    aria-pressed={bank === b.key}
                    className={cn(
                      'rounded-2xl border p-3 text-left text-sm font-semibold transition',
                      bank === b.key
                        ? 'border-primary bg-secondary text-primary'
                        : 'border-gray-light text-text hover:border-primary/40'
                    )}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
              {errors.bank && <p className="mt-2 text-xs text-app-red">{errors.bank}</p>}
            </div>
          )}

          {method === 'COD' && (
            <p className="text-sm text-text">
              Pay {formatINR(order.total)} in cash or UPI when your books arrive. Your order is
              confirmed right away.
            </p>
          )}
        </CardBox>

        {formError && (
          <p className="rounded-xl bg-app-red-light px-3 py-2 text-sm font-semibold text-app-red">
            {formError}
          </p>
        )}

        <Button className="w-full" loading={paying} onClick={pay}>
          <IoLockClosed size={16} />
          {method === 'COD' ? 'Confirm cash on delivery' : `Pay ${formatINR(order.total)}`}
        </Button>
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted">
          <IoShieldCheckmarkOutline size={14} /> Secure payment. Card details are never stored.
        </p>

        <div className="rounded-2xl border border-dashed border-gray-heavy bg-white">
          <button
            onClick={() => setShowGuide((v) => !v)}
            aria-expanded={showGuide}
            className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-text"
          >
            Test mode: how to try each result
            <IoChevronDown className={cn('transition', showGuide && 'rotate-180')} />
          </button>
          {showGuide && (
            <ul className="space-y-1 px-4 pb-4 text-xs text-muted">
              <li>✅ Success: any UPI ID (e.g. name@okaxis), card 4111 1111 1111 1111, any bank</li>
              <li>❌ Failure: UPI failure@bookmart, or card 4000 0000 0000 0002</li>
              <li>
                ⏳ Pending: UPI pending@bookmart, card 4000 0000 0000 0077, or &quot;Other
                bank&quot; (confirms in ~20 s)
              </li>
              <li>Use any future expiry and any 3-digit CVV.</li>
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <PaymentPage />
    </Suspense>
  );
}
