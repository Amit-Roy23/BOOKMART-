/**
 * Seller offers in the Bookmart Store (spec §09).
 *
 * `store_products` holds every offer: Bookmart's own (seller_id null) and sellers' (seller_id
 * set). A seller offer points at a shared catalogue record (`books`) and carries its own price,
 * stock, condition, photos, shipping and declarations, plus two independent statuses:
 *
 *   verification_status  PENDING | UNDER_REVIEW | AUTO_VERIFIED | APPROVED | CHANGES_REQUIRED |
 *                        REJECTED | REVERIFICATION_REQUIRED
 *   listing_status       DRAFT | UNPUBLISHED | ACTIVE | PAUSED | SUSPENDED | ARCHIVED
 *                        (OUT_OF_STOCK is derived from stock = 0, so sales never leave it stale)
 *
 * Buyers only see offers where is_active = listing ACTIVE and verification approved.
 */
import {
  applyCatalogueCorrection,
  catalogueOut,
  createCatalogueRecord,
  findByIsbn,
  updatePendingRecord,
  type BookFields,
} from './catalogue';
import { col, nextId, type Doc } from './db';
import { env } from './env';
import { forbidden, iso, money, type Ctx } from './http';
import {
  CONDITION_LABEL,
  DEFECT_LABEL,
  DISPATCH_LABEL,
  FLAG_LABEL,
  IMAGE_LABEL,
  VERIFIED,
  type Evaluation,
  type ListingInput,
} from './listing-rules';
import { absoluteUrl } from './media';
import { notify } from './notify';

export const now = () => new Date();

// ── Access ─────────────────────────────────────────────────

/** The owners (CEO): emails in STORE_ADMIN_EMAILS. They also manage the admin team. */
export function isSuperAdmin(user: Doc | null | undefined): boolean {
  return !!user && env.storeAdminEmails.includes(String(user.email ?? '').toLowerCase());
}

/** Owners plus staff they promoted in the admin panel (users.role = 'ADMIN'). */
export function isStoreAdmin(user: Doc | null | undefined): boolean {
  return !!user && user.is_active !== false && (isSuperAdmin(user) || user.role === 'ADMIN');
}

export async function sellerForUser(userId: number | null | undefined): Promise<Doc | null> {
  if (!userId) return null;
  return (await col('sellers')).findOne({ user_id: userId } as never);
}

/** The signed-in user's seller account; suspended sellers can read but not change anything. */
export async function requireSeller(ctx: Ctx, opts: { write?: boolean } = {}) {
  const user = await ctx.user();
  const seller = await sellerForUser(user._id);
  if (!seller) throw forbidden('Become a seller first to use the Seller Hub.');
  if (opts.write && seller.status === 'SUSPENDED')
    throw forbidden(
      `Your seller account is suspended${seller.suspension_reason ? `: ${seller.suspension_reason}` : ''}. Contact support.`
    );
  return { user, seller };
}

export async function requireStoreAdmin(ctx: Ctx): Promise<Doc> {
  const user = await ctx.user();
  if (!isStoreAdmin(user))
    throw forbidden('Only store admins can do this. Add your email to STORE_ADMIN_EMAILS.');
  return user;
}

// ── Status helpers ─────────────────────────────────────────

/** Base display state (OUT_OF_STOCK is derived from stock at read time). */
export function displayState(l: Doc): string {
  const ls = l.listing_status ?? 'ACTIVE';
  const vs = l.verification_status ?? 'APPROVED';
  if (ls === 'ARCHIVED') return 'ARCHIVED';
  if (ls === 'DRAFT') return 'DRAFT';
  if (ls === 'SUSPENDED') return 'SUSPENDED';
  if (vs === 'REJECTED') return 'REJECTED';
  if (vs === 'CHANGES_REQUIRED') return 'CHANGES_REQUIRED';
  if (['PENDING', 'UNDER_REVIEW', 'REVERIFICATION_REQUIRED'].includes(vs)) return 'PENDING';
  if (ls === 'PAUSED') return 'PAUSED';
  if (ls === 'ACTIVE') return 'ACTIVE';
  return 'UNPUBLISHED';
}

