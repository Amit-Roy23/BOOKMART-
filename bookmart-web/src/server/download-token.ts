/**
 * Short-lived signed download links. The app opens files (templates, error files, private
 * documents) in the system browser, which cannot send the Authorization header, so it first
 * asks for a link that carries a token valid for one path for a few minutes.
 */
import { SignJWT, jwtVerify } from 'jose';
import { env } from './env';
import type { Ctx } from './http';

export const DOWNLOAD_TTL = 15 * 60;

const normal = (path: string) => path.split('?')[0].replace(/\/+$/, '');

export async function signedDownloadUrl(ctx: Ctx, userId: number, path: string): Promise<string> {
  const token = await new SignJWT({ type: 'download', path: normal(path) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + DOWNLOAD_TTL)
    .sign(env.jwtSecret);
  return `${ctx.origin}${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

/** The signed-in user (Authorization header), or the user a download token was issued to for this path. */
export async function downloadUserId(ctx: Ctx): Promise<number | null> {
  if (ctx.userId) return ctx.userId;
  const token = ctx.query.get('token');
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, env.jwtSecret, { algorithms: ['HS256'] });
    if (payload.type !== 'download' || payload.path !== normal(ctx.url.pathname)) return null;
    return Number(payload.sub) || null;
  } catch {
    return null;
  }
}
