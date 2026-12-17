import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, type Href } from "expo-router";
import React, { useCallback } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type ListingTab } from "@/api/seller";
import { ListingRow, Note, s } from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const ACTION_ROUTE: Record<string, Href> = {
  verification: "/(seller)/Verification",
  orders: "/(seller)/Orders",
  inventory: "/(seller)/Inventory",
  listings: { pathname: "/(seller)/Listings", params: { tab: "draft" } },
  settings: "/(seller)/Settings",
};

const TRUST = {
  NEW: { label: "New seller", help: "Listings may be reviewed before going live." },
  STANDARD: { label: "Standard seller", help: "Most listings go live after automated checks." },
  TRUSTED: { label: "Trusted seller", help: "Fast approval and fewer checks." },
} as const;

const LINKS: { icon: keyof typeof Ionicons.glyphMap; title: string; route: Href }[] = [
  { icon: "add-circle-outline", title: "Add books", route: "/(seller)/AddBook" },
  { icon: "library-outline", title: "Manage books", route: "/(seller)/Listings" },
  { icon: "cloud-upload-outline", title: "Bulk uploads", route: "/(seller)/BulkHistory" },
  { icon: "pricetags-outline", title: "Price & stock", route: "/(seller)/Inventory" },
  { icon: "shield-checkmark-outline", title: "Verification", route: "/(seller)/Verification" },
  { icon: "cube-outline", title: "Orders", route: "/(seller)/Orders" },
  { icon: "wallet-outline", title: "Earnings", route: "/(seller)/Earnings" },
  { icon: "location-outline", title: "Pickup locations", route: "/(seller)/PickupLocations" },
  { icon: "settings-outline", title: "Store settings", route: "/(seller)/Settings" },
];

