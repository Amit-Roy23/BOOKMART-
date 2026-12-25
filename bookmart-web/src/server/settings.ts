import { col } from './db';

/**
 * Settings the admin panel can change while the site is running. Each one is a
 * document in `meta` with _id `setting:<key>`; a missing setting uses its default.
 */
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const doc = await (await col('meta')).findOne({ _id: `setting:${key}` as never });
  return doc && doc.value !== undefined ? (doc.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown, by: number | null): Promise<void> {
  await (
    await col('meta')
  ).updateOne(
    { _id: `setting:${key}` as never },
    { $set: { value, updated_at: new Date(), updated_by: by } },
    { upsert: true }
  );
}

// ── Store home banners ─────────────────────────────────────

export const BANNER_ACTIONS = ['products', 'deals', 'request'] as const;
export type BannerAction = (typeof BANNER_ACTIONS)[number];

export interface StoreBanner {
  id: string;
  title: string;
  subtitle: string;
  action: BannerAction;
  active: boolean;
}

export function defaultBanners(freeDeliveryAbove: number): StoreBanner[] {
  return [
    {
      id: 'free-delivery',
      title: `Free delivery above ₹${freeDeliveryAbove}`,
      subtitle: 'New books delivered to your door',
      action: 'products',
      active: true,
    },
    {
      id: 'deals',
      title: 'Up to 40% off bestsellers',
      subtitle: 'Original new books, sold by Bookmart',
      action: 'deals',
      active: true,
    },
    {
      id: 'request',
      title: "Can't find a book?",
      subtitle: "Request it and we'll source it for you",
      action: 'request',
      active: true,
    },
  ];
}

export async function storeBanners(freeDeliveryAbove: number): Promise<StoreBanner[]> {
  return getSetting<StoreBanner[]>('store_banners', defaultBanners(freeDeliveryAbove));
}
