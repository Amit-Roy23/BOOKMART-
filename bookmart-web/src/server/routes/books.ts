import { col, icontains, nextId, type Doc } from '../db';
import {
  addGenresToBook,
  bookCreatedOut,
  createBook,
  genreIdsFor,
  getOrCreateAuthor,
  importFromOpenLibrary,
  searchOpenLibrary,
} from '../books';
import {
  badRequest,
  int,
  json,
  list,
  notFound,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import { authorOut, bookReviewsOut, catalogBooksOut, genreOut } from '../serialize';
import type { Route } from '../router';
import { absoluteUrl } from '../media';
import { authorRatings, enrichAuthors } from '../author-profile';

/** Seller-proposed catalogue records stay out of the public catalogue until approved. */
const PUBLIC_RECORD = { catalogue_status: { $nin: ['PENDING_REVIEW', 'REJECTED'] } };

async function genreCounts(): Promise<Map<number, number>> {
  const rows = await (await col('books'))
    .aggregate([
      { $match: PUBLIC_RECORD },
      { $unwind: '$genre_ids' },
      { $group: { _id: '$genre_ids', n: { $sum: 1 } } },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id as number, r.n as number]));
}

/**
 * One cover per genre for the category carousel: the book with the most
 * available marketplace listings, else the newest book that has a cover.
 */
async function genreCovers(): Promise<Map<number, string>> {
  const [listed, books] = await Promise.all([
    (await col('listings'))
      .aggregate([
        { $match: { status: 'AVAILABLE' } },
        { $group: { _id: '$book_id', n: { $sum: 1 } } },
      ])
      .toArray(),
    (await col('books'))
      .find({ ...PUBLIC_RECORD, cover_url: { $nin: [null, ''] } } as never)
      .project({ genre_ids: 1, cover_url: 1, created_at: 1 })
      .toArray(),
  ]);
  const listings = new Map(listed.map((r) => [r._id as number, r.n as number]));
  const best = new Map<number, { url: string; n: number; at: number }>();
  for (const b of books) {
    const n = listings.get(b._id as unknown as number) ?? 0;
    const at = new Date(b.created_at ?? 0).getTime();
    for (const g of (b.genre_ids ?? []) as number[]) {
      const cur = best.get(g);
      if (!cur || n > cur.n || (n === cur.n && at > cur.at))
        best.set(g, { url: String(b.cover_url), n, at });
    }
  }
  return new Map([...best].map(([g, v]) => [g, v.url]));
}

async function listGenres(ctx: Ctx) {
  const genres = await col('genres');
  const [counts, covers] = await Promise.all([genreCounts(), genreCovers()]);
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    genres.find().sort({ name: 1 }).skip(skip).limit(size).toArray(),
    genres.countDocuments(),
  ]);
  return json(
    paginated(
      ctx,
      items.map((g) => ({
        ...genreOut(g, counts.get(g._id as unknown as number) ?? 0),
        cover_url: absoluteUrl(ctx.origin, covers.get(g._id as unknown as number)) ?? null,
      })),
      count,
      page,
      size
    )
  );
}

async function genreDetail(ctx: Ctx) {
  const key = ctx.params.idOrSlug;
  const genre = await (
    await col('genres')
  ).findOne(/^\d+$/.test(key) ? { _id: Number(key) as never } : { slug: key });
  if (!genre) throw notFound();
  const books = await (
    await col('books')
  )
    .find({ genre_ids: genre._id, ...PUBLIC_RECORD })
    .sort({ created_at: -1 })
    .toArray();
  return json({ ...genreOut(genre, books.length), books: await catalogBooksOut(ctx, books) });
}

async function bookFilter(ctx: Ctx): Promise<Doc> {
  const filter: Doc = { ...PUBLIC_RECORD };
  const genreId = int(ctx.query.get('genres') ?? undefined, 'genres');
  if (genreId !== undefined) filter.genre_ids = genreId;
  const slug = trimmed(ctx.query.get('genres__slug'));
  if (slug) {
    const genre = await (await col('genres')).findOne({ slug });
    filter.genre_ids = genre?._id ?? -1;
  }
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const rx = icontains(search);
    const authorIds = (
      await (await col('authors')).find({ name: rx }).project({ _id: 1 }).toArray()
    ).map((a) => a._id);
    filter.$or = [
      { title: rx },
      { isbn_13: rx },
      { isbn_10: rx },
      { author_ids: { $in: authorIds } },
    ];
  }
  return filter;
}

function bookSort(ctx: Ctx): Doc {
  const ordering = ctx.query.get('ordering') ?? '-created_at';
  const field = ordering.replace(/^-/, '');
  if (!['created_at', 'title'].includes(field)) return { created_at: -1 };
  return { [field === 'title' ? 'title_lower' : field]: ordering.startsWith('-') ? -1 : 1 };
}

