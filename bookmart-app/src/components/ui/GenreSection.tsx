import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Extrapolation,
  FadeInDown,
  FadeOutUp,
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { api } from "@/api/clients";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";

export interface GenreItem {
  id: string;
  label: string;
  screenName: string;
  icon: keyof typeof Ionicons.glyphMap;
  backgroundColor: string;
  borderColor: string;
  iconColor: string;
}

export const CATEGORIES: GenreItem[] = [
  {
    id: "fiction",
    label: "Fiction",
    screenName: "Fiction",
    icon: "planet",
    backgroundColor: "#EFF6FF",
    borderColor: "#DBEAFE",
    iconColor: "#2563EB",
  },
  {
    id: "academic",
    label: "Academic",
    screenName: "Academic",
    icon: "school",
    backgroundColor: "#F0FDF4",
    borderColor: "#DCFCE7",
    iconColor: "#16A34A",
  },
  {
    id: "self-help",
    label: "Self Help",
    screenName: "SelfHelp",
    icon: "leaf",
    backgroundColor: "#ECFDF5",
    borderColor: "#D1FAE5",
    iconColor: "#059669",
  },
  {
    id: "biography",
    label: "Biography",
    screenName: "Biography",
    icon: "finger-print",
    backgroundColor: "#FEF3C7",
    borderColor: "#FDE68A",
    iconColor: "#D97706",
  },
  {
    id: "business",
    label: "Business",
    screenName: "Business",
    icon: "briefcase",
    backgroundColor: "#FDF4FF",
    borderColor: "#FAE8FF",
    iconColor: "#9333EA",
  },
  {
    id: "literature",
    label: "Literature",
    screenName: "Literature",
    icon: "book",
    backgroundColor: "#FFF7ED",
    borderColor: "#FFEDD5",
    iconColor: "#EA580C",
  },
  {
    id: "comics",
    label: "Comics",
    screenName: "Comics",
    icon: "color-palette",
    backgroundColor: "#FFF1F2",
    borderColor: "#FFE4E6",
    iconColor: "#E11D48",
  },
  {
    id: "others",
    label: "Others",
    screenName: "Others",
    icon: "grid",
    backgroundColor: "#F8FAFC",
    borderColor: "#E2E8F0",
    iconColor: "#475569",
  },
];

// ── Layout ────────────────────────────────────────────────────────────────────
// Every number is computed once here, outside worklets (worklets cannot call rem()).

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const N = CATEGORIES.length;

const CARD_W = rem(4.6); // side book width (~74 pt)
const CARD_H = Math.round(CARD_W * 1.5); // book ratio 2:3
const GAP = rem(1.05); // space between books
const ITEM_W = CARD_W + GAP; // one snap step
const CENTER_SCALE = 1.24; // the selected book is bigger
const FAR_SCALE = 0.9; // books two steps away shrink a little
const FRAME_PAD = rem(0.3); // gap between the book and the teal frame
const SIDE_PAD = (SCREEN_WIDTH - ITEM_W) / 2; // lets item 0 sit in the exact centre
const ROW_H = Math.ceil(CARD_H * CENTER_SCALE + FRAME_PAD * 2 * CENTER_SCALE + rem(1));

/**
 * Infinite loop: the list is repeated SETS times and we always settle back into
 * the middle copy after a scroll ends. The copies are identical, so the jump is
 * invisible, and there are enough copies on each side that even a hard fling
 * cannot reach an edge before the scroll stops.
 */
const SETS = 7;
const MIDDLE = Math.floor(SETS / 2) * N; // first index of the middle copy
const LOOP = Array.from({ length: SETS * N }, (_, i) => ({
  item: CATEGORIES[i % N],
  key: `${CATEGORIES[i % N].id}-${i}`,
}));
const offsetOf = (index: number) => index * ITEM_W;
const wrap = (i: number) => ((i % N) + N) % N;

// ── Cover data ────────────────────────────────────────────────────────────────

const olCover = (isbn: string) => `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`;
/** A recognisable book for each category, used until that category has covers of its own. */
const DEFAULT_COVERS: Record<string, string> = {
  fiction: olCover("9780062315007"), // The Alchemist
  academic: olCover("9780262033848"), // Introduction to Algorithms
  "self-help": olCover("9780735211292"), // Atomic Habits
  biography: olCover("9788173711466"), // Wings of Fire
  business: olCover("9781612680194"), // Rich Dad Poor Dad
  literature: olCover("9780141439518"), // Pride and Prejudice
  comics: olCover("9781401245252"), // Watchmen
  others: olCover("9780062316097"), // Sapiens
};

