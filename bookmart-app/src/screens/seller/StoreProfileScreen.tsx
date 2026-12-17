import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import * as SecureStore from "expo-secure-store";
import React, { useCallback, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/api/clients";
import { SELLER_KEYS, sellerApi } from "@/api/seller";
import { Pill, s } from "@/components/seller/SellerUI";
import { ModeSwitch } from "@/components/store/StoreUI";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";

const TRUST_LABEL = { NEW: "New seller", STANDARD: "Standard seller", TRUSTED: "Trusted seller" } as const;

const initials = (name?: string) =>
  (name ?? "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "B";

function MenuRow({
  icon,
  title,
  subtitle,
  onPress,
  danger,
  right,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress: () => void;
  danger?: boolean;
  right?: React.ReactNode;
}) {
  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={st.menuRow}>
      <View style={[st.menuIcon, danger && { backgroundColor: COLORS.redLight }]}>
        <Ionicons name={icon} size={19} color={danger ? COLORS.red : COLORS.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[st.menuTitle, danger && { color: COLORS.red }]}>{title}</Text>
        {!!subtitle && <Text style={s.hint}>{subtitle}</Text>}
      </View>
      {right ?? <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />}
    </TouchableOpacity>
  );
}

/** The Bookmart Store "Account" tab: shopping, selling and store admin — separate from the marketplace profile. */
export default function StoreProfileScreen() {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const profile = useQuery({
    queryKey: ["userProfile"],
    queryFn: async () => (await api.get("/api/v1/core/profile/me/")).data,
  });
  const me = useQuery({ queryKey: SELLER_KEYS.me, queryFn: sellerApi.me });
  const admin = useQuery({
    queryKey: SELLER_KEYS.reviewSummary,
    queryFn: sellerApi.reviewSummary,
    enabled: !!me.data?.is_store_admin,
  });
  const { refetch: refetchMe } = me;
  useFocusEffect(
    useCallback(() => {
      refetchMe();
    }, [refetchMe])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([profile.refetch(), me.refetch(), admin.refetch()]);
    setRefreshing(false);
  };

  const logout = () =>
    Alert.alert("Log out?", "You will need to sign in again.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Log out",
        style: "destructive",
        onPress: async () => {
          try {
            const refresh = await SecureStore.getItemAsync("refreshToken");
            if (refresh) await api.post("/api/v1/auth/logout/", { refresh });
          } catch {
            // The session ends locally either way.
          } finally {
            await SecureStore.deleteItemAsync("accessToken");
            await SecureStore.deleteItemAsync("refreshToken");
            await AsyncStorage.removeItem("@bookmart:is_logged_in");
            queryClient.clear();
            router.replace("/(auth)/login");
          }
        },
      },
    ]);

  const seller = me.data?.seller;
  const pending = admin.data?.queues.find((q) => q.key === "all")?.count ?? 0;
  const user = profile.data;

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <ScrollView
        contentContainerStyle={[s.content, { paddingBottom: rem(8) }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.primary} />}
      >
        <Text style={s.h1}>Account</Text>

        <View style={st.userCard}>
          <View style={st.avatar}>
            <Text style={st.avatarText}>{initials(user?.full_name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.userName}>{user?.full_name || "Bookmart reader"}</Text>
            <Text style={s.hint}>{user?.email || user?.user?.email || ""}</Text>
          </View>
        </View>

        <ModeSwitch mode="B2C" />

        {/* Selling */}
        {me.isLoading ? null : seller ? (
          <TouchableOpacity activeOpacity={0.9} onPress={() => router.push("/(seller)/Hub")}>
            <LinearGradient colors={["#006B6B", COLORS.primary]} style={st.sellerCard}>
              <View style={s.row}>
                <View style={st.storeIcon}>
                  <Ionicons name="storefront" size={22} color={COLORS.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.storeName} numberOfLines={1}>
                    {seller.store_name}
                  </Text>
                  <Text style={st.storeSub}>
                    {seller.status === "SUSPENDED" ? "Account suspended" : TRUST_LABEL[seller.trust_level]}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={COLORS.white} />
              </View>
              {seller.status === "SUSPENDED" && !!seller.suspension_reason && (
                <Text style={st.storeWarn}>{seller.suspension_reason}</Text>
              )}
              <View style={st.sellerActions}>
                <TouchableOpacity style={st.sellerBtn} onPress={() => router.push("/(seller)/Hub")}>
                  <Ionicons name="grid-outline" size={16} color={COLORS.primary} />
                  <Text style={st.sellerBtnText}>Seller Hub</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={st.sellerBtn}
                  disabled={seller.status === "SUSPENDED"}
                  onPress={() => router.push("/(seller)/AddBook")}
                >
                  <Ionicons name="add-circle-outline" size={16} color={COLORS.primary} />
                  <Text style={st.sellerBtnText}>Add books</Text>
                </TouchableOpacity>
              </View>
            </LinearGradient>
          </TouchableOpacity>
        ) : (
          <LinearGradient colors={["#0B3B3B", COLORS.primary]} style={st.sellerCard}>
            <View style={s.row}>
              <View style={st.storeIcon}>
                <Ionicons name="rocket" size={22} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.storeName}>Become a seller</Text>
                <Text style={st.storeSub}>Open your own store on Bookmart</Text>
              </View>
            </View>
            {[
              "Sell new and pre-owned books to readers across India",
              "List one book at a time or upload hundreds with a spreadsheet",
              "Get paid for every order, with clear pickup and shipping steps",
            ].map((t) => (
              <View key={t} style={st.benefit}>
                <Ionicons name="checkmark-circle" size={16} color="#9FF2E5" />
                <Text style={st.benefitText}>{t}</Text>
              </View>
            ))}
            <TouchableOpacity style={st.becomeBtn} onPress={() => router.push("/(seller)/Onboarding")}>
              <Text style={st.becomeText}>Start selling</Text>
              <Ionicons name="arrow-forward" size={16} color={COLORS.primary} />
            </TouchableOpacity>
          </LinearGradient>
        )}

        {me.data?.is_store_admin && (
          <View style={st.group}>
            <Text style={st.groupTitle}>Store admin</Text>
            <MenuRow
              icon="shield-checkmark-outline"
              title="Review listings"
              subtitle="Pending listings, appeals and corrections"
              onPress={() => router.push("/(seller)/AdminReview")}
              right={pending ? <Pill text={`${pending}`} color={COLORS.white} bg={COLORS.red} /> : undefined}
            />
            <MenuRow
              icon="people-outline"
              title="Sellers"
              subtitle="Trust levels and suspensions"
              onPress={() => router.push("/(seller)/AdminSellers")}
            />
          </View>
        )}

        <View style={st.group}>
          <Text style={st.groupTitle}>Shopping</Text>
          <MenuRow icon="receipt-outline" title="My orders" onPress={() => router.push("/(store)/orders")} />
          <MenuRow icon="cart-outline" title="Cart" onPress={() => router.push("/(store)/cart")} />
          <MenuRow
            icon="book-outline"
            title="Book requests"
            subtitle="Ask us to source a book"
            onPress={() => router.push("/(store-screens)/RequestBook")}
          />
        </View>

        <View style={st.group}>
          <Text style={st.groupTitle}>More</Text>
          <MenuRow
            icon="help-buoy-outline"
            title="Help & support"
            onPress={() => router.push("/(screens)/HelpSupport")}
          />
          <MenuRow
            icon="document-text-outline"
            title="Terms & conditions"
            onPress={() => router.push("/(screens)/TermsConditions")}
          />
          <MenuRow
            icon="shield-checkmark-outline"
            title="Privacy policy"
            onPress={() => router.push("/(screens)/PrivacyPolicy")}
          />
          <MenuRow icon="log-out-outline" title="Log out" danger onPress={logout} />
          <MenuRow
            icon="trash-outline"
            title="Delete account"
            danger
            onPress={() => router.push("/(screens)/DeleteAccount")}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  userCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: COLORS.white,
    padding: SPACING.md,
    borderRadius: 18,
  },
  avatar: {
    width: rem(3.4),
    height: rem(3.4),
    borderRadius: rem(1.7),
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: COLORS.white, fontFamily: FONTS.montserrat.bold, fontSize: rem(1.1) },
  userName: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.02), color: COLORS.black },
  sellerCard: { borderRadius: 20, padding: SPACING.md, gap: 10 },
  storeIcon: {
    width: rem(2.8),
    height: rem(2.8),
    borderRadius: 14,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
  },
  storeName: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.white },
  storeSub: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: "#CFF5EF" },
  storeWarn: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: "#FFE1E1" },
  sellerActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  sellerBtn: {
    flex: 1,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
    borderRadius: 12,
    paddingVertical: 10,
  },
  sellerBtnText: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.8), color: COLORS.primary },
  benefit: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  benefitText: {
    flex: 1,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.8),
    color: COLORS.white,
    lineHeight: rem(1.2),
  },
  becomeBtn: {
    marginTop: 4,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
    borderRadius: 14,
    paddingVertical: 12,
  },
  becomeText: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.9), color: COLORS.primary },
  group: { backgroundColor: COLORS.white, borderRadius: 18, paddingVertical: 6 },
  groupTitle: {
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.75),
    color: COLORS.textMuted,
    paddingHorizontal: SPACING.md,
    paddingTop: 8,
    paddingBottom: 2,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: SPACING.md, paddingVertical: 12 },
  menuIcon: {
    width: rem(2.3),
    height: rem(2.3),
    borderRadius: 12,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  menuTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
});
