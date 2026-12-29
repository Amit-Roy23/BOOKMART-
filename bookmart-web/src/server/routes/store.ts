import { audit as adminAudit } from '../audit';
import { storeBanners } from '../settings';
import { isStoreAdmin } from '../seller-core';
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
import { BINDINGS, BINDING_LABEL } from '../catalogue';
import { CONDITION_LABEL, DEFECT_LABEL, DISPATCH_LABEL, IMAGE_LABEL } from '../listing-rules';
import { absoluteUrl } from '../media';
import { audit, notifySeller, requireSeller } from '../seller-core';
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
const ONLINE_OFF = 'Online payment is not available yet. Please choose cash on delivery.';
/** Demo tracking: minutes after confirmation at which each step is reached. */
const DEMO_STEP_MINUTES: Record<string, number> = {
  PACKED: 2,
  SHIPPED: 10,
  OUT_FOR_DELIVERY: 30,
  DELIVERED: 60,
};

const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'COD'] as const;
const FORMATS = BINDINGS;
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

/** Days from confirmation to delivery: the seller's dispatch time plus transit. */
const TRANSIT_DAYS = 4;
export function deliveryDaysFor(p: Doc): number {
  if (!p.seller_id) return DELIVERY_DAYS;
  const dispatch = Number(p.shipping?.dispatch_hours ?? 48);
  return Math.max(1, Math.ceil(dispatch / 24)) + TRANSIT_DAYS;
}

