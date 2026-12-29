import { recordActivity, syncFavoriteCounts, type ActivityField } from '../likes';
import { env } from '../env';
import { randomUUID } from 'crypto';
import { col, icontains, nextId, type Doc } from '../db';
import {
  addGenresToBook,
  findOrCreateManualBook,
  genreIdsFor,
  importFromOpenLibrary,
} from '../books';
import {
  badRequest,
  bool,
  forbidden,
  int,
  json,
  list,
  money,
  notFound,
  num,
  oneOf,
  pageParams,
  paginated,
  trimmed,
  type Body,
  type Ctx,
} from '../http';
import { deleteImage, saveImage } from '../media';
import { notify } from '../notify';
import {
  conditionsAtLeast,
  isBoosted,
  listingOut,
  listingsOut,
  notificationsOut,
} from '../serialize';
import type { Route } from '../router';

const CONDITIONS = ['NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'] as const;
const STATUSES = ['AVAILABLE', 'PENDING', 'SOLD'] as const;
const IMAGE_FIELDS: Record<string, string> = {
  front_cover: 'FRONT_COVER',
  back_cover: 'BACK_COVER',
  spine: 'SPINE',
  middle_page: 'MIDDLE_PAGE',
  damage_1: 'DAMAGE_1',
  damage_2: 'DAMAGE_2',
};
const REQUIRED_IMAGES = ['front_cover', 'back_cover', 'spine', 'middle_page'];
const DEFAULT_RADIUS_KM = 10;
const MAX_RADIUS_KM = 100;

async function getListing(id: number): Promise<Doc> {
  const listing = await (await col('listings')).findOne({ _id: id as never });
  if (!listing) throw notFound('No BookListing matches the given query.');
  return listing;
}

function point(lat: number | null | undefined, lng: number | null | undefined) {
  if (lat == null || lng == null) return null;
  return { type: 'Point', coordinates: [lng, lat] };
}

function readLatLng(fields: Doc) {
  const lat = num(fields.latitude, 'latitude');
  const lng = num(fields.longitude, 'longitude');
  if (lat !== undefined && (lat < -90 || lat > 90))
    throw badRequest({ latitude: 'Latitude must be between -90 and 90.' });
  if (lng !== undefined && (lng < -180 || lng > 180))
    throw badRequest({ longitude: 'Longitude must be between -180 and 180.' });
  return { lat, lng };
}

function genreInput(fields: Doc): string[] {
  return [
    ...list(fields.genre),
    ...list(fields.genres),
    ...list(fields.category),
    ...list(fields.categories),
  ];
}

/** Resolves the catalog book from book_id / openlibrary_key / title+author. */
async function resolveBook(fields: Doc): Promise<Doc | null> {
  const bookId = int(fields.book_id, 'book_id');
  const olKey = trimmed(fields.openlibrary_key);
  const title = trimmed(fields.title);
  const author = trimmed(fields.author);
  const genres = genreInput(fields);
  let book: Doc | null = null;
  if (bookId !== undefined) {
    book = await (await col('books')).findOne({ _id: bookId as never });
    if (!book) throw badRequest({ book_id: 'No book found with the provided book_id.' });
  } else if (olKey) {
    book = (await importFromOpenLibrary(olKey, genres)).book;
  } else if (title || author) {
    if (!title || !author)
      throw badRequest("To use a manual book you must provide both 'title' and 'author'.");
    book = await findOrCreateManualBook(title, author);
  }
  if (book && genres.length) await addGenresToBook(book, await genreIdsFor(genres));
  return book;
}

async function saveListingImages(body: Body, existing: Doc[] = []): Promise<Doc[]> {
  const images = [...existing];
  for (const [field, label] of Object.entries(IMAGE_FIELDS)) {
    const file = body.files[field];
    if (!file) continue;
    const path = await saveImage(file, field);
    for (const old of images.filter((img) => img.label === label)) await deleteImage(old.path);
    const kept = images.filter((img) => img.label !== label);
    kept.push({ id: await nextId('listing_images'), label, path, created_at: new Date() });
    images.splice(0, images.length, ...kept);
  }
  return images;
}

