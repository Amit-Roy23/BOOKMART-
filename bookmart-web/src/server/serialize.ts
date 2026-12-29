import { shortBio } from './author-profile';
import { col, type Doc } from './db';
import { coord, iso, money, type Ctx } from './http';
import { absoluteUrl } from './media';

/** JSON shapes returned to the app and website (they match the old Django API). */

const byId = (docs: Doc[]) => new Map(docs.map((d) => [d._id as number, d]));
const uniq = (ids: (number | null | undefined)[]) => [
  ...new Set(ids.filter((v): v is number => typeof v === 'number')),
];

export async function load(
  name: string,
  ids: (number | null | undefined)[]
): Promise<Map<number, Doc>> {
  const list = uniq(ids);
  if (!list.length) return new Map();
  return byId(await (await col(name)).find({ _id: { $in: list } } as never).toArray());
}

export const loadUsers = (ids: (number | null | undefined)[]) => load('users', ids);

// ── Users & profiles ───────────────────────────────────────

export function userBrief(ctx: Ctx, user?: Doc | null, withEmail = true) {
  if (!user) return null;
  const out: Doc = {
    id: user._id,
    full_name: user.full_name,
    profile_image: absoluteUrl(ctx.origin, user.profile?.image),
  };
  if (withEmail) out.email = user.email;
  return out;
}

export function sellerOut(ctx: Ctx, user?: Doc | null) {
  if (!user) return null;
  return { ...userBrief(ctx, user), phone_number: user.profile?.phone_number ?? null };
}

export function collegeOut(college?: Doc | null) {
  if (!college) return null;
  return { id: college._id, name: college.name, district: college.district, state: college.state };
}

async function profileStats(userId: number) {
  const listings = await col('listings');
  const [views] = await listings
    .aggregate([
      { $match: { seller_id: userId } },
      { $group: { _id: null, total: { $sum: '$views_count' } } },
    ])
    .toArray();
  const active = await listings.countDocuments({ seller_id: userId, status: 'AVAILABLE' });
  const contacts = await (await col('contacts')).countDocuments({ seller_id: userId });
  return {
    profile_views: views?.total ?? 0,
    whatsapp_contacts: contacts,
    active_listings_count: active,
  };
}

/** Your own profile (includes email and date of birth). */
export async function profileOut(ctx: Ctx, user: Doc) {
  const p = user.profile ?? {};
  const college = p.college_id
    ? await (await col('colleges')).findOne({ _id: p.college_id })
    : null;
  return {
    id: user._id,
    user_id: user._id,
    full_name: user.full_name,
    email: user.email,
    image: absoluteUrl(ctx.origin, p.image),
    phone_number: p.phone_number ?? null,
    date_of_birth: p.date_of_birth ?? null,
    bio: p.bio ?? '',
    college: collegeOut(college),
    city_location: p.city_location ?? null,
    joined: iso(user.created_at),
    user_role: p.personalization_fields?.user_role ?? null,
    book_preferences: p.personalization_fields?.book_preferences ?? null,
    ...(await profileStats(user._id)),
  };
}

/** Someone else's profile: no email or date of birth. */
export async function publicProfileOut(ctx: Ctx, user: Doc) {
  const own = await profileOut(ctx, user);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { email, date_of_birth, user_role, book_preferences, ...rest } = own;
  return rest;
}

export function authUserOut(ctx: Ctx, user: Doc, profile: Doc) {
  return {
    id: user._id,
    email: user.email,
    full_name: user.full_name,
    provider: user.provider,
    email_verified: user.email_verified,
    created_at: iso(user.created_at),
    profile,
  };
}

// ── Books ──────────────────────────────────────────────────

export function genreOut(genre: Doc, totalBooks = 0) {
  return {
    id: genre._id,
    name: genre.name,
    slug: genre.slug,
    subtitle: genre.subtitle ?? '',
    icon: genre.icon ?? '',
    total_books_count: totalBooks,
    created_at: iso(genre.created_at),
  };
}

