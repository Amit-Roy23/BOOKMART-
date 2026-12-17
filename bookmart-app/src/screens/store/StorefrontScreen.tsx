import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import React from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi } from "@/api/seller";
import { EmptyState, ErrorView, LoadingView, ProductCard } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDate } from "@/utils/format";
import { rem } from "@/utils/responsive";

export default function StorefrontScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { width } = useWindowDimensions();
  const cardWidth = (width - SPACING.md * 2 - SPACING.md) / 2;
  const q = useInfiniteQuery({
    queryKey: SELLER_KEYS.storefront(slug),
    queryFn: ({ pageParam }) => sellerApi.storefront(slug, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.products.next ? pages.length + 1 : undefined),
    enabled: !!slug,
  });

  if (q.isLoading) return <LoadingView />;
  const first = q.data?.pages[0];
  if (q.isError || !first)
    return (
      <SafeAreaView style={st.screen}>
        <Header title="Store" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const seller = first.seller;
  const products = q.data!.pages.flatMap((p) => p.products.results);

  return (
    <SafeAreaView edges={["top"]} style={st.screen}>
      <Header title={seller.name} backButton />
      <FlatList
        data={products}
        numColumns={2}
        keyExtractor={(p) => String(p.id)}
        columnWrapperStyle={{ gap: SPACING.md }}
        contentContainerStyle={{ padding: SPACING.md, gap: SPACING.md }}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={st.hero}>
            <View style={st.avatar}>
              <Text style={st.avatarText}>{seller.name.slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={st.name}>{seller.name}</Text>
              {seller.trusted && <Ionicons name="shield-checkmark" size={18} color={COLORS.primary} />}
            </View>
            {!!seller.description && <Text style={st.desc}>{seller.description}</Text>}
            <View style={st.stats}>
              <Stat value={String(seller.active_listings)} label="Books" />
              <Stat value={String(seller.books_sold)} label="Sold" />
              <Stat value={seller.city || "India"} label="Ships from" />
            </View>
            <Text style={st.since}>Selling on Bookmart since {formatDate(seller.joined_at)}</Text>
          </View>
        }
        renderItem={({ item }) => <ProductCard product={item} width={cardWidth} />}
        ListEmptyComponent={<EmptyState icon="library-outline" title="No books right now" message="Check back soon." />}
        ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} /> : undefined}
      />
    </SafeAreaView>
  );
}

const Stat = ({ value, label }: { value: string; label: string }) => (
  <View style={{ flex: 1, alignItems: "center" }}>
    <Text style={st.statValue} numberOfLines={1}>
      {value}
    </Text>
    <Text style={st.statLabel}>{label}</Text>
  </View>
);

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  hero: { backgroundColor: COLORS.white, borderRadius: 18, padding: 18, alignItems: "center", gap: 6 },
  avatar: {
    width: rem(4),
    height: rem(4),
    borderRadius: rem(2),
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontFamily: FONTS.montserrat.extraBold, fontSize: rem(1.6), color: COLORS.primary },
  name: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.black },
  desc: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.82), color: COLORS.text, textAlign: "center" },
  stats: { flexDirection: "row", alignSelf: "stretch", marginTop: 8 },
  statValue: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
  statLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.7), color: COLORS.textMuted },
  since: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.72), color: COLORS.textMuted, marginTop: 4 },
});
