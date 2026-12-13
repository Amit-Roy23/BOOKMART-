import { col, icontains, nextId, type Doc } from '../db';
import {
  badRequest,
  forbidden,
  int,
  json,
  notFound,
  num,
  oneOf,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import { genreOut, listingsOut, reportsOut, requirementsOut, sellerReviewsOut } from '../serialize';
import type { Route } from '../router';

// ── Requirements ("wanted" books) ──────────────────────────

const REQ_CONDITIONS = ['NEW', 'LIKE_NEW', 'GOOD', 'ACCEPTABLE'] as const;
const REQ_STATUSES = ['ACTIVE', 'FULFILLED', 'CANCELLED'] as const;

async function readRequirement(fields: Doc, existing?: Doc): Promise<Doc> {
  const out: Doc = {};
  const bookId = int(fields.book_id, 'book_id');
  if (bookId !== undefined) {
    const book = await (await col('books')).findOne({ _id: bookId as never });
    if (!book) throw badRequest({ book_id: 'No book found with the provided book_id.' });
    out.book_id = bookId;
    if (!trimmed(fields.book_title)) out.book_title = book.title;
  }
  if ('book_title' in fields && trimmed(fields.book_title))
    out.book_title = trimmed(fields.book_title);
  else if ('book_title' in fields && existing)
    throw badRequest({ book_title: 'Book title is required.' });
  if (out.book_title && out.book_title.length > 255) {
    throw badRequest({ book_title: 'Book title must not exceed 255 characters.' });
  }
  if ('preferred_condition' in fields) {
    out.preferred_condition = oneOf(
      fields.preferred_condition,
      REQ_CONDITIONS,
      'preferred_condition'
    );
  }
  for (const field of ['min_price', 'max_price'] as const) {
    if (field in fields) {
      const value = num(fields[field], field) ?? null;
      if (value !== null && value < 0) throw badRequest({ [field]: 'Price cannot be negative.' });
      out[field] = value;
    }
  }
  const min = 'min_price' in out ? out.min_price : existing?.min_price;
  const max = 'max_price' in out ? out.max_price : existing?.max_price;
  if (min != null && max != null && max < min) {
    throw badRequest({
      max_price: 'Maximum price must be greater than or equal to minimum price.',
    });
  }
  if ('notes' in fields) out.notes = trimmed(fields.notes);
  if ('status' in fields) out.status = oneOf(fields.status, REQ_STATUSES, 'status');
  for (const field of ['latitude', 'longitude'] as const) {
    if (field in fields) out[field] = num(fields[field], field) ?? null;
  }
  return out;
}

function withLocation(doc: Doc): Doc {
  if (doc.latitude != null && doc.longitude != null) {
    doc.location = { type: 'Point', coordinates: [doc.longitude, doc.latitude] };
  }
  return doc;
}

function requirementListFilter(ctx: Ctx, base: Doc): Doc {
  const filter: Doc = { ...base };
  const q = ctx.query;
  const search = trimmed(q.get('search'));
  if (search) filter.book_title = icontains(search);
  if (q.get('condition')) filter.preferred_condition = q.get('condition');
  if (q.get('status')) filter.status = q.get('status');
  const min = num(q.get('min_price') ?? undefined, 'min_price');
  const max = num(q.get('max_price') ?? undefined, 'max_price');
  if (min !== undefined) filter.min_price = { $gte: min };
  if (max !== undefined) filter.max_price = { $lte: max };
  return filter;
}

async function listRequirements(ctx: Ctx) {
  const reqs = await col('requirements');
  const filter = requirementListFilter(ctx, { status: 'ACTIVE' });
  const sort = ctx.query.get('ordering') === 'created_at' ? { created_at: 1 } : { created_at: -1 };
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reqs
      .find(filter)
      .sort(sort as Doc)
      .skip(skip)
      .limit(size)
      .toArray(),
    reqs.countDocuments(filter),
  ]);
  return json(paginated(ctx, await requirementsOut(ctx, items), count, page, size));
}

