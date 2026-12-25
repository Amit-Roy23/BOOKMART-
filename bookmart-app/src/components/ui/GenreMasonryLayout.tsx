import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/clients";

import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";
import { Ionicons } from "@expo/vector-icons";
import { router, useNavigation } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import React, { memo, useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import HeartBurst from "./HeartBrust";
import { BookCardSkeleton } from "@/components/skeleton/SkeletonLoader";

const COLUMN_GAP = 16;
const PADDING_HORIZONTAL = SPACING.lg;

interface GenreMasonryLayoutProps {
  genreTitle: string;
}

const MasonryBookCard = memo(({ book, navigation }: { book: any; navigation: any }) => {
  const queryClient = useQueryClient();
  const [showBurst, setShowBurst] = useState(false);

  const { data: wishlistData } = useQuery({
    queryKey: ["wishlist"],
    queryFn: async () => {
      try {
        const response = await api.get("/api/v1/marketplace/wishlist/");
        const data = response.data;
        if (Array.isArray(data)) return data;
        if (Array.isArray(data?.results)) return data.results;
        return [];
      } catch {
        return [];
      }
    },
  });

  const wishlistEntry = useMemo(() => {
    if (!Array.isArray(wishlistData)) return null;
    return wishlistData.find((w: any) => {
      const listingId = w?.listing?.id ?? w?.listing;
      return String(listingId) === String(book?.id);
    });
  }, [wishlistData, book?.id]);

  const isLiked = !!wishlistEntry;

  const toggleWishlistMutation = useMutation({
    mutationFn: async () => {
      if (isLiked && wishlistEntry?.id) {
        await api.delete(`/api/v1/marketplace/wishlist/${wishlistEntry.id}/`);
      } else {
        await api.post("/api/v1/marketplace/wishlist/", { listing: book.id });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["wishlist"] });
    },
  });

  const toggleLike = useCallback(() => {
    if (!isLiked) {
      setShowBurst(true);
      setTimeout(() => setShowBurst(false), 600);
    }
    toggleWishlistMutation.mutate();
  }, [isLiked, toggleWishlistMutation]);

  return (
    <TouchableOpacity
      style={styles.cardContainer}
      onPress={() =>
        router.push({
          pathname: "/(screens)/BookDetails",
          params: { listingId: book.id, categoryTitle: book.genre || "Genre" },
        })
      }
      activeOpacity={0.9}
    >
      <View style={styles.cardInner}>
        <Image source={{ uri: book.imageUri }} style={styles.bookCover} contentFit="cover" cachePolicy="memory-disk" />
        <Text style={styles.bookTitle} numberOfLines={1}>
          {book.title}
        </Text>
        <Text style={styles.bookAuthor} numberOfLines={1}>
          {book.author}
        </Text>

        <View style={styles.cardFooter}>
          <Text style={styles.priceText}>₹{book.price}</Text>

          <View style={styles.heartContainer}>
            <TouchableOpacity onPress={toggleLike} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons
                name={isLiked ? "heart" : "heart-outline"}
                size={rem(0.9375)}
                color={isLiked ? COLORS.primary : COLORS.textMuted}
              />
            </TouchableOpacity>
            {showBurst && <HeartBurst />}
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
});

/**
 * Each screen title maps to one of the server's category slugs. Sub-categories
 * (Engineering, Romance, ...) show their parent category's books.
 */
const CATEGORY: Record<string, { slug: string; tagline: string }> = {
  fiction: { slug: "fiction", tagline: "Stories that take you anywhere" },
  academic: { slug: "academic", tagline: "Textbooks and exam prep" },
  "self help": { slug: "self-help", tagline: "Grow a little every day" },
  biography: { slug: "biography", tagline: "Real lives, real stories" },
  business: { slug: "business", tagline: "Money, work and big ideas" },
  literature: { slug: "literature", tagline: "Classics and poetry" },
  comics: { slug: "comics", tagline: "Comics, manga and graphic novels" },
  others: { slug: "others", tagline: "Everything else worth reading" },
  "science fiction": { slug: "fiction", tagline: "The art of the possible" },
  romance: { slug: "fiction", tagline: "Love stories to get lost in" },
  engineering: { slug: "academic", tagline: "Build, design and solve" },
  medical: { slug: "academic", tagline: "For future doctors and healers" },
  law: { slug: "academic", tagline: "Cases, acts and legal studies" },
  "competitive exams": { slug: "academic", tagline: "Crack the exam with the right books" },
};
const categoryFor = (title: string) =>
  CATEGORY[title.toLowerCase().trim()] ?? {
    slug: title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, ""),
    tagline: "Books from readers near you",
  };

const PAGE_SIZE = 20;
const FALLBACK_COVER = "https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=300&h=440&fit=crop";

/** Turns a marketplace listing into what a card shows. Only real listings, so prices are real. */
const listingToCard = (item: any, genreTitle: string) => {
  const images: any[] = item.listing_images ?? [];
  const front = images.find((img) => String(img.label || "").toUpperCase() === "FRONT_COVER");
  const price = parseFloat(item.price);
  return {
    id: String(item.id),
    title: item.book?.title || "Untitled Book",
    author: item.book?.authors?.map((a: any) => (typeof a === "string" ? a : a.name)).join(", ") || "Unknown Author",
    price: Number.isFinite(price) ? Math.round(price) : 0,
    imageUri: front?.image_url || images[0]?.image_url || item.book?.cover_url || FALLBACK_COVER,
    genre: genreTitle,
  };
};