/** Tells people whose open "wanted" request matches a new listing. */
async function notifyMatchingRequirements(listing: Doc, book: Doc) {
  const reqs = await (
    await col('requirements')
  )
    .find({
      status: 'ACTIVE',
      user_id: { $ne: listing.seller_id },
      $or: [{ book_id: book._id }, { book_id: null, book_title: icontains(book.title) }],
    })
    .limit(50)
    .toArray();
  for (const r of reqs) {
    if (!conditionsAtLeast(r.preferred_condition).includes(listing.condition)) continue;
    if (r.min_price != null && listing.price < r.min_price) continue;
    if (r.max_price != null && listing.price > r.max_price) continue;
    await notify({
      userId: r.user_id,
      type: 'NEW_LISTING',
      title: 'A book you wanted is available 📚',
      body: `"${book.title}" was just listed for ₹${money(listing.price)}.`,
      listingId: listing._id,
      triggerUserId: listing.seller_id,
    });
  }
}

// ── Listings ───────────────────────────────────────────────

async function listingFilter(ctx: Ctx): Promise<Doc> {
  const q = ctx.query;
  const filter: Doc = {};
  if (q.get('condition')) filter.condition = q.get('condition');
  // Listings removed by an admin never show publicly.
  filter.status =
    q.get('status') && q.get('status') !== 'REMOVED' ? q.get('status') : { $ne: 'REMOVED' };
  const bookId = int(q.get('book') ?? undefined, 'book');
  if (bookId !== undefined) filter.book_id = bookId;
  const sellerId = int(q.get('seller') ?? undefined, 'seller');
  if (sellerId !== undefined) filter.seller_id = sellerId;

  const bookConditions: Doc[] = [];
  const genre = trimmed(q.get('genre'));
  if (genre) {
    const g = await (await col('genres')).findOne({ slug: genre });
    bookConditions.push({ genre_ids: g?._id ?? -1 });
  }
  const authorId = int(q.get('author') ?? undefined, 'author');
  if (authorId !== undefined) bookConditions.push({ author_ids: authorId });
  const tag = trimmed(q.get('tag'));
  if (tag) {
    const t = await (await col('tags')).findOne({ slug: tag });
    bookConditions.push({ tags: t?.name ?? '\u0000' });
  }
  const search = trimmed(q.get('search'));
  if (search) {
    const rx = icontains(search);
    const authorIds = (
      await (await col('authors')).find({ name: rx }).project({ _id: 1 }).toArray()
    ).map((a) => a._id);
    bookConditions.push({ $or: [{ title: rx }, { author_ids: { $in: authorIds } }] });
  }
  if (bookConditions.length) {
    const ids = await (await col('books')).distinct('_id', { $and: bookConditions });
    filter.book_id =
      bookId !== undefined ? (ids.includes(bookId as never) ? bookId : -1) : { $in: ids };
  }

  const collegeId = int(q.get('college') ?? undefined, 'college');
  if (collegeId !== undefined) {
    const sellerIds = await (
      await col('users')
    ).distinct('_id', { 'profile.college_id': collegeId });
    filter.seller_id =
      sellerId !== undefined
        ? sellerIds.includes(sellerId as never)
          ? sellerId
          : -1
        : { $in: sellerIds };
  }
  const minPrice = num(q.get('min_price') ?? undefined, 'min_price');
  const maxPrice = num(q.get('max_price') ?? undefined, 'max_price');
  if (minPrice !== undefined || maxPrice !== undefined) {
    filter.price = {};
    if (minPrice !== undefined) filter.price.$gte = minPrice;
    if (maxPrice !== undefined) filter.price.$lte = maxPrice;
  }
  return filter;
}

function listingSort(ordering: string | null): Doc {
  const o = ordering ?? '-created_at';
  const field = o.replace(/^-/, '');
  if (!['price', 'created_at'].includes(field)) return { created_at: -1 };
  return { [field]: o.startsWith('-') ? -1 : 1, _id: -1 };
}

async function listListings(ctx: Ctx) {
  const listings = await col('listings');
  const filter = await listingFilter(ctx);
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    listings
      .find(filter)
      .sort(listingSort(ctx.query.get('ordering')))
      .skip(skip)
      .limit(size)
      .toArray(),
    listings.countDocuments(filter),
  ]);
  return json(paginated(ctx, await listingsOut(ctx, items), count, page, size));
}

