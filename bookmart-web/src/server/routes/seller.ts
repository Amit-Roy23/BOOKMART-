/**
 * Seller Hub API (Bookmart Store sellers who store, pack and dispatch their own books).
 *
 *   /store/seller/me                    profile, onboarding status, admin flag
 *   /store/seller/onboard               become a seller
 *   /store/seller/pickup-locations      authorized dispatch addresses
 *   /store/seller/uploads               listing photos (public once listed)
 *   /store/seller/documents             private evidence (invoices, ownership, codes)
 *   /store/seller/catalogue/...         ISBN lookup and catalogue search
 *   /store/seller/listings/...          individual offers: draft, validate, submit, edit, …
 *   /store/seller/inventory             batch price / stock updates
 *   /store/seller/dashboard             Seller Hub summary
 *   /store/seller/verification          Verification Centre
 */
import { Binary } from 'mongodb';
import {
  BINDINGS,
  BINDING_LABEL,
  LANGUAGES,
  SUBCATEGORIES,
  catalogueOut,
  checkIsbn,
  externalIsbnLookup,
  findByIsbn,
  searchCatalogue,
} from '../catalogue';
import { CANONICAL_GENRES, col, nextId, slugify, type Doc } from '../db';
import {
  ApiError,
  badRequest,
  forbidden,
  iso,
  json,
  notFound,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import {
  BLOCKING_DEFECTS,
  CONDITIONS,
  CONDITION_CODE,
  CONDITION_LABEL,
  DAMAGE_PHOTO_DEFECTS,
  DEFECTS,
  DEFECT_LABEL,
  DISPATCH_HOURS,
  DISPATCH_LABEL,
  DOCUMENT_KINDS,
  FLAG_LABEL,
  GRADE_CONFLICTS,
  IMAGE_LABEL,
  IMAGE_TYPES,
  MAX_IMAGES,
  MAX_QTY_PER_ORDER,
  NO_ISBN_REASONS,
  NEW_QTY_MAX,
  PRICE_MAX,
  USED_QTY_MAX,
  VERIFIED,
  cacheExternal,
  cachedExternal,
  evaluateListing,
  outcomeMessage,
  readListingInput,
} from '../listing-rules';
import { downloadUserId } from '../download-token';
import { saveImage } from '../media';
import type { Route } from '../router';
import {
  audit,
  commitListing,
  displayState,
  isStoreAdmin,
  now,
  openReviewRequest,
  requireSeller,
  saveDraft,
  sellerForUser,
  sellerListingOut,
  sellerOut,
  syncDerived,
} from '../seller-core';
import { sellerOrderStats } from './store';

// ── Validation helpers ─────────────────────────────────────

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

type Errors = Record<string, string>;

const phoneOf = (v: unknown) =>
  String(v ?? '')
    .replace(/[\s-]/g, '')
    .replace(/^\+?91(?=\d{10}$)/, '')
    .replace(/^0(?=\d{10}$)/, '');

function text(
  fields: Doc,
  key: string,
  label: string,
  errors: Errors,
  opts: { required?: boolean; min?: number; max: number; prefix?: string }
): string {
  const v = trimmed(fields[key]);
  const errKey = `${opts.prefix ?? ''}${key}`;
  if (!v) {
    if (opts.required) errors[errKey] = `${label} is required.`;
    return '';
  }
  if (opts.min && v.length < opts.min) errors[errKey] = `${label} is too short.`;
  if (v.length > opts.max) errors[errKey] = `${label} must be at most ${opts.max} characters.`;
  return v;
}

function readPickup(raw: Doc, prefix = ''): { value: Doc; errors: Errors } {
  const errors: Errors = {};
  const value: Doc = {
    label: text(raw, 'label', 'Location name', errors, { max: 40, prefix }) || 'Pickup',
    contact_name: text(raw, 'contact_name', 'Contact name', errors, {
      required: true,
      min: 2,
      max: 80,
      prefix,
    }),
    line1: text(raw, 'line1', 'Address line 1', errors, {
      required: true,
      min: 5,
      max: 150,
      prefix,
    }),
    line2: text(raw, 'line2', 'Address line 2', errors, { max: 150, prefix }),
    landmark: text(raw, 'landmark', 'Landmark', errors, { max: 100, prefix }),
    city: text(raw, 'city', 'City', errors, { required: true, min: 2, max: 60, prefix }),
    state: trimmed(raw.state),
    pincode: trimmed(raw.pincode),
    phone: phoneOf(raw.phone),
  };
  if (!INDIAN_STATES.includes(value.state)) errors[`${prefix}state`] = 'Choose your state.';
  if (!/^[1-9]\d{5}$/.test(value.pincode))
    errors[`${prefix}pincode`] = 'Enter a valid 6-digit PIN code.';
  if (!/^[6-9]\d{9}$/.test(value.phone))
    errors[`${prefix}phone`] = 'Enter a valid 10-digit mobile number.';
  return { value, errors };
}

function readPayout(raw: Doc | null | undefined): { value: Doc | null; errors: Errors } {
  const errors: Errors = {};
  if (!raw || !trimmed(raw.method)) return { value: null, errors };
  const method = trimmed(raw.method).toUpperCase();
  if (method === 'BANK') {
    const holder = trimmed(raw.account_holder);
    const number = trimmed(raw.account_number).replace(/\s/g, '');
    const confirm = trimmed(raw.confirm_account_number ?? raw.account_number).replace(/\s/g, '');
    const ifsc = trimmed(raw.ifsc).toUpperCase();
    if (holder.length < 2) errors['payout.account_holder'] = 'Enter the account holder name.';
    if (!/^\d{9,18}$/.test(number))
      errors['payout.account_number'] = 'Account number must be 9 to 18 digits.';
    else if (number !== confirm)
      errors['payout.confirm_account_number'] = 'Account numbers do not match.';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
      errors['payout.ifsc'] = 'Enter a valid 11-character IFSC (e.g. SBIN0001234).';
    return { value: { method, account_holder: holder, account_number: number, ifsc }, errors };
  }
  if (method === 'UPI') {
    const upi = trimmed(raw.upi_id).toLowerCase();
    if (!/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/.test(upi))
      errors['payout.upi_id'] = 'Enter a valid UPI ID (e.g. name@okbank).';
    return { value: { method, upi_id: upi }, errors };
  }
  errors['payout.method'] = 'Choose bank account or UPI.';
  return { value: null, errors };
}

async function uniqueSlug(name: string, sellerId?: number): Promise<string> {
  const sellers = await col('sellers');
  const base = slugify(name).slice(0, 40) || 'store';
  let slug = base;
  for (let i = 2; i < 200; i++) {
    const clash = await sellers.findOne({
      slug,
      ...(sellerId ? { _id: { $ne: sellerId } } : {}),
    } as never);
    if (!clash) return slug;
    slug = `${base}-${i}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** Store details shared by onboarding and settings. */
async function readStoreDetails(fields: Doc, errors: Errors, sellerId?: number) {
  const storeName = text(fields, 'store_name', 'Store name', errors, {
    required: true,
    min: 3,
    max: 60,
  });
  if (storeName && !/[a-z0-9]/i.test(storeName))
    errors.store_name = 'Store name must contain letters or numbers.';
  if (storeName) {
    const clash = await (
      await col('sellers')
    ).findOne({
      store_name_lower: storeName.toLowerCase(),
      ...(sellerId ? { _id: { $ne: sellerId } } : {}),
    } as never);
    if (clash) errors.store_name = 'This store name is taken. Try another.';
  }
  const sellerType = trimmed(fields.seller_type).toUpperCase();
  if (!['INDIVIDUAL', 'BUSINESS'].includes(sellerType))
    errors.seller_type = 'Choose Individual or Registered business.';
  const businessName = text(fields, 'business_name', 'Business name', errors, {
    required: sellerType === 'BUSINESS',
    min: 2,
    max: 100,
  });
  const gstin = trimmed(fields.gstin).toUpperCase();
  if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin))
    errors.gstin = 'Enter a valid 15-character GSTIN, or leave it blank.';
  const ownerName = text(fields, 'owner_name', 'Owner name', errors, {
    required: true,
    min: 2,
    max: 80,
  });
  const phone = phoneOf(fields.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit mobile number.';
  const email = trimmed(fields.email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address.';
  const pan = trimmed(fields.pan).toUpperCase();
  if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan))
    errors.pan = 'Enter a valid 10-character PAN (e.g. ABCDE1234F), or leave it blank.';
  const description = text(fields, 'description', 'Store description', errors, { max: 300 });
  return {
    store_name: storeName,
    store_name_lower: storeName.toLowerCase(),
    seller_type: sellerType,
    business_name: sellerType === 'BUSINESS' ? businessName : '',
    gstin,
    owner_name: ownerName,
    phone,
    email,
    pan,
    description,
  };
}

// ── Profile & onboarding ───────────────────────────────────

async function me(ctx: Ctx) {
  const user = await ctx.user();
  const seller = await sellerForUser(user._id);
  return json({
    is_seller: !!seller,
    is_store_admin: isStoreAdmin(user),
    seller: seller ? sellerOut(ctx, seller) : null,
    prefill: {
      owner_name: user.full_name ?? '',
      email: user.email ?? '',
      phone: phoneOf(user.phone_number ?? ''),
    },
  });
}

async function onboard(ctx: Ctx) {
  const user = await ctx.user();
  if (await sellerForUser(user._id)) throw badRequest('You are already a seller.');
  const { fields } = await ctx.body();
  const errors: Errors = {};
  const details = await readStoreDetails(fields, errors);
  const pickup = readPickup((fields.pickup ?? {}) as Doc, 'pickup.');
  Object.assign(errors, pickup.errors);
  const payout = readPayout(fields.payout as Doc);
  Object.assign(errors, payout.errors);
  if (fields.accept_terms !== true && fields.accept_terms !== 'true')
    errors.accept_terms = 'Accept the seller terms and listing policy to continue.';
  if (Object.keys(errors).length) throw badRequest(errors);

  const id = await nextId('sellers');
  const at = now();
  const seller: Doc = {
    _id: id,
    user_id: user._id,
    ...details,
    slug: await uniqueSlug(details.store_name),
    logo_url: null,
    status: 'ACTIVE',
    trust_level: 'NEW',
    payout: payout.value,
    pickup_locations: [
      { id: await nextId('pickup_locations'), ...pickup.value, is_default: true, is_active: true },
    ],
    terms_accepted_at: at,
    created_at: at,
    updated_at: at,
  };
  try {
    await (await col('sellers')).insertOne(seller as never);
  } catch {
    throw badRequest('You are already a seller.');
  }
  return json(
    { is_seller: true, is_store_admin: isStoreAdmin(user), seller: sellerOut(ctx, seller) },
    201
  );
}

async function updateMe(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const { fields } = await ctx.body();
  const errors: Errors = {};
  const merged = { ...seller, ...fields, pan: 'pan' in fields ? fields.pan : seller.pan };
  const details = await readStoreDetails(merged, errors, seller._id);
  const set: Doc = { ...details, updated_at: now() };
  if ('payout' in fields) {
    const payout = readPayout(fields.payout as Doc);
    Object.assign(errors, payout.errors);
    set.payout = payout.value;
  }
  if (Object.keys(errors).length) throw badRequest(errors);
  if (details.store_name !== seller.store_name)
    set.slug = await uniqueSlug(details.store_name, seller._id);
  await (await col('sellers')).updateOne({ _id: seller._id } as never, { $set: set });
  return json(sellerOut(ctx, { ...seller, ...set }));
}

// ── Pickup locations ───────────────────────────────────────

async function listPickups(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  return json((seller.pickup_locations ?? []).filter((p: Doc) => p.is_active !== false));
}

async function savePickups(seller: Doc, list: Doc[]) {
  await (
    await col('sellers')
  ).updateOne({ _id: seller._id } as never, {
    $set: { pickup_locations: list, updated_at: now() },
  });
}

async function createPickup(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const { fields } = await ctx.body();
  const { value, errors } = readPickup(fields);
  if (Object.keys(errors).length) throw badRequest(errors);
  const list: Doc[] = seller.pickup_locations ?? [];
  if (list.filter((p) => p.is_active !== false).length >= 10)
    throw badRequest('You can save up to 10 pickup locations.');
  const makeDefault = fields.is_default === true || !list.some((p) => p.is_active !== false);
  if (makeDefault) list.forEach((p) => (p.is_default = false));
  const loc = {
    id: await nextId('pickup_locations'),
    ...value,
    is_default: makeDefault,
    is_active: true,
  };
  list.push(loc);
  await savePickups(seller, list);
  return json(loc, 201);
}

async function updatePickup(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const list: Doc[] = seller.pickup_locations ?? [];
  const loc = list.find((p) => p.id === Number(ctx.params.id) && p.is_active !== false);
  if (!loc) throw notFound('Pickup location not found.');
  const { fields } = await ctx.body();
  const { value, errors } = readPickup({ ...loc, ...fields });
  if (Object.keys(errors).length) throw badRequest(errors);
  Object.assign(loc, value);
  if (fields.is_default === true) list.forEach((p) => (p.is_default = p.id === loc.id));
  await savePickups(seller, list);
  return json(loc);
}

async function deletePickup(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const list: Doc[] = seller.pickup_locations ?? [];
  const loc = list.find((p) => p.id === Number(ctx.params.id) && p.is_active !== false);
  if (!loc) throw notFound('Pickup location not found.');
  const active = list.filter((p) => p.is_active !== false);
  if (active.length <= 1) throw badRequest('Keep at least one pickup location.');
  const inUse = await (
    await col('store_products')
  ).countDocuments({
    seller_id: seller._id,
    'shipping.pickup_location_id': loc.id,
    listing_status: { $nin: ['ARCHIVED', 'DRAFT'] },
  } as never);
  if (inUse)
    throw badRequest(
      `${inUse} of your offers ship from this location. Move them to another location first.`
    );
  loc.is_active = false;
  if (loc.is_default) {
    loc.is_default = false;
    const next = list.find((p) => p.is_active !== false);
    if (next) next.is_default = true;
  }
  await savePickups(seller, list);
  return new Response(null, { status: 204 });
}

// ── Uploads ────────────────────────────────────────────────

async function uploadImage(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const { files } = await ctx.body();
  const file = files.image ?? files.file;
  if (!file) throw badRequest({ image: 'Choose a photo to upload.' });
  await assertImageBytes(file, 'image');
  const url = await saveImage(file, 'image');
  const id = Number(/(\d+)\/?$/.exec(url)![1]);
  await (
    await col('seller_uploads')
  ).insertOne({ _id: id, seller_id: seller._id, created_at: now() } as never);
  return json({ id, url, absolute_url: `${ctx.origin}${url}` }, 201);
}

/** Checks the real file type (magic bytes), not just the declared one. */
export async function assertImageBytes(file: File, field: string) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const webp =
    head[0] === 0x52 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x46 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50;
  const heic = head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70;
  if (!jpeg && !png && !webp && !heic)
    throw badRequest({ [field]: 'Upload a JPG, PNG, WebP or HEIC photo.' });
}

const MAX_DOC_BYTES = 5 * 1024 * 1024;

async function uploadDocument(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const { fields, files } = await ctx.body();
  const file = files.file ?? files.document;
  if (!file) throw badRequest({ file: 'Choose a file to upload.' });
  if (file.size > MAX_DOC_BYTES) throw badRequest({ file: 'Files must be at most 5 MB.' });
  const kind = trimmed(fields.kind).toUpperCase();
  if (!(DOCUMENT_KINDS as readonly string[]).includes(kind))
    throw badRequest({ kind: 'Choose what this document is.' });
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const pdf = String.fromCharCode(...head) === '%PDF-';
  if (!pdf) await assertImageBytes(file, 'file');
  const id = await nextId('seller_documents');
  const doc = {
    _id: id,
    seller_id: seller._id,
    kind,
    name: (trimmed(fields.name) || file.name || `${kind.toLowerCase()}-${id}`).slice(0, 100),
    content_type: pdf ? 'application/pdf' : file.type || 'image/jpeg',
    size: file.size,
    data: new Binary(Buffer.from(await file.arrayBuffer())),
    listing_id: Number(fields.listing_id) || null,
    created_at: now(),
  };
  await (await col('seller_documents')).insertOne(doc as never);
  return json({ id, kind, name: doc.name, created_at: iso(doc.created_at) }, 201);
}

/** Private evidence: only the seller who uploaded it and store admins can open it. */
async function downloadDocument(ctx: Ctx) {
  const userId = await downloadUserId(ctx);
  if (!userId) throw new ApiError(401, 'Sign in again to open this document.');
  const user = await (await col('users')).findOne({ _id: userId as never });
  if (!user) throw new ApiError(401, 'Sign in again to open this document.');
  const doc = await (
    await col('seller_documents')
  ).findOne({ _id: Number(ctx.params.id) as never });
  if (!doc) throw notFound('Document not found.');
  const seller = await sellerForUser(user._id);
  if (!isStoreAdmin(user) && seller?._id !== doc.seller_id) throw notFound('Document not found.');
  return new Response(new Uint8Array((doc.data as Binary).buffer), {
    headers: {
      'Content-Type': doc.content_type,
      'Content-Disposition': `inline; filename="${String(doc.name).replace(/[^\w.\- ]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

// ── Catalogue lookup ───────────────────────────────────────

const LOOKUP_RETRY_MS = 24 * 3600 * 1000;

/** Looks up an ISBN externally, caching the answer (negative answers are retried after a day). */
export async function lookupIsbnCached(isbn13: string) {
  const cache = await (await col('isbn_lookups')).findOne({ _id: isbn13 as never });
  if (
    cache &&
    (cache.result || Date.now() - new Date(cache.looked_up_at).getTime() < LOOKUP_RETRY_MS)
  )
    return (cache.result ?? null) as Awaited<ReturnType<typeof externalIsbnLookup>>;
  const result = await externalIsbnLookup(isbn13);
  await cacheExternal(isbn13, result);
  return result;
}

async function isbnLookup(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const check = checkIsbn(ctx.params.isbn);
  if (!check.ok) throw badRequest({ isbn: check.reason });
  const local = await findByIsbn(check.isbn13, check.isbn10);
  let status: 'MATCHED' | 'EXTERNAL_MATCH' | 'NOT_FOUND' = 'NOT_FOUND';
  let catalogue = null;
  if (local) {
    status = 'MATCHED';
    catalogue = await catalogueOut(local);
  } else {
    const ext = (await cachedExternal(check.isbn13)) ?? (await lookupIsbnCached(check.isbn13));
    if (ext) {
      status = 'EXTERNAL_MATCH';
      catalogue = ext;
    }
  }
  const yourOffers = local
    ? await (
        await col('store_products')
      )
        .find({
          seller_id: seller._id,
          book_id: local._id,
          listing_status: { $nin: ['ARCHIVED'] },
        } as never)
        .limit(10)
        .toArray()
    : [];
  return json({
    status,
    isbn13: check.isbn13,
    isbn10: check.isbn10,
    catalogue,
    message:
      status === 'MATCHED'
        ? 'Found in the Bookmart catalogue. Confirm the edition matches your copy.'
        : status === 'EXTERNAL_MATCH'
          ? 'Found in an external catalogue. Check and complete the details.'
          : 'This ISBN is valid but no catalogue knows it yet. Enter the details; the listing will be reviewed.',
    your_offers: yourOffers.map((o) => ({
      id: o._id,
      sku: o.sku,
      condition: o.condition,
      condition_label: CONDITION_LABEL[o.condition] ?? o.condition,
      state: displayState(o),
    })),
  });
}

async function catalogueSearch(ctx: Ctx) {
  await requireSeller(ctx);
  const q = trimmed(ctx.query.get('q'));
  if (q.length < 2) return json({ results: [] });
  return json({ results: await searchCatalogue(q, 12) });
}

// ── Listings ───────────────────────────────────────────────

const TAB_FILTER: Record<string, Doc> = {
  all: { state: { $ne: 'ARCHIVED' } },
  active: { state: 'ACTIVE', stock: { $gt: 0 } },
  draft: { state: 'DRAFT' },
  pending: { state: 'PENDING' },
  changes_required: { state: 'CHANGES_REQUIRED' },
  rejected: { state: 'REJECTED' },
  out_of_stock: { state: 'ACTIVE', stock: { $lte: 0 } },
  paused: { state: 'PAUSED' },
  archived: { state: 'ARCHIVED' },
};

async function listListings(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const tab = trimmed(ctx.query.get('tab')).toLowerCase() || 'all';
  const base = TAB_FILTER[tab];
  if (!base) throw badRequest({ tab: `Use one of: ${Object.keys(TAB_FILTER).join(', ')}.` });
  const filter: Doc = { seller_id: seller._id, ...base };
  const type = trimmed(ctx.query.get('type')).toUpperCase();
  if (type === 'NEW' || type === 'USED') filter.listing_type = type;
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const books = await (
      await col('books')
    )
      .find({ $or: [{ title: rx }, { isbn_13: rx }] } as never)
      .project({ _id: 1 })
      .limit(500)
      .toArray();
    filter.$or = [
      { sku: rx },
      { 'book_snapshot.title': rx },
      { book_id: { $in: books.map((b) => b._id) } },
    ];
  }
  const { page, size, skip } = pageParams(ctx);
  const products = await col('store_products');
  const [count, docs] = await Promise.all([
    products.countDocuments(filter as never),
    products
      .find(filter as never)
      .sort({ updated_at: -1, _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  return json(paginated(ctx, await sellerListingOut(ctx, docs, seller), count, page, size));
}

async function getOwnListing(ctx: Ctx, seller: Doc): Promise<Doc> {
  const listing = await (
    await col('store_products')
  ).findOne({
    _id: Number(ctx.params.id),
    seller_id: seller._id,
  } as never);
  if (!listing) throw notFound('Listing not found.');
  return listing;
}

async function listingDetail(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const listing = await getOwnListing(ctx, seller);
  const [out] = await sellerListingOut(ctx, [listing], seller, true);
  return json(out);
}

function readAction(fields: Doc): 'draft' | 'submit' {
  const a = trimmed(fields.action).toLowerCase() || 'submit';
  if (a !== 'draft' && a !== 'submit') throw badRequest({ action: 'Use "draft" or "submit".' });
  return a;
}

function formOf(fields: Doc): Doc {
  const form = { ...fields };
  delete form.action;
  if (JSON.stringify(form).length > 60_000) throw badRequest('This listing is too large to save.');
  return form;
}

function blocked(errors: Record<string, string>, extra: Doc = {}): ApiError {
  const err = badRequest(errors);
  Object.assign(err.body, extra);
  return err;
}

async function evaluateForm(seller: Doc, form: Doc, listingId?: number, dryRun = false) {
  const { input, errors } = readListingInput(form);
  const ev = await evaluateListing(input, { seller, listingId, dryRun });
  ev.errors = { ...errors, ...ev.errors };
  if (Object.keys(errors).length && ev.outcome !== 'REJECT') ev.outcome = 'BLOCKED';
  return { input, ev };
}

async function validateListing(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const { fields } = await ctx.body();
  const listingId = Number(fields.listing_id) || undefined;
  const { ev } = await evaluateForm(seller, formOf(fields), listingId, true);
  return json({
    ok: ev.outcome !== 'BLOCKED',
    outcome: ev.outcome,
    message: outcomeMessage(ev),
    errors: ev.errors,
    flags: ev.flags.map((f) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
    reject_reason: ev.reject_reason,
    isbn_status: ev.isbnStatus,
    catalogue: ev.recordInfo ?? ev.external ?? null,
    edition_differences: ev.editionDiffs,
  });
}

async function submitOrDraft(ctx: Ctx, existing: Doc | null) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const { fields } = await ctx.body();
  const action = readAction(fields);
  const form = formOf(fields);
  const listingType = trimmed(form.listing_type).toUpperCase();
  if (listingType !== 'NEW' && listingType !== 'USED')
    throw badRequest({ listing_type: 'Choose New or Pre-owned.' });
  if (existing && existing.listing_status !== 'DRAFT' && existing.listing_type !== listingType)
    throw badRequest({ listing_type: 'A listing cannot switch between new and pre-owned.' });

  if (action === 'draft') {
    if (existing && existing.listing_status !== 'DRAFT')
      throw badRequest('Only drafts can be saved as a draft. Submit your changes instead.');
    const doc = await saveDraft({
      seller,
      actorId: user._id,
      form,
      existing,
      listingType: listingType as 'NEW' | 'USED',
      method: 'INDIVIDUAL',
    });
    const [out] = await sellerListingOut(ctx, [doc], seller, true);
    return json({ listing: out, outcome: 'DRAFT', message: 'Draft saved.' }, existing ? 200 : 201);
  }

  const { input, ev } = await evaluateForm(seller, form, existing?._id);
  if (ev.outcome === 'BLOCKED')
    throw blocked(ev.errors, {
      outcome: 'BLOCKED',
      flags: ev.flags.map((f) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
    });
  if (!existing) {
    const recent = await (
      await col('store_products')
    ).countDocuments({
      seller_id: seller._id,
      created_at: { $gt: new Date(Date.now() - 3600_000) },
    } as never);
    if (recent >= 200)
      throw new ApiError(
        429,
        'You have added a lot of books this hour. Use Bulk upload for large batches.'
      );
  }
  const doc = await commitListing({
    seller,
    actorId: user._id,
    input,
    evaluation: ev,
    form,
    existing,
  });
  const [out] = await sellerListingOut(ctx, [doc], seller, true);
  const message =
    ev.outcome === 'REJECT'
      ? (ev.reject_reason ?? 'Not eligible.')
      : doc.verification_status === 'AUTO_VERIFIED'
        ? doc.listing_status === 'PAUSED'
          ? 'Saved. The listing is paused; resume it to sell.'
          : 'Published! Your book is live in the Bookmart Store.'
        : VERIFIED.includes(doc.verification_status)
          ? 'Changes saved.'
          : 'Submitted for review. We will notify you when it is approved.';
  return json(
    {
      listing: out,
      outcome: ev.outcome,
      message,
      flags: ev.flags.map((f) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
    },
    existing ? 200 : 201
  );
}

async function createListing(ctx: Ctx) {
  return submitOrDraft(ctx, null);
}

async function updateListing(ctx: Ctx) {
  const { seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  const state = displayState(listing);
  if (state === 'ARCHIVED')
    throw badRequest('Archived listings cannot be edited. List the book again.');
  if (state === 'SUSPENDED') throw forbidden('This listing is suspended by Bookmart.');
  if (state === 'REJECTED')
    throw badRequest(
      'Rejected listings cannot be edited. Appeal the decision, or create a new listing.'
    );
  return submitOrDraft(ctx, listing);
}

async function deleteListing(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  const state = displayState(listing);
  if (!(state === 'DRAFT' || (state === 'REJECTED' && !listing.sold_count)))
    throw badRequest('Only drafts and rejected listings can be deleted. Archive it instead.');
  await (await col('store_products')).deleteOne({ _id: listing._id } as never);
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: user._id,
    actorRole: 'SELLER',
    action: 'DELETED',
  });
  return new Response(null, { status: 204 });
}

async function setListingStatus(ctx: Ctx, action: 'pause' | 'resume' | 'archive') {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  const state = displayState(listing);
  let next: string;
  if (action === 'pause') {
    if (state !== 'ACTIVE') throw badRequest('Only live listings can be paused.');
    next = 'PAUSED';
  } else if (action === 'resume') {
    if (state !== 'PAUSED') throw badRequest('Only paused listings can be resumed.');
    next = 'ACTIVE';
  } else {
    if (state === 'ARCHIVED') throw badRequest('Already archived.');
    if (state === 'DRAFT') throw badRequest('Delete the draft instead.');
    if (state === 'SUSPENDED') throw forbidden('This listing is suspended by Bookmart.');
    next = 'ARCHIVED';
  }
  const updated = syncDerived({ ...listing, listing_status: next, updated_at: now() });
  if (action === 'resume' && !updated.published_at) updated.published_at = now();
  await (await col('store_products')).replaceOne({ _id: listing._id } as never, updated);
  if (action === 'archive')
    await (
      await col('verification_requests')
    ).updateMany({ listing_id: listing._id, status: 'OPEN' } as never, {
      $set: { status: 'WITHDRAWN', closed_at: now() },
    });
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: user._id,
    actorRole: 'SELLER',
    action: action.toUpperCase(),
    changes: { listing_status: { from: listing.listing_status, to: next } },
  });
  const [out] = await sellerListingOut(ctx, [updated], seller, true);
  return json(out);
}

/** Rejected listing → ask for a second look (once). */
async function appealListing(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  if (displayState(listing) !== 'REJECTED')
    throw badRequest('Only rejected listings can be appealed.');
  if (listing.appealed_at) throw badRequest('You have already appealed this decision.');
  const { fields } = await ctx.body();
  const message = trimmed(fields.message);
  if (message.length < 20)
    throw badRequest({
      message: 'Explain why the decision should change (at least 20 characters).',
    });
  const documentIds = (Array.isArray(fields.document_ids) ? fields.document_ids : [])
    .map(Number)
    .filter((n: number) => n > 0);
  await assertOwnDocuments(seller, documentIds);
  const updated = syncDerived({
    ...listing,
    verification_status: 'UNDER_REVIEW',
    appealed_at: now(),
    appeal_message: message.slice(0, 1000),
    document_ids: [...new Set([...(listing.document_ids ?? []), ...documentIds])],
    updated_at: now(),
  });
  await (await col('store_products')).replaceOne({ _id: listing._id } as never, updated);
  await openReviewRequest({
    listing: updated,
    type: 'APPEAL',
    flags: listing.risk_flags ?? [],
    origin: listing.listing_method ?? 'INDIVIDUAL',
    sellerNote: message.slice(0, 1000),
  });
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: user._id,
    actorRole: 'SELLER',
    action: 'APPEALED',
    note: message.slice(0, 300),
  });
  const [out] = await sellerListingOut(ctx, [updated], seller, true);
  return json(out);
}

async function assertOwnDocuments(seller: Doc, ids: number[]) {
  if (!ids.length) return;
  const found = await (
    await col('seller_documents')
  ).countDocuments({
    _id: { $in: ids },
    seller_id: seller._id,
  } as never);
  if (found !== new Set(ids).size)
    throw badRequest({ document_ids: 'Upload the documents again.' });
}

/**
 * Responds to "changes required" with the requested evidence only (invoice, ownership proof,
 * photo with the verification code). Changes to the listing itself go through PATCH.
 */
async function respondToReview(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  if (displayState(listing) !== 'CHANGES_REQUIRED')
    throw badRequest('This listing is not waiting for anything from you.');
  const { fields } = await ctx.body();
  const documentIds = (Array.isArray(fields.document_ids) ? fields.document_ids : [])
    .map(Number)
    .filter((n: number) => n > 0);
  await assertOwnDocuments(seller, documentIds);
  const docs = documentIds.length
    ? await (
        await col('seller_documents')
      )
        .find({ _id: { $in: documentIds } } as never)
        .project({ kind: 1 })
        .toArray()
    : [];
  const kinds = new Set(docs.map((d) => d.kind));
  const missing = (listing.requested_documents ?? []).filter((k: string) => !kinds.has(k));
  if (missing.length)
    throw badRequest({
      document_ids: `Upload the requested ${missing.map((k: string) => k.toLowerCase().replace('_', ' ')).join(', ')}.`,
    });
  const note = trimmed(fields.message).slice(0, 1000);
  const updated = syncDerived({
    ...listing,
    verification_status: 'PENDING',
    document_ids: [...new Set([...(listing.document_ids ?? []), ...documentIds])],
    seller_response: note,
    updated_at: now(),
  });
  await (await col('store_products')).replaceOne({ _id: listing._id } as never, updated);
  await openReviewRequest({
    listing: updated,
    type: 'EVIDENCE',
    flags: listing.risk_flags ?? [],
    origin: listing.listing_method ?? 'INDIVIDUAL',
    sellerNote: note,
  });
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: user._id,
    actorRole: 'SELLER',
    action: 'EVIDENCE_SUBMITTED',
    note,
  });
  const [out] = await sellerListingOut(ctx, [updated], seller, true);
  return json(out);
}

/** Sellers request corrections to shared catalogue records instead of editing them (§02). */
async function requestCorrection(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const listing = await getOwnListing(ctx, seller);
  if (!listing.book_id) throw badRequest('This listing is not linked to a catalogue record yet.');
  const { fields } = await ctx.body();
  const message = trimmed(fields.message);
  if (message.length < 10)
    throw badRequest({ message: 'Describe what is wrong (at least 10 characters).' });
  const proposed: Doc = {};
  const p = (fields.proposed ?? {}) as Doc;
  for (const key of ['title', 'subtitle', 'publisher', 'edition', 'description', 'binding'])
    if (trimmed(p[key]))
      proposed[key] = trimmed(p[key]).slice(0, key === 'description' ? 3000 : 200);
  if (Number(p.publication_year) > 1450) proposed.publication_year = Number(p.publication_year);
  if (Number(p.page_count) > 0) proposed.page_count = Number(p.page_count);
  if (Array.isArray(p.authors))
    proposed.authors = p.authors.map(String).filter(Boolean).slice(0, 6);
  const requests = await col('verification_requests');
  const open = await requests.countDocuments({
    type: 'CATALOGUE_CORRECTION',
    seller_id: seller._id,
    catalogue_id: listing.book_id,
    status: 'OPEN',
  } as never);
  if (open) throw badRequest('You already have a correction request open for this book.');
  await requests.insertOne({
    _id: await nextId('verification_requests'),
    listing_id: listing._id,
    seller_id: seller._id,
    catalogue_id: listing.book_id,
    type: 'CATALOGUE_CORRECTION',
    flags: [],
    origin: 'INDIVIDUAL',
    listing_type: listing.listing_type,
    seller_note: message.slice(0, 1000),
    proposed,
    status: 'OPEN',
    decision: null,
    reason: '',
    reviewer_id: null,
    created_at: now(),
  } as never);
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: user._id,
    actorRole: 'SELLER',
    action: 'CORRECTION_REQUESTED',
    note: message.slice(0, 300),
  });
  return json({ detail: 'Thanks! Our catalogue team will review the correction.' }, 201);
}