async function listBooks(ctx: Ctx) {
  const books = await col('books');
  const filter = await bookFilter(ctx);
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    books.find(filter).sort(bookSort(ctx)).skip(skip).limit(size).toArray(),
    books.countDocuments(filter),
  ]);
  return json(paginated(ctx, await catalogBooksOut(ctx, items), count, page, size));
}

async function bookDetail(ctx: Ctx) {
  const book = await (await col('books')).findOne({ _id: Number(ctx.params.id) as never });
  if (!book) throw notFound();
  return json((await catalogBooksOut(ctx, [book]))[0]);
}

/** Books that currently have something for sale, newest offers first. */
async function recommendations(ctx: Ctx) {
  const listings = await col('listings');
  const ids = await listings
    .aggregate([
      {
        $match: { status: 'AVAILABLE', ...(ctx.userId ? { seller_id: { $ne: ctx.userId } } : {}) },
      },
      { $group: { _id: '$book_id', latest: { $max: '$created_at' } } },
      { $sort: { latest: -1 } },
    ])
    .toArray();
  const { page, size, skip } = pageParams(ctx);
  const pageIds = ids.slice(skip, skip + size).map((r) => r._id);
  const books = await (await col('books')).find({ _id: { $in: pageIds } } as never).toArray();
  const ordered = pageIds.map((id) => books.find((b) => b._id === id)).filter(Boolean) as Doc[];
  return json(paginated(ctx, await catalogBooksOut(ctx, ordered), ids.length, page, size));
}

async function recommendationDetail(ctx: Ctx) {
  return bookDetail(ctx);
}

/** For-sale listing counts per author (listings by someone other than you). */
async function forSaleByAuthor(ctx: Ctx, authorIds?: number[]): Promise<Map<number, number>> {
  const match: Doc = { status: 'AVAILABLE' };
  if (ctx.userId) match.seller_id = { $ne: ctx.userId };
  const rows = await (await col('listings'))
    .aggregate([
      { $match: match },
      { $lookup: { from: 'books', localField: 'book_id', foreignField: '_id', as: 'b' } },
      { $unwind: '$b' },
      { $unwind: '$b.author_ids' },
      ...(authorIds ? [{ $match: { 'b.author_ids': { $in: authorIds } } }] : []),
      { $group: { _id: '$b.author_ids', n: { $sum: 1 } } },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id as number, r.n as number]));
}

/**
 * Authors with at least one book for sale (by someone other than you).
 * ?search=  name contains;  ?designation=Poet  only that role (an author can have several).
 */
async function listAuthors(ctx: Ctx) {
  const counts = await forSaleByAuthor(ctx);
  const filter: Doc = { _id: { $in: [...counts.keys()] } };
  const search = trimmed(ctx.query.get('search'));
  if (search) filter.name = icontains(search);
  const role = trimmed(ctx.query.get('designation'));
  if (role) filter.$or = [{ designations: role }, { designation: role }];
  const authors = await col('authors');
  const { page, size, skip } = pageParams(ctx);
  const [found, count, roles] = await Promise.all([
    authors.find(filter).sort({ name_lower: 1 }).skip(skip).limit(size).toArray(),
    authors.countDocuments(filter),
    // Tabs for the app: every role among authors with books for sale
    authors.distinct('designations', { _id: { $in: [...counts.keys()] } }),
  ]);
  const items = await enrichAuthors(found);
  const ratings = await authorRatings(items.map((a) => a._id as number));
  const body = paginated(
    ctx,
    items.map((a) =>
      authorOut(a, {
        rating: ratings.get(a._id),
        bookCount: counts.get(a._id) ?? 0,
        origin: ctx.origin,
      })
    ),
    count,
    page,
    size
  );
  return json({ ...body, designations: (roles as string[]).filter(Boolean).sort() });
}

async function authorDetail(ctx: Ctx) {
  const id = Number(ctx.params.id);
  const found = await (await col('authors')).findOne({ _id: id as never });
  if (!found) throw notFound();
  const [author] = await enrichAuthors([found], 5000);
  const [ratings, counts] = await Promise.all([authorRatings([id]), forSaleByAuthor(ctx, [id])]);
  return json(
    authorOut(author, {
      rating: ratings.get(id),
      bookCount: counts.get(id) ?? 0,
      origin: ctx.origin,
    })
  );
}

async function listBookReviews(ctx: Ctx) {
  const filter: Doc = {};
  const bookId = int(ctx.query.get('book') ?? undefined, 'book');
  if (bookId !== undefined) filter.book_id = bookId;
  const reviews = await col('book_reviews');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    reviews.find(filter).sort({ created_at: -1 }).skip(skip).limit(size).toArray(),
    reviews.countDocuments(filter),
  ]);
  return json(paginated(ctx, await bookReviewsOut(items), count, page, size));
}