type GenreCover = { slug: string; cover_url: string | null; total_books_count: number };

/** slug -> cover image of that category's most listed book. */
function useCategoryCovers() {
  const { data } = useQuery({
    queryKey: ["genre-covers"],
    queryFn: async () => (await api.get("/api/v1/book/genres/", { params: { page_size: 50 } })).data,
    staleTime: 10 * 60 * 1000,
  });
  return useMemo(() => {
    const rows: GenreCover[] = Array.isArray(data) ? data : (data?.results ?? []);
    return new Map(rows.filter((g) => g.cover_url).map((g) => [g.slug, g.cover_url as string]));
  }, [data]);
}

// ── One book in the row ───────────────────────────────────────────────────────

const BookCard = memo(function BookCard({
  item,
  index,
  cover,
  scrollX,
  onPress,
}: {
  item: GenreItem;
  index: number;
  cover?: string;
  scrollX: SharedValue<number>;
  onPress: (index: number) => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [cover]); // a new cover gets a fresh try
  const center = offsetOf(index);

  const cardStyle = useAnimatedStyle(() => {
    const d = Math.abs(scrollX.value - center) / ITEM_W; // 0 = centred, 1 = neighbour
    return {
      transform: [{ scale: interpolate(d, [0, 1, 2], [CENTER_SCALE, 1, FAR_SCALE], Extrapolation.CLAMP) }],
      opacity: interpolate(d, [0, 1, 3], [1, 0.95, 0.7], Extrapolation.CLAMP),
      zIndex: d < 0.5 ? 2 : 1,
    };
  });
  const frameStyle = useAnimatedStyle(() => {
    const d = Math.abs(scrollX.value - center) / ITEM_W;
    return { opacity: interpolate(d, [0, 0.6], [1, 0], Extrapolation.CLAMP) };
  });

  const showImage = !!cover && !failed;
  return (
    <Pressable
      onPress={() => onPress(index)}
      style={styles.slot}
      accessibilityRole="button"
      accessibilityLabel={`${item.label} books`}
    >
      <Animated.View style={[styles.cardWrap, cardStyle]}>
        <Animated.View pointerEvents="none" style={[styles.frame, frameStyle]} />
        <View style={styles.shadow}>
          <View style={styles.card}>
            {showImage ? (
              <Image
                source={{ uri: cover }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={200}
                cachePolicy="memory-disk"
                onError={() => setFailed(true)}
              />
            ) : (
              // Designed fallback "cover" when a category has no book image yet
              <LinearGradient
                colors={[item.iconColor, `${item.iconColor}B3`]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[StyleSheet.absoluteFill, styles.fallback]}
              >
                <View style={styles.spine} />
                <Ionicons name={item.icon} size={rem(1.5)} color="#fff" />
                <Text numberOfLines={2} style={styles.fallbackText}>
                  {item.label}
                </Text>
              </LinearGradient>
            )}
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
});

// ── Section ───────────────────────────────────────────────────────────────────

type GenreSectionProps = {
  /** Open a category somewhere else (the store) instead of the marketplace category screen. */
  onOpen?: (item: GenreItem) => void;
  /** Cover images by category id; defaults to the marketplace's covers. */
  covers?: Map<string, string>;
};

const GenreSection = memo(({ onOpen, covers: coversProp }: GenreSectionProps = {}) => {
  const marketCovers = useCategoryCovers();
  // Every card shows a real book: the caller's covers (store books) first, then the covers of
  // books listed in that category, then a well-known book of that kind.
  const coverFor = useCallback(
    (id: string) => coversProp?.get(id) ?? marketCovers.get(id) ?? DEFAULT_COVERS[id],
    [coversProp, marketCovers]
  );
  const listRef = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(offsetOf(MIDDLE));
  const [active, setActive] = useState(0); // index into CATEGORIES
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastIndex = useRef(MIDDLE);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollX.value = e.contentOffset.x;
    },
  });

  // Update the label (and give a light tick) whenever a new book reaches the centre
  const onCentreChange = useCallback((loopIndex: number) => {
    const changed = wrap(loopIndex) !== wrap(lastIndex.current); // false for the silent loop jump
    lastIndex.current = loopIndex;
    if (!changed) return;
    setActive(wrap(loopIndex));
    Haptics.selectionAsync().catch(() => {});
  }, []);
  useAnimatedReaction(
    () => Math.round(scrollX.value / ITEM_W),
    (now, before) => {
      if (before !== null && now !== before) runOnJS(onCentreChange)(now);
    }
  );

  /** After any scroll stops, jump to the same book in the middle copy. */
  const recentre = useCallback(
    (x: number) => {
      const index = Math.round(x / ITEM_W);
      const target = MIDDLE + wrap(index);
      if (target !== index) {
        lastIndex.current = target;
        listRef.current?.scrollTo({ x: offsetOf(target), animated: false });
      }
    },
    [listRef]
  );
  const clearSettle = useCallback(() => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
  }, []);
  useEffect(() => clearSettle, [clearSettle]);

  // Start on the first category, in the middle copy
  useEffect(() => {
    const t = setTimeout(() => listRef.current?.scrollTo({ x: offsetOf(MIDDLE), animated: false }), 0);
    return () => clearTimeout(t);
  }, [listRef]);

  // Tapping the centred book opens it; tapping a side book brings it to the centre first
  const onPress = useCallback(
    (index: number) => {
      if (index === lastIndex.current) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        const item = CATEGORIES[wrap(index)];
        if (onOpen) onOpen(item);
        else router.push(`/(screens)/${item.screenName}` as any);
      } else {
        listRef.current?.scrollTo({ x: offsetOf(index), animated: true });
        // A programmatic scroll may not fire onMomentumScrollEnd (iOS), so settle the loop here too
        clearSettle();
        settleTimer.current = setTimeout(() => recentre(offsetOf(index)), 450);
      }
    },
    [listRef, recentre, clearSettle, onOpen]
  );

  const current = CATEGORIES[active];
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Categories</Text>

      <View style={styles.labelRow}>
        <Animated.Text
          key={current.id}
          entering={FadeInDown.duration(220)}
          exiting={FadeOutUp.duration(160)}
          numberOfLines={1}
          style={styles.label}
        >
          {current.label}
        </Animated.Text>
      </View>

      <Animated.ScrollView
        ref={listRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: offsetOf(MIDDLE), y: 0 }}
        contentContainerStyle={styles.row}
        snapToInterval={ITEM_W}
        decelerationRate="fast"
        disableIntervalMomentum={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={clearSettle}
        onMomentumScrollBegin={clearSettle}
        onMomentumScrollEnd={(e) => recentre(e.nativeEvent.contentOffset.x)}
        onScrollEndDrag={(e) => {
          // A slow drag can end without momentum: settle shortly after if nothing else moves
          const x = e.nativeEvent.contentOffset.x;
          clearSettle();
          settleTimer.current = setTimeout(() => recentre(x), 300);
        }}
      >
        {LOOP.map(({ item, key }, index) => (
          <BookCard key={key} item={item} index={index} cover={coverFor(item.id)} scrollX={scrollX} onPress={onPress} />
        ))}
      </Animated.ScrollView>
    </View>
  );
});