// ── Inventory (price & stock without review) ───────────────

export async function applyInventoryUpdates(
  seller: Doc,
  actorId: number,
  updates: { id?: number; sku?: string; price?: number | null; quantity?: number | null }[]
) {
  const products = await col('store_products');
  const results: Doc[] = [];
  for (const [index, u] of updates.entries()) {
    const ref = u.id ? `#${u.id}` : u.sku ? `SKU ${u.sku}` : `row ${index + 1}`;
    const listing = u.id
      ? await products.findOne({ _id: u.id, seller_id: seller._id } as never)
      : u.sku
        ? await products.findOne({
            seller_id: seller._id,
            sku_lower: String(u.sku).toLowerCase(),
            listing_status: { $ne: 'ARCHIVED' },
          } as never)
        : null;
    if (!listing) {
      results.push({ ref, ok: false, error: 'Offer not found.' });
      continue;
    }
    const state = displayState(listing);
    if (['DRAFT', 'ARCHIVED', 'SUSPENDED', 'REJECTED'].includes(state)) {
      results.push({ ref, ok: false, error: `Cannot update a ${state.toLowerCase()} offer.` });
      continue;
    }
    const set: Doc = {};
    const isUsed = listing.listing_type === 'USED';
    if (u.price !== undefined && u.price !== null) {
      if (!(u.price > 0) || u.price > PRICE_MAX || Math.round(u.price * 100) !== u.price * 100) {
        results.push({ ref, ok: false, error: `Price must be between ₹0.01 and ₹${PRICE_MAX}.` });
        continue;
      }
      if (!isUsed && listing.printed_mrp && u.price > listing.printed_mrp) {
        results.push({ ref, ok: false, error: 'Price cannot be more than the printed MRP.' });
        continue;
      }
      set.price = u.price;
    }
    if (u.quantity !== undefined && u.quantity !== null) {
      const max = isUsed ? USED_QTY_MAX : NEW_QTY_MAX;
      if (!Number.isInteger(u.quantity) || u.quantity < 0 || u.quantity > max) {
        results.push({ ref, ok: false, error: `Stock must be a whole number from 0 to ${max}.` });
        continue;
      }
      if (u.quantity > 0 && (listing.min_order_qty ?? 1) > u.quantity) {
        results.push({
          ref,
          ok: false,
          error: `Stock cannot be below the minimum order quantity (${listing.min_order_qty}).`,
        });
        continue;
      }
      set.stock = u.quantity;
    }
    if (!Object.keys(set).length) {
      results.push({ ref, ok: false, error: 'Nothing to update.' });
      continue;
    }
    const updated = syncDerived({ ...listing, ...set, updated_at: now() });
    if (updated.form) {
      if (set.price !== undefined) updated.form = { ...updated.form, price: set.price };
      if (set.stock !== undefined) updated.form = { ...updated.form, quantity: set.stock };
    }
    await products.replaceOne({ _id: listing._id } as never, updated);
    await audit({
      listingId: listing._id,
      sellerId: seller._id,
      actorId,
      actorRole: 'SELLER',
      action: 'INVENTORY_UPDATED',
      changes: Object.fromEntries(
        Object.entries(set).map(([k, v]) => [k, { from: listing[k] ?? null, to: v }])
      ),
    });
    results.push({ ref, ok: true, id: listing._id, price: updated.price, stock: updated.stock });
  }
  return results;
}

