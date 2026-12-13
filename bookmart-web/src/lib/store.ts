'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** B2C Bookmart Store: types, API hooks and helpers (API in src/server/routes/store.ts). */

export interface StoreProduct {
  id: number;
  book_id: number;
  title: string;
  author: string;
  authors: string[];
  cover_url: string | null;
  description: string;
  publisher: string;
  isbn_13: string | null;
  language: string;
  pages: number | null;
  genres: { id: number; name: string; slug: string }[];
  format: 'PAPERBACK' | 'HARDCOVER';
  price: string;
  mrp: string;
  discount_percentage: number;
  stock: number;
  in_stock: boolean;
  low_stock: boolean;
  sold_count: number;
  rating: number | null;
  in_cart_quantity: number;
  delivery_days: number;
  related?: StoreProduct[];
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface StoreCategory {
  id: number;
  name: string;
  slug: string;
  subtitle: string;
  icon: string;
  total_books_count: number;
}

export interface StoreHome {
  banners: {
    id: string;
    title: string;
    subtitle: string;
    action: 'products' | 'deals' | 'request';
  }[];
  categories: StoreCategory[];
  bestsellers: StoreProduct[];
  new_arrivals: StoreProduct[];
  deals: StoreProduct[];
  under_299: StoreProduct[];
  stats: { total_products: number; free_delivery_above: string; delivery_days: number };
  cart_count: number;
}

export interface Pricing {
  items_count: number;
  mrp_total: string;
  subtotal: string;
  savings: string;
  delivery_fee: string;
  total: string;
  amount_to_free_delivery: string;
  free_delivery_above: string;
}

export interface CartLine {
  product: StoreProduct;
  quantity: number;
  line_total: string;
  available_quantity: number;
  issue: string | null;
}

export interface Cart extends Pricing {
  items: CartLine[];
  has_issues: boolean;
  can_checkout: boolean;
}

export interface Address {
  id: number;
  full_name: string;
  phone: string;
  line1: string;
  line2: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  address_type: 'HOME' | 'WORK' | 'OTHER';
  is_default: boolean;
}

export type AddressInput = Omit<Address, 'id' | 'is_default'> & { is_default?: boolean };

export type PaymentMethod = 'UPI' | 'CARD' | 'NETBANKING' | 'COD';
export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAYMENT_FAILED'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderSummary {
  id: number;
  order_number: string;
  status: OrderStatus;
  status_label: string;
  items_count: number;
  preview_items: { title: string; cover_url: string | null; quantity: number }[];
  total: string;
  payment_method: PaymentMethod;
  payment_status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED';
  payment_status_label: string;
  can_pay: boolean;
  can_cancel: boolean;
  can_track: boolean;
  estimated_delivery: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  product_id: number;
  book_id: number;
  title: string;
  author: string;
  cover_url: string | null;
  format: string;
  unit_price: string;
  mrp: string;
  quantity: number;
  line_total: string;
}

export interface Order extends OrderSummary {
  items: OrderItem[];
  pricing: Pricing;
  address: Address;
  payment: {
    method: PaymentMethod;
    status: OrderSummary['payment_status'];
    status_label: string;
    paid_at: string | null;
    refunded_at: string | null;
    transaction_id: string | null;
    failure_reason: string | null;
    attempts: number;
    attempts_left: number;
    pay_before: string | null;
  };
  cancel_reason: string | null;
  courier: string | null;
  tracking_number: string | null;
  timeline: { status: string; label: string; note: string; at: string }[];
}

export type PaymentResult = 'SUCCESS' | 'FAILED' | 'PENDING';

export interface Tracking {
  id: number;
  order_number: string;
  status: OrderStatus;
  status_label: string;
  is_cancelled: boolean;
  cancel_reason: string | null;
  courier: string | null;
  tracking_number: string | null;
  estimated_delivery: string | null;
  delivered_at: string | null;
  address: Address;
  items_count: number;
  steps: {
    key: string;
    label: string;
    description: string;
    done: boolean;
    current: boolean;
    at: string | null;
  }[];
  events: { status: string; label: string; note: string; at: string }[];
}

export interface BookRequest {
  id: number;
  title: string;
  author: string;
  isbn: string | null;
  quantity: number;
  max_price: string | null;
  preferred_format: 'ANY' | 'PAPERBACK' | 'HARDCOVER';
  notes: string;
  status: 'OPEN' | 'SOURCING' | 'AVAILABLE' | 'CLOSED' | 'CANCELLED';
  status_label: string;
  admin_note: string;
  product: StoreProduct | null;
  can_cancel: boolean;
  created_at: string;
  already_available?: boolean;
}

export interface PayInput {
  payment_method: PaymentMethod;
  upi_id?: string;
  card?: { card_number: string; expiry: string; cvv: string; name_on_card: string };
  bank?: string;
}

