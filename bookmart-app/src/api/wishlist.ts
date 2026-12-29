import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Alert } from "react-native";

import { api } from "./clients";
import { getAccessToken } from "./session";

/**
 * Likes (the wishlist), shared by every screen.
 *
 * Before, six screens each had their own copy of this query under the same cache key but
 * stored different shapes, so whichever loaded last broke the others (hearts flipping, an
 * empty Favourites list). Now there is one query, one shape and one way to like/unlike:
 *
 * - The heart changes instantly (optimistic update); the request runs in the background and
 *   the change is undone only if it fails.
 * - Taps on the same book are queued, so fast like → unlike → like always ends in the state
 *   the user saw last, and the server is refreshed once the queue is idle.
 * - A refresh that arrives while a tap is still saving keeps the tapped state (no flicker).
 */

export const WISHLIST_KEY = ["wishlist"] as const;

export interface WishlistEntry {
  id: number;
  /** Full listing from the server; only `{ id }` for a like that is still being saved. */
  listing: { id: number; [key: string]: any };
  created_at?: string;
}

const listingIdOf = (entry: any): string => String(entry?.listing?.id ?? entry?.listing ?? "");

/** Every like of the signed-in user (all pages), with taps that are still saving applied. */
async function fetchWishlist(): Promise<WishlistEntry[]> {
  return withPending(await fetchWishlistRaw());
}

async function fetchWishlistRaw(): Promise<WishlistEntry[]> {
  if (!(await getAccessToken())) return [];
  const all: WishlistEntry[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data } = await api.get("/api/v1/marketplace/wishlist/", { params: { page, page_size: 100 } });
    const rows: any[] = Array.isArray(data) ? data : (data?.results ?? []);
    for (const r of rows) all.push({ ...r, listing: typeof r.listing === "object" ? r.listing : { id: r.listing } });
    if (Array.isArray(data) || !data?.next) break;
  }
  return all;
}

export function useWishlist() {
  const query = useQuery({ queryKey: WISHLIST_KEY, queryFn: fetchWishlist, staleTime: 30_000 });
  const byListing = useMemo(() => {
    const map = new Map<string, WishlistEntry>();
    for (const e of query.data ?? []) map.set(listingIdOf(e), e);
    return map;
  }, [query.data]);
  const isLiked = useCallback((listingId: string | number) => byListing.has(String(listingId)), [byListing]);
  return { ...query, entries: query.data ?? [], byListing, isLiked };
}

// ── Like / unlike ────────────────────────────────────────

const queues = new Map<string, Promise<unknown>>();
/** What the user last tapped for each book whose save is still running. */
const pending = new Map<string, boolean>();
let tempId = -1;

function applyLike(list: WishlistEntry[], listingId: string, liked: boolean, entryId?: number) {
  const rest = list.filter((e) => listingIdOf(e) !== listingId);
  if (!liked) return rest;
  const current = list.find((e) => listingIdOf(e) === listingId);
  const entry: WishlistEntry = current
    ? { ...current, id: entryId ?? current.id }
    : { id: entryId ?? lastIds.get(listingId) ?? tempId--, listing: { id: Number(listingId) } };
  return [entry, ...rest];
}

/** A refresh that lands while a tap is still saving keeps what the user tapped. */
function withPending(list: WishlistEntry[]) {
  let out = list;
  for (const [listingId, liked] of pending) out = applyLike(out, listingId, liked);
  return out;
}

function setLiked(qc: QueryClient, listingId: string, liked: boolean, entryId?: number) {
  qc.setQueryData<WishlistEntry[]>(WISHLIST_KEY, (old = []) => applyLike(old, listingId, liked, entryId));
}

/** Ask the server for this like's id (needed to delete a like made on another device). */
async function findEntryId(listingId: string): Promise<number | null> {
  const rows = await fetchWishlistRaw();
  return rows.find((e) => listingIdOf(e) === listingId)?.id ?? null;
}

async function save(qc: QueryClient, listingId: string, like: boolean) {
  if (like) {
    const { data } = await api.post("/api/v1/marketplace/wishlist/", { listing: Number(listingId) });
    if (data?.id) {
      lastIds.set(listingId, data.id);
      if (pending.get(listingId) !== false) setLiked(qc, listingId, true, data.id); // real id for the temp one
    }
  } else {
    const id = lastIds.get(listingId) ?? (await findEntryId(listingId));
    if (id) {
      await api.delete(`/api/v1/marketplace/wishlist/${id}/`).catch((e) => {
        if (e?.response?.status !== 404) throw e; // already gone: that's the goal
      });
    }
    lastIds.delete(listingId);
  }
}

/** Is this book liked right now (read from the shared store at tap time, never a stale render)? */
export function isLikedNow(qc: QueryClient, listingId: string | number) {
  return !!qc.getQueryData<WishlistEntry[]>(WISHLIST_KEY)?.some((e) => listingIdOf(e) === String(listingId));
}

export function useToggleLike() {
  const qc = useQueryClient();
  return useCallback(
    (rawId: string | number, like: boolean) => {
      const listingId = String(rawId);
      // Remember the like's server id before it leaves the cache (needed to unlike it)
      const entry = qc.getQueryData<WishlistEntry[]>(WISHLIST_KEY)?.find((e) => listingIdOf(e) === listingId);
      if (entry && entry.id > 0) lastIds.set(listingId, entry.id);

      // Instant: every heart for this book changes now, in this same tap
      pending.set(listingId, like);
      setLiked(qc, listingId, like);

      // Save in the background; taps on the same book run one after another
      const previous = queues.get(listingId) ?? Promise.resolve();
      const next = previous.catch(() => {}).then(() => save(qc, listingId, like));
      queues.set(listingId, next);
      next
        .catch((error: any) => {
          if (pending.get(listingId) !== like || queues.get(listingId) !== next) return; // a newer tap decides
          pending.delete(listingId);
          setLiked(qc, listingId, !like); // undo what the user saw
          if (error?.name !== "SessionExpiredError") {
            Alert.alert("Couldn't update", like ? "The book wasn't saved. Please try again." : "Please try again.");
          }
        })
        .finally(() => {
          if (queues.get(listingId) !== next) return;
          queues.delete(listingId);
          pending.delete(listingId);
          // All taps saved: refresh likes and every list that shows like counts
          qc.invalidateQueries({ queryKey: WISHLIST_KEY });
          qc.invalidateQueries({ predicate: (q) => SHOWS_LIKE_COUNTS.has(String(q.queryKey[0])) });
        });
    },
    [qc]
  );
}

/** Last known server id of each like, so an unlike right after a like can still delete it. */
const lastIds = new Map<string, number>();

/** Queries whose screens show like counts; refreshed after a like changes. */
const SHOWS_LIKE_COUNTS = new Set([
  "my-listings",
  "my-active-listings",
  "listing",
  "all-listings",
  "allListings",
  "marketplace-listings",
  "seller-listings",
  "genre-listings",
  "author-listings",
  "map-nearby",
  "list-nearby",
  "search-results",
  "recommendations",
  "public-profile",
]);