export function authorOut(
  author: Doc,
  extra: { rating?: { rating: number; count: number }; bookCount?: number; origin?: string } = {}
) {
  const bio = String(author.bio ?? '');
  const designations: string[] = author.designations?.length
    ? author.designations
    : [author.designation ?? 'Author'];
  return {
    id: author._id,
    name: author.name,
    designation: author.designation ?? designations[0] ?? 'Author',
    designations,
    bio,
    short_bio: shortBio(bio),
    // Photos uploaded in the admin panel are stored as /api/v1/media/... paths
    image_url:
      (extra.origin ? absoluteUrl(extra.origin, author.image_url) : author.image_url) ?? '',
    // Real average of reviews on this author's books; null until someone reviews one
    rating: extra.rating ? extra.rating.rating : null,
    review_count: extra.rating?.count ?? 0,
    books_for_sale: extra.bookCount ?? null,
    // Where the bio/photo came from, for the credit line (Wikipedia text is CC BY-SA)
    source: author.profile_source ?? null,
    source_url: author.profile_source_url ?? null,
    created_at: iso(author.created_at),
  };
}

async function bookParts(books: Doc[]) {
  const authors = await load(
    'authors',
    books.flatMap((b) => b.author_ids ?? [])
  );
  const genres = await load(
    'genres',
    books.flatMap((b) => b.genre_ids ?? [])
  );
  return { authors, genres };
}

function bookNested(book: Doc, authors: Map<number, Doc>, genres: Map<number, Doc>) {
  return {
    id: book._id,
    title: book.title,
    authors: (book.author_ids ?? [])
      .map((id: number) => authors.get(id))
      .filter(Boolean)
      .map((a: Doc) => ({ id: a._id, name: a.name })),
    cover_url: book.cover_url ?? '',
    isbn_13: book.isbn_13 ?? null,
    isbn_10: book.isbn_10 ?? null,
    openlibrary_key: book.openlibrary_key ?? null,
    genres: (book.genre_ids ?? []).map((id: number) => genres.get(id)?.name).filter(Boolean),
    description: book.description ?? '',
    publisher: book.publisher ?? '',
    published_date: book.published_date ?? null,
    language: book.language ?? '',
  };
}

// ── Listings ───────────────────────────────────────────────

const IMAGE_ORDER = ['FRONT_COVER', 'BACK_COVER', 'SPINE', 'MIDDLE_PAGE', 'DAMAGE_1', 'DAMAGE_2'];

export function sortedImages(listing: Doc): Doc[] {
  return [...(listing.images ?? [])].sort(
    (a, b) => IMAGE_ORDER.indexOf(a.label) - IMAGE_ORDER.indexOf(b.label)
  );
}

export function isBoosted(listing: Doc): boolean {
  if (!listing.is_boosted) return false;
  return !listing.boost_expires_at || new Date(listing.boost_expires_at) > new Date();
}

export async function listingsOut(ctx: Ctx, listings: Doc[]): Promise<Doc[]> {
  if (!listings.length) return [];
  const books = await load(
    'books',
    listings.map((l) => l.book_id)
  );
  const { authors, genres } = await bookParts([...books.values()]);
  const sellers = await loadUsers(listings.map((l) => l.seller_id));
  // Like counts come straight from the wishlist, so every screen shows the same, true number.
  const likeCounts = new Map<number, number>(
    (
      await (await col('wishlist'))
        .aggregate([
          { $match: { listing_id: { $in: listings.map((l) => l._id) } } },
          { $group: { _id: '$listing_id', n: { $sum: 1 } } },
        ])
        .toArray()
    ).map((r) => [r._id as number, r.n as number])
  );
  // Buyers who contacted the seller about each book (seller's own listings only).
  const ownIds = ctx.userId
    ? listings.filter((l) => l.seller_id === ctx.userId).map((l) => l._id)
    : [];
  const contactCounts = new Map<number, number>(
    ownIds.length
      ? (
          await (await col('contacts'))
            .aggregate([
              { $match: { listing_id: { $in: ownIds }, deal_type: 'BOUGHT' } },
              { $group: { _id: { l: '$listing_id', u: '$user_id' } } },
              { $group: { _id: '$_id.l', n: { $sum: 1 } } },
            ])
            .toArray()
        ).map((r) => [r._id as number, r.n as number])
      : []
  );
  const favorites = new Set<number>();
  if (ctx.userId) {
    const rows = await (await col('wishlist'))
      .find({ user_id: ctx.userId, listing_id: { $in: listings.map((l) => l._id) } })
      .toArray();
    rows.forEach((r) => favorites.add(r.listing_id));
  }
  return listings.map((l) => {
    const book = books.get(l.book_id);
    const out: Doc = {
      id: l._id,
      book: book ? bookNested(book, authors, genres) : null,
      seller: sellerOut(ctx, sellers.get(l.seller_id)),
      price: money(l.price),
      condition: l.condition,
      condition_notes: l.condition_notes ?? '',
      status: l.status,
      listing_images: sortedImages(l).map((img) => ({
        id: img.id,
        book_listing: l._id,
        image_url: absoluteUrl(ctx.origin, img.path),
        label: img.label,
        created_at: iso(img.created_at),
      })),
      latitude: coord(l.latitude),
      longitude: coord(l.longitude),
      favorite_count: likeCounts.get(l._id) ?? 0,
      is_favorited: favorites.has(l._id),
      is_boosted: isBoosted(l),
      boost_expires_at: iso(l.boost_expires_at),
      views_count: l.views_count ?? 0,
      ...(ownIds.includes(l._id) && { contacts_count: contactCounts.get(l._id) ?? 0 }),
      tags: book?.tags ?? [],
      created_at: iso(l.created_at),
      updated_at: iso(l.updated_at),
    };
    if (typeof l.distance_km === 'number') out.distance_km = Math.round(l.distance_km * 100) / 100;
    return out;
  });
}

