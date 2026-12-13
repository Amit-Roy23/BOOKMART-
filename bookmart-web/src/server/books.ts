import { CANONICAL_GENRES, col, iexact, nextId, slugify, type Doc } from './db';
import { ApiError } from './http';

/** Catalog helpers shared by the book, listing and requirement routes. */

const OPENLIBRARY = 'https://openlibrary.org';
const OL_HEADERS = { 'User-Agent': 'Bookmart/1.0', Accept: 'application/json' };

/** Maps any subject/genre text onto one of the eight fixed categories. */
export function normalizeCategory(name: string): string {
  const n = (name ?? '').trim().toLowerCase();
  if (!n) return 'Others';
  const has = (words: string[]) => words.some((w) => n.includes(w));
  if (CANONICAL_GENRES.some((g) => g.name.toLowerCase() === n || g.slug === n)) {
    return CANONICAL_GENRES.find((g) => g.name.toLowerCase() === n || g.slug === n)!.name;
  }
  if (has(['comic', 'manga', 'graphic novel', 'cartoon', 'anime', 'superhero'])) return 'Comics';
  if (has(['fiction', 'fantasy', 'sci-fi', 'mystery', 'thriller', 'romance', 'novel', 'drama']))
    return 'Fiction';
  if (
    has([
      'academic',
      'textbook',
      'education',
      'study',
      'exam',
      'competitive',
      'engineering',
      'medical',
      'law',
      'science',
      'mathematics',
      'computer',
      'programming',
      'technology',
      'tech',
    ])
  ) {
    return 'Academic';
  }
  if (
    has([
      'self-help',
      'self help',
      'motivation',
      'productivity',
      'psychology',
      'mental',
      'wellness',
      'habit',
    ])
  ) {
    return 'Self Help';
  }
  if (has(['biography', 'autobiography', 'memoir', 'life story', 'diary'])) return 'Biography';
  if (
    has([
      'business',
      'finance',
      'economics',
      'investing',
      'management',
      'startup',
      'entrepreneur',
      'marketing',
    ])
  ) {
    return 'Business';
  }
  if (has(['literature', 'classic', 'poetry', 'plays', 'essay', 'prose'])) return 'Literature';
  return 'Others';
}

/** Genre ids for free-text / list input (always one of the fixed categories). */
export async function genreIdsFor(input: string[]): Promise<number[]> {
  const genres = await col('genres');
  const ids: number[] = [];
  for (const raw of input) {
    let name: string;
    if (/^\d+$/.test(raw)) {
      const g = await genres.findOne({ _id: Number(raw) as never });
      name = normalizeCategory(g?.name ?? '');
    } else {
      name = normalizeCategory(raw);
    }
    const genre = await genres.findOne({ slug: slugify(name) });
    if (genre && !ids.includes(genre._id as unknown as number))
      ids.push(genre._id as unknown as number);
  }
  return ids;
}

export async function getOrCreateAuthor(name: string, extra: Doc = {}): Promise<Doc> {
  const authors = await col('authors');
  const clean = name.trim() || 'Unknown';
  const existing = await authors.findOne({ name_lower: clean.toLowerCase() });
  if (existing) {
    const set: Doc = {};
    if (!existing.bio && extra.bio) set.bio = extra.bio;
    if (!existing.image_url && extra.image_url) set.image_url = extra.image_url;
    if (Object.keys(set).length) await authors.updateOne({ _id: existing._id }, { $set: set });
    return { ...existing, ...set };
  }
  const doc = {
    _id: await nextId('authors'),
    name: clean,
    name_lower: clean.toLowerCase(),
    designation: extra.designation ?? 'Author',
    bio: extra.bio ?? '',
    image_url: extra.image_url ?? '',
    rating: 4.0,
    created_at: new Date(),
  };
  try {
    await authors.insertOne(doc as never);
    return doc;
  } catch {
    return (await authors.findOne({ name_lower: doc.name_lower }))!; // created concurrently
  }
}

export async function upsertTags(names: string[]): Promise<string[]> {
  const tags = await col('tags');
  const clean = [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 15);
  for (const name of clean) {
    const slug = slugify(name);
    if (!(await tags.findOne({ slug }))) {
      await tags
        .insertOne({ _id: await nextId('tags'), name, slug, created_at: new Date() } as never)
        .catch(() => undefined);
    }
  }
  return clean;
}

export async function createBook(data: {
  title: string;
  author_ids: number[];
  genre_ids?: number[];
  openlibrary_key?: string | null;
  isbn_13?: string | null;
  isbn_10?: string | null;
  description?: string;
  publisher?: string;
  published_date?: string | null;
  cover_url?: string;
  tags?: string[];
}): Promise<Doc> {
  const doc: Doc = {
    _id: await nextId('books'),
    title: data.title.trim(),
    title_lower: data.title.trim().toLowerCase(),
    author_ids: data.author_ids,
    genre_ids: data.genre_ids ?? [],
    isbn_13: data.isbn_13 || null,
    isbn_10: data.isbn_10 || null,
    description: data.description ?? '',
    publisher: data.publisher ?? '',
    published_date: data.published_date ?? null,
    language: '',
    cover_url: data.cover_url ?? '',
    tags: data.tags ?? [],
    created_at: new Date(),
    updated_at: new Date(),
  };
  if (data.openlibrary_key) doc.openlibrary_key = data.openlibrary_key;
  await (await col('books')).insertOne(doc as never);
  return doc;
}