async function createListing(ctx: Ctx) {
  const user = await ctx.user();
  const body = await ctx.body();
  const { fields } = body;

  const price = num(fields.price, 'price');
  if (price === undefined) throw badRequest({ price: 'This field is required.' });
  if (price < 0) throw badRequest({ price: 'Price cannot be negative.' });
  const condition = oneOf(fields.condition, CONDITIONS, 'condition');
  const missing = REQUIRED_IMAGES.filter((f) => !body.files[f]);
  if (missing.length) {
    throw badRequest(Object.fromEntries(missing.map((f) => [f, 'No file was submitted.'])));
  }
  if (
    !trimmed(fields.book_id) &&
    !trimmed(fields.openlibrary_key) &&
    (!trimmed(fields.title) || !trimmed(fields.author))
  ) {
    throw badRequest(
      "To manually create/associate a book listing, you must provide both 'title' and 'author'."
    );
  }
  const { lat, lng } = readLatLng(fields);
  const book = await resolveBook(fields);
  if (!book) throw badRequest('Could not find or create the book for this listing.');

  const phone = trimmed(fields.phone_number).replace(/[\s-]/g, '');
  if (phone && !user.profile?.phone_number) {
    await (
      await col('users')
    ).updateOne({ _id: user._id }, { $set: { 'profile.phone_number': phone } });
  }

  const now = new Date();
  const listing: Doc = {
    _id: await nextId('listings'),
    book_id: book._id,
    seller_id: user._id,
    price,
    condition,
    condition_notes: trimmed(fields.condition_notes),
    status: 'AVAILABLE',
    latitude: lat ?? null,
    longitude: lng ?? null,
    is_boosted: false,
    boost_expires_at: null,
    views_count: 0,
    favorite_count: 0,
    images: await saveListingImages(body),
    created_at: now,
    updated_at: now,
  };
  const loc = point(listing.latitude, listing.longitude);
  if (loc) listing.location = loc;
  await (await col('listings')).insertOne(listing as never);
  await notifyMatchingRequirements(listing, book);
  return json(await listingOut(ctx, listing), 201);
}

async function retrieveListing(ctx: Ctx) {
  const listings = await col('listings');
  const listing = await getListing(Number(ctx.params.id));
  if (listing.status === 'REMOVED') throw notFound('This listing is no longer available.');
  if (listing.seller_id !== ctx.userId) {
    await listings.updateOne({ _id: listing._id }, { $inc: { views_count: 1 } });
    listing.views_count = (listing.views_count ?? 0) + 1;
    await recordActivity(listing, 'views');
  }
  return json(await listingOut(ctx, listing));
}

async function updateListing(ctx: Ctx) {
  const user = await ctx.user();
  const listing = await getListing(Number(ctx.params.id));
  if (listing.status === 'REMOVED')
    throw forbidden('This listing was removed by Bookmart and can no longer be changed.');
  if (listing.seller_id !== user._id)
    throw forbidden('You do not have permission to edit this listing.');
  const body = await ctx.body();
  // Blank form values mean "unchanged" (the app sends every field).
  const fields = Object.fromEntries(
    Object.entries(body.fields).filter(([, v]) => v !== '' && v !== null)
  );
  const set: Doc = { updated_at: new Date() };

  if (['book_id', 'openlibrary_key', 'title', 'author'].some((k) => k in fields)) {
    const book = await resolveBook(fields);
    if (book) set.book_id = book._id;
  } else if (genreInput(fields).length) {
    const book = await (await col('books')).findOne({ _id: listing.book_id });
    if (book) await addGenresToBook(book, await genreIdsFor(genreInput(fields)));
  }
  if ('price' in fields) {
    const price = num(fields.price, 'price')!;
    if (price < 0) throw badRequest({ price: 'Price cannot be negative.' });
    set.price = price;
  }
  if ('condition' in fields) set.condition = oneOf(fields.condition, CONDITIONS, 'condition');
  if ('condition_notes' in body.fields) set.condition_notes = trimmed(body.fields.condition_notes);
  if ('status' in fields) set.status = oneOf(fields.status, STATUSES, 'status');
  if ('latitude' in fields || 'longitude' in fields) {
    const { lat, lng } = readLatLng(fields);
    set.latitude = lat ?? listing.latitude ?? null;
    set.longitude = lng ?? listing.longitude ?? null;
  }

  let images: Doc[] = listing.images ?? [];
  const removed = list(fields.removed_image_ids)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  if (removed.length) {
    const own = new Set(images.map((img) => img.id));
    const invalid = removed.filter((id) => !own.has(id));
    if (invalid.length)
      throw badRequest({
        removed_image_ids: `Image IDs [${invalid.join(', ')}] do not belong to this listing.`,
      });
    for (const img of images.filter((i) => removed.includes(i.id))) await deleteImage(img.path);
    images = images.filter((img) => !removed.includes(img.id));
  }
  set.images = await saveListingImages(body, images);

  const listings = await col('listings');
  const update: Doc = { $set: set };
  const lat = set.latitude !== undefined ? set.latitude : listing.latitude;
  const lng = set.longitude !== undefined ? set.longitude : listing.longitude;
  const loc = point(lat, lng);
  if (loc) set.location = loc;
  else update.$unset = { location: '' };
  await listings.updateOne({ _id: listing._id }, update);
  const updated = await getListing(listing._id);

  if (set.price !== undefined && set.price < listing.price && updated.status === 'AVAILABLE') {
    const book = await (await col('books')).findOne({ _id: updated.book_id });
    const fans = await (await col('wishlist')).find({ listing_id: listing._id }).toArray();
    for (const fan of fans) {
      await notify({
        userId: fan.user_id,
        type: 'PRICE_DROP',
        title: 'Price drop on a book you saved 💸',
        body: `"${book?.title ?? 'A book'}" is now ₹${money(set.price)} (was ₹${money(listing.price)}).`,
        listingId: listing._id,
        triggerUserId: user._id,
      });
    }
  }
  return json(await listingOut(ctx, updated));
}

