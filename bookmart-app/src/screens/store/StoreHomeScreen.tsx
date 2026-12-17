import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useMemo, useState } from "react";
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type StoreHome, type StoreProduct } from "@/api/store";
import { ErrorView, ProductCard, SectionHeader } from "@/components/store/StoreUI";
import PromoBanner, { type PromoBannerItem } from "@/components/ui/PromoBanner";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { BookMartLogo } from "@/constants/svgs";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem, rf } from "@/utils/responsive";

export const openProducts = (
  params: { genre?: string; ordering?: string; search?: string; title?: string; max_price?: string } = {}
) => router.push({ pathname: "/(store-screens)/StoreProducts", params });

// Same visual language as the marketplace PromoBanner: photo background, soft white
// fade at the bottom, title + subtitle and a teal CTA pill.
const BANNER_ART: Record<string, { image: string; cta: string; tag: string }> = {
  "free-delivery": {
    image: "https://images.unsplash.com/photo-1507842217343-583bb7270b66?w=600&h=400&fit=crop",
    cta: "Shop Now",
    tag: "FREE DELIVERY",
  },
  deals: {
    image: "https://images.unsplash.com/photo-1512820790803-83ca734da794?w=600&h=400&fit=crop",
    cta: "View Deals",
    tag: "TOP DEALS",
  },
  request: {
    image: "https://images.unsplash.com/photo-1481627834876-b7833e8f5570?w=600&h=400&fit=crop",
    cta: "Request Now",
    tag: "ON REQUEST",
  },
};
const FALLBACK_ART = [
  "https://images.unsplash.com/photo-1544947950-fa07a98d237f?w=600&h=400&fit=crop",
  "https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=600&h=400&fit=crop",
];

const CATEGORY_TINTS = ["#E6F4F4", "#FFF4E5", "#EAF2FF", "#F3ECFF", "#E9F8EF", "#FFECEF"];

const Shelf = ({
  title,
  subtitle,
  items,
  onSeeAll,
  highlight,
}: {
  title: string;
  subtitle?: string;
  items: StoreProduct[];
  onSeeAll: () => void;
  highlight?: boolean;
}) => {
  if (!items.length) return null;
  const list = (
    <FlatList
      horizontal
      data={items}
      keyExtractor={(p) => String(p.id)}
      renderItem={({ item }) => <ProductCard product={item} />}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.shelfList}
    />
  );
  if (highlight) {
    return (
      <View style={styles.dealsBlock}>
        <LinearGradient colors={["#E3F3F3", "#F4FAFA"]} style={StyleSheet.absoluteFill} />
        <View style={styles.dealsHeader}>
          <View style={styles.dealsIcon}>
            <Ionicons name="flash" size={16} color={COLORS.white} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.dealsTitle}>{title}</Text>
            {!!subtitle && <Text style={styles.dealsSubtitle}>{subtitle}</Text>}
          </View>
          <TouchableOpacity onPress={onSeeAll} style={styles.seeAllPill} hitSlop={8}>
            <Text style={styles.seeAllPillText}>See all</Text>
            <Ionicons name="chevron-forward" size={14} color={COLORS.primary} />
          </TouchableOpacity>
        </View>
        {list}
      </View>
    );
  }
  return (
    <View style={styles.section}>
      <SectionHeader style={styles.gutter} title={title} subtitle={subtitle} onSeeAll={onSeeAll} />
      {list}
    </View>
  );
};

