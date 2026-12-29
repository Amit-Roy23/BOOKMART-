import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { isLikedNow, useToggleLike, useWishlist } from "@/api/wishlist";

/**
 * Like state for one book listing, shared with every other screen.
 * `toggle` turns the heart green (or back) immediately; saving happens in the background.
 */
export function useLike(listingId: string | number | undefined | null) {
  const { isLiked } = useWishlist();
  const setLike = useToggleLike();
  const qc = useQueryClient();
  const liked = listingId != null && listingId !== "" ? isLiked(listingId) : false;
  const [burst, setBurst] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const toggle = useCallback(() => {
    if (listingId == null || listingId === "") return;
    // Decide from the shared store, not this render: a fast tap on another heart for the
    // same book may not have re-rendered this one yet
    const likeNow = !isLikedNow(qc, listingId);
    if (likeNow) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setBurst(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setBurst(false), 600);
    } else {
      Haptics.selectionAsync().catch(() => {});
    }
    setLike(listingId, likeNow);
  }, [listingId, qc, setLike]);

  return { liked, toggle, burst };
}