async function createBookReview(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const bookId = int(fields.book, 'book');
  if (bookId === undefined) throw badRequest({ book: 'This field is required.' });
  const rating = int(fields.rating, 'rating');
  if (rating === undefined || rating < 1 || rating > 5)
    throw badRequest({ rating: 'Rating must be between 1 and 5.' });
  if (!(await (await col('books')).findOne({ _id: bookId as never }))) {
    throw badRequest({ book: `Invalid pk "${bookId}" - object does not exist.` });
  }
  const reviews = await col('book_reviews');
  if (await reviews.findOne({ book_id: bookId, user_id: user._id })) {
    throw badRequest('You have already reviewed this book.');
  }
  const doc = {
    _id: await nextId('book_reviews'),
    book_id: bookId,
    user_id: user._id,
    rating,
    comment: trimmed(fields.comment),
    created_at: new Date(),
  };
  await reviews.insertOne(doc as never);
  return json((await bookReviewsOut([doc]))[0], 201);
}

async function search(ctx: Ctx) {
  const q = trimmed(ctx.query.get('q'));
  if (!q) return json([]);
  const rx = icontains(q);
  const authorIds = (
    await (await col('authors')).find({ name: rx }).project({ _id: 1 }).toArray()
  ).map((a) => a._id);
  const local = await (
    await col('books')
  )
    .find({
      $or: [
        { title: rx },
        { isbn_13: rx },
        { isbn_10: rx },
        { openlibrary_key: q },
        { author_ids: { $in: authorIds } },
      ],
    })
    .limit(10)
    .toArray();
  if (local.length) {
    const authors = await (await col('authors'))
      .find({ _id: { $in: local.flatMap((b) => b.author_ids ?? []) } } as never)
      .toArray();
    const genres = await (await col('genres'))
      .find({ _id: { $in: local.flatMap((b) => b.genre_ids ?? []) } } as never)
      .toArray();
    return json(
      local.map((b) => ({
        id: b._id,
        openlibrary_key: b.openlibrary_key ?? null,
        title: b.title,
        authors: (b.author_ids ?? [])
          .map((id: number) => authors.find((a) => a._id === id)?.name)
          .filter(Boolean),
        isbn13: b.isbn_13 ?? null,
        published_year: b.published_date ? Number(String(b.published_date).slice(0, 4)) : null,
        cover_url: b.cover_url || null,
        genres: (b.genre_ids ?? [])
          .map((id: number) => genres.find((g) => g._id === id)?.name)
          .filter(Boolean),
        is_local: true,
      }))
    );
  }
  return json(await searchOpenLibrary(q));
}

async function importOpenLibrary(ctx: Ctx) {
  await ctx.user();
  const { fields } = await ctx.body();
  const key = trimmed(fields.openlibrary_key);
  if (!key) throw badRequest({ openlibrary_key: 'This field is required.' });
  const { book, created } = await importFromOpenLibrary(key, list(fields.genre));
  return json(await bookCreatedOut(book, created), created ? 201 : 200);
}

async function manualCreate(ctx: Ctx) {
  await ctx.user();
  const { fields } = await ctx.body();
  const title = trimmed(fields.title);
  if (!title) throw badRequest({ title: 'This field is required.' });
  if (title.length > 255)
    throw badRequest({ title: 'Ensure this field has no more than 255 characters.' });
  const authorNames = list(fields.authors).length ? list(fields.authors) : list(fields.author);
  if (!authorNames.length)
    throw badRequest("At least one author must be specified in 'author' or 'authors'.");
  const authors = await Promise.all(authorNames.map((n) => getOrCreateAuthor(n)));
  const year = int(fields.published_year, 'published_year');
  const book = await createBook({
    title,
    author_ids: authors.map((a) => a._id),
    description: trimmed(fields.description),
    publisher: trimmed(fields.publisher),
    published_date: year ? `${year}-01-01` : null,
    isbn_13: trimmed(fields.isbn_13) || null,
    isbn_10: trimmed(fields.isbn_10) || null,
    cover_url: trimmed(fields.cover_url),
  });
  await addGenresToBook(book, await genreIdsFor([...list(fields.genre), ...list(fields.genres)]));
  return json(await bookCreatedOut(book, true), 201);
}

export const bookRoutes: Route[] = [
  ['GET', '/book/genres', listGenres],
  ['GET', '/book/genres/:idOrSlug', genreDetail],
  ['GET', '/book/books', listBooks],
  ['GET', '/book/books/:id', bookDetail],
  ['GET', '/book/reviews', listBookReviews],
  ['POST', '/book/reviews', createBookReview],
  ['GET', '/book/recommendations', recommendations],
  ['GET', '/book/recommendations/:id', recommendationDetail],
  ['GET', '/book/authors', listAuthors],
  ['GET', '/book/authors/:id', authorDetail],
  ['GET', '/book/search', search],
  ['POST', '/book/import-openlibrary', importOpenLibrary],
  ['POST', '/book/manual', manualCreate],
];