async function createRequirement(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const data = await readRequirement(fields);
  if (!data.book_title) throw badRequest("You must provide either 'book_id' or 'book_title'.");
  const now = new Date();
  const doc = withLocation({
    _id: await nextId('requirements'),
    user_id: user._id,
    book_id: data.book_id ?? null,
    book_title: data.book_title,
    preferred_condition: data.preferred_condition ?? 'GOOD',
    min_price: data.min_price ?? null,
    max_price: data.max_price ?? null,
    notes: data.notes ?? '',
    status: 'ACTIVE',
    latitude: data.latitude ?? null,
    longitude: data.longitude ?? null,
    created_at: now,
    updated_at: now,
  });
  await (await col('requirements')).insertOne(doc as never);
  return json((await requirementsOut(ctx, [doc]))[0], 201);
}

async function myRequirements(ctx: Ctx) {
  const user = await ctx.user();
  const reqs = await col('requirements');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reqs.find({ user_id: user._id }).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
    reqs.countDocuments({ user_id: user._id }),
  ]);
  return json(paginated(ctx, await requirementsOut(ctx, items), count, page, size));
}

async function requirementDetail(ctx: Ctx) {
  const reqs = await col('requirements');
  const req = await reqs.findOne({ _id: Number(ctx.params.id) as never });
  if (!req) throw notFound();
  if (ctx.method === 'GET') return json((await requirementsOut(ctx, [req]))[0]);

  const user = await ctx.user();
  if (req.user_id !== user._id)
    throw forbidden('You do not have permission to modify this requirement.');
  if (ctx.method === 'DELETE') {
    await reqs.deleteOne({ _id: req._id });
    return json(null, 204);
  }
  const { fields } = await ctx.body();
  const data = await readRequirement(fields, req);
  const merged = withLocation({ ...req, ...data, updated_at: new Date() });
  const update: Doc = { $set: { ...data, updated_at: merged.updated_at } };
  if (merged.location) update.$set.location = merged.location;
  else update.$unset = { location: '' };
  await reqs.updateOne({ _id: req._id }, update);
  return json((await requirementsOut(ctx, [merged]))[0]);
}

async function nearbyRequirements(ctx: Ctx) {
  await ctx.user();
  const q = ctx.query;
  if (q.get('lat') === null || q.get('lng') === null)
    throw badRequest('lat and lng are required query parameters.');
  const lat = num(q.get('lat'), 'lat')!;
  const lng = num(q.get('lng'), 'lng')!;
  if (lat < -90 || lat > 90) throw badRequest('lat must be between -90 and 90.');
  if (lng < -180 || lng > 180) throw badRequest('lng must be between -180 and 180.');
  const radius = num(q.get('radius') ?? undefined, 'radius') ?? 10;
  if (radius <= 0 || radius > 100)
    throw badRequest('radius must be a positive number up to 100 km.');
  const match = requirementListFilter(ctx, { status: 'ACTIVE' });
  const geoNear = {
    $geoNear: {
      near: { type: 'Point', coordinates: [lng, lat] },
      distanceField: 'distance_m',
      maxDistance: radius * 1000,
      spherical: true,
      query: match,
    },
  };
  const sort = ctx.query.get('ordering') === '-created_at' ? { created_at: -1 } : { distance_m: 1 };
  const { page, size, skip } = pageParams(ctx);
  const reqs = await col('requirements');
  const [items, counted] = await Promise.all([
    reqs
      .aggregate([
        geoNear,
        { $addFields: { distance_km: { $divide: ['$distance_m', 1000] } } },
        { $sort: sort },
        { $skip: skip },
        { $limit: size },
      ])
      .toArray(),
    reqs.aggregate([geoNear, { $count: 'n' }]).toArray(),
  ]);
  return json(paginated(ctx, await requirementsOut(ctx, items), counted[0]?.n ?? 0, page, size));
}

// ── Home feed ──────────────────────────────────────────────