export const STATE_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING: 'In review',
  CHANGES_REQUIRED: 'Changes required',
  REJECTED: 'Rejected',
  ACTIVE: 'Live',
  OUT_OF_STOCK: 'Out of stock',
  PAUSED: 'Paused',
  SUSPENDED: 'Suspended',
  ARCHIVED: 'Archived',
  UNPUBLISHED: 'Not published',
};

export const VERIFICATION_LABEL: Record<string, string> = {
  PENDING: 'Waiting for review',
  UNDER_REVIEW: 'Under review',
  AUTO_VERIFIED: 'Auto-verified',
  APPROVED: 'Approved',
  CHANGES_REQUIRED: 'Changes required',
  REJECTED: 'Rejected',
  REVERIFICATION_REQUIRED: 'Re-verification required',
};

/** Keeps the derived fields (is_active, state, discount, sku_lower) consistent. */
export function syncDerived(l: Doc): Doc {
  l.state = displayState(l);
  l.is_active =
    (l.listing_status ?? 'ACTIVE') === 'ACTIVE' &&
    VERIFIED.includes(l.verification_status ?? 'APPROVED');
  const ref = l.listing_type === 'USED' ? null : l.mrp;
  l.discount = ref && ref > l.price ? Math.round(((ref - l.price) / ref) * 100) : 0;
  l.sku_lower = l.sku ? String(l.sku).toLowerCase() : null;
  return l;
}

// ── Audit log & notifications ──────────────────────────────

export async function audit(input: {
  listingId: number;
  sellerId: number | null;
  actorId: number | null;
  actorRole: 'SELLER' | 'ADMIN' | 'SYSTEM';
  action: string;
  changes?: Doc;
  note?: string;
}) {
  await (
    await col('listing_audit_logs')
  ).insertOne({
    _id: await nextId('listing_audit_logs'),
    listing_id: input.listingId,
    seller_id: input.sellerId,
    actor_id: input.actorId,
    actor_role: input.actorRole,
    action: input.action,
    changes: input.changes ?? {},
    note: input.note ?? '',
    at: now(),
  } as never);
}

const AUDITED = [
  'price',
  'mrp',
  'original_price',
  'stock',
  'min_order_qty',
  'sku',
  'condition',
  'defects',
  'book_id',
  'listing_status',
  'verification_status',
  'shipping',
  'images',
];

export function diff(before: Doc | null, after: Doc): Doc {
  const changes: Doc = {};
  for (const key of AUDITED) {
    const a = before?.[key];
    const b = after[key];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null))
      changes[key] = { from: a ?? null, to: b ?? null };
  }
  return changes;
}

export async function notifySeller(seller: Doc, title: string, body: string, data: Doc = {}) {
  await notify({ userId: seller.user_id, type: 'SELLER_UPDATE', title, body, data });
}

// ── Verification requests ──────────────────────────────────

export async function openReviewRequest(input: {
  listing: Doc;
  type: 'LISTING_REVIEW' | 'REVERIFICATION' | 'APPEAL' | 'EVIDENCE';
  flags: string[];
  origin: 'INDIVIDUAL' | 'BULK';
  sellerNote?: string;
}) {
  const requests = await col('verification_requests');
  await requests.updateMany(
    {
      listing_id: input.listing._id,
      status: 'OPEN',
      type: { $ne: 'CATALOGUE_CORRECTION' },
    } as never,
    { $set: { status: 'SUPERSEDED', closed_at: now() } }
  );
  await requests.insertOne({
    _id: await nextId('verification_requests'),
    listing_id: input.listing._id,
    seller_id: input.listing.seller_id,
    catalogue_id: input.listing.book_id ?? null,
    type: input.type,
    flags: input.flags,
    origin: input.origin,
    listing_type: input.listing.listing_type,
    seller_note: input.sellerNote ?? '',
    status: 'OPEN',
    decision: null,
    reason: '',
    reviewer_id: null,
    created_at: now(),
  } as never);
}

// ── Saving a listing ───────────────────────────────────────

function frontPhoto(input: ListingInput): string | null {
  return input.images.find((i) => i.type === 'FRONT')?.url ?? null;
}

