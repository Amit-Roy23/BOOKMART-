import { audit as adminAudit } from '../audit';
/**
 * Store admin review (spec §08–09): queues of listings waiting for a person, the decision
 * (approve / changes required / reject) with reasons, catalogue corrections, and seller trust.
 *
 * Every decision is audited, notifies the seller and closes the verification request. Sellers
 * always get a reason and a route forward: edit + resubmit, upload evidence, or appeal once.
 */
import { applyCatalogueCorrection, catalogueOut } from '../catalogue';
import { col, escapeRegex, type Doc } from '../db';
import {
  badRequest,
  iso,
  json,
  money,
  notFound,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import {
  CONDITION_LABEL,
  DOCUMENT_KINDS,
  FLAG_LABEL,
  QUEUE_FLAGS,
  VERIFIED,
} from '../listing-rules';
import { absoluteUrl } from '../media';
import type { Route } from '../router';
import {
  audit,
  notifySeller,
  now,
  openReviewRequest,
  requireStoreAdmin,
  sellerListingOut,
  sellerOut,
  syncDerived,
} from '../seller-core';

const PROMOTE_AFTER = 5;

const REQUEST_TYPE_QUEUES: Record<string, string> = {
  appeals: 'APPEAL',
  evidence: 'EVIDENCE',
  reverification: 'REVERIFICATION',
  corrections: 'CATALOGUE_CORRECTION',
};

export const QUEUES = [
  { key: 'all', label: 'All pending' },
  { key: 'new_sellers', label: 'New sellers' },
  { key: 'non_isbn', label: 'Books without ISBN' },
  { key: 'isbn_issue', label: 'ISBN / edition issues' },
  { key: 'used_condition', label: 'Used condition' },
  { key: 'suspicious', label: 'Suspicious price / source' },
  { key: 'duplicates', label: 'New catalogue records' },
  { key: 'bulk', label: 'Bulk uploads' },
  { key: 'appeals', label: 'Appeals' },
  { key: 'evidence', label: 'Evidence submitted' },
  { key: 'reverification', label: 'Re-verification' },
  { key: 'corrections', label: 'Catalogue corrections' },
  { key: 'audit', label: 'Random audits' },
  { key: 'history', label: 'Decided' },
];

async function queueFilter(queue: string): Promise<Doc> {
  if (queue === 'history') return { status: 'CLOSED' };
  const open: Doc = { status: 'OPEN' };
  if (queue === 'all' || !queue) return open;
  if (QUEUE_FLAGS[queue]) return { ...open, flags: { $in: QUEUE_FLAGS[queue] } };
  if (REQUEST_TYPE_QUEUES[queue]) return { ...open, type: REQUEST_TYPE_QUEUES[queue] };
  if (queue === 'bulk') return { ...open, origin: 'BULK' };
  if (queue === 'new_sellers') {
    const ids = await (
      await col('sellers')
    )
      .find({ trust_level: 'NEW' } as never)
      .project({ _id: 1 })
      .toArray();
    return { ...open, seller_id: { $in: ids.map((s) => s._id) } };
  }
  throw badRequest({ queue: 'Unknown queue.' });
}

async function requestRows(ctx: Ctx, requests: Doc[]) {
  const listingIds = requests.map((r) => r.listing_id);
  const sellerIds = [...new Set(requests.map((r) => r.seller_id))];
  const [listings, sellers] = await Promise.all([
    (await col('store_products')).find({ _id: { $in: listingIds } } as never).toArray(),
    (await col('sellers')).find({ _id: { $in: sellerIds } } as never).toArray(),
  ]);
  const byListing = new Map(listings.map((l) => [l._id, l]));
  const bySeller = new Map(sellers.map((s) => [s._id, s]));
  const bookIds = listings.map((l) => l.book_id).filter(Boolean);
  const books = new Map(
    (await (await col('books')).find({ _id: { $in: bookIds } } as never).toArray()).map((b) => [
      b._id,
      b,
    ])
  );
  return requests.map((r) => {
    const l = byListing.get(r.listing_id);
    const s = bySeller.get(r.seller_id);
    const book = l?.book_id ? books.get(l.book_id) : null;
    const front = (l?.images ?? []).find((i: Doc) => i.type === 'FRONT')?.url;
    return {
      id: r._id,
      type: r.type,
      status: r.status,
      origin: r.origin,
      flags: (r.flags ?? []).map((f: string) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
      decision: r.decision,
      reason: r.reason,
      created_at: iso(r.created_at),
      decided_at: iso(r.decided_at),
      age_hours: Math.round((Date.now() - new Date(r.created_at).getTime()) / 36e5),
      in_review_by_other: !!r.opened_by && r.opened_by !== ctx.userId && r.status === 'OPEN',
      listing: l
        ? {
            id: l._id,
            title: book?.title ?? l.book_snapshot?.title ?? 'Untitled',
            listing_type: l.listing_type,
            condition_label: CONDITION_LABEL[l.condition] ?? l.condition,
            price: money(l.price),
            stock: l.stock,
            cover_url: absoluteUrl(
              ctx.origin,
              l.listing_type === 'USED' && front ? front : (book?.cover_url ?? front ?? null)
            ),
            verification_status: l.verification_status,
          }
        : null,
      seller: s
        ? { id: s._id, store_name: s.store_name, trust_level: s.trust_level, status: s.status }
        : null,
    };
  });
}

async function summary(ctx: Ctx) {
  await requireStoreAdmin(ctx);
  const requests = await col('verification_requests');
  const counts: Record<string, number> = {};
  for (const q of QUEUES) {
    if (q.key === 'history') continue;
    counts[q.key] = await requests.countDocuments((await queueFilter(q.key)) as never);
  }
  const sellers = await col('sellers');
  return json({
    queues: QUEUES.map((q) => ({ ...q, count: counts[q.key] ?? null })),
    sellers: {
      total: await sellers.countDocuments({}),
      new: await sellers.countDocuments({ trust_level: 'NEW' } as never),
      suspended: await sellers.countDocuments({ status: 'SUSPENDED' } as never),
    },
  });
}

async function listQueue(ctx: Ctx) {
  await requireStoreAdmin(ctx);
  const queue = trimmed(ctx.query.get('queue')) || 'all';
  const filter = await queueFilter(queue);
  const { page, size, skip } = pageParams(ctx, 20);
  const requests = await col('verification_requests');
  const sort: Record<string, 1 | -1> = queue === 'history' ? { decided_at: -1 } : { created_at: 1 };
  const [rows, count] = await Promise.all([
    requests
      .find(filter as never)
      .sort(sort)
      .skip(skip)
      .limit(size)
      .toArray(),
    requests.countDocuments(filter as never),
  ]);
  return json(paginated(ctx, await requestRows(ctx, rows), count, page, size));
}

async function getRequest(id: number) {
  const request = await (await col('verification_requests')).findOne({ _id: id } as never);
  if (!request) throw notFound('Review request not found.');
  return request;
}

async function requestDetail(ctx: Ctx) {
  const admin = await requireStoreAdmin(ctx);
  const request = await getRequest(Number(ctx.params.id));
  const products = await col('store_products');
  const found = await products.findOne({ _id: request.listing_id } as never);
  if (!found) throw notFound('The listing no longer exists.');
  let listing: Doc = found;
  const seller = await (await col('sellers')).findOne({ _id: listing.seller_id } as never);
  if (!seller) throw notFound('Seller not found.');

  // Opening a pending listing marks it as under review (§09).
  if (request.status === 'OPEN') {
    await (
      await col('verification_requests')
    ).updateOne({ _id: request._id } as never, {
      $set: { opened_by: admin._id, opened_at: now() },
    });
    if (
      ['PENDING', 'REVERIFICATION_REQUIRED'].includes(listing.verification_status) &&
      request.type !== 'CATALOGUE_CORRECTION'
    ) {
      listing = syncDerived({ ...listing, verification_status: 'UNDER_REVIEW', updated_at: now() });
      await products.replaceOne({ _id: listing._id } as never, listing);
    }
  }

  const [out] = await sellerListingOut(ctx, [listing], seller, true);
  const book = listing.book_id
    ? await (await col('books')).findOne({ _id: listing.book_id } as never)
    : null;
  const otherOffers = listing.book_id
    ? await products.countDocuments({
        book_id: listing.book_id,
        _id: { $ne: listing._id },
        is_active: true,
      } as never)
    : 0;
  const approvedCount = await products.countDocuments({
    seller_id: seller._id,
    verification_status: { $in: VERIFIED },
  } as never);
  const history = await (
    await col('verification_requests')
  )
    .find({ listing_id: listing._id, _id: { $ne: request._id } } as never)
    .sort({ created_at: -1 })
    .limit(10)
    .toArray();
  return json({
    request: {
      id: request._id,
      type: request.type,
      status: request.status,
      origin: request.origin,
      flags: (request.flags ?? []).map((f: string) => ({ code: f, label: FLAG_LABEL[f] ?? f })),
      seller_note: request.seller_note ?? '',
      proposed: request.proposed ?? null,
      decision: request.decision,
      reason: request.reason,
      created_at: iso(request.created_at),
      decided_at: iso(request.decided_at),
    },
    listing: {
      ...out,
      declarations: listing.declarations ?? null,
      isbn_verification_status: listing.isbn_verification_status ?? null,
      condition_verification_status: listing.condition_verification_status ?? null,
      authenticity_verification_status: listing.authenticity_verification_status ?? null,
      risk_score: listing.risk_score ?? 0,
      appeal_message: listing.appeal_message ?? null,
      seller_response: listing.seller_response ?? null,
      no_isbn_reason: listing.no_isbn_reason ?? null,
      publication_page_unavailable_reason: listing.publication_page_unavailable_reason ?? '',
      book_snapshot: listing.book_snapshot ?? null,
    },
    catalogue: book
      ? {
          ...(await catalogueOut(book)),
          created_by_seller_id: book.created_by_seller_id ?? null,
          other_active_offers: otherOffers,
        }
      : null,
    seller: { ...sellerOut(ctx, seller, true), approved_listings: approvedCount },
    history: history.map((h) => ({
      id: h._id,
      type: h.type,
      status: h.status,
      decision: h.decision,
      reason: h.reason,
      created_at: iso(h.created_at),
      decided_at: iso(h.decided_at),
    })),
    can_decide: request.status === 'OPEN',
  });
}

function verificationCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `BM-${code}`;
}

async function maybePromote(seller: Doc) {
  if (seller.trust_level !== 'NEW') return;
  const approved = await (
    await col('store_products')
  ).countDocuments({
    seller_id: seller._id,
    verification_status: 'APPROVED',
  } as never);
  if (approved >= PROMOTE_AFTER) {
    await (
      await col('sellers')
    ).updateOne({ _id: seller._id } as never, {
      $set: { trust_level: 'STANDARD', trust_changed_at: now() },
    });
    await notifySeller(
      seller,
      'You are now a Standard seller',
      'Thanks for your accurate listings. Most new listings will now go live after automated checks.'
    );
  }
}

async function closeRequest(request: Doc, admin: Doc, decision: string, reason: string) {
  await (
    await col('verification_requests')
  ).updateOne({ _id: request._id } as never, {
    $set: { status: 'CLOSED', decision, reason, reviewer_id: admin._id, decided_at: now() },
  });
}

async function decide(ctx: Ctx) {
  const admin = await requireStoreAdmin(ctx);
  const request = await getRequest(Number(ctx.params.id));
  if (request.status !== 'OPEN') throw badRequest('This request has already been decided.');
  if (request.type === 'CATALOGUE_CORRECTION')
    throw badRequest('Use the catalogue correction decision.');
  const products = await col('store_products');
  const listing = await products.findOne({ _id: request.listing_id } as never);
  if (!listing) throw notFound('The listing no longer exists.');
  const seller = await (await col('sellers')).findOne({ _id: listing.seller_id } as never);
  if (!seller) throw notFound('Seller not found.');

  const { fields } = await ctx.body();
  const decision = trimmed(fields.decision).toUpperCase();
  const reason = trimmed(fields.reason).slice(0, 1000);
  const errors: Record<string, string> = {};
  if (!['APPROVE', 'CHANGES_REQUIRED', 'REJECT'].includes(decision))
    errors.decision = 'Choose approve, request changes or reject.';
  if (decision !== 'APPROVE' && reason.length < 10)
    errors.reason = 'Tell the seller exactly what is wrong (at least 10 characters).';
  const requested = (Array.isArray(fields.requested_documents) ? fields.requested_documents : [])
    .map((k: unknown) => String(k).toUpperCase())
    .filter((k: string) => (DOCUMENT_KINDS as readonly string[]).includes(k));
  const relinkId = Number(fields.relink_catalogue_id) || null;
  let relink: Doc | null = null;
  if (decision === 'APPROVE' && relinkId && relinkId !== listing.book_id) {
    relink = await (await col('books')).findOne({ _id: relinkId } as never);
    if (!relink || (relink.catalogue_status ?? 'APPROVED') !== 'APPROVED')
      errors.relink_catalogue_id = 'Choose an approved catalogue record.';
  }
  if (Object.keys(errors).length) throw badRequest(errors);

  const at = now();
  const next: Doc = { ...listing, updated_at: at, reviewed_by: admin._id, reviewed_at: at };
  let title = '';
  let body = '';
  const bookTitle = listing.book_snapshot?.title || 'your book';

  if (decision === 'APPROVE') {
    next.verification_status = 'APPROVED';
    next.authenticity_verification_status = 'APPROVED';
    if (listing.listing_type === 'USED') next.condition_verification_status = 'APPROVED';
    if (['NOT_FOUND', 'NO_ISBN'].includes(listing.isbn_verification_status))
      next.isbn_verification_status = 'MANUALLY_VERIFIED';
    if (!['PAUSED', 'ARCHIVED', 'SUSPENDED'].includes(listing.listing_status))
      next.listing_status = 'ACTIVE';
    next.published_at = listing.published_at ?? at;
    next.verified_at = at;
    next.verified_by = admin._id;
    next.rejection_reason = null;
    next.review_note = reason || null;
    next.requested_documents = [];
    next.verification_code = null;
    if (relink) {
      next.book_id = relink._id;
      next.edition_differences = [];
    }
    // The catalogue record a seller created becomes a shared, approved record.
    const bookId = next.book_id;
    if (bookId) {
      const books = await col('books');
      const book = await books.findOne({ _id: bookId } as never);
      if (book && book.catalogue_status === 'PENDING_REVIEW')
        await books.updateOne({ _id: bookId } as never, {
          $set: { catalogue_status: 'APPROVED', approved_by: admin._id, approved_at: at },
        });
    }
    title = 'Listing approved';
    body =
      next.listing_status === 'ACTIVE'
        ? `"${bookTitle}" is now live in the Bookmart Store.`
        : `"${bookTitle}" is approved. Resume it to make it visible to buyers.`;
  } else if (decision === 'CHANGES_REQUIRED') {
    next.verification_status = 'CHANGES_REQUIRED';
    next.review_note = reason;
    next.requested_documents = requested;
    next.verification_code =
      fields.verification_code === true || fields.verification_code === 'true'
        ? verificationCode()
        : null;
    if (next.verification_code && !requested.includes('VERIFICATION_PHOTO'))
      next.requested_documents = [...requested, 'VERIFICATION_PHOTO'];
    title = 'Changes needed on your listing';
    body = `"${bookTitle}": ${reason}`;
  } else {
    next.verification_status = 'REJECTED';
    next.authenticity_verification_status = 'REJECTED';
    if (listing.listing_type === 'USED') next.condition_verification_status = 'REJECTED';
    next.rejection_reason = reason;
    if (listing.listing_status !== 'ARCHIVED') next.listing_status = 'UNPUBLISHED';
    // An appeal is decided once: a rejected appeal is final.
    if (request.type === 'APPEAL') next.appealed_at = listing.appealed_at ?? at;
    // A seller-created record used by nothing else is rejected with the listing.
    if (listing.book_id) {
      const books = await col('books');
      const book = await books.findOne({ _id: listing.book_id } as never);
      const others = await products.countDocuments({
        book_id: listing.book_id,
        _id: { $ne: listing._id },
        listing_status: { $ne: 'ARCHIVED' },
      } as never);
      if (book?.catalogue_status === 'PENDING_REVIEW' && !others)
        await books.updateOne({ _id: book._id } as never, {
          $set: { catalogue_status: 'REJECTED' },
        });
    }
    title = 'Listing not approved';
    body = `"${bookTitle}": ${reason}${request.type === 'APPEAL' ? '' : ' You can edit and resubmit, or appeal once.'}`;
  }
  syncDerived(next);
  await products.replaceOne({ _id: listing._id } as never, next);
  await closeRequest(request, admin, decision, reason);
  await audit({
    listingId: listing._id,
    sellerId: seller._id,
    actorId: admin._id,
    actorRole: 'ADMIN',
    action:
      decision === 'APPROVE'
        ? 'APPROVED'
        : decision === 'REJECT'
          ? 'REJECTED'
          : 'CHANGES_REQUESTED',
    changes: relink ? { book_id: { from: listing.book_id, to: relink._id } } : {},
    note: reason,
  });
  await notifySeller(seller, title, body, { listing_id: listing._id, screen: 'seller-listing' });
  if (decision === 'APPROVE') await maybePromote(seller);
  await adminAudit(
    admin,
    `review.${decision.toLowerCase()}`,
    { type: 'store_listing', id: listing._id, label: seller.store_name },
    reason ? { reason } : {}
  );
  return json({
    detail: 'Decision saved.',
    verification_status: next.verification_status,
    state: next.state,
  });
}

async function decideCorrection(ctx: Ctx) {
  const admin = await requireStoreAdmin(ctx);
  const request = await getRequest(Number(ctx.params.id));
  if (request.type !== 'CATALOGUE_CORRECTION')
    throw badRequest('This is not a correction request.');
  if (request.status !== 'OPEN') throw badRequest('This request has already been decided.');
  const { fields } = await ctx.body();
  const decision = trimmed(fields.decision).toUpperCase();
  const reason = trimmed(fields.reason).slice(0, 1000);
  if (!['APPROVE', 'REJECT'].includes(decision))
    throw badRequest({ decision: 'Approve or reject.' });
  if (decision === 'REJECT' && reason.length < 10)
    throw badRequest({ reason: 'Tell the seller why (at least 10 characters).' });
  // The admin may adjust the proposed values before applying them.
  const changes: Doc = { ...(request.proposed ?? {}), ...((fields.changes as Doc) ?? {}) };
  if (decision === 'APPROVE') {
    if (!Object.keys(changes).length) throw badRequest('There is nothing to change.');
    const updated = await applyCatalogueCorrection(request.catalogue_id, changes);
    if (!updated) throw notFound('Catalogue record not found.');
  }
  await closeRequest(request, admin, decision, reason);
  await audit({
    listingId: request.listing_id,
    sellerId: request.seller_id,
    actorId: admin._id,
    actorRole: 'ADMIN',
    action: decision === 'APPROVE' ? 'CATALOGUE_CORRECTED' : 'CORRECTION_DECLINED',
    changes: decision === 'APPROVE' ? { catalogue: { from: null, to: changes } } : {},
    note: reason,
  });
  const seller = await (await col('sellers')).findOne({ _id: request.seller_id } as never);
  if (seller)
    await notifySeller(
      seller,
      decision === 'APPROVE' ? 'Catalogue corrected' : 'Correction not applied',
      decision === 'APPROVE' ? 'Thanks! The book details were updated for everyone.' : reason,
      { listing_id: request.listing_id, screen: 'seller-listing' }
    );
  return json({ detail: 'Decision saved.' });
}

/** Re-checks a live listing (complaint, suspected counterfeit): hides it until reviewed. */
async function reverifyListing(ctx: Ctx) {
  const admin = await requireStoreAdmin(ctx);
  const products = await col('store_products');
  const listing = await products.findOne({ _id: Number(ctx.params.id) } as never);
  if (!listing || !listing.seller_id) throw notFound('Seller listing not found.');
  const { fields } = await ctx.body();
  const reason = trimmed(fields.reason).slice(0, 1000);
  if (reason.length < 10)
    throw badRequest({ reason: 'Why does it need re-verification? (10+ characters)' });
  const next = syncDerived({
    ...listing,
    verification_status: 'REVERIFICATION_REQUIRED',
    review_note: reason,
    updated_at: now(),
  });
  await products.replaceOne({ _id: listing._id } as never, next);
  await openReviewRequest({
    listing: next,
    type: 'REVERIFICATION',
    flags: listing.risk_flags ?? [],
    origin: listing.listing_method ?? 'INDIVIDUAL',
    sellerNote: `Opened by admin: ${reason}`,
  });
  await audit({
    listingId: listing._id,
    sellerId: listing.seller_id,
    actorId: admin._id,
    actorRole: 'ADMIN',
    action: 'REVERIFICATION_OPENED',
    note: reason,
  });
  const seller = await (await col('sellers')).findOne({ _id: listing.seller_id } as never);
  if (seller)
    await notifySeller(seller, 'Listing under re-verification', reason, {
      listing_id: listing._id,
      screen: 'seller-listing',
    });
  return json({ detail: 'The listing is hidden until it is re-verified.' });
}

// ── Sellers ────────────────────────────────────────────────

async function listSellers(ctx: Ctx) {
  await requireStoreAdmin(ctx);
  const filter: Doc = {};
  const status = trimmed(ctx.query.get('status')).toUpperCase();
  if (status) filter.status = status;
  const trust = trimmed(ctx.query.get('trust_level')).toUpperCase();
  if (trust) filter.trust_level = trust;
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ store_name: rx }, { owner_name: rx }, { email: rx }, { phone: rx }];
  }
  const { page, size, skip } = pageParams(ctx, 20);
  const sellers = await col('sellers');
  const [rows, count] = await Promise.all([
    sellers
      .find(filter as never)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
    sellers.countDocuments(filter as never),
  ]);
  const products = await col('store_products');
  const results = [];
  for (const s of rows) {
    const counts = await products
      .aggregate([{ $match: { seller_id: s._id } }, { $group: { _id: '$state', n: { $sum: 1 } } }])
      .toArray();
    const by = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    results.push({
      ...sellerOut(ctx, s, false),
      owner_name: s.owner_name,
      email: s.email,
      phone: s.phone,
      suspension_reason: s.suspension_reason ?? null,
      listings: { active: by.ACTIVE ?? 0, pending: by.PENDING ?? 0, rejected: by.REJECTED ?? 0 },
    });
  }
  return json(paginated(ctx, results, count, page, size));
}

