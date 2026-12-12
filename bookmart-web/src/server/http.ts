import type { Doc } from './db';

/** Errors use the same shapes the old Django API returned ({detail} or {field: [msg]}). */
export class ApiError extends Error {
  status: number;
  body: Doc;
  constructor(status: number, detail: string | Record<string, string | string[]>) {
    super(typeof detail === 'string' ? detail : JSON.stringify(detail));
    this.status = status;
    if (typeof detail === 'string') {
      this.body = { detail };
    } else {
      this.body = Object.fromEntries(
        Object.entries(detail).map(([k, v]) => [k, Array.isArray(v) ? v : [v]])
      );
      const first = Object.values(this.body)[0];
      if (!('detail' in this.body) && Array.isArray(first)) this.body.detail = first[0];
    }
  }
}

export const badRequest = (detail: string | Record<string, string | string[]>) =>
  new ApiError(400, detail);
export const notFound = (what = 'Not found.') => new ApiError(404, what);
export const forbidden = (detail = 'You do not have permission to perform this action.') =>
  new ApiError(403, detail);

export interface Body {
  fields: Doc;
  files: Record<string, File>;
}

export interface Ctx {
  req: Request;
  method: string;
  url: URL;
  query: URLSearchParams;
  params: Record<string, string>;
  origin: string;
  userId: number | null;
  user(): Promise<Doc>; // throws 401 when not signed in
  body(): Promise<Body>;
}

export function json(data: unknown, status = 200): Response {
  if (status === 204) return new Response(null, { status });
  return Response.json(data, { status });
}

export function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host;
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0] ?? url.protocol.replace(':', '');
  return `${proto}://${host}`;
}

export async function parseBody(req: Request): Promise<Body> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
    const form = await req.formData();
    const fields: Doc = {};
    const files: Record<string, File> = {};
    for (const [key, value] of form.entries()) {
      if (typeof value === 'string') {
        if (key in fields) {
          fields[key] = ([] as unknown[]).concat(fields[key], value);
        } else {
          fields[key] = value;
        }
      } else if (value.size > 0) {
        files[key] = value;
      }
    }
    return { fields, files };
  }
  const text = await req.text();
  if (!text.trim()) return { fields: {}, files: {} };
  try {
    const parsed = JSON.parse(text);
    return { fields: parsed && typeof parsed === 'object' ? parsed : {}, files: {} };
  } catch {
    throw badRequest('Request body is not valid JSON.');
  }
}

// ── Value helpers ──────────────────────────────────────────

export function str(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return str(value[0]);
  return String(value);
}

export function trimmed(value: unknown): string {
  return (str(value) ?? '').trim();
}

/** Parses a number; returns undefined for missing/blank, throws for garbage. */
export function num(value: unknown, field: string): number | undefined {
  const s = str(value);
  if (s === undefined || s.trim() === '' || s === 'null') return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) throw badRequest({ [field]: 'A valid number is required.' });
  return n;
}

export function int(value: unknown, field: string): number | undefined {
  const n = num(value, field);
  if (n === undefined) return undefined;
  if (!Number.isInteger(n)) throw badRequest({ [field]: 'A valid integer is required.' });
  return n;
}

export function bool(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  return ['true', '1', 'yes', 'on'].includes(String(value).toLowerCase());
}

/** A list from a JSON array, repeated form fields, or a comma-separated string. */
export function list(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : [value];
  return items
    .flatMap((v) => {
      const s = String(v).trim();
      if (s.startsWith('[')) {
        try {
          const parsed = JSON.parse(s);
          if (Array.isArray(parsed)) return parsed.map(String);
        } catch {
          /* fall through */
        }
      }
      return s.split(',');
    })
    .map((s) => s.trim())
    .filter(Boolean);
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  const s = str(value);
  if (!s || !allowed.includes(s as T)) {
    throw badRequest({ [field]: `"${s ?? ''}" is not a valid choice.` });
  }
  return s as T;
}

/** Decimal fields are returned as strings with two places, like DRF. */
export function money(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return Number(value).toFixed(2);
}

export function coord(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return Number(value).toFixed(6);
}

export function iso(value: unknown): string | null {
  if (!value) return null;
  return new Date(value as string).toISOString();
}

// ── Pagination ─────────────────────────────────────────────

export function pageParams(ctx: Ctx, defaultSize = 20) {
  const page = Math.max(1, Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1);
  const requested = Number.parseInt(ctx.query.get('page_size') ?? '', 10);
  const size = Math.min(100, Math.max(1, Number.isFinite(requested) ? requested : defaultSize));
  return { page, size, skip: (page - 1) * size };
}

export function paginated<T>(ctx: Ctx, results: T[], count: number, page: number, size: number) {
  const link = (p: number) => {
    const u = new URL(ctx.url.toString());
    u.protocol = new URL(ctx.origin).protocol;
    u.host = new URL(ctx.origin).host;
    u.searchParams.set('page', String(p));
    return u.toString();
  };
  if (page > 1 && results.length === 0 && count > 0) throw notFound('Invalid page.');
  return {
    count,
    next: page * size < count ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results,
  };
}
