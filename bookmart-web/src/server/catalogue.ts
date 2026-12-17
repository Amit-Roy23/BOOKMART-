/**
 * Shared book catalogue (spec §01–02).
 *
 * The existing `books` collection is the catalogue: one record per edition, reused by every
 * seller offer. Seller offers (`store_products`) only point at a catalogue record, so the
 * edition details are entered once and corrected through review, never edited by one seller
 * for everybody.
 *
 * ISBN rules: strip spaces and hyphens, verify the checksum, convert ISBN-10 to ISBN-13.
 * A valid ISBN that no source knows is NOT invalid (it goes to review). Never invent one.
 */
import { CANONICAL_GENRES, col, escapeRegex, iexact, type Doc } from './db';
import { createBook, getOrCreateAuthor, upsertTags } from './books';

// ── Reference lists (shared with the app; keep in sync with src/constants/seller.ts) ──

export const BINDINGS = ['PAPERBACK', 'HARDCOVER', 'SPIRAL', 'BOARD_BOOK', 'OTHER'] as const;
export type Binding = (typeof BINDINGS)[number];

export const BINDING_LABEL: Record<string, string> = {
  PAPERBACK: 'Paperback',
  HARDCOVER: 'Hardcover',
  SPIRAL: 'Spiral bound',
  BOARD_BOOK: 'Board book',
  OTHER: 'Other',
};

export const LANGUAGES = [
  'English',
  'Hindi',
  'Bengali',
  'Tamil',
  'Telugu',
  'Marathi',
  'Gujarati',
  'Kannada',
  'Malayalam',
  'Punjabi',
  'Odia',
  'Assamese',
  'Urdu',
  'Sanskrit',
  'French',
  'German',
  'Spanish',
  'Japanese',
  'Other',
] as const;

/** Subcategories per category slug. Every category has some, so a subcategory is required. */
export const SUBCATEGORIES: Record<string, string[]> = {
  fiction: [
    'Literary fiction',
    'Mystery & thriller',
    'Romance',
    'Fantasy & sci-fi',
    'Horror',
    'Historical fiction',
    "Children's fiction",
    'Young adult',
  ],
  academic: [
    'School textbooks',
    'Higher education',
    'Engineering',
    'Medical',
    'Law',
    'Competitive exams',
    'Reference & dictionaries',
  ],
  'self-help': ['Personal growth', 'Health & wellness', 'Productivity', 'Spirituality'],
  biography: ['Biography', 'Autobiography', 'Memoir'],
  business: ['Finance & investing', 'Management', 'Entrepreneurship', 'Economics', 'Marketing'],
  literature: ['Classics', 'Poetry', 'Drama', 'Essays & criticism'],
  comics: ['Comics', 'Manga', 'Graphic novels'],
  others: ["Children's books", 'Cookery', 'Travel', 'Art & design', 'Religion', 'Hobbies', 'Other'],
};

export const CATEGORY_SLUGS = CANONICAL_GENRES.map((g) => g.slug);

// ── ISBN ───────────────────────────────────────────────────

/** Removes spaces/hyphens and upper-cases a trailing x. Returns '' for empty input. */
export function cleanIsbn(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\s\-‐-―]/g, '')
    .toUpperCase();
}

export function isValidIsbn10(isbn: string): boolean {
  if (!/^\d{9}[\dX]$/.test(isbn)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const v = isbn[i] === 'X' ? 10 : Number(isbn[i]);
    sum += v * (10 - i);
  }
  return sum % 11 === 0;
}

export function isValidIsbn13(isbn: string): boolean {
  if (!/^\d{13}$/.test(isbn)) return false;
  if (!isbn.startsWith('978') && !isbn.startsWith('979')) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(isbn[i]) * (i % 2 === 0 ? 1 : 3);
  return sum % 10 === 0;
}

export function isbn10to13(isbn10: string): string {
  const core = `978${isbn10.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 === 0 ? 1 : 3);
  return `${core}${(10 - (sum % 10)) % 10}`;
}

export function isbn13to10(isbn13: string): string | null {
  if (!isbn13.startsWith('978')) return null;
  const core = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(core[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? 'X' : check}`;
}

