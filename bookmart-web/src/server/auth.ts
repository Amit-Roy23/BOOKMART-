import { createHash, randomInt, randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import nodemailer from 'nodemailer';
import { col, type Doc } from './db';
import { env } from './env';
import { ApiError, badRequest } from './http';

const ACCESS_TTL_SECONDS = 60 * 60; // 1 hour
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

// ── Passwords ──────────────────────────────────────────────

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  '12345678',
  '123456789',
  '1234567890',
  'qwertyuiop',
  'qwerty123',
  'iloveyou',
  'admin123',
  'welcome1',
  'abcdefgh',
  '11111111',
  '00000000',
]);

export function validatePassword(password: string, field = 'password'): void {
  const problems: string[] = [];
  if (password.length < 8)
    problems.push('This password is too short. It must contain at least 8 characters.');
  if (/^\d+$/.test(password)) problems.push('This password is entirely numeric.');
  if (COMMON_PASSWORDS.has(password.toLowerCase())) problems.push('This password is too common.');
  if (problems.length) throw badRequest({ [field]: problems });
}

export const hashPassword = (password: string) => bcrypt.hash(password, 10);
export const checkPassword = (password: string, hash?: string | null) =>
  hash ? bcrypt.compare(password, hash) : Promise.resolve(false);

// ── JWT ────────────────────────────────────────────────────

async function sign(userId: number, type: 'access' | 'refresh', ttl: number) {
  return new SignJWT({ type })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(userId))
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttl)
    .sign(env.jwtSecret);
}

export async function issueTokens(userId: number) {
  return {
    access: await sign(userId, 'access', ACCESS_TTL_SECONDS),
    refresh: await sign(userId, 'refresh', REFRESH_TTL_SECONDS),
  };
}

async function verify(token: string, type: 'access' | 'refresh') {
  try {
    const { payload } = await jwtVerify(token, env.jwtSecret, { algorithms: ['HS256'] });
    if (payload.type !== type || !payload.sub) return null;
    return payload;
  } catch {
    return null;
  }
}

/** User id from an `Authorization: Bearer <access>` header, or null. */
export async function userIdFromRequest(req: Request): Promise<number | null> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const payload = await verify(match[1], 'access');
  if (!payload) throw new ApiError(401, 'Given token not valid for any token type');
  return Number(payload.sub);
}

/**
 * A refresh token replaced less than this long ago is still accepted. Phones often send
 * two refreshes at once (several screens loading together) or lose the reply on a weak
 * connection; without this window either case logs the user out. Logged-out tokens are
 * never accepted again.
 */
const ROTATION_GRACE_MS = 60_000;

export async function rotateRefreshToken(refresh: string) {
  const payload = await verify(refresh, 'refresh');
  if (!payload || !payload.jti) throw new ApiError(401, 'Token is invalid or expired');
  const revoked = await (await col('revoked_tokens')).findOne({ _id: payload.jti as never });
  if (revoked) {
    const recent =
      revoked.reason === 'rotated' &&
      revoked.revoked_at &&
      Date.now() - new Date(revoked.revoked_at).getTime() < ROTATION_GRACE_MS;
    if (!recent) throw new ApiError(401, 'Token is invalid or expired');
  }
  const user = await (await col('users')).findOne({ _id: Number(payload.sub) as never });
  if (!user || user.is_active === false) throw new ApiError(401, 'Token is invalid or expired');
  if (!revoked) await revokeRefreshToken(refresh, 'rotated');
  return issueTokens(user._id as unknown as number);
}

export async function revokeRefreshToken(
  refresh: string,
  reason: 'rotated' | 'logout' = 'logout'
): Promise<boolean> {
  const payload = await verify(refresh, 'refresh');
  if (!payload?.jti) return false;
  const update: Doc = { $set: { expires_at: new Date((payload.exp ?? 0) * 1000) } };
  if (reason === 'logout') {
    // Logging out always wins, even over a recent rotation
    update.$set.reason = 'logout';
    update.$set.revoked_at = new Date();
  } else {
    // Keep the first rotation time so the grace window can't be stretched
    update.$setOnInsert = { reason, revoked_at: new Date() };
  }
  await (
    await col('revoked_tokens')
  ).updateOne({ _id: payload.jti as never }, update, { upsert: true });
  return true;
}

// ── One-time codes (email verification / password reset) ──

const OTP_TTL_MINUTES = 15;
const OTP_MAX_ATTEMPTS = 5;
type OtpPurpose = 'ACTIVATION' | 'PASSWORD_RESET';

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

export async function createOtp(userId: number, purpose: OtpPurpose): Promise<string> {
  const otps = await col('otps');
  await otps.deleteMany({ user_id: userId, purpose });
  const code = String(randomInt(0, 10000)).padStart(4, '0');
  await otps.insertOne({
    user_id: userId,
    purpose,
    code_hash: hashCode(code),
    attempts: 0,
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
  });
  return code;
}

export async function consumeOtp(
  userId: number,
  purpose: OtpPurpose,
  code: string
): Promise<boolean> {
  const otps = await col('otps');
  const record = await otps.findOne({ user_id: userId, purpose, expires_at: { $gt: new Date() } });
  if (!record) return false;
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    await otps.deleteOne({ _id: record._id });
    return false;
  }
  if (record.code_hash !== hashCode(String(code).trim())) {
    await otps.updateOne({ _id: record._id }, { $inc: { attempts: 1 } });
    return false;
  }
  await otps.deleteOne({ _id: record._id });
  return true;
}

export async function sendOtpEmail(user: Doc, code: string, purpose: OtpPurpose): Promise<void> {
  const subject =
    purpose === 'ACTIVATION'
      ? 'Your Bookmart verification code'
      : 'Your Bookmart password reset code';
  const intro =
    purpose === 'ACTIVATION'
      ? 'Use this code to verify your email address:'
      : 'Use this code to reset your password:';
  const text = `Hi ${user.full_name || 'there'},\n\n${intro} ${code}\n\nThe code expires in ${OTP_TTL_MINUTES} minutes. If you did not request it, you can ignore this email.\n\n— Bookmart`;

  if (!env.emailEnabled) {
    console.info(`[bookmart] ${purpose} code for ${user.email}: ${code} (SMTP not configured)`);
    return;
  }
  const transport = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: { user: env.smtp.user, pass: env.smtp.password },
  });
  try {
    await transport.sendMail({ from: env.smtp.from, to: user.email, subject, text });
  } catch (err) {
    console.error('[bookmart] Failed to send email', err);
    throw new ApiError(502, 'Could not send the email. Please try again in a moment.');
  }
}
