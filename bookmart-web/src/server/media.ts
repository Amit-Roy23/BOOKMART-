import { Binary } from 'mongodb';
import { col, nextId } from './db';
import { badRequest } from './http';

/**
 * Uploaded images are stored in MongoDB itself (the `media` collection), so the
 * only service the app needs is the database. Served at /api/v1/media/<id>/.
 */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function saveImage(file: File, field: string): Promise<string> {
  const type = file.type || 'application/octet-stream';
  if (!type.startsWith('image/')) throw badRequest({ [field]: 'Only image files are allowed.' });
  if (file.size > MAX_IMAGE_BYTES)
    throw badRequest({ [field]: 'Image size must not exceed 5 MB.' });
  const id = await nextId('media');
  const data = Buffer.from(await file.arrayBuffer());
  await (
    await col('media')
  ).insertOne({
    _id: id,
    content_type: type,
    size: file.size,
    data: new Binary(data),
    created_at: new Date(),
  } as never);
  return mediaPath(id);
}

export const mediaPath = (id: number) => `/api/v1/media/${id}/`;

export async function deleteImage(path?: string | null): Promise<void> {
  const match = path ? /\/api\/v1\/media\/(\d+)\/?$/.exec(path) : null;
  if (match) await (await col('media')).deleteOne({ _id: Number(match[1]) as never });
}

/** Turns a stored path into an absolute URL (React Native needs absolute URLs). */
export function absoluteUrl(origin: string, path?: string | null): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

export async function serveMedia(id: number): Promise<Response> {
  const doc = await (await col('media')).findOne({ _id: id as never });
  if (!doc) return Response.json({ detail: 'Not found.' }, { status: 404 });
  const data = (doc.data as Binary).buffer;
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': doc.content_type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