export default GenreSection;

const styles = StyleSheet.create({
  container: {
    marginTop: rem(0.625),
    marginBottom: rem(0.9375),
  },
  title: {
    paddingHorizontal: SPACING.lg,
    fontSize: rem(0.9375),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.text,
  },
  labelRow: {
    height: rem(1.5),
    marginTop: rem(0.35),
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: rem(0.8),
    fontFamily: FONTS.manrope.bold,
    color: COLORS.text,
    maxWidth: SCREEN_WIDTH * 0.6,
    textAlign: "center",
  },
  row: {
    paddingHorizontal: SIDE_PAD,
    height: ROW_H,
    alignItems: "center",
  },
  slot: {
    width: ITEM_W,
    height: ROW_H,
    alignItems: "center",
    justifyContent: "center",
  },
  cardWrap: {
    width: CARD_W,
    height: CARD_H,
  },
  frame: {
    position: "absolute",
    top: -FRAME_PAD,
    bottom: -FRAME_PAD,
    left: -FRAME_PAD,
    right: -FRAME_PAD,
    borderRadius: rem(0.6),
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: "#fff",
  },
  shadow: {
    flex: 1,
    borderRadius: rem(0.4),
    backgroundColor: "#EEF2F2",
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 4,
  },
  card: {
    flex: 1,
    borderRadius: rem(0.4),
    overflow: "hidden",
  },
  fallback: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: rem(0.4),
    gap: rem(0.35),
  },
  spine: {
    position: "absolute",
    left: rem(0.3),
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: "rgba(255,255,255,0.35)",
  },
  fallbackText: {
    color: "#fff",
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.62),
    textAlign: "center",
  },
});