export async function listingOut(ctx: Ctx, listing: Doc): Promise<Doc> {
  return (await listingsOut(ctx, [listing]))[0];
}

// ── Catalog books (genre pages, book lists, recommendations) ─

export async function catalogBooksOut(ctx: Ctx, books: Doc[]): Promise<Doc[]> {
  if (!books.length) return [];
  const { authors } = await bookParts(books);
  const listings = await (
    await col('listings')
  )
    .find({ book_id: { $in: books.map((b) => b._id) }, status: 'AVAILABLE' })
    .sort({ price: 1 })
    .toArray();
  const sellers = await loadUsers(listings.map((l) => l.seller_id));
  const perBook = new Map<number, Doc[]>();
  for (const l of listings) {
    perBook.set(l.book_id, [...(perBook.get(l.book_id) ?? []), l]);
  }
  const ranked = (l: Doc) => {
    const front = sortedImages(l)[0];
    return {
      id: l._id,
      price: money(l.price),
      condition: l.condition,
      condition_notes: l.condition_notes ?? '',
      seller: userBrief(ctx, sellers.get(l.seller_id), false),
      cover_image_url: absoluteUrl(ctx.origin, front?.path),
    };
  };
  return books.map((b) => {
    const offers = (perBook.get(b._id) ?? []).map(ranked);
    return {
      id: b._id,
      title: b.title,
      cover_url: b.cover_url || offers[0]?.cover_image_url || null,
      authors: (b.author_ids ?? []).map((id: number) => authors.get(id)?.name).filter(Boolean),
      isbn_13: b.isbn_13 ?? null,
      lowest_price: offers[0]?.price ?? null,
      discount_percentage: null,
      total_listings_count: offers.length,
      cheapest_listing: offers[0] ?? null,
      listings: offers,
    };
  });
}

// ── Requirements ───────────────────────────────────────────

const CONDITION_RANK: Record<string, number> = {
  POOR: 0,
  ACCEPTABLE: 1,
  FAIR: 1,
  GOOD: 2,
  LIKE_NEW: 3,
  NEW: 4,
};

/** Listing conditions that satisfy a requirement's preferred condition. */
export function conditionsAtLeast(required: string): string[] {
  const min = CONDITION_RANK[required] ?? 0;
  return ['NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'].filter((c) => CONDITION_RANK[c] >= min);
}

/** Mongo filter for available listings that match a requirement. */
export function requirementMatchFilter(req: Doc): Doc {
  const filter: Doc = { status: 'AVAILABLE', seller_id: { $ne: req.user_id } };
  if (req.book_id) filter.book_id = req.book_id;
  if (req.preferred_condition)
    filter.condition = { $in: conditionsAtLeast(req.preferred_condition) };
  if (req.min_price != null || req.max_price != null) {
    filter.price = {};
    if (req.min_price != null) filter.price.$gte = req.min_price;
    if (req.max_price != null) filter.price.$lte = req.max_price;
  }
  return filter;
}

async function matchingCount(req: Doc): Promise<number> {
  const filter = requirementMatchFilter(req);
  if (!req.book_id) {
    // No catalog book linked: match by exact title.
    const books = await (
      await col('books')
    )
      .find({ title_lower: (req.book_title ?? '').trim().toLowerCase() })
      .project({ _id: 1 })
      .toArray();
    if (!books.length) return 0;
    filter.book_id = { $in: books.map((b) => b._id) };
  }
  return (await col('listings')).countDocuments(filter);
}