async function updateInventory(ctx: Ctx) {
  const { user, seller } = await requireSeller(ctx, { write: true });
  const { fields } = await ctx.body();
  const items = Array.isArray(fields.items) ? (fields.items as Doc[]) : [];
  if (!items.length) throw badRequest({ items: 'Send at least one item.' });
  if (items.length > 200) throw badRequest({ items: 'Update at most 200 offers at a time.' });
  const toNum = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const results = await applyInventoryUpdates(
    seller,
    user._id,
    items.map((i) => ({
      id: Number(i.id) || undefined,
      sku: i.sku ? String(i.sku) : undefined,
      price: toNum(i.price),
      quantity: toNum(i.quantity),
    }))
  );
  return json({
    updated: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  });
}

// ── Dashboard & Verification Centre ────────────────────────

async function stateCounts(sellerId: number) {
  const rows = await (
    await col('store_products')
  )
    .aggregate([
      { $match: { seller_id: sellerId } },
      {
        $group: {
          _id: {
            state: '$state',
            empty: { $lte: [{ $ifNull: ['$stock', 0] }, 0] },
          },
          n: { $sum: 1 },
        },
      },
    ])
    .toArray();
  const counts: Record<string, number> = {
    all: 0,
    active: 0,
    draft: 0,
    pending: 0,
    changes_required: 0,
    rejected: 0,
    out_of_stock: 0,
    paused: 0,
    archived: 0,
  };
  for (const r of rows) {
    const state = String(r._id.state ?? 'ACTIVE');
    const key =
      state === 'ACTIVE' ? (r._id.empty ? 'out_of_stock' : 'active') : state.toLowerCase();
    if (key in counts) counts[key] += r.n;
    if (state !== 'ARCHIVED') counts.all += r.n;
  }
  return counts;
}

