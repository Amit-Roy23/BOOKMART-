import { api } from "@/api/clients";
import { authorInitials, mapAuthor } from "@/api/authors";
import { BookCardSkeleton } from "@/components/skeleton/SkeletonLoader";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";
import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import React, { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StarRatingDisplay } from "react-native-star-rating-widget";

const { width } = Dimensions.get("window");
const PAD = SPACING.lg;
const GAP = SPACING.md;
const CARD_W = (width - PAD * 2 - GAP) / 2;
const PHOTO = rem(6.5);
const PAGE_SIZE = 20;
const FALLBACK_COVER = "https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=300&h=440&fit=crop";

type BookCard = { id: string; title: string; price: number; imageUri: string; condition: string };

function listingToCard(item: any): BookCard {
  const images: any[] = item.listing_images ?? [];
  const front = images.find((img) => String(img.label || "").toUpperCase() === "FRONT_COVER");
  return {
    id: String(item.id),
    title: item.book?.title || "Untitled",
    price: Math.round(parseFloat(item.price) || 0),
    imageUri: front?.image_url || images[0]?.image_url || item.book?.cover_url || FALLBACK_COVER,
    condition: item.condition || "",
  };
}

const BookTile = memo(function BookTile({ book }: { book: BookCard }) {
  return (
    <TouchableOpacity
      style={styles.bookCard}
      activeOpacity={0.85}
      onPress={() =>
        router.push({ pathname: "/(screens)/BookDetails", params: { listingId: book.id, categoryTitle: "Author" } })
      }
    >
      <Image
        source={{ uri: book.imageUri }}
        style={styles.bookCover}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
      />
      <Text style={styles.bookTitle} numberOfLines={1}>
        {book.title}
      </Text>
      <View style={styles.priceRow}>
        <View style={styles.currencyBadge}>
          <Text style={styles.currencySymbol}>₹</Text>
        </View>
        <Text style={styles.bookPrice}>{book.price}</Text>
      </View>
    </TouchableOpacity>
  );
});

const AuthorDetailsScreen = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const params = useLocalSearchParams<{ id?: string; author?: string }>();

  // The previous screen may pass the list data so the profile shows instantly
  const preview = useMemo(() => {
    try {
      return params.author ? mapAuthor(JSON.parse(params.author)) : null;
    } catch {
      return null;
    }
  }, [params.author]);
  const authorId = params.id || preview?.id;

  // Full profile (the server looks up the photo/bio if it hasn't yet)
  const { data: fresh, isError: profileError } = useQuery({
    queryKey: ["author", authorId],
    enabled: !!authorId,
    queryFn: async () => mapAuthor((await api.get(`/api/v1/book/authors/${authorId}/`)).data),
  });
  const author = fresh ?? preview;

  // This author's books for sale, newest first
  const {
    data: booksData,
    isLoading: booksLoading,
    isError: booksError,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["author-listings", authorId],
    enabled: !!authorId,
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (
        await api.get("/api/v1/marketplace/listings/", {
          params: { author: authorId, status: "AVAILABLE", page: pageParam, page_size: PAGE_SIZE },
        })
      ).data,
    getNextPageParam: (last: any, pages) => (last?.next ? pages.length + 1 : undefined),
  });
  const books = useMemo(() => {
    const seen = new Set<string>();
    return (booksData?.pages ?? [])
      .flatMap((p: any) => p?.results ?? [])
      .map(listingToCard)
      .filter((b: BookCard) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
  }, [booksData]);

  const [bioOpen, setBioOpen] = useState(false);
  const [bioLines, setBioLines] = useState(0);
  const [photoFailed, setPhotoFailed] = useState(false);

  const renderBook = useCallback(({ item }: { item: BookCard }) => <BookTile book={item} />, []);

  if (!author) {
    return (
      <View style={[styles.container, styles.center]}>
        {authorId && !profileError ? (
          <ActivityIndicator color={COLORS.primary} />
        ) : (
          <>
            <Text style={styles.errorText}>Author not found.</Text>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ marginTop: 20 }}>
              <Text style={styles.link}>Go back</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    );
  }

  const header = (
    <View>
      <View style={styles.profile}>
        {author.imageUri && !photoFailed ? (
          <Image
            source={{ uri: author.imageUri }}
            style={styles.photo}
            contentFit="cover"
            contentPosition="top"
            cachePolicy="memory-disk"
            transition={250}
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          <View style={[styles.photo, styles.initials]}>
            <Text style={styles.initialsText}>{authorInitials(author.name)}</Text>
          </View>
        )}
        <Text style={styles.designation}>{author.designations.join(" · ")}</Text>
        <Text style={styles.name}>{author.name}</Text>

        {author.rating !== null ? (
          <View style={styles.ratingRow}>
            <StarRatingDisplay
              rating={author.rating}
              starSize={24}
              color={COLORS.yellow}
              emptyColor={COLORS.black}
              starStyle={{ marginHorizontal: 1 }}
            />
            <Text style={styles.ratingText}>({author.rating.toFixed(1)})</Text>
          </View>
        ) : (
          <Text style={styles.noRating}>No ratings yet</Text>
        )}
        {author.reviewCount > 0 && (
          <Text style={styles.reviewCount}>
            from {author.reviewCount} {author.reviewCount === 1 ? "review" : "reviews"} of their books
          </Text>
        )}
      </View>

      {!!author.bio && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>About</Text>
          <Text
            style={styles.bio}
            numberOfLines={bioOpen ? undefined : 6}
            onTextLayout={(e) => !bioLines && setBioLines(e.nativeEvent.lines.length)}
          >
            {author.bio}
          </Text>
          {bioLines > 6 && (
            <TouchableOpacity onPress={() => setBioOpen((o) => !o)} hitSlop={8}>
              <Text style={styles.link}>{bioOpen ? "Show less" : "Read more"}</Text>
            </TouchableOpacity>
          )}
          {!!author.sourceUrl && (
            <TouchableOpacity onPress={() => Linking.openURL(author.sourceUrl!)} hitSlop={8}>
              <Text style={styles.credit}>
                Source:{" "}
                {author.source === "openlibrary"
                  ? "Open Library"
                  : author.source === "wikidata"
                    ? "Wikidata"
                    : "Wikipedia (CC BY-SA)"}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <Text style={[styles.sectionTitle, { paddingHorizontal: PAD }]}>
        Books{books.length ? ` (${booksData?.pages?.[0]?.count ?? books.length})` : ""}
      </Text>
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12}>
          <Ionicons name="arrow-back" size={26} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={books}
        keyExtractor={(b) => b.id}
        renderItem={renderBook}
        numColumns={2}
        columnWrapperStyle={styles.column}
        ListHeaderComponent={header}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        onEndReached={() => hasNextPage && !isFetchingNextPage && fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          booksLoading ? (
            <View style={[styles.column, { paddingHorizontal: PAD }]}>
              <BookCardSkeleton />
              <BookCardSkeleton />
            </View>
          ) : (
            <Text style={styles.empty}>
              {booksError
                ? "Couldn't load books. Please try again."
                : "No books by this author are for sale right now."}
            </Text>
          )
        }
        ListFooterComponent={
          isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 16 }} /> : undefined
        }
      />
    </View>
  );
};