export type IsbnCheck =
  | { ok: true; isbn13: string; isbn10: string | null }
  | { ok: false; reason: string };

/** Normalizes and validates an ISBN-10 or ISBN-13 (checksum included). */
export function checkIsbn(raw: unknown): IsbnCheck {
  const isbn = cleanIsbn(raw);
  if (!isbn) return { ok: false, reason: 'Enter the ISBN printed on the book.' };
  if (isbn.length === 10) {
    if (!isValidIsbn10(isbn))
      return {
        ok: false,
        reason:
          'This ISBN-10 fails its check digit. Re-check each digit (the last one may be X), or choose "No ISBN".',
      };
    return { ok: true, isbn13: isbn10to13(isbn), isbn10: isbn };
  }
  if (isbn.length === 13) {
    if (!isValidIsbn13(isbn))
      return {
        ok: false,
        reason:
          'This ISBN-13 fails its check digit. Re-check each digit (it starts with 978 or 979), or choose "No ISBN".',
      };
    return { ok: true, isbn13: isbn, isbn10: isbn13to10(isbn) };
  }
  return {
    ok: false,
    reason: `An ISBN has 10 or 13 characters; this one has ${isbn.length}.`,
  };
}

// ── Catalogue records ──────────────────────────────────────

export type MetadataSource = 'BOOKMART' | 'GOOGLE_BOOKS' | 'OPEN_LIBRARY' | 'SELLER';

/** Edition details as the app sees them (from the catalogue or from an external source). */
export interface CatalogueInfo {
  catalogue_id: number | null;
  source: MetadataSource;
  status: 'APPROVED' | 'PENDING_REVIEW';
  external_key: string | null;
  isbn_13: string | null;
  isbn_10: string | null;
  title: string;
  subtitle: string;
  authors: string[];
  publisher: string;
  translators: string[];
  languages: string[];
  category: string;
  subcategory: string;
  tags: string[];
  edition: string;
  publication_year: number | null;
  binding: string;
  page_count: number | null;
  description: string;
  country_of_origin: string;
  cover_url: string | null;
  academic: Doc;
}

export async function catalogueOut(book: Doc): Promise<CatalogueInfo> {
  const authors = await (await col('authors'))
    .find({ _id: { $in: book.author_ids ?? [] } } as never)
    .toArray();
  const byId = new Map(authors.map((a) => [a._id, a.name]));
  const genre = book.genre_ids?.length
    ? await (await col('genres')).findOne({ _id: book.genre_ids[0] })
    : null;
  const year =
    book.publication_year ??
    (book.published_date ? Number(String(book.published_date).slice(0, 4)) || null : null);
  return {
    catalogue_id: book._id,
    source: book.metadata_source ?? 'BOOKMART',
    status: book.catalogue_status ?? 'APPROVED',
    external_key: book.openlibrary_key ?? book.google_books_id ?? null,
    isbn_13: book.isbn_13 ?? null,
    isbn_10: book.isbn_10 ?? null,
    title: book.title ?? '',
    subtitle: book.subtitle ?? '',
    authors: (book.author_ids ?? []).map((id: number) => byId.get(id)).filter(Boolean),
    publisher: book.publisher ?? '',
    translators: book.translators ?? [],
    languages: book.languages ?? (book.language ? [book.language] : []),
    category: genre?.slug ?? '',
    subcategory: book.subcategory ?? '',
    tags: book.tags ?? [],
    edition: book.edition ?? '',
    publication_year: year,
    binding: book.binding ?? '',
    page_count: book.page_count ?? null,
    description: book.description ?? '',
    country_of_origin: book.country_of_origin ?? '',
    cover_url: book.cover_url || null,
    academic: book.academic ?? {},
  };
}