async function dashboard(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const [counts, orders, lowStock] = await Promise.all([
    stateCounts(seller._id),
    sellerOrderStats(seller._id),
    (await col('store_products'))
      .find({ seller_id: seller._id, state: 'ACTIVE', stock: { $gt: 0, $lte: 3 } } as never)
      .sort({ stock: 1 })
      .limit(5)
      .toArray(),
  ]);
  const actions: Doc[] = [];
  if (counts.changes_required)
    actions.push({
      key: 'changes_required',
      title: `${counts.changes_required} listing${counts.changes_required > 1 ? 's need' : ' needs'} changes`,
      route: 'verification',
    });
  if (orders.to_pack)
    actions.push({
      key: 'to_pack',
      title: `${orders.to_pack} order${orders.to_pack > 1 ? 's' : ''} to pack`,
      route: 'orders',
    });
  if (orders.overdue)
    actions.push({
      key: 'overdue',
      title: `${orders.overdue} order${orders.overdue > 1 ? 's are' : ' is'} past the dispatch time`,
      route: 'orders',
    });
  if (counts.out_of_stock)
    actions.push({
      key: 'out_of_stock',
      title: `${counts.out_of_stock} offer${counts.out_of_stock > 1 ? 's are' : ' is'} out of stock`,
      route: 'inventory',
    });
  if (counts.draft)
    actions.push({
      key: 'draft',
      title: `${counts.draft} draft${counts.draft > 1 ? 's' : ''} to finish`,
      route: 'listings',
    });
  if (!seller.payout)
    actions.push({
      key: 'payout',
      title: 'Add payout details to receive your earnings',
      route: 'settings',
    });
  return json({
    seller: sellerOut(ctx, seller),
    counts,
    orders,
    low_stock: await sellerListingOut(ctx, lowStock, seller),
    actions,
  });
}