async function updateSeller(ctx: Ctx) {
  const admin = await requireStoreAdmin(ctx);
  const sellers = await col('sellers');
  const seller = await sellers.findOne({ _id: Number(ctx.params.id) } as never);
  if (!seller) throw notFound('Seller not found.');
  const { fields } = await ctx.body();
  const set: Doc = {};
  const trust = trimmed(fields.trust_level).toUpperCase();
  if (trust) {
    if (!['NEW', 'STANDARD', 'TRUSTED'].includes(trust))
      throw badRequest({ trust_level: 'Use NEW, STANDARD or TRUSTED.' });
    set.trust_level = trust;
    set.trust_changed_at = now();
  }
  const status = trimmed(fields.status).toUpperCase();
  const reason = trimmed(fields.reason).slice(0, 500);
  const products = await col('store_products');
  if (status && status !== seller.status) {
    if (!['ACTIVE', 'SUSPENDED'].includes(status))
      throw badRequest({ status: 'Use ACTIVE or SUSPENDED.' });
    if (status === 'SUSPENDED' && reason.length < 10)
      throw badRequest({ reason: 'Give the seller a reason (at least 10 characters).' });
    set.status = status;
    set.suspension_reason = status === 'SUSPENDED' ? reason : null;
    const listings = await products
      .find({
        seller_id: seller._id,
        listing_status:
          status === 'SUSPENDED' ? { $nin: ['ARCHIVED', 'DRAFT', 'SUSPENDED'] } : 'SUSPENDED',
      } as never)
      .toArray();
    for (const l of listings) {
      const next =
        status === 'SUSPENDED'
          ? { ...l, listing_status: 'SUSPENDED', status_before_suspension: l.listing_status }
          : {
              ...l,
              listing_status: l.status_before_suspension ?? 'PAUSED',
              status_before_suspension: null,
            };
      await products.replaceOne(
        { _id: l._id } as never,
        syncDerived({ ...next, updated_at: now() })
      );
    }
  }
  if (!Object.keys(set).length) throw badRequest('Nothing to change.');
  await sellers.updateOne({ _id: seller._id } as never, { $set: { ...set, updated_at: now() } });
  if (set.status === 'SUSPENDED')
    await notifySeller(
      seller,
      'Seller account suspended',
      `${reason} Your listings are hidden. Contact support to appeal.`
    );
  else if (set.status === 'ACTIVE')
    await notifySeller(seller, 'Seller account reinstated', 'Your listings are restored.');
  else if (set.trust_level && set.trust_level !== seller.trust_level)
    await notifySeller(
      seller,
      'Seller level updated',
      `Your seller level is now ${set.trust_level.toLowerCase()}.`
    );
  await (
    await col('seller_admin_log')
  ).insertOne({
    seller_id: seller._id,
    actor_id: admin._id,
    changes: set,
    reason,
    at: now(),
  } as never);
  await adminAudit(
    admin,
    'seller.update',
    { type: 'seller', id: seller._id, label: seller.store_name },
    { ...set, ...(reason ? { reason } : {}) }
  );
  const updated = await sellers.findOne({ _id: seller._id } as never);
  return json(sellerOut(ctx, updated!, true));
}