export async function addGenresToBook(book: Doc, genreIds: number[]): Promise<void> {
  if (!genreIds.length) return;
  await (
    await col('books')
  ).updateOne({ _id: book._id }, { $addToSet: { genre_ids: { $each: genreIds } } });
  book.genre_ids = [...new Set([...(book.genre_ids ?? []), ...genreIds])];
}

/** Finds a book by title + author, or creates it. */
export async function findOrCreateManualBook(title: string, authorName: string): Promise<Doc> {
  const books = await col('books');
  const author = await getOrCreateAuthor(authorName);
  const existing = await books.findOne({ title: iexact(title), author_ids: author._id });
  if (existing) return existing;
  return createBook({ title, author_ids: [author._id] });
}

// ── Open Library ───────────────────────────────────────────

async function olFetch(url: string): Promise<Doc> {
  let res: Response;
  try {
    res = await fetch(url, { headers: OL_HEADERS, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new ApiError(503, 'Could not reach Open Library. Please try again.');
  }
  if (res.status === 404) throw new ApiError(404, 'Book not found on Open Library.');
  if (!res.ok) throw new ApiError(502, `Open Library returned an error (${res.status}).`);
  return res.json();
}

function workUrl(key: string): string {
  let clean = key.trim().replace(/\.json$/, '');
  if (!clean.startsWith('/')) clean = `/${clean}`;
  if (!clean.startsWith('/works/') && !clean.startsWith('/books/')) clean = `/works${clean}`;
  return `${OPENLIBRARY}${clean}.json`;
}

function textOf(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'object' && value && 'value' in value)
    return String((value as Doc).value ?? '');
  return String(value);
}

export async function importFromOpenLibrary(
  key: string,
  genreInput: string[] = []
): Promise<{ book: Doc; created: boolean }> {
  const books = await col('books');
  const existing = await books.findOne({ openlibrary_key: key });
  if (existing) {
    await addGenresToBook(existing, await genreIdsFor(genreInput));
    return { book: existing, created: false };
  }

  const work = await olFetch(workUrl(key));
  const title = String(work.title ?? '').trim();
  if (!title) throw new ApiError(404, 'Book not found on Open Library.');

  const authorKeys: string[] = [
    ...new Set<string>(
      (work.authors ?? []).map((a: Doc) => a?.author?.key).filter((k: unknown): k is string => !!k)
    ),
  ].slice(0, 5);
  const authorDocs = await Promise.all(
    authorKeys.map(async (k) => {
      try {
        const doc = await olFetch(`${OPENLIBRARY}${k.startsWith('/') ? k : `/authors/${k}`}.json`);
        const photo = Array.isArray(doc.photos) ? doc.photos.find((p: number) => p > 0) : null;
        return getOrCreateAuthor(String(doc.name ?? 'Unknown'), {
          bio: textOf(doc.bio).slice(0, 1000),
          image_url: photo ? `https://covers.openlibrary.org/a/id/${photo}-L.jpg` : '',
        });
      } catch {
        return getOrCreateAuthor('Unknown');
      }
    })
  );

  const subjects: string[] = Array.isArray(work.subjects) ? work.subjects.map(String) : [];
  let genreIds = await genreIdsFor(genreInput);
  if (!genreIds.length) {
    const detected = subjects.map(normalizeCategory).find((c) => c !== 'Others') ?? 'Others';
    genreIds = await genreIdsFor([detected]);
  }
  const year = /\b(\d{4})\b/.exec(String(work.first_publish_date ?? ''))?.[1];
  const cover = Array.isArray(work.covers) ? work.covers.find((c: number) => c > 0) : null;

  try {
    const book = await createBook({
      title,
      author_ids: authorDocs.map((a) => a._id),
      genre_ids: genreIds,
      openlibrary_key: key,
      description: textOf(work.description).slice(0, 5000),
      published_date: year ? `${year}-01-01` : null,
      cover_url: cover ? `https://covers.openlibrary.org/b/id/${cover}-L.jpg` : '',
      tags: await upsertTags(subjects),
    });
    return { book, created: true };
  } catch {
    // Imported at the same moment by another request.
    const book = await books.findOne({ openlibrary_key: key });
    if (book) return { book, created: false };
    throw new ApiError(500, 'Could not save the imported book.');
  }
}

export async function searchOpenLibrary(query: string, limit = 10): Promise<Doc[]> {
  try {
    const url = `${OPENLIBRARY}/search.json?q=${encodeURIComponent(query)}&limit=${limit}&fields=key,title,author_name,isbn,first_publish_year,cover_i`;
    const data = await olFetch(url);
    return (data.docs ?? []).map((d: Doc) => ({
      id: null,
      openlibrary_key: d.key,
      title: d.title,
      authors: d.author_name ?? [],
      isbn13: (d.isbn ?? []).find((c: string) => c.length === 13 && c.startsWith('978')) ?? null,
      published_year: d.first_publish_year ?? null,
      cover_url: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
      genres: [],
      is_local: false,
    }));
  } catch {
    return [];
  }
}

export async function bookCreatedOut(book: Doc, created: boolean) {
  const authors = await (await col('authors'))
    .find({ _id: { $in: book.author_ids ?? [] } } as never)
    .toArray();
  const genres = await (await col('genres'))
    .find({ _id: { $in: book.genre_ids ?? [] } } as never)
    .toArray();
  return {
    created,
    book_id: book._id,
    title: book.title,
    cover_url: book.cover_url || null,
    published_year: book.published_date ? Number(String(book.published_date).slice(0, 4)) : null,
    authors: authors.map((a) => a.name),
    genres: genres.map((g) => g.name),
    is_local: true,
  };
}