async function deleteListing(ctx: Ctx) {
  const user = await ctx.user();
  const listing = await getListing(Number(ctx.params.id));
  if (listing.seller_id !== user._id)
    throw forbidden('You do not have permission to delete this listing.');
  for (const img of listing.images ?? []) await deleteImage(img.path);
  await (await col('listings')).deleteOne({ _id: listing._id });
  await (await col('wishlist')).deleteMany({ listing_id: listing._id });
  await (
    await col('notifications')
  ).updateMany({ related_listing_id: listing._id }, { $set: { related_listing_id: null } });
  return json(null, 204);
}

async function nearbyListings(ctx: Ctx) {
  const q = ctx.query;
  if (q.get('lat') === null || q.get('lng') === null) {
    throw badRequest("Both 'lat' and 'lng' query parameters are required.");
  }
  const lat = num(q.get('lat'), 'lat')!;
  const lng = num(q.get('lng'), 'lng')!;
  if (lat < -90 || lat > 90) throw badRequest("'lat' must be between -90 and 90.");
  if (lng < -180 || lng > 180) throw badRequest("'lng' must be between -180 and 180.");
  // radius=any: the nearest books at any distance (the app falls back to this when
  // nothing is close, so the map never comes up empty while books exist elsewhere).
  const anyDistance = q.get('radius') === 'any';
  const radius = anyDistance
    ? null
    : (num(q.get('radius') ?? undefined, 'radius') ?? DEFAULT_RADIUS_KM);
  if (radius !== null && radius <= 0) throw badRequest("'radius' must be greater than 0.");
  if (radius !== null && radius > MAX_RADIUS_KM)
    throw badRequest(`'radius' must not exceed ${MAX_RADIUS_KM} km (or use radius=any).`);
  const condition = q.get('condition');
  if (condition && !CONDITIONS.includes(condition as never)) {
    throw badRequest(`Invalid 'condition'. Must be one of: ${CONDITIONS.join(', ')}.`);
  }
  const ordering = q.get('ordering') ?? 'distance';
  const sorts: Record<string, Doc> = {
    distance: { distance_km: 1 },
    '-distance': { distance_km: -1 },
    price: { price: 1 },
    '-price': { price: -1 },
    created_at: { created_at: 1 },
    '-created_at': { created_at: -1 },
  };
  if (!sorts[ordering])
    throw badRequest(`Invalid 'ordering'. Must be one of: ${Object.keys(sorts).join(', ')}.`);

  const match: Doc = { status: 'AVAILABLE' };
  if (condition) match.condition = condition;
  const minPrice = num(q.get('min_price') ?? undefined, 'min_price');
  const maxPrice = num(q.get('max_price') ?? undefined, 'max_price');
  if (minPrice !== undefined || maxPrice !== undefined) {
    match.price = {};
    if (minPrice !== undefined) match.price.$gte = minPrice;
    if (maxPrice !== undefined) match.price.$lte = maxPrice;
  }
  const bookConditions: Doc[] = [];
  const genre = trimmed(q.get('genre') ?? q.get('category'));
  if (genre) {
    const g = await (await col('genres')).findOne({ slug: genre });
    bookConditions.push({ genre_ids: g?._id ?? -1 });
  }
  const search = trimmed(q.get('search'));
  if (search) {
    const rx = icontains(search);
    const authorIds = (
      await (await col('authors')).find({ name: rx }).project({ _id: 1 }).toArray()
    ).map((a) => a._id);
    bookConditions.push({ $or: [{ title: rx }, { author_ids: { $in: authorIds } }] });
  }
  if (bookConditions.length)
    match.book_id = { $in: await (await col('books')).distinct('_id', { $and: bookConditions }) };

  const geoNear = {
    $geoNear: {
      near: { type: 'Point', coordinates: [lng, lat] },
      distanceField: 'distance_m',
      ...(radius !== null && { maxDistance: radius * 1000 }),
      spherical: true,
      query: match,
    },
  };
  const { page, size, skip } = pageParams(ctx);
  const listings = await col('listings');
  const [items, counted] = await Promise.all([
    listings
      .aggregate([
        geoNear,
        { $addFields: { distance_km: { $divide: ['$distance_m', 1000] } } },
        { $sort: { ...sorts[ordering], _id: 1 } },
        { $skip: skip },
        { $limit: size },
      ])
      .toArray(),
    listings.aggregate([geoNear, { $count: 'n' }]).toArray(),
  ]);
  return json(paginated(ctx, await listingsOut(ctx, items), counted[0]?.n ?? 0, page, size));
}