async function homeFeed(ctx: Ctx) {
  const user = await ctx.user();
  const q = ctx.query;
  const lat = num(q.get('lat') ?? undefined, 'lat');
  const lng = num(q.get('lng') ?? undefined, 'lng');
  const radius = num(q.get('radius') ?? undefined, 'radius') ?? 10;
  const pageSize = Math.min(
    15,
    Math.max(1, int(q.get('page_size') ?? undefined, 'page_size') ?? 10)
  );
  const listings = await col('listings');
  const available = { status: 'AVAILABLE' };

  const nearby =
    lat !== undefined && lng !== undefined
      ? await listings
          .aggregate([
            {
              $geoNear: {
                near: { type: 'Point', coordinates: [lng, lat] },
                distanceField: 'distance_m',
                maxDistance: radius * 1000,
                spherical: true,
                query: available,
              },
            },
            { $limit: 10 },
          ])
          .toArray()
      : [];
  const latest = await listings.find(available).sort({ created_at: -1 }).limit(pageSize).toArray();
  const popular = await listings
    .find(available)
    .sort({ favorite_count: -1, created_at: -1 })
    .limit(pageSize)
    .toArray();
  const featured = await listings
    .find({
      ...available,
      condition: { $in: ['NEW', 'LIKE_NEW', 'GOOD'] },
      'images.3': { $exists: true },
    })
    .sort({ created_at: -1 })
    .limit(10)
    .toArray();

  // Recommended: other books that share a genre or author with books you listed, saved or asked for.
  const myBookIds = new Set<number>([
    ...(await listings.distinct('book_id', { seller_id: user._id })),
    ...(await (
      await col('requirements')
    ).distinct('book_id', { user_id: user._id, book_id: { $ne: null } })),
  ]);
  const savedListingIds = await (
    await col('wishlist')
  ).distinct('listing_id', { user_id: user._id });
  (await listings.distinct('book_id', { _id: { $in: savedListingIds } })).forEach((id) =>
    myBookIds.add(id)
  );
  let recommended: Doc[] = latest;
  if (myBookIds.size) {
    const mine = await (await col('books'))
      .find({ _id: { $in: [...myBookIds] } } as never)
      .toArray();
    const genreIds = [...new Set(mine.flatMap((b) => b.genre_ids ?? []))];
    const authorIds = [...new Set(mine.flatMap((b) => b.author_ids ?? []))];
    const similar = await (
      await col('books')
    ).distinct('_id', {
      _id: { $nin: [...myBookIds] },
      $or: [{ genre_ids: { $in: genreIds } }, { author_ids: { $in: authorIds } }],
    });
    if (similar.length) {
      const found = await listings
        .find({ ...available, book_id: { $in: similar }, seller_id: { $ne: user._id } })
        .sort({ created_at: -1 })
        .limit(pageSize)
        .toArray();
      if (found.length) recommended = found;
    }
  }

  const counts = new Map(
    (
      await (await col('books'))
        .aggregate([{ $unwind: '$genre_ids' }, { $group: { _id: '$genre_ids', n: { $sum: 1 } } }])
        .toArray()
    ).map((r) => [r._id as number, r.n as number])
  );
  const genres = (await (await col('genres')).find().toArray())
    .map((g) => genreOut(g, counts.get(g._id as unknown as number) ?? 0))
    .sort((a, b) => b.total_books_count - a.total_books_count)
    .slice(0, 10);

  const p = user.profile ?? {};
  const completion = [
    p.image,
    p.college_id,
    p.bio?.trim(),
    p.phone_number?.trim(),
    p.personalization_fields?.user_role,
  ].filter(Boolean).length;

  const nearbyOut = await listingsOut(ctx, nearby);
  nearbyOut.forEach((l) => delete l.distance_km);
  return json({
    profile_completion: Math.round((completion / 5) * 100),
    nearby_books: nearbyOut,
    latest_books: await listingsOut(ctx, latest),
    popular_books: await listingsOut(ctx, popular),
    recommended_books: await listingsOut(ctx, recommended),
    featured_books: await listingsOut(ctx, featured),
    genres,
    stats: {
      active_listings: await listings.countDocuments(available),
      requirements: await (await col('requirements')).countDocuments({ status: 'ACTIVE' }),
      users: await (await col('users')).estimatedDocumentCount(),
    },
  });
}

// ── Seller reviews ─────────────────────────────────────────

async function myReviews(ctx: Ctx) {
  const user = await ctx.user();
  const reviews = await col('seller_reviews');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reviews
      .find({ reviewer_id: user._id })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    reviews.countDocuments({ reviewer_id: user._id }),
  ]);
  return json(paginated(ctx, await sellerReviewsOut(ctx, items), count, page, size));
}

function readRating(value: unknown): number {
  const rating = int(value, 'rating');
  if (rating === undefined || rating < 1 || rating > 5)
    throw badRequest({ rating: 'Rating must be between 1 and 5.' });
  return rating;
}