/** Identity fields: changing any of these on a verified offer needs re-verification (§10). */
function identitySignature(l: Doc): string {
  return JSON.stringify({
    book_id: l.book_id ?? null,
    isbn: l.isbn ?? null,
    type: l.listing_type,
    condition: l.condition,
    defects: [...(l.defects ?? [])].sort(),
    pages: [l.all_pages_present, l.all_pages_readable],
    images: (l.images ?? []).map((i: Doc) => `${i.type}:${i.url}`).sort(),
    docs: [...(l.document_ids ?? [])].sort(),
    rare: l.rare ?? null,
  });
}

/**
 * Writes a validated listing. `evaluation.outcome` must not be BLOCKED.
 * Creates/links the catalogue record, sets statuses, opens a review request when needed,
 * records an audit entry and returns the saved document.
 */
export async function commitListing(opts: {
  seller: Doc;
  actorId: number;
  input: ListingInput;
  evaluation: Evaluation;
  form: Doc;
  existing?: Doc | null;
  bulkJobId?: number | null;
}): Promise<Doc> {
  const { seller, input, evaluation: ev, existing } = opts;
  const products = await col('store_products');
  const front = frontPhoto(input);

  // 1. Catalogue record
  let record = ev.record;
  if (ev.outcome !== 'REJECT') {
    if (record && ev.ownPendingRecord) {
      record = await updatePendingRecord(record, input.book, record.cover_url ? null : front);
    } else if (record) {
      const blanks = { ...ev.fillBlanks };
      if (!record.cover_url && front) blanks.cover_url = front;
      if (Object.keys(blanks).length) {
        await applyCatalogueCorrection(record._id, blanks);
        if (blanks.cover_url)
          await (
            await col('books')
          ).updateOne({ _id: record._id } as never, {
            $set: { cover_url: blanks.cover_url },
          });
      }
    } else {
      // The same ISBN may have been added a moment ago by someone else.
      const again = input.isbn13 ? await findByIsbn(input.isbn13, input.isbn10) : null;
      if (again) record = again;
      else {
        const ext = ev.external;
        const book: BookFields = { ...input.book };
        record = await createCatalogueRecord({
          book,
          isbn13: input.isbn13,
          isbn10: input.isbn10,
          source: ext ? ext.source : 'SELLER',
          externalKey: ext?.external_key ?? null,
          coverUrl: ext?.cover_url || front,
          sellerId: seller._id,
        });
      }
    }
  }

  // 2. Offer fields
  const at = now();
  const isUsed = input.listing_type === 'USED';
  const id = existing?._id ?? (await nextId('store_products'));
  const sku = ev.sku || existing?.sku || `BM${isUsed ? 'U' : 'N'}${String(id).padStart(6, '0')}`;
  const doc: Doc = {
    ...(existing ?? {}),
    _id: id,
    seller_id: seller._id,
    book_id: record?._id ?? existing?.book_id ?? null,
    listing_type: input.listing_type,
    listing_method: existing?.listing_method ?? input.listing_method,
    bulk_job_id: existing?.bulk_job_id ?? opts.bulkJobId ?? null,
    isbn_available: input.isbn_available,
    isbn: input.isbn13,
    no_isbn_reason: input.no_isbn_reason,
    no_isbn_reason_other: input.no_isbn_reason_other,
    book_snapshot: input.book,
    price: input.price,
    mrp: isUsed ? (input.original_price ?? input.price) : (input.mrp ?? input.price),
    printed_mrp: isUsed ? null : input.mrp,
    original_price: isUsed ? input.original_price : null,
    stock: input.quantity ?? 1,
    min_order_qty: input.min_order_qty,
    sku,
    format: input.book.binding || record?.binding || 'PAPERBACK',
    language: input.book.languages[0] ?? record?.language ?? 'English',
    pages: input.book.page_count ?? record?.page_count ?? null,
    condition: isUsed ? input.condition : 'NEW',
    defects: isUsed ? input.defects : [],
    defect_description: isUsed ? input.defect_description : '',
    all_pages_present: isUsed ? input.all_pages_present : null,
    all_pages_readable: isUsed ? input.all_pages_readable : null,
    reason_for_selling: isUsed ? input.reason_for_selling : '',
    rare: isUsed ? input.rare : null,
    source: input.source,
    images: input.images,
    document_ids: input.document_ids,
    publication_page_unavailable_reason: input.publication_page_unavailable_reason,
    shipping: input.shipping,
    declarations: { ...input.declarations, accepted_at: at },
    isbn_verification_status: ev.isbnStatus,
    risk_flags: ev.flags,
    risk_score: Math.min(100, ev.flags.length * 25),
    edition_differences: ev.editionDiffs,
    form: opts.form,
    sold_count: existing?.sold_count ?? 0,
    rating: existing?.rating ?? null,
    created_at: existing?.created_at ?? at,
    updated_at: at,
    submitted_at: at,
  };

  // 3. Statuses
  const wasVerified = !!existing && VERIFIED.includes(existing.verification_status);
  const material =
    !existing || !wasVerified || identitySignature(existing) !== identitySignature(doc);
  let requestType: 'LISTING_REVIEW' | 'REVERIFICATION' | null = null;
  if (ev.outcome === 'REJECT') {
    doc.verification_status = 'REJECTED';
    doc.listing_status = 'UNPUBLISHED';
    doc.condition_verification_status = 'REJECTED';
    doc.rejection_reason = ev.reject_reason;
  } else if (!material) {
    // Price/stock/shipping-only edit of a verified offer: no new review (§10).
    doc.rejection_reason = null;
  } else if (ev.outcome === 'REVIEW') {
    if (wasVerified) {
      doc.verification_status = 'REVERIFICATION_REQUIRED';
      requestType = 'REVERIFICATION';
    } else {
      doc.verification_status = 'PENDING';
      doc.listing_status = existing?.listing_status === 'PAUSED' ? 'PAUSED' : 'UNPUBLISHED';
      requestType = 'LISTING_REVIEW';
    }
    doc.rejection_reason = null;
    doc.review_note = existing?.review_note ?? null;
  } else {
    doc.verification_status = 'AUTO_VERIFIED';
    doc.listing_status = existing?.listing_status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
    doc.published_at = existing?.published_at ?? at;
    doc.verified_at = at;
    doc.verified_by = null;
    doc.rejection_reason = null;
    doc.requested_documents = [];
    doc.verification_code = null;
  }
  doc.authenticity_verification_status =
    doc.verification_status === 'AUTO_VERIFIED' ? 'AUTO_VERIFIED' : doc.verification_status;
  if (isUsed && ev.outcome !== 'REJECT')
    doc.condition_verification_status = ev.flags.some((f) =>
      ['NEW_SELLER_USED', 'CONDITION_INCONSISTENT', 'NO_PUBLICATION_PAGE'].includes(f)
    )
      ? 'PENDING'
      : doc.verification_status;
  if (!isUsed) doc.condition_verification_status = 'NOT_APPLICABLE';
  syncDerived(doc);

  if (existing) await products.replaceOne({ _id: id } as never, doc);
  else await products.insertOne(doc as never);

  if (requestType)
    await openReviewRequest({
      listing: doc,
      type: requestType,
      flags: ev.flags,
      origin: doc.listing_method,
    });
  else if (ev.outcome === 'AUTO_APPROVE' || ev.outcome === 'REJECT')
    await (
      await col('verification_requests')
    ).updateMany(
      { listing_id: id, status: 'OPEN', type: { $ne: 'CATALOGUE_CORRECTION' } } as never,
      { $set: { status: 'SUPERSEDED', closed_at: at } }
    );

  await audit({
    listingId: id,
    sellerId: seller._id,
    actorId: opts.actorId,
    actorRole: 'SELLER',
    action: existing ? (existing.listing_status === 'DRAFT' ? 'SUBMITTED' : 'EDITED') : 'CREATED',
    changes: diff(existing ?? null, doc),
    note:
      ev.outcome === 'AUTO_APPROVE'
        ? 'Passed automated checks.'
        : ev.outcome === 'REVIEW'
          ? `Sent for review: ${ev.flags.join(', ')}`
          : ev.outcome === 'REJECT'
            ? (ev.reject_reason ?? '')
            : '',
  });
  return doc;
}