// ── Shop rules (mirror the server; the server is the source of truth) ──

export const FREE_DELIVERY_ABOVE = 499;
export const DELIVERY_FEE = 40;
export const COD_LIMIT = 5000;
export const MAX_QTY = 10;

export const PAYMENT_OPTIONS: { key: PaymentMethod; title: string; subtitle: string }[] = [
  { key: 'UPI', title: 'UPI', subtitle: 'Google Pay, PhonePe, Paytm & more' },
  { key: 'CARD', title: 'Credit / Debit card', subtitle: 'Visa, Mastercard, RuPay' },
  { key: 'NETBANKING', title: 'Netbanking', subtitle: 'All major banks' },
  { key: 'COD', title: 'Cash on delivery', subtitle: 'Pay when it arrives (up to ₹5,000)' },
];

export const BANKS = [
  { key: 'SBI', label: 'State Bank of India' },
  { key: 'HDFC', label: 'HDFC Bank' },
  { key: 'ICICI', label: 'ICICI Bank' },
  { key: 'AXIS', label: 'Axis Bank' },
  { key: 'KOTAK', label: 'Kotak Mahindra Bank' },
  { key: 'PNB', label: 'Punjab National Bank' },
  { key: 'BOB', label: 'Bank of Baroda' },
  { key: 'OTHER', label: 'Other bank' },
];

/** Price details for a buy-now order, computed like the server does. */
export function computePricing(lines: { price: number; mrp: number; quantity: number }[]): Pricing {
  const subtotal = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const mrpTotal = lines.reduce((s, l) => s + l.mrp * l.quantity, 0);
  const delivery = subtotal === 0 || subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
  const money = (n: number) => n.toFixed(2);
  return {
    items_count: lines.reduce((s, l) => s + l.quantity, 0),
    mrp_total: money(mrpTotal),
    subtotal: money(subtotal),
    savings: money(Math.max(0, mrpTotal - subtotal)),
    delivery_fee: money(delivery),
    total: money(subtotal + delivery),
    amount_to_free_delivery: money(
      subtotal > 0 && subtotal < FREE_DELIVERY_ABOVE ? FREE_DELIVERY_ABOVE - subtotal : 0
    ),
    free_delivery_above: money(FREE_DELIVERY_ABOVE),
  };
}

/** What the order result page should show for an order. */
export function paymentOutcome(order: Order | undefined, fallback: PaymentResult): PaymentResult {
  if (!order) return fallback;
  if (order.status === 'PAYMENT_FAILED' || order.status === 'CANCELLED') return 'FAILED';
  if (order.status === 'PENDING_PAYMENT') {
    return order.payment.status === 'PENDING' && order.payment.attempts > 0 ? 'PENDING' : 'FAILED';
  }
  return 'SUCCESS';
}

/** "₹1,299" (drops .00), "₹99.50". */
export function formatINR(value: number | string | null | undefined): string {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? '0'));
  if (!Number.isFinite(n)) return '₹0';
  const paise = Math.round(n * 100) % 100 !== 0;
  return `₹${n.toLocaleString('en-IN', {
    minimumFractionDigits: paise ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${d
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
    .toLowerCase()}`;
}

export function formatDay(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** OpenLibrary returns a blank 1×1 image for unknown covers unless asked not to. */
export function storeCover(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.includes('covers.openlibrary.org') && !url.includes('default=false')) {
    return `${url}${url.includes('?') ? '&' : '?'}default=false`;
  }
  return url;
}

/** Field errors from an API response: { phone: 'Enter a valid…' }. */
export function fieldErrors(err: unknown): Record<string, string> {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  const out: Record<string, string> = {};
  if (!data || typeof data !== 'object') return out;
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (key === 'detail' || key === 'problems') continue;
    if (Array.isArray(value) && typeof value[0] === 'string') out[key] = value[0];
    else if (typeof value === 'string') out[key] = value;
  }
  return out;
}

