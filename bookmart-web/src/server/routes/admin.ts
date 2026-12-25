import { audit } from '../audit';
import { col, icontains, nextId, type Doc } from '../db';
import { env } from '../env';
import {
  badRequest,
  forbidden,
  iso,
  json,
  money,
  notFound,
  oneOf,
  pageParams,
  paginated,
  trimmed,
  type Ctx,
} from '../http';
import { absoluteUrl, deleteImage, saveImage } from '../media';
import { enrichAuthor } from '../author-profile';
import { notify } from '../notify';
import type { Route } from '../router';
import { isStoreAdmin, isSuperAdmin } from '../seller-core';
import { BANNER_ACTIONS, setSetting, storeBanners, type StoreBanner } from '../settings';

/**
 * The company admin panel (/admin on the website). Owners are the emails in
 * STORE_ADMIN_EMAILS; they can promote other users to staff admins. Every change
 * made here is written to admin_audit so the owners can see who did what.
 */

const FREE_DELIVERY_ABOVE = 499; // only used for the default banner text

async function requireAdmin(ctx: Ctx, opts: { owner?: boolean } = {}): Promise<Doc> {
  const user = await ctx.user();
  if (!isStoreAdmin(user)) throw forbidden('Only Bookmart admins can open the admin panel.');
  if (opts.owner && !isSuperAdmin(user))
    throw forbidden('Only the owners (STORE_ADMIN_EMAILS) can do this.');
  return user;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const NOT_COUNTED = ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED'];

// ── Me / dashboard ─────────────────────────────────────────

async function me(ctx: Ctx) {
  const user = await requireAdmin(ctx);
  return json({
    id: user._id,
    email: user.email,
    full_name: user.full_name,
    is_owner: isSuperAdmin(user),
  });
}

async function dashboard(ctx: Ctx) {
  await requireAdmin(ctx);
  const [users, listings, orders, sellers, products, reports, requests, reviews] =
    await Promise.all([
      col('users'),
      col('listings'),
      col('orders'),
      col('sellers'),
      col('store_products'),
      col('reports'),
      col('book_requests'),
      col('verification_requests'),
    ]);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const since = new Date(today.getTime() - 13 * 864e5);
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const counted = { status: { $nin: NOT_COUNTED } };

  const [revenueAgg, seriesOrders, seriesUsers] = await Promise.all([
    orders
      .aggregate([
        { $match: counted },
        { $group: { _id: null, total: { $sum: '$pricing.total' }, count: { $sum: 1 } } },
      ])
      .toArray(),
    orders
      .aggregate([
        { $match: { ...counted, created_at: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$created_at' } },
            orders: { $sum: 1 },
            revenue: { $sum: '$pricing.total' },
          },
        },
      ])
      .toArray(),
    users
      .aggregate([
        { $match: { created_at: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$created_at' } },
            n: { $sum: 1 },
          },
        },
      ])
      .toArray(),
  ]);
  const ordersByDay = new Map(seriesOrders.map((r) => [r._id, r]));
  const usersByDay = new Map(seriesUsers.map((r) => [r._id, r.n]));
  const series = Array.from({ length: 14 }, (_, i) => {
    const key = dayKey(new Date(since.getTime() + i * 864e5));
    const o = ordersByDay.get(key);
    return {
      date: key,
      signups: usersByDay.get(key) ?? 0,
      orders: o?.orders ?? 0,
      revenue: Math.round(o?.revenue ?? 0),
    };
  });

  const c = (collection: { countDocuments(f: never): Promise<number> }, filter: Doc = {}) =>
    collection.countDocuments(filter as never);
  const [
    usersTotal,
    usersNew,
    usersSuspended,
    listingsActive,
    listingsSold,
    sellersActive,
    productsLive,
    ordersToday,
    reportsOpen,
    reviewsOpen,
    requestsOpen,
    ordersToShip,
  ] = await Promise.all([
    c(users),
    c(users, { created_at: { $gte: weekAgo } }),
    c(users, { is_active: false }),
    c(listings, { status: 'AVAILABLE' }),
    c(listings, { status: 'SOLD' }),
    c(sellers, { status: 'ACTIVE' }),
    c(products, { is_active: true, stock: { $gt: 0 } }),
    c(orders, { ...counted, created_at: { $gte: today } }),
    c(reports, { status: { $in: ['PENDING', 'UNDER_REVIEW'] } }),
    c(reviews, { status: 'OPEN' }),
    c(requests, { status: { $in: ['OPEN', 'SOURCING'] } }),
    c(orders, { status: { $in: ['CONFIRMED', 'PACKED'] } }),
  ]);

  return json({
    totals: {
      users: usersTotal,
      users_new_7d: usersNew,
      users_suspended: usersSuspended,
      listings_active: listingsActive,
      listings_sold: listingsSold,
      sellers_active: sellersActive,
      store_products_live: productsLive,
      orders: revenueAgg[0]?.count ?? 0,
      orders_today: ordersToday,
      revenue: money(revenueAgg[0]?.total ?? 0),
    },
    todo: {
      reports_open: reportsOpen,
      reviews_open: reviewsOpen,
      orders_to_ship: ordersToShip,
      book_requests_open: requestsOpen,
    },
    series,
  });
}

// ── Users ──────────────────────────────────────────────────

function userRow(u: Doc, extra: Doc = {}) {
  return {
    id: u._id,
    email: u.email,
    full_name: u.full_name ?? '',
    provider: u.provider,
    is_active: u.is_active !== false,
    role: isSuperAdmin(u) ? 'OWNER' : u.role === 'ADMIN' ? 'ADMIN' : 'USER',
    suspension_reason: u.suspension_reason ?? null,
    created_at: iso(u.created_at),
    ...extra,
  };
}

async function listUsers(ctx: Ctx) {
  await requireAdmin(ctx);
  const filter: Doc = {};
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const rx = icontains(search);
    const id = Number(search);
    filter.$or = [{ email: rx }, { full_name: rx }, ...(Number.isInteger(id) ? [{ _id: id }] : [])];
  }
  const status = trimmed(ctx.query.get('status'));
  if (status === 'suspended') filter.is_active = false;
  if (status === 'active') filter.is_active = { $ne: false };
  if (status === 'admins') filter.role = 'ADMIN';
  const { page, size, skip } = pageParams(ctx);
  const users = await col('users');
  const [count, docs] = await Promise.all([
    users.countDocuments(filter as never),
    users
      .find(filter as never)
      .sort({ _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const ids = docs.map((u) => u._id);
  const [listingCounts, orderCounts, sellers] = await Promise.all([
    (await col('listings'))
      .aggregate([
        { $match: { seller_id: { $in: ids } } },
        { $group: { _id: '$seller_id', n: { $sum: 1 } } },
      ])
      .toArray(),
    (await col('orders'))
      .aggregate([
        { $match: { user_id: { $in: ids } } },
        { $group: { _id: '$user_id', n: { $sum: 1 } } },
      ])
      .toArray(),
    (await col('sellers')).find({ user_id: { $in: ids } } as never).toArray(),
  ]);
  const lc = new Map(listingCounts.map((r) => [r._id, r.n]));
  const oc = new Map(orderCounts.map((r) => [r._id, r.n]));
  const sc = new Map(sellers.map((s) => [s.user_id, s]));
  return json(
    paginated(
      ctx,
      docs.map((u) =>
        userRow(u, {
          listings: lc.get(u._id) ?? 0,
          orders: oc.get(u._id) ?? 0,
          store: sc.get(u._id)
            ? {
                id: sc.get(u._id)!._id,
                name: sc.get(u._id)!.store_name,
                status: sc.get(u._id)!.status,
              }
            : null,
        })
      ),
      count,
      page,
      size
    )
  );
}

async function userDetail(ctx: Ctx) {
  await requireAdmin(ctx);
  const user = await (await col('users')).findOne({ _id: Number(ctx.params.id) as never });
  if (!user) throw notFound('User not found.');
  const [listings, orders, reportsAgainst, seller] = await Promise.all([
    (await col('listings'))
      .find({ seller_id: user._id })
      .sort({ created_at: -1 })
      .limit(20)
      .toArray(),
    (await col('orders')).find({ user_id: user._id }).sort({ created_at: -1 }).limit(20).toArray(),
    (await col('reports'))
      .find({ $or: [{ reported_user_id: user._id }] } as never)
      .sort({ created_at: -1 })
      .limit(20)
      .toArray(),
    (await col('sellers')).findOne({ user_id: user._id } as never),
  ]);
  const books = await bookTitles(listings.map((l) => l.book_id));
  const p = user.profile ?? {};
  return json({
    ...userRow(user),
    phone: p.phone_number ?? p.phone ?? null,
    city: p.city ?? null,
    last_login: iso(user.last_login),
    store: seller
      ? {
          id: seller._id,
          name: seller.store_name,
          status: seller.status,
          trust_level: seller.trust_level,
        }
      : null,
    listings: listings.map((l) => ({
      id: l._id,
      title: books.get(l.book_id) ?? 'Untitled',
      price: money(l.price),
      status: l.status,
      created_at: iso(l.created_at),
    })),
    orders: orders.map((o) => ({
      id: o._id,
      number: o.order_number ?? `#${o._id}`,
      status: o.status,
      total: money(o.pricing?.total),
      created_at: iso(o.created_at),
    })),
    reports_against: reportsAgainst.map((r) => ({
      id: r._id,
      reason: r.reason,
      status: r.status,
      created_at: iso(r.created_at),
    })),
  });
}

/** Hides (or brings back) a user's marketplace listings when the account is suspended. */
async function setUserListingsHidden(userId: number, hidden: boolean) {
  const listings = await col('listings');
  if (hidden) {
    const docs = await listings
      .find({ seller_id: userId, status: { $ne: 'REMOVED' } } as never)
      .toArray();
    for (const l of docs)
      await listings.updateOne({ _id: l._id } as never, {
        $set: {
          status: 'REMOVED',
          status_before_removal: l.status,
          removed_reason: 'ACCOUNT_SUSPENDED',
          updated_at: new Date(),
        },
      });
  } else {
    const docs = await listings
      .find({ seller_id: userId, status: 'REMOVED', removed_reason: 'ACCOUNT_SUSPENDED' } as never)
      .toArray();
    for (const l of docs)
      await listings.updateOne({ _id: l._id } as never, {
        $set: { status: l.status_before_removal ?? 'AVAILABLE', updated_at: new Date() },
        $unset: { status_before_removal: '', removed_reason: '' },
      });
  }
}

async function updateUser(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const users = await col('users');
  const user = await users.findOne({ _id: Number(ctx.params.id) as never });
  if (!user) throw notFound('User not found.');
  const { fields } = await ctx.body();
  const set: Doc = {};
  const unset: Doc = {};
  const changes: string[] = [];

  if ('is_active' in fields) {
    const active = fields.is_active === true || fields.is_active === 'true';
    if (!active) {
      if (user._id === admin._id) throw badRequest('You cannot suspend your own account.');
      if (isSuperAdmin(user)) throw badRequest('Owners cannot be suspended.');
      if (user.role === 'ADMIN' && !isSuperAdmin(admin))
        throw forbidden('Only the owners can suspend another admin.');
      const reason = trimmed(fields.reason).slice(0, 300);
      if (reason.length < 5)
        throw badRequest({ reason: 'Give a short reason (at least 5 characters).' });
      if (user.is_active !== false) {
        set.is_active = false;
        set.suspension_reason = reason;
        set.suspended_at = new Date();
        set.suspended_by = admin._id;
        changes.push('suspend');
        await setUserListingsHidden(user._id, true);
      }
    } else if (user.is_active === false) {
      set.is_active = true;
      unset.suspension_reason = '';
      unset.suspended_at = '';
      unset.suspended_by = '';
      changes.push('reactivate');
      await setUserListingsHidden(user._id, false);
    }
  }

  if ('role' in fields) {
    if (!isSuperAdmin(admin)) throw forbidden('Only the owners can change admin access.');
    const role = oneOf(trimmed(fields.role).toUpperCase(), ['ADMIN', 'USER'] as const, 'role');
    if (isSuperAdmin(user)) throw badRequest('Owners are set by STORE_ADMIN_EMAILS.');
    if (role === 'ADMIN' && user.is_active === false)
      throw badRequest('Reactivate this account before making it an admin.');
    if ((user.role === 'ADMIN') !== (role === 'ADMIN')) {
      if (role === 'ADMIN') set.role = 'ADMIN';
      else unset.role = '';
      changes.push(role === 'ADMIN' ? 'make_admin' : 'remove_admin');
    }
  }

  if (!changes.length) throw badRequest('Nothing to change.');
  await users.updateOne({ _id: user._id } as never, {
    $set: { ...set, updated_at: new Date() },
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  });
  for (const change of changes)
    await audit(
      admin,
      `user.${change}`,
      { type: 'user', id: user._id, label: user.email },
      change === 'suspend' ? { reason: set.suspension_reason } : {}
    );
  const updated = await users.findOne({ _id: user._id } as never);
  return json(userRow(updated!));
}

// ── Marketplace listings ───────────────────────────────────

async function bookTitles(ids: unknown[]): Promise<Map<unknown, string>> {
  const books = await (
    await col('books')
  )
    .find({ _id: { $in: [...new Set(ids)] } } as never)
    .project({ title: 1 })
    .toArray();
  return new Map(books.map((b) => [b._id, b.title]));
}

async function listListings(ctx: Ctx) {
  await requireAdmin(ctx);
  const filter: Doc = {};
  const status = trimmed(ctx.query.get('status')).toUpperCase();
  if (status) filter.status = status;
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const bookIds = await (await col('books')).distinct('_id', { title: icontains(search) });
    const id = Number(search);
    filter.$or = [{ book_id: { $in: bookIds } }, ...(Number.isInteger(id) ? [{ _id: id }] : [])];
  }
  const sellerId = Number(ctx.query.get('seller'));
  if (Number.isInteger(sellerId) && sellerId > 0) filter.seller_id = sellerId;
  const { page, size, skip } = pageParams(ctx);
  const listings = await col('listings');
  const [count, docs] = await Promise.all([
    listings.countDocuments(filter as never),
    listings
      .find(filter as never)
      .sort({ _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const books = await bookTitles(docs.map((l) => l.book_id));
  const sellers = new Map(
    (
      await (await col('users'))
        .find({ _id: { $in: docs.map((l) => l.seller_id) } } as never)
        .toArray()
    ).map((u) => [u._id, u])
  );
  return json(
    paginated(
      ctx,
      docs.map((l) => {
        const seller = sellers.get(l.seller_id);
        const image = (l.images ?? []).find((i: Doc) => i.label === 'front') ?? (l.images ?? [])[0];
        return {
          id: l._id,
          title: books.get(l.book_id) ?? 'Untitled',
          price: money(l.price),
          condition: l.condition,
          status: l.status,
          removed_reason: l.removed_reason ?? null,
          views: l.views_count ?? 0,
          image: absoluteUrl(ctx.origin, image?.path ?? null),
          seller: seller ? { id: seller._id, name: seller.full_name, email: seller.email } : null,
          created_at: iso(l.created_at),
        };
      }),
      count,
      page,
      size
    )
  );
}

async function moderateListing(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const listings = await col('listings');
  const listing = await listings.findOne({ _id: Number(ctx.params.id) as never });
  if (!listing) throw notFound('Listing not found.');
  const { fields } = await ctx.body();
  const action = oneOf(
    trimmed(fields.action).toLowerCase(),
    ['remove', 'restore'] as const,
    'action'
  );
  const reason = trimmed(fields.reason).slice(0, 300);
  const title =
    (await bookTitles([listing.book_id])).get(listing.book_id) ?? `Listing #${listing._id}`;
  if (action === 'remove') {
    if (listing.status === 'REMOVED') throw badRequest('This listing is already removed.');
    if (reason.length < 5)
      throw badRequest({ reason: 'Give a short reason (at least 5 characters).' });
    await listings.updateOne({ _id: listing._id } as never, {
      $set: {
        status: 'REMOVED',
        status_before_removal: listing.status,
        removed_reason: reason,
        updated_at: new Date(),
      },
    });
    await notifyUser(
      listing.seller_id,
      'Listing removed',
      `"${title}" was removed by Bookmart: ${reason}`
    );
  } else {
    if (listing.status !== 'REMOVED') throw badRequest('This listing is not removed.');
    await listings.updateOne({ _id: listing._id } as never, {
      $set: { status: listing.status_before_removal ?? 'AVAILABLE', updated_at: new Date() },
      $unset: { status_before_removal: '', removed_reason: '' },
    });
  }
  await audit(
    admin,
    `listing.${action}`,
    { type: 'listing', id: listing._id, label: title },
    reason ? { reason } : {}
  );
  return json({
    id: listing._id,
    status: action === 'remove' ? 'REMOVED' : (listing.status_before_removal ?? 'AVAILABLE'),
  });
}

async function notifyUser(userId: number, title: string, body: string) {
  await notify({ userId, type: 'SELLER_UPDATE', title, body });
}

// ── Reports ────────────────────────────────────────────────

async function listReports(ctx: Ctx) {
  await requireAdmin(ctx);
  const status = trimmed(ctx.query.get('status')).toUpperCase() || 'OPEN';
  const filter: Doc =
    status === 'OPEN'
      ? { status: { $in: ['PENDING', 'UNDER_REVIEW'] } }
      : status === 'ALL'
        ? {}
        : { status };
  const { page, size, skip } = pageParams(ctx);
  const reports = await col('reports');
  const [count, docs] = await Promise.all([
    reports.countDocuments(filter as never),
    reports
      .find(filter as never)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const userIds = docs.flatMap((r) => [r.reporter_id, r.reported_user_id]).filter(Boolean);
  const users = new Map(
    (await (await col('users')).find({ _id: { $in: userIds } } as never).toArray()).map((u) => [
      u._id,
      u,
    ])
  );
  const listingDocs = await (await col('listings'))
    .find({ _id: { $in: docs.map((r) => r.reported_listing_id).filter(Boolean) } } as never)
    .toArray();
  const listingMap = new Map(listingDocs.map((l) => [l._id, l]));
  const titles = await bookTitles(listingDocs.map((l) => l.book_id));
  const brief = (u?: Doc) =>
    u ? { id: u._id, name: u.full_name, email: u.email, is_active: u.is_active !== false } : null;
  return json(
    paginated(
      ctx,
      docs.map((r) => {
        const l = r.reported_listing_id ? listingMap.get(r.reported_listing_id) : null;
        return {
          id: r._id,
          type: r.report_type,
          reason: r.reason,
          details: r.details ?? '',
          status: r.status,
          review_notes: r.review_notes ?? '',
          reporter: brief(users.get(r.reporter_id)),
          reported_user: brief(users.get(r.reported_user_id)),
          reported_listing: l
            ? {
                id: l._id,
                title: titles.get(l.book_id) ?? 'Untitled',
                status: l.status,
                seller_id: l.seller_id,
              }
            : r.reported_listing_id
              ? {
                  id: r.reported_listing_id,
                  title: 'Deleted listing',
                  status: 'DELETED',
                  seller_id: null,
                }
              : null,
          created_at: iso(r.created_at),
        };
      }),
      count,
      page,
      size
    )
  );
}

async function resolveReport(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const reports = await col('reports');
  const report = await reports.findOne({ _id: Number(ctx.params.id) as never });
  if (!report) throw notFound('Report not found.');
  const { fields } = await ctx.body();
  const status = oneOf(
    trimmed(fields.status).toUpperCase(),
    ['RESOLVED', 'DISMISSED', 'UNDER_REVIEW'] as const,
    'status'
  );
  const notes = trimmed(fields.notes).slice(0, 1000);
  await reports.updateOne({ _id: report._id } as never, {
    $set: {
      status,
      review_notes: notes,
      reviewed_by: admin._id,
      reviewed_at: new Date(),
      updated_at: new Date(),
    },
  });
  await audit(
    admin,
    `report.${status.toLowerCase()}`,
    { type: 'report', id: report._id, label: report.reason },
    notes ? { notes } : {}
  );
  return json({ id: report._id, status, review_notes: notes });
}

// ── Store: Bookmart's own products and book requests ───────

async function listStoreProducts(ctx: Ctx) {
  await requireAdmin(ctx);
  const filter: Doc = { $or: [{ seller_id: null }, { seller_id: { $exists: false } }] };
  const search = trimmed(ctx.query.get('search'));
  if (search)
    filter.book_id = {
      $in: await (await col('books')).distinct('_id', { title: icontains(search) }),
    };
  const state = trimmed(ctx.query.get('state'));
  if (state === 'live') Object.assign(filter, { is_active: true, stock: { $gt: 0 } });
  if (state === 'out') Object.assign(filter, { is_active: true, stock: { $lte: 0 } });
  if (state === 'hidden') filter.is_active = false;
  const { page, size, skip } = pageParams(ctx);
  const products = await col('store_products');
  const [count, docs] = await Promise.all([
    products.countDocuments(filter as never),
    products
      .find(filter as never)
      .sort({ _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const books = new Map(
    (
      await (await col('books'))
        .find({ _id: { $in: docs.map((p) => p.book_id) } } as never)
        .toArray()
    ).map((b) => [b._id, b])
  );
  const authorIds = [...books.values()].flatMap((b) => b.author_ids ?? []);
  const authors = new Map(
    (await (await col('authors')).find({ _id: { $in: authorIds } } as never).toArray()).map((a) => [
      a._id,
      a.name,
    ])
  );
  return json(
    paginated(
      ctx,
      docs.map((p) => {
        const b = books.get(p.book_id);
        return {
          id: p._id,
          book_id: p.book_id,
          title: b?.title ?? 'Untitled',
          author: (b?.author_ids ?? [])
            .map((id: number) => authors.get(id))
            .filter(Boolean)
            .join(', '),
          cover_url: absoluteUrl(ctx.origin, b?.cover_url ?? null),
          price: money(p.price),
          mrp: money(p.mrp),
          stock: p.stock ?? 0,
          sold_count: p.sold_count ?? 0,
          is_active: !!p.is_active,
          format: p.format,
        };
      }),
      count,
      page,
      size
    )
  );
}

async function listBookRequests(ctx: Ctx) {
  await requireAdmin(ctx);
  const status = trimmed(ctx.query.get('status')).toUpperCase();
  const filter: Doc = status ? { status } : { status: { $in: ['OPEN', 'SOURCING'] } };
  const { page, size, skip } = pageParams(ctx);
  const requests = await col('book_requests');
  const [count, docs] = await Promise.all([
    requests.countDocuments(filter as never),
    requests
      .find(filter as never)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const users = new Map(
    (
      await (await col('users'))
        .find({ _id: { $in: docs.map((r) => r.user_id) } } as never)
        .toArray()
    ).map((u) => [u._id, u])
  );
  return json(
    paginated(
      ctx,
      docs.map((r) => ({
        id: r._id,
        title: r.title,
        author: r.author ?? '',
        isbn: r.isbn ?? '',
        quantity: r.quantity ?? 1,
        max_price: money(r.max_price),
        notes: r.notes ?? '',
        status: r.status,
        admin_note: r.admin_note ?? '',
        user: users.get(r.user_id)
          ? {
              id: r.user_id,
              name: users.get(r.user_id)!.full_name,
              email: users.get(r.user_id)!.email,
            }
          : null,
        created_at: iso(r.created_at),
      })),
      count,
      page,
      size
    )
  );
}

// ── Banners ────────────────────────────────────────────────

async function getBanners(ctx: Ctx) {
  await requireAdmin(ctx);
  return json({ banners: await storeBanners(FREE_DELIVERY_ABOVE), actions: BANNER_ACTIONS });
}

async function saveBanners(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const { fields } = await ctx.body();
  const input = Array.isArray(fields.banners) ? fields.banners : null;
  if (!input) throw badRequest({ banners: 'Send a list of banners.' });
  if (input.length > 8) throw badRequest({ banners: 'Use at most 8 banners.' });
  const banners: StoreBanner[] = input.map((b: Doc, i: number) => {
    const title = trimmed(b.title).slice(0, 60);
    const subtitle = trimmed(b.subtitle).slice(0, 90);
    if (!title) throw badRequest({ banners: `Banner ${i + 1} needs a title.` });
    return {
      id: trimmed(b.id).slice(0, 40) || `banner-${Date.now()}-${i}`,
      title,
      subtitle,
      action: oneOf(trimmed(b.action), BANNER_ACTIONS, 'action'),
      active: b.active !== false,
    };
  });
  await setSetting('store_banners', banners, admin._id);
  await audit(
    admin,
    'banners.update',
    { type: 'settings', label: 'Store banners' },
    { count: banners.length }
  );
  return json({ banners });
}

// ── Announcements (in-app notification + push) ─────────────

async function broadcast(ctx: Ctx) {
  const admin = await requireAdmin(ctx, { owner: true });
  const { fields } = await ctx.body();
  const title = trimmed(fields.title).slice(0, 65);
  const body = trimmed(fields.message).slice(0, 240);
  const audience = oneOf(
    trimmed(fields.audience) || 'all',
    ['all', 'sellers'] as const,
    'audience'
  );
  const errors: Record<string, string> = {};
  if (title.length < 3) errors.title = 'Add a title.';
  if (body.length < 5) errors.message = 'Add a message.';
  if (Object.keys(errors).length) throw badRequest(errors);

  const userIds =
    audience === 'sellers'
      ? await (
          await col('sellers')
        ).distinct('user_id', { status: 'ACTIVE', user_id: { $ne: null } } as never)
      : await (await col('users')).distinct('_id', { is_active: { $ne: false } } as never);

  const notifications = await col('notifications');
  const created = new Date();
  for (let i = 0; i < userIds.length; i += 500) {
    const chunk = userIds.slice(i, i + 500);
    const docs = [];
    for (const uid of chunk)
      docs.push({
        _id: await nextId('notifications'),
        user_id: uid,
        notification_type: 'ANNOUNCEMENT',
        title,
        body,
        related_listing_id: null,
        action_trigger_user_id: null,
        data: {},
        is_read: false,
        created_at: created,
      });
    if (docs.length) await notifications.insertMany(docs as never);
  }

  // Push to every registered device in batches of 100 (Expo's limit per request).
  const tokens = (
    await (await col('devices')).find({ user_id: { $in: userIds } } as never).toArray()
  )
    .map((d) => String(d._id))
    .filter((t) => t.startsWith('ExponentPushToken') || t.startsWith('ExpoPushToken'));
  let pushed = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(
          tokens.slice(i, i + 100).map((to) => ({
            to,
            title,
            body,
            sound: 'default',
            data: { notification_type: 'ANNOUNCEMENT' },
          }))
        ),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) pushed += Math.min(100, tokens.length - i);
    } catch (err) {
      console.warn('[bookmart] broadcast push failed', err);
    }
  }
  await audit(
    admin,
    'broadcast.send',
    { type: 'broadcast', label: title },
    { audience, recipients: userIds.length, devices: pushed, message: body }
  );
  return json({ recipients: userIds.length, devices: pushed });
}

// ── Admin team & audit log ─────────────────────────────────

async function team(ctx: Ctx) {
  await requireAdmin(ctx);
  const users = await col('users');
  const owners = await users.find({ email: { $in: env.storeAdminEmails } } as never).toArray();
  const staff = await users.find({ role: 'ADMIN' } as never).toArray();
  const seen = new Set<number>();
  const rows = [...owners, ...staff].filter((u) =>
    seen.has(u._id) ? false : (seen.add(u._id), true)
  );
  const missing = env.storeAdminEmails.filter(
    (e) => !owners.some((o) => String(o.email).toLowerCase() === e)
  );
  return json({ admins: rows.map((u) => userRow(u)), owners_without_account: missing });
}

async function auditLog(ctx: Ctx) {
  await requireAdmin(ctx);
  const { page, size, skip } = pageParams(ctx, 30);
  const logs = await col('admin_audit');
  const filter: Doc = {};
  const action = trimmed(ctx.query.get('action'));
  if (action) filter.action = new RegExp(`^${action.replace(/[^a-z_.]/gi, '')}`);
  const [count, docs] = await Promise.all([
    logs.countDocuments(filter as never),
    logs
      .find(filter as never)
      .sort({ _id: -1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  return json(
    paginated(
      ctx,
      docs.map((l) => ({
        id: l._id,
        admin_email: l.admin_email,
        action: l.action,
        target_type: l.target_type,
        target_id: l.target_id,
        target_label: l.target_label,
        details: l.details ?? {},
        created_at: iso(l.created_at),
      })),
      count,
      page,
      size
    )
  );
}

// ── Authors ────────────────────────────────────────────────

const AUTHOR_ROLES = [
  'Novelist',
  'Poet',
  'Playwright',
  'Journalist',
  'Essayist',
  'Scholar',
  'Writer',
  'Author',
];

function adminAuthorOut(ctx: Ctx, a: Doc, books: number) {
  return {
    id: a._id,
    name: a.name,
    image_url: absoluteUrl(ctx.origin, a.image_url) ?? '',
    bio: a.bio ?? '',
    designations: a.designations?.length ? a.designations : [a.designation ?? 'Author'],
    source: a.profile_locked ? 'admin' : (a.profile_source ?? null),
    source_url: a.profile_source_url ?? null,
    profile_locked: !!a.profile_locked,
    checked_at: iso(a.profile_checked_at),
    books,
  };
}

/** ?search= name;  ?missing=1 only authors without a photo or bio. */
async function listAuthorsAdmin(ctx: Ctx) {
  await requireAdmin(ctx);
  const filter: Doc = {};
  const search = trimmed(ctx.query.get('search'));
  if (search) filter.name = icontains(search);
  if (ctx.query.get('missing') === '1')
    filter.$or = [{ image_url: { $in: ['', null] } }, { bio: { $in: ['', null] } }];
  const { page, size, skip } = pageParams(ctx);
  const authors = await col('authors');
  const [count, docs] = await Promise.all([
    authors.countDocuments(filter as never),
    authors
      .find(filter as never)
      .sort({ name_lower: 1 })
      .skip(skip)
      .limit(size)
      .toArray(),
  ]);
  const counts = new Map(
    (
      await (await col('books'))
        .aggregate([
          { $match: { author_ids: { $in: docs.map((a) => a._id) } } },
          { $unwind: '$author_ids' },
          { $group: { _id: '$author_ids', n: { $sum: 1 } } },
        ])
        .toArray()
    ).map((r) => [r._id, r.n as number])
  );
  return json(
    paginated(
      ctx,
      docs.map((a) => adminAuthorOut(ctx, a, counts.get(a._id) ?? 0)),
      count,
      page,
      size
    )
  );
}

/**
 * Set an author's photo, bio and roles by hand. The profile is then locked so the
 * automatic lookup never overwrites it. Photo: upload `image` or send `image_url`.
 */
async function updateAuthorAdmin(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const authors = await col('authors');
  const author = await authors.findOne({ _id: Number(ctx.params.id) as never });
  if (!author) throw notFound();
  const { fields, files } = await ctx.body();
  const set: Doc = { profile_locked: true, profile_source: 'admin', profile_source_url: null };
  if (files.image) {
    set.image_url = await saveImage(files.image, 'image');
  } else if (fields.image_url !== undefined) {
    const url = trimmed(fields.image_url);
    if (url && !/^https:\/\//i.test(url))
      throw badRequest({ image_url: 'Use an https:// image link.' });
    set.image_url = url;
  }
  if (set.image_url !== undefined && set.image_url !== author.image_url)
    await deleteImage(author.image_url);
  if (fields.bio !== undefined) set.bio = trimmed(fields.bio).slice(0, 3000);
  if (fields.designations !== undefined) {
    const raw: unknown[] = Array.isArray(fields.designations)
      ? fields.designations
      : String(fields.designations).split(',');
    const roles = [
      ...new Set(raw.map((r) => String(r).trim()).filter((r) => AUTHOR_ROLES.includes(r))),
    ];
    if (!roles.length)
      throw badRequest({ designations: `Choose at least one of: ${AUTHOR_ROLES.join(', ')}.` });
    set.designations = roles;
    set.designation = roles[0];
  }
  await authors.updateOne({ _id: author._id }, { $set: set });
  await audit(
    admin,
    'author.update',
    { type: 'author', id: author._id as number, label: author.name },
    { fields: Object.keys(set).filter((k) => ['image_url', 'bio', 'designations'].includes(k)) }
  );
  return json(adminAuthorOut(ctx, { ...author, ...set }, 0));
}

/** Unlock and look the author up again on Wikipedia / Wikidata / Open Library now. */
async function relookupAuthorAdmin(ctx: Ctx) {
  const admin = await requireAdmin(ctx);
  const authors = await col('authors');
  const author = await authors.findOne({ _id: Number(ctx.params.id) as never });
  if (!author) throw notFound();
  const reset = {
    profile_locked: false,
    profile_checked_at: null,
    profile_version: null,
    bio: '',
    image_url: '',
    designation: 'Author',
    designations: ['Author'],
    profile_source: null,
    profile_source_url: null,
  };
  await deleteImage(author.image_url); // only removes photos uploaded to Bookmart
  await authors.updateOne({ _id: author._id }, { $set: reset });
  const fresh = await enrichAuthor({ ...author, ...reset });
  await audit(
    admin,
    'author.relookup',
    { type: 'author', id: author._id as number, label: author.name },
    { found: !!(fresh.bio || fresh.image_url) }
  );
  return json(adminAuthorOut(ctx, fresh, 0));
}

export const adminRoutes: Route[] = [
  ['GET', '/admin/me', me],
  ['GET', '/admin/dashboard', dashboard],
  ['GET', '/admin/users', listUsers],
  ['GET', '/admin/users/:id', userDetail],
  ['PATCH', '/admin/users/:id', updateUser],
  ['GET', '/admin/listings', listListings],
  ['POST', '/admin/listings/:id/moderate', moderateListing],
  ['GET', '/admin/reports', listReports],
  ['PATCH', '/admin/reports/:id', resolveReport],
  ['GET', '/admin/store/products', listStoreProducts],
  ['GET', '/admin/store/book-requests', listBookRequests],
  ['GET', '/admin/banners', getBanners],
  ['PUT', '/admin/banners', saveBanners],
  ['POST', '/admin/broadcast', broadcast],
  ['GET', '/admin/team', team],
  ['GET', '/admin/audit', auditLog],
  ['GET', '/admin/authors', listAuthorsAdmin],
  ['PATCH', '/admin/authors/:id', updateAuthorAdmin],
  ['POST', '/admin/authors/:id/lookup', relookupAuthorAdmin],
];
