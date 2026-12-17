/**
 * Seller listing rules (spec §03–05, §08). Used by individual listings and by every bulk row,
 * so both paths validate and decide in exactly the same way.
 *
 *  readListingInput()  raw form/row  → normalized input + field errors (Block)
 *  evaluateListing()   normalized    → catalogue resolution, review flags, reject reason,
 *                                      and the outcome: BLOCKED | REJECT | REVIEW | AUTO_APPROVE
 */
import { env } from './env';
import {
  BINDINGS,
  CATEGORY_SLUGS,
  LANGUAGES,
  SUBCATEGORIES,
  catalogueOut,
  checkIsbn,
  editionDifferences,
  findByIsbn,
  matchWithoutIsbn,
  type BookFields,
  type CatalogueInfo,
} from './catalogue';
import { CANONICAL_GENRES, col, type Doc } from './db';

// ── Reference values ───────────────────────────────────────

export const LISTING_TYPES = ['NEW', 'USED'] as const;
export const LISTING_METHODS = ['INDIVIDUAL', 'BULK'] as const;
export const ISBN_AVAILABLE = ['YES', 'NO', 'CANNOT_LOCATE'] as const;
export const NO_ISBN_REASONS = [
  'NOT_ASSIGNED',
  'VINTAGE',
  'LOCAL_PUBLICATION',
  'UNREADABLE',
  'CANNOT_LOCATE',
  'OTHER',
] as const;
export const CONDITIONS = ['LIKE_NEW', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE'] as const;
export const CONDITION_LABEL: Record<string, string> = {
  NEW: 'New',
  LIKE_NEW: 'Like New',
  VERY_GOOD: 'Very Good',
  GOOD: 'Good',
  ACCEPTABLE: 'Acceptable',
};
export const CONDITION_CODE: Record<string, string> = {
  LIKE_NEW: 'A',
  VERY_GOOD: 'B',
  GOOD: 'C',
  ACCEPTABLE: 'D',
};
export const DEFECTS = [
  'HANDWRITTEN_NOTES',
  'HIGHLIGHTING',
  'OWNER_NAME',
  'YELLOWED_PAGES',
  'FOLDED_PAGES',
  'TORN_COVER',
  'DAMAGED_SPINE',
  'LOOSE_BINDING',
  'WATER_STAINS',
  'MISSING_PAGES',
  'UNREADABLE_PAGES',
  'ACTIVE_MOULD',
  'OTHER_DAMAGE',
] as const;
export const DEFECT_LABEL: Record<string, string> = {
  HANDWRITTEN_NOTES: 'Handwritten notes',
  HIGHLIGHTING: 'Highlighting',
  OWNER_NAME: 'Previous owner name',
  YELLOWED_PAGES: 'Yellowed pages',
  FOLDED_PAGES: 'Folded pages',
  TORN_COVER: 'Torn cover',
  DAMAGED_SPINE: 'Damaged spine',
  LOOSE_BINDING: 'Loose binding',
  WATER_STAINS: 'Water stains',
  MISSING_PAGES: 'Missing pages',
  UNREADABLE_PAGES: 'Unreadable pages',
  ACTIVE_MOULD: 'Active mould',
  OTHER_DAMAGE: 'Other damage',
};
/** Defects that make a copy ineligible for a standard listing. */
export const BLOCKING_DEFECTS = ['MISSING_PAGES', 'UNREADABLE_PAGES', 'ACTIVE_MOULD'];
/** Visible defects that need a close-up damage photo. */
export const DAMAGE_PHOTO_DEFECTS = [
  'HANDWRITTEN_NOTES',
  'HIGHLIGHTING',
  'FOLDED_PAGES',
  'TORN_COVER',
  'DAMAGED_SPINE',
  'LOOSE_BINDING',
  'WATER_STAINS',
  'OTHER_DAMAGE',
];
/** Defects inconsistent with a grade (soft check → review, not a block). */
export const GRADE_CONFLICTS: Record<string, string[]> = {
  LIKE_NEW: [
    'HANDWRITTEN_NOTES',
    'HIGHLIGHTING',
    'TORN_COVER',
    'DAMAGED_SPINE',
    'LOOSE_BINDING',
    'WATER_STAINS',
    'FOLDED_PAGES',
  ],
  VERY_GOOD: ['TORN_COVER', 'LOOSE_BINDING', 'WATER_STAINS'],
  GOOD: [],
  ACCEPTABLE: [],
};
export const DISPATCH_HOURS = [0, 24, 48, 72, 120] as const;
export const DISPATCH_LABEL: Record<number, string> = {
  0: 'Same day',
  24: 'Within 24 hours',
  48: 'Within 48 hours',
  72: 'Within 72 hours',
  120: 'Within 5 days',
};
export const IMAGE_TYPES = [
  'FRONT',
  'BACK',
  'PUBLICATION',
  'INSIDE',
  'SPINE',
  'DAMAGE',
  'ADDITIONAL',
] as const;
export const IMAGE_LABEL: Record<string, string> = {
  FRONT: 'Front cover',
  BACK: 'Back cover / barcode',
  PUBLICATION: 'Publication page',
  INSIDE: 'Inside pages',
  SPINE: 'Spine / binding',
  DAMAGE: 'Damage close-up',
  ADDITIONAL: 'Additional view',
};
export const MAX_IMAGES = 12;
export const DOCUMENT_KINDS = [
  'INVOICE',
  'OWNERSHIP',
  'SOURCE',
  'VERIFICATION_PHOTO',
  'OTHER',
] as const;

export const VERIFICATION_STATUSES = [
  'PENDING',
  'UNDER_REVIEW',
  'AUTO_VERIFIED',
  'APPROVED',
  'CHANGES_REQUIRED',
  'REJECTED',
  'REVERIFICATION_REQUIRED',
] as const;
export const LISTING_STATUSES = [
  'DRAFT',
  'UNPUBLISHED',
  'ACTIVE',
  'PAUSED',
  'OUT_OF_STOCK',
  'SUSPENDED',
  'ARCHIVED',
] as const;
export const VERIFIED = ['AUTO_VERIFIED', 'APPROVED'];

export const PRICE_MAX = 100000;
export const NEW_QTY_MAX = 10000;
export const USED_QTY_MAX = 50;
export const MAX_QTY_PER_ORDER = 10;

export const FLAG_LABEL: Record<string, string> = {
  ISBN_NOT_FOUND: 'ISBN not found in Bookmart or external catalogues',
  NO_ISBN: 'Book has no ISBN',
  NEW_CATALOGUE_RECORD: 'New catalogue record (check for duplicates)',
  EDITION_MISMATCH: 'Copy details differ from the catalogue record',
  TITLE_MISMATCH: 'Title differs from the ISBN record',
  SUSPICIOUS_PRICE: 'Price is far below MRP',
  PRICE_ABOVE_ORIGINAL: 'Used price is above the original price',
  NEW_SELLER_USED: 'New seller: used-book condition check',
  CONDITION_INCONSISTENT: 'Defects do not match the condition grade',
  RARE_COPY: 'Signed or rare copy',
  LARGE_NEW_STOCK: 'Large new stock from a new seller without source evidence',
  NO_PUBLICATION_PAGE: 'Publication page photo not available',
  RANDOM_AUDIT: 'Random quality audit',
};

/** Admin queues (spec §09) → the flags/request types that belong in them. */
export const QUEUE_FLAGS: Record<string, string[]> = {
  non_isbn: ['NO_ISBN'],
  isbn_issue: ['ISBN_NOT_FOUND', 'EDITION_MISMATCH', 'TITLE_MISMATCH'],
  used_condition: ['NEW_SELLER_USED', 'CONDITION_INCONSISTENT', 'NO_PUBLICATION_PAGE'],
  suspicious: ['SUSPICIOUS_PRICE', 'PRICE_ABOVE_ORIGINAL', 'LARGE_NEW_STOCK', 'RARE_COPY'],
  duplicates: ['NEW_CATALOGUE_RECORD'],
  audit: ['RANDOM_AUDIT'],
};

// ── Normalized input ───────────────────────────────────────

export interface ListingImage {
  type: string;
  url: string;
}

export interface ListingInput {
  listing_type: 'NEW' | 'USED';
  listing_method: 'INDIVIDUAL' | 'BULK';
  isbn_available: 'YES' | 'NO' | 'CANNOT_LOCATE';
  isbn13: string | null;
  isbn10: string | null;
  no_isbn_reason: string | null;
  no_isbn_reason_other: string;
  catalogue_id: number | null;
  book: BookFields;
  details_confirmed: boolean;
  mrp: number | null;
  original_price: number | null;
  price: number | null;
  quantity: number | null;
  sku: string;
  min_order_qty: number;
  condition: string;
  defects: string[];
  defects_none: boolean;
  defect_description: string;
  all_pages_present: boolean | null;
  all_pages_readable: boolean | null;
  reason_for_selling: string;
  rare: { printing: string; signed: boolean; provenance: string };
  source: { publisher_distributor: string };
  images: ListingImage[];
  document_ids: number[];
  publication_page_unavailable_reason: string;
  shipping: {
    pickup_location_id: number | null;
    packed_weight_g: number | null;
    length_cm: number | null;
    width_cm: number | null;
    height_cm: number | null;
    dispatch_hours: number | null;
  };
  declarations: {
    authenticity: boolean;
    stock_available: boolean;
    listing_policy: boolean;
    actual_photos: boolean;
    condition_accuracy: boolean;
  };
}

type Errors = Record<string, string>;

const s = (v: unknown, max = 500) =>
  v === undefined || v === null ? '' : String(v).trim().slice(0, max);

function yes(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  return ['true', '1', 'yes', 'y', 'on'].includes(
    String(v ?? '')
      .trim()
      .toLowerCase()
  );
}

/** true / false / null (unanswered); accepts Yes/No text from spreadsheets. */
function triBool(v: unknown): boolean | null {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  if (typeof v === 'boolean') return v;
  const t = String(v).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(t)) return true;
  if (['false', '0', 'no', 'n'].includes(t)) return false;
  return null;
}