export async function productsOut(
  ctx: Ctx,
  products: Doc[],
  userId?: number | null
): Promise<Doc[]> {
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
  const sellers = await load(
    'sellers',
    products.map((p) => p.seller_id)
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
    const isUsed = p.listing_type === 'USED';
    const discount = !isUsed && p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    const seller = p.seller_id ? sellers.get(p.seller_id) : null;
    const images: Doc[] = p.images ?? [];
    const front = images.find((i) => i.type === 'FRONT')?.url;
    // Buyers see the actual copy for used books (§10), the catalogue cover otherwise.
    const cover = isUsed && front ? front : book.cover_url || front || null;
    const condition = p.condition ?? 'NEW';
    return {
      id: p._id,
      book_id: p.book_id,
      title: book.title ?? 'Untitled',
      subtitle: book.subtitle ?? '',
      author: authorNames.join(', '),
      authors: authorNames,
      cover_url: absoluteUrl(ctx.origin, cover),
      description: book.description ?? '',
      publisher: book.publisher ?? '',
      isbn_13: book.isbn_13 ?? null,
      edition: book.edition ?? '',
      publication_year:
        book.publication_year ??
        (book.published_date ? Number(String(book.published_date).slice(0, 4)) || null : null),
      language: p.language || book.language || 'English',
      pages: p.pages ?? book.page_count ?? null,
      genres: genreList.map((g) => ({ id: g._id, name: g.name, slug: g.slug })),
      format: p.format,
      format_label: BINDING_LABEL[p.format] ?? p.format,
      listing_type: isUsed ? 'USED' : 'NEW',
      condition,
      condition_label: CONDITION_LABEL[condition] ?? condition,
      defects: isUsed
        ? (p.defects ?? []).map((d: string) => ({ code: d, label: DEFECT_LABEL[d] ?? d }))
        : [],
      defect_description: isUsed ? (p.defect_description ?? '') : '',
      images: images.map((i) => ({
        type: i.type,
        label: IMAGE_LABEL[i.type] ?? i.type,
        url: absoluteUrl(ctx.origin, i.url),
      })),
      seller: seller
        ? { id: seller._id, name: seller.store_name, slug: seller.slug }
        : { id: null, name: 'Bookmart', slug: null },
      dispatch_label: p.seller_id ? (DISPATCH_LABEL[p.shipping?.dispatch_hours] ?? null) : null,
      price: money(p.price),
      mrp: isUsed ? null : money(p.mrp),
      original_price: isUsed ? money(p.original_price) : null,
      discount_percentage: discount,
      stock: p.stock,
      min_order_qty: p.min_order_qty ?? 1,
      in_stock: p.is_active && p.stock > 0,
      low_stock: p.stock > 0 && p.stock <= 5,
      is_active: !!p.is_active,
      sold_count: p.sold_count ?? 0,
      rating: p.rating ?? null,
      in_cart_quantity: cartQty.get(p._id) ?? 0,
      delivery_days: deliveryDaysFor(p),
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
  const type = trimmed(q.get('type')).toUpperCase();
  if (type === 'NEW') filter.listing_type = { $ne: 'USED' };
  else if (type === 'USED') filter.listing_type = 'USED';
  else if (type) throw badRequest({ type: 'Use NEW or USED.' });
  const sellerSlug = trimmed(q.get('seller'));
  if (sellerSlug) {
    const seller = await (await col('sellers')).findOne({ slug: sellerSlug } as never);
    filter.seller_id = seller ? seller._id : -1;
  }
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
    .find({
      is_active: true,
      _id: { $ne: product._id },
      book_id: { $in: relatedBooks.filter((id) => id !== product.book_id) },
    } as never)
    .sort({ sold_count: -1 })
    .limit(8)
    .toArray();
  // Other offers for the same edition (other sellers, other conditions).
  const others = await (
    await col('store_products')
  )
    .find({
      is_active: true,
      book_id: product.book_id,
      _id: { $ne: product._id },
      stock: { $gt: 0 },
    } as never)
    .sort({ price: 1 })
    .limit(10)
    .toArray();
  return json({
    ...out,
    related: await productsOut(ctx, related, ctx.userId),
    other_offers: await productsOut(ctx, others, ctx.userId),
  });
}

/** What checkout can offer: online methods only while the test gateway is switched on. */
async function storeConfig() {
  return json({
    payment_methods: env.storeTestPayments ? [...PAYMENT_METHODS] : ['COD'],
    test_payments: env.storeTestPayments,
    boosts_enabled: env.boostsEnabled,
    cod_limit: money(COD_LIMIT),
  });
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

  // Authors with books in the store, most stocked first (same section as the marketplace home).
  const authorCounts = new Map<number, number>();
  for (const b of books.values())
    for (const a of b.author_ids ?? []) authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
  const authorDocs = await load('authors', [...authorCounts.keys()]);
  const authors = [...authorDocs.values()]
    .map((a) => ({
      id: a._id,
      name: a.name,
      image_url: absoluteUrl(ctx.origin, a.image_url),
      bio: a.bio ?? '',
      books_in_store: authorCounts.get(a._id) ?? 0,
    }))
    .sort((a, b) => b.books_in_store - a.books_in_store || a.name.localeCompare(b.name))
    .slice(0, 15);

  const uid = ctx.userId;
  return json({
    authors,
    // Managed in the admin panel; the app shows them in order.
    banners: (await storeBanners(FREE_DELIVERY_ABOVE))
      .filter((b) => b.active)
      .map(({ id, title, subtitle, action }) => ({ id, title, subtitle, action })),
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
      const moq = p.min_order_qty ?? 1;
      let issue: string | null = null;
      if (available === 0) issue = 'Out of stock';
      else if (i.quantity > available) issue = `Only ${available} left`;
      else if (i.quantity < moq) issue = `Minimum order is ${moq} copies`;
      return {
        product: productJson.get(p._id),
        quantity: i.quantity,
        line_total: money(p.price * i.quantity),
        available_quantity: available,
        issue,
        _price: p.price,
        _mrp: p.listing_type === 'USED' ? p.price : p.mrp,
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
  const moq = product.min_order_qty ?? 1;
  let target = mode === 'add' ? (existing?.quantity ?? 0) + quantity : quantity;
  // Adding a book with a minimum order quantity adds at least that many copies.
  if (mode === 'add' && target < moq) target = moq;
  if (target < moq)
    throw badRequest({ quantity: `The seller's minimum order for this book is ${moq} copies.` });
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

/** Buyers can cancel until any part of the order has left a seller or the warehouse. */
function canBuyerCancel(order: Doc): boolean {
  if (!CANCELLABLE.includes(order.status)) return false;
  return (order.shipments ?? []).every((s: Doc) =>
    ['CONFIRMED', 'PACKED', 'CANCELLED'].includes(s.status)
  );
}

function shipmentOut(order: Doc, shipment: Doc, sellers: Map<number, Doc>) {
  const seller = shipment.seller_id ? sellers.get(shipment.seller_id) : null;
  return {
    id: shipment.id,
    seller: seller
      ? { id: seller._id, name: seller.store_name, slug: seller.slug }
      : { id: null, name: 'Bookmart', slug: null },
    status: shipment.status,
    status_label: STATUS_LABEL[shipment.status] ?? shipment.status,
    product_ids: shipment.product_ids,
    items_count: shipmentItems(order, shipment).reduce((n: number, i: Doc) => n + i.quantity, 0),
    courier: shipment.courier ?? null,
    tracking_number: shipment.tracking_number ?? null,
    dispatch_by: iso(shipment.dispatch_by),
    shipped_at: iso(shipment.shipped_at),
    delivered_at: iso(shipment.delivered_at),
    cancel_reason: shipment.cancel_reason ?? null,
    refund_amount: money(shipment.refund_amount ?? null),
  };
}

/** Detailed order JSON with seller names for each item and shipment. */
async function orderJson(order: Doc) {
  return orderOut(
    order,
    true,
    await load(
      'sellers',
      (order.shipments ?? []).map((s: Doc) => s.seller_id)
    )
  );
}

function orderOut(order: Doc, detailed = true, sellers: Map<number, Doc> = new Map()) {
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
    can_cancel: canBuyerCancel(order),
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
      seller_id: i.seller_id ?? null,
      seller_name: i.seller_id ? (sellers.get(i.seller_id)?.store_name ?? 'Seller') : 'Bookmart',
      listing_type: i.listing_type ?? 'NEW',
      condition: i.condition ?? 'NEW',
      condition_label: CONDITION_LABEL[i.condition ?? 'NEW'] ?? 'New',
      cancelled: (order.shipments ?? []).some(
        (s: Doc) => s.status === 'CANCELLED' && s.product_ids.includes(i.product_id)
      ),
    })),
    pricing: moneyPricing(order.pricing),
    refunded_amount: money(order.refunded_amount ?? 0),
    shipments: (order.shipments ?? []).map((s: Doc) => shipmentOut(order, s, sellers)),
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
  const days = Math.max(...order.items.map((i: Doc) => i.delivery_days ?? DELIVERY_DAYS));
  order.estimated_delivery = new Date(at.getTime() + days * 86_400_000);
  order.expires_at = null;
  order.shipments = buildShipments(order.items, at);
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
    body: `Your order ${order.order_number} is confirmed and will arrive in about ${days} days.`,
    data: { order_id: order._id },
  });
  await notifySellersOfOrder(order);
}

// ── Shipments (one per seller; Bookmart's own books are seller_id null) ──

const SHIP_STEPS = FULFILMENT_STEPS;

function buildShipments(items: Doc[], at: Date): Doc[] {
  const groups = new Map<number | null, Doc[]>();
  for (const item of items) {
    const key = item.seller_id ?? null;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()].map(([sellerId, list], i) => {
    const hours = sellerId
      ? Math.max(...list.map((x) => (x.dispatch_hours === 0 ? 12 : (x.dispatch_hours ?? 48))))
      : 24;
    return {
      id: i + 1,
      seller_id: sellerId,
      product_ids: list.map((x) => x.product_id),
      status: 'CONFIRMED',
      dispatch_by: new Date(at.getTime() + hours * 3600_000),
      courier: null,
      tracking_number: null,
      timeline: [{ status: 'CONFIRMED', note: '', at }],
    };
  });
}

/** Orders confirmed before shipments existed get one Bookmart shipment. */
function ensureShipments(order: Doc) {
  if (order.shipments || !order.confirmed_at) return;
  const status = SHIP_STEPS.includes(order.status) ? order.status : 'CANCELLED';
  order.shipments = [
    {
      id: 1,
      seller_id: null,
      product_ids: order.items.map((i: Doc) => i.product_id),
      status,
      dispatch_by: null,
      courier: order.courier ?? null,
      tracking_number: order.tracking_number ?? null,
      timeline: [{ status, note: '', at: order.confirmed_at }],
    },
  ];
}

function shipmentItems(order: Doc, shipment: Doc): Doc[] {
  return order.items.filter((i: Doc) => shipment.product_ids.includes(i.product_id));
}

function setShipmentStatus(shipment: Doc, status: string, note = '', at = now()) {
  shipment.status = status;
  shipment.timeline.push({ status, note, at });
  if (status === 'PACKED') shipment.packed_at = at;
  if (status === 'SHIPPED') shipment.shipped_at = at;
  if (status === 'DELIVERED') shipment.delivered_at = at;
  if (status === 'CANCELLED') shipment.cancelled_at = at;
}

/**
 * The order's status is the least advanced of its live shipments. Moves the order forward
 * (one timeline entry per step) and returns true when it changed.
 */
function syncOrderFromShipments(order: Doc, at = now()): boolean {
  const live = (order.shipments ?? []).filter((s: Doc) => s.status !== 'CANCELLED');
  if (!live.length) return false;
  const target = Math.min(...live.map((s: Doc) => SHIP_STEPS.indexOf(s.status)));
  const current = SHIP_STEPS.indexOf(order.status);
  if (current < 0 || target <= current) return false;
  if (live.length === 1) {
    order.courier = live[0].courier ?? order.courier ?? null;
    order.tracking_number = live[0].tracking_number ?? order.tracking_number ?? null;
  }
  for (const step of SHIP_STEPS.slice(current + 1, target + 1)) applyStatus(order, step, '', at);
  return true;
}

async function notifySellersOfOrder(order: Doc) {
  for (const shipment of order.shipments ?? []) {
    if (!shipment.seller_id) continue;
    const seller = await (await col('sellers')).findOne({ _id: shipment.seller_id } as never);
    if (!seller) continue;
    const items = shipmentItems(order, shipment);
    const copies = items.reduce((n, i) => n + i.quantity, 0);
    await notifySeller(
      seller,
      'New order to pack 📦',
      `Order ${order.order_number}: ${copies} ${copies === 1 ? 'book' : 'books'}. Dispatch by ${new Date(
        shipment.dispatch_by
      ).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}.`,
      { order_id: order._id, seller_order: 1 }
    );
  }
}

/** Partial refund when a seller cancels their part of a paid order. */
function refundShipment(order: Doc, shipment: Doc): number {
  const amount = round2(
    shipmentItems(order, shipment).reduce((s: number, i: Doc) => s + i.unit_price * i.quantity, 0)
  );
  shipment.refund_amount = amount;
  order.refunded_amount = round2((order.refunded_amount ?? 0) + amount);
  return amount;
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
  ensureShipments(order);
  if (
    order.confirmed_at &&
    FULFILMENT_STEPS.includes(order.status) &&
    order.status !== 'DELIVERED'
  ) {
    let changed = false;
    if (env.storeDemoTracking) {
      const confirmed = new Date(order.confirmed_at);
      for (const shipment of order.shipments ?? []) {
        if (shipment.status === 'CANCELLED' || shipment.status === 'DELIVERED') continue;
        // Bookmart's own warehouse moves by itself; sellers pack and ship, then the courier
        // (simulated) takes the parcel the rest of the way.
        const plan: [string, Date][] = shipment.seller_id
          ? shipment.shipped_at
            ? [
                ['OUT_FOR_DELIVERY', addMinutes(new Date(shipment.shipped_at), 20)],
                ['DELIVERED', addMinutes(new Date(shipment.shipped_at), 50)],
              ]
            : []
          : SHIP_STEPS.slice(1).map((step) => [
              step,
              addMinutes(confirmed, DEMO_STEP_MINUTES[step]),
            ]);
        for (const [step, at] of plan) {
          if (SHIP_STEPS.indexOf(step as never) <= SHIP_STEPS.indexOf(shipment.status)) continue;
          if (at > t) break;
          if (step === 'SHIPPED' && !shipment.tracking_number) {
            shipment.courier = 'Bookmart Express';
            shipment.tracking_number = `BMX${String(order._id).padStart(8, '0')}`;
          }
          setShipmentStatus(shipment, step, '', at);
          changed = true;
        }
      }
    }
    if (syncOrderFromShipments(order)) changed = true;
    if (changed) {
      await saveOrder(order);
      await notifyStatus(order);
    }
  }
  return order;
}

function applyStatus(order: Doc, status: string, note: string, at = now()) {
  order.status = status;
  if (status === 'SHIPPED' && !order.tracking_number && !((order.shipments?.length ?? 0) > 1)) {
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
    else if (quantity < (p.min_order_qty ?? 1))
      problems.push(`"${book.title}": the minimum order is ${p.min_order_qty} copies.`);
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
      cover_url: absoluteUrl(
        ctx.origin,
        (p.listing_type === 'USED' && (p.images ?? []).find((x: Doc) => x.type === 'FRONT')?.url) ||
          book.cover_url ||
          null
      ),
      format: p.format,
      unit_price: p.price,
      mrp: p.listing_type === 'USED' ? p.price : p.mrp,
      quantity,
      seller_id: p.seller_id ?? null,
      listing_type: p.listing_type === 'USED' ? 'USED' : 'NEW',
      condition: p.condition ?? 'NEW',
      sku: p.sku ?? null,
      dispatch_hours: p.seller_id ? Number(p.shipping?.dispatch_hours ?? 48) : null,
      pickup_location_id: p.shipping?.pickup_location_id ?? null,
      delivery_days: deliveryDaysFor(p),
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
  if (method !== 'COD' && !env.storeTestPayments) throw badRequest({ payment_method: ONLINE_OFF });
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
  return json(await orderJson(order), 201);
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
      order: await orderJson(order),
    });
  }
  if (!env.storeTestPayments) throw badRequest({ payment_method: ONLINE_OFF });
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
  return json({ result: outcome, order: await orderJson(order) });
}