export async function findByIsbn(isbn13: string, isbn10: string | null): Promise<Doc | null> {
  const books = await col('books');
  const or: Doc[] = [{ isbn_13: isbn13 }];
  if (isbn10) or.push({ isbn_10: isbn10 });
  return books.findOne({ $or: or } as never);
}

// ── External metadata (best effort; failures just mean "not found") ──

const FETCH_TIMEOUT_MS = 7000;

async function fetchJson(url: string): Promise<Doc | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Bookmart/1.0' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as Doc;
  } catch {
    return null;
  }
}

function guessCategory(subjects: string[]): string {
  const text = subjects.join(' ').toLowerCase();
  const has = (words: string[]) => words.some((w) => text.includes(w));
  if (has(['comic', 'manga', 'graphic novel'])) return 'comics';
  if (has(['textbook', 'education', 'study', 'exam', 'engineering', 'medical', 'law', 'science']))
    return 'academic';
  if (has(['biography', 'memoir', 'autobiography'])) return 'biography';
  if (has(['business', 'economics', 'finance', 'management', 'marketing'])) return 'business';
  if (has(['self-help', 'self help', 'psychology', 'personal development', 'health']))
    return 'self-help';
  if (has(['poetry', 'drama', 'classic', 'literary criticism'])) return 'literature';
  if (has(['fiction', 'novel', 'fantasy', 'mystery', 'thriller', 'romance'])) return 'fiction';
  return '';
}

const LANGUAGE_CODES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  hi: 'Hindi',
  hin: 'Hindi',
  bn: 'Bengali',
  ben: 'Bengali',
  ta: 'Tamil',
  tam: 'Tamil',
  te: 'Telugu',
  tel: 'Telugu',
  mr: 'Marathi',
  mar: 'Marathi',
  gu: 'Gujarati',
  guj: 'Gujarati',
  kn: 'Kannada',
  kan: 'Kannada',
  ml: 'Malayalam',
  mal: 'Malayalam',
  pa: 'Punjabi',
  pan: 'Punjabi',
  or: 'Odia',
  ori: 'Odia',
  as: 'Assamese',
  asm: 'Assamese',
  ur: 'Urdu',
  urd: 'Urdu',
  sa: 'Sanskrit',
  san: 'Sanskrit',
  fr: 'French',
  fre: 'French',
  de: 'German',
  ger: 'German',
  es: 'Spanish',
  spa: 'Spanish',
  ja: 'Japanese',
  jpn: 'Japanese',
};

function blankInfo(): CatalogueInfo {
  return {
    catalogue_id: null,
    source: 'SELLER',
    status: 'PENDING_REVIEW',
    external_key: null,
    isbn_13: null,
    isbn_10: null,
    title: '',
    subtitle: '',
    authors: [],
    publisher: '',
    translators: [],
    languages: [],
    category: '',
    subcategory: '',
    tags: [],
    edition: '',
    publication_year: null,
    binding: '',
    page_count: null,
    description: '',
    country_of_origin: '',
    cover_url: null,
    academic: {},
  };
}

function googleVolumeToInfo(v: Doc): CatalogueInfo | null {
  const info = v.volumeInfo ?? {};
  if (!info.title) return null;
  const ids: Doc[] = info.industryIdentifiers ?? [];
  const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier ?? null;
  const isbn10 = ids.find((i) => i.type === 'ISBN_10')?.identifier ?? null;
  const year = /^(\d{4})/.exec(String(info.publishedDate ?? ''))?.[1];
  const cover = info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail ?? null;
  const categories: string[] = info.categories ?? [];
  return {
    ...blankInfo(),
    source: 'GOOGLE_BOOKS',
    status: 'APPROVED',
    external_key: v.id ?? null,
    isbn_13: isbn13,
    isbn_10: isbn10,
    title: String(info.title).trim(),
    subtitle: String(info.subtitle ?? '').trim(),
    authors: (info.authors ?? []).map(String),
    publisher: String(info.publisher ?? '').trim(),
    languages: info.language ? [LANGUAGE_CODES[info.language] ?? 'Other'] : [],
    category: guessCategory(categories),
    tags: categories.slice(0, 8),
    publication_year: year ? Number(year) : null,
    page_count: Number(info.pageCount) > 0 ? Number(info.pageCount) : null,
    description: String(info.description ?? '')
      .replace(/<[^>]+>/g, '')
      .slice(0, 3000),
    cover_url: cover ? String(cover).replace(/^http:/, 'https:') : null,
  };
}

