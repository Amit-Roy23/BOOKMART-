import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useState } from "react";
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type StoreProduct } from "@/api/store";
import { ErrorView, LoadingView, ModeSwitch, ProductCard, SectionHeader } from "@/components/store/StoreUI";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

export const openProducts = (
  params: { genre?: string; ordering?: string; search?: string; title?: string; max_price?: string } = {}
) => router.push({ pathname: "/(store-screens)/StoreProducts", params });

const BANNER_STYLE: Record<string, { colors: [string, string]; icon: keyof typeof Ionicons.glyphMap }> = {
  "free-delivery": { colors: [COLORS.primary, "#00A3A3"], icon: "bicycle" },
  deals: { colors: ["#0F766E", "#10B981"], icon: "pricetags" },
  request: { colors: ["#155E75", "#0891B2"], icon: "search" },
};

const Shelf = ({
  title,
  subtitle,
  items,
  onSeeAll,
}: {
  title: string;
  subtitle?: string;
  items: StoreProduct[];
  onSeeAll: () => void;
}) => {
  if (!items.length) return null;
  return (
    <View style={styles.section}>
      <SectionHeader title={title} subtitle={subtitle} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={items}
        keyExtractor={(p) => String(p.id)}
        renderItem={({ item }) => <ProductCard product={item} />}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: SPACING.md, gap: SPACING.sm + 4 }}
      />
    </View>
  );
};

