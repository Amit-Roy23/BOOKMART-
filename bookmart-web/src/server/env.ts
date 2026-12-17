import { createHash } from 'crypto';

/**
 * Server configuration, read from environment variables.
 *
 * Only MONGODB_URI is required. Everything else is optional:
 *  - JWT_SECRET: signs login tokens. If missing, a secret is derived from
 *    MONGODB_URI (anyone who has the URI already controls the data). Setting
 *    your own random value is still recommended.
 *  - SMTP_*: sends sign-up and password-reset codes by email. Without SMTP,
 *    new accounts are verified straight away and password reset is disabled.
 */
function readEnv(name: string): string {
  return (process.env[name] ?? '').trim();
}

const isProduction = () => process.env.NODE_ENV === 'production';

/** An on/off switch: an explicit value wins, otherwise `fallback`. */
function readFlag(name: string, fallback: boolean): boolean {
  const v = readEnv(name).toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return fallback;
}

export const env = {
  get mongoUri(): string {
    const uri = readEnv('MONGODB_URI') || readEnv('MONGO_URI') || readEnv('DATABASE_URL');
    if (!uri) {
      throw new Error(
        'MONGODB_URI is not set. Add it to bookmart-web/.env.local (local) or to the Vercel project settings.'
      );
    }
    return uri;
  },
  /** MONGODB_DB, else the database named in the URI, else "bookmart" (never the driver's "test"). */
  get dbName(): string {
    const fromUri = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(env.mongoUri)?.[1];
    return readEnv('MONGODB_DB') || (fromUri ? decodeURIComponent(fromUri) : 'bookmart');
  },
  get jwtSecret(): Uint8Array {
    const secret =
      readEnv('JWT_SECRET') ||
      createHash('sha256').update(`bookmart-jwt:${env.mongoUri}`).digest('hex');
    return new TextEncoder().encode(secret);
  },
  smtp: {
    get host() {
      return readEnv('SMTP_HOST');
    },
    get port() {
      return Number(readEnv('SMTP_PORT') || 587);
    },
    get user() {
      return readEnv('SMTP_USER');
    },
    get password() {
      return readEnv('SMTP_PASSWORD');
    },
    get from() {
      return readEnv('SMTP_FROM') || readEnv('SMTP_USER');
    },
  },
  get emailEnabled(): boolean {
    return Boolean(env.smtp.host && env.smtp.user && env.smtp.password);
  },
  get googleClientIds(): string[] {
    return readEnv('GOOGLE_CLIENT_IDS')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  },
  get facebookAppId() {
    return readEnv('FACEBOOK_APP_ID');
  },
  get facebookAppSecret() {
    return readEnv('FACEBOOK_APP_SECRET');
  },
  /** Emails allowed to manage the B2C store (products, stock, order status, book requests). */
  get storeAdminEmails(): string[] {
    return readEnv('STORE_ADMIN_EMAILS')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  },
  /**
   * Demo order tracking: paid orders move Packed → Shipped → Out for delivery → Delivered by
   * themselves over about an hour, so the flow can be seen without a warehouse. On by default
   * in development only; real orders are moved by sellers and store staff.
   */
  get storeDemoTracking(): boolean {
    return readFlag('STORE_DEMO_TRACKING', !isProduction());
  },
  /**
   * Adds a few demo store products on first use when the store is empty. On by default in
   * development only, so a live store never sells books that do not exist.
   */
  get storeSeedDemo(): boolean {
    return readFlag('STORE_SEED_DEMO', !isProduction());
  },
  /**
   * The test payment gateway (UPI / card / netbanking that "succeed" without charging anyone).
   * On by default in development only. In production the store takes cash on delivery until a
   * real gateway is connected; never set STORE_TEST_PAYMENTS=true on a live store.
   */
  get storeTestPayments(): boolean {
    return readFlag('STORE_TEST_PAYMENTS', !isProduction());
  },
  /**
   * Paid listing boosts. The boost checkout is a placeholder that takes no real payment, and
   * selling boosts inside the Android app needs Google Play Billing, so it is on by default in
   * development only.
   */
  get boostsEnabled(): boolean {
    return readFlag('BOOSTS_ENABLED', !isProduction());
  },
  /** Contact address shown in the privacy policy, terms and help pages. */
  get supportEmail(): string {
    return readEnv('SUPPORT_EMAIL');
  },
  /**
   * Share of low-risk seller listings picked for a random quality audit instead of instant
   * approval (0–1, default 0.05). New sellers are always checked more closely.
   */
  get storeAuditRate(): number {
    const raw = readEnv('STORE_AUDIT_RATE');
    const n = raw === '' ? 0.05 : Number(raw);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.05;
  },
  /** Bookmart's fee on seller sales, in percent (default 0). Shown in seller earnings. */
  get storeSellerFeePercent(): number {
    const n = Number(readEnv('STORE_SELLER_FEE_PERCENT') || 0);
    return Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : 0;
  },
  /** Lets the app's test social sign-in work without real provider tokens. Never in production. */
  get socialLoginDevBypass(): boolean {
    return (
      process.env.NODE_ENV !== 'production' &&
      ['1', 'true', 'yes'].includes(readEnv('SOCIAL_LOGIN_DEV_BYPASS').toLowerCase())
    );
  },
};
