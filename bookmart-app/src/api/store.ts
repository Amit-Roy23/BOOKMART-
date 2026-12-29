import { api } from "@/api/clients";

/** B2C Bookmart Store API (bookmart-web/src/server/routes/store.ts). */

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
  format: string;
  format_label?: string;
  subtitle?: string;
  edition?: string;
  publication_year?: number | null;
  listing_type?: "NEW" | "USED";
  condition?: string;
  condition_label?: string;
  defects?: { code: string; label: string }[];
  defect_description?: string;
  images?: { type: string; label: string; url: string }[];
  /** id/slug are null for Bookmart's own stock. */
  seller?: { id: number | null; name: string; slug: string | null };
  dispatch_label?: string | null;
  min_order_qty?: number;
  price: string;
  /** Null for used books (they show original_price instead). */
  mrp: string | null;
  original_price?: string | null;
  discount_percentage: number;
  stock: number;
  in_stock: boolean;
  low_stock: boolean;
  sold_count: number;
  rating: number | null;
  in_cart_quantity: number;
  delivery_days: number;
  related?: StoreProduct[];
  other_offers?: StoreProduct[];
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

export interface StoreAuthor {
  id: number;
  name: string;
  image_url: string | null;
  bio: string;
  books_in_store: number;
}

export interface StoreHome {
  /** Older servers don't send this. */
  authors?: StoreAuthor[];
  banners: { id: string; title: string; subtitle: string; action: "products" | "deals" | "request" }[];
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
  address_type: "HOME" | "WORK" | "OTHER";
  is_default: boolean;
}

export type AddressInput = Omit<Address, "id" | "is_default"> & { is_default?: boolean };

export type PaymentMethod = "UPI" | "CARD" | "NETBANKING" | "COD";
export type OrderStatus =
  | "PENDING_PAYMENT"
  | "PAYMENT_FAILED"
  | "CONFIRMED"
  | "PACKED"
  | "SHIPPED"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface OrderSummary {
  id: number;
  order_number: string;
  status: OrderStatus;
  status_label: string;
  items_count: number;
  preview_items: { title: string; cover_url: string | null; quantity: number }[];
  total: string;
  payment_method: PaymentMethod;
  payment_status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED";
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
  seller_id?: number | null;
  seller_name?: string;
  listing_type?: "NEW" | "USED";
  condition_label?: string;
  cancelled?: boolean;
}

/** One seller's part of an order; each ships separately. */
export interface Shipment {
  id: number;
  seller: { id: number | null; name: string; slug: string | null };
  status: string;
  status_label: string;
  product_ids: number[];
  items_count: number;
  courier: string | null;
  tracking_number: string | null;
  dispatch_by: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  cancel_reason: string | null;
  refund_amount: string | null;
}

export interface Order extends OrderSummary {
  items: OrderItem[];
  pricing: Pricing;
  address: Address;
  payment: {
    method: PaymentMethod;
    status: OrderSummary["payment_status"];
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
  shipments?: Shipment[];
  refunded_amount?: string;
  timeline: { status: string; label: string; note: string; at: string }[];
}

export type PaymentResult = "SUCCESS" | "FAILED" | "PENDING";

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
  steps: { key: string; label: string; description: string; done: boolean; current: boolean; at: string | null }[];
  events: { status: string; label: string; note: string; at: string }[];
}

