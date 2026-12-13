/**
 * B2C "Bookmart Store": Bookmart sells new books directly (C2C listings stay in marketplace.ts).
 *
 * Order lifecycle
 *   PENDING_PAYMENT ──pay ok──▶ CONFIRMED ─▶ PACKED ─▶ SHIPPED ─▶ OUT_FOR_DELIVERY ─▶ DELIVERED
 *        │  ▲                      │           │
 *   pay fails│retry               cancel      cancel  (stock returned, refund if paid)
 *        ▼  │
 *   PAYMENT_FAILED ──30 min without payment──▶ CANCELLED
 *
 * Stock is only taken when the order is confirmed (payment success, or at once for Cash on
 * Delivery), so failed/abandoned payments never hold books. The cart keeps its items until the
 * order is confirmed, so a failed payment can be retried without rebuilding the cart.
 */
import { env } from '../env';
import { getOrCreateAuthor, createBook } from '../books';
import { col, escapeRegex, icontains, iexact, nextId, type Doc } from '../db';
import {
  ApiError,
  badRequest,
  forbidden,
  int,
  iso,
  json,
  money,
  notFound,
  num,
  oneOf,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import { notify } from '../notify';
import { genreOut, load } from '../serialize';
import type { Route } from '../router';

// ── Settings ───────────────────────────────────────────────

const FREE_DELIVERY_ABOVE = 499;
const DELIVERY_FEE = 40;
const MAX_QTY_PER_ITEM = 10;
const MAX_CART_LINES = 30;
const PAYMENT_WINDOW_MIN = 30;
const MAX_PAYMENT_ATTEMPTS = 5;
const PENDING_RESOLVES_AFTER_SEC = 20;
const DELIVERY_DAYS = 5;
const COD_LIMIT = 5000;
/** Demo tracking: minutes after confirmation at which each step is reached. */
const DEMO_STEP_MINUTES: Record<string, number> = {
  PACKED: 2,
  SHIPPED: 10,
  OUT_FOR_DELIVERY: 30,
  DELIVERED: 60,
};

const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'COD'] as const;
const FORMATS = ['PAPERBACK', 'HARDCOVER'] as const;
const FULFILMENT_STEPS = [
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;
const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  ...FULFILMENT_STEPS,
  'CANCELLED',
] as const;
const CANCELLABLE = ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CONFIRMED', 'PACKED'];
const ACTIVE = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
];

