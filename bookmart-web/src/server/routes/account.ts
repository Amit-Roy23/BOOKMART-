import { syncFavoriteCounts } from '../likes';
import { checkPassword } from '../auth';
import { col, type Doc } from '../db';
import { badRequest, json, trimmed, type Ctx } from '../http';
import { deleteImage } from '../media';
import type { Route } from '../router';
import { syncDerived } from '../seller-core';

/**
 * Account deletion (Google Play requires it in the app and on the web).
 *
 * Removes the profile, listings, photos, wishlist, cart, requests, reviews, notifications,
 * devices and seller documents. A seller's store is closed and its offers archived. Order
 * records are kept without the account (tax and dispute rules), as the privacy policy says.
 * Deleting is refused while an order is still on its way, so no buyer or seller is left
 * with a half-finished order.
 */

const OPEN_ORDER = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
];
const OPEN_SHIPMENT = ['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY'];

/** What the person must sort out before deleting, or [] when nothing blocks it. */
async function blockers(user: Doc): Promise<string[]> {
  const orders = await col('orders');
  const out: string[] = [];
  // Unpaid online orders simply expire, so only confirmed ones block deletion.
  const asBuyer = await orders.countDocuments({
    user_id: user._id,
    status: { $in: OPEN_ORDER.filter((s) => !['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(s)) },
  } as never);
  if (asBuyer)
    out.push(
      `You have ${asBuyer} order${asBuyer > 1 ? 's' : ''} on the way. Wait until ${asBuyer > 1 ? 'they are' : 'it is'} delivered or cancel ${asBuyer > 1 ? 'them' : 'it'}.`
    );
  const seller = await (await col('sellers')).findOne({ user_id: user._id } as never);
  if (seller) {
    const asSeller = await orders.countDocuments({
      shipments: { $elemMatch: { seller_id: seller._id, status: { $in: OPEN_SHIPMENT } } },
    } as never);
    if (asSeller)
      out.push(
        `Your store has ${asSeller} order${asSeller > 1 ? 's' : ''} to fulfil. Ship or cancel ${asSeller > 1 ? 'them' : 'it'} first.`
      );
  }
  return out;
}

async function deletionCheck(ctx: Ctx) {
  const user = await ctx.user();
  const seller = await (await col('sellers')).findOne({ user_id: user._id } as never);
  const reasons = await blockers(user);
  return json({
    can_delete: reasons.length === 0,
    blockers: reasons,
    needs_password: !!user.password_hash,
    is_seller: !!seller,
  });
}

async function deleteAccount(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  if (trimmed(fields.confirm).toUpperCase() !== 'DELETE')
    throw badRequest({ confirm: 'Type DELETE to confirm.' });
  if (
    user.password_hash &&
    !(await checkPassword(String(fields.password ?? ''), user.password_hash))
  )
    throw badRequest({ password: 'The password is not correct.' });
  const reasons = await blockers(user);
  if (reasons.length) throw badRequest(reasons[0]);

  const uid = user._id;
  const at = new Date();

  // Marketplace listings and their photos.
  const listings = await col('listings');
  const mine = await listings.find({ seller_id: uid } as never).toArray();
  for (const l of mine) for (const img of l.images ?? []) await deleteImage(img.path);
  const listingIds = mine.map((l) => l._id);
  await listings.deleteMany({ seller_id: uid } as never);
  const wishlist = await col('wishlist');
  // Books this user had liked lose one like each: recount them so the numbers stay true.
  const likedElsewhere = (await wishlist.distinct('listing_id', { user_id: uid } as never)).filter(
    (id) => !listingIds.includes(id)
  );
  await wishlist.deleteMany({
    $or: [{ user_id: uid }, { listing_id: { $in: listingIds } }],
  } as never);
  await syncFavoriteCounts(likedElsewhere as number[]);

  // Seller store: close it, archive every offer, drop private documents and payout details.
  const sellers = await col('sellers');
  const seller = await sellers.findOne({ user_id: uid } as never);
  if (seller) {
    const products = await col('store_products');
    const offers = await products.find({ seller_id: seller._id } as never).toArray();
    for (const o of offers) {
      if (o.listing_status === 'ARCHIVED' && !o.is_active) continue;
      await products.replaceOne(
        { _id: o._id } as never,
        syncDerived({ ...o, listing_status: 'ARCHIVED', updated_at: at })
      );
    }
    await (
      await col('verification_requests')
    ).updateMany({ seller_id: seller._id, status: 'OPEN' } as never, {
      $set: { status: 'SUPERSEDED', decided_at: at, reason: 'The seller deleted their account.' },
    });
    await (await col('seller_documents')).deleteMany({ seller_id: seller._id } as never);
    await (await col('bulk_upload_jobs')).deleteMany({ seller_id: seller._id } as never);
    // The store name stays so past orders still say who sold them; nothing else is kept.
    await sellers.updateOne({ _id: seller._id } as never, {
      $set: {
        status: 'CLOSED',
        closed_at: at,
        // user_id is kept: it is unique per seller, and the user it points to no longer exists.
        owner_name: '',
        phone: '',
        email: '',
        pan: '',
        gstin: '',
        business_name: '',
        description: '',
        payout: null,
        pickup_locations: [],
        updated_at: at,
      },
    });
  }

  // Everything else that belongs to the person.
  const byUser = { user_id: uid } as never;
  await Promise.all([
    col('carts').then((c) => c.deleteOne({ _id: uid } as never)),
    col('notifications').then((c) => c.deleteMany(byUser)),
    col('devices').then((c) => c.deleteMany(byUser)),
    col('contacts').then((c) => c.deleteMany(byUser)),
    col('requirements').then((c) => c.deleteMany(byUser)),
    col('book_requests').then((c) => c.deleteMany(byUser)),
    col('otps').then((c) => c.deleteMany(byUser)),
    col('book_reviews').then((c) => c.deleteMany(byUser)),
    col('seller_reviews').then((c) => c.deleteMany({ reviewer_id: uid } as never)),
    // Safety reports stay for moderation, without saying who sent them.
    col('reports').then((c) =>
      c.updateMany({ reporter_id: uid } as never, { $set: { reporter_id: null } })
    ),
    col('boost_orders').then((c) => c.updateMany(byUser, { $set: { user_id: null } })),
  ]);
  await deleteImage(user.profile?.image);
  // Orders keep their items, totals and delivery address for legal records, but not the account.
  await (
    await col('orders')
  ).updateMany(byUser, { $set: { user_id: null, account_deleted_at: at } });
  await (await col('users')).deleteOne({ _id: uid } as never);
  return json({ detail: 'Your account and personal data have been deleted.' });
}

export const accountRoutes: Route[] = [
  ['GET', '/auth/delete-account', deletionCheck],
  ['POST', '/auth/delete-account', deleteAccount],
];
