/**
 * Bulk listing (spec §06–08): upload → parse → validate each row → match the catalogue →
 * map images → preview (total / ready / review / failed) → correct → submit.
 *
 * Rows are independent: valid rows can be submitted while failed rows are fixed. Submitting
 * twice never creates a second offer (rows remember their listing, and the duplicate-offer and
 * SKU checks block re-uploaded rows that already exist). Failed rows download as an error file
 * that keeps the original columns, so it can be fixed and uploaded again as is.
 */
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import {
  BINDINGS,
  CATEGORY_SLUGS,
  LANGUAGES,
  SUBCATEGORIES,
  checkIsbn,
  findByIsbn,
} from '../catalogue';
import { CANONICAL_GENRES, col, nextId, type Doc } from '../db';
import { DOWNLOAD_TTL, downloadUserId, signedDownloadUrl } from '../download-token';
import { ApiError, badRequest, iso, json, notFound, trimmed, type Ctx } from '../http';
import {
  CONDITIONS,
  DISPATCH_HOURS,
  FLAG_LABEL,
  IMAGE_LABEL,
  IMAGE_TYPES,
  NO_ISBN_REASONS,
  evaluateListing,
  readListingInput,
} from '../listing-rules';
import { absoluteUrl, saveImage } from '../media';
import type { Route } from '../router';
import { commitListing, now, requireSeller, sellerForUser } from '../seller-core';
import { applyInventoryUpdates, assertImageBytes, lookupIsbnCached } from './seller';

const MAX_ROWS = 500;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1500;
const MAX_ZIP_TOTAL = 60 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_EXTERNAL_LOOKUPS = 100;

// ── Columns ────────────────────────────────────────────────

interface Column {
  key: string;
  need: 'Required' | 'If applicable' | 'Optional';
  help: string;
  width?: number;
  list?: readonly string[];
}

const SHARED_COLUMNS: Column[] = [
  {
    key: 'isbn',
    need: 'If applicable',
    help: 'ISBN-10 or ISBN-13 if the book has one. Keep it as text.',
    width: 18,
  },
  {
    key: 'catalogue_id',
    need: 'If applicable',
    help: 'Bookmart catalogue ID, if you know it.',
    width: 12,
  },
  {
    key: 'no_isbn_reason',
    need: 'If applicable',
    help: `When there is no ISBN: ${NO_ISBN_REASONS.join(', ')}.`,
    width: 18,
    list: NO_ISBN_REASONS,
  },
  {
    key: 'title',
    need: 'If applicable',
    help: 'Title as printed. Needed when the ISBN is not in the catalogue.',
    width: 30,
  },
  { key: 'subtitle', need: 'Optional', help: 'Subtitle.', width: 20 },
  {
    key: 'author',
    need: 'If applicable',
    help: 'Author(s), separated by ";". Write "Unknown" if not known.',
    width: 22,
  },
  {
    key: 'publisher',
    need: 'If applicable',
    help: 'Publisher, or "Self-published". Needed for unmatched new books.',
    width: 20,
  },
  { key: 'language', need: 'If applicable', help: 'Language(s), separated by ";".', width: 12 },
  {
    key: 'category',
    need: 'If applicable',
    help: `One of: ${CATEGORY_SLUGS.join(', ')}.`,
    width: 12,
    list: CATEGORY_SLUGS,
  },
  { key: 'subcategory', need: 'If applicable', help: 'See the Categories sheet.', width: 18 },
  { key: 'edition', need: 'Optional', help: 'Edition number or description.', width: 12 },
  { key: 'publication_year', need: 'Optional', help: 'Four-digit year.', width: 10 },
  { key: 'page_count', need: 'Optional', help: 'Number of pages.', width: 10 },
  {
    key: 'binding_type',
    need: 'If applicable',
    help: `One of: ${BINDINGS.join(', ')}.`,
    width: 14,
    list: BINDINGS,
  },
  {
    key: 'description',
    need: 'If applicable',
    help: 'Short factual description (20+ characters) for unmatched books.',
    width: 30,
  },
];

const SHIPPING_COLUMNS: Column[] = [
  { key: 'selling_price', need: 'Required', help: 'Your price in ₹ (positive).', width: 12 },
  {
    key: 'quantity',
    need: 'Required',
    help: 'Whole number of copies you physically have.',
    width: 9,
  },
  {
    key: 'seller_sku',
    need: 'Optional',
    help: 'Your unique stock code. Generated if blank.',
    width: 14,
  },
  { key: 'min_order_qty', need: 'Optional', help: 'Default 1. Cannot exceed quantity.', width: 10 },
  { key: 'packed_weight_g', need: 'Required', help: 'Weight with packaging, in grams.', width: 12 },
  { key: 'package_length_cm', need: 'Required', help: 'Outer packed length (cm).', width: 12 },
  { key: 'package_width_cm', need: 'Required', help: 'Outer packed width (cm).', width: 12 },
  { key: 'package_height_cm', need: 'Required', help: 'Outer packed height (cm).', width: 12 },
  {
    key: 'pickup_location_id',
    need: 'Optional',
    help: 'Overrides the upload default. IDs are on the Pickup locations sheet.',
    width: 12,
  },
  {
    key: 'dispatch_time_hours',
    need: 'Optional',
    help: 'Overrides the default: 0 (same day), 24, 48, 72 or 120.',
    width: 12,
  },
];

const DEFECT_COLUMNS: Record<string, string> = {
  handwritten_notes: 'HANDWRITTEN_NOTES',
  highlighted_pages: 'HIGHLIGHTING',
  owner_name_present: 'OWNER_NAME',
  yellowed_pages: 'YELLOWED_PAGES',
  folded_pages: 'FOLDED_PAGES',
  torn_cover: 'TORN_COVER',
  damaged_spine: 'DAMAGED_SPINE',
  loose_binding: 'LOOSE_BINDING',
  water_stains: 'WATER_STAINS',
  missing_pages: 'MISSING_PAGES',
  unreadable_pages: 'UNREADABLE_PAGES',
  active_mould: 'ACTIVE_MOULD',
  other_damage: 'OTHER_DAMAGE',
};