async function paymentStatus(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const result =
    order.status === 'PAYMENT_FAILED' || order.status === 'CANCELLED'
      ? 'FAILED'
      : order.status === 'PENDING_PAYMENT'
        ? 'PENDING'
        : 'SUCCESS';
  return json({ result, order: await orderJson(order) });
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
  return json(await orderJson(await getOwnOrder(ctx)));
}

async function cancelOrder(ctx: Ctx) {
  const order = await getOwnOrder(ctx);
  const { fields } = await ctx.body();
  if (!canBuyerCancel(order)) {
    throw badRequest(
      order.status === 'CANCELLED'
        ? 'This order is already cancelled.'
        : 'Part of this order has already shipped, so it can no longer be cancelled.'
    );
  }
  if (order.payment.pending_until)
    throw badRequest(
      'A payment for this order is still being confirmed. Please try again in a moment.'
    );
  const stockTaken = ['CONFIRMED', 'PACKED'].includes(order.status);
  const liveShipments = (order.shipments ?? []).filter((s: Doc) => s.status !== 'CANCELLED');
  if (stockTaken) {
    const liveIds = new Set(liveShipments.flatMap((s: Doc) => s.product_ids));
    await releaseStock(
      order.shipments ? order.items.filter((i: Doc) => liveIds.has(i.product_id)) : order.items
    );
  }
  const reason = trimmed(fields.reason).slice(0, 200) || 'Cancelled by you.';
  for (const shipment of liveShipments) setShipmentStatus(shipment, 'CANCELLED', reason);
  order.status = 'CANCELLED';
  order.cancel_reason = reason;
  let note = reason;
  if (order.payment.status === 'SUCCESS') {
    const due = round2(order.pricing.total - (order.refunded_amount ?? 0));
    order.payment.status = 'REFUNDED';
    order.payment.refunded_at = now();
    order.refunded_amount = order.pricing.total;
    note += ` Refund of ₹${due} started to your original payment method (3–5 working days).`;
  }
  order.timeline.push(timelineEntry('CANCELLED', note));
  await saveOrder(order);
  for (const shipment of liveShipments) {
    if (!shipment.seller_id) continue;
    const seller = await (await col('sellers')).findOne({ _id: shipment.seller_id } as never);
    if (seller)
      await notifySeller(
        seller,
        'Order cancelled by the buyer',
        `Order ${order.order_number} was cancelled. Do not ship it; the stock is back in your offers.`,
        { order_id: order._id, seller_order: 1 }
      );
  }
  return json(await orderJson(order));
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
    shipments: (await orderJson(order)).shipments,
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

// ── Seller orders (each seller packs and ships their own shipment) ──

const SELLER_ORDER_GROUPS: Record<string, string[]> = {
  to_pack: ['CONFIRMED'],
  to_ship: ['PACKED'],
  shipped: ['SHIPPED', 'OUT_FOR_DELIVERY'],
  delivered: ['DELIVERED'],
  cancelled: ['CANCELLED'],
  all: [...SHIP_STEPS, 'CANCELLED'],
};
const PAYOUT_HOLD_DAYS = 7;

/** Brings a seller's open orders up to date (demo courier steps). */
async function refreshSellerOrders(sellerId: number) {
  const open = await (
    await col('orders')
  )
    .find({
      shipments: {
        $elemMatch: { seller_id: sellerId, status: { $in: ['SHIPPED', 'OUT_FOR_DELIVERY'] } },
      },
    } as never)
    .limit(200)
    .toArray();
  for (const o of open) await refreshOrder(o);
}

function sellerShipmentOut(order: Doc, shipment: Doc, sellerId: number) {
  const items = shipmentItems(order, shipment);
  const gross = round2(items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0));
  const overdue =
    ['CONFIRMED', 'PACKED'].includes(shipment.status) &&
    shipment.dispatch_by &&
    new Date(shipment.dispatch_by) < now();
  return {
    order_id: order._id,
    order_number: order.order_number,
    seller_id: sellerId,
    shipment_id: shipment.id,
    status: shipment.status,
    status_label: STATUS_LABEL[shipment.status] ?? shipment.status,
    placed_at: iso(order.created_at),
    confirmed_at: iso(order.confirmed_at),
    dispatch_by: iso(shipment.dispatch_by),
    is_overdue: !!overdue,
    payment_method: order.payment?.method,
    payment_label:
      order.payment?.method === 'COD' ? 'Cash on delivery (collected by courier)' : 'Prepaid',
    buyer: {
      name: order.address?.full_name ?? '',
      phone: order.address?.phone ?? '',
    },
    address: order.address,
    items: items.map((i) => ({
      product_id: i.product_id,
      title: i.title,
      author: i.author,
      cover_url: i.cover_url,
      sku: i.sku ?? null,
      condition_label: CONDITION_LABEL[i.condition ?? 'NEW'] ?? 'New',
      listing_type: i.listing_type ?? 'NEW',
      quantity: i.quantity,
      unit_price: money(i.unit_price),
      line_total: money(i.unit_price * i.quantity),
    })),
    items_count: items.reduce((n, i) => n + i.quantity, 0),
    total: money(gross),
    courier: shipment.courier ?? null,
    tracking_number: shipment.tracking_number ?? null,
    cancel_reason: shipment.cancel_reason ?? null,
    timeline: (shipment.timeline ?? []).map((t: Doc) => ({
      status: t.status,
      label: STATUS_LABEL[t.status] ?? t.status,
      note: t.note ?? '',
      at: iso(t.at),
    })),
    can_pack: shipment.status === 'CONFIRMED',
    can_ship: shipment.status === 'PACKED',
    can_deliver: ['SHIPPED', 'OUT_FOR_DELIVERY'].includes(shipment.status),
    can_cancel: ['CONFIRMED', 'PACKED'].includes(shipment.status),
  };
}