async function googleBooksByIsbn(isbn13: string): Promise<CatalogueInfo | null> {
  const data = await fetchJson(
    `https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn13}&maxResults=1`
  );
  const v = data?.items?.[0];
  return v ? googleVolumeToInfo(v) : null;
}

async function openLibraryByIsbn(isbn13: string): Promise<CatalogueInfo | null> {
  const data = await fetchJson(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn13}&format=json&jscmd=data`
  );
  const d = data?.[`ISBN:${isbn13}`];
  if (!d?.title) return null;
  const year = /(\d{4})/.exec(String(d.publish_date ?? ''))?.[1];
  const subjects: string[] = (d.subjects ?? []).map((s: Doc) => String(s.name ?? s));
  return {
    ...blankInfo(),
    source: 'OPEN_LIBRARY',
    status: 'APPROVED',
    external_key: d.key ?? null,
    isbn_13: isbn13,
    isbn_10: isbn13to10(isbn13),
    title: String(d.title).trim(),
    subtitle: String(d.subtitle ?? '').trim(),
    authors: (d.authors ?? []).map((a: Doc) => String(a.name)).filter(Boolean),
    publisher: String(d.publishers?.[0]?.name ?? '').trim(),
    category: guessCategory(subjects),
    tags: subjects.slice(0, 8),
    publication_year: year ? Number(year) : null,
    page_count: Number(d.number_of_pages) > 0 ? Number(d.number_of_pages) : null,
    cover_url: d.cover?.large ?? d.cover?.medium ?? null,
  };
}

/** Looks an ISBN up outside Bookmart: Google Books first, then Open Library. */
export async function externalIsbnLookup(isbn13: string): Promise<CatalogueInfo | null> {
  const google = await googleBooksByIsbn(isbn13);
  if (google) {
    // The ISBN we searched for is authoritative for the edition the seller holds.
    google.isbn_13 = isbn13;
    google.isbn_10 = google.isbn_10 ?? isbn13to10(isbn13);
    return google;
  }
  return openLibraryByIsbn(isbn13);
}

/** Free-text catalogue search: Bookmart records first, then Google Books. */
export async function searchCatalogue(query: string, limit = 12): Promise<CatalogueInfo[]> {
  const q = query.trim();
  if (!q) return [];
  const isbn = checkIsbn(q);
  const books = await col('books');
  const authorIds = (
    await (
      await col('authors')
    )
      .find({ name: new RegExp(escapeRegex(q), 'i') })
      .project({ _id: 1 })
      .limit(50)
      .toArray()
  ).map((a) => a._id);
  const rx = new RegExp(escapeRegex(q), 'i');
  const local = await books
    .find({
      $or: [
        { title: rx },
        { publisher: rx },
        { author_ids: { $in: authorIds } },
        ...(isbn.ok ? [{ isbn_13: isbn.isbn13 }] : []),
      ],
    } as never)
    .limit(limit)
    .toArray();
  const out: CatalogueInfo[] = [];
  for (const b of local) out.push(await catalogueOut(b));
  if (out.length < limit) {
    const data = await fetchJson(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(isbn.ok ? `isbn:${isbn.isbn13}` : q)}&maxResults=${Math.min(10, limit)}`
    );
    const known = new Set(out.map((o) => o.isbn_13).filter(Boolean));
    for (const v of data?.items ?? []) {
      const info = googleVolumeToInfo(v);
      if (!info || (info.isbn_13 && known.has(info.isbn_13))) continue;
      // An existing Bookmart record for this ISBN wins over the external copy.
      if (info.isbn_13) {
        const existing = await books.findOne({ isbn_13: info.isbn_13 });
        if (existing) {
          if (!out.some((o) => o.catalogue_id === existing._id))
            out.push(await catalogueOut(existing));
          continue;
        }
      }
      out.push(info);
      if (out.length >= limit) break;
    }
  }
  return out.slice(0, limit);
}