export default AuthorDetailsScreen;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  center: { justifyContent: "center", alignItems: "center" },
  topBar: { paddingHorizontal: PAD, paddingTop: SPACING.md, paddingBottom: SPACING.sm },
  content: { paddingBottom: SPACING.xl },
  profile: { alignItems: "center", marginBottom: SPACING.xl, paddingHorizontal: PAD },
  photo: {
    width: PHOTO,
    height: PHOTO,
    borderRadius: PHOTO / 2,
    marginBottom: SPACING.sm,
    backgroundColor: COLORS.grayLight,
  },
  initials: { backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  initialsText: { fontSize: rem(2), fontFamily: FONTS.montserrat.bold, color: COLORS.white, letterSpacing: 1 },
  designation: {
    fontSize: rem(0.875),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
    marginBottom: SPACING.sm,
  },
  name: {
    fontSize: rem(1.25),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.black,
    marginBottom: SPACING.sm,
    textAlign: "center",
  },
  ratingRow: { flexDirection: "row", alignItems: "center" },
  ratingText: {
    fontSize: rem(0.875),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.primary,
    marginLeft: SPACING.xs,
  },
  noRating: { fontSize: rem(0.8125), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted },
  reviewCount: { fontSize: rem(0.75), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted, marginTop: 4 },
  section: { paddingHorizontal: PAD, marginBottom: SPACING.xl },
  sectionTitle: {
    fontSize: rem(1.0625),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.black,
    marginBottom: SPACING.md,
  },
  bio: { fontSize: rem(0.875), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted, lineHeight: rem(1.4) },
  link: { color: COLORS.primary, fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8125), marginTop: 6 },
  credit: { color: COLORS.textMuted, fontFamily: FONTS.manrope.medium, fontSize: rem(0.6875), marginTop: 8 },
  column: { gap: GAP, paddingHorizontal: PAD },
  bookCard: { width: CARD_W, marginBottom: SPACING.md },
  bookCover: {
    width: "100%",
    height: CARD_W * 1.25,
    borderRadius: 10,
    marginBottom: SPACING.sm,
    backgroundColor: COLORS.grayLight,
  },
  bookTitle: { fontSize: rem(0.875), fontFamily: FONTS.montserrat.semibold, color: COLORS.black, marginBottom: 4 },
  priceRow: { flexDirection: "row", alignItems: "center" },
  currencyBadge: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  currencySymbol: { fontSize: rem(0.625), fontFamily: FONTS.manrope.bold, color: COLORS.white },
  bookPrice: { fontSize: rem(0.875), fontFamily: FONTS.montserrat.bold, color: COLORS.primary },
  empty: { paddingHorizontal: PAD, fontFamily: FONTS.manrope.medium, color: COLORS.textMuted },
  errorText: { fontSize: rem(1), fontFamily: FONTS.montserrat.medium, color: COLORS.text },
});