/** Saves a draft: raw form only, no validation beyond size. */
export async function saveDraft(opts: {
  seller: Doc;
  actorId: number;
  form: Doc;
  existing?: Doc | null;
  listingType: 'NEW' | 'USED';
  method: 'INDIVIDUAL' | 'BULK';
}): Promise<Doc> {
  const products = await col('store_products');
  const at = now();
  const id = opts.existing?._id ?? (await nextId('store_products'));
  const title = String(opts.form?.book?.title ?? '')
    .trim()
    .slice(0, 200);
  const doc: Doc = {
    ...(opts.existing ?? {}),
    _id: id,
    seller_id: opts.seller._id,
    book_id: opts.existing?.book_id ?? null,
    listing_type: opts.listingType,
    listing_method: opts.method,
    book_snapshot: { ...(opts.existing?.book_snapshot ?? {}), title },
    price: Number(opts.form?.price) > 0 ? Number(opts.form.price) : (opts.existing?.price ?? 0),
    mrp: Number(opts.form?.mrp) > 0 ? Number(opts.form.mrp) : (opts.existing?.mrp ?? 0),
    stock: Number.isInteger(Number(opts.form?.quantity)) ? Number(opts.form.quantity) : 0,
    sku: opts.existing?.sku ?? null,
    condition: opts.listingType === 'USED' ? String(opts.form?.condition ?? '') : 'NEW',
    images: [],
    form: opts.form,
    listing_status: 'DRAFT',
    verification_status: 'PENDING',
    sold_count: 0,
    created_at: opts.existing?.created_at ?? at,
    updated_at: at,
  };
  syncDerived(doc);
  if (opts.existing) await products.replaceOne({ _id: id } as never, doc);
  else await products.insertOne(doc as never);
  if (!opts.existing)
    await audit({
      listingId: id,
      sellerId: opts.seller._id,
      actorId: opts.actorId,
      actorRole: 'SELLER',
      action: 'DRAFT_SAVED',
    });
  return doc;
}