// ── Creating / matching records ────────────────────────────

/** Edition details a seller typed (or confirmed), normalized by the listing validator. */
export interface BookFields {
  title: string;
  subtitle: string;
  authors: string[];
  authors_unknown: boolean;
  publisher: string;
  self_published: boolean;
  translators: string[];
  languages: string[];
  category: string;
  subcategory: string;
  tags: string[];
  edition: string;
  publication_year: number | null;
  binding: string;
  page_count: number | null;
  description: string;
  country_of_origin: string;
  academic: Doc;
}

const norm = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toLowerCase();

/**
 * Exact match on title + first author, and on every other identifying field the seller knows
 * (publisher, edition, year, language, binding). Returns null when anything known differs.
 */
export async function matchWithoutIsbn(book: BookFields): Promise<Doc | null> {
  const books = await col('books');
  const candidates = await books
    .find({ title: iexact(book.title) })
    .limit(25)
    .toArray();
  if (!candidates.length) return null;
  const firstAuthor = book.authors_unknown ? 'unknown' : norm(book.authors[0]);
  for (const c of candidates) {
    const info = await catalogueOut(c);
    if (norm(info.authors[0] ?? 'unknown') !== firstAuthor) continue;
    if (book.publisher && info.publisher && norm(book.publisher) !== norm(info.publisher)) continue;
    if (book.edition && info.edition && norm(book.edition) !== norm(info.edition)) continue;
    if (
      book.publication_year &&
      info.publication_year &&
      book.publication_year !== info.publication_year
    )
      continue;
    if (book.binding && info.binding && book.binding !== info.binding) continue;
    if (
      book.languages[0] &&
      info.languages[0] &&
      norm(book.languages[0]) !== norm(info.languages[0])
    )
      continue;
    // A record with an ISBN is a different edition from a copy that has none.
    if (info.isbn_13) continue;
    return c;
  }
  return null;
}

/** Identifying fields where the seller's copy disagrees with the catalogue record. */
export function editionDifferences(record: CatalogueInfo, book: BookFields): string[] {
  const diffs: string[] = [];
  if (book.edition && record.edition && norm(book.edition) !== norm(record.edition))
    diffs.push('edition');
  if (book.binding && record.binding && book.binding !== record.binding) diffs.push('binding');
  if (
    book.languages[0] &&
    record.languages.length &&
    !record.languages.map(norm).includes(norm(book.languages[0]))
  )
    diffs.push('language');
  if (
    book.publication_year &&
    record.publication_year &&
    book.publication_year !== record.publication_year
  )
    diffs.push('publication year');
  return diffs;
}

/** Creates a catalogue record. External sources are approved; seller-entered ones await review. */
export async function createCatalogueRecord(input: {
  book: BookFields;
  isbn13: string | null;
  isbn10: string | null;
  source: MetadataSource;
  externalKey?: string | null;
  coverUrl?: string | null;
  sellerId?: number | null;
}): Promise<Doc> {
  const { book } = input;
  const authorNames = book.authors_unknown || !book.authors.length ? ['Unknown'] : book.authors;
  const authors = [];
  for (const name of authorNames.slice(0, 6)) authors.push(await getOrCreateAuthor(name));
  const genre = await (await col('genres')).findOne({ slug: book.category || 'others' });
  const doc = await createBook({
    title: book.title,
    author_ids: authors.map((a) => a._id),
    genre_ids: genre ? [genre._id] : [],
    isbn_13: input.isbn13,
    isbn_10: input.isbn10,
    description: book.description,
    publisher: book.publisher,
    published_date: book.publication_year ? `${book.publication_year}-01-01` : null,
    cover_url: input.coverUrl ?? '',
    tags: await upsertTags(book.tags),
  });
  const extra: Doc = {
    subtitle: book.subtitle,
    self_published: book.self_published,
    translators: book.translators,
    languages: book.languages,
    language: book.languages[0] ?? '',
    subcategory: book.subcategory,
    edition: book.edition,
    publication_year: book.publication_year,
    binding: book.binding,
    page_count: book.page_count,
    country_of_origin: book.country_of_origin,
    academic: book.academic,
    metadata_source: input.source,
    catalogue_status: input.source === 'SELLER' ? 'PENDING_REVIEW' : 'APPROVED',
    created_by_seller_id: input.sellerId ?? null,
  };
  if (input.source === 'GOOGLE_BOOKS' && input.externalKey)
    extra.google_books_id = input.externalKey;
  if (input.source === 'OPEN_LIBRARY' && input.externalKey?.startsWith('/books/'))
    extra.openlibrary_edition_key = input.externalKey;
  await (await col('books')).updateOne({ _id: doc._id } as never, { $set: extra });
  return { ...doc, ...extra };
}

