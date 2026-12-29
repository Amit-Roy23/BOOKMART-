import dns from 'node:dns';
import { MongoClient, type Collection, type Db, type Document } from 'mongodb';
import { env } from './env';

/**
 * MongoDB connection shared across requests (and across hot reloads in dev).
 * Every document uses a numeric `_id` from the `counters` collection so the
 * API keeps the integer ids the app and website already use.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Doc = { _id?: any; [key: string]: any };
/* eslint-enable @typescript-eslint/no-explicit-any */

type Cache = { client?: Promise<MongoClient>; setup?: Promise<void> };
const globalCache = globalThis as unknown as { __bookmartMongo?: Cache };
const cache: Cache = (globalCache.__bookmartMongo ??= {});

function connect(): Promise<MongoClient> {
  const client = new MongoClient(env.mongoUri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10000,
  });
  return client.connect();
}

export async function getDb(): Promise<Db> {
  if (!cache.client) {
    cache.client = connect()
      .catch(async (err) => {
        // Some Windows/ISP DNS servers refuse the SRV lookup that mongodb+srv:// needs
        // ("querySrv ECONNREFUSED"). Retry once using public DNS servers.
        if (/querySrv|ENOTFOUND _mongodb|ETIMEOUT _mongodb/i.test(String(err?.message))) {
          console.warn(
            '[bookmart] SRV DNS lookup failed; retrying with public DNS (1.1.1.1, 8.8.8.8)'
          );
          dns.setServers(['1.1.1.1', '8.8.8.8']);
          return connect();
        }
        throw err;
      })
      .catch((err) => {
        cache.client = undefined;
        throw err;
      });
  }
  const client = await cache.client;
  const db = client.db(env.dbName);
  if (!cache.setup) {
    cache.setup = setupDatabase(db).catch((err) => {
      cache.setup = undefined;
      throw err;
    });
  }
  await cache.setup;
  return db;
}

export async function col<T extends Document = Doc>(name: string): Promise<Collection<T>> {
  return (await getDb()).collection<T>(name);
}

/** Next integer id for a collection (atomic). */
export async function nextId(name: string): Promise<number> {
  const db = await getDb();
  const res = await db
    .collection<{ _id: string; seq: number }>('counters')
    .findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
  return res!.seq;
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  );
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive "contains" match. */
export function icontains(text: string): RegExp {
  return new RegExp(escapeRegex(text.trim()), 'i');
}

/** Case-insensitive exact match. */
export function iexact(text: string): RegExp {
  return new RegExp(`^${escapeRegex(text.trim())}$`, 'i');
}

export const CANONICAL_GENRES = [
  { name: 'Fiction', slug: 'fiction', icon: '🚀', subtitle: 'Stories that take you anywhere' },
  { name: 'Academic', slug: 'academic', icon: '🎓', subtitle: 'Textbooks and exam prep' },
  { name: 'Self Help', slug: 'self-help', icon: '🌱', subtitle: 'Grow every day' },
  { name: 'Biography', slug: 'biography', icon: '👤', subtitle: 'Real lives, real stories' },
  { name: 'Business', slug: 'business', icon: '💼', subtitle: 'Money, work and ideas' },
  { name: 'Literature', slug: 'literature', icon: '📖', subtitle: 'Classics and poetry' },
  { name: 'Comics', slug: 'comics', icon: '🎨', subtitle: 'Comics, manga and graphic novels' },
  { name: 'Others', slug: 'others', icon: '📚', subtitle: 'Everything else' },
];

const DEFAULT_BOOST_PLANS = [
  { name: 'Quick Boost', duration_days: 3, price: 29 },
  { name: 'Weekly Boost', duration_days: 7, price: 49 },
  { name: 'Power Boost', duration_days: 15, price: 99 },
];