// ── Output ─────────────────────────────────────────────────

export function pickupLabel(seller: Doc, id: number | null | undefined): string {
  const p = (seller.pickup_locations ?? []).find((x: Doc) => x.id === id);
  return p ? `${p.label} · ${p.city} ${p.pincode}` : '';
}

/** Seller-facing listing. `detail` adds the raw form, audit trail, documents and review info. */
export async function sellerListingOut(
  ctx: Ctx,
  listings: Doc[],
  seller: Doc,
  detail = false
): Promise<Doc[]> {
  const bookIds = listings.map((l) => l.book_id).filter(Boolean);
  const books = new Map(
    (await (await col('books')).find({ _id: { $in: bookIds } } as never).toArray()).map((b) => [
      b._id,
      b,
    ])
  );
  const out: Doc[] = [];
  for (const l of listings) {
    const book = l.book_id ? books.get(l.book_id) : null;
    const info = book ? await catalogueOut(book) : null;
    const snapshot = l.book_snapshot ?? {};
    const state = displayState(l);
    const effective = state === 'ACTIVE' && (l.stock ?? 0) <= 0 ? 'OUT_OF_STOCK' : state;
    const front = (l.images ?? []).find((i: Doc) => i.type === 'FRONT')?.url;
    const cover = l.listing_type === 'USED' && front ? front : (info?.cover_url ?? front ?? null);
    const item: Doc = {
      id: l._id,
      sku: l.sku ?? null,
      listing_type: l.listing_type ?? 'NEW',
      listing_method: l.listing_method ?? 'INDIVIDUAL',
      condition: l.condition ?? 'NEW',
      condition_label: CONDITION_LABEL[l.condition ?? 'NEW'] ?? 'New',
      title: info?.title ?? snapshot.title ?? 'Untitled draft',
      authors: info?.authors ?? snapshot.authors ?? [],
      cover_url: absoluteUrl(ctx.origin, cover),
      isbn: l.isbn ?? info?.isbn_13 ?? null,
      catalogue: info ? { id: info.catalogue_id, status: info.status, source: info.source } : null,
      price: money(l.price),
      mrp: money(l.printed_mrp ?? (l.listing_type === 'USED' ? null : l.mrp)),
      original_price: money(l.original_price),
      discount_percentage: l.discount ?? 0,
      stock: l.stock ?? 0,
      sold_count: l.sold_count ?? 0,
      min_order_qty: l.min_order_qty ?? 1,
      state: effective,
      state_label: STATE_LABEL[effective] ?? effective,
      listing_status: l.listing_status ?? 'ACTIVE',
      verification_status: l.verification_status ?? 'APPROVED',
      verification_label: VERIFICATION_LABEL[l.verification_status ?? 'APPROVED'],
      is_live: !!l.is_active && (l.stock ?? 0) > 0,
      flags: (l.risk_flags ?? []).map((f: string) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
      rejection_reason: l.rejection_reason ?? null,
      review_note: l.review_note ?? null,
      requested_documents: l.requested_documents ?? [],
      verification_code: l.verification_code ?? null,
      dispatch_label: DISPATCH_LABEL[l.shipping?.dispatch_hours] ?? null,
      pickup_label: pickupLabel(seller, l.shipping?.pickup_location_id),
      can_edit: !['ARCHIVED', 'SUSPENDED'].includes(state) && state !== 'REJECTED',
      can_pause: state === 'ACTIVE',
      can_resume: state === 'PAUSED',
      can_archive: !['ARCHIVED', 'DRAFT'].includes(state),
      can_delete: state === 'DRAFT' || (state === 'REJECTED' && !l.sold_count),
      can_appeal: state === 'REJECTED' && !l.appealed_at,
      can_respond: state === 'CHANGES_REQUIRED',
      created_at: iso(l.created_at),
      updated_at: iso(l.updated_at),
      published_at: iso(l.published_at),
    };
    if (detail) {
      const docs = l.document_ids?.length
        ? await (
            await col('seller_documents')
          )
            .find({ _id: { $in: l.document_ids } } as never)
            .project({ data: 0 })
            .toArray()
        : [];
      const logs = await (
        await col('listing_audit_logs')
      )
        .find({ listing_id: l._id } as never)
        .sort({ at: -1 })
        .limit(30)
        .toArray();
      Object.assign(item, {
        form: l.form ?? null,
        book: info ?? snapshot,
        defects: (l.defects ?? []).map((d: string) => ({ code: d, label: DEFECT_LABEL[d] ?? d })),
        defect_description: l.defect_description ?? '',
        all_pages_present: l.all_pages_present ?? null,
        all_pages_readable: l.all_pages_readable ?? null,
        images: (l.images ?? []).map((i: Doc) => ({
          type: i.type,
          label: IMAGE_LABEL[i.type] ?? i.type,
          url: absoluteUrl(ctx.origin, i.url),
        })),
        documents: docs.map((d) => ({
          id: d._id,
          kind: d.kind,
          name: d.name,
          created_at: iso(d.created_at),
        })),
        shipping: l.shipping ?? null,
        edition_differences: l.edition_differences ?? [],
        audit: logs.map((a) => ({
          action: a.action,
          actor_role: a.actor_role,
          note: a.note,
          fields: Object.keys(a.changes ?? {}),
          at: iso(a.at),
        })),
      });
    }
    out.push(item);
  }
  return out;
}

export function sellerOut(ctx: Ctx, seller: Doc, full = true) {
  const payout = seller.payout ?? null;
  const base = {
    id: seller._id,
    store_name: seller.store_name,
    slug: seller.slug,
    description: seller.description ?? '',
    logo_url: absoluteUrl(ctx.origin, seller.logo_url),
    status: seller.status,
    trust_level: seller.trust_level,
    joined_at: iso(seller.created_at),
  };
  if (!full) return base;
  return {
    ...base,
    seller_type: seller.seller_type,
    business_name: seller.business_name ?? '',
    gstin: seller.gstin ?? '',
    owner_name: seller.owner_name,
    phone: seller.phone,
    email: seller.email,
    pan_masked: seller.pan ? `${'•'.repeat(6)}${String(seller.pan).slice(-4)}` : '',
    has_pan: !!seller.pan,
    suspension_reason: seller.suspension_reason ?? null,
    payout: payout
      ? {
          method: payout.method,
          account_holder: payout.account_holder ?? '',
          account_masked: payout.account_number
            ? `•••• ${String(payout.account_number).slice(-4)}`
            : '',
          ifsc: payout.ifsc ?? '',
          upi_id: payout.upi_id ?? '',
        }
      : null,
    pickup_locations: (seller.pickup_locations ?? [])
      .filter((p: Doc) => p.is_active !== false)
      .map((p: Doc) => ({ ...p })),
  };
}