const NEW_COLUMNS: Column[] = [
  ...SHARED_COLUMNS,
  { key: 'mrp', need: 'If applicable', help: 'Printed MRP in ₹, where printed.', width: 10 },
  ...SHIPPING_COLUMNS,
  {
    key: 'image_group_id',
    need: 'If applicable',
    help: "Folder name of this row's photos in the ZIP (needed when photos are required).",
    width: 14,
  },
  {
    key: 'publication_page_unavailable_reason',
    need: 'Optional',
    help: 'Why the publication page photo is missing, if it is.',
    width: 20,
  },
  {
    key: 'evidence_reference',
    need: 'If applicable',
    help: 'Name or ID of an uploaded invoice / source document.',
    width: 16,
  },
];

const USED_COLUMNS: Column[] = [
  ...SHARED_COLUMNS,
  {
    key: 'condition_grade',
    need: 'Required',
    help: CONDITIONS.join(', '),
    width: 14,
    list: CONDITIONS,
  },
  ...Object.keys(DEFECT_COLUMNS).map(
    (key): Column => ({
      key,
      need: 'Required',
      help: ['missing_pages', 'unreadable_pages', 'active_mould'].includes(key)
        ? 'TRUE / FALSE. TRUE blocks a standard listing.'
        : 'TRUE / FALSE',
      width: 10,
      list: ['TRUE', 'FALSE'],
    })
  ),
  {
    key: 'defect_description',
    need: 'If applicable',
    help: 'Describe any defect marked TRUE.',
    width: 26,
  },
  { key: 'original_price', need: 'Optional', help: 'Original printed price, if known.', width: 10 },
  ...SHIPPING_COLUMNS,
  {
    key: 'image_group_id',
    need: 'Required',
    help: 'Unique photo folder for this row (e.g. OLD001).',
    width: 14,
  },
  {
    key: 'publication_page_unavailable_reason',
    need: 'If applicable',
    help: 'Why the publication page photo is missing, if it is.',
    width: 20,
  },
  {
    key: 'ownership_evidence_reference',
    need: 'If applicable',
    help: 'Name or ID of an uploaded document, if requested.',
    width: 16,
  },
];

const INVENTORY_COLUMNS: Column[] = [
  { key: 'seller_sku', need: 'Required', help: 'SKU of an existing offer.', width: 16 },
  {
    key: 'selling_price',
    need: 'Optional',
    help: 'New price in ₹ (blank = unchanged).',
    width: 12,
  },
  {
    key: 'quantity',
    need: 'Optional',
    help: 'New stock (blank = unchanged, 0 = out of stock).',
    width: 10,
  },
];

const columnsFor = (type: string) =>
  type === 'USED' ? USED_COLUMNS : type === 'INVENTORY' ? INVENTORY_COLUMNS : NEW_COLUMNS;

/** listing-rules error key → spreadsheet column + suggested fix. */
const ERROR_COLUMN: Record<string, [string, string]> = {
  isbn: ['isbn', 'Check every digit, or leave isbn blank and fill no_isbn_reason.'],
  catalogue_id: ['catalogue_id', 'Remove catalogue_id or use one from the catalogue search.'],
  no_isbn_reason: ['no_isbn_reason', `Use one of: ${NO_ISBN_REASONS.join(', ')}.`],
  no_isbn_reason_other: ['no_isbn_reason', 'Use a specific reason from the list.'],
  title: ['title', 'Enter the title exactly as printed.'],
  authors: ['author', 'Enter the author, or "Unknown".'],
  publisher: ['publisher', 'Enter the publisher, or "Self-published".'],
  languages: ['language', `Use: ${LANGUAGES.slice(0, 6).join(', ')}, …`],
  category: ['category', `Use: ${CATEGORY_SLUGS.join(', ')}.`],
  subcategory: ['subcategory', 'Use a subcategory from the Categories sheet.'],
  binding: ['binding_type', `Use: ${BINDINGS.join(', ')}.`],
  description: ['description', 'Write at least 20 characters describing the book.'],
  publication_year: ['publication_year', 'Use a four-digit year.'],
  page_count: ['page_count', 'Use a positive whole number.'],
  details_confirmed: ['title', 'Check the book details.'],
  price: ['selling_price', 'Use a positive amount, not above MRP.'],
  mrp: ['mrp', 'Use the printed MRP, or leave blank.'],
  original_price: ['original_price', 'Use a positive amount, or leave blank.'],
  quantity: ['quantity', 'Use a whole number of copies.'],
  sku: ['seller_sku', 'Use a unique SKU, or leave blank to generate one.'],
  min_order_qty: ['min_order_qty', 'Use 1 to 10, not above quantity.'],
  condition: ['condition_grade', `Use: ${CONDITIONS.join(', ')}.`],
  defects: ['handwritten_notes', 'Fill every defect column with TRUE or FALSE.'],
  defect_description: ['defect_description', 'Describe the defects marked TRUE.'],
  all_pages_present: ['missing_pages', 'Fill missing_pages with TRUE or FALSE.'],
  all_pages_readable: ['unreadable_pages', 'Fill unreadable_pages with TRUE or FALSE.'],
  images: ['image_group_id', 'Upload the photos again.'],
  document_ids: ['evidence_reference', 'Upload the document, then use its name or ID.'],
  pickup_location_id: ['pickup_location_id', 'Use an ID from the Pickup locations sheet.'],
  packed_weight_g: ['packed_weight_g', 'Grams including packaging (20–30000).'],
  length_cm: ['package_length_cm', 'Centimetres (0.1–150).'],
  width_cm: ['package_width_cm', 'Centimetres (0.1–150).'],
  height_cm: ['package_height_cm', 'Centimetres (0.1–150).'],
  dispatch_hours: ['dispatch_time_hours', 'Use 0, 24, 48, 72 or 120.'],
  duplicate: [
    'seller_sku',
    'Remove this row, or update the existing offer with Price & stock update.',
  ],
};

function rowError(key: string, reason: string) {
  if (key.startsWith('images.')) {
    const type = key.slice(7);
    return {
      field: 'image_group_id',
      reason,
      fix: `Add the ${IMAGE_LABEL[type]?.toLowerCase() ?? 'photo'} (file named ${type.toLowerCase()}.jpg in the row's folder, or add it in the app).`,
    };
  }
  if (key.startsWith('declarations.'))
    return { field: '(upload)', reason, fix: 'Accept the declarations when uploading.' };
  const [field, fix] = ERROR_COLUMN[key] ?? [key, 'Correct this value.'];
  return { field, reason, fix };
}