// ── Boosts ─────────────────────────────────────────────────

const planOut = (p: Doc) => ({
  id: p._id,
  name: p.name,
  duration_days: p.duration_days,
  price: money(p.price),
  is_active: p.is_active !== false,
});

async function listBoostPlans() {
  const plans = await (
    await col('boost_plans')
  )
    .find({ is_active: { $ne: false } })
    .sort({ price: 1 })
    .toArray();
  return json(plans.map(planOut));
}

async function boostPlanDetail(ctx: Ctx) {
  const plan = await (
    await col('boost_plans')
  ).findOne({ _id: Number(ctx.params.id) as never, is_active: { $ne: false } });
  if (!plan) throw notFound();
  return json(planOut(plan));
}

async function boostInitiate(ctx: Ctx) {
  const user = await ctx.user();
  if (!env.boostsEnabled) throw badRequest('Boosting is not available right now.');
  const listing = await getListing(Number(ctx.params.id));
  if (listing.seller_id !== user._id)
    throw forbidden('You do not have permission to boost this listing.');
  if (listing.status !== 'AVAILABLE') throw badRequest('Only available listings can be boosted.');
  if (isBoosted(listing)) throw badRequest('This listing is currently already boosted.');
  const { fields } = await ctx.body();
  const planId = int(fields.plan_id, 'plan_id');
  if (planId === undefined) throw badRequest({ plan_id: 'This field is required.' });
  const plan = await (
    await col('boost_plans')
  ).findOne({ _id: planId as never, is_active: { $ne: false } });
  if (!plan) throw badRequest('Invalid or inactive boost plan selected.');

  const gatewayId = `dummy_txn_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const order = {
    _id: await nextId('boost_orders'),
    listing_id: listing._id,
    user_id: user._id,
    plan_id: plan._id,
    status: 'PENDING',
    payment_method: trimmed(fields.payment_method) || 'UPI',
    gateway_transaction_id: gatewayId,
    amount: plan.price,
    created_at: new Date(),
    paid_at: null,
  };
  await (await col('boost_orders')).insertOne(order as never);
  return json(
    {
      order_id: order._id,
      listing_id: listing._id,
      plan: planOut(plan),
      amount: money(order.amount),
      payment_method: order.payment_method,
      payment_session: {
        gateway: 'dummy',
        order_id: order._id,
        amount: money(order.amount),
        currency: 'INR',
        gateway_order_id: gatewayId,
        payment_session_id: `sess_${randomUUID().replace(/-/g, '')}`,
        status: 'INITIATED',
      },
    },
    201
  );
}

async function boostConfirm(ctx: Ctx) {
  const user = await ctx.user();
  const orders = await col('boost_orders');
  const order = await orders.findOne({ _id: Number(ctx.params.id) as never });
  if (!order) throw notFound();
  if (order.user_id !== user._id)
    throw forbidden('You do not have permission to confirm this order.');
  const listing = await getListing(order.listing_id);
  if (order.status === 'SUCCESS') {
    return json({
      detail: 'Boost order has already been confirmed.',
      listing_id: listing._id,
      is_boosted: true,
      boost_expires_at: listing.boost_expires_at,
    });
  }
  const { fields } = await ctx.body();
  // Demo payment gateway: succeeds unless the client asks it to fail.
  if (bool(fields.force_fail)) {
    await orders.updateOne({ _id: order._id }, { $set: { status: 'FAILED' } });
    throw badRequest('Payment verification failed.');
  }
  const plan = await (await col('boost_plans')).findOne({ _id: order.plan_id });
  const expires = new Date(Date.now() + (plan?.duration_days ?? 7) * 86_400_000);
  await orders.updateOne(
    { _id: order._id },
    {
      $set: {
        status: 'SUCCESS',
        paid_at: new Date(),
        gateway_transaction_id:
          trimmed(fields.gateway_transaction_id) || order.gateway_transaction_id,
      },
    }
  );
  await (
    await col('listings')
  ).updateOne({ _id: listing._id }, { $set: { is_boosted: true, boost_expires_at: expires } });
  return json({
    detail: 'Boost payment confirmed and listing activated successfully.',
    listing_id: listing._id,
    is_boosted: true,
    boost_expires_at: expires.toISOString(),
  });
}

// ── Wishlist ───────────────────────────────────────────────

async function listWishlist(ctx: Ctx) {
  const user = await ctx.user();
  const wishlist = await col('wishlist');
  const { page, size, skip } = pageParams(ctx);
  const [rows, count] = await Promise.all([
    wishlist.find({ user_id: user._id }).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
    wishlist.countDocuments({ user_id: user._id }),
  ]);
  const listings = await (await col('listings'))
    .find({ _id: { $in: rows.map((r) => r.listing_id) } } as never)
    .toArray();
  const out = new Map((await listingsOut(ctx, listings)).map((l) => [l.id, l]));
  return json(
    paginated(
      ctx,
      rows
        .filter((r) => out.has(r.listing_id))
        .map((r) => ({ id: r._id, listing: out.get(r.listing_id), created_at: r.created_at })),
      count,
      page,
      size
    )
  );
}

async function addWishlist(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const listingId = int(fields.listing, 'listing');
  if (listingId === undefined) throw badRequest({ listing: 'This field is required.' });
  const listing = await (await col('listings')).findOne({ _id: listingId as never });
  if (!listing) throw badRequest({ listing: `Invalid pk "${listingId}" - object does not exist.` });
  const wishlist = await col('wishlist');
  // Liking twice (double tap, retry after a lost reply) returns the existing like.
  const existing = await wishlist.findOne({ user_id: user._id, listing_id: listingId });
  if (existing) {
    return json({
      id: existing._id,
      listing: listingId,
      created_at: existing.created_at,
      favorite_count: listing.favorite_count ?? 0,
    });
  }
  const row = {
    _id: await nextId('wishlist'),
    user_id: user._id,
    listing_id: listingId,
    created_at: new Date(),
  };
  try {
    await wishlist.insertOne(row as never);
  } catch (e) {
    // Two taps raced: the unique index kept one like; return it.
    if ((e as { code?: number }).code !== 11000) throw e;
    const won = await wishlist.findOne({ user_id: user._id, listing_id: listingId });
    return json({ id: won?._id, listing: listingId, created_at: won?.created_at });
  }
  const counts = await syncFavoriteCounts([listingId]);
  await recordActivity(listing, 'likes');
  const book = await (await col('books')).findOne({ _id: listing.book_id });
  await notify({
    userId: listing.seller_id,
    type: 'BUYER_INTEREST',
    title: 'New Favorite Alert ❤️',
    body: `Someone favorited your listing: '${book?.title ?? 'your book'}'.`,
    listingId,
    triggerUserId: user._id,
  });
  return json(
    {
      id: row._id,
      listing: listingId,
      created_at: row.created_at,
      favorite_count: counts?.get(listingId) ?? 1,
    },
    201
  );
}

async function wishlistEntry(ctx: Ctx) {
  const user = await ctx.user();
  const wishlist = await col('wishlist');
  const row = await wishlist.findOne({ _id: Number(ctx.params.id) as never, user_id: user._id });
  if (!row) throw notFound();
  if (ctx.method === 'DELETE') {
    await wishlist.deleteOne({ _id: row._id });
    await syncFavoriteCounts([row.listing_id]);
    return json(null, 204);
  }
  const listing = await (await col('listings')).findOne({ _id: row.listing_id });
  return json({
    id: row._id,
    listing: listing ? await listingOut(ctx, listing) : null,
    created_at: row.created_at,
  });
}

// ── Notifications ──────────────────────────────────────────

async function listNotifications(ctx: Ctx) {
  const user = await ctx.user();
  const notifications = await col('notifications');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    notifications
      .find({ user_id: user._id })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    notifications.countDocuments({ user_id: user._id }),
  ]);
  const unread = await notifications.countDocuments({ user_id: user._id, is_read: false });
  return json({
    ...paginated(ctx, await notificationsOut(ctx, items), count, page, size),
    unread_count: unread,
  });
}

async function updateNotification(ctx: Ctx) {
  const user = await ctx.user();
  const notifications = await col('notifications');
  const item = await notifications.findOne({
    _id: Number(ctx.params.id) as never,
    user_id: user._id,
  });
  if (!item) throw notFound();
  const { fields } = await ctx.body();
  const isRead = bool(fields.is_read);
  if (isRead !== undefined) {
    await notifications.updateOne({ _id: item._id }, { $set: { is_read: isRead } });
    item.is_read = isRead;
  }
  return json((await notificationsOut(ctx, [item]))[0]);
}

async function readAllNotifications(ctx: Ctx) {
  const user = await ctx.user();
  await (
    await col('notifications')
  ).updateMany({ user_id: user._id, is_read: false }, { $set: { is_read: true } });
  return json({ detail: 'All notifications marked as read.' });
}

// ── Contact ledger ─────────────────────────────────────────

const contactOut = (c: Doc) => ({
  id: c._id,
  contact_person_name: c.contact_person_name,
  book_title: c.book_title,
  deal_type: c.deal_type,
  price_recorded: money(c.price_recorded),
  transaction_date: new Date(c.created_at).toISOString().slice(0, 10),
});

async function listContacts(ctx: Ctx) {
  const user = await ctx.user();
  const contacts = await col('contacts');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    contacts.find({ user_id: user._id }).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
    contacts.countDocuments({ user_id: user._id }),
  ]);
  return json(paginated(ctx, items.map(contactOut), count, page, size));
}

async function createContact(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const name = trimmed(fields.contact_person_name);
  const title = trimmed(fields.book_title);
  const errors: Record<string, string> = {};
  if (!name) errors.contact_person_name = 'This field is required.';
  if (!title) errors.book_title = 'This field is required.';
  if (Object.keys(errors).length) throw badRequest(errors);
  const dealType = oneOf(fields.deal_type, ['BOUGHT', 'SOLD'] as const, 'deal_type');
  const price = num(fields.price_recorded, 'price_recorded');
  if (price === undefined) throw badRequest({ price_recorded: 'This field is required.' });

  // Find the listing this contact is about, so its seller gets notified.
  const listings = await col('listings');
  let listing: Doc | null = null;
  const listingId = int(fields.listing ?? fields.listing_id, 'listing');
  if (listingId !== undefined) listing = await listings.findOne({ _id: listingId as never });
  if (!listing) {
    const bookIds = await (await col('books')).distinct('_id', { title: icontains(title) });
    listing = await listings.findOne(
      { book_id: { $in: bookIds }, status: { $ne: 'SOLD' }, seller_id: { $ne: user._id } },
      { sort: { created_at: -1 } }
    );
  }

  const doc = {
    _id: await nextId('contacts'),
    user_id: user._id,
    seller_id: dealType === 'BOUGHT' && listing ? listing.seller_id : null,
    listing_id: listing?._id ?? null,
    contact_person_name: name,
    book_title: title,
    deal_type: dealType,
    price_recorded: price,
    created_at: new Date(),
  };
  await (await col('contacts')).insertOne(doc as never);
  if (dealType === 'BOUGHT' && listing) await recordActivity(listing, 'contacts');
  if (dealType === 'BOUGHT' && listing) {
    await notify({
      userId: listing.seller_id,
      type: 'BUYER_INTEREST',
      title: 'New Inquiry Received 💬',
      body: `A buyer started a WhatsApp chat about your listing: '${title}'.`,
      listingId: listing._id,
      triggerUserId: user._id,
    });
  }
  return json(contactOut(doc), 201);
}

// ── Seller analytics: real activity over time ──────────────

const IST_OFFSET_MS = 330 * 60_000; // labels in India time
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

async function sellerAnalytics(ctx: Ctx) {
  const user = await ctx.user();
  const metric = oneOf(
    ctx.query.get('metric') ?? 'views',
    ['views', 'likes', 'contacts'] as const,
    'metric'
  );
  const timeframe = oneOf(
    ctx.query.get('timeframe') ?? 'weekly',
    ['daily', 'weekly', 'monthly'] as const,
    'timeframe'
  );
  const now = Date.now();
  // Buckets, oldest first: last 24 h in 4-hour blocks, last 7 days, or last 4 weeks.
  const istNow = now + IST_OFFSET_MS;
  const todayStart = istNow - (istNow % DAY_MS) - IST_OFFSET_MS; // midnight IST, as UTC ms
  let buckets: { label: string; from: number; to: number }[];
  if (timeframe === 'daily') {
    const hourStart = now - (now % 3_600_000);
    buckets = Array.from({ length: 6 }, (_, i) => {
      const to = hourStart + 3_600_000 - (5 - i) * 4 * 3_600_000;
      const from = to - 4 * 3_600_000;
      const h = new Date(to + IST_OFFSET_MS).getUTCHours();
      const label = `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
      return { label, from, to };
    });
  } else if (timeframe === 'weekly') {
    buckets = Array.from({ length: 7 }, (_, i) => {
      const from = todayStart - (6 - i) * DAY_MS;
      return {
        label: WEEKDAYS[new Date(from + IST_OFFSET_MS).getUTCDay()],
        from,
        to: from + DAY_MS,
      };
    });
  } else {
    buckets = Array.from({ length: 4 }, (_, i) => {
      const to = todayStart + DAY_MS - (3 - i) * 7 * DAY_MS;
      return { label: `Week ${i + 1}`, from: to - 7 * DAY_MS, to };
    });
  }
  const rows = await (
    await col('listing_activity')
  )
    .find({
      seller_id: user._id,
      hour: { $gte: new Date(buckets[0].from), $lt: new Date(now + 3_600_000) },
    } as never)
    .toArray();
  const series = buckets.map((b) => ({
    label: b.label,
    value: rows
      .filter((r) => {
        const t = new Date(r.hour).getTime();
        return t >= b.from && t < b.to;
      })
      .reduce((n, r) => n + ((r[metric as ActivityField] as number) ?? 0), 0),
  }));
  return json({ metric, timeframe, series, total: series.reduce((n, p) => n + p.value, 0) });
}