async function setupDatabase(db: Db): Promise<void> {
  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('colleges').createIndex({ key: 1 }, { unique: true }),
    db.collection('genres').createIndex({ slug: 1 }, { unique: true }),
    db.collection('authors').createIndex({ name_lower: 1 }, { unique: true }),
    db.collection('books').createIndex({ openlibrary_key: 1 }, { unique: true, sparse: true }),
    db.collection('books').createIndex({ title_lower: 1 }),
    db.collection('listings').createIndex({ seller_id: 1, created_at: -1 }),
    db.collection('listings').createIndex({ status: 1, created_at: -1 }),
    db.collection('listings').createIndex({ book_id: 1 }),
    db.collection('listings').createIndex({ location: '2dsphere' }),
    db.collection('wishlist').createIndex({ user_id: 1, listing_id: 1 }, { unique: true }),
    db.collection('listing_activity').createIndex({ seller_id: 1, hour: 1 }),
    db.collection('listing_activity').createIndex({ listing_id: 1, hour: 1 }, { unique: true }),
    db.collection('notifications').createIndex({ user_id: 1, created_at: -1 }),
    db.collection('contacts').createIndex({ user_id: 1, created_at: -1 }),
    db.collection('requirements').createIndex({ status: 1, created_at: -1 }),
    db.collection('requirements').createIndex({ location: '2dsphere' }),
    db.collection('book_reviews').createIndex({ book_id: 1, user_id: 1 }, { unique: true }),
    db
      .collection('seller_reviews')
      .createIndex({ reviewer_id: 1, listing_id: 1 }, { unique: true }),
    db.collection('seller_reviews').createIndex({ seller_id: 1, created_at: -1 }),
    db.collection('tags').createIndex({ slug: 1 }, { unique: true }),
    db.collection('otps').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
    db.collection('revoked_tokens').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
    db.collection('store_products').createIndex({ is_active: 1, sold_count: -1 }),
    db.collection('store_products').createIndex({ seller_id: 1, state: 1, updated_at: -1 }),
    db.collection('store_products').createIndex(
      { seller_id: 1, sku_lower: 1 },
      {
        unique: true,
        partialFilterExpression: { seller_id: { $type: 'number' }, sku_lower: { $type: 'string' } },
      }
    ),
    db.collection('sellers').createIndex({ user_id: 1 }, { unique: true }),
    db.collection('sellers').createIndex({ slug: 1 }, { unique: true }),
    db.collection('sellers').createIndex({ store_name_lower: 1 }, { unique: true }),
    db.collection('verification_requests').createIndex({ status: 1, created_at: 1 }),
    db.collection('verification_requests').createIndex({ listing_id: 1, status: 1 }),
    db.collection('listing_audit_logs').createIndex({ listing_id: 1, at: -1 }),
    db.collection('seller_documents').createIndex({ seller_id: 1, created_at: -1 }),
    db.collection('bulk_upload_jobs').createIndex({ seller_id: 1, created_at: -1 }),
    db.collection('orders').createIndex({ 'shipments.seller_id': 1, created_at: -1 }),
    db.collection('orders').createIndex({ user_id: 1, created_at: -1 }),
    db.collection('orders').createIndex({ status: 1 }),
    db.collection('book_requests').createIndex({ user_id: 1, status: 1 }),
  ]);

  // Store offers used to be one per book; seller offers allow many offers per edition.
  const offerIndexes = await db
    .collection('store_products')
    .indexes()
    .catch(() => []);
  if (offerIndexes.some((i) => i.name === 'book_id_1' && i.unique))
    await db.collection('store_products').dropIndex('book_id_1');
  await db.collection('store_products').createIndex({ book_id: 1, is_active: 1 });

  // Seed the eight fixed categories and the boost plans the first time.
  const genres = db.collection<Doc>('genres');
  for (const g of CANONICAL_GENRES) {
    const exists = await genres.findOne({ slug: g.slug });
    if (!exists) {
      const id = await nextIdIn(db, 'genres');
      await genres
        .insertOne({ _id: id, ...g, created_at: new Date() } as Doc)
        .catch(() => undefined);
    }
  }
  const plans = db.collection<Doc>('boost_plans');
  if ((await plans.countDocuments()) === 0) {
    for (const p of DEFAULT_BOOST_PLANS) {
      const id = await nextIdIn(db, 'boost_plans');
      await plans.insertOne({ _id: id, ...p, is_active: true, created_at: new Date() } as Doc);
    }
  }
}

async function nextIdIn(db: Db, name: string): Promise<number> {
  const res = await db
    .collection<{ _id: string; seq: number }>('counters')
    .findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
  return res!.seq;
}