export interface BookRequest {
  id: number;
  title: string;
  author: string;
  isbn: string | null;
  quantity: number;
  max_price: string | null;
  preferred_format: "ANY" | "PAPERBACK" | "HARDCOVER";
  notes: string;
  status: "OPEN" | "SOURCING" | "AVAILABLE" | "CLOSED" | "CANCELLED";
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

const get = async <T>(url: string, params?: object) => (await api.get<T>(url, { params })).data;

export interface StoreConfig {
  payment_methods: PaymentMethod[];
  test_payments: boolean;
  boosts_enabled: boolean;
  cod_limit: string;
}

export const storeApi = {
  home: () => get<StoreHome>("/api/v1/store/home/"),
  config: () => get<StoreConfig>("/api/v1/store/config/"),
  products: (params: {
    search?: string;
    genre?: string;
    ordering?: string;
    page?: number;
    page_size?: number;
    in_stock?: boolean;
    max_price?: number;
  }) => get<Paginated<StoreProduct>>("/api/v1/store/products/", params),
  product: (id: number | string) => get<StoreProduct>(`/api/v1/store/products/${id}/`),

  cart: () => get<Cart>("/api/v1/store/cart/"),
  addToCart: async (productId: number, quantity = 1) =>
    (await api.post<Cart>("/api/v1/store/cart/items/", { product_id: productId, quantity })).data,
  setCartQuantity: async (productId: number, quantity: number) =>
    (await api.patch<Cart>(`/api/v1/store/cart/items/${productId}/`, { quantity })).data,
  removeFromCart: async (productId: number) => (await api.delete<Cart>(`/api/v1/store/cart/items/${productId}/`)).data,

  addresses: () => get<Address[]>("/api/v1/store/addresses/"),
  createAddress: async (input: AddressInput) => (await api.post<Address>("/api/v1/store/addresses/", input)).data,
  updateAddress: async (id: number, input: Partial<AddressInput>) =>
    (await api.patch<Address>(`/api/v1/store/addresses/${id}/`, input)).data,
  deleteAddress: async (id: number) => {
    await api.delete(`/api/v1/store/addresses/${id}/`);
  },

  createOrder: async (input: {
    address_id: number;
    payment_method: PaymentMethod;
    items?: { product_id: number; quantity: number }[];
  }) => (await api.post<Order>("/api/v1/store/orders/", input)).data,
  orders: (params: { status?: "all" | "active" | "delivered" | "cancelled"; page?: number }) =>
    get<Paginated<OrderSummary>>("/api/v1/store/orders/", params),
  order: (id: number | string) => get<Order>(`/api/v1/store/orders/${id}/`),
  pay: async (id: number | string, input: PayInput) =>
    (await api.post<{ result: PaymentResult; order: Order }>(`/api/v1/store/orders/${id}/pay/`, input)).data,
  paymentStatus: (id: number | string) =>
    get<{ result: PaymentResult; order: Order }>(`/api/v1/store/orders/${id}/payment-status/`),
  cancelOrder: async (id: number | string, reason?: string) =>
    (await api.post<Order>(`/api/v1/store/orders/${id}/cancel/`, { reason })).data,
  tracking: (id: number | string) => get<Tracking>(`/api/v1/store/orders/${id}/tracking/`),
  reorder: async (id: number | string) =>
    (await api.post<{ added: string[]; skipped: string[]; cart: Cart }>(`/api/v1/store/orders/${id}/reorder/`)).data,

  bookRequests: () => get<Paginated<BookRequest>>("/api/v1/store/book-requests/", { page_size: 50 }),
  createBookRequest: async (input: {
    title: string;
    author?: string;
    isbn?: string;
    quantity?: number;
    max_price?: number;
    preferred_format?: string;
    notes?: string;
  }) => (await api.post<BookRequest>("/api/v1/store/book-requests/", input)).data,
  cancelBookRequest: async (id: number) =>
    (await api.post<BookRequest>(`/api/v1/store/book-requests/${id}/cancel/`)).data,
};

export const STORE_KEYS = {
  home: ["store", "home"] as const,
  config: ["store", "config"] as const,
  products: (params: object) => ["store", "products", params] as const,
  product: (id: number | string) => ["store", "product", String(id)] as const,
  cart: ["store", "cart"] as const,
  addresses: ["store", "addresses"] as const,
  orders: (status: string) => ["store", "orders", status] as const,
  order: (id: number | string) => ["store", "order", String(id)] as const,
  tracking: (id: number | string) => ["store", "tracking", String(id)] as const,
  requests: ["store", "book-requests"] as const,
};