export default function StoreHomeScreen() {
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: STORE_KEYS.home, queryFn: storeApi.home });

  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const onBanner = (action: string) => {
    if (action === "request") router.push("/(store-screens)/RequestBook");
    else if (action === "deals") openProducts({ ordering: "-discount", title: "Top deals" });
    else openProducts({ title: "All books" });
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brand}>Bookmart Store</Text>
          <Text style={styles.tagline}>New books · delivered to your door</Text>
        </View>
        <TouchableOpacity style={styles.iconButton} onPress={() => router.push("/(screens)/Notifications")} hitSlop={8}>
          <Ionicons name="notifications-outline" size={22} color={COLORS.black} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconButton} onPress={() => router.push("/(store)/cart")} hitSlop={8}>
          <Ionicons name="cart-outline" size={22} color={COLORS.black} />
          {!!data?.cart_count && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{data.cart_count > 9 ? "9+" : data.cart_count}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: rem(7) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        }
      >
        <ModeSwitch mode="B2C" style={{ marginHorizontal: SPACING.md, marginBottom: SPACING.md }} />

        <TouchableOpacity
          activeOpacity={0.8}
          style={styles.search}
          onPress={() => openProducts({ title: "Search", search: "" })}
        >
          <Ionicons name="search" size={20} color={COLORS.textMuted} />
          <Text style={styles.searchText}>Search books, authors, ISBN…</Text>
        </TouchableOpacity>

        {isLoading ? (
          <View style={{ height: rem(20) }}>
            <LoadingView />
          </View>
        ) : error || !data ? (
          <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
        ) : (
          <>
            <ScrollView
              horizontal
              pagingEnabled={false}
              snapToInterval={rem(18) + SPACING.sm + 4}
              decelerationRate="fast"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: SPACING.md, gap: SPACING.sm + 4 }}
            >
              {data.banners.map((b) => {
                const style = BANNER_STYLE[b.id] ?? BANNER_STYLE["free-delivery"];
                return (
                  <TouchableOpacity key={b.id} activeOpacity={0.9} onPress={() => onBanner(b.action)}>
                    <LinearGradient
                      colors={style.colors}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.banner}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.bannerTitle}>{b.title}</Text>
                        <Text style={styles.bannerSubtitle}>{b.subtitle}</Text>
                        <View style={styles.bannerCta}>
                          <Text style={styles.bannerCtaText}>
                            {b.action === "request" ? "Request now" : "Shop now"}
                          </Text>
                          <Ionicons name="arrow-forward" size={14} color={COLORS.primary} />
                        </View>
                      </View>
                      <Ionicons name={style.icon} size={rem(3.2)} color="rgba(255,255,255,0.35)" />
                    </LinearGradient>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.perks}>
              {[
                { icon: "shield-checkmark-outline" as const, text: "100% original" },
                { icon: "bicycle-outline" as const, text: `Free over ${formatINR(data.stats.free_delivery_above)}` },
                { icon: "refresh-outline" as const, text: "Easy cancellation" },
              ].map((p) => (
                <View key={p.text} style={styles.perk}>
                  <Ionicons name={p.icon} size={18} color={COLORS.primary} />
                  <Text style={styles.perkText}>{p.text}</Text>
                </View>
              ))}
            </View>

            {data.categories.length > 0 && (
              <View style={styles.section}>
                <SectionHeader title="Shop by category" />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: SPACING.md, gap: SPACING.sm }}
                >
                  {data.categories.map((c) => (
                    <TouchableOpacity
                      key={c.id}
                      style={styles.category}
                      onPress={() => openProducts({ genre: c.slug, title: c.name })}
                    >
                      <Text style={styles.categoryIcon}>{c.icon || "📚"}</Text>
                      <Text style={styles.categoryName}>{c.name}</Text>
                      <Text style={styles.categoryCount}>{c.total_books_count} books</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            <Shelf
              title="Bestsellers"
              subtitle="What readers are buying"
              items={data.bestsellers}
              onSeeAll={() => openProducts({ ordering: "-sold_count", title: "Bestsellers" })}
            />
            <Shelf
              title="Top deals"
              subtitle="Biggest discounts right now"
              items={data.deals}
              onSeeAll={() => openProducts({ ordering: "-discount", title: "Top deals" })}
            />
            <Shelf
              title="New arrivals"
              items={data.new_arrivals}
              onSeeAll={() => openProducts({ ordering: "-created_at", title: "New arrivals" })}
            />
            <Shelf
              title="Under ₹299"
              subtitle="Great reads, small prices"
              items={data.under_299}
              onSeeAll={() => openProducts({ max_price: "299", ordering: "price", title: "Under ₹299" })}
            />

            {data.stats.total_products === 0 && (
              <Text style={styles.emptyStore}>
                The store is being stocked. Check back soon, or request a book below.
              </Text>
            )}

            <TouchableOpacity
              activeOpacity={0.9}
              style={styles.requestCard}
              onPress={() => router.push("/(store-screens)/RequestBook")}
            >
              <View style={styles.requestIcon}>
                <Ionicons name="book-outline" size={24} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.requestTitle}>Can't find your book?</Text>
                <Text style={styles.requestText}>Request it. We'll source it and notify you when it's in stock.</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={COLORS.primary} />
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    gap: SPACING.sm,
  },
  brand: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.35), color: COLORS.primary },
  tagline: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.78), color: COLORS.textMuted, marginTop: 2 },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 4,
    right: 4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: COLORS.red,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  badgeText: { color: COLORS.white, fontFamily: FONTS.manrope.bold, fontSize: 10 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: SPACING.md,
    paddingVertical: 14,
  },
  searchText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.88), color: COLORS.textMuted },
  banner: {
    width: rem(18),
    minHeight: rem(8.5),
    borderRadius: 20,
    padding: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
  },
  bannerTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.white },
  bannerSubtitle: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.78),
    color: "rgba(255,255,255,0.9)",
    marginTop: 4,
  },
  bannerCta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginTop: SPACING.sm + 4,
  },
  bannerCtaText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.75), color: COLORS.primary },
  perks: {
    flexDirection: "row",
    marginHorizontal: SPACING.md,
    marginTop: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    paddingVertical: 12,
  },
  perk: { flex: 1, alignItems: "center", gap: 4, paddingHorizontal: 4 },
  perkText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.68), color: COLORS.text, textAlign: "center" },
  section: { marginTop: SPACING.lg },
  category: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    minWidth: rem(6.5),
    alignItems: "center",
    gap: 2,
  },
  categoryIcon: { fontSize: rem(1.5) },
  categoryName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.black },
  categoryCount: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.68), color: COLORS.textMuted },
  emptyStore: { textAlign: "center", color: COLORS.textMuted, fontFamily: FONTS.manrope.medium, margin: SPACING.lg },
  requestCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    margin: SPACING.md,
    marginTop: SPACING.lg,
    padding: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  requestIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  requestTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
  requestText: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted, marginTop: 2 },
});