// ── File reading ───────────────────────────────────────────

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as Doc;
    if (Array.isArray(o.richText)) return o.richText.map((t: Doc) => t.text).join('');
    if ('result' in o) return cellText(o.result);
    if ('text' in o) return String(o.text);
    if ('error' in o) return '';
    return '';
  }
  return String(v);
}

const headerKey = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface ParsedRow {
  row_number: number;
  raw: Record<string, string>;
}

async function readSheet(file: File, requiredHeader: string): Promise<ParsedRow[]> {
  if (file.size > MAX_FILE_BYTES)
    throw badRequest({ file: 'The file must be at most 4 MB. Split it into smaller uploads.' });
  const bytes = Buffer.from(await file.arrayBuffer());
  let table: string[][] = [];
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    } catch {
      throw badRequest({ file: 'Could not read this Excel file. Save it as .xlsx and try again.' });
    }
    const ws = wb.getWorksheet('Books') ?? wb.worksheets[0];
    if (!ws) throw badRequest({ file: 'The workbook has no sheets.' });
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const values = row.values as unknown[];
      const cells: string[] = [];
      for (let c = 1; c < values.length; c++) cells[c - 1] = cellText(values[c]).trim();
      table[rowNumber - 1] = cells;
    });
    table = Array.from(table, (r) => r ?? []);
  } else {
    const text = bytes.toString('utf8');
    if (/[\x00-\x08]/.test(text.slice(0, 2000)))
      throw badRequest({ file: 'Upload the template as .xlsx or .csv.' });
    table = parseCsv(text).map((r) => r.map((c) => c.trim()));
  }
  const headerIndex = table.findIndex((r) =>
    r.map((h) => headerKey(h ?? '')).includes(requiredHeader)
  );
  if (headerIndex < 0)
    throw badRequest({
      file: `Could not find the header row (it must include "${requiredHeader}"). Use the Bookmart template.`,
    });
  const headers = table[headerIndex].map((h) => headerKey(h ?? ''));
  const rows: ParsedRow[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const cells = table[i] ?? [];
    if (!cells.some((c) => c && c.trim())) continue;
    const raw: Record<string, string> = {};
    headers.forEach((h, c) => {
      if (h && h !== 'errors') raw[h] = (cells[c] ?? '').trim();
    });
    rows.push({ row_number: i + 1, raw });
  }
  if (!rows.length) throw badRequest({ file: 'The file has no book rows under the header.' });
  if (rows.length > MAX_ROWS)
    throw badRequest({
      file: `Upload at most ${MAX_ROWS} rows at a time (this file has ${rows.length}).`,
    });
  return rows;
}

// ── Images from a ZIP ──────────────────────────────────────

const IMAGE_NAME_TYPES: [RegExp, string][] = [
  [/^(front|cover|front_cover)/, 'FRONT'],
  [/^(back|back_cover|barcode)/, 'BACK'],
  [/^(publication|pub|copyright|imprint)/, 'PUBLICATION'],
  [/^(pages|inside|inner)/, 'INSIDE'],
  [/^(spine|binding)/, 'SPINE'],
  [/^(damage|defect)/, 'DAMAGE'],
];

function imageTypeOf(name: string): string {
  const base = name.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  for (const [rx, type] of IMAGE_NAME_TYPES) if (rx.test(base)) return type;
  return 'ADDITIONAL';
}

/** Reads a ZIP of photos laid out as GROUP/front.jpg (or GROUP_front.jpg). Never touches disk. */
function readImageZip(
  bytes: Uint8Array
): { group: string; type: string; name: string; data: Uint8Array }[] {
  let total = 0;
  let count = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        const name = f.name.replace(/\\/g, '/');
        if (name.endsWith('/') || name.includes('__MACOSX') || /(^|\/)\./.test(name)) return false;
        if (!/\.(jpe?g|png|webp|heic)$/i.test(name)) return false;
        if (f.originalSize > MAX_IMAGE_BYTES) return false;
        total += f.originalSize;
        count++;
        if (count > MAX_ZIP_ENTRIES || total > MAX_ZIP_TOTAL)
          throw new ApiError(400, 'The ZIP is too large: at most 1500 photos and 60 MB in total.');
        return true;
      },
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw badRequest({ images_zip: 'Could not open the ZIP file.' });
  }
  const out = [];
  for (const [path, data] of Object.entries(files)) {
    if (data.length > MAX_IMAGE_BYTES) continue;
    const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
    const file = parts[parts.length - 1];
    let group = parts.length >= 2 ? parts[parts.length - 2] : '';
    let name = file;
    if (!group) {
      const m =
        /^(.+?)[_-](front|back|publication|pub|copyright|pages|inside|spine|binding|damage|defect|additional|extra)/i.exec(
          file
        );
      if (!m) continue;
      group = m[1];
      name = file.slice(m[1].length + 1);
    }
    out.push({ group: group.trim().toLowerCase(), type: imageTypeOf(name), name: path, data });
  }
  return out;
}

function sniffImage(data: Uint8Array): string | null {
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47)
    return 'image/png';
  if (
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57
  )
    return 'image/webp';
  if (data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70)
    return 'image/heic';
  return null;
}

async function storeSellerImage(
  seller: Doc,
  data: Uint8Array,
  type: string,
  name: string
): Promise<string | null> {
  const mime = sniffImage(data);
  if (!mime) return null;
  const file = new File([data as unknown as ArrayBuffer], name, { type: mime });
  const url = await saveImage(file, 'image');
  const id = Number(/(\d+)\/?$/.exec(url)![1]);
  await (
    await col('seller_uploads')
  ).insertOne({ _id: id, seller_id: seller._id, created_at: now() } as never);
  return url;
}

/** Adds photos to rows by image_group_id; returns file names that matched no row. */
async function mapZipImages(seller: Doc, job: Doc, bytes: Uint8Array): Promise<string[]> {
  const entries = readImageZip(bytes);
  const unmatched: string[] = [];
  const byGroup = new Map<string, Doc>();
  for (const row of job.rows) {
    const g = String(row.raw.image_group_id ?? '')
      .trim()
      .toLowerCase();
    if (g && !row.listing_id) byGroup.set(g, row);
  }
  for (const e of entries) {
    const row = byGroup.get(e.group);
    if (!row) {
      unmatched.push(e.name);
      continue;
    }
    const url = await storeSellerImage(
      seller,
      e.data,
      e.type,
      e.name.split('/').pop() ?? 'photo.jpg'
    );
    if (!url) {
      unmatched.push(`${e.name} (not a valid image)`);
      continue;
    }
    setRowImage(row, e.type, url);
  }
  return unmatched;
}