/** The top-left cell of the grid: category name, tagline and how many books are for sale. */
const GenreHeader = memo(({ title, tagline, count }: { title: string; tagline: string; count?: number }) => (
  <View style={styles.headerContainer}>
    <Text style={styles.headerTitle}>{title}</Text>
    <Text style={styles.headerSubtitle}>{tagline}</Text>
    {count !== undefined && (
      <View style={styles.countChip}>
        <Ionicons name="book-outline" size={rem(0.75)} color={COLORS.primary} />
        <Text style={styles.countText}>
          {count} {count === 1 ? "book" : "books"}
        </Text>
      </View>
    )}
  </View>
));

const GenreMasonryLayout = memo(({ genreTitle }: GenreMasonryLayoutProps) => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { slug, tagline } = categoryFor(genreTitle);

  // Books for sale in this category, newest first, 20 at a time
  const { data, isLoading, isError, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ["genre-listings", slug],
      initialPageParam: 1,
      queryFn: async ({ pageParam }) =>
        (
          await api.get("/api/v1/marketplace/listings/", {
            params: { genre: slug, status: "AVAILABLE", page: pageParam, page_size: PAGE_SIZE },
          })
        ).data,
      getNextPageParam: (last: any, pages) => (last?.next ? pages.length + 1 : undefined),
    });

  const genreBooks = useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages ?? [])
      .flatMap((page: any) => page?.results ?? [])
      .map((item: any) => listingToCard(item, genreTitle))
      .filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true))); // no duplicates across pages
  }, [data, genreTitle]);
  const total: number | undefined = data?.pages?.[0]?.count;

  const renderBookCard = ({ item }: { item: any }) => <MasonryBookCard book={item} navigation={navigation} />;

  // The header always takes the first cell, so the top-left is never empty
  const processedData = useMemo(
    () => [{ type: "header" as const }, ...genreBooks.map((book: any) => ({ type: "book" as const, book }))],
    [genreBooks]
  );

  const renderItem = ({ item }: { item: any }) => {
    const wrapperStyle = {
      paddingHorizontal: COLUMN_GAP / 2,
      paddingBottom: COLUMN_GAP,
    };

    switch (item.type) {
      case "header":
        return (
          <View style={wrapperStyle}>
            <GenreHeader title={genreTitle} tagline={tagline} count={total} />
          </View>
        );
      case "book":
        return <View style={wrapperStyle}>{renderBookCard({ item: item.book })}</View>;
      default:
        return null;
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />
      <View style={styles.appBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Ionicons name="arrow-back" size={24} color={COLORS.text} />
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={{ paddingHorizontal: SPACING.lg }}>
          <FlatList
            data={Array.from({ length: 4 })}
            keyExtractor={(_: any, index: number) => String(index)}
            renderItem={() => <BookCardSkeleton />}
            numColumns={2}
            columnWrapperStyle={{ justifyContent: "space-between", marginBottom: COLUMN_GAP }}
            showsVerticalScrollIndicator={false}
          />
        </View>
      ) : (
        <FlashList
          data={processedData}
          renderItem={renderItem}
          numColumns={2}
          getItemType={(item: any) => item.type}
          contentContainerStyle={{
            paddingHorizontal: PADDING_HORIZONTAL - COLUMN_GAP / 2,
            paddingBottom: insets.bottom + SPACING.xl,
          }}
          onRefresh={() => refetch()}
          refreshing={isRefetching && !isFetchingNextPage}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) fetchNextPage();
          }}
          onEndReachedThreshold={0.6}
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginVertical: SPACING.lg }} />
            ) : genreBooks.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons
                  name={isError ? "cloud-offline-outline" : "book-outline"}
                  size={rem(2)}
                  color={COLORS.textMuted}
                />
                <Text style={styles.emptyText}>
                  {isError
                    ? "Couldn't load books. Pull down to try again."
                    : "No books for sale here yet. Check back soon!"}
                </Text>
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
});

export default GenreMasonryLayout;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  appBar: {
    height: rem(3.5),
    justifyContent: "center",
    paddingHorizontal: PADDING_HORIZONTAL,
  },
  headerContainer: {
    width: "100%",
    paddingTop: rem(0.25),
    paddingRight: rem(0.25),
  },
  headerTitle: {
    fontSize: rem(1.75),
    lineHeight: rem(2.1),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.text,
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontSize: rem(0.8125),
    lineHeight: rem(1.15),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.text,
    marginTop: rem(0.4),
  },
  countChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    marginTop: rem(0.75),
    paddingHorizontal: rem(0.6),
    paddingVertical: rem(0.25),
    borderRadius: 999,
    backgroundColor: `${COLORS.primary}14`,
  },
  countText: {
    fontSize: rem(0.7),
    fontFamily: FONTS.manrope.bold,
    color: COLORS.primary,
  },
  emptyBox: {
    alignItems: "center",
    gap: rem(0.5),
    paddingVertical: rem(3),
    paddingHorizontal: SPACING.lg,
  },
  emptyText: {
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
    textAlign: "center",
  },
  cardContainer: {
    width: "100%",
    backgroundColor: COLORS.white,
    borderRadius: rem(1.0),
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 3,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    overflow: "hidden",
  },
  cardInner: {
    padding: rem(0.625),
  },
  bookCover: {
    width: "100%",
    height: rem(12.0),
    borderRadius: rem(0.625),
    backgroundColor: COLORS.background,
  },
  bookTitle: {
    fontSize: rem(0.875),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.text,
    marginTop: rem(0.625),
  },
  bookAuthor: {
    fontSize: rem(0.75),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: rem(0.625),
  },
  priceText: {
    fontSize: rem(0.9375),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.primary,
  },
  heartContainer: {
    width: rem(1.75),
    height: rem(1.75),
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
});
