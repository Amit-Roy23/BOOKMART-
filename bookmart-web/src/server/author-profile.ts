import { after } from 'next/server';

import { col, type Doc } from './db';

/**
 * Fills in an author's photo, short bio and role (Novelist, Poet, ...) from Wikipedia,
 * with Open Library as a fallback. Authors are created from a name only, so without this
 * the app can show nothing but initials.
 *
 * Rules:
 * - Looked up once and saved; a failed or empty lookup is retried after RETRY_DAYS.
 * - A Wikipedia page is used only if it is clearly about a writer with the same name,
 *   so a namesake (an actor, a footballer) never ends up on an author's page.
 * - Fields an admin typed in (`profile_locked`) are never overwritten.
 */

const UA = {
  'User-Agent': 'Bookmart/1.0 (book marketplace; author profiles)',
  Accept: 'application/json',
};
const TIMEOUT_MS = 6000;
const RETRY_DAYS = 14;

// Order matters: the first role named in the description becomes the main one.
const ROLES: { label: string; words: RegExp }[] = [
  { label: 'Novelist', words: /\bnovelist/i },
  { label: 'Poet', words: /\bpoet(?!ry)|\bpoetess/i },
  { label: 'Playwright', words: /\bplaywright|\bdramatist/i },
  { label: 'Journalist', words: /\bjournalist|\beditor\b|\bcolumnist/i },
  { label: 'Essayist', words: /\bessayist/i },
  {
    label: 'Scholar',
    words:
      /\bscholar|\bprofessor|\bacademic\b|\bhistorian|\bphilosopher|\bscientist|\bmathematician|\beconomist/i,
  },
  { label: 'Writer', words: /\bwriter|\bauthor\b|\bnovels?\b|\bshort[- ]stor/i },
];
const WRITER_HINT =
  /\b(novelist|poet|playwright|dramatist|journalist|essayist|writer|author|scholar|professor|historian|philosopher|scientist|mathematician|economist|editor|columnist|lyricist|educator|teacher|engineer|physician|entrepreneur|speaker)\b/i;

/** Main role and all roles found in a sentence like "Indian novelist, poet and journalist". */
export function rolesFrom(text: string): string[] {
  const found = ROLES.map((r) => ({ label: r.label, at: text.search(r.words) }))
    .filter((r) => r.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((r) => r.label);
  // "Writer" only when nothing more specific is known
  const specific = found.filter((r) => r !== 'Writer');
  return specific.length ? specific : found;
}

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);

/**
 * True when two spellings name the same person: "Bankimchandra Chattopadhyay" and
 * "Bankim Chandra Chattopadhyay", or "K. C. Nag" and "Keshab Chandra Nag".
 */
export function sameName(a: string, b: string): boolean {
  const A = fold(a);
  const B = fold(b);
  if (!A.length || !B.length) return false;
  const joinedA = A.join('');
  const joinedB = B.join('');
  if (joinedA === joinedB) return true;
  // Surname must match
  if (A[A.length - 1] !== B[B.length - 1]) return false;
  // Every other word of the shorter name must appear (or be an initial) in the longer one
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  return short
    .slice(0, -1)
    .every((w) => long.some((l) => l === w || l.startsWith(w) || (w.length === 1 && l[0] === w)));
}

async function getJson(url: string): Promise<Doc | null> {
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    return (await res.json()) as Doc;
  } catch {
    return null;
  }
}

/** First 1-2 sentences, at most ~220 characters, for list rows. */
export function shortBio(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 220) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [clean];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > 220) break;
    out += s;
  }
  return (out || clean.slice(0, 217) + '...').trim();
}

type Profile = {
  bio: string;
  image_url: string;
  designation: string;
  designations: string[];
  source: 'wikipedia' | 'wikidata' | 'openlibrary';
  source_url: string;
};

/**
 * True when the opening of a Wikipedia article names this person. Articles often use
 * another spelling in the title and list the rest first: the page "Bankim Chandra
 * Chatterjee" starts "Bankim Chandra Chattopadhyay (also Chatterjee) was ...".
 */
export function leadNames(name: string, extract: string): boolean {
  const lead = extract.split(/\s(?:was|is|were)\s/)[0].slice(0, 300);
  if (sameName(name, lead)) return true;
  const want = fold(name);
  const have = fold(lead);
  const joinedWant = want.join('');
  // the name, in order, somewhere in the opening words (spaces ignored)
  for (let i = 0; i < have.length; i++) {
    let joined = '';
    for (let j = i; j < have.length && joined.length < joinedWant.length; j++) joined += have[j];
    if (joined === joinedWant) return true;
  }
  return false;
}