function setRowImage(row: Doc, type: string, url: string) {
  const images: Doc[] = row.images ?? [];
  const repeatable = type === 'DAMAGE' || type === 'ADDITIONAL';
  row.images = repeatable
    ? [...images, { type, url }]
    : [...images.filter((i) => i.type !== type), { type, url }];
  if (row.images.length > 12) row.images = row.images.slice(-12);
}

// ── Row → listing form ─────────────────────────────────────

const GRADE_LETTER: Record<string, string> = {
  A: 'LIKE_NEW',
  B: 'VERY_GOOD',
  C: 'GOOD',
  D: 'ACCEPTABLE',
};
/** Accepts LIKE_NEW, "Like New", "A" or "Like New (A)". */
function gradeOf(v: string): string {
  const t = v.trim().replace(/\s*\([A-D]\)\s*$/i, '');
  return GRADE_LETTER[t.toUpperCase()] ?? t;
}

const truthy = (v: string) => ['true', 'yes', 'y', '1'].includes(v.trim().toLowerCase());
const falsy = (v: string) => ['false', 'no', 'n', '0'].includes(v.trim().toLowerCase());

function categorySlug(v: string): string {
  const t = v.trim().toLowerCase();
  if (!t) return '';
  const hit = CANONICAL_GENRES.find((g) => g.slug === t || g.name.toLowerCase() === t);
  return hit ? hit.slug : t;
}

async function rowToForm(row: ParsedRow, job: Doc, seller: Doc, documents: Doc[]) {
  const r = row.raw;
  const parseErrors: Record<string, string> = {};
  let isbn = r.isbn ?? '';
  // Spreadsheets drop leading zeros from ISBN-10s typed as numbers.
  if (/^\d{9}$/.test(isbn) || /^\d{8}X$/i.test(isbn)) isbn = isbn.padStart(10, '0');
  const catalogueId = Number(r.catalogue_id) || null;
  let isbnAvailable = 'YES';
  if (!isbn && catalogueId) {
    const rec = await (await col('books')).findOne({ _id: catalogueId as never });
    if (rec?.isbn_13) isbn = rec.isbn_13;
    else isbnAvailable = 'NO';
  } else if (!isbn) isbnAvailable = r.no_isbn_reason ? 'NO' : 'YES';

  const authorsRaw = (r.author ?? '').trim();
  const unknown = ['unknown', 'anonymous', 'n/a'].includes(authorsRaw.toLowerCase());
  const publisher = (r.publisher ?? '').trim();
  const selfPublished = /^self[\s-]?published$/i.test(publisher);

  const defects: string[] = [];
  if (job.listing_type === 'USED') {
    for (const [colName, code] of Object.entries(DEFECT_COLUMNS)) {
      const v = r[colName] ?? '';
      if (truthy(v)) defects.push(code);
      else if (!falsy(v)) parseErrors[colName] = `${colName}: enter TRUE or FALSE.`;
    }
  }
  const pickup = r.pickup_location_id
    ? Number(r.pickup_location_id)
    : job.defaults.pickup_location_id;
  const dispatch =
    r.dispatch_time_hours !== undefined && r.dispatch_time_hours !== ''
      ? Number(r.dispatch_time_hours)
      : job.defaults.dispatch_hours;
  const evidenceRef = (r.evidence_reference ?? r.ownership_evidence_reference ?? '')
    .trim()
    .toLowerCase();
  const documentIds = evidenceRef
    ? documents
        .filter(
          (d) =>
            String(d._id) === evidenceRef ||
            String(d.name).toLowerCase() === evidenceRef ||
            String(d.name)
              .toLowerCase()
              .replace(/\.[a-z0-9]+$/, '') === evidenceRef
        )
        .map((d) => d._id)
    : [];
  if (evidenceRef && !documentIds.length)
    parseErrors.document_ids = `No uploaded document is named "${evidenceRef}".`;

  const form: Doc = {
    listing_type: job.listing_type,
    listing_method: 'BULK',
    isbn_available: isbnAvailable,
    isbn,
    no_isbn_reason: r.no_isbn_reason ?? '',
    catalogue_id: catalogueId,
    details_confirmed: true,
    book: {
      title: r.title ?? '',
      subtitle: r.subtitle ?? '',
      authors: unknown
        ? []
        : authorsRaw
            .split(';')
            .map((a) => a.trim())
            .filter(Boolean),
      authors_unknown: unknown,
      publisher: selfPublished ? '' : publisher,
      self_published: selfPublished,
      languages: (r.language ?? '')
        .split(';')
        .map((l) => l.trim())
        .filter(Boolean),
      category: categorySlug(r.category ?? ''),
      subcategory: r.subcategory ?? '',
      edition: r.edition ?? '',
      publication_year: r.publication_year ?? '',
      binding: r.binding_type ?? '',
      page_count: r.page_count ?? '',
      description: r.description ?? '',
    },
    mrp: r.mrp ?? '',
    original_price: r.original_price ?? '',
    price: r.selling_price ?? '',
    quantity: r.quantity ?? '',
    sku: r.seller_sku ?? '',
    min_order_qty: r.min_order_qty || 1,
    condition: gradeOf(r.condition_grade ?? ''),
    defects,
    defects_none: job.listing_type === 'USED' && !defects.length,
    defect_description: r.defect_description ?? '',
    all_pages_present: job.listing_type === 'USED' ? !defects.includes('MISSING_PAGES') : null,
    all_pages_readable: job.listing_type === 'USED' ? !defects.includes('UNREADABLE_PAGES') : null,
    publication_page_unavailable_reason: r.publication_page_unavailable_reason ?? '',
    document_ids: documentIds,
    shipping: {
      pickup_location_id: pickup,
      packed_weight_g: r.packed_weight_g ?? '',
      length_cm: r.package_length_cm ?? '',
      width_cm: r.package_width_cm ?? '',
      height_cm: r.package_height_cm ?? '',
      dispatch_hours: dispatch,
    },
    declarations: job.declarations,
  };
  return { form, parseErrors };
}