export function addressLines(a: Address): string {
  return [a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`]
    .filter(Boolean)
    .join(', ');
}

// ── API ─────────────────────────────────────────────────────

const get = async <T>(url: string, params?: object) => (await api.get<T>(url, { params })).data;

export type ProductQuery = {
  search?: string;
  genre?: string;
  ordering?: string;
  in_stock?: boolean;
  max_price?: number;
  page?: number;
  page_size?: number;
};

export const storeApi = {
  home: () => get<StoreHome>('/store/home/'),
  products: (params: ProductQuery) => get<Paginated<StoreProduct>>('/store/products/', params),
  product: (id: number | string) => get<StoreProduct>(`/store/products/${id}/`),
  cart: () => get<Cart>('/store/cart/'),
  addToCart: async (productId: number, quantity = 1) =>
    (await api.post<Cart>('/store/cart/items/', { product_id: productId, quantity })).data,
  setCartQuantity: async (productId: number, quantity: number) =>
    (await api.patch<Cart>(`/store/cart/items/${productId}/`, { quantity })).data,
  removeFromCart: async (productId: number) =>
    (await api.delete<Cart>(`/store/cart/items/${productId}/`)).data,
  addresses: () => get<Address[]>('/store/addresses/'),
  createAddress: async (input: AddressInput) =>
    (await api.post<Address>('/store/addresses/', input)).data,
  updateAddress: async (id: number, input: Partial<AddressInput>) =>
    (await api.patch<Address>(`/store/addresses/${id}/`, input)).data,
  deleteAddress: async (id: number) => {
    await api.delete(`/store/addresses/${id}/`);
  },
  createOrder: async (input: {
    address_id: number;
    payment_method: PaymentMethod;
    items?: { product_id: number; quantity: number }[];
  }) => (await api.post<Order>('/store/orders/', input)).data,
  orders: (params: { status?: string; page?: number; page_size?: number }) =>
    get<Paginated<OrderSummary>>('/store/orders/', params),
  order: (id: number | string) => get<Order>(`/store/orders/${id}/`),
  pay: async (id: number | string, input: PayInput) =>
    (await api.post<{ result: PaymentResult; order: Order }>(`/store/orders/${id}/pay/`, input))
      .data,
  paymentStatus: (id: number | string) =>
    get<{ result: PaymentResult; order: Order }>(`/store/orders/${id}/payment-status/`),
  cancelOrder: async (id: number | string, reason?: string) =>
    (await api.post<Order>(`/store/orders/${id}/cancel/`, { reason })).data,
  tracking: (id: number | string) => get<Tracking>(`/store/orders/${id}/tracking/`),
  reorder: async (id: number | string) =>
    (
      await api.post<{ added: string[]; skipped: string[]; cart: Cart }>(
        `/store/orders/${id}/reorder/`
      )
    ).data,
  bookRequests: () => get<Paginated<BookRequest>>('/store/book-requests/', { page_size: 50 }),
  createBookRequest: async (input: Record<string, unknown>) =>
    (await api.post<BookRequest>('/store/book-requests/', input)).data,
  cancelBookRequest: async (id: number) =>
    (await api.post<BookRequest>(`/store/book-requests/${id}/cancel/`)).data,
};

export const STORE_KEYS = {
  home: ['store', 'home'] as const,
  products: (params: object) => ['store', 'products', params] as const,
  product: (id: number | string) => ['store', 'product', String(id)] as const,
  cart: ['store', 'cart'] as const,
  addresses: ['store', 'addresses'] as const,
  orders: (status: string, page: number) => ['store', 'orders', status, page] as const,
  order: (id: number | string) => ['store', 'order', String(id)] as const,
  tracking: (id: number | string) => ['store', 'tracking', String(id)] as const,
  requests: ['store', 'book-requests'] as const,
};

// ── Hooks ───────────────────────────────────────────────────

export function useStoreHome() {
  return useQuery({ queryKey: STORE_KEYS.home, queryFn: storeApi.home });
}

export function useStoreProducts(params: ProductQuery) {
  return useQuery({
    queryKey: STORE_KEYS.products(params),
    queryFn: () => storeApi.products(params),
    placeholderData: keepPreviousData,
  });
}

export function useStoreProduct(id?: string) {
  return useQuery({
    queryKey: STORE_KEYS.product(id ?? ''),
    queryFn: () => storeApi.product(id!),
    enabled: !!id,
  });
}

export function useCart(enabled = true) {
  return useQuery({ queryKey: STORE_KEYS.cart, queryFn: storeApi.cart, enabled });
}

/** Every cart change returns the new cart, so the cache is updated in place. */
export function useCartMutation<V>(fn: (v: V) => Promise<Cart>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (cart) => {
      qc.setQueryData(STORE_KEYS.cart, cart);
      qc.invalidateQueries({ queryKey: STORE_KEYS.home });
      qc.invalidateQueries({ queryKey: ['store', 'product'] });
    },
  });
}

export function useAddresses() {
  return useQuery({ queryKey: STORE_KEYS.addresses, queryFn: storeApi.addresses });
}

export function useOrders(status: string, page: number) {
  return useQuery({
    queryKey: STORE_KEYS.orders(status, page),
    queryFn: () => storeApi.orders({ status, page, page_size: 10 }),
    placeholderData: keepPreviousData,
  });
}

export function useOrder(id?: string, refetchInterval?: number | false) {
  return useQuery({
    queryKey: STORE_KEYS.order(id ?? ''),
    queryFn: () => storeApi.order(id!),
    enabled: !!id,
    refetchInterval,
  });
}

/** Refresh everything an order change can affect. */
export function invalidateStore(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['store'] });
  qc.invalidateQueries({ queryKey: ['notifications'] });
}