async function createSellerReview(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const listingId = int(fields.listing, 'listing');
  if (listingId === undefined) throw badRequest({ listing: 'This field is required.' });
  const listing = await (await col('listings')).findOne({ _id: listingId as never });
  if (!listing) throw badRequest({ listing: `Invalid pk "${listingId}" - object does not exist.` });
  if (listing.seller_id === user._id) throw badRequest('You cannot review your own listing.');
  const rating = readRating(fields.rating);
  const reviews = await col('seller_reviews');
  if (await reviews.findOne({ reviewer_id: user._id, listing_id: listingId })) {
    throw badRequest('You have already reviewed this listing.');
  }
  const now = new Date();
  const doc = {
    _id: await nextId('seller_reviews'),
    reviewer_id: user._id,
    seller_id: listing.seller_id,
    listing_id: listingId,
    rating,
    review: trimmed(fields.review),
    created_at: now,
    updated_at: now,
  };
  await reviews.insertOne(doc as never);
  return json((await sellerReviewsOut(ctx, [doc]))[0], 201);
}

async function sellerReviewDetail(ctx: Ctx) {
  const user = await ctx.user();
  const reviews = await col('seller_reviews');
  const review = await reviews.findOne({ _id: Number(ctx.params.id) as never });
  if (!review) throw notFound('Review not found.');
  if (ctx.method === 'GET') return json((await sellerReviewsOut(ctx, [review]))[0]);
  if (review.reviewer_id !== user._id)
    throw forbidden('You do not have permission to modify this review.');
  if (ctx.method === 'DELETE') {
    await reviews.deleteOne({ _id: review._id });
    return json(null, 204);
  }
  const { fields } = await ctx.body();
  const set: Doc = { updated_at: new Date() };
  if ('rating' in fields) set.rating = readRating(fields.rating);
  if ('review' in fields) set.review = trimmed(fields.review);
  await reviews.updateOne({ _id: review._id }, { $set: set });
  return json((await sellerReviewsOut(ctx, [{ ...review, ...set }]))[0]);
}

async function requireSeller(id: number) {
  const seller = await (await col('users')).findOne({ _id: id as never });
  if (!seller) throw notFound('Seller not found.');
  return seller;
}

async function sellerReviews(ctx: Ctx) {
  const seller = await requireSeller(Number(ctx.params.sellerId));
  const reviews = await col('seller_reviews');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reviews
      .find({ seller_id: seller._id })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    reviews.countDocuments({ seller_id: seller._id }),
  ]);
  return json(paginated(ctx, await sellerReviewsOut(ctx, items), count, page, size));
}

async function sellerRatingSummary(ctx: Ctx) {
  const seller = await requireSeller(Number(ctx.params.sellerId));
  const ratings = (
    await (await col('seller_reviews'))
      .find({ seller_id: seller._id })
      .project({ rating: 1 })
      .toArray()
  ).map((r) => r.rating as number);
  const avg = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0;
  return json({
    average_rating: Math.round(avg * 10) / 10,
    rating_count: ratings.length,
    rating_distribution: Object.fromEntries(
      [1, 2, 3, 4, 5].map((i) => [String(i), ratings.filter((r) => r === i).length])
    ),
  });
}

// ── Reports ────────────────────────────────────────────────

const LISTING_REASONS = [
  'SCAM',
  'FAKE_LISTING',
  'INAPPROPRIATE',
  'SPAM',
  'WRONG_CATEGORY',
  'OTHER',
];
const USER_REASONS = ['HARASSMENT', 'FAKE_ACCOUNT', 'SPAM_ACTIVITY', 'ABUSE'];

