'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { IoCheckmarkCircle, IoPaperPlane, IoSparklesOutline } from 'react-icons/io5';
import { ScreenHeader } from '@/components/app/screen-header';
import { CardBox, ProductRow, QtyStepper } from '@/components/store/store-ui';
import { Button, Chip, Input, Skeleton, Textarea } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { type BookRequest, fieldErrors, formatINR, STORE_KEYS, storeApi } from '@/lib/store';
import { cn, formatDate } from '@/lib/utils';
import { useToast } from '@/providers/toast-provider';

const FORMATS = [
  { key: 'ANY', label: 'Any' },
  { key: 'PAPERBACK', label: 'Paperback' },
  { key: 'HARDCOVER', label: 'Hardcover' },
];

const STATUS_STYLES: Record<BookRequest['status'], string> = {
  OPEN: 'bg-secondary text-primary',
  SOURCING: 'bg-app-blue-light text-app-blue',
  AVAILABLE: 'bg-app-green-light text-app-green',
  CLOSED: 'bg-app-red-light text-app-red',
  CANCELLED: 'bg-gray-light text-muted',
};

function RequestBookPage() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(params.get('title') ?? '');
  const [author, setAuthor] = useState(params.get('author') ?? '');
  const [isbn, setIsbn] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [budget, setBudget] = useState('');
  const [format, setFormat] = useState('ANY');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<BookRequest | null>(null);

  const requests = useQuery({ queryKey: STORE_KEYS.requests, queryFn: storeApi.bookRequests });

  const create = useMutation({
    mutationFn: () =>
      storeApi.createBookRequest({
        title: title.trim(),
        author: author.trim() || undefined,
        isbn: isbn.replace(/[\s-]/g, '') || undefined,
        quantity,
        max_price: budget ? Number(budget) : undefined,
        preferred_format: format,
        notes: notes.trim() || undefined,
      }),
    onSuccess: (req) => {
      qc.invalidateQueries({ queryKey: STORE_KEYS.requests });
      setCreated(req);
      if (!req.already_available) {
        setTitle('');
        setAuthor('');
        setIsbn('');
        setQuantity(1);
        setBudget('');
        setFormat('ANY');
        setNotes('');
      }
    },
    onError: (err) => {
      const fields = fieldErrors(err);
      setErrors(fields);
      if (!Object.keys(fields).length) toast.error(getErrorMessage(err));
    },
  });

  const cancel = useMutation({
    mutationFn: (id: number) => storeApi.cancelBookRequest(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: STORE_KEYS.requests });
      toast.success('Request cancelled');
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!title.trim()) found.title = 'Book title is required.';
    const cleanIsbn = isbn.replace(/[\s-]/g, '');
    if (cleanIsbn && !/^(\d{9}[\dXx]|\d{13})$/.test(cleanIsbn))
      found.isbn = 'ISBN must be 10 or 13 digits.';
    if (budget && !(Number(budget) > 0)) found.max_price = 'Enter a valid amount.';
    setErrors(found);
    setCreated(null);
    if (!Object.keys(found).length) create.mutate();
  };

  const list = requests.data?.results ?? [];

  return (
    <>
      <ScreenHeader title="Request a book" fallback="/store" />
      <div className="mx-auto grid max-w-5xl gap-6 px-6 md:grid-cols-2 md:items-start">
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl bg-secondary p-4">
            <IoSparklesOutline size={22} className="shrink-0 text-primary" />
            <p className="text-sm font-medium text-text">
              Tell us the book you need. We&apos;ll source a new copy and notify you as soon as
              it&apos;s in the store.
            </p>
          </div>

          {created && (
            <div
              className={cn(
                'flex items-center gap-2 rounded-2xl p-3 text-sm font-semibold text-text',
                created.already_available ? 'bg-app-green-light' : 'bg-secondary'
              )}
              role="status"
            >
              {created.already_available ? (
                <IoCheckmarkCircle size={20} className="text-app-green" />
              ) : (
                <IoPaperPlane size={18} className="text-primary" />
              )}
              {created.already_available
                ? `Good news! “${created.title}” is already in stock.`
                : `Request sent for “${created.title}”. We'll notify you when it's available.`}
            </div>
          )}
          {created?.already_available && created.product && (
            <ProductRow product={created.product} />
          )}

          <CardBox title="Book details">
            <form onSubmit={submit} className="space-y-3" noValidate>
              <Input
                label="Book title"
                required
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
                error={errors.title}
                placeholder="e.g. Godan"
              />
              <Input
                label="Author"
                value={author}
                maxLength={120}
                onChange={(e) => setAuthor(e.target.value)}
                error={errors.author}
                placeholder="e.g. Munshi Premchand"
              />
              <Input
                label="ISBN (if you know it)"
                value={isbn}
                maxLength={17}
                inputMode="numeric"
                onChange={(e) => setIsbn(e.target.value)}
                error={errors.isbn}
                placeholder="10 or 13 digits"
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="font-heading mb-1 text-sm font-semibold text-muted">Copies</p>
                  <QtyStepper value={quantity} max={10} onChange={setQuantity} />
                </div>
                <Input
                  label="Budget per copy (₹)"
                  value={budget}
                  inputMode="numeric"
                  onChange={(e) => setBudget(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  error={errors.max_price}
                  placeholder="Optional"
                />
              </div>
              <div>
                <p className="font-heading mb-1.5 text-sm font-semibold text-muted">Format</p>
                <div className="flex gap-2">
                  {FORMATS.map((f) => (
                    <Chip key={f.key} active={format === f.key} onClick={() => setFormat(f.key)}>
                      {f.label}
                    </Chip>
                  ))}
                </div>
              </div>
              <Textarea
                label="Notes"
                value={notes}
                maxLength={500}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Edition, language, anything else…"
              />
              <Button type="submit" className="w-full" loading={create.isPending}>
                Send request
              </Button>
            </form>
          </CardBox>
        </div>

        <section>
          <h2 className="mb-3 text-[17px] font-bold text-ink">My requests</h2>
          {requests.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : list.length === 0 ? (
            <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted shadow-card">
              You haven&apos;t requested any books yet.
            </p>
          ) : (
            <ul className="space-y-3">
              {list.map((r) => (
                <li key={r.id} className="space-y-2 rounded-2xl bg-white p-4 shadow-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-heading text-sm font-semibold text-ink">{r.title}</p>
                      <p className="text-xs text-muted">
                        {[
                          r.author,
                          `${r.quantity} ${r.quantity === 1 ? 'copy' : 'copies'}`,
                          r.max_price && `up to ${formatINR(r.max_price)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="text-[11px] text-muted">Requested {formatDate(r.created_at)}</p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold',
                        STATUS_STYLES[r.status]
                      )}
                    >
                      {r.status_label}
                    </span>
                  </div>
                  {r.admin_note && (
                    <p className="rounded-xl bg-app-bg p-2.5 text-xs text-text">{r.admin_note}</p>
                  )}
                  {r.status === 'AVAILABLE' && r.product && <ProductRow product={r.product} />}
                  {r.can_cancel && (
                    <button
                      disabled={cancel.isPending}
                      onClick={() => {
                        if (confirm(`Cancel your request for “${r.title}”?`)) cancel.mutate(r.id);
                      }}
                      className="font-heading text-xs font-semibold text-app-red"
                    >
                      Cancel request
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <RequestBookPage />
    </Suspense>
  );
}