const STATUS_LABEL: Record<string, string> = {
  PLACED: 'Order placed',
  PENDING_PAYMENT: 'Awaiting payment',
  PAYMENT_FAILED: 'Payment failed',
  CONFIRMED: 'Order confirmed',
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
const STEP_DESCRIPTION: Record<string, string> = {
  CONFIRMED: 'We have received your order and payment.',
  PACKED: 'Your books are packed and ready to ship.',
  SHIPPED: 'Your package is on its way.',
  OUT_FOR_DELIVERY: 'Our delivery partner will reach you today.',
  DELIVERED: 'Delivered. Happy reading!',
};
const BANKS = ['SBI', 'HDFC', 'ICICI', 'AXIS', 'KOTAK', 'PNB', 'BOB', 'OTHER'] as const;

const now = () => new Date();
const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ── Products ───────────────────────────────────────────────

async function productsOut(ctx: Ctx, products: Doc[], userId?: number | null): Promise<Doc[]> {
  const books = await load(
    'books',
    products.map((p) => p.book_id)
  );
  const authors = await load(
    'authors',
    [...books.values()].flatMap((b) => b.author_ids ?? [])
  );
  const genres = await load(
    'genres',
    [...books.values()].flatMap((b) => b.genre_ids ?? [])
  );
  let cartQty = new Map<number, number>();
  if (userId) {
    const cart = await (await col('carts')).findOne({ _id: userId as never });
    cartQty = new Map((cart?.items ?? []).map((i: Doc) => [i.product_id, i.quantity]));
  }
  return products.map((p) => {
    const book = books.get(p.book_id) ?? {};
    const authorNames = (book.author_ids ?? [])
      .map((id: number) => authors.get(id)?.name)
      .filter(Boolean);
    const genreList = (book.genre_ids ?? [])
      .map((id: number) => genres.get(id))
      .filter(Boolean) as Doc[];
    const discount = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    return {
      id: p._id,
      book_id: p.book_id,
      title: book.title ?? 'Untitled',
      author: authorNames.join(', '),
      authors: authorNames,
      cover_url: book.cover_url || null,
      description: book.description ?? '',
      publisher: book.publisher ?? '',
      isbn_13: book.isbn_13 ?? null,
      language: p.language || book.language || 'English',
      pages: p.pages ?? null,
      genres: genreList.map((g) => ({ id: g._id, name: g.name, slug: g.slug })),
      format: p.format,
      price: money(p.price),
      mrp: money(p.mrp),
      discount_percentage: discount,
      stock: p.stock,
      in_stock: p.is_active && p.stock > 0,
      low_stock: p.stock > 0 && p.stock <= 5,
      is_active: !!p.is_active,
      sold_count: p.sold_count ?? 0,
      rating: p.rating ?? null,
      in_cart_quantity: cartQty.get(p._id) ?? 0,
      delivery_days: DELIVERY_DAYS,
      created_at: iso(p.created_at),
    };
  });
}

async function getProduct(id: number, activeOnly = true): Promise<Doc> {
  const product = await (await col('store_products')).findOne({ _id: id as never });
  if (!product || (activeOnly && !product.is_active)) throw notFound('Product not found.');
  return product;
}

/** Product ids whose book matches a search text (title or author). */
async function productFilterForSearch(search: string): Promise<Doc> {
  const authorIds = (
    await (
      await col('authors')
    )
      .find({ name: icontains(search) })
      .project({ _id: 1 })
      .toArray()
  ).map((a) => a._id);
  const books = await (
    await col('books')
  )
    .find({
      $or: [{ title: icontains(search) }, { author_ids: { $in: authorIds } }, { isbn_13: search }],
    })
    .project({ _id: 1 })
    .toArray();
  return { book_id: { $in: books.map((b) => b._id) } };
}

async function genreBookIds(slug: string): Promise<number[]> {
  const genre = await (await col('genres')).findOne({ slug });
  if (!genre) return [];
  const books = await (await col('books'))
    .find({ genre_ids: genre._id })
    .project({ _id: 1 })
    .toArray();
  return books.map((b) => b._id as number);
}

const PRODUCT_ORDERINGS: Record<string, Doc> = {
  price: { price: 1 },
  '-price': { price: -1 },
  '-sold_count': { sold_count: -1, _id: -1 },
  '-created_at': { created_at: -1, _id: -1 },
  '-discount': { discount: -1, _id: -1 },
  '-rating': { rating: -1, _id: -1 },
};

async function listProducts(ctx: Ctx) {
  await ensureDemoProducts();
  const q = ctx.query;
  const filter: Doc = { is_active: true };
  const search = trimmed(q.get('search'));
  if (search) Object.assign(filter, await productFilterForSearch(search));
  const genre = trimmed(q.get('genre'));
  if (genre) {
    const ids = await genreBookIds(genre);
    filter.book_id = filter.book_id
      ? { $in: ids.filter((id) => filter.book_id.$in.includes(id)) }
      : { $in: ids };
  }
  const min = num(q.get('min_price') || undefined, 'min_price');
  const max = num(q.get('max_price') || undefined, 'max_price');
  if (min !== undefined || max !== undefined) {
    filter.price = {
      ...(min !== undefined && { $gte: min }),
      ...(max !== undefined && { $lte: max }),
    };
  }
  if (q.get('in_stock') === 'true') filter.stock = { $gt: 0 };
  const format = trimmed(q.get('format')).toUpperCase();
  if (format) filter.format = oneOf(format, FORMATS, 'format');
  const ordering = q.get('ordering') || '-sold_count';
  const sort = PRODUCT_ORDERINGS[ordering];
  if (!sort)
    throw badRequest({ ordering: `Use one of: ${Object.keys(PRODUCT_ORDERINGS).join(', ')}.` });

  const { page, size, skip } = pageParams(ctx);
  const products = await col('store_products');
  const [count, docs] = await Promise.all([
    products.countDocuments(filter),
    products.find(filter).sort(sort).skip(skip).limit(size).toArray(),
  ]);
  return json(paginated(ctx, await productsOut(ctx, docs, ctx.userId), count, page, size));
}

async function productDetail(ctx: Ctx) {
  const product = await getProduct(Number(ctx.params.id));
  const [out] = await productsOut(ctx, [product], ctx.userId);
  const book = await (await col('books')).findOne({ _id: product.book_id as never });
  const genreIds: number[] = book?.genre_ids ?? [];
  const relatedBooks = genreIds.length
    ? (
        await (
          await col('books')
        )
          .find({ genre_ids: { $in: genreIds } })
          .project({ _id: 1 })
          .toArray()
      ).map((b) => b._id)
    : [];
  const related = await (
    await col('store_products')
  )
    .find({ is_active: true, _id: { $ne: product._id }, book_id: { $in: relatedBooks } } as never)
    .sort({ sold_count: -1 })
    .limit(8)
    .toArray();
  return json({ ...out, related: await productsOut(ctx, related, ctx.userId) });
}

async function storeHome(ctx: Ctx) {
  await ensureDemoProducts();
  const products = await col('store_products');
  const active = { is_active: true, stock: { $gt: 0 } };
  const [bestsellers, newArrivals, deals, budget, total] = await Promise.all([
    products.find(active).sort({ sold_count: -1, _id: -1 }).limit(10).toArray(),
    products.find(active).sort({ created_at: -1, _id: -1 }).limit(10).toArray(),
    products
      .find({ ...active, discount: { $gte: 20 } })
      .sort({ discount: -1 })
      .limit(10)
      .toArray(),
    products
      .find({ ...active, price: { $lte: 299 } })
      .sort({ price: 1 })
      .limit(10)
      .toArray(),
    products.countDocuments({ is_active: true }),
  ]);

  // Categories that actually have store books, with counts.
  const allActive = await products.find({ is_active: true }).project({ book_id: 1 }).toArray();
  const books = await load(
    'books',
    allActive.map((p) => p.book_id)
  );
  const counts = new Map<number, number>();
  for (const b of books.values())
    for (const g of b.genre_ids ?? []) counts.set(g, (counts.get(g) ?? 0) + 1);
  const genres = await load('genres', [...counts.keys()]);
  const categories = [...genres.values()]
    .map((g) => genreOut(g, counts.get(g._id) ?? 0))
    .sort((a, b) => b.total_books_count - a.total_books_count);

  const uid = ctx.userId;
  return json({
    banners: [
      {
        id: 'free-delivery',
        title: `Free delivery above ₹${FREE_DELIVERY_ABOVE}`,
        subtitle: 'New books delivered to your door',
        action: 'products',
      },
      {
        id: 'deals',
        title: 'Up to 40% off bestsellers',
        subtitle: 'Original new books, sold by Bookmart',
        action: 'deals',
      },
      {
        id: 'request',
        title: "Can't find a book?",
        subtitle: "Request it and we'll source it for you",
        action: 'request',
      },
    ],
    categories,
    bestsellers: await productsOut(ctx, bestsellers, uid),
    new_arrivals: await productsOut(ctx, newArrivals, uid),
    deals: await productsOut(ctx, deals, uid),
    under_299: await productsOut(ctx, budget, uid),
    stats: {
      total_products: total,
      free_delivery_above: money(FREE_DELIVERY_ABOVE),
      delivery_days: DELIVERY_DAYS,
    },
    cart_count: uid ? await cartCount(uid) : 0,
  });
}

// ── Cart ───────────────────────────────────────────────────

async function cartCount(userId: number): Promise<number> {
  const cart = await (await col('carts')).findOne({ _id: userId as never });
  return (cart?.items ?? []).reduce((n: number, i: Doc) => n + i.quantity, 0);
}

function pricing(lines: { price: number; mrp: number; quantity: number }[]) {
  const subtotal = round2(lines.reduce((s, l) => s + l.price * l.quantity, 0));
  const mrpTotal = round2(lines.reduce((s, l) => s + l.mrp * l.quantity, 0));
  const delivery = subtotal === 0 || subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
  return {
    items_count: lines.reduce((n, l) => n + l.quantity, 0),
    mrp_total: mrpTotal,
    subtotal,
    savings: round2(mrpTotal - subtotal),
    delivery_fee: delivery,
    total: round2(subtotal + delivery),
    amount_to_free_delivery:
      subtotal > 0 && subtotal < FREE_DELIVERY_ABOVE ? round2(FREE_DELIVERY_ABOVE - subtotal) : 0,
  };
}

const moneyPricing = (p: ReturnType<typeof pricing>) => ({
  items_count: p.items_count,
  mrp_total: money(p.mrp_total),
  subtotal: money(p.subtotal),
  savings: money(p.savings),
  delivery_fee: money(p.delivery_fee),
  total: money(p.total),
  amount_to_free_delivery: money(p.amount_to_free_delivery),
  free_delivery_above: money(FREE_DELIVERY_ABOVE),
});

async function cartOut(ctx: Ctx, userId: number) {
  const cart = await (await col('carts')).findOne({ _id: userId as never });
  const items: Doc[] = cart?.items ?? [];
  const products = await load(
    'store_products',
    items.map((i) => i.product_id)
  );
  const productJson = new Map(
    (await productsOut(ctx, [...products.values()])).map((p) => [p.id, p])
  );
  const lines = items
    .filter((i) => products.has(i.product_id))
    .map((i) => {
      const p = products.get(i.product_id)!;
      const available = p.is_active ? p.stock : 0;
      let issue: string | null = null;
      if (available === 0) issue = 'Out of stock';
      else if (i.quantity > available) issue = `Only ${available} left`;
      return {
        product: productJson.get(p._id),
        quantity: i.quantity,
        line_total: money(p.price * i.quantity),
        available_quantity: available,
        issue,
        _price: p.price,
        _mrp: p.mrp,
      };
    });
  const purchasable = lines.filter((l) => !l.issue);
  const totals = pricing(
    purchasable.map((l) => ({ price: l._price, mrp: l._mrp, quantity: l.quantity }))
  );
  return {
    items: lines.map(({ _price, _mrp, ...rest }) => (void _price, void _mrp, rest)),
    ...moneyPricing(totals),
    has_issues: lines.some((l) => l.issue),
    can_checkout: purchasable.length > 0 && !lines.some((l) => l.issue),
  };
}

async function getCart(ctx: Ctx) {
  const user = await ctx.user();
  return json(await cartOut(ctx, user._id));
}

function readQuantity(value: unknown): number {
  const q = int(value ?? 1, 'quantity') ?? 1;
  if (q < 1) throw badRequest({ quantity: 'Quantity must be at least 1.' });
  if (q > MAX_QTY_PER_ITEM)
    throw badRequest({ quantity: `You can buy up to ${MAX_QTY_PER_ITEM} copies of a book.` });
  return q;
}

async function setCartQuantity(
  userId: number,
  productId: number,
  quantity: number,
  mode: 'add' | 'set'
) {
  const product = await getProduct(productId);
  const carts = await col('carts');
  const cart = (await carts.findOne({ _id: userId as never })) ?? { _id: userId, items: [] };
  const items: Doc[] = cart.items ?? [];
  const existing = items.find((i) => i.product_id === productId);
  const target = mode === 'add' ? (existing?.quantity ?? 0) + quantity : quantity;
  if (target > MAX_QTY_PER_ITEM)
    throw badRequest({ quantity: `You can buy up to ${MAX_QTY_PER_ITEM} copies of a book.` });
  if (product.stock <= 0) throw badRequest({ product_id: 'This book is out of stock.' });
  if (target > product.stock)
    throw badRequest({
      quantity: `Only ${product.stock} ${product.stock === 1 ? 'copy' : 'copies'} left in stock.`,
    });
  if (existing) existing.quantity = target;
  else {
    if (items.length >= MAX_CART_LINES)
      throw badRequest(`Your cart can hold up to ${MAX_CART_LINES} different books.`);
    items.push({ product_id: productId, quantity: target, added_at: now() });
  }
  await carts.updateOne(
    { _id: userId as never },
    { $set: { items, updated_at: now() } },
    { upsert: true }
  );
}

async function addCartItem(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const productId = int(fields.product_id, 'product_id');
  if (productId === undefined) throw badRequest({ product_id: 'This field is required.' });
  await setCartQuantity(user._id, productId, readQuantity(fields.quantity), 'add');
  return json(await cartOut(ctx, user._id), 201);
}

async function updateCartItem(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const productId = Number(ctx.params.productId);
  const cart = await (await col('carts')).findOne({ _id: user._id as never });
  if (!(cart?.items ?? []).some((i: Doc) => i.product_id === productId))
    throw notFound('This book is not in your cart.');
  await setCartQuantity(user._id, productId, readQuantity(fields.quantity), 'set');
  return json(await cartOut(ctx, user._id));
}

async function removeCartItem(ctx: Ctx) {
  const user = await ctx.user();
  await (
    await col('carts')
  ).updateOne(
    { _id: user._id as never },
    {
      $pull: { items: { product_id: Number(ctx.params.productId) } } as never,
      $set: { updated_at: now() },
    }
  );
  return json(await cartOut(ctx, user._id));
}

async function clearCart(ctx: Ctx) {
  const user = await ctx.user();
  await (
    await col('carts')
  ).updateOne({ _id: user._id as never }, { $set: { items: [], updated_at: now() } });
  return json(await cartOut(ctx, user._id));
}

// ── Addresses ──────────────────────────────────────────────

const ADDRESS_TYPES = ['HOME', 'WORK', 'OTHER'] as const;

function readAddress(fields: Doc, partial = false): Doc {
  const errors: Record<string, string> = {};
  const out: Doc = {};
  const text = (key: string, label: string, max: number, required: boolean) => {
    if (!(key in fields) && partial) return;
    const v = trimmed(fields[key]);
    if (!v && required) errors[key] = `${label} is required.`;
    else if (v.length > max) errors[key] = `${label} must be at most ${max} characters.`;
    else out[key] = v;
  };
  text('full_name', 'Full name', 80, true);
  text('line1', 'Address line 1', 150, true);
  text('line2', 'Address line 2', 150, false);
  text('landmark', 'Landmark', 100, false);
  text('city', 'City', 60, true);
  text('state', 'State', 60, true);
  if (!partial || 'phone' in fields) {
    const phone = trimmed(fields.phone).replace(/[\s-]/g, '').replace(/^\+91/, '');
    if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit mobile number.';
    else out.phone = phone;
  }
  if (!partial || 'pincode' in fields) {
    const pin = trimmed(fields.pincode);
    if (!/^[1-9]\d{5}$/.test(pin)) errors.pincode = 'Enter a valid 6-digit PIN code.';
    else out.pincode = pin;
  }
  if ('address_type' in fields || !partial)
    out.address_type = oneOf(
      trimmed(fields.address_type || 'HOME').toUpperCase(),
      ADDRESS_TYPES,
      'address_type'
    );
  if (Object.keys(errors).length) throw badRequest(errors);
  return out;
}

const addressOut = (a: Doc) => ({
  id: a.id,
  full_name: a.full_name,
  phone: a.phone,
  line1: a.line1,
  line2: a.line2 ?? '',
  landmark: a.landmark ?? '',
  city: a.city,
  state: a.state,
  pincode: a.pincode,
  address_type: a.address_type ?? 'HOME',
  is_default: !!a.is_default,
});

async function listAddresses(ctx: Ctx) {
  const user = await ctx.user();
  return json((user.addresses ?? []).map(addressOut));
}

async function saveAddresses(userId: number, addresses: Doc[]) {
  if (addresses.length && !addresses.some((a) => a.is_default)) addresses[0].is_default = true;
  await (await col('users')).updateOne({ _id: userId as never }, { $set: { addresses } });
}

async function createAddress(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const addresses: Doc[] = user.addresses ?? [];
  if (addresses.length >= 10) throw badRequest('You can save up to 10 addresses.');
  const address = {
    id: await nextId('addresses'),
    ...readAddress(fields),
    is_default: fields.is_default === true || fields.is_default === 'true' || !addresses.length,
  };
  if (address.is_default) addresses.forEach((a) => (a.is_default = false));
  addresses.push(address);
  await saveAddresses(user._id, addresses);
  return json(addressOut(address), 201);
}

async function updateAddress(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const addresses: Doc[] = user.addresses ?? [];
  const address = addresses.find((a) => a.id === Number(ctx.params.id));
  if (!address) throw notFound('Address not found.');
  Object.assign(address, readAddress(fields, true));
  if (fields.is_default === true || fields.is_default === 'true') {
    addresses.forEach((a) => (a.is_default = a === address));
  }
  await saveAddresses(user._id, addresses);
  return json(addressOut(address));
}

async function deleteAddress(ctx: Ctx) {
  const user = await ctx.user();
  const addresses: Doc[] = (user.addresses ?? []).filter(
    (a: Doc) => a.id !== Number(ctx.params.id)
  );
  if (addresses.length === (user.addresses ?? []).length) throw notFound('Address not found.');
  await saveAddresses(user._id, addresses);
  return new Response(null, { status: 204 });
}

// ── Orders ─────────────────────────────────────────────────

function orderNumber(id: number, at: Date): string {
  const y = String(at.getFullYear()).slice(2);
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  return `BM${y}${m}${d}${String(id).padStart(5, '0')}`;
}

function paymentStatusLabel(order: Doc): string {
  const p = order.payment ?? {};
  if (p.status === 'SUCCESS') return 'Paid';
  if (p.status === 'REFUNDED') return 'Refunded';
  if (p.status === 'FAILED') return 'Failed';
  if (p.method === 'COD') return order.status === 'CANCELLED' ? 'Not charged' : 'Pay on delivery';
  if (order.status === 'CANCELLED') return 'Not charged';
  return 'Pending';
}

function orderOut(order: Doc, detailed = true) {
  const p = order.payment ?? {};
  const out: Doc = {
    id: order._id,
    order_number: order.order_number,
    status: order.status,
    status_label: STATUS_LABEL[order.status] ?? order.status,
    items_count: order.items.reduce((n: number, i: Doc) => n + i.quantity, 0),
    preview_items: order.items
      .slice(0, 3)
      .map((i: Doc) => ({ title: i.title, cover_url: i.cover_url, quantity: i.quantity })),
    total: money(order.pricing.total),
    payment_method: p.method,
    payment_status: p.status,
    payment_status_label: paymentStatusLabel(order),
    can_pay: ['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status) && p.method !== 'COD',
    can_cancel: CANCELLABLE.includes(order.status),
    can_track: FULFILMENT_STEPS.includes(order.status),
    estimated_delivery: iso(order.estimated_delivery),
    delivered_at: iso(order.delivered_at),
    created_at: iso(order.created_at),
    updated_at: iso(order.updated_at),
  };
  if (!detailed) return out;
  return {
    ...out,
    items: order.items.map((i: Doc) => ({
      product_id: i.product_id,
      book_id: i.book_id,
      title: i.title,
      author: i.author,
      cover_url: i.cover_url,
      format: i.format,
      unit_price: money(i.unit_price),
      mrp: money(i.mrp),
      quantity: i.quantity,
      line_total: money(i.unit_price * i.quantity),
    })),
    pricing: moneyPricing(order.pricing),
    address: order.address,
    payment: {
      method: p.method,
      status: p.status,
      status_label: paymentStatusLabel(order),
      paid_at: iso(p.paid_at),
      refunded_at: iso(p.refunded_at),
      transaction_id: p.transaction_id ?? null,
      failure_reason: p.failure_reason ?? null,
      attempts: (p.attempts ?? []).length,
      attempts_left: Math.max(0, MAX_PAYMENT_ATTEMPTS - (p.attempts ?? []).length),
      pay_before: ['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status)
        ? iso(order.expires_at)
        : null,
    },
    cancel_reason: order.cancel_reason ?? null,
    courier: order.courier ?? null,
    tracking_number: order.tracking_number ?? null,
    timeline: (order.timeline ?? []).map((t: Doc) => ({
      status: t.status,
      label: STATUS_LABEL[t.status] ?? t.status,
      note: t.note ?? '',
      at: iso(t.at),
    })),
  };
}

/** Take stock for every item, or none: rolls back if any book ran out meanwhile. */
async function reserveStock(items: Doc[]): Promise<Doc | null> {
  const products = await col('store_products');
  const done: Doc[] = [];
  for (const item of items) {
    const res = await products.updateOne(
      { _id: item.product_id, is_active: true, stock: { $gte: item.quantity } } as never,
      { $inc: { stock: -item.quantity, sold_count: item.quantity } }
    );
    if (res.modifiedCount === 0) {
      for (const d of done)
        await products.updateOne({ _id: d.product_id } as never, {
          $inc: { stock: d.quantity, sold_count: -d.quantity },
        });
      return item;
    }
    done.push(item);
  }
  return null;
}

async function releaseStock(items: Doc[]) {
  const products = await col('store_products');
  for (const item of items) {
    await products.updateOne({ _id: item.product_id } as never, {
      $inc: { stock: item.quantity, sold_count: -item.quantity },
    });
  }
}

const timelineEntry = (status: string, note = '', at = now()) => ({ status, note, at });

async function saveOrder(order: Doc) {
  order.updated_at = now();
  await (await col('orders')).replaceOne({ _id: order._id } as never, order);
}

/** Payment succeeded (or COD placed): take stock, confirm, clear bought items from the cart. */
async function confirmOrder(order: Doc, paid: boolean): Promise<void> {
  const missing = await reserveStock(order.items);
  if (missing) {
    order.status = 'CANCELLED';
    order.cancel_reason = `"${missing.title}" went out of stock before your order was confirmed.`;
    if (paid) {
      order.payment.status = 'REFUNDED';
      order.payment.refunded_at = now();
    }
    order.timeline.push(
      timelineEntry(
        'CANCELLED',
        paid ? `${order.cancel_reason} Your payment has been refunded.` : order.cancel_reason
      )
    );
    await saveOrder(order);
    await notify({
      userId: order.user_id,
      type: 'ORDER_UPDATE',
      title: `Order ${order.order_number} cancelled`,
      body: order.cancel_reason,
      data: { order_id: order._id },
    });
    return;
  }
  const at = now();
  order.status = 'CONFIRMED';
  order.confirmed_at = at;
  order.estimated_delivery = new Date(at.getTime() + DELIVERY_DAYS * 86_400_000);
  order.expires_at = null;
  if (paid) {
    order.payment.status = 'SUCCESS';
    order.payment.paid_at = at;
  }
  order.timeline.push(timelineEntry('CONFIRMED', paid ? 'Payment received.' : 'Cash on delivery.'));
  await saveOrder(order);
  if (order.from_cart) {
    await (
      await col('carts')
    ).updateOne({ _id: order.user_id } as never, {
      $pull: { items: { product_id: { $in: order.items.map((i: Doc) => i.product_id) } } } as never,
    });
  }
  await notify({
    userId: order.user_id,
    type: 'ORDER_UPDATE',
    title: 'Order confirmed 🎉',
    body: `Your order ${order.order_number} is confirmed and will arrive in about ${DELIVERY_DAYS} days.`,
    data: { order_id: order._id },
  });
}

/** Apply time-based changes: pending payments settling, unpaid orders expiring, demo tracking. */
async function refreshOrder(order: Doc): Promise<Doc> {
  const t = now();
  const p = order.payment;
  if (
    order.status === 'PENDING_PAYMENT' &&
    p.status === 'PENDING' &&
    p.pending_until &&
    new Date(p.pending_until) <= t
  ) {
    p.pending_until = null;
    const last = p.attempts[p.attempts.length - 1];
    if (last) last.status = 'SUCCESS';
    await confirmOrder(order, true);
    return order;
  }
  if (
    ['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status) &&
    order.expires_at &&
    new Date(order.expires_at) <= t &&
    !p.pending_until
  ) {
    order.status = 'CANCELLED';
    order.cancel_reason = 'Payment was not completed in time.';
    order.timeline.push(timelineEntry('CANCELLED', order.cancel_reason));
    await saveOrder(order);
    return order;
  }
  if (
    env.storeDemoTracking &&
    order.confirmed_at &&
    FULFILMENT_STEPS.includes(order.status) &&
    order.status !== 'DELIVERED'
  ) {
    const confirmed = new Date(order.confirmed_at);
    let changed = false;
    for (const step of FULFILMENT_STEPS.slice(FULFILMENT_STEPS.indexOf(order.status) + 1)) {
      const at = addMinutes(confirmed, DEMO_STEP_MINUTES[step]);
      if (at > t) break;
      applyStatus(order, step, '', at);
      changed = true;
    }
    if (changed) {
      await saveOrder(order);
      await notifyStatus(order);
    }
  }
  return order;
}

function applyStatus(order: Doc, status: string, note: string, at = now()) {
  order.status = status;
  if (status === 'SHIPPED' && !order.tracking_number) {
    order.courier = order.courier ?? 'Bookmart Express';
    order.tracking_number = `BMX${String(order._id).padStart(8, '0')}`;
  }
  if (status === 'DELIVERED') {
    order.delivered_at = at;
    if (order.payment.method === 'COD') {
      order.payment.status = 'SUCCESS';
      order.payment.paid_at = at;
    }
  }
  order.timeline.push(timelineEntry(status, note, at));
}

async function notifyStatus(order: Doc) {
  const messages: Record<string, string> = {
    PACKED: 'is packed and will ship soon.',
    SHIPPED: 'has been shipped.',
    OUT_FOR_DELIVERY: 'is out for delivery today.',
    DELIVERED: 'has been delivered. Happy reading!',
  };
  if (!messages[order.status]) return;
  await notify({
    userId: order.user_id,
    type: 'ORDER_UPDATE',
    title: STATUS_LABEL[order.status],
    body: `Your order ${order.order_number} ${messages[order.status]}`,
    data: { order_id: order._id },
  });
}

async function getOwnOrder(ctx: Ctx): Promise<Doc> {
  const user = await ctx.user();
  const order = await (await col('orders')).findOne({ _id: Number(ctx.params.id) as never });
  if (!order || order.user_id !== user._id) throw notFound('Order not found.');
  return refreshOrder(order);
}

async function createOrder(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const method = oneOf(
    trimmed(fields.payment_method).toUpperCase(),
    PAYMENT_METHODS,
    'payment_method'
  );

  // Address: a saved one by id, or a new one in the request (saved for next time).
  let address: Doc;
  const addressId = int(fields.address_id, 'address_id');
  if (addressId !== undefined) {
    const saved = (user.addresses ?? []).find((a: Doc) => a.id === addressId);
    if (!saved) throw badRequest({ address_id: 'Address not found.' });
    address = addressOut(saved);
  } else if (fields.address && typeof fields.address === 'object') {
    const data = readAddress(fields.address as Doc);
    const addresses: Doc[] = user.addresses ?? [];
    const saved = { id: await nextId('addresses'), ...data, is_default: !addresses.length };
    if (addresses.length < 10) {
      addresses.push(saved);
      await saveAddresses(user._id, addresses);
    }
    address = addressOut(saved);
  } else {
    throw badRequest({ address_id: 'Choose a delivery address.' });
  }

  // Items: "buy now" items in the request, otherwise the whole cart.
  let requested: { product_id: number; quantity: number }[];
  const fromCart = !Array.isArray(fields.items) || fields.items.length === 0;
  if (fromCart) {
    const cart = await (await col('carts')).findOne({ _id: user._id as never });
    requested = (cart?.items ?? []).map((i: Doc) => ({
      product_id: i.product_id,
      quantity: i.quantity,
    }));
    if (!requested.length) throw badRequest('Your cart is empty.');
  } else {
    requested = (fields.items as Doc[]).map((i) => ({
      product_id: int(i.product_id, 'product_id') as number,
      quantity: readQuantity(i.quantity),
    }));
    if (requested.some((i) => !i.product_id))
      throw badRequest({ items: 'Each item needs a product_id.' });
  }
  const merged = new Map<number, number>();
  for (const r of requested) merged.set(r.product_id, (merged.get(r.product_id) ?? 0) + r.quantity);

  const products = await load('store_products', [...merged.keys()]);
  const books = await load(
    'books',
    [...products.values()].map((p) => p.book_id)
  );
  const authors = await load(
    'authors',
    [...books.values()].flatMap((b) => b.author_ids ?? [])
  );
  const problems: string[] = [];
  const items: Doc[] = [];
  for (const [productId, quantity] of merged) {
    const p = products.get(productId);
    const book = p ? books.get(p.book_id) : undefined;
    if (!p || !p.is_active || !book) {
      problems.push(`A book in your order is no longer sold.`);
      continue;
    }
    if (quantity > MAX_QTY_PER_ITEM)
      problems.push(`"${book.title}": up to ${MAX_QTY_PER_ITEM} copies per order.`);
    else if (p.stock < quantity)
      problems.push(
        p.stock ? `"${book.title}": only ${p.stock} left.` : `"${book.title}" is out of stock.`
      );
    items.push({
      product_id: p._id,
      book_id: book._id,
      title: book.title,
      author: (book.author_ids ?? [])
        .map((id: number) => authors.get(id)?.name)
        .filter(Boolean)
        .join(', '),
      cover_url: book.cover_url || null,
      format: p.format,
      unit_price: p.price,
      mrp: p.mrp,
      quantity,
    });
  }
  if (problems.length) {
    const err = new ApiError(409, problems[0]);
    err.body.problems = problems;
    throw err;
  }

  const totals = pricing(
    items.map((i) => ({ price: i.unit_price, mrp: i.mrp, quantity: i.quantity }))
  );
  if (method === 'COD' && totals.total > COD_LIMIT) {
    throw badRequest({
      payment_method: `Cash on delivery is available for orders up to ₹${COD_LIMIT}.`,
    });
  }
  const id = await nextId('orders');
  const at = now();
  const order: Doc = {
    _id: id,
    order_number: orderNumber(id, at),
    user_id: user._id,
    items,
    pricing: totals,
    address,
    from_cart: fromCart,
    status: 'PENDING_PAYMENT',
    payment: { method, status: 'PENDING', attempts: [] },
    expires_at: addMinutes(at, PAYMENT_WINDOW_MIN),
    timeline: [timelineEntry('PLACED', '', at)],
    notes: trimmed(fields.notes).slice(0, 300),
    created_at: at,
    updated_at: at,
  };
  await (await col('orders')).insertOne(order as never);
  if (method === 'COD') await confirmOrder(order, false);
  return json(orderOut(order), 201);
}

// Test-mode payment gateway. The rules mirror common gateway test cards/handles so every
// outcome can be tried; replace `chargeTestGateway` with a real gateway (e.g. Razorpay) later.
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
  return sum % 10 === 0;
}

function readPaymentDetails(method: string, fields: Doc): Doc {
  if (method === 'UPI') {
    const upi = trimmed(fields.upi_id).toLowerCase();
    if (!/^[a-z0-9._-]{1,256}@[a-z][a-z0-9]{1,64}$/.test(upi))
      throw badRequest({ upi_id: 'Enter a valid UPI ID, e.g. name@okbank.' });
    return { upi_id: upi, display: upi };
  }
  if (method === 'CARD') {
    const card = (fields.card && typeof fields.card === 'object' ? fields.card : fields) as Doc;
    const number = trimmed(card.card_number ?? card.number).replace(/[\s-]/g, '');
    const errors: Record<string, string> = {};
    if (!/^\d{13,19}$/.test(number) || !luhn(number))
      errors.card_number = 'Enter a valid card number.';
    const expiry = trimmed(card.expiry);
    const m = /^(\d{2})\s*\/\s*(\d{2})$/.exec(expiry);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) errors.expiry = 'Enter expiry as MM/YY.';
    else {
      const end = new Date(2000 + Number(m[2]), Number(m[1]), 1);
      if (end <= now()) errors.expiry = 'This card has expired.';
    }
    if (!/^\d{3,4}$/.test(trimmed(card.cvv))) errors.cvv = 'Enter the 3 or 4 digit CVV.';
    if (!trimmed(card.name_on_card ?? card.name))
      errors.name_on_card = 'Enter the name on the card.';
    if (Object.keys(errors).length) throw badRequest(errors);
    return {
      card_last4: number.slice(-4),
      card_number: number,
      display: `Card •••• ${number.slice(-4)}`,
    };
  }
  const bank = oneOf(trimmed(fields.bank).toUpperCase(), BANKS, 'bank');
  return { bank, display: `Netbanking · ${bank}` };
}

function chargeTestGateway(
  method: string,
  details: Doc
): { status: 'SUCCESS' | 'FAILED' | 'PENDING'; reason?: string } {
  if (method === 'UPI') {
    if (details.upi_id.startsWith('failure@') || details.upi_id.endsWith('@fail'))
      return { status: 'FAILED', reason: 'The payment was declined in your UPI app.' };
    if (details.upi_id.startsWith('pending@') || details.upi_id.endsWith('@pending'))
      return { status: 'PENDING' };
    return { status: 'SUCCESS' };
  }
  if (method === 'CARD') {
    if (details.card_number === '4000000000000002')
      return { status: 'FAILED', reason: 'Your bank declined this card.' };
    if (details.card_number === '4000000000009995')
      return { status: 'FAILED', reason: 'Insufficient funds on this card.' };
    if (details.card_number === '4000000000000077') return { status: 'PENDING' };
    return { status: 'SUCCESS' };
  }
  if (details.bank === 'OTHER') return { status: 'PENDING' };
  return { status: 'SUCCESS' };
}

async function payOrder(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const { fields } = await ctx.body();
  if (order.status === 'CANCELLED')
    throw badRequest(order.cancel_reason ?? 'This order was cancelled.');
  if (!['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status))
    throw badRequest('This order is already paid.');
  if (order.payment.pending_until)
    throw badRequest('A payment for this order is still being confirmed. Please wait a moment.');
  const attempts: Doc[] = order.payment.attempts ?? [];
  if (attempts.length >= MAX_PAYMENT_ATTEMPTS)
    throw badRequest('Too many payment attempts. Please place a new order.');

  const method = oneOf(
    trimmed(fields.payment_method || order.payment.method).toUpperCase(),
    PAYMENT_METHODS,
    'payment_method'
  );
  if (method === 'COD') {
    if (order.pricing.total > COD_LIMIT)
      throw badRequest({
        payment_method: `Cash on delivery is available for orders up to ₹${COD_LIMIT}.`,
      });
    order.payment.method = 'COD';
    order.payment.failure_reason = null;
    await confirmOrder(order, false);
    return json({
      result: order.status === 'CONFIRMED' ? 'SUCCESS' : 'FAILED',
      order: orderOut(order),
    });
  }
  const details = readPaymentDetails(method, fields);
  const result = chargeTestGateway(method, details);
  const attempt = {
    id: `pay_${order._id}_${attempts.length + 1}`,
    method,
    display: details.display,
    status: result.status,
    reason: result.reason ?? null,
    at: now(),
  };
  attempts.push(attempt);
  order.payment.attempts = attempts;
  order.payment.method = method;
  order.payment.transaction_id = attempt.id;

  if (result.status === 'SUCCESS') {
    order.payment.failure_reason = null;
    await confirmOrder(order, true);
  } else if (result.status === 'FAILED') {
    order.status = 'PAYMENT_FAILED';
    order.payment.status = 'FAILED';
    order.payment.failure_reason = result.reason;
    order.timeline.push(timelineEntry('PAYMENT_FAILED', result.reason));
    await saveOrder(order);
  } else {
    order.status = 'PENDING_PAYMENT';
    order.payment.status = 'PENDING';
    order.payment.failure_reason = null;
    order.payment.pending_until = new Date(Date.now() + PENDING_RESOLVES_AFTER_SEC * 1000);
    order.timeline.push(
      timelineEntry('PENDING_PAYMENT', 'Waiting for the bank to confirm your payment.')
    );
    await saveOrder(order);
  }
  const outcome =
    order.status === 'CONFIRMED'
      ? 'SUCCESS'
      : order.status === 'CANCELLED'
        ? 'FAILED'
        : result.status;
  return json({ result: outcome, order: orderOut(order) });
}

async function paymentStatus(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const result =
    order.status === 'PAYMENT_FAILED' || order.status === 'CANCELLED'
      ? 'FAILED'
      : order.status === 'PENDING_PAYMENT'
        ? 'PENDING'
        : 'SUCCESS';
  return json({ result, order: orderOut(order) });
}

const ORDER_GROUPS: Record<string, string[]> = {
  active: ACTIVE,
  delivered: ['DELIVERED'],
  cancelled: ['CANCELLED'],
};

async function listOrders(ctx: Ctx) {
  const user = await ctx.user();
  const filter: Doc = { user_id: user._id };
  const group = trimmed(ctx.query.get('status')).toLowerCase();
  if (group && group !== 'all') {
    if (!ORDER_GROUPS[group])
      throw badRequest({ status: 'Use all, active, delivered or cancelled.' });
    filter.status = { $in: ORDER_GROUPS[group] };
  }
  const orders = await col('orders');
  // Bring time-based changes up to date before filtering.
  const open = await orders.find({ user_id: user._id, status: { $in: ACTIVE } } as never).toArray();
  for (const o of open) await refreshOrder(o);
  const { page, size, skip } = pageParams(ctx);
  const [count, docs] = await Promise.all([
    orders.countDocuments(filter),
    orders.find(filter).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
  ]);
  return json(
    paginated(
      ctx,
      docs.map((o) => orderOut(o, false)),
      count,
      page,
      size
    )
  );
}

async function orderDetail(ctx: Ctx) {
  return json(orderOut(await getOwnOrder(ctx)));
}

async function cancelOrder(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const { fields } = await ctx.body();
  if (!CANCELLABLE.includes(order.status)) {
    throw badRequest(
      order.status === 'CANCELLED'
        ? 'This order is already cancelled.'
        : 'This order has already shipped and can no longer be cancelled.'
    );
  }
  if (order.payment.pending_until)
    throw badRequest(
      'A payment for this order is still being confirmed. Please try again in a moment.'
    );
  const stockTaken = ['CONFIRMED', 'PACKED'].includes(order.status);
  if (stockTaken) await releaseStock(order.items);
  const reason = trimmed(fields.reason).slice(0, 200) || 'Cancelled by you.';
  order.status = 'CANCELLED';
  order.cancel_reason = reason;
  let note = reason;
  if (order.payment.status === 'SUCCESS') {
    order.payment.status = 'REFUNDED';
    order.payment.refunded_at = now();
    note += ` Refund of ₹${order.pricing.total} started to your original payment method (3–5 working days).`;
  }
  order.timeline.push(timelineEntry('CANCELLED', note));
  await saveOrder(order);
  return json(orderOut(order));
}

async function orderTracking(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const reached = new Map<string, Date>();
  for (const t of order.timeline)
    if (FULFILMENT_STEPS.includes(t.status)) reached.set(t.status, t.at);
  const currentIndex = FULFILMENT_STEPS.indexOf(order.status as never);
  const steps = FULFILMENT_STEPS.map((step, i) => ({
    key: step,
    label: STATUS_LABEL[step],
    description: STEP_DESCRIPTION[step],
    done: currentIndex >= 0 && i <= currentIndex,
    current: i === currentIndex,
    at: iso(reached.get(step)),
  }));
  return json({
    id: order._id,
    order_number: order.order_number,
    status: order.status,
    status_label: STATUS_LABEL[order.status],
    is_cancelled: order.status === 'CANCELLED',
    cancel_reason: order.cancel_reason ?? null,
    courier: order.courier ?? null,
    tracking_number: order.tracking_number ?? null,
    estimated_delivery: iso(order.estimated_delivery),
    delivered_at: iso(order.delivered_at),
    address: order.address,
    items_count: order.items.reduce((n: number, i: Doc) => n + i.quantity, 0),
    steps,
    events: [...order.timeline].reverse().map((t: Doc) => ({
      status: t.status,
      label: STATUS_LABEL[t.status] ?? t.status,
      note: t.note || STEP_DESCRIPTION[t.status] || '',
      at: iso(t.at),
    })),
  });
}

async function reorder(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const added: string[] = [];
  const skipped: string[] = [];
  for (const item of order.items) {
    try {
      await setCartQuantity(order.user_id, item.product_id, item.quantity, 'add');
      added.push(item.title);
    } catch {
      skipped.push(item.title);
    }
  }
  return json({ added, skipped, cart: await cartOut(ctx, order.user_id) });
}

// ── Book requests ──────────────────────────────────────────

const REQUEST_STATUSES = ['OPEN', 'SOURCING', 'AVAILABLE', 'CLOSED', 'CANCELLED'] as const;
const REQUEST_LABEL: Record<string, string> = {
  OPEN: 'Request received',
  SOURCING: 'We are sourcing it',
  AVAILABLE: 'Now available',
  CLOSED: 'Could not source',
  CANCELLED: 'Cancelled',
};

async function findStoreProductByTitle(title: string): Promise<Doc | null> {
  const books = await (
    await col('books')
  )
    .find({ title: iexact(title) })
    .project({ _id: 1 })
    .toArray();
  if (!books.length) return null;
  return (await col('store_products')).findOne({
    book_id: { $in: books.map((b) => b._id) },
    is_active: true,
    stock: { $gt: 0 },
  } as never);
}

async function bookRequestsOut(ctx: Ctx, requests: Doc[]) {
  const products = await load(
    'store_products',
    requests.map((r) => r.product_id)
  );
  const productJson = new Map(
    (await productsOut(ctx, [...products.values()], ctx.userId)).map((p) => [p.id, p])
  );
  return requests.map((r) => ({
    id: r._id,
    title: r.title,
    author: r.author,
    isbn: r.isbn,
    quantity: r.quantity,
    max_price: money(r.max_price),
    preferred_format: r.preferred_format,
    notes: r.notes,
    status: r.status,
    status_label: REQUEST_LABEL[r.status],
    admin_note: r.admin_note ?? '',
    product: r.product_id ? (productJson.get(r.product_id) ?? null) : null,
    can_cancel: ['OPEN', 'SOURCING'].includes(r.status),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  }));
}

async function createBookRequest(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const errors: Record<string, string> = {};
  const title = trimmed(fields.title);
  if (!title) errors.title = 'Book title is required.';
  else if (title.length > 200) errors.title = 'Title must be at most 200 characters.';
  const author = trimmed(fields.author).slice(0, 120);
  const isbn = trimmed(fields.isbn).replace(/[\s-]/g, '');
  if (isbn && !/^(\d{9}[\dXx]|\d{13})$/.test(isbn)) errors.isbn = 'ISBN must be 10 or 13 digits.';
  const quantity = int(fields.quantity ?? 1, 'quantity') ?? 1;
  if (quantity < 1 || quantity > 10) errors.quantity = 'Quantity must be between 1 and 10.';
  const maxPrice = num(fields.max_price || undefined, 'max_price');
  if (maxPrice !== undefined && maxPrice <= 0) errors.max_price = 'Budget must be more than 0.';
  const format = trimmed(fields.preferred_format || 'ANY').toUpperCase();
  if (!['ANY', ...FORMATS].includes(format))
    errors.preferred_format = 'Choose any, paperback or hardcover.';
  if (Object.keys(errors).length) throw badRequest(errors);

  const requests = await col('book_requests');
  const duplicate = await requests.findOne({
    user_id: user._id,
    title: iexact(title),
    status: { $in: ['OPEN', 'SOURCING'] },
  } as never);
  if (duplicate)
    throw badRequest({
      title: 'You have already requested this book. We will notify you when it is available.',
    });
  const openCount = await requests.countDocuments({
    user_id: user._id,
    status: { $in: ['OPEN', 'SOURCING'] },
  } as never);
  if (openCount >= 20) throw badRequest('You can have up to 20 open book requests.');

  // Already in the store? Tell the user right away instead of opening a request.
  const existing = await findStoreProductByTitle(title);
  const at = now();
  const doc: Doc = {
    _id: await nextId('book_requests'),
    user_id: user._id,
    title,
    author,
    isbn: isbn || null,
    quantity,
    max_price: maxPrice ?? null,
    preferred_format: format,
    notes: trimmed(fields.notes).slice(0, 500),
    status: existing ? 'AVAILABLE' : 'OPEN',
    product_id: existing?._id ?? null,
    admin_note: existing ? 'Good news: this book is already in stock.' : '',
    created_at: at,
    updated_at: at,
  };
  await requests.insertOne(doc as never);
  const [out] = await bookRequestsOut(ctx, [doc]);
  return json({ ...out, already_available: !!existing }, 201);
}

async function listBookRequests(ctx: Ctx) {
  const user = await ctx.user();
  const filter: Doc = { user_id: user._id };
  const status = trimmed(ctx.query.get('status')).toUpperCase();
  if (status) filter.status = oneOf(status, REQUEST_STATUSES, 'status');
  const { page, size, skip } = pageParams(ctx);
  const requests = await col('book_requests');
  const [count, docs] = await Promise.all([
    requests.countDocuments(filter),
    requests.find(filter).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
  ]);
  return json(paginated(ctx, await bookRequestsOut(ctx, docs), count, page, size));
}

async function getOwnRequest(ctx: Ctx): Promise<Doc> {
  const user = await ctx.user();
  const request = await (
    await col('book_requests')
  ).findOne({ _id: Number(ctx.params.id) as never });
  if (!request || request.user_id !== user._id) throw notFound('Request not found.');
  return request;
}

async function bookRequestDetail(ctx: Ctx) {
  const [out] = await bookRequestsOut(ctx, [await getOwnRequest(ctx)]);
  return json(out);
}

async function cancelBookRequest(ctx: Ctx) {
  const request = await getOwnRequest(ctx);
  if (!['OPEN', 'SOURCING'].includes(request.status))
    throw badRequest('This request can no longer be cancelled.');
  await (
    await col('book_requests')
  ).updateOne({ _id: request._id } as never, { $set: { status: 'CANCELLED', updated_at: now() } });
  const [out] = await bookRequestsOut(ctx, [{ ...request, status: 'CANCELLED' }]);
  return json(out);
}

/** A product became available: fulfil open requests for the same title and tell the users. */
async function matchBookRequests(product: Doc) {
  const book = await (await col('books')).findOne({ _id: product.book_id as never });
  if (!book || !product.is_active || product.stock <= 0) return;
  const requests = await col('book_requests');
  const open = await requests
    .find({ title: iexact(book.title), status: { $in: ['OPEN', 'SOURCING'] } } as never)
    .toArray();
  for (const r of open) {
    await requests.updateOne({ _id: r._id } as never, {
      $set: { status: 'AVAILABLE', product_id: product._id, updated_at: now() },
    });
    await notify({
      userId: r.user_id,
      type: 'BOOK_AVAILABLE',
      title: 'Your requested book is here 📚',
      body: `"${book.title}" is now available in the Bookmart Store.`,
      data: { product_id: product._id, request_id: r._id },
    });
  }
}

// ── Store admin (STORE_ADMIN_EMAILS) ───────────────────────

async function requireAdmin(ctx: Ctx): Promise<Doc> {
  const user = await ctx.user();
  if (!env.storeAdminEmails.includes(String(user.email).toLowerCase())) {
    throw forbidden('Only store admins can do this. Add your email to STORE_ADMIN_EMAILS.');
  }
  return user;
}

function readProductFields(fields: Doc, partial: boolean): Doc {
  const out: Doc = {};
  const errors: Record<string, string> = {};
  const price = num(fields.price ?? undefined, 'price');
  const mrp = num(fields.mrp ?? undefined, 'mrp');
  const stock = int(fields.stock ?? undefined, 'stock');
  if (price !== undefined) out.price = price;
  else if (!partial) errors.price = 'Price is required.';
  if (mrp !== undefined) out.mrp = mrp;
  else if (!partial) out.mrp = price;
  if (stock !== undefined) out.stock = stock;
  else if (!partial) out.stock = 0;
  if (out.price !== undefined && out.price <= 0) errors.price = 'Price must be more than 0.';
  if (out.stock !== undefined && out.stock < 0) errors.stock = 'Stock cannot be negative.';
  if ('format' in fields || !partial)
    out.format = oneOf(trimmed(fields.format || 'PAPERBACK').toUpperCase(), FORMATS, 'format');
  if ('is_active' in fields)
    out.is_active = fields.is_active === true || fields.is_active === 'true';
  if ('pages' in fields) out.pages = int(fields.pages, 'pages') ?? null;
  if ('language' in fields) out.language = trimmed(fields.language).slice(0, 40);
  if (Object.keys(errors).length) throw badRequest(errors);
  return out;
}

function withDiscount(doc: Doc): Doc {
  if (doc.mrp !== undefined && doc.price !== undefined) {
    if (doc.mrp < doc.price) throw badRequest({ mrp: 'MRP cannot be lower than the price.' });
    doc.discount = doc.mrp > 0 ? Math.round(((doc.mrp - doc.price) / doc.mrp) * 100) : 0;
  }
  return doc;
}

async function adminCreateProduct(ctx: Ctx) {
  await requireAdmin(ctx);
  const { fields } = await ctx.body();
  let bookId = int(fields.book_id, 'book_id');
  if (bookId === undefined) {
    const title = trimmed(fields.title);
    const author = trimmed(fields.author);
    if (!title || !author) throw badRequest({ book_id: 'Give a book_id, or a title and author.' });
    const existing = await (await col('books')).findOne({ title: iexact(title) });
    if (existing) bookId = existing._id as number;
    else {
      const a = await getOrCreateAuthor(author);
      const book = await createBook({
        title,
        author_ids: [a._id],
        cover_url: trimmed(fields.cover_url),
        description: trimmed(fields.description),
      });
      bookId = book._id as number;
    }
  } else if (!(await (await col('books')).findOne({ _id: bookId as never }))) {
    throw badRequest({ book_id: 'Book not found.' });
  }
  const products = await col('store_products');
  if (await products.findOne({ book_id: bookId } as never))
    throw badRequest({ book_id: 'This book is already in the store. Update it instead.' });
  const doc = withDiscount({
    _id: await nextId('store_products'),
    book_id: bookId,
    is_active: true,
    sold_count: 0,
    ...readProductFields(fields, false),
    created_at: now(),
    updated_at: now(),
  });
  await products.insertOne(doc as never);
  await matchBookRequests(doc);
  const [out] = await productsOut(ctx, [doc]);
  return json(out, 201);
}

async function adminUpdateProduct(ctx: Ctx) {
  await requireAdmin(ctx);
  const product = await getProduct(Number(ctx.params.id), false);
  const { fields } = await ctx.body();
  const updates = readProductFields(fields, true);
  const merged = withDiscount({ ...product, ...updates, updated_at: now() });
  await (await col('store_products')).replaceOne({ _id: product._id } as never, merged);
  if (product.stock <= 0 || !product.is_active) await matchBookRequests(merged);
  const [out] = await productsOut(ctx, [merged]);
  return json(out);
}

async function adminListOrders(ctx: Ctx) {
  await requireAdmin(ctx);
  const filter: Doc = {};
  const status = trimmed(ctx.query.get('status')).toUpperCase();
  if (status) filter.status = oneOf(status, ORDER_STATUSES, 'status');
  const { page, size, skip } = pageParams(ctx);
  const orders = await col('orders');
  const [count, docs] = await Promise.all([
    orders.countDocuments(filter),
    orders.find(filter).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
  ]);
  return json(
    paginated(
      ctx,
      docs.map((o) => orderOut(o)),
      count,
      page,
      size
    )
  );
}

async function adminUpdateOrderStatus(ctx: Ctx) {
  await requireAdmin(ctx);
  const order = await (await col('orders')).findOne({ _id: Number(ctx.params.id) as never });
  if (!order) throw notFound('Order not found.');
  const { fields } = await ctx.body();
  const status = oneOf(trimmed(fields.status).toUpperCase(), FULFILMENT_STEPS.slice(1), 'status');
  const from = FULFILMENT_STEPS.indexOf(order.status as never);
  const to = FULFILMENT_STEPS.indexOf(status);
  if (from < 0)
    throw badRequest(
      `An order that is ${STATUS_LABEL[order.status].toLowerCase()} cannot move to ${STATUS_LABEL[status].toLowerCase()}.`
    );
  if (to <= from) throw badRequest('Orders can only move forward.');
  if (trimmed(fields.courier)) order.courier = trimmed(fields.courier).slice(0, 60);
  if (trimmed(fields.tracking_number))
    order.tracking_number = trimmed(fields.tracking_number).slice(0, 60);
  applyStatus(order, status, trimmed(fields.note).slice(0, 200));
  await saveOrder(order);
  await notifyStatus(order);
  return json(orderOut(order));
}

async function adminUpdateBookRequest(ctx: Ctx) {
  await requireAdmin(ctx);
  const requests = await col('book_requests');
  const request = await requests.findOne({ _id: Number(ctx.params.id) as never });
  if (!request) throw notFound('Request not found.');
  const { fields } = await ctx.body();
  const status = oneOf(
    trimmed(fields.status).toUpperCase(),
    ['SOURCING', 'CLOSED'] as const,
    'status'
  );
  const note = trimmed(fields.admin_note).slice(0, 300);
  await requests.updateOne({ _id: request._id } as never, {
    $set: { status, admin_note: note, updated_at: now() },
  });
  if (status === 'CLOSED') {
    await notify({
      userId: request.user_id,
      type: 'BOOK_AVAILABLE',
      title: 'Update on your book request',
      body: note || `Sorry, we could not source "${request.title}" right now.`,
      data: { request_id: request._id },
    });
  }
  const [out] = await bookRequestsOut(ctx, [{ ...request, status, admin_note: note }]);
  return json(out);
}

// ── Demo catalogue (first run only) ────────────────────────

const DEMO_PRODUCTS = [
  {
    title: 'Atomic Habits',
    author: 'James Clear',
    isbn: '9780735211292',
    genre: 'self-help',
    price: 499,
    mrp: 799,
    stock: 40,
    sold: 320,
  },
  {
    title: 'The Psychology of Money',
    author: 'Morgan Housel',
    isbn: '9780857197689',
    genre: 'business',
    price: 329,
    mrp: 499,
    stock: 35,
    sold: 280,
  },
  {
    title: 'Rich Dad Poor Dad',
    author: 'Robert T. Kiyosaki',
    isbn: '9781612680194',
    genre: 'business',
    price: 299,
    mrp: 499,
    stock: 50,
    sold: 410,
  },
  {
    title: 'The Alchemist',
    author: 'Paulo Coelho',
    isbn: '9780062315007',
    genre: 'fiction',
    price: 279,
    mrp: 399,
    stock: 45,
    sold: 350,
  },
  {
    title: 'Sapiens',
    author: 'Yuval Noah Harari',
    isbn: '9780062316097',
    genre: 'biography',
    price: 549,
    mrp: 799,
    stock: 20,
    sold: 190,
  },
  {
    title: 'Ikigai',
    author: 'Héctor García',
    isbn: '9780143130727',
    genre: 'self-help',
    price: 349,
    mrp: 550,
    stock: 30,
    sold: 260,
  },
  {
    title: 'Wings of Fire',
    author: 'A. P. J. Abdul Kalam',
    isbn: '9788173711466',
    genre: 'biography',
    price: 249,
    mrp: 350,
    stock: 60,
    sold: 300,
  },
  {
    title: 'Clean Code',
    author: 'Robert C. Martin',
    isbn: '9780132350884',
    genre: 'academic',
    price: 899,
    mrp: 1299,
    stock: 12,
    sold: 75,
  },
  {
    title: 'Introduction to Algorithms',
    author: 'Thomas H. Cormen',
    isbn: '9780262033848',
    genre: 'academic',
    price: 1499,
    mrp: 1999,
    stock: 8,
    sold: 40,
  },
  {
    title: 'The Silent Patient',
    author: 'Alex Michaelides',
    isbn: '9781250301697',
    genre: 'fiction',
    price: 319,
    mrp: 499,
    stock: 25,
    sold: 150,
  },
  {
    title: 'The Midnight Library',
    author: 'Matt Haig',
    isbn: '9780525559474',
    genre: 'fiction',
    price: 389,
    mrp: 599,
    stock: 18,
    sold: 120,
  },
  {
    title: 'Deep Work',
    author: 'Cal Newport',
    isbn: '9781455586691',
    genre: 'self-help',
    price: 429,
    mrp: 650,
    stock: 15,
    sold: 95,
  },
  {
    title: 'Think and Grow Rich',
    author: 'Napoleon Hill',
    isbn: '9781585424337',
    genre: 'business',
    price: 199,
    mrp: 299,
    stock: 55,
    sold: 220,
  },
  {
    title: 'The Hobbit',
    author: 'J. R. R. Tolkien',
    isbn: '9780547928227',
    genre: 'literature',
    price: 399,
    mrp: 599,
    stock: 22,
    sold: 110,
  },
  {
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    isbn: '9780141439518',
    genre: 'literature',
    price: 179,
    mrp: 250,
    stock: 30,
    sold: 85,
  },
  {
    title: 'Watchmen',
    author: 'Alan Moore',
    isbn: '9781401245252',
    genre: 'comics',
    price: 1099,
    mrp: 1499,
    stock: 6,
    sold: 30,
  },
];

const seedState = globalThis as unknown as { __bookmartStoreSeed?: Promise<void> };

async function ensureDemoProducts(): Promise<void> {
  if (!env.storeSeedDemo) return;
  seedState.__bookmartStoreSeed ??= (async () => {
    const meta = await col('meta');
    if (await meta.findOne({ _id: 'store_demo_seeded' as never })) return;
    const products = await col('store_products');
    if ((await products.countDocuments()) === 0) {
      const books = await col('books');
      const genres = await col('genres');
      for (const d of DEMO_PRODUCTS) {
        let book: Doc | null = await books.findOne({
          title: new RegExp(`^${escapeRegex(d.title)}$`, 'i'),
        });
        const genre = await genres.findOne({ slug: d.genre });
        if (!book) {
          const author = await getOrCreateAuthor(d.author);
          book = await createBook({
            title: d.title,
            author_ids: [author._id],
            genre_ids: genre ? [genre._id] : [],
            isbn_13: d.isbn,
            cover_url: `https://covers.openlibrary.org/b/isbn/${d.isbn}-L.jpg`,
            description: '',
          });
        } else if (!book.cover_url) {
          await books.updateOne({ _id: book._id } as never, {
            $set: { cover_url: `https://covers.openlibrary.org/b/isbn/${d.isbn}-L.jpg` },
          });
        }
        if (await products.findOne({ book_id: book._id } as never)) continue;
        await products.insertOne(
          withDiscount({
            _id: await nextId('store_products'),
            book_id: book._id,
            price: d.price,
            mrp: d.mrp,
            stock: d.stock,
            format: 'PAPERBACK',
            language: 'English',
            is_active: true,
            sold_count: d.sold,
            rating: 4.3 + (d.sold % 7) / 10,
            created_at: new Date(Date.now() - d.sold * 60_000),
            updated_at: now(),
          }) as never
        );
      }
    }
    await meta.updateOne(
      { _id: 'store_demo_seeded' as never },
      { $set: { at: now() } },
      { upsert: true }
    );
  })().catch((err) => {
    seedState.__bookmartStoreSeed = undefined;
    throw err;
  });
  await seedState.__bookmartStoreSeed;
}

// ── Routes ─────────────────────────────────────────────────

export const storeRoutes: Route[] = [
  ['GET', '/store/home', storeHome],
  ['GET', '/store/products', listProducts],
  ['GET', '/store/products/:id', productDetail],

  ['GET', '/store/cart', getCart],
  ['DELETE', '/store/cart', clearCart],
  ['POST', '/store/cart/items', addCartItem],
  ['PATCH', '/store/cart/items/:productId', updateCartItem],
  ['DELETE', '/store/cart/items/:productId', removeCartItem],

  ['GET', '/store/addresses', listAddresses],
  ['POST', '/store/addresses', createAddress],
  ['PATCH', '/store/addresses/:id', updateAddress],
  ['DELETE', '/store/addresses/:id', deleteAddress],

  ['GET', '/store/orders', listOrders],
  ['POST', '/store/orders', createOrder],
  ['GET', '/store/orders/:id', orderDetail],
  ['POST', '/store/orders/:id/pay', payOrder],
  ['GET', '/store/orders/:id/payment-status', paymentStatus],
  ['POST', '/store/orders/:id/cancel', cancelOrder],
  ['GET', '/store/orders/:id/tracking', orderTracking],
  ['POST', '/store/orders/:id/reorder', reorder],

  ['GET', '/store/book-requests', listBookRequests],
  ['POST', '/store/book-requests', createBookRequest],
  ['GET', '/store/book-requests/:id', bookRequestDetail],
  ['POST', '/store/book-requests/:id/cancel', cancelBookRequest],

  ['POST', '/store/admin/products', adminCreateProduct],
  ['PATCH', '/store/admin/products/:id', adminUpdateProduct],
  ['GET', '/store/admin/orders', adminListOrders],
  ['PATCH', '/store/admin/orders/:id/status', adminUpdateOrderStatus],
  ['PATCH', '/store/admin/book-requests/:id', adminUpdateBookRequest],
];