async function verificationCentre(ctx: Ctx) {
  const { seller } = await requireSeller(ctx);
  const products = await col('store_products');
  const needAction = await products
    .find({ seller_id: seller._id, state: 'CHANGES_REQUIRED' } as never)
    .sort({ updated_at: -1 })
    .limit(50)
    .toArray();
  const inReview = await products
    .find({ seller_id: seller._id, state: 'PENDING' } as never)
    .sort({ updated_at: -1 })
    .limit(50)
    .toArray();
  const rejected = await products
    .find({ seller_id: seller._id, state: 'REJECTED' } as never)
    .sort({ updated_at: -1 })
    .limit(30)
    .toArray();
  const history = await (
    await col('verification_requests')
  )
    .find({ seller_id: seller._id, status: 'CLOSED' } as never)
    .sort({ decided_at: -1 })
    .limit(30)
    .toArray();
  const historyListings = await products
    .find({ _id: { $in: history.map((h) => h.listing_id) } } as never)
    .toArray();
  const titleOf = new Map(
    (await sellerListingOut(ctx, historyListings, seller)).map((l) => [l.id, l.title])
  );
  return json({
    need_action: await sellerListingOut(ctx, needAction, seller),
    in_review: await sellerListingOut(ctx, inReview, seller),
    rejected: await sellerListingOut(ctx, rejected, seller),
    history: history.map((h) => ({
      id: h._id,
      listing_id: h.listing_id,
      title: titleOf.get(h.listing_id) ?? 'Listing',
      type: h.type,
      decision: h.decision,
      reason: h.reason ?? '',
      decided_at: iso(h.decided_at),
    })),
    trust_level: seller.trust_level,
  });
}

