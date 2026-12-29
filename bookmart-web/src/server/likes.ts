import { col, type Doc } from './db';

/** Store the true number of likes (counted from the wishlist itself, so it can never drift). */
export async function syncFavoriteCounts(listingIds: number[]) {
  if (!listingIds.length) return;
  const counts = new Map<number, number>(
    (
      await (await col('wishlist'))
        .aggregate([
          { $match: { listing_id: { $in: listingIds } } },
          { $group: { _id: '$listing_id', n: { $sum: 1 } } },
        ])
        .toArray()
    ).map((r) => [r._id as number, r.n as number])
  );
  const listings = await col('listings');
  await Promise.all(
    listingIds.map((id) =>
      listings.updateOne({ _id: id as never }, { $set: { favorite_count: counts.get(id) ?? 0 } })
    )
  );
  return counts;
}

// ── Listing activity over time (seller analytics) ──────────

export type ActivityField = 'views' | 'likes' | 'contacts';

/** Count one view / like / contact for a listing in the current hour. Never fails the request. */
export async function recordActivity(listing: Doc, field: ActivityField) {
  try {
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    await (
      await col('listing_activity')
    ).updateOne(
      { listing_id: listing._id, hour } as never,
      { $inc: { [field]: 1 }, $setOnInsert: { seller_id: listing.seller_id } } as never,
      { upsert: true }
    );
  } catch {
    // Analytics must never break viewing or liking a book
  }
}