async function wikiSummary(title: string): Promise<Doc | null> {
  const page = await getJson(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`
  );
  return page && page.type !== 'disambiguation' ? page : null;
}

function profileFromSummary(page: Doc): Profile | null {
  const description = String(page.description ?? '');
  const extract = String(page.extract ?? '');
  // Must be a writer (or a scholar/professional who writes books), not a namesake
  if (!WRITER_HINT.test(description) && !WRITER_HINT.test(extract.slice(0, 300))) return null;
  const roles = rolesFrom(description).length
    ? rolesFrom(description)
    : rolesFrom(extract.slice(0, 300));
  return {
    bio: extract.slice(0, 1500),
    image_url: String(page.thumbnail?.source ?? page.originalimage?.source ?? ''),
    designation: roles[0] ?? 'Author',
    designations: roles.length ? roles : ['Author'],
    source: 'wikipedia',
    source_url: String(page.content_urls?.mobile?.page ?? page.content_urls?.desktop?.page ?? ''),
  };
}

export async function fromWikipedia(name: string): Promise<Profile | null> {
  const titles = new Set<string>();
  for (const q of [`${name} writer`, name]) {
    const search = await getJson(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${encodeURIComponent(q)}`
    );
    for (const r of search?.query?.search ?? []) titles.add(String(r.title));
    if (titles.size >= 5) break;
  }
  let checked = 0;
  for (const title of titles) {
    const titleMatches = sameName(name, title.replace(/\s*\(.*\)$/, ''));
    // Titles with another spelling are opened too (a few), then checked by the article's opening
    if (!titleMatches && checked >= 3) continue;
    checked++;
    const page = await wikiSummary(title);
    if (!page) continue;
    if (!titleMatches && !leadNames(name, String(page.extract ?? ''))) continue;
    const profile = profileFromSummary(page);
    if (profile) return profile;
  }
  return null;
}

/**
 * Wikidata knows far more people than English Wikipedia, with every spelling as an alias,
 * a one-line description ("Iranian-Dutch author") and often a photo.
 */
export async function fromWikidata(name: string): Promise<Profile | null> {
  const search = await getJson(
    `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&uselang=en&type=item&limit=7&search=${encodeURIComponent(name)}`
  );
  for (const hit of search?.search ?? []) {
    const label = String(hit.label ?? '');
    const matched = String(hit.match?.text ?? label);
    if (!sameName(name, label) && !sameName(name, matched)) continue;
    const description = String(hit.description ?? '');
    if (!WRITER_HINT.test(description)) continue;
    const data = await getJson(`https://www.wikidata.org/wiki/Special:EntityData/${hit.id}.json`);
    const entity = data?.entities?.[hit.id];
    if (!entity) continue;
    // Prefer the full Wikipedia article when there is one
    const enwiki = entity.sitelinks?.enwiki?.title;
    if (enwiki) {
      const page = await wikiSummary(enwiki);
      const profile = page && profileFromSummary(page);
      if (profile) return profile;
    }
    const file = entity.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
    const roles = rolesFrom(description);
    const article = /^[aeiou]/i.test(description) ? 'an' : 'a';
    return {
      bio: `${label} is ${article} ${description}.`,
      image_url: file
        ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(String(file).replace(/ /g, '_'))}?width=400`
        : '',
      designation: roles[0] ?? 'Author',
      designations: roles.length ? roles : ['Author'],
      source: 'wikidata',
      source_url: `https://www.wikidata.org/wiki/${hit.id}`,
    };
  }
  return null;
}

/**
 * Open Library, found through the author's own book on Bookmart when possible
 * (a name alone can match the wrong person; name + title rarely does).
 */
export async function fromOpenLibrary(
  name: string,
  titles: string[] = []
): Promise<Profile | null> {
  let key: string | null = null;
  let topWork = '';
  let workCount = 0;
  let subjects = '';
  for (const title of titles.slice(0, 2)) {
    const found = await getJson(
      `https://openlibrary.org/search.json?limit=5&fields=author_key,author_name,title&title=${encodeURIComponent(title)}&author=${encodeURIComponent(name)}`
    );
    for (const doc of found?.docs ?? []) {
      const i = (doc.author_name ?? []).findIndex((n: string) => sameName(name, n));
      if (i >= 0 && doc.author_key?.[i]) {
        key = doc.author_key[i];
        topWork = String(doc.title ?? '');
        break;
      }
    }
    if (key) break;
  }
  const search = await getJson(
    `https://openlibrary.org/search/authors.json?limit=5&q=${encodeURIComponent(name)}`
  );
  const match = (search?.docs ?? []).find((d: Doc) =>
    key ? d.key === key : sameName(name, String(d.name ?? ''))
  );
  key = key ?? match?.key ?? null;
  if (!key) return null;
  if (match) {
    topWork = topWork || String(match.top_work ?? '');
    workCount = Number(match.work_count) || 0;
    subjects = (match.top_subjects ?? []).join(' ').toLowerCase();
  }
  const author = await getJson(`https://openlibrary.org/authors/${key}.json`);
  const rawBio = author?.bio;
  let bio = String(typeof rawBio === 'object' && rawBio ? (rawBio.value ?? '') : (rawBio ?? ''));
  const photo = Array.isArray(author?.photos) ? author.photos.find((p: number) => p > 0) : null;
  const role = /poetry|poems/.test(subjects)
    ? 'Poet'
    : /drama|plays/.test(subjects)
      ? 'Playwright'
      : /fiction|novel/.test(subjects)
        ? 'Novelist'
        : 'Writer';
  if (!bio && topWork) {
    // Facts Open Library has even without a biography
    const more =
      workCount > 1 ? ` and ${workCount - 1} other ${workCount === 2 ? 'work' : 'works'}` : '';
    bio = `${String(author?.name ?? name)} is the author of ${topWork}${more}.`;
  }
  if (!bio && !photo) return null;
  return {
    bio: bio
      .replace(/\s*\(\[Source\]\[\d+\]\)|\[\d+\]:\s*\S+/g, '')
      .trim()
      .slice(0, 1500),
    image_url: photo ? `https://covers.openlibrary.org/a/id/${photo}-L.jpg` : '',
    designation: role,
    designations: [role],
    source: 'openlibrary',
    source_url: `https://openlibrary.org/authors/${key}`,
  };
}