/** Fills blank book fields from an external ISBN match (never overrides what the seller typed). */
function fillFromExternal(form: Doc, ext: Doc) {
  const b = form.book;
  if (!b.title) b.title = ext.title;
  if (!b.subtitle) b.subtitle = ext.subtitle;
  if (!b.authors.length && !b.authors_unknown && ext.authors?.length) b.authors = ext.authors;
  if (!b.publisher && !b.self_published) b.publisher = ext.publisher;
  if (!b.languages.length && ext.languages?.length) b.languages = ext.languages;
  if (!b.category && ext.category) b.category = ext.category;
  if (!b.publication_year && ext.publication_year) b.publication_year = ext.publication_year;
  if (!b.page_count && ext.page_count) b.page_count = ext.page_count;
  if (!b.description && ext.description) b.description = ext.description;
}

// ── Evaluating rows ────────────────────────────────────────

function offerKey(form: Doc, recordId: number | null): string {
  return JSON.stringify([
    recordId ?? form.isbn ?? String(form.book?.title ?? '').toLowerCase(),
    form.listing_type,
    form.condition,
    [...(form.defects ?? [])].sort(),
    form.shipping?.pickup_location_id,
  ]);
}

async function evaluateRow(
  seller: Doc,
  row: Doc,
  reservedSkus: Set<string>,
  seen: Map<string, number>
) {
  row.form.images = row.images ?? [];
  const { input, errors } = readListingInput(row.form);
  const ev = await evaluateListing(input, { seller, reservedSkus, dryRun: true });
  const all: Record<string, string> = { ...row.parse_errors, ...errors, ...ev.errors };
  const key = offerKey(row.form, ev.record?._id ?? null);
  const dupOf = seen.get(key);
  if (dupOf && ev.outcome !== 'REJECT')
    all.duplicate = `Same offer as row ${dupOf}. Combine the quantities into one row.`;
  else seen.set(key, row.row_number);
  if (input.sku) reservedSkus.add(input.sku.toLowerCase());

  row.title = ev.recordInfo?.title || ev.external?.title || input.book.title || '(no title)';
  row.isbn = input.isbn13;
  row.catalogue_status = ev.recordInfo
    ? 'MATCHED'
    : ev.external
      ? 'EXTERNAL_MATCH'
      : input.isbn13
        ? 'NOT_FOUND'
        : 'NO_ISBN';
  row.flags = ev.flags;
  row.reject_reason = ev.reject_reason;
  row.errors = Object.entries(all).map(([k, v]) => rowError(k, v));
  row.missing_images = Object.keys(all)
    .filter((k) => k.startsWith('images.'))
    .map((k) => k.slice(7));
  if (ev.reject_reason) {
    row.status = 'FAILED';
    row.errors = [
      {
        field: 'missing_pages',
        reason: ev.reject_reason,
        fix: 'Not eligible for a standard listing: remove this row.',
      },
    ];
  } else if (Object.keys(all).length) row.status = 'FAILED';
  else row.status = ev.outcome === 'REVIEW' ? 'REVIEW' : 'READY';
}

async function revalidate(seller: Doc, job: Doc) {
  const reserved = new Set<string>();
  const seen = new Map<string, number>();
  for (const row of job.rows) {
    if (row.listing_id) {
      if (row.form?.sku) reserved.add(String(row.form.sku).toLowerCase());
      continue;
    }
    await evaluateRow(seller, row, reserved, seen);
  }
  job.counts = countRows(job.rows);
}

function countRows(rows: Doc[]) {
  return {
    total: rows.length,
    ready: rows.filter((r) => r.status === 'READY').length,
    review: rows.filter((r) => r.status === 'REVIEW').length,
    failed: rows.filter((r) => r.status === 'FAILED').length,
    submitted: rows.filter((r) => r.status === 'SUBMITTED').length,
  };
}

/** Looks unknown ISBNs up outside Bookmart (bounded) and fills blank fields. */
async function enrichFromExternal(rows: Doc[]) {
  const pending: { row: Doc; isbn13: string }[] = [];
  for (const row of rows) {
    const check = row.form.isbn ? checkIsbn(row.form.isbn) : null;
    if (!check?.ok) continue;
    if (await findByIsbn(check.isbn13, check.isbn10)) continue;
    pending.push({ row, isbn13: check.isbn13 });
  }
  const unique = [...new Set(pending.map((p) => p.isbn13))].slice(0, MAX_EXTERNAL_LOOKUPS);
  const results = new Map<string, Doc | null>();
  for (let i = 0; i < unique.length; i += 8) {
    const batch = unique.slice(i, i + 8);
    const found = await Promise.all(batch.map((isbn) => lookupIsbnCached(isbn)));
    batch.forEach((isbn, k) => results.set(isbn, found[k] as Doc | null));
  }
  for (const p of pending) {
    const ext = results.get(p.isbn13);
    if (ext) fillFromExternal(p.row.form, ext);
  }
}

// ── Jobs ───────────────────────────────────────────────────

function readDeclarations(fields: Doc, type: string) {
  let decl: Doc = {};
  if (typeof fields.declarations === 'string') {
    try {
      decl = JSON.parse(fields.declarations);
    } catch {
      decl = {};
    }
  } else if (fields.declarations && typeof fields.declarations === 'object')
    decl = fields.declarations;
  const yes = (v: unknown) => v === true || v === 'true';
  const out = {
    authenticity: yes(decl.authenticity),
    stock_available: yes(decl.stock_available),
    listing_policy: yes(decl.listing_policy),
    actual_photos: yes(decl.actual_photos),
    condition_accuracy: yes(decl.condition_accuracy),
  };
  const errors: Record<string, string> = {};
  if (!out.authenticity)
    errors['declarations.authenticity'] = 'Confirm every book is lawfully sourced and genuine.';
  if (!out.stock_available)
    errors['declarations.stock_available'] = 'Confirm the quantities are physically available.';
  if (!out.listing_policy) errors['declarations.listing_policy'] = 'Accept the listing policy.';
  if (type === 'USED') {
    if (!out.actual_photos)
      errors['declarations.actual_photos'] = 'Confirm the photos show the actual copies.';
    if (!out.condition_accuracy)
      errors['declarations.condition_accuracy'] = 'Confirm the conditions are accurate.';
  }
  return { decl: out, errors };
}