const SkeletonHome = () => (
  <View style={{ paddingHorizontal: SPACING.lg, gap: SPACING.lg }}>
    <View style={[styles.skeleton, { height: rem(9.5), borderRadius: rem(1) }]} />
    <View style={{ flexDirection: "row", gap: SPACING.md }}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ alignItems: "center", gap: 6, flex: 1 }}>
          <View style={[styles.skeleton, { width: rem(3.4), height: rem(3.4), borderRadius: rem(1.1) }]} />
          <View style={[styles.skeleton, { width: rem(3), height: 8 }]} />
        </View>
      ))}
    </View>
    <View style={{ flexDirection: "row", gap: SPACING.sm + 4 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.skeleton, { width: rem(9), height: rem(17), borderRadius: 16 }]} />
      ))}
    </View>
  </View>
);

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

  const banners = useMemo<(PromoBannerItem & { action: string })[]>(
    () =>
      (data?.banners ?? []).map((b: StoreHome["banners"][number], i) => {
        const art = BANNER_ART[b.id];
        return {
          id: b.id,
          title: b.title,
          subtitle: b.subtitle,
          action: b.action,
          tag: art?.tag,
          cta: art?.cta ?? (b.action === "request" ? "Request Now" : "Shop Now"),
          bookImageUri: art?.image ?? FALLBACK_ART[i % FALLBACK_ART.length],
        };
      }),
    [data?.banners]
  );

  const onBanner = useCallback(
    (item: PromoBannerItem) => {
      const action = banners.find((b) => b.id === item.id)?.action;
      if (action === "request") router.push("/(store-screens)/RequestBook");
      else if (action === "deals") openProducts({ ordering: "-discount", title: "Top deals" });
      else openProducts({ title: "All books" });
    },
    [banners]
  );

  const cartCount = data?.cart_count ?? 0;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />

      {/* Header — mirrors the marketplace header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <BookMartLogo width={rem(8.75)} height={rem(2.8125)} style={{ marginLeft: rf(-10) }} />
          <View style={styles.storePill}>
            <Ionicons name="storefront" size={10} color={COLORS.white} />
            <Text style={styles.storePillText}>STORE</Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => router.push("/(screens)/Notifications")}
            activeOpacity={0.7}
            accessibilityLabel="Notifications"
          >
            <Ionicons name="notifications-outline" size={22} color={COLORS.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => router.push("/(store)/cart")}
            activeOpacity={0.7}
            accessibilityLabel="Cart"
          >
            <Ionicons name="bag-handle-outline" size={22} color={COLORS.text} />
            {cartCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{cartCount > 9 ? "9+" : cartCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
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
        <TouchableOpacity
          activeOpacity={0.85}
          style={styles.search}
          onPress={() => openProducts({ title: "Search", search: "" })}
        >
          <Ionicons name="search-outline" size={20} color={COLORS.primary} />
          <Text style={styles.searchText} numberOfLines={1}>
            Search titles, authors or ISBN
          </Text>
          <View style={styles.searchDivider} />
          <Ionicons name="options-outline" size={20} color={COLORS.textMuted} />
        </TouchableOpacity>

        {isLoading ? (
          <SkeletonHome />
        ) : error || !data ? (
          <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
        ) : (
          <>
            {banners.length > 0 && <PromoBanner banners={banners} onCtaPress={onBanner} />}

            {/* Trust strip */}
            <View style={styles.perks}>
              {[
                { icon: "shield-checkmark" as const, title: "100% Original", sub: "Brand-new copies" },
                {
                  icon: "car" as const,
                  title: "Free Delivery",
                  sub: `Above ${formatINR(data.stats.free_delivery_above)}`,
                },
                {
                  icon: "time" as const,
                  title: `${data.stats.delivery_days}-Day Delivery`,
                  sub: "Tracked shipping",
                },
              ].map((p, i) => (
                <React.Fragment key={p.title}>
                  {i > 0 && <View style={styles.perkDivider} />}
                  <View style={styles.perk}>
                    <View style={styles.perkIcon}>
                      <Ionicons name={p.icon} size={15} color={COLORS.primary} />
                    </View>
                    <Text style={styles.perkTitle} numberOfLines={1}>
                      {p.title}
                    </Text>
                    <Text style={styles.perkSub} numberOfLines={1}>
                      {p.sub}
                    </Text>
                  </View>
                </React.Fragment>
              ))}
            </View>

            {data.categories.length > 0 && (
              <View style={styles.section}>
                <SectionHeader
                  style={styles.gutter}
                  title="Shop by Category"
                  onSeeAll={() => openProducts({ title: "All books" })}
                />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categoryList}
                >
                  {data.categories.map((c, i) => (
                    <TouchableOpacity
                      key={c.id}
                      activeOpacity={0.8}
                      style={styles.category}
                      onPress={() => openProducts({ genre: c.slug, title: c.name })}
                    >
                      <View
                        style={[
                          styles.categoryIconWrap,
                          { backgroundColor: CATEGORY_TINTS[i % CATEGORY_TINTS.length] },
                        ]}
                      >
                        <Text style={styles.categoryIcon}>{c.icon || "📚"}</Text>
                      </View>
                      <Text style={styles.categoryName} numberOfLines={1}>
                        {c.name}
                      </Text>
                      <Text style={styles.categoryCount}>{c.total_books_count} books</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            <Shelf
              title="Bestsellers"
              subtitle="What readers are buying this week"
              items={data.bestsellers}
              onSeeAll={() => openProducts({ ordering: "-sold_count", title: "Bestsellers" })}
            />
            <Shelf
              highlight
              title="Top Deals"
              subtitle="Biggest discounts right now"
              items={data.deals}
              onSeeAll={() => openProducts({ ordering: "-discount", title: "Top deals" })}
            />
            <Shelf
              title="New Arrivals"
              subtitle="Fresh on our shelves"
              items={data.new_arrivals}
              onSeeAll={() => openProducts({ ordering: "-created_at", title: "New arrivals" })}
            />

            {/* Price-point shortcuts */}
            <View style={styles.section}>
              <SectionHeader style={styles.gutter} title="Shop by Budget" />
              <View style={styles.budgetRow}>
                {[199, 299, 499].map((price) => (
                  <TouchableOpacity
                    key={price}
                    activeOpacity={0.85}
                    style={styles.budgetCard}
                    onPress={() =>
                      openProducts({ max_price: String(price), ordering: "price", title: `Under ₹${price}` })
                    }
                  >
                    <Text style={styles.budgetLabel}>Under</Text>
                    <Text style={styles.budgetPrice}>₹{price}</Text>
                    <Ionicons name="arrow-forward-circle" size={20} color={COLORS.primary} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>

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

            {/* Request a book */}
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => router.push("/(store-screens)/RequestBook")}
              style={styles.requestWrap}
            >
              <LinearGradient
                colors={["#008080", "#005F66"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.requestCard}
              >
                <Ionicons name="library" size={rem(5)} color="rgba(255,255,255,0.08)" style={styles.requestWatermark} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.requestEyebrow}>CAN&apos;T FIND YOUR BOOK?</Text>
                  <Text style={styles.requestTitle}>We&apos;ll source it for you</Text>
                  <Text style={styles.requestText}>
                    Tell us the title — we&apos;ll notify you the moment it&apos;s in stock.
                  </Text>
                </View>
                <View style={styles.requestButton}>
                  <Text style={styles.requestButtonText}>Request</Text>
                </View>
              </LinearGradient>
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
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm + 4,
    borderBottomWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.04)",
  },
  brandRow: { flexDirection: "row", alignItems: "center" },
  storePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: COLORS.primary,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    marginLeft: -rem(0.4),
  },
  storePillText: { color: COLORS.white, fontFamily: FONTS.montserrat.bold, fontSize: rem(0.55), letterSpacing: 0.8 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: SPACING.xs },
  iconButton: {
    width: rem(2.5),
    height: rem(2.5),
    borderRadius: rem(1.25),
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 3,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: COLORS.red,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: COLORS.white,
  },
  badgeText: { color: COLORS.white, fontFamily: FONTS.montserrat.bold, fontSize: rem(0.5) },

  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    marginBottom: SPACING.md + 4,
    backgroundColor: COLORS.white,
    borderRadius: rem(0.875),
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.12)",
    paddingHorizontal: SPACING.md,
    height: rem(3),
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  searchText: { flex: 1, fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.textMuted },
  searchDivider: { width: 1, height: rem(1.25), backgroundColor: COLORS.grayLight },

  perks: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    backgroundColor: COLORS.white,
    borderRadius: rem(1),
    paddingVertical: SPACING.sm + 6,
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.08)",
  },
  perk: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
  perkDivider: { width: 1, height: rem(2.4), backgroundColor: COLORS.grayLight },
  perkIcon: {
    width: rem(1.9),
    height: rem(1.9),
    borderRadius: rem(0.95),
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  perkTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.68), color: COLORS.text },
  perkSub: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.6), color: COLORS.textMuted, marginTop: 1 },

  section: { marginTop: SPACING.lg + 4 },
  gutter: { paddingHorizontal: SPACING.lg },
  shelfList: { paddingHorizontal: SPACING.lg, gap: SPACING.sm + 4 },

  categoryList: { paddingHorizontal: SPACING.lg, gap: SPACING.md },
  category: { width: rem(4.6), alignItems: "center" },
  categoryIconWrap: {
    width: rem(3.6),
    height: rem(3.6),
    borderRadius: rem(1.2),
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  categoryIcon: { fontSize: rem(1.6) },
  categoryName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.72), color: COLORS.text, textAlign: "center" },
  categoryCount: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.6), color: COLORS.textMuted, marginTop: 1 },

  dealsBlock: { marginTop: SPACING.lg + 4, paddingVertical: SPACING.md, overflow: "hidden" },
  dealsHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm + 4,
  },
  dealsIcon: {
    width: rem(2),
    height: rem(2),
    borderRadius: rem(0.6),
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  dealsTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.black },
  dealsSubtitle: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.72), color: COLORS.textMuted, marginTop: 1 },
  seeAllPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 6,
  },
  seeAllPillText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.72), color: COLORS.primary },

  budgetRow: { flexDirection: "row", gap: SPACING.sm + 4, paddingHorizontal: SPACING.lg },
  budgetCard: {
    flex: 1,
    backgroundColor: COLORS.white,
    borderRadius: rem(1),
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.1)",
    paddingVertical: SPACING.md,
    alignItems: "center",
    gap: 2,
  },
  budgetLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.68), color: COLORS.textMuted },
  budgetPrice: { fontFamily: FONTS.montserrat.extraBold, fontSize: rem(1.25), color: COLORS.primary, marginBottom: 4 },

  emptyStore: { textAlign: "center", color: COLORS.textMuted, fontFamily: FONTS.manrope.medium, margin: SPACING.lg },

  requestWrap: { marginHorizontal: SPACING.lg, marginTop: SPACING.xl },
  requestCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    padding: SPACING.md + 4,
    borderRadius: rem(1.1),
    overflow: "hidden",
  },
  requestWatermark: { position: "absolute", right: -rem(0.5), bottom: -rem(1) },
  requestEyebrow: {
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.58),
    letterSpacing: 1,
    color: "rgba(255,255,255,0.75)",
  },
  requestTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.white, marginTop: 4 },
  requestText: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.74),
    color: "rgba(255,255,255,0.85)",
    marginTop: 4,
    lineHeight: rem(1.1),
  },
  requestButton: {
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: rem(1),
    paddingVertical: rem(0.55),
  },
  requestButtonText: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.75), color: COLORS.primary },

  skeleton: { backgroundColor: "rgba(0, 128, 128, 0.07)", borderRadius: 8 },
});
