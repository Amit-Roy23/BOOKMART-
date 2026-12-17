import { col, nextId } from './db';

type NotificationType =
  | 'PRICE_DROP'
  | 'BUYER_INTEREST'
  | 'NEW_LISTING'
  | 'ORDER_UPDATE'
  | 'BOOK_AVAILABLE'
  | 'SELLER_UPDATE';

/** Saves an in-app notification and sends an Expo push to the user's devices (best effort). */
export async function notify(input: {
  userId: number;
  type: NotificationType;
  title: string;
  body: string;
  listingId?: number | null;
  triggerUserId?: number | null;
  /** Extra ids the app uses to open the right screen, e.g. { order_id } or { product_id }. */
  data?: Record<string, number | string>;
}): Promise<void> {
  if (input.triggerUserId && input.triggerUserId === input.userId) return; // never notify yourself
  const id = await nextId('notifications');
  await (
    await col('notifications')
  ).insertOne({
    _id: id,
    user_id: input.userId,
    notification_type: input.type,
    title: input.title,
    body: input.body,
    related_listing_id: input.listingId ?? null,
    action_trigger_user_id: input.triggerUserId ?? null,
    data: input.data ?? {},
    is_read: false,
    created_at: new Date(),
  } as never);

  const devices = await (await col('devices')).find({ user_id: input.userId }).toArray();
  const tokens = devices
    .map((d) => String(d._id))
    .filter((t) => t.startsWith('ExponentPushToken') || t.startsWith('ExpoPushToken'));
  if (!tokens.length) return;
  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: input.title,
          body: input.body,
          sound: 'default',
          data: {
            id,
            notification_type: input.type,
            related_listing_id: input.listingId ?? null,
            ...input.data,
          },
        }))
      ),
      signal: AbortSignal.timeout(4000),
    });
  } catch (err) {
    console.warn('[bookmart] push notification failed', err);
  }
}