function jobOut(ctx: Ctx, job: Doc, withRows = true) {
  return {
    id: job._id,
    listing_type: job.listing_type,
    file_name: job.file_name,
    status: job.status,
    counts: job.counts,
    defaults: job.defaults,
    unmatched_images: job.unmatched_images ?? [],
    created_at: iso(job.created_at),
    updated_at: iso(job.updated_at),
    submitted_at: iso(job.submitted_at),
    can_submit: job.rows.some((r: Doc) => !r.listing_id && ['READY', 'REVIEW'].includes(r.status)),
    rows: withRows
      ? job.rows.map((r: Doc) => ({
          row_number: r.row_number,
          title: r.title,
          isbn: r.isbn ?? null,
          sku: r.raw.seller_sku || r.sku || null,
          image_group_id: r.raw.image_group_id || null,
          catalogue_status: r.catalogue_status,
          status: r.status,
          result: r.result ?? null,
          listing_id: r.listing_id ?? null,
          errors: r.errors ?? [],
          flags: (r.flags ?? []).map((f: string) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
          images: (r.images ?? []).map((i: Doc) => ({
            type: i.type,
            label: IMAGE_LABEL[i.type] ?? i.type,
            url: absoluteUrl(ctx.origin, i.url),
          })),
          missing_images: r.missing_images ?? [],
          price: r.raw.selling_price ?? '',
          quantity: r.raw.quantity ?? '',
        }))
      : undefined,
  };
}

async function getOwnJob(ctx: Ctx, seller: Doc) {
  const job = await (
    await col('bulk_upload_jobs')
  ).findOne({
    _id: Number(ctx.params.id),
    seller_id: seller._id,
  } as never);
  if (!job) throw notFound('Upload not found.');
  return job;
}

async function saveJob(job: Doc) {
  job.updated_at = now();
  await (await col('bulk_upload_jobs')).replaceOne({ _id: job._id } as never, job);
}

async function createJob(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const { fields, files } = await ctx.body();
  const type = trimmed(fields.listing_type).toUpperCase();
  if (type !== 'NEW' && type !== 'USED')
    throw badRequest({ listing_type: 'Choose New or Pre-owned books.' });
  const file = files.file;
  if (!file) throw badRequest({ file: 'Choose the filled-in template (.xlsx or .csv).' });
  const errors: Record<string, string> = {};
  const pickupId = Number(fields.default_pickup_location_id);
  if (!(seller.pickup_locations ?? []).some((p: Doc) => p.id === pickupId && p.is_active !== false))
    errors.default_pickup_location_id = 'Choose a default pickup location.';
  const dispatch = Number(fields.default_dispatch_hours);
  if (!(DISPATCH_HOURS as readonly number[]).includes(dispatch))
    errors.default_dispatch_hours = 'Choose a default dispatch time.';
  const { decl, errors: declErrors } = readDeclarations(fields, type);
  Object.assign(errors, declErrors);
  if (Object.keys(errors).length) throw badRequest(errors);

  const parsed = await readSheet(file, 'selling_price');
  let documentIds: number[] = [];
  try {
    documentIds = JSON.parse(String(fields.document_ids ?? '[]'))
      .map(Number)
      .filter((n: number) => n > 0);
  } catch {
    documentIds = [];
  }
  const documents = documentIds.length
    ? await (
        await col('seller_documents')
      )
        .find({ _id: { $in: documentIds }, seller_id: seller._id } as never)
        .project({ data: 0 })
        .toArray()
    : [];

  const job: Doc = {
    _id: await nextId('bulk_upload_jobs'),
    seller_id: seller._id,
    listing_type: type,
    file_name: (file.name || 'upload').slice(0, 120),
    defaults: { pickup_location_id: pickupId, dispatch_hours: dispatch },
    declarations: decl,
    document_ids: documents.map((d) => d._id),
    status: 'PREVIEW',
    rows: [],
    created_at: now(),
  };
  for (const p of parsed) {
    const { form, parseErrors } = await rowToForm(p, job, seller, documents);
    job.rows.push({
      row_number: p.row_number,
      raw: p.raw,
      form,
      parse_errors: parseErrors,
      images: [],
    });
  }
  await enrichFromExternal(job.rows);
  if (files.images_zip) {
    if (files.images_zip.size > MAX_FILE_BYTES)
      throw badRequest({
        images_zip: 'Upload photos in ZIPs of at most 4 MB, or add them row by row.',
      });
    job.unmatched_images = await mapZipImages(
      seller,
      job,
      new Uint8Array(await files.images_zip.arrayBuffer())
    );
  }
  await revalidate(seller, job);
  job.updated_at = now();
  await (await col('bulk_upload_jobs')).insertOne(job as never);
  return json(jobOut(ctx, job), 201);
}

async function listJobs(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const jobs = await (
    await col('bulk_upload_jobs')
  )
    .find({ seller_id: seller._id } as never)
    .sort({ created_at: -1 })
    .limit(50)
    .toArray();
  return json({ results: jobs.map((j) => jobOut(ctx, j, false)) });
}

async function jobDetail(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  return json(jobOut(ctx, await getOwnJob(ctx, seller)));
}

async function addZip(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const job = await getOwnJob(ctx, seller);
  const { files } = await ctx.body();
  const zip = files.images_zip ?? files.file;
  if (!zip) throw badRequest({ images_zip: 'Choose a ZIP of photos.' });
  if (zip.size > MAX_FILE_BYTES)
    throw badRequest({
      images_zip: 'Upload photos in ZIPs of at most 4 MB, or add them row by row.',
    });
  job.unmatched_images = await mapZipImages(seller, job, new Uint8Array(await zip.arrayBuffer()));
  await revalidate(seller, job);
  await saveJob(job);
  return json(jobOut(ctx, job));
}

function findRow(job: Doc, rowNumber: number): Doc {
  const row = job.rows.find((r: Doc) => r.row_number === rowNumber);
  if (!row) throw notFound('Row not found.');
  if (row.listing_id) throw badRequest('This row is already listed. Edit the listing instead.');
  return row;
}

async function addRowImage(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const job = await getOwnJob(ctx, seller);
  const row = findRow(job, Number(ctx.params.row));
  const { fields, files } = await ctx.body();
  const type = trimmed(fields.type).toUpperCase();
  if (!(IMAGE_TYPES as readonly string[]).includes(type))
    throw badRequest({ type: 'Choose which photo this is.' });
  const file = files.image;
  if (!file) throw badRequest({ image: 'Choose a photo.' });
  await assertImageBytes(file, 'image');
  const url = await saveImage(file, 'image');
  const id = Number(/(\d+)\/?$/.exec(url)![1]);
  await (
    await col('seller_uploads')
  ).insertOne({ _id: id, seller_id: seller._id, created_at: now() } as never);
  setRowImage(row, type, url);
  await revalidate(seller, job);
  await saveJob(job);
  return json(jobOut(ctx, job));
}

async function removeRowImage(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const job = await getOwnJob(ctx, seller);
  const row = findRow(job, Number(ctx.params.row));
  const target = trimmed(ctx.query.get('url'));
  const path = /\/api\/v1\/media\/\d+\/?$/.exec(target)?.[0];
  row.images = (row.images ?? []).filter(
    (i: Doc) => !path || !i.url.endsWith(path.replace(/\/$/, '') + '/')
  );
  await revalidate(seller, job);
  await saveJob(job);
  return json(jobOut(ctx, job));
}

async function submitJob(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const job = await getOwnJob(ctx, seller);
  await revalidate(seller, job);
  let created = 0;
  for (const row of job.rows) {
    if (row.listing_id || !['READY', 'REVIEW'].includes(row.status)) continue;
    const { input } = readListingInput(row.form);
    const ev = await evaluateListing(input, { seller });
    if (ev.outcome === 'BLOCKED' || ev.outcome === 'REJECT') {
      row.status = 'FAILED';
      row.errors = Object.entries(ev.errors).map(([k, v]) => rowError(k, v));
      continue;
    }
    const doc = await commitListing({
      seller,
      actorId: user._id,
      input,
      evaluation: ev,
      form: row.form,
      bulkJobId: job._id,
    });
    row.listing_id = doc._id;
    row.sku = doc.sku;
    row.form.sku = doc.sku;
    row.status = 'SUBMITTED';
    row.result = doc.verification_status === 'AUTO_VERIFIED' ? 'LIVE' : 'IN_REVIEW';
    created++;
  }
  job.counts = countRows(job.rows);
  job.status = job.counts.failed ? 'PARTIAL' : 'SUBMITTED';
  job.submitted_at = now();
  await saveJob(job);
  return json({ ...jobOut(ctx, job), created });
}

async function deleteJob(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const job = await getOwnJob(ctx, seller);
  if (job.rows.some((r: Doc) => r.listing_id))
    throw badRequest('Some rows are already listed, so this upload is kept in your history.');
  await (await col('bulk_upload_jobs')).deleteOne({ _id: job._id } as never);
  return new Response(null, { status: 204 });
}

// ── Downloads (templates and error files) ──────────────────

async function downloadLink(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const kind = trimmed(fields.kind);
  const format = trimmed(fields.format) === 'csv' ? 'csv' : 'xlsx';
  let path: string;
  if (kind === 'template') {
    const type = trimmed(fields.listing_type).toUpperCase();
    if (!['NEW', 'USED', 'INVENTORY'].includes(type))
      throw badRequest({ listing_type: 'Choose NEW, USED or INVENTORY.' });
    path = `/api/v1/store/seller/bulk/template/?type=${type}&format=${format}`;
  } else if (kind === 'errors') {
    const id = Number(fields.job_id);
    if (!id) throw badRequest({ job_id: 'Which upload?' });
    path = `/api/v1/store/seller/bulk/jobs/${id}/errors/?format=${format}`;
  } else if (kind === 'document') {
    const id = Number(fields.document_id);
    if (!id) throw badRequest({ document_id: 'Which document?' });
    path = `/api/v1/store/seller/documents/${id}/`;
  } else throw badRequest({ kind: 'Use template, errors or document.' });
  // Access is checked again when the file is downloaded.
  return json({ url: await signedDownloadUrl(ctx, user._id, path), expires_in: DOWNLOAD_TTL });
}

function csvOf(rows: string[][]): string {
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '\uFEFF' + rows.map((r) => r.map((c) => esc(c ?? '')).join(',')).join('\r\n') + '\r\n';
}

function fileResponse(body: Uint8Array | string, name: string, type: string) {
  return new Response(typeof body === 'string' ? body : new Uint8Array(body), {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function addBooksSheet(wb: ExcelJS.Workbook, columns: Column[], extra: string[] = []) {
  const ws = wb.addWorksheet('Books', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    ...columns.map((c) => ({
      header: c.key,
      key: c.key,
      width: c.width ?? 14,
      style: { numFmt: '@' },
    })),
    ...extra.map((e) => ({ header: e, key: e, width: 50 })),
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF008080' } };
  columns.forEach((c, i) => {
    const cell = ws.getRow(1).getCell(i + 1);
    cell.note = `${c.need}. ${c.help}`;
    if (c.list && c.list.join(',').length < 250) {
      const letter = ws.getColumn(i + 1).letter;
      (
        ws as unknown as { dataValidations: { add: (r: string, v: Doc) => void } }
      ).dataValidations.add(`${letter}2:${letter}${MAX_ROWS + 1}`, {
        type: 'list',
        allowBlank: true,
        formulae: [`"${c.list.join(',')}"`],
      });
    }
  });
  return ws;
}

async function buildTemplate(type: string, seller: Doc | null): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bookmart';
  const columns = columnsFor(type);
  addBooksSheet(wb, columns);
  const help = wb.addWorksheet('Instructions');
  help.columns = [
    { header: 'Column', key: 'k', width: 26 },
    { header: 'Requirement', key: 'n', width: 14 },
    { header: 'What to enter', key: 'h', width: 80 },
  ];
  help.getRow(1).font = { bold: true };
  for (const c of columns) help.addRow({ k: c.key, n: c.need, h: c.help });
  help.addRow({});
  const notes =
    type === 'INVENTORY'
      ? [
          'One row per existing offer. Blank cells keep the current value. Price and stock changes do not need review.',
        ]
      : [
          'Each row is one offer for one edition and pickup location. Keep the ISBN column as text.',
          'Fill the "Books" sheet only; do not rename the columns. Delete nothing above row 1.',
          'Example (illustrative only): isbn 9780140449136, selling_price 399, quantity 20, packed_weight_g 500, 22 x 15 x 4 cm, seller_sku NEW001.',
          type === 'USED'
            ? 'Photos: ZIP with one folder per image_group_id, e.g. OLD001/front.jpg, back.jpg, publication.jpg, pages.jpg, spine.jpg, damage.jpg. Missing required photos block only that row.'
            : 'Photos are only needed when the book has no catalogue cover or is not matched: ZIP with GROUP/front.jpg, back.jpg, publication.jpg.',
          'Group only genuinely similar copies in one row. List signed, rare or uniquely damaged copies one per row.',
        ];
  for (const n of notes) help.addRow({ k: 'Note', h: n });
  if (type !== 'INVENTORY') {
    const cats = wb.addWorksheet('Categories');
    cats.columns = [
      { header: 'category', key: 'c', width: 16 },
      { header: 'subcategory', key: 's', width: 30 },
    ];
    cats.getRow(1).font = { bold: true };
    for (const [c, subs] of Object.entries(SUBCATEGORIES))
      for (const s of subs) cats.addRow({ c, s });
    const langs = wb.addWorksheet('Languages');
    langs.columns = [{ header: 'language', key: 'l', width: 16 }];
    langs.getRow(1).font = { bold: true };
    for (const l of LANGUAGES) langs.addRow({ l });
    const pick = wb.addWorksheet('Pickup locations');
    pick.columns = [
      { header: 'pickup_location_id', key: 'id', width: 18 },
      { header: 'name', key: 'label', width: 20 },
      { header: 'address', key: 'a', width: 60 },
    ];
    pick.getRow(1).font = { bold: true };
    for (const p of (seller?.pickup_locations ?? []).filter((x: Doc) => x.is_active !== false))
      pick.addRow({
        id: p.id,
        label: p.label,
        a: `${p.line1}, ${p.city}, ${p.state} ${p.pincode}`,
      });
    if (!seller)
      pick.addRow({ id: '', label: 'Download the template from the app to see your IDs.' });
  }
  return wb;
}

async function template(ctx: Ctx) {
  const type = trimmed(ctx.query.get('type')).toUpperCase() || 'NEW';
  if (!['NEW', 'USED', 'INVENTORY'].includes(type))
    throw badRequest({ type: 'Use NEW, USED or INVENTORY.' });
  const userId = await downloadUserId(ctx);
  const seller = userId ? await sellerForUser(userId) : null;
  const name = `bookmart-${type.toLowerCase()}-${type === 'INVENTORY' ? 'stock-update' : 'books'}-template`;
  if (ctx.query.get('format') === 'csv') {
    return fileResponse(
      csvOf([columnsFor(type).map((c) => c.key)]),
      `${name}.csv`,
      'text/csv; charset=utf-8'
    );
  }
  const wb = await buildTemplate(type, seller);
  return fileResponse(new Uint8Array(await wb.xlsx.writeBuffer()), `${name}.xlsx`, XLSX_TYPE);
}

async function errorFile(ctx: Ctx) {
  const userId = await downloadUserId(ctx);
  if (!userId) throw new ApiError(401, 'Sign in again to download this file.');
  const seller = await sellerForUser(userId);
  if (!seller) throw notFound('Upload not found.');
  const job = await (
    await col('bulk_upload_jobs')
  ).findOne({
    _id: Number(ctx.params.id),
    seller_id: seller._id,
  } as never);
  if (!job) throw notFound('Upload not found.');
  const failed = job.rows.filter((r: Doc) => r.status === 'FAILED');
  const columns = columnsFor(job.listing_type);
  const errorRows = failed.flatMap((r: Doc) =>
    (r.errors ?? []).map((e: Doc) => [String(r.row_number), e.field, e.reason, e.fix])
  );
  const name = `bookmart-upload-${job._id}-errors`;
  if (ctx.query.get('format') === 'csv') {
    return fileResponse(
      csvOf([['row_number', 'column', 'reason', 'suggested_fix'], ...errorRows]),
      `${name}.csv`,
      'text/csv; charset=utf-8'
    );
  }
  const wb = new ExcelJS.Workbook();
  const books = addBooksSheet(wb, columns, ['errors']);
  for (const r of failed) {
    const values: Doc = { ...r.raw };
    values.errors = (r.errors ?? []).map((e: Doc) => `${e.field}: ${e.reason}`).join(' | ');
    books.addRow(values);
  }
  const errs = wb.addWorksheet('Errors', { views: [{ state: 'frozen', ySplit: 1 }] });
  errs.columns = [
    { header: 'row_number', key: 'r', width: 12 },
    { header: 'column', key: 'c', width: 22 },
    { header: 'reason', key: 'm', width: 60 },
    { header: 'suggested_fix', key: 'f', width: 60 },
  ];
  errs.getRow(1).font = { bold: true };
  for (const [r, c, m, f] of errorRows) errs.addRow({ r, c, m, f });
  wb.worksheets.reverse();
  return fileResponse(new Uint8Array(await wb.xlsx.writeBuffer()), `${name}.xlsx`, XLSX_TYPE);
}

// ── Bulk price & stock update ──────────────────────────────

async function inventoryUpload(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const { files } = await ctx.body();
  if (!files.file) throw badRequest({ file: 'Choose the filled-in stock update file.' });
  const rows = await readSheet(files.file, 'seller_sku');
  const updates = rows.map((r) => {
    const num = (v?: string) =>
      v === undefined || v.trim() === '' ? undefined : Number(v.replace(/[₹,\s]/g, ''));
    return {
      sku: r.raw.seller_sku,
      price: num(r.raw.selling_price),
      quantity: num(r.raw.quantity),
    };
  });
  const results = await applyInventoryUpdates(seller, user._id, updates);
  return json({
    updated: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results: results.map((r, i) => ({ ...r, row_number: rows[i].row_number })),
  });
}

export const sellerBulkRoutes: Route[] = [
  ['GET', '/store/seller/bulk/template', template],
  ['POST', '/store/download-link', downloadLink],
  ['GET', '/store/seller/bulk/jobs', listJobs],
  ['POST', '/store/seller/bulk/jobs', createJob],
  ['GET', '/store/seller/bulk/jobs/:id', jobDetail],
  ['DELETE', '/store/seller/bulk/jobs/:id', deleteJob],
  ['POST', '/store/seller/bulk/jobs/:id/images', addZip],
  ['POST', '/store/seller/bulk/jobs/:id/rows/:row/images', addRowImage],
  ['DELETE', '/store/seller/bulk/jobs/:id/rows/:row/images', removeRowImage],
  ['POST', '/store/seller/bulk/jobs/:id/submit', submitJob],
  ['GET', '/store/seller/bulk/jobs/:id/errors', errorFile],
  ['POST', '/store/seller/bulk/inventory', inventoryUpload],
];