export async function requirementsOut(ctx: Ctx, reqs: Doc[]): Promise<Doc[]> {
  const users = await loadUsers(reqs.map((r) => r.user_id));
  const books = await load(
    'books',
    reqs.map((r) => r.book_id)
  );
  const authors = await load(
    'authors',
    [...books.values()].map((b) => b.author_ids?.[0])
  );
  return Promise.all(
    reqs.map(async (r) => {
      const book = r.book_id ? books.get(r.book_id) : null;
      const out: Doc = {
        id: r._id,
        user: userBrief(ctx, users.get(r.user_id), false),
        book: book
          ? {
              id: book._id,
              title: book.title,
              cover_url: book.cover_url ?? '',
              author: authors.get(book.author_ids?.[0])?.name ?? null,
            }
          : null,
        book_title: r.book_title,
        preferred_condition: r.preferred_condition,
        min_price: money(r.min_price),
        max_price: money(r.max_price),
        notes: r.notes ?? '',
        status: r.status,
        matching_count: await matchingCount(r),
        created_at: iso(r.created_at),
        updated_at: iso(r.updated_at),
      };
      if (typeof r.distance_km === 'number')
        out.distance_km = Math.round(r.distance_km * 100) / 100;
      return out;
    })
  );
}

// ── Notifications, reviews, reports ───────────────────────

export async function notificationsOut(ctx: Ctx, items: Doc[]): Promise<Doc[]> {
  const listings = await load(
    'listings',
    items.map((n) => n.related_listing_id)
  );
  const listingJson = byIdJson(await listingsOut(ctx, [...listings.values()]));
  const users = await loadUsers(items.map((n) => n.action_trigger_user_id));
  return items.map((n) => ({
    id: n._id,
    notification_type: n.notification_type,
    title: n.title,
    body: n.body,
    related_listing: listingJson.get(n.related_listing_id) ?? null,
    action_trigger_user: sellerOut(ctx, users.get(n.action_trigger_user_id)),
    data: n.data ?? {},
    is_read: !!n.is_read,
    created_at: iso(n.created_at),
  }));
}

function byIdJson(items: Doc[]) {
  return new Map(items.map((i) => [i.id as number, i]));
}

export async function sellerReviewsOut(ctx: Ctx, reviews: Doc[]): Promise<Doc[]> {
  const users = await loadUsers(reviews.flatMap((r) => [r.reviewer_id, r.seller_id]));
  return reviews.map((r) => ({
    id: r._id,
    reviewer: userBrief(ctx, users.get(r.reviewer_id)),
    seller: userBrief(ctx, users.get(r.seller_id)),
    listing: r.listing_id,
    rating: r.rating,
    review: r.review ?? '',
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  }));
}

export async function bookReviewsOut(reviews: Doc[]): Promise<Doc[]> {
  const users = await loadUsers(reviews.map((r) => r.user_id));
  return reviews.map((r) => ({
    id: r._id,
    book: r.book_id,
    user: users.get(r.user_id)?.full_name ?? 'Bookmart user',
    rating: r.rating,
    comment: r.comment ?? '',
    created_at: iso(r.created_at),
  }));
}

export async function reportsOut(ctx: Ctx, reports: Doc[]): Promise<Doc[]> {
  const listings = await load(
    'listings',
    reports.map((r) => r.reported_listing_id)
  );
  const books = await load(
    'books',
    [...listings.values()].map((l) => l.book_id)
  );
  const users = await loadUsers([
    ...reports.flatMap((r) => [r.reporter_id, r.reported_user_id]),
    ...[...listings.values()].map((l) => l.seller_id),
  ]);
  return reports.map((r) => {
    const listing = r.reported_listing_id ? listings.get(r.reported_listing_id) : null;
    const book = listing ? books.get(listing.book_id) : null;
    return {
      id: r._id,
      reporter: userBrief(ctx, users.get(r.reporter_id)),
      report_type: r.report_type,
      reported_user: userBrief(ctx, users.get(r.reported_user_id)),
      reported_listing: listing
        ? {
            id: listing._id,
            book: book
              ? { id: book._id, title: book.title, cover_url: book.cover_url ?? '' }
              : null,
            seller: userBrief(ctx, users.get(listing.seller_id)),
            price: money(listing.price),
            status: listing.status,
            created_at: iso(listing.created_at),
          }
        : null,
      reason: r.reason,
      details: r.details ?? '',
      status: r.status,
      review_notes: r.review_notes ?? '',
      created_at: iso(r.created_at),
      updated_at: iso(r.updated_at),
    };
  });
}