const NO_ISBN_LABEL: Record<string, string> = {
  NOT_ASSIGNED: 'No ISBN was assigned',
  VINTAGE: 'Vintage / printed before ISBNs',
  LOCAL_PUBLICATION: 'Local or regional publication',
  UNREADABLE: 'ISBN is printed but unreadable',
  CANNOT_LOCATE: 'Cannot find the ISBN on the book',
  OTHER: 'Other reason',
};

const CONDITION_HELP: Record<string, string> = {
  LIKE_NEW: 'Looks unread. No marks, notes, highlighting or damage.',
  VERY_GOOD: 'Lightly read. Minor shelf wear; few or no marks.',
  GOOD: 'Clearly read. Some wear, notes or highlighting; text fully readable.',
  ACCEPTABLE: 'Heavily used but complete and readable. Visible wear or marks.',
};

/** Every list the seller forms need, from the same constants the server validates against. */
async function reference() {
  return json({
    bindings: BINDINGS.map((v) => ({ value: v, label: BINDING_LABEL[v] })),
    languages: LANGUAGES,
    categories: CANONICAL_GENRES.map((g) => ({
      slug: g.slug,
      name: g.name,
      subcategories: SUBCATEGORIES[g.slug] ?? [],
    })),
    no_isbn_reasons: NO_ISBN_REASONS.map((v) => ({ value: v, label: NO_ISBN_LABEL[v] })),
    conditions: CONDITIONS.map((v) => ({
      value: v,
      label: CONDITION_LABEL[v],
      code: CONDITION_CODE[v],
      help: CONDITION_HELP[v],
      conflicts: GRADE_CONFLICTS[v] ?? [],
    })),
    defects: DEFECTS.map((v) => ({
      value: v,
      label: DEFECT_LABEL[v],
      blocking: BLOCKING_DEFECTS.includes(v),
      needs_photo: DAMAGE_PHOTO_DEFECTS.includes(v),
    })),
    dispatch: DISPATCH_HOURS.map((v) => ({ value: v, label: DISPATCH_LABEL[v] })),
    image_types: IMAGE_TYPES.map((v) => ({ value: v, label: IMAGE_LABEL[v] })),
    document_kinds: DOCUMENT_KINDS.map((v) => ({ value: v, label: DOCUMENT_LABEL[v] })),
    states: INDIAN_STATES,
    limits: {
      price_max: PRICE_MAX,
      new_quantity_max: NEW_QTY_MAX,
      used_quantity_max: USED_QTY_MAX,
      min_order_qty_max: MAX_QTY_PER_ORDER,
      max_images: MAX_IMAGES,
      image_max_mb: 5,
      bulk_rows_max: 500,
    },
  });
}