async function createReport(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const type = oneOf(fields.report_type, ['LISTING', 'USER'] as const, 'report_type');
  const reason = trimmed(fields.reason);
  const allowed = type === 'LISTING' ? LISTING_REASONS : USER_REASONS;
  if (!allowed.includes(reason)) {
    throw badRequest({
      reason: `Invalid reason for report_type '${type}'. Allowed reasons: ${allowed.join(', ')}.`,
    });
  }
  const userId = int(fields.reported_user, 'reported_user');
  const listingId = int(fields.reported_listing, 'reported_listing');
  if (userId !== undefined && listingId !== undefined) {
    throw badRequest('You cannot set both reported_user and reported_listing. Choose one.');
  }
  const reports = await col('reports');
  const active = { reporter_id: user._id, status: { $in: ['PENDING', 'UNDER_REVIEW'] } };
  if (type === 'USER') {
    if (userId === undefined)
      throw badRequest({ reported_user: "reported_user is required for report_type='USER'." });
    if (!(await (await col('users')).findOne({ _id: userId as never }))) {
      throw badRequest({ reported_user: `Invalid pk "${userId}" - object does not exist.` });
    }
    if (userId === user._id) throw badRequest({ reported_user: 'You cannot report yourself.' });
    if (await reports.findOne({ ...active, reported_user_id: userId })) {
      throw badRequest({
        reported_user:
          'You have already reported this user. Your previous report is still pending or under review.',
      });
    }
  } else {
    if (listingId === undefined) {
      throw badRequest({
        reported_listing: "reported_listing is required for report_type='LISTING'.",
      });
    }
    const listing = await (await col('listings')).findOne({ _id: listingId as never });
    if (!listing)
      throw badRequest({ reported_listing: `Invalid pk "${listingId}" - object does not exist.` });
    if (listing.seller_id === user._id)
      throw badRequest({ reported_listing: 'You cannot report your own listing.' });
    if (await reports.findOne({ ...active, reported_listing_id: listingId })) {
      throw badRequest({
        reported_listing:
          'You have already reported this listing. Your previous report is still pending or under review.',
      });
    }
  }
  const now = new Date();
  const doc = {
    _id: await nextId('reports'),
    reporter_id: user._id,
    report_type: type,
    reported_user_id: type === 'USER' ? userId : null,
    reported_listing_id: type === 'LISTING' ? listingId : null,
    reason,
    details: trimmed(fields.details).slice(0, 2000),
    status: 'PENDING',
    review_notes: '',
    created_at: now,
    updated_at: now,
  };
  await reports.insertOne(doc as never);
  return json((await reportsOut(ctx, [doc]))[0], 201);
}

async function myReports(ctx: Ctx) {
  const user = await ctx.user();
  const reports = await col('reports');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reports
      .find({ reporter_id: user._id })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    reports.countDocuments({ reporter_id: user._id }),
  ]);
  return json(paginated(ctx, await reportsOut(ctx, items), count, page, size));
}

async function reportDetail(ctx: Ctx) {
  const user = await ctx.user();
  const report = await (
    await col('reports')
  ).findOne({ _id: Number(ctx.params.id) as never, reporter_id: user._id });
  if (!report) throw notFound();
  return json((await reportsOut(ctx, [report]))[0]);
}

// ── Tags ───────────────────────────────────────────────────

async function listTags(ctx: Ctx) {
  const tags = await col('tags');
  const { page, size, skip } = pageParams(ctx, 100);
  const [items, count] = await Promise.all([
    tags.find().sort({ name: 1 }).skip(skip).limit(size).toArray(),
    tags.countDocuments(),
  ]);
  return json(
    paginated(
      ctx,
      items.map((t) => ({ id: t._id, name: t.name, slug: t.slug })),
      count,
      page,
      size
    )
  );
}

async function tagDetail(ctx: Ctx) {
  const tag = await (await col('tags')).findOne({ _id: Number(ctx.params.id) as never });
  if (!tag) throw notFound();
  return json({ id: tag._id, name: tag.name, slug: tag.slug });
}

export const socialRoutes: Route[] = [
  ['GET', '/requirements', listRequirements],
  ['POST', '/requirements', createRequirement],
  ['GET', '/requirements/me', myRequirements],
  ['GET', '/requirements/nearby', nearbyRequirements],
  ['GET', '/requirements/:id', requirementDetail],
  ['PATCH', '/requirements/:id', requirementDetail],
  ['PUT', '/requirements/:id', requirementDetail],
  ['DELETE', '/requirements/:id', requirementDetail],
  ['GET', '/home', homeFeed],
  ['GET', '/reviews', myReviews],
  ['POST', '/reviews', createSellerReview],
  ['GET', '/reviews/:id', sellerReviewDetail],
  ['PATCH', '/reviews/:id', sellerReviewDetail],
  ['DELETE', '/reviews/:id', sellerReviewDetail],
  ['GET', '/sellers/:sellerId/reviews', sellerReviews],
  ['GET', '/sellers/:sellerId/rating-summary', sellerRatingSummary],
  ['POST', '/reports', createReport],
  ['GET', '/reports/me', myReports],
  ['GET', '/reports/:id', reportDetail],
  ['GET', '/tags', listTags],
  ['GET', '/tags/:id', tagDetail],
];
