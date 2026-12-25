import { userIdFromRequest } from './auth';
import { col, type Doc } from './db';
import { ApiError, json, parseBody, requestOrigin, type Body, type Ctx } from './http';
import { serveMedia } from './media';
import { accountRoutes } from './routes/account';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { infoRoutes } from './routes/info';
import { bookRoutes } from './routes/books';
import { coreRoutes } from './routes/core';
import { marketplaceRoutes } from './routes/marketplace';
import { socialRoutes } from './routes/social';
import { sellerRoutes } from './routes/seller';
import { sellerAdminRoutes } from './routes/seller-admin';
import { sellerBulkRoutes } from './routes/seller-bulk';
import { storeRoutes } from './routes/store';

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
  ...accountRoutes,
  ...adminRoutes,
  ...infoRoutes,
  ...storeRoutes,
  ...sellerRoutes,
  ...sellerBulkRoutes,
  ...sellerAdminRoutes,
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
    const params = Object.fromEntries(
      route.keys.map((k, i) => [k, decodeURIComponent(match[i + 1])])
    );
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
  const hint = databaseHint(err, message);
  if (hint) {
    const detail = `Cannot connect to the database: ${hint}`;
    return json(
      process.env.NODE_ENV === 'production' ? { detail } : { detail, error: message },
      503
    );
  }
  return json({ detail: 'Internal server error.' }, 500);
}

/** Explain a MongoDB connection failure in plain words (never includes the URI itself). */
function databaseHint(err: unknown, message: string): string | null {
  const name = err instanceof Error ? err.name : '';
  if (/bad auth|Authentication failed|AuthenticationFailed/i.test(message)) {
    return 'wrong username or password in MONGODB_URI. Use the Atlas *database user* (Database Access), and URL-encode special characters in the password (@ → %40, # → %23, / → %2F).';
  }
  if (
    /Invalid scheme|URI must include|Invalid connection string|Password contains unescaped|Username contains unescaped/i.test(
      message
    )
  ) {
    return 'MONGODB_URI is not a valid connection string. It must start with mongodb+srv:// or mongodb:// and have no quotes, spaces or <password> placeholder.';
  }
  if (/ECONNREFUSED (127\.0\.0\.1|::1|localhost)/i.test(message)) {
    return 'connection refused. MONGODB_URI points to this PC but MongoDB is not running here; use your Atlas connection string instead.';
  }
  const srvHost = /querySrv \w+ _mongodb\._tcp\.(\S+)/i.exec(message)?.[1];
  if (srvHost && !/\.mongodb\.net$/i.test(srvHost)) {
    return 'the cluster address in MONGODB_URI looks wrong. If your password contains @, : or /, URL-encode it (@ → %40, : → %3A, / → %2F), or change the password to letters and numbers only.';
  }
  if (/querySrv|ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) {
    return "the cluster address could not be found (DNS). Check the host part of MONGODB_URI is copied exactly from Atlas; if it is, your network's DNS is blocking it, so use Atlas's standard (non-SRV, mongodb://) connection string or set your DNS to 8.8.8.8.";
  }
  if (
    /MongoServerSelectionError|Server selection timed out|ReplicaSetNoPrimary|ECONNRESET|ETIMEDOUT|SSL|TLS|tlsv1 alert/i.test(
      name + ' ' + message
    )
  ) {
    return 'the cluster did not answer. In Atlas → Network Access add 0.0.0.0/0 (allow access from anywhere), make sure the cluster is not paused, and check no firewall/VPN blocks port 27017.';
  }
  if (/ECONNREFUSED/i.test(message)) {
    return 'connection refused. If MONGODB_URI points to localhost, MongoDB is not running on this PC; use your Atlas connection string instead.';
  }
  if (/Mongo(Server|Network)/i.test(name + ' ' + message)) {
    return 'check MONGODB_URI and Atlas Network Access (0.0.0.0/0).';
  }
  return null;
}