export default function SellerHubScreen() {
  const q = useQuery({ queryKey: SELLER_KEYS.dashboard, queryFn: sellerApi.dashboard });
  const { refetch } = q;
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );
  if (q.isLoading) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Seller Hub" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const { seller, counts, orders, low_stock, actions } = q.data;
  const openTab = (tab: ListingTab) => router.push({ pathname: "/(seller)/Listings", params: { tab } });
  const suspended = seller.status === "SUSPENDED";

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header
        title="Seller Hub"
        backButton
        rightElement={
          <TouchableOpacity
            hitSlop={10}
            onPress={() => router.push({ pathname: "/(store-screens)/Storefront", params: { slug: seller.slug } })}
          >
            <Ionicons name="eye-outline" size={22} color={COLORS.primary} />
          </TouchableOpacity>
        }
      />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl refreshing={q.isRefetching} onRefresh={() => void refetch()} tintColor={COLORS.primary} />
        }
      >
        <LinearGradient colors={["#005C5C", COLORS.primary]} style={st.hero}>
          <Text style={st.heroName} numberOfLines={1}>
            {seller.store_name}
          </Text>
          <View style={st.trust}>
            <Ionicons name="ribbon-outline" size={14} color={COLORS.white} />
            <Text style={st.trustText}>{TRUST[seller.trust_level].label}</Text>
          </View>
          <Text style={st.heroHelp}>{TRUST[seller.trust_level].help}</Text>
          <View style={st.heroStats}>
            <View style={st.heroStat}>
              <Text style={st.heroValue}>{formatINR(orders.sales_total)}</Text>
              <Text style={st.heroLabel}>Delivered sales</Text>
            </View>
            <View style={st.heroDivider} />
            <View style={st.heroStat}>
              <Text style={st.heroValue}>{counts.active}</Text>
              <Text style={st.heroLabel}>Live books</Text>
            </View>
          </View>
        </LinearGradient>

        {suspended && (
          <Note
            kind="error"
            title="Your seller account is suspended"
            text={seller.suspension_reason ?? "Contact support."}
          />
        )}

        {actions.length > 0 && (
          <View style={st.card}>
            <Text style={st.cardTitle}>Needs your attention</Text>
            {actions.map((a) => (
              <TouchableOpacity key={a.key} style={st.action} onPress={() => router.push(ACTION_ROUTE[a.route])}>
                <View style={st.dot} />
                <Text style={st.actionText}>{a.title}</Text>
                <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
              </TouchableOpacity>
            ))}
          </View>
        )}

        <View style={st.card}>
          <View style={s.row}>
            <Text style={[st.cardTitle, { flex: 1 }]}>Orders</Text>
            <TouchableOpacity onPress={() => router.push("/(seller)/Orders")}>
              <Text style={st.link}>View all</Text>
            </TouchableOpacity>
          </View>
          <View style={st.grid}>
            {[
              { label: "To pack", value: orders.to_pack, tab: "to_pack", warn: orders.overdue > 0 },
              { label: "To ship", value: orders.to_ship, tab: "to_ship" },
              { label: "In transit", value: orders.in_transit, tab: "shipped" },
              { label: "Delivered", value: orders.delivered, tab: "delivered" },
            ].map((x) => (
              <TouchableOpacity
                key={x.label}
                style={st.stat}
                onPress={() => router.push({ pathname: "/(seller)/Orders", params: { tab: x.tab } })}
              >
                <Text style={[st.statValue, x.warn && { color: COLORS.red }]}>{x.value}</Text>
                <Text style={st.statLabel}>{x.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {orders.overdue > 0 && (
            <Note
              kind="warn"
              text={`${orders.overdue} order(s) are past the promised dispatch time. Ship them today.`}
            />
          )}
        </View>

        <View style={st.card}>
          <View style={s.row}>
            <Text style={[st.cardTitle, { flex: 1 }]}>Your books</Text>
            <TouchableOpacity onPress={() => openTab("all")}>
              <Text style={st.link}>Manage</Text>
            </TouchableOpacity>
          </View>
          <View style={st.grid}>
            {(
              [
                ["active", "Live"],
                ["pending", "In review"],
                ["changes_required", "Changes needed"],
                ["out_of_stock", "Out of stock"],
                ["draft", "Drafts"],
                ["rejected", "Rejected"],
              ] as [ListingTab, string][]
            ).map(([tab, label]) => (
              <TouchableOpacity key={tab} style={st.stat} onPress={() => openTab(tab)}>
                <Text
                  style={[
                    st.statValue,
                    tab === "changes_required" && counts[tab] > 0 && { color: "#B7791F" },
                    tab === "rejected" && counts[tab] > 0 && { color: COLORS.red },
                  ]}
                >
                  {counts[tab] ?? 0}
                </Text>
                <Text style={st.statLabel}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={st.links}>
          {LINKS.map((l) => (
            <TouchableOpacity
              key={l.title}
              style={st.linkTile}
              disabled={suspended && l.title === "Add books"}
              onPress={() => router.push(l.route)}
            >
              <View style={st.linkIcon}>
                <Ionicons name={l.icon} size={22} color={COLORS.primary} />
              </View>
              <Text style={st.linkText}>{l.title}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {low_stock.length > 0 && (
          <View style={{ gap: SPACING.sm }}>
            <Text style={st.cardTitle}>Running low</Text>
            {low_stock.map((l) => (
              <ListingRow
                key={l.id}
                item={l}
                onPress={() => router.push({ pathname: "/(seller)/Listing", params: { id: String(l.id) } })}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  hero: { borderRadius: 22, padding: SPACING.md + 4, gap: 6 },
  heroName: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.3), color: COLORS.white },
  trust: {
    flexDirection: "row",
    gap: 5,
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF26",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  trustText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.74), color: COLORS.white },
  heroHelp: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.76), color: "#D2F3EE" },
  heroStats: { flexDirection: "row", marginTop: 8, backgroundColor: "#FFFFFF1A", borderRadius: 14, padding: 12 },
  heroStat: { flex: 1, alignItems: "center", gap: 2 },
  heroDivider: { width: 1, backgroundColor: "#FFFFFF33" },
  heroValue: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.1), color: COLORS.white },
  heroLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: "#D2F3EE" },
  card: { backgroundColor: COLORS.white, borderRadius: 18, padding: SPACING.md, gap: SPACING.sm + 2 },
  cardTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.98), color: COLORS.black },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  action: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.yellow },
  actionText: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.85), color: COLORS.black },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stat: {
    flexGrow: 1,
    flexBasis: "30%",
    backgroundColor: COLORS.background,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    gap: 2,
  },
  statValue: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.black },
  statLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: COLORS.textMuted },
  links: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  linkTile: {
    flexBasis: "30%",
    flexGrow: 1,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    gap: 6,
  },
  linkIcon: {
    width: rem(2.6),
    height: rem(2.6),
    borderRadius: 14,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  linkText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.74), color: COLORS.black, textAlign: "center" },
});