async function catalogueSearch(ctx: Ctx) {
  await requireStoreAdmin(ctx);
  const q = trimmed(ctx.query.get('q'));
  if (q.length < 2) return json({ results: [] });
  const digits = q.replace(/[^0-9Xx]/g, '');
  const filter: Doc =
    digits.length >= 10
      ? { $or: [{ isbn_13: digits }, { isbn_10: digits.toUpperCase() }] }
      : { title: new RegExp(escapeRegex(q), 'i') };
  const books = await (
    await col('books')
  )
    .find(filter as never)
    .limit(15)
    .toArray();
  return json({ results: await Promise.all(books.map((b) => catalogueOut(b))) });
}

async function bulkJobs(ctx: Ctx) {
  await requireStoreAdmin(ctx);
  const jobs = await (
    await col('bulk_upload_jobs')
  )
    .find({} as never)
    .project({ rows: 0 })
    .sort({ created_at: -1 })
    .limit(50)
    .toArray();
  const sellers = new Map(
    (
      await (await col('sellers'))
        .find({ _id: { $in: jobs.map((j) => j.seller_id) } } as never)
        .toArray()
    ).map((s) => [s._id, s.store_name])
  );
  return json({
    results: jobs.map((j) => ({
      id: j._id,
      seller: sellers.get(j.seller_id) ?? null,
      listing_type: j.listing_type,
      file_name: j.file_name,
      status: j.status,
      counts: j.counts,
      created_at: iso(j.created_at),
    })),
  });
}

export const sellerAdminRoutes: Route[] = [
  ['GET', '/store/admin/review/summary', summary],
  ['GET', '/store/admin/review', listQueue],
  ['GET', '/store/admin/review/:id', requestDetail],
  ['POST', '/store/admin/review/:id/decision', decide],
  ['POST', '/store/admin/review/:id/correction', decideCorrection],
  ['POST', '/store/admin/listings/:id/reverify', reverifyListing],
  ['GET', '/store/admin/sellers', listSellers],
  ['PATCH', '/store/admin/sellers/:id', updateSeller],
  ['GET', '/store/admin/catalogue/search', catalogueSearch],
  ['GET', '/store/admin/bulk-jobs', bulkJobs],
];