const DOCUMENT_LABEL: Record<string, string> = {
  INVOICE: 'Purchase invoice',
  OWNERSHIP: 'Ownership proof',
  SOURCE: 'Publisher / distributor details',
  VERIFICATION_PHOTO: 'Photo with verification code',
  OTHER: 'Other document',
};

/** Offer limits shown in the app (single source of truth for client-side hints). */
async function limits() {
  return json({
    price_max: PRICE_MAX,
    new_quantity_max: NEW_QTY_MAX,
    used_quantity_max: USED_QTY_MAX,
    min_order_qty_max: MAX_QTY_PER_ORDER,
    image_max_mb: 5,
    bulk_rows_max: 500,
  });
}

export const sellerRoutes: Route[] = [
  ['GET', '/store/seller/me', me],
  ['PATCH', '/store/seller/me', updateMe],
  ['POST', '/store/seller/onboard', onboard],
  ['GET', '/store/seller/limits', limits],
  ['GET', '/store/seller/reference', reference],

  ['GET', '/store/seller/pickup-locations', listPickups],
  ['POST', '/store/seller/pickup-locations', createPickup],
  ['PATCH', '/store/seller/pickup-locations/:id', updatePickup],
  ['DELETE', '/store/seller/pickup-locations/:id', deletePickup],

  ['POST', '/store/seller/uploads', uploadImage],
  ['POST', '/store/seller/documents', uploadDocument],
  ['GET', '/store/seller/documents/:id', downloadDocument],

  ['GET', '/store/seller/catalogue/isbn/:isbn', isbnLookup],
  ['GET', '/store/seller/catalogue/search', catalogueSearch],

  ['GET', '/store/seller/listings', listListings],
  ['POST', '/store/seller/listings', createListing],
  ['POST', '/store/seller/listings/validate', validateListing],
  ['GET', '/store/seller/listings/:id', listingDetail],
  ['PATCH', '/store/seller/listings/:id', updateListing],
  ['DELETE', '/store/seller/listings/:id', deleteListing],
  ['POST', '/store/seller/listings/:id/pause', (ctx) => setListingStatus(ctx, 'pause')],
  ['POST', '/store/seller/listings/:id/resume', (ctx) => setListingStatus(ctx, 'resume')],
  ['POST', '/store/seller/listings/:id/archive', (ctx) => setListingStatus(ctx, 'archive')],
  ['POST', '/store/seller/listings/:id/appeal', appealListing],
  ['POST', '/store/seller/listings/:id/respond', respondToReview],
  ['POST', '/store/seller/listings/:id/correction', requestCorrection],

  ['PATCH', '/store/seller/inventory', updateInventory],
  ['GET', '/store/seller/dashboard', dashboard],
  ['GET', '/store/seller/verification', verificationCentre],
];