async function listSellerOrders(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const group = trimmed(ctx.query.get('status')).toLowerCase() || 'all';
  const statuses = SELLER_ORDER_GROUPS[group];
  if (!statuses)
    throw badRequest({ status: `Use one of: ${Object.keys(SELLER_ORDER_GROUPS).join(', ')}.` });
  await refreshSellerOrders(seller._id);
  const filter = {
    shipments: { $elemMatch: { seller_id: seller._id, status: { $in: statuses } } },
  };
  const { page, size, skip } = pageParams(ctx);
  const orders = await col('orders');
  const sort: Record<string, 1 | -1> = ['to_pack', 'to_ship'].includes(group)
    ? { confirmed_at: 1 }
    : { created_at: -1 };
  const [count, docs] = await Promise.all([
    orders.countDocuments(filter as never),
    orders
      .find(filter as never)
      .sort(sort)
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const results = docs.map((o) =>
    sellerShipmentOut(
      o,
      o.shipments.find((sh: Doc) => sh.seller_id === seller._id),
      seller._id
    )
  );
  return json(paginated(ctx, results, count, page, size));
}

async function getSellerShipment(ctx: Ctx, seller: Doc) {
  const order = await (await col('orders')).findOne({ _id: Number(ctx.params.id) } as never);
  const shipment = order?.shipments?.find((sh: Doc) => sh.seller_id === seller._id);
  if (!order || !shipment) throw notFound('Order not found.');
  await refreshOrder(order);
  return { order, shipment: order.shipments.find((sh: Doc) => sh.seller_id === seller._id) };
}

async function sellerOrderDetail(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const { order, shipment } = await getSellerShipment(ctx, seller);
  return json(sellerShipmentOut(order, shipment, seller._id));
}

async function sellerOrderAction(ctx: Ctx, action: 'pack' | 'ship' | 'deliver' | 'cancel') {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const { order, shipment } = await getSellerShipment(ctx, seller);
  const { fields } = await ctx.body();
  const at = now();
  if (order.status === 'CANCELLED' || shipment.status === 'CANCELLED')
    throw badRequest('This order has been cancelled. Do not ship it.');
  if (action === 'pack') {
    if (shipment.status !== 'CONFIRMED') throw badRequest('This order is already packed.');
    setShipmentStatus(shipment, 'PACKED', 'Packed by the seller.', at);
  } else if (action === 'ship') {
    if (shipment.status === 'CONFIRMED')
      throw badRequest('Mark the order as packed before shipping it.');
    if (shipment.status !== 'PACKED') throw badRequest('This order has already shipped.');
    const courier = trimmed(fields.courier);
    const tracking = trimmed(fields.tracking_number);
    const errors: Record<string, string> = {};
    if (courier.length < 2) errors.courier = 'Enter the courier name.';
    if (!/^[A-Za-z0-9-]{5,40}$/.test(tracking))
      errors.tracking_number = 'Enter the tracking / AWB number (5–40 letters or digits).';
    if (fields.package_confirmed !== true)
      errors.package_confirmed = 'Confirm the final package weight and size match the listing.';
    if (Object.keys(errors).length) throw badRequest(errors);
    shipment.courier = courier.slice(0, 60);
    shipment.tracking_number = tracking;
    setShipmentStatus(shipment, 'SHIPPED', `Shipped with ${shipment.courier} (${tracking}).`, at);
  } else if (action === 'deliver') {
    if (!['SHIPPED', 'OUT_FOR_DELIVERY'].includes(shipment.status))
      throw badRequest('Only shipped orders can be marked delivered.');
    setShipmentStatus(shipment, 'DELIVERED', 'Delivery confirmed by the seller.', at);
  } else {
    if (!['CONFIRMED', 'PACKED'].includes(shipment.status))
      throw badRequest('Shipped orders cannot be cancelled.');
    const reason = trimmed(fields.reason);
    if (reason.length < 5)
      throw badRequest({ reason: 'Tell the buyer why (at least 5 characters).' });
    shipment.cancel_reason = reason.slice(0, 200);
    setShipmentStatus(
      shipment,
      'CANCELLED',
      `Cancelled by the seller: ${shipment.cancel_reason}`,
      at
    );
    const live = order.shipments.filter((sh: Doc) => sh.status !== 'CANCELLED');
    if (!live.length) {
      // Nothing left to deliver: the whole order is cancelled and fully refunded.
      order.status = 'CANCELLED';
      order.cancel_reason = `The seller could not fulfil your order: ${shipment.cancel_reason}`;
      let note = order.cancel_reason;
      if (order.payment.status === 'SUCCESS') {
        order.payment.status = 'REFUNDED';
        order.payment.refunded_at = at;
        order.refunded_amount = order.pricing.total;
        note += ` Refund of ₹${order.pricing.total} started (3–5 working days).`;
      }
      order.timeline.push(timelineEntry('CANCELLED', note, at));
    } else {
      const amount = refundShipment(order, shipment);
      const paid = order.payment.status === 'SUCCESS';
      order.timeline.push(
        timelineEntry(
          order.status,
          `${shipmentItems(order, shipment)
            .map((i) => `"${i.title}"`)
            .join(', ')} cancelled by the seller. ${
            paid ? `Refund of ₹${amount} started.` : `₹${amount} less to pay on delivery.`
          }`,
          at
        )
      );
    }
    await notify({
      userId: order.user_id,
      type: 'ORDER_UPDATE',
      title: 'Part of your order was cancelled',
      body: `${seller.store_name} cancelled their items in order ${order.order_number}: ${shipment.cancel_reason}`,
      data: { order_id: order._id },
    });
  }
  const moved = syncOrderFromShipments(order, at);
  await saveOrder(order);
  if (moved) await notifyStatus(order);
  for (const item of shipmentItems(order, shipment))
    await audit({
      listingId: item.product_id,
      sellerId: seller._id,
      actorId: user._id,
      actorRole: 'SELLER',
      action: `ORDER_${action.toUpperCase()}`,
      note: order.order_number,
    });
  return json(sellerShipmentOut(order, shipment, seller._id));
}

export async function sellerOrderStats(sellerId: number) {
  await refreshSellerOrders(sellerId);
  const orders = await (
    await col('orders')
  )
    .find({ 'shipments.seller_id': sellerId } as never)
    .project({ shipments: 1, items: 1, confirmed_at: 1 })
    .toArray();
  const stats = {
    to_pack: 0,
    to_ship: 0,
    in_transit: 0,
    delivered: 0,
    cancelled: 0,
    overdue: 0,
    sales_total: '0.00',
    pending_total: '0.00',
  };
  let sales = 0;
  let pending = 0;
  const t = now();
  for (const o of orders) {
    const sh = o.shipments.find((x: Doc) => x.seller_id === sellerId);
    const gross = shipmentItems(o, sh).reduce(
      (sum: number, i: Doc) => sum + i.unit_price * i.quantity,
      0
    );
    if (sh.status === 'CONFIRMED') stats.to_pack++;
    else if (sh.status === 'PACKED') stats.to_ship++;
    else if (['SHIPPED', 'OUT_FOR_DELIVERY'].includes(sh.status)) stats.in_transit++;
    else if (sh.status === 'DELIVERED') stats.delivered++;
    else if (sh.status === 'CANCELLED') stats.cancelled++;
    if (
      ['CONFIRMED', 'PACKED'].includes(sh.status) &&
      sh.dispatch_by &&
      new Date(sh.dispatch_by) < t
    )
      stats.overdue++;
    if (sh.status === 'DELIVERED') sales += gross;
    else if (sh.status !== 'CANCELLED') pending += gross;
  }
  stats.sales_total = money(sales)!;
  stats.pending_total = money(pending)!;
  return stats;
}

async function sellerEarnings(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  await refreshSellerOrders(seller._id);
  const fee = env.storeSellerFeePercent;
  const orders = await (
    await col('orders')
  )
    .find({ 'shipments.seller_id': seller._id } as never)
    .sort({ created_at: -1 })
    .limit(300)
    .toArray();
  const t = now();
  let available = 0;
  let onHold = 0;
  let inProgress = 0;
  const lines = [];
  for (const o of orders) {
    const sh = o.shipments.find((x: Doc) => x.seller_id === seller._id);
    if (sh.status === 'CANCELLED') continue;
    const gross = round2(
      shipmentItems(o, sh).reduce((sum: number, i: Doc) => sum + i.unit_price * i.quantity, 0)
    );
    const feeAmount = round2((gross * fee) / 100);
    const net = round2(gross - feeAmount);
    let state: 'IN_PROGRESS' | 'ON_HOLD' | 'AVAILABLE' = 'IN_PROGRESS';
    let releaseAt: Date | null = null;
    if (sh.status === 'DELIVERED') {
      releaseAt = new Date(
        new Date(sh.delivered_at ?? o.updated_at).getTime() + PAYOUT_HOLD_DAYS * 86_400_000
      );
      state = releaseAt <= t ? 'AVAILABLE' : 'ON_HOLD';
    }
    if (state === 'AVAILABLE') available += net;
    else if (state === 'ON_HOLD') onHold += net;
    else inProgress += net;
    lines.push({
      order_id: o._id,
      order_number: o.order_number,
      status: sh.status,
      status_label: STATUS_LABEL[sh.status],
      gross: money(gross),
      fee: money(feeAmount),
      net: money(net),
      state,
      release_at: iso(releaseAt),
      date: iso(o.confirmed_at ?? o.created_at),
    });
  }
  return json({
    fee_percent: fee,
    hold_days: PAYOUT_HOLD_DAYS,
    available: money(available),
    on_hold: money(onHold),
    in_progress: money(inProgress),
    has_payout_method: !!seller.payout,
    lines,
  });
}

/** Public store page of a seller. */
async function sellerStorefront(ctx: Ctx) {
  const seller = await (await col('sellers')).findOne({ slug: ctx.params.slug } as never);
  if (!seller || seller.status !== 'ACTIVE') throw notFound('Store not found.');
  const products = await col('store_products');
  const filter = { seller_id: seller._id, is_active: true };
  const { page, size, skip } = pageParams(ctx);
  const [count, docs, soldAgg] = await Promise.all([
    products.countDocuments(filter as never),
    products
      .find(filter as never)
      .sort({ sold_count: -1, _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    products
      .aggregate([
        { $match: { seller_id: seller._id } },
        { $group: { _id: null, n: { $sum: '$sold_count' } } },
      ])
      .toArray(),
  ]);
  return json({
    seller: {
      id: seller._id,
      name: seller.store_name,
      slug: seller.slug,
      description: seller.description ?? '',
      joined_at: iso(seller.created_at),
      city: (seller.pickup_locations ?? []).find((p: Doc) => p.is_default)?.city ?? '',
      books_sold: soldAgg[0]?.n ?? 0,
      active_listings: count,
      trusted: seller.trust_level === 'TRUSTED',
    },
    products: paginated(ctx, await productsOut(ctx, docs, ctx.userId), count, page, size),
  });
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

// ── Store admin (see isStoreAdmin) ─────────────────────────

async function requireAdmin(ctx: Ctx): Promise<Doc> {
  const user = await ctx.user();
  if (!isStoreAdmin(user)) throw forbidden('Only Bookmart admins can do this.');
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
  const admin = await requireAdmin(ctx);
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
  if (await products.findOne({ book_id: bookId, seller_id: null } as never))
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
  await adminAudit(
    admin,
    'product.create',
    { type: 'product', id: doc._id, label: String(out?.title ?? '') },
    { price: doc.price, stock: doc.stock }
  );
  return json(out, 201);
}

async function adminUpdateProduct(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const product = await getProduct(Number(ctx.params.id), false);
  if (product.seller_id)
    throw badRequest('This is a seller offer. Review it through /store/admin/reviews instead.');
  const { fields } = await ctx.body();
  const updates = readProductFields(fields, true);
  const merged = withDiscount({ ...product, ...updates, updated_at: now() });
  await (await col('store_products')).replaceOne({ _id: product._id } as never, merged);
  if (product.stock <= 0 || !product.is_active) await matchBookRequests(merged);
  const [out] = await productsOut(ctx, [merged]);
  await adminAudit(
    admin,
    'product.update',
    { type: 'product', id: product._id, label: String(out?.title ?? '') },
    updates
  );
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
  return json(paginated(ctx, await Promise.all(docs.map((o) => orderJson(o))), count, page, size));
}

async function adminUpdateOrderStatus(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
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
  ensureShipments(order);
  for (const shipment of order.shipments ?? []) {
    if (shipment.status === 'CANCELLED') continue;
    for (const step of SHIP_STEPS.slice(SHIP_STEPS.indexOf(shipment.status) + 1, to + 1))
      setShipmentStatus(shipment, step, 'Updated by Bookmart.');
  }
  applyStatus(order, status, trimmed(fields.note).slice(0, 200));
  await saveOrder(order);
  await notifyStatus(order);
  await adminAudit(
    admin,
    'order.status',
    { type: 'order', id: order._id, label: String(order.order_number ?? order._id) },
    { status }
  );
  return json(await orderJson(order));
}

async function adminUpdateBookRequest(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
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
  await adminAudit(
    admin,
    'book_request.' + status.toLowerCase(),
    { type: 'book_request', id: request._id, label: request.title },
    note ? { note } : {}
  );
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
  if (!env.storeSeedDemo) return retireDemoProducts();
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

/**
 * A live store must not sell books it does not have. If demo books were added to
 * this database earlier (for example by a development run), hide them once when
 * demo data is turned off. Only Bookmart's own products for the demo titles are
 * hidden (sellers' offers are untouched), and they are deactivated, not deleted,
 * so past orders still show them. It runs once; products added later are safe.
 */
async function retireDemoProducts(): Promise<void> {
  seedState.__bookmartStoreSeed ??= (async () => {
    const meta = await col('meta');
    if (!(await meta.findOne({ _id: 'store_demo_seeded' as never }))) return;
    if (await meta.findOne({ _id: 'store_demo_retired' as never })) return;
    const titles = DEMO_PRODUCTS.map((d) => new RegExp(`^${escapeRegex(d.title)}$`, 'i'));
    const bookIds = (
      await (await col('books')).find({ title: { $in: titles } } as never).toArray()
    ).map((b) => b._id);
    const result = await (
      await col('store_products')
    ).updateMany(
      {
        book_id: { $in: bookIds },
        $or: [{ seller_id: { $exists: false } }, { seller_id: null }],
      } as never,
      { $set: { is_active: false, updated_at: now() } }
    );
    await meta.updateOne(
      { _id: 'store_demo_retired' as never },
      { $set: { at: now(), products: result.modifiedCount } },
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
  ['GET', '/store/config', storeConfig],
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

  ['GET', '/store/sellers/:slug', sellerStorefront],
  ['GET', '/store/seller/orders', listSellerOrders],
  ['GET', '/store/seller/orders/:id', sellerOrderDetail],
  ['POST', '/store/seller/orders/:id/pack', (ctx) => sellerOrderAction(ctx, 'pack')],
  ['POST', '/store/seller/orders/:id/ship', (ctx) => sellerOrderAction(ctx, 'ship')],
  ['POST', '/store/seller/orders/:id/deliver', (ctx) => sellerOrderAction(ctx, 'deliver')],
  ['POST', '/store/seller/orders/:id/cancel', (ctx) => sellerOrderAction(ctx, 'cancel')],
  ['GET', '/store/seller/earnings', sellerEarnings],
];
