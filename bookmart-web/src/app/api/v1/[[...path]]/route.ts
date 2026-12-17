import { handleApiRequest } from '@/server/router';

// The whole Bookmart REST API (/api/v1/...) runs here, backed by MongoDB.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60; // bulk uploads validate up to 500 rows in one request

export const GET = handleApiRequest;
export const POST = handleApiRequest;
export const PUT = handleApiRequest;
export const PATCH = handleApiRequest;
export const DELETE = handleApiRequest;
export const OPTIONS = handleApiRequest;