// Bump when the lookup gets better, so authors that found nothing are tried again at once
const PROFILE_VERSION = 2;

/** Whether this author still needs (another) lookup. */
export function needsProfile(a: Doc): boolean {
  if (a.profile_locked) return false;
  if (!a.profile_checked_at) return true;
  const complete = a.bio && a.image_url;
  if (complete) return false;
  if ((a.profile_version ?? 1) < PROFILE_VERSION) return true;
  return Date.now() - new Date(a.profile_checked_at).getTime() > RETRY_DAYS * 86400000;
}

/** Look one author up and save what was found. Never throws. */
export async function enrichAuthor(a: Doc): Promise<Doc> {
  if (!needsProfile(a)) return a;
  try {
    // The author's own books on Bookmart help find the right person
    const titles = (
      await (await col('books'))
        .find({ author_ids: a._id })
        .project({ title: 1 })
        .limit(3)
        .toArray()
    ).map((b) => String(b.title));
    const wiki = (await fromWikipedia(a.name)) ?? (await fromWikidata(a.name));
    const ol = !wiki || !wiki.image_url || !wiki.bio ? await fromOpenLibrary(a.name, titles) : null;
    const set: Doc = { profile_checked_at: new Date(), profile_version: PROFILE_VERSION };
    // A full Wikipedia biography beats a one-line Wikidata description
    const wikiBioIsShort =
      wiki?.source === 'wikidata' && (ol?.bio?.length ?? 0) > (wiki?.bio.length ?? 0);
    const bio = (wikiBioIsShort ? ol?.bio : wiki?.bio) || ol?.bio || wiki?.bio;
    const image = wiki?.image_url || ol?.image_url;
    // Keep anything already there (e.g. imported from Open Library with the book)
    if (bio && !a.bio) set.bio = bio;
    if (image && !a.image_url) set.image_url = image;
    const best = wiki ?? ol;
    if (best) {
      if (!a.designation || a.designation === 'Author') set.designation = best.designation;
      set.designations = best.designations;
      set.profile_source = wikiBioIsShort && ol ? ol.source : best.source;
      set.profile_source_url = wikiBioIsShort && ol ? ol.source_url : best.source_url;
    }
    await (await col('authors')).updateOne({ _id: a._id }, { $set: set });
    return { ...a, ...set };
  } catch {
    return a;
  }
}

/**
 * Enrich the authors that need it, waiting at most `budgetMs`. Lookups still running
 * when the budget ends keep going and are saved for the next request.
 */
export async function enrichAuthors(authors: Doc[], budgetMs = 3500): Promise<Doc[]> {
  const todo = authors.filter(needsProfile).slice(0, 10);
  if (!todo.length) return authors;
  const done = new Map<unknown, Doc>();
  const work = Promise.all(todo.map((a) => enrichAuthor(a).then((r) => done.set(a._id, r))));
  try {
    after(() => work); // keep the serverless function alive until every lookup is saved
  } catch {
    // outside a request (scripts/tests): nothing to keep alive
  }
  await Promise.race([work, new Promise((r) => setTimeout(r, budgetMs))]);
  return authors.map((a) => done.get(a._id) ?? a);
}

/** Average rating and number of reviews across each author's books (real reviews only). */
export async function authorRatings(
  authorIds: number[]
): Promise<Map<number, { rating: number; count: number }>> {
  const out = new Map<number, { rating: number; count: number }>();
  if (!authorIds.length) return out;
  const rows = await (await col('books'))
    .aggregate([
      { $match: { author_ids: { $in: authorIds } } },
      { $lookup: { from: 'book_reviews', localField: '_id', foreignField: 'book_id', as: 'r' } },
      { $unwind: '$r' },
      { $unwind: '$author_ids' },
      { $match: { author_ids: { $in: authorIds } } },
      { $group: { _id: '$author_ids', avg: { $avg: '$r.rating' }, n: { $sum: 1 } } },
    ])
    .toArray();
  for (const r of rows)
    out.set(r._id as number, { rating: Math.round(r.avg * 10) / 10, count: r.n });
  return out;
}
