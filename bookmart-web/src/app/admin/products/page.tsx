'use client';

import { useState } from 'react';
import { IoAdd } from 'react-icons/io5';
import { Button, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import {
  Badge,
  DataTable,
  PageHeader,
  Pager,
  SearchBox,
  Tabs,
  Thumb,
  Toolbar,
  adminApi,
  inr,
  titleCase,
  useAdminAction,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';

interface Product {
  id: number;
  book_id: number;
  title: string;
  author: string;
  cover_url: string | null;
  price: string;
  mrp: string;
  stock: number;
  sold_count: number;
  is_active: boolean;
  format: string;
}

const FORMATS = ['PAPERBACK', 'HARDCOVER', 'SPIRAL', 'BOARD_BOOK', 'OTHER'];

function ProductForm({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const editing = !!product;
  const [f, setF] = useState({
    title: '',
    author: '',
    cover_url: '',
    description: '',
    price: product ? String(Number(product.price)) : '',
    mrp: product ? String(Number(product.mrp)) : '',
    stock: product ? String(product.stock) : '',
    format: product?.format ?? 'PAPERBACK',
    is_active: product?.is_active ?? true,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));
  const save = useAdminAction(
    () => {
      const common = {
        price: f.price,
        mrp: f.mrp || f.price,
        stock: f.stock || '0',
        format: f.format,
        is_active: f.is_active,
      };
      return editing
        ? adminApi.patch(`/store/admin/products/${product.id}/`, common)
        : adminApi.post('/store/admin/products/', {
            ...common,
            title: f.title,
            author: f.author,
            cover_url: f.cover_url || undefined,
            description: f.description || undefined,
          });
    },
    editing ? 'Product updated' : 'Product added to the store'
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? product.title : 'Add a book to the store'}
      className="sm:max-w-lg"
    >
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          await save.mutateAsync(undefined);
          onClose();
        }}
      >
        {!editing && (
          <>
            <Input label="Title" required value={f.title} onChange={set('title')} />
            <Input label="Author" required value={f.author} onChange={set('author')} />
            <Input
              label="Cover image URL (optional)"
              value={f.cover_url}
              onChange={set('cover_url')}
              placeholder="https://…"
            />
            <Textarea
              label="Description (optional)"
              rows={3}
              value={f.description}
              onChange={set('description')}
            />
          </>
        )}
        <div className="grid grid-cols-3 gap-3">
          <Input
            label="Price ₹"
            required
            type="number"
            min="1"
            step="1"
            value={f.price}
            onChange={set('price')}
          />
          <Input label="MRP ₹" type="number" min="1" step="1" value={f.mrp} onChange={set('mrp')} />
          <Input
            label="Stock"
            type="number"
            min="0"
            step="1"
            value={f.stock}
            onChange={set('stock')}
          />
        </div>
        <Select label="Format" value={f.format} onChange={set('format')}>
          {FORMATS.map((x) => (
            <option key={x} value={x}>
              {titleCase(x)}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={f.is_active}
            onChange={(e) => setF((p) => ({ ...p, is_active: e.target.checked }))}
            className="h-4 w-4 accent-primary"
          />
          Show in the store
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <Button size="md" variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button size="md" type="submit" loading={save.isPending}>
            {editing ? 'Save changes' : 'Add to store'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function AdminProducts() {
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Product | null | undefined>(undefined);
  const { data, isLoading, error } = useAdminQuery<Page<Product>>('/admin/store/products/', {
    search,
    state,
    page,
  });
  const toggle = useAdminAction(
    (p: Product) => adminApi.patch(`/store/admin/products/${p.id}/`, { is_active: !p.is_active }),
    (p) => (p.is_active ? 'Hidden from the store' : 'Showing in the store')
  );
  return (
    <>
      <PageHeader
        title="Store products"
        subtitle="Books Bookmart sells itself. Seller offers are handled in Listing reviews."
        action={
          <Button size="md" onClick={() => setForm(null)}>
            <IoAdd /> Add book
          </Button>
        }
      />
      <Toolbar>
        <Tabs
          value={state}
          onChange={(v) => {
            setState(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All' },
            { value: 'live', label: 'Live' },
            { value: 'out', label: 'Out of stock' },
            { value: 'hidden', label: 'Hidden' },
          ]}
        />
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search title"
        />
      </Toolbar>
      <DataTable
        rows={data?.results}
        loading={isLoading}
        error={error}
        empty="No products. Add your first book."
        onRowClick={setForm}
        columns={[
          {
            key: 'book',
            label: 'Book',
            render: (p) => (
              <div className="flex items-center gap-3">
                <Thumb src={p.cover_url} alt={p.title} />
                <div className="min-w-0">
                  <p className="line-clamp-1 font-semibold text-ink">{p.title}</p>
                  <p className="text-xs text-muted">
                    {p.author} · {titleCase(p.format)}
                  </p>
                </div>
              </div>
            ),
          },
          {
            key: 'price',
            label: 'Price',
            render: (p) => (
              <div>
                <p className="font-semibold text-ink">{inr(p.price)}</p>
                {Number(p.mrp) > Number(p.price) && (
                  <p className="text-xs text-muted line-through">{inr(p.mrp)}</p>
                )}
              </div>
            ),
          },
          {
            key: 'stock',
            label: 'Stock',
            render: (p) => (p.stock > 0 ? p.stock : <Badge tone="red">Out</Badge>),
          },
          { key: 'sold', label: 'Sold', render: (p) => p.sold_count },
          {
            key: 'state',
            label: 'Visible',
            render: (p) =>
              p.is_active ? <Badge tone="green">Live</Badge> : <Badge tone="gray">Hidden</Badge>,
          },
          {
            key: 'act',
            label: '',
            className: 'text-right',
            render: (p) => (
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle.mutate(p);
                }}
              >
                {p.is_active ? 'Hide' : 'Show'}
              </Button>
            ),
          },
        ]}
      />
      <Pager page={page} setPage={setPage} data={data} />
      {form !== undefined && <ProductForm product={form} onClose={() => setForm(undefined)} />}
    </>
  );
}
