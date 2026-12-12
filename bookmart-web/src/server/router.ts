import { userIdFromRequest } from './auth';
import { col, type Doc } from './db';
import { ApiError, json, parseBody, requestOrigin, type Body, type Ctx } from './http';
import { serveMedia } from './media';
import { authRoutes } from './routes/auth';
import { bookRoutes } from './routes/books';
import { coreRoutes } from './routes/core';
import { marketplaceRoutes } from './routes/marketplace';
import { socialRoutes } from './routes/social';

export type Handler = (ctx: Ctx) => Promise<Response>;
export type Route = [method: string, pattern: string, handler: Handler];

interface CompiledRoute {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

function compile([method, pattern, handler]: Route): CompiledRoute {
  const keys: string[] = [];
  const source = pattern
    .split('/')
    .map((part) => {
      if (!part.startsWith(':')) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      keys.push(part.slice(1));
      return '([^/]+)';
    })
    .join('/');
  return { method, regex: new RegExp(`^${source}$`), keys, handler };
}

const mediaRoute: Route = ['GET', '/media/:id', async (ctx) => serveMedia(Number(ctx.params.id))];

const ROUTES: CompiledRoute[] = [
  ...authRoutes,
  ...coreRoutes,
  ...bookRoutes,
  ...marketplaceRoutes,
  ...socialRoutes,
  mediaRoute,
].map(compile);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  'Access-Control-Max-Age': '86400',
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export async function handleApiRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/v1/, '').replace(/\/+$/, '') || '/';

  let methodMismatch = false;
  for (const route of ROUTES) {
    const match = route.regex.exec(path);
    if (!match) continue;
    if (route.method !== req.method && !(req.method === 'HEAD' && route.method === 'GET')) {
      methodMismatch = true;
      continue;
    }
    const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(match[i + 1])]));
    try {
      return withCors(await route.handler(await buildCtx(req, url, params)));
    } catch (err) {
      return withCors(errorResponse(err));
    }
  }
  if (methodMismatch) return withCors(json({ detail: `Method "${req.method}" not allowed.` }, 405));
  return withCors(json({ detail: 'Not found.' }, 404));
}

async function buildCtx(req: Request, url: URL, params: Record<string, string>): Promise<Ctx> {
  const userId = await userIdFromRequest(req);
  let bodyPromise: Promise<Body> | null = null;
  let userPromise: Promise<Doc> | null = null;
  return {
    req,
    method: req.method,
    url,
    query: url.searchParams,
    params,
    origin: requestOrigin(req),
    userId,
    body: () => (bodyPromise ??= parseBody(req)),
    user: () =>
      (userPromise ??= (async () => {
        if (!userId) throw new ApiError(401, 'Authentication credentials were not provided.');
        const user = await (await col('users')).findOne({ _id: userId as never });
        if (!user || user.is_active === false) throw new ApiError(401, 'User not found');
        return user as Doc;
      })()),
  };
}

function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) return json(err.body, err.status);
  const message = err instanceof Error ? err.message : String(err);
  console.error('[bookmart] API error:', err);
  if (/MONGODB_URI is not set/.test(message)) return json({ detail: message }, 500);
  if (/Mongo(Server|Network)|ECONNREFUSED|querySrv|getaddrinfo|Authentication failed|bad auth/i.test(message)) {
    return json({ detail: 'Cannot connect to the database. Check MONGODB_URI.' }, 503);
  }
  return json({ detail: 'Internal server error.' }, 500);
}