/** Overwrites a still-pending record with corrected details (only its creator may do this). */
export async function updatePendingRecord(record: Doc, book: BookFields, coverUrl?: string | null) {
  const authorNames = book.authors_unknown || !book.authors.length ? ['Unknown'] : book.authors;
  const authors = [];
  for (const name of authorNames.slice(0, 6)) authors.push(await getOrCreateAuthor(name));
  const genre = await (await col('genres')).findOne({ slug: book.category || 'others' });
  const set: Doc = {
    title: book.title,
    title_lower: book.title.toLowerCase(),
    author_ids: authors.map((a) => a._id),
    genre_ids: genre ? [genre._id] : [],
    subtitle: book.subtitle,
    publisher: book.publisher,
    self_published: book.self_published,
    translators: book.translators,
    languages: book.languages,
    language: book.languages[0] ?? '',
    subcategory: book.subcategory,
    tags: await upsertTags(book.tags),
    edition: book.edition,
    publication_year: book.publication_year,
    published_date: book.publication_year ? `${book.publication_year}-01-01` : null,
    binding: book.binding,
    page_count: book.page_count,
    description: book.description,
    country_of_origin: book.country_of_origin,
    academic: book.academic,
    updated_at: new Date(),
  };
  if (coverUrl) set.cover_url = coverUrl;
  await (await col('books')).updateOne({ _id: record._id } as never, { $set: set });
  return { ...record, ...set };
}

/** Applies an approved correction to a shared record (admin only). */
export async function applyCatalogueCorrection(bookId: number, changes: Doc) {
  const books = await col('books');
  const record = await books.findOne({ _id: bookId as never });
  if (!record) return null;
  const set: Doc = { updated_at: new Date() };
  const text = [
    'title',
    'subtitle',
    'publisher',
    'edition',
    'description',
    'country_of_origin',
    'subcategory',
  ];
  for (const key of text) if (typeof changes[key] === 'string') set[key] = changes[key];
  if (set.title) set.title_lower = String(set.title).toLowerCase();
  if (typeof changes.publication_year === 'number') {
    set.publication_year = changes.publication_year;
    set.published_date = `${changes.publication_year}-01-01`;
  }
  if (typeof changes.page_count === 'number') set.page_count = changes.page_count;
  if (typeof changes.binding === 'string') set.binding = changes.binding;
  if (Array.isArray(changes.languages)) {
    set.languages = changes.languages;
    set.language = changes.languages[0] ?? '';
  }
  if (Array.isArray(changes.authors) && changes.authors.length) {
    const authors = [];
    for (const name of changes.authors.slice(0, 6)) authors.push(await getOrCreateAuthor(name));
    set.author_ids = authors.map((a) => a._id);
  }
  if (typeof changes.category === 'string') {
    const genre = await (await col('genres')).findOne({ slug: changes.category });
    if (genre) set.genre_ids = [genre._id];
  }
  await books.updateOne({ _id: bookId } as never, { $set: set });
  return { ...record, ...set };
}