export const marketplaceRoutes: Route[] = [
  ['GET', '/marketplace/listings', listListings],
  ['POST', '/marketplace/listings', createListing],
  ['GET', '/marketplace/listings/nearby', nearbyListings],
  ['GET', '/marketplace/listings/:id', retrieveListing],
  ['PATCH', '/marketplace/listings/:id', updateListing],
  ['PUT', '/marketplace/listings/:id', updateListing],
  ['DELETE', '/marketplace/listings/:id', deleteListing],
  ['POST', '/marketplace/listings/:id/boost/initiate', boostInitiate],
  ['GET', '/marketplace/boost-plans', listBoostPlans],
  ['GET', '/marketplace/boost-plans/:id', boostPlanDetail],
  ['POST', '/marketplace/boost-orders/:id/confirm', boostConfirm],
  ['GET', '/marketplace/wishlist', listWishlist],
  ['POST', '/marketplace/wishlist', addWishlist],
  ['GET', '/marketplace/wishlist/:id', wishlistEntry],
  ['DELETE', '/marketplace/wishlist/:id', wishlistEntry],
  ['GET', '/marketplace/notifications', listNotifications],
  ['POST', '/marketplace/notifications/read-all', readAllNotifications],
  ['PATCH', '/marketplace/notifications/:id', updateNotification],
  ['PUT', '/marketplace/notifications/:id', updateNotification],
  ['GET', '/marketplace/analytics', sellerAnalytics],
  ['GET', '/marketplace/contacts', listContacts],
  ['POST', '/marketplace/contacts', createContact],
];