function nameList(v: unknown, max = 6): string[] {
  const items = Array.isArray(v) ? v : String(v ?? '').split(/[;,]/);
  return [...new Set(items.map((x) => s(x, 80)).filter(Boolean))].slice(0, max);
}

function number(v: unknown, field: string, errors: Errors, opts: { int?: boolean } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(n)) {
    errors[field] = 'Enter a number.';
    return null;
  }
  if (opts.int && !Number.isInteger(n)) {
    errors[field] = 'Enter a whole number.';
    return null;
  }
  return n;
}

const pick = <T extends string>(v: unknown, allowed: readonly T[]): T | null => {
  const t = s(v)
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return (allowed as readonly string[]).includes(t) ? (t as T) : null;
};

/** Accepts "/api/v1/media/12/" or "https://host/api/v1/media/12/" → "/api/v1/media/12/". */
export function mediaPathOf(url: unknown): string | null {
  const m = /\/api\/v1\/media\/(\d+)\/?$/.exec(String(url ?? '').trim());
  return m ? `/api/v1/media/${m[1]}/` : null;
}

export function mediaIdOf(url: unknown): number | null {
  const m = /\/api\/v1\/media\/(\d+)\/?$/.exec(String(url ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** Parses raw form/row values. Format problems become field errors; nothing is required here. */
export function readListingInput(raw: Doc): { input: ListingInput; errors: Errors } {
  const errors: Errors = {};
  const listing_type = pick(raw.listing_type, LISTING_TYPES);
  if (!listing_type) errors.listing_type = 'Choose New or Pre-owned.';
  const listing_method = pick(raw.listing_method, LISTING_METHODS) ?? 'INDIVIDUAL';
  const isbn_available = pick(raw.isbn_available, ISBN_AVAILABLE) ?? 'YES';

  let isbn13: string | null = null;
  let isbn10: string | null = null;
  const rawIsbn = s(raw.isbn, 40);
  if (isbn_available === 'YES' && rawIsbn) {
    const check = checkIsbn(rawIsbn);
    if (check.ok) {
      isbn13 = check.isbn13;
      isbn10 = check.isbn10;
    } else errors.isbn = check.reason;
  }

  const b = (raw.book ?? {}) as Doc;
  const category = s(b.category, 40).toLowerCase();
  const book: BookFields = {
    title: s(b.title, 200),
    subtitle: s(b.subtitle, 200),
    authors: nameList(b.authors),
    authors_unknown: yes(b.authors_unknown),
    publisher: s(b.publisher, 120),
    self_published: yes(b.self_published),
    translators: nameList(b.translators),
    languages: nameList(b.languages, 4).map(
      (l) => LANGUAGES.find((x) => x.toLowerCase() === l.toLowerCase()) ?? l
    ),
    category,
    subcategory: s(b.subcategory, 60),
    tags: nameList(b.tags, 10).map((t) => t.slice(0, 30)),
    edition: s(b.edition, 60),
    publication_year: number(b.publication_year, 'publication_year', errors, { int: true }),
    binding: pick(b.binding, BINDINGS) ?? (s(b.binding) ? '__invalid__' : ''),
    page_count: number(b.page_count, 'page_count', errors, { int: true }),
    description: s(b.description, 3000),
    country_of_origin: s(b.country_of_origin, 60),
    academic: {
      subject: s(b.academic?.subject, 80),
      grade: s(b.academic?.grade, 40),
      board: s(b.academic?.board, 60),
      course: s(b.academic?.course, 80),
      exam: s(b.academic?.exam, 80),
      syllabus_year: s(b.academic?.syllabus_year, 20),
    },
  };
  if (book.binding === '__invalid__') {
    errors.binding = 'Choose Paperback, Hardcover, Spiral, Board book or Other.';
    book.binding = '';
  }

  const defects = nameList(raw.defects, 20)
    .map((d) => d.toUpperCase().replace(/[\s-]+/g, '_'))
    .filter((d, i, arr) => arr.indexOf(d) === i);
  const unknownDefect = defects.find((d) => !(DEFECTS as readonly string[]).includes(d));
  if (unknownDefect) errors.defects = `Unknown defect "${unknownDefect}".`;

  const images: ListingImage[] = [];
  for (const img of Array.isArray(raw.images) ? raw.images : []) {
    const type = pick((img as Doc)?.type, IMAGE_TYPES);
    const url = mediaPathOf((img as Doc)?.url);
    if (!type || !url) {
      errors.images = 'One of the photos is not valid. Remove it and add it again.';
      continue;
    }
    images.push({ type, url });
  }

  const ship = (raw.shipping ?? {}) as Doc;
  const decl = (raw.declarations ?? {}) as Doc;
  const dispatch = number(ship.dispatch_hours, 'dispatch_hours', errors, { int: true });

  const input: ListingInput = {
    listing_type: listing_type ?? 'NEW',
    listing_method,
    isbn_available,
    isbn13,
    isbn10,
    no_isbn_reason:
      isbn_available === 'CANNOT_LOCATE'
        ? 'CANNOT_LOCATE'
        : isbn_available === 'NO'
          ? pick(raw.no_isbn_reason, NO_ISBN_REASONS)
          : null,
    no_isbn_reason_other: s(raw.no_isbn_reason_other, 200),
    catalogue_id: number(raw.catalogue_id, 'catalogue_id', errors, { int: true }),
    book,
    details_confirmed: yes(raw.details_confirmed),
    mrp: number(raw.mrp, 'mrp', errors),
    original_price: number(raw.original_price, 'original_price', errors),
    price: number(raw.price ?? raw.selling_price, 'price', errors),
    quantity: number(raw.quantity, 'quantity', errors, { int: true }),
    sku: s(raw.sku ?? raw.seller_sku, 60),
    min_order_qty: number(raw.min_order_qty, 'min_order_qty', errors, { int: true }) ?? 1,
    condition: listing_type === 'USED' ? (pick(raw.condition, CONDITIONS) ?? '') : 'NEW',
    defects,
    defects_none: yes(raw.defects_none),
    defect_description: s(raw.defect_description, 1000),
    all_pages_present: triBool(raw.all_pages_present),
    all_pages_readable: triBool(raw.all_pages_readable),
    reason_for_selling: s(raw.reason_for_selling, 200),
    rare: {
      printing: s(raw.rare?.printing, 80),
      signed: yes(raw.rare?.signed),
      provenance: s(raw.rare?.provenance, 500),
    },
    source: { publisher_distributor: s(raw.source?.publisher_distributor, 150) },
    images,
    document_ids: (Array.isArray(raw.document_ids) ? raw.document_ids : [])
      .map(Number)
      .filter((n: number) => Number.isInteger(n) && n > 0)
      .slice(0, 10),
    publication_page_unavailable_reason: s(raw.publication_page_unavailable_reason, 200),
    shipping: {
      pickup_location_id: number(ship.pickup_location_id, 'pickup_location_id', errors, {
        int: true,
      }),
      packed_weight_g: number(ship.packed_weight_g, 'packed_weight_g', errors),
      length_cm: number(ship.length_cm, 'length_cm', errors),
      width_cm: number(ship.width_cm, 'width_cm', errors),
      height_cm: number(ship.height_cm, 'height_cm', errors),
      dispatch_hours: dispatch,
    },
    declarations: {
      authenticity: yes(decl.authenticity),
      stock_available: yes(decl.stock_available),
      listing_policy: yes(decl.listing_policy),
      actual_photos: yes(decl.actual_photos),
      condition_accuracy: yes(decl.condition_accuracy),
    },
  };
  if (raw.condition && listing_type === 'USED' && !input.condition)
    errors.condition = 'Choose Like New, Very Good, Good or Acceptable.';
  return { input, errors };
}

// ── Evaluation ─────────────────────────────────────────────

export type Outcome = 'BLOCKED' | 'REJECT' | 'REVIEW' | 'AUTO_APPROVE';

export interface Evaluation {
  errors: Errors;
  flags: string[];
  reject_reason: string | null;
  outcome: Outcome;
  /** Catalogue record the offer points at (null → one is created when the listing is saved). */
  record: Doc | null;
  recordInfo: CatalogueInfo | null;
  /** Cached external metadata when the ISBN is known outside Bookmart. */
  external: CatalogueInfo | null;
  /** The record is still pending and belongs to this seller, so their edits update it. */
  ownPendingRecord: boolean;
  /** Blank fields of an approved record that this seller is allowed to fill in. */
  fillBlanks: Doc;
  isbnStatus: 'MATCHED' | 'EXTERNAL_MATCH' | 'NOT_FOUND' | 'NO_ISBN';
  sku: string;
  editionDiffs: string[];
}

export interface EvaluateContext {
  seller: Doc;
  /** The listing being edited (its own SKU / offer is not a duplicate of itself). */
  listingId?: number | null;
  /** Extra SKUs already claimed in the same bulk upload. */
  reservedSkus?: Set<string>;
  /** Skips the random audit (used when re-validating without submitting). */
  dryRun?: boolean;
}

const currentYear = () => new Date().getFullYear();

/** Cached ISBN lookups (filled by the lookup endpoint and bulk processing). */
export async function cachedExternal(isbn13: string): Promise<CatalogueInfo | null> {
  const doc = await (await col('isbn_lookups')).findOne({ _id: isbn13 as never });
  return (doc?.result as CatalogueInfo | null) ?? null;
}

export async function cacheExternal(isbn13: string, result: CatalogueInfo | null) {
  await (
    await col('isbn_lookups')
  ).updateOne(
    { _id: isbn13 as never },
    { $set: { result, looked_up_at: new Date() } },
    { upsert: true }
  );
}

export async function evaluateListing(
  input: ListingInput,
  ctx: EvaluateContext
): Promise<Evaluation> {
  const errors: Errors = {};
  const flags = new Set<string>();
  let reject: string | null = null;
  const isUsed = input.listing_type === 'USED';

  // 1. Identification ────────────────────────────────────
  if (input.isbn_available === 'YES' && !input.isbn13)
    errors.isbn ??= 'Enter the ISBN, or choose "No ISBN" if the book does not have one.';
  if (input.isbn_available === 'NO') {
    if (!input.no_isbn_reason) errors.no_isbn_reason = 'Tell us why the book has no ISBN.';
    else if (input.no_isbn_reason === 'OTHER' && input.no_isbn_reason_other.length < 3)
      errors.no_isbn_reason_other = 'Describe the reason in a few words.';
  }

  // 2. Catalogue resolution ──────────────────────────────
  let record: Doc | null = null;
  let external: CatalogueInfo | null = null;
  let isbnStatus: Evaluation['isbnStatus'] = input.isbn13 ? 'NOT_FOUND' : 'NO_ISBN';
  const books = await col('books');
  if (input.catalogue_id) {
    record = await books.findOne({ _id: input.catalogue_id as never });
    if (!record) errors.catalogue_id = 'That catalogue record no longer exists. Search again.';
    else if (input.isbn13 && record.isbn_13 && record.isbn_13 !== input.isbn13)
      errors.isbn = 'This ISBN belongs to a different catalogue record. Search again.';
  }
  if (!record && input.isbn13) record = await findByIsbn(input.isbn13, input.isbn10);
  if (record) isbnStatus = input.isbn13 ? 'MATCHED' : 'NO_ISBN';
  else if (input.isbn13) {
    external = await cachedExternal(input.isbn13);
    if (external) isbnStatus = 'EXTERNAL_MATCH';
  }
  if (!record && !input.isbn13 && input.book.title) {
    record = await matchWithoutIsbn(input.book);
  }

  const recordInfo = record ? await catalogueOut(record) : null;
  const ownPendingRecord =
    !!record &&
    recordInfo?.status === 'PENDING_REVIEW' &&
    record.created_by_seller_id === ctx.seller._id;
  // What the book fields are checked against: an approved record's own values win.
  const useRecordValues = !!recordInfo && !ownPendingRecord;
  const effective: BookFields = useRecordValues
    ? {
        ...input.book,
        title: recordInfo!.title || input.book.title,
        subtitle: recordInfo!.subtitle || input.book.subtitle,
        authors: recordInfo!.authors.length ? recordInfo!.authors : input.book.authors,
        publisher: recordInfo!.publisher || input.book.publisher,
        languages: recordInfo!.languages.length ? recordInfo!.languages : input.book.languages,
        category: recordInfo!.category || input.book.category,
        subcategory: recordInfo!.subcategory || input.book.subcategory,
        binding: recordInfo!.binding || input.book.binding,
        description: recordInfo!.description || input.book.description,
        edition: recordInfo!.edition || input.book.edition,
        publication_year: recordInfo!.publication_year ?? input.book.publication_year,
        page_count: recordInfo!.page_count ?? input.book.page_count,
      }
    : input.book;

  // Blank fields on an approved shared record can be filled (not changed) by the seller.
  const fillBlanks: Doc = {};
  if (useRecordValues) {
    const r = recordInfo!;
    if (!r.subtitle && input.book.subtitle) fillBlanks.subtitle = input.book.subtitle;
    if (!r.publisher && input.book.publisher) fillBlanks.publisher = input.book.publisher;
    if (!r.languages.length && input.book.languages.length)
      fillBlanks.languages = input.book.languages;
    if (!r.category && input.book.category) fillBlanks.category = input.book.category;
    if (!r.subcategory && input.book.subcategory) fillBlanks.subcategory = input.book.subcategory;
    if (!r.binding && input.book.binding) fillBlanks.binding = input.book.binding;
    if (!r.description && input.book.description) fillBlanks.description = input.book.description;
    if (!r.edition && input.book.edition) fillBlanks.edition = input.book.edition;
    if (!r.publication_year && input.book.publication_year)
      fillBlanks.publication_year = input.book.publication_year;
    if (!r.page_count && input.book.page_count) fillBlanks.page_count = input.book.page_count;
  }

  // 3. Shared book information (§02) ─────────────────────
  const b = effective;
  if (b.title.length < 2) errors.title = 'Enter the title exactly as printed on the book.';
  if (!b.authors.length && !b.authors_unknown)
    errors.authors = 'Add the author, or tick "Author unknown / anonymous".';
  if (!isUsed && !b.publisher && !b.self_published)
    errors.publisher = 'New books need the publisher, or tick "Self-published".';
  if (!b.languages.length) errors.languages = 'Choose the language of the book.';
  else if (b.languages.some((l) => !(LANGUAGES as readonly string[]).includes(l)))
    errors.languages = 'Choose languages from the list.';
  if (!b.category) errors.category = 'Choose a category.';
  else if (!CATEGORY_SLUGS.includes(b.category))
    errors.category = 'Choose a category from the list.';
  else {
    const subs = SUBCATEGORIES[b.category] ?? [];
    const canonical = subs.find((x) => x.toLowerCase() === b.subcategory.trim().toLowerCase());
    if (canonical) {
      b.subcategory = canonical;
      if (fillBlanks.subcategory) fillBlanks.subcategory = canonical;
      if (input.book.subcategory.trim().toLowerCase() === canonical.toLowerCase())
        input.book.subcategory = canonical;
    }
    const catName = CANONICAL_GENRES.find((g) => g.slug === b.category)?.name ?? b.category;
    if (subs.length && !b.subcategory)
      errors.subcategory = `Choose a subcategory of ${catName}: ${subs.join(', ')}.`;
    else if (b.subcategory && subs.length && !canonical)
      errors.subcategory = `"${b.subcategory}" is not a subcategory of ${catName}. Use: ${subs.join(', ')}.`;
  }
  if (!b.binding) errors.binding = 'Choose the binding type.';
  if (b.description.length < 20)
    errors.description = 'Write a short factual description (at least 20 characters).';
  if (
    b.publication_year !== null &&
    (b.publication_year < 1450 || b.publication_year > currentYear() + 1)
  )
    errors.publication_year = `Enter a four-digit year between 1450 and ${currentYear() + 1}.`;
  if (b.page_count !== null && (b.page_count < 1 || b.page_count > 20000))
    errors.page_count = 'Page count must be a positive number.';
  if (!input.details_confirmed)
    errors.details_confirmed =
      'Confirm that the title, edition, language and binding match your copy.';

  let editionDiffs: string[] = [];
  if (recordInfo && !ownPendingRecord) {
    editionDiffs = editionDifferences(recordInfo, input.book);
    if (editionDiffs.length) flags.add('EDITION_MISMATCH');
  }
  if (external && !record) {
    const a = external.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const c = input.book.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (a && c && !a.includes(c) && !c.includes(a)) flags.add('TITLE_MISMATCH');
  }
  if (input.isbn13 && !record && !external) flags.add('ISBN_NOT_FOUND');
  if (!input.isbn13) flags.add('NO_ISBN');
  if ((!record || ownPendingRecord) && !external) flags.add('NEW_CATALOGUE_RECORD');

  // 4. Offer fields (§03 / §04) ──────────────────────────
  const price = input.price;
  if (price === null) errors.price = 'Enter the selling price.';
  else if (price <= 0) errors.price = 'Selling price must be more than ₹0.';
  else if (price > PRICE_MAX) errors.price = `Selling price must be at most ₹${PRICE_MAX}.`;
  else if (Math.round(price * 100) !== price * 100) errors.price = 'Use at most 2 decimal places.';

  if (!isUsed && input.mrp !== null) {
    if (input.mrp <= 0) errors.mrp = 'MRP must be more than ₹0.';
    else if (input.mrp > PRICE_MAX) errors.mrp = `MRP must be at most ₹${PRICE_MAX}.`;
    else if (price !== null && price > input.mrp)
      errors.price = 'Selling price cannot be more than the printed MRP.';
    else if (price !== null && price < input.mrp * 0.25) flags.add('SUSPICIOUS_PRICE');
  }
  if (isUsed && input.original_price !== null) {
    if (input.original_price <= 0) errors.original_price = 'Original price must be more than ₹0.';
    else if (
      price !== null &&
      price > input.original_price &&
      !input.rare.signed &&
      !input.rare.provenance
    )
      flags.add('PRICE_ABOVE_ORIGINAL');
  }

  const qty = input.quantity ?? (isUsed ? 1 : null);
  const qtyMax = isUsed ? USED_QTY_MAX : NEW_QTY_MAX;
  if (qty === null) errors.quantity = 'Enter how many copies you have.';
  else if (qty < 1) errors.quantity = 'Quantity must be at least 1.';
  else if (qty > qtyMax)
    errors.quantity = isUsed
      ? `Group at most ${USED_QTY_MAX} genuinely similar used copies in one offer.`
      : `Quantity must be at most ${NEW_QTY_MAX}.`;
  if (isUsed && (input.rare.signed || input.rare.provenance) && qty !== null && qty > 1)
    errors.quantity = 'List signed, rare or collectible copies one at a time (quantity 1).';
  input.quantity = qty;

  if (input.min_order_qty < 1) errors.min_order_qty = 'Minimum order quantity must be at least 1.';
  else if (input.min_order_qty > MAX_QTY_PER_ORDER)
    errors.min_order_qty = `Minimum order quantity can be at most ${MAX_QTY_PER_ORDER}.`;
  else if (qty !== null && input.min_order_qty > qty)
    errors.min_order_qty = 'Minimum order quantity cannot be more than the stock.';

  // SKU: unique per seller (block), generated later if blank.
  let sku = input.sku;
  if (sku && !/^[A-Za-z0-9][A-Za-z0-9._\-/]{0,39}$/.test(sku))
    errors.sku = 'Use up to 40 letters, numbers, dots, dashes, slashes or underscores.';
  else if (sku) {
    const clash = await (
      await col('store_products')
    ).findOne({
      seller_id: ctx.seller._id,
      sku_lower: sku.toLowerCase(),
      ...(ctx.listingId ? { _id: { $ne: ctx.listingId } } : {}),
      listing_status: { $ne: 'ARCHIVED' },
    } as never);
    if (clash || ctx.reservedSkus?.has(sku.toLowerCase()))
      errors.sku = `SKU "${sku}" is already used by another of your offers. Change it, or update that offer instead.`;
  } else sku = '';

  // Used-book condition (§04)
  if (isUsed) {
    if (!input.condition) errors.condition = 'Choose the condition grade.';
    if (!input.defects.length && !input.defects_none)
      errors.defects = 'Select every defect that applies, or select "No defects".';
    if (input.defects.length && input.defects_none)
      errors.defects = '"No defects" cannot be combined with other defects.';
    if (input.all_pages_present === null)
      errors.all_pages_present = 'Answer: are all pages present?';
    if (input.all_pages_readable === null)
      errors.all_pages_readable = 'Answer: are all pages readable?';
    if (input.defects.length && input.defect_description.length < 10)
      errors.defect_description = 'Describe the selected defects (at least 10 characters).';
    const blocking = input.defects.filter((d) => BLOCKING_DEFECTS.includes(d));
    if (input.all_pages_present === false && !blocking.includes('MISSING_PAGES'))
      blocking.push('MISSING_PAGES');
    if (input.all_pages_readable === false && !blocking.includes('UNREADABLE_PAGES'))
      blocking.push('UNREADABLE_PAGES');
    if (blocking.length) {
      reject = `Not eligible for a standard used listing: ${blocking
        .map((d) => DEFECT_LABEL[d].toLowerCase())
        .join(', ')}.`;
    }
    const conflicts = (GRADE_CONFLICTS[input.condition] ?? []).filter((d) =>
      input.defects.includes(d)
    );
    if (conflicts.length) flags.add('CONDITION_INCONSISTENT');
    if (input.rare.signed || input.rare.provenance) flags.add('RARE_COPY');
  }

  // 5. Photos (§03 / §04) ────────────────────────────────
  const has = (type: string) => input.images.some((i) => i.type === type);
  const imgErr = (type: string, msg: string) => (errors[`images.${type}`] = msg);
  if (input.images.length > MAX_IMAGES) errors.images = `Add at most ${MAX_IMAGES} photos.`;
  const recordCover = !!(recordInfo?.cover_url || external?.cover_url);
  const matchedApproved =
    (!!record && !ownPendingRecord && recordInfo?.status === 'APPROVED') || !!external;
  if (isUsed) {
    if (!has('FRONT')) imgErr('FRONT', 'Add a clear, uncropped photo of the front cover.');
    if (!has('BACK')) imgErr('BACK', 'Add a clear, uncropped photo of the back cover.');
    if (!has('INSIDE')) imgErr('INSIDE', 'Add a photo showing typical inside pages.');
    if (!has('PUBLICATION')) {
      if (input.publication_page_unavailable_reason.length < 5)
        imgErr(
          'PUBLICATION',
          'Add the publication (copyright) page, or explain why it is unavailable.'
        );
      else flags.add('NO_PUBLICATION_PAGE');
    }
    if (
      (input.defects.includes('DAMAGED_SPINE') || input.defects.includes('LOOSE_BINDING')) &&
      !has('SPINE')
    )
      imgErr('SPINE', 'Binding damage was selected: add a photo of the spine.');
    if (input.defects.some((d) => DAMAGE_PHOTO_DEFECTS.includes(d)) && !has('DAMAGE'))
      imgErr('DAMAGE', 'Add a close-up photo of each visible defect you selected.');
  } else {
    if (!recordCover && !has('FRONT'))
      imgErr('FRONT', 'This book has no catalogue cover: add a photo of the front cover.');
    if (!matchedApproved && !has('BACK'))
      imgErr('BACK', 'Unmatched book: add a photo of the back cover / barcode.');
    if (!matchedApproved && !has('PUBLICATION')) {
      if (input.publication_page_unavailable_reason.length < 5)
        imgErr('PUBLICATION', 'Add the publication page, or explain why it is unavailable.');
      else flags.add('NO_PUBLICATION_PAGE');
    }
  }
  // Photos must be this seller's own uploads.
  const ids = input.images.map((i) => mediaIdOf(i.url)).filter((n): n is number => n !== null);
  if (ids.length) {
    const owned = await (
      await col('seller_uploads')
    )
      .find({ _id: { $in: ids }, seller_id: ctx.seller._id } as never)
      .project({ _id: 1 })
      .toArray();
    if (owned.length !== new Set(ids).size)
      errors.images = 'Some photos could not be verified. Remove them and upload again.';
  }
  if (input.document_ids.length) {
    const docs = await (
      await col('seller_documents')
    )
      .find({ _id: { $in: input.document_ids }, seller_id: ctx.seller._id } as never)
      .project({ _id: 1 })
      .toArray();
    if (docs.length !== new Set(input.document_ids).size)
      errors.document_ids = 'Some documents could not be found. Upload them again.';
  }
  if (!isUsed && ctx.seller.trust_level === 'NEW' && (qty ?? 0) > 25 && !input.document_ids.length)
    flags.add('LARGE_NEW_STOCK');

  // 6. Shipping (§05) ────────────────────────────────────
  const sh = input.shipping;
  const loc = (ctx.seller.pickup_locations ?? []).find(
    (p: Doc) => p.id === sh.pickup_location_id && p.is_active !== false
  );
  if (!sh.pickup_location_id) errors.pickup_location_id = 'Choose a pickup location.';
  else if (!loc) errors.pickup_location_id = 'Choose one of your saved pickup locations.';
  if (sh.packed_weight_g === null) errors.packed_weight_g = 'Enter the packed weight in grams.';
  else if (sh.packed_weight_g < 20 || sh.packed_weight_g > 30000)
    errors.packed_weight_g =
      'Packed weight must be between 20 g and 30,000 g (including packaging).';
  for (const [key, label] of [
    ['length_cm', 'Length'],
    ['width_cm', 'Width'],
    ['height_cm', 'Height'],
  ] as const) {
    const v = sh[key];
    if (v === null) errors[key] = `Enter the packed ${label.toLowerCase()} in cm.`;
    else if (v <= 0 || v > 150) errors[key] = `${label} must be between 0.1 and 150 cm.`;
  }
  if (sh.dispatch_hours === null) errors.dispatch_hours = 'Choose a dispatch time.';
  else if (!(DISPATCH_HOURS as readonly number[]).includes(sh.dispatch_hours))
    errors.dispatch_hours = 'Choose same day, 24h, 48h, 72h or 5 days.';

  // 7. Declarations (§05) ────────────────────────────────
  const d = input.declarations;
  if (!d.authenticity)
    errors['declarations.authenticity'] =
      'Confirm the book is lawfully sourced and not an unauthorised copy.';
  if (!d.stock_available)
    errors['declarations.stock_available'] = 'Confirm the quantity is physically available.';
  if (!d.listing_policy) errors['declarations.listing_policy'] = 'Accept the listing policy.';
  const hasActualPhotos = input.images.length > 0;
  if ((isUsed || hasActualPhotos) && !d.actual_photos)
    errors['declarations.actual_photos'] = 'Confirm the photos show the actual copy you will send.';
  if (isUsed && !d.condition_accuracy)
    errors['declarations.condition_accuracy'] = 'Confirm the condition is described accurately.';

  // 8. Duplicate offer (re-uploads must not create a second copy of the same offer).
  if (record && !Object.keys(errors).length) {
    const dupFilter: Doc = {
      seller_id: ctx.seller._id,
      book_id: record._id,
      listing_type: input.listing_type,
      condition: input.condition,
      'shipping.pickup_location_id': sh.pickup_location_id,
      listing_status: { $nin: ['ARCHIVED', 'DRAFT'] },
      verification_status: { $ne: 'REJECTED' },
    };
    if (isUsed) dupFilter.defects = { $all: input.defects, $size: input.defects.length };
    if (ctx.listingId) dupFilter._id = { $ne: ctx.listingId };
    const dup = await (await col('store_products')).findOne(dupFilter as never);
    if (dup)
      errors.duplicate = `You already have this offer (SKU ${dup.sku}). Update its price or stock instead of listing it again.`;
  }

  // 9. Seller-level checks
  if (isUsed && ctx.seller.trust_level === 'NEW') {
    const approvedUsed = await (
      await col('store_products')
    ).countDocuments({
      seller_id: ctx.seller._id,
      listing_type: 'USED',
      verification_status: { $in: VERIFIED },
    } as never);
    if (approvedUsed < 3) flags.add('NEW_SELLER_USED');
  }
  if (!ctx.dryRun && !flags.size && ctx.seller.trust_level !== 'NEW') {
    if (Math.random() < env.storeAuditRate) flags.add('RANDOM_AUDIT');
  }

  // Trusted sellers skip review for price-only signals.
  if (ctx.seller.trust_level === 'TRUSTED') flags.delete('SUSPICIOUS_PRICE');

  // A copy with missing/unreadable pages or mould is rejected outright (§08), whatever else
  // is incomplete: there is nothing the seller could fix to make it listable.
  const outcome: Outcome = reject
    ? 'REJECT'
    : Object.keys(errors).length
      ? 'BLOCKED'
      : flags.size
        ? 'REVIEW'
        : 'AUTO_APPROVE';

  return {
    errors,
    flags: [...flags],
    reject_reason: reject,
    outcome,
    record,
    recordInfo,
    external,
    ownPendingRecord,
    fillBlanks,
    isbnStatus,
    sku,
    editionDiffs,
  };
}

/** Plain-language outcome for previews. */
export function outcomeMessage(e: Evaluation): string {
  switch (e.outcome) {
    case 'BLOCKED':
      return 'Fix the highlighted fields to continue.';
    case 'REJECT':
      return e.reject_reason ?? 'This copy is not eligible for a standard listing.';
    case 'REVIEW':
      return `Will be reviewed before it goes live: ${e.flags.map((f) => FLAG_LABEL[f] ?? f).join('; ')}.`;
    default:
      return 'Passes all checks: it will be published immediately.';
  }
}
