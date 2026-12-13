import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import React from "react";
import { RefreshControl, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi } from "@/api/store";
import { addressLines } from "@/components/store/AddressForm";
import { Card, CardTitle, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime, formatDay } from "@/utils/format";
import { rem } from "@/utils/responsive";

const STEP_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  CONFIRMED: "checkmark-circle",
  PACKED: "cube",
  SHIPPED: "airplane",
  OUT_FOR_DELIVERY: "bicycle",
  DELIVERED: "home",
};

export default function OrderTrackingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Refresh every 30 s while the screen is open so movement shows up without pulling.
  const {
    data: t,
    isLoading,
    error,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: STORE_KEYS.tracking(id),
    queryFn: () => storeApi.tracking(id),
    refetchInterval: 30_000,
  });

  const share = (courier: string | null, number: string) =>
    Share.share({ message: `Bookmart order tracking: ${courier ?? "Courier"} ${number}` }).catch(() => undefined);

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Track order" backButton />
        <LoadingView />
      </SafeAreaView>
    );
  }
  if (error || !t) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Track order" backButton />
        <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
      </SafeAreaView>
    );
  }

  const delivered = t.status === "DELIVERED";
  const notStarted = t.steps.every((s) => !s.done);

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title="Track order" backButton />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        }
      >
        <View
          style={[
            styles.hero,
            t.is_cancelled && { backgroundColor: COLORS.textMuted },
            delivered && { backgroundColor: COLORS.green },
          ]}
        >
          <Ionicons
            name={
              t.is_cancelled ? "close-circle" : delivered ? "checkmark-done-circle" : (STEP_ICON[t.status] ?? "time")
            }
            size={rem(2.4)}
            color={COLORS.white}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.heroLabel}>Order #{t.order_number}</Text>
            <Text style={styles.heroTitle}>{t.status_label}</Text>
            <Text style={styles.heroSub}>
              {t.is_cancelled
                ? t.cancel_reason || "This order was cancelled."
                : delivered
                  ? `Delivered ${formatDateTime(t.delivered_at)}`
                  : notStarted
                    ? "Tracking starts once your payment is confirmed."
                    : `Expected by ${formatDay(t.estimated_delivery)}`}
            </Text>
          </View>
        </View>

        {!!t.tracking_number && (
          <Card>
            <View style={styles.courierRow}>
              <View style={styles.courierIcon}>
                <Ionicons name="car-outline" size={20} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.muted}>Shipped with {t.courier}</Text>
                <Text selectable style={styles.trackingNo}>
                  {t.tracking_number}
                </Text>
              </View>
              <TouchableOpacity onPress={() => share(t.courier, t.tracking_number!)} style={styles.copyBtn}>
                <Ionicons name="share-social-outline" size={16} color={COLORS.primary} />
                <Text style={styles.copyText}>Share</Text>
              </TouchableOpacity>
            </View>
          </Card>
        )}

        {!t.is_cancelled && (
          <Card>
            <CardTitle icon="git-commit-outline" title="Shipment progress" />
            {t.steps.map((s, i) => {
              const last = i === t.steps.length - 1;
              const nextDone = !last && t.steps[i + 1].done;
              return (
                <View key={s.key} style={styles.step}>
                  <View style={styles.rail}>
                    <View style={[styles.node, s.done && styles.nodeDone, s.current && styles.nodeCurrent]}>
                      <Ionicons name={STEP_ICON[s.key]} size={14} color={s.done ? COLORS.white : COLORS.grayHeavvy} />
                    </View>
                    {!last && <View style={[styles.line, nextDone && { backgroundColor: COLORS.primary }]} />}
                  </View>
                  <View style={[styles.stepBody, !last && { paddingBottom: SPACING.lg }]}>
                    <Text style={[styles.stepTitle, !s.done && { color: COLORS.textMuted }]}>{s.label}</Text>
                    <Text style={styles.muted}>
                      {s.done
                        ? s.description
                        : s.key === "DELIVERED" && t.estimated_delivery
                          ? `Expected ${formatDay(t.estimated_delivery)}`
                          : "Pending"}
                    </Text>
                    {!!s.at && <Text style={styles.stepTime}>{formatDateTime(s.at)}</Text>}
                  </View>
                </View>
              );
            })}
          </Card>
        )}

        <Card>
          <CardTitle icon="list-outline" title="Updates" />
          {t.events.map((e, i) => (
            <View key={`${e.status}-${e.at}`} style={styles.event}>
              <View style={[styles.eventDot, i === 0 && { backgroundColor: COLORS.primary }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.eventTitle}>{e.label}</Text>
                {!!e.note && <Text style={styles.muted}>{e.note}</Text>}
              </View>
              <Text style={styles.stepTime}>{formatDateTime(e.at)}</Text>
            </View>
          ))}
        </Card>

        <Card>
          <CardTitle icon="location-outline" title="Delivery address" />
          <Text style={styles.addressName}>{t.address.full_name}</Text>
          <Text style={styles.muted}>{addressLines(t.address)}</Text>
          <Text style={styles.muted}>📞 {t.address.phone}</Text>
        </Card>

        <TouchableOpacity
          style={styles.detailsLink}
          onPress={() => router.push({ pathname: "/(store-screens)/OrderDetails", params: { id: String(t.id) } })}
        >
          <Text style={styles.link}>View order details</Text>
          <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.md },
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    backgroundColor: COLORS.primary,
    borderRadius: 22,
    padding: SPACING.lg,
  },
  heroLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: "rgba(255,255,255,0.85)" },
  heroTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.35), color: COLORS.white, marginVertical: 2 },
  heroSub: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.8), color: "rgba(255,255,255,0.92)" },
  courierRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm + 4 },
  courierIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  trackingNo: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black, letterSpacing: 0.5 },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.secondary,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  copyText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.75), color: COLORS.primary },
  step: { flexDirection: "row", gap: SPACING.sm + 4 },
  rail: { alignItems: "center", width: 28 },
  node: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.grayLight,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.grayHeavvy,
  },
  nodeDone: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  nodeCurrent: { borderWidth: 4, borderColor: COLORS.darkerTeal },
  line: { flex: 1, width: 2, backgroundColor: COLORS.grayHeavvy, marginVertical: 2 },
  stepBody: { flex: 1, paddingTop: 3 },
  stepTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9), color: COLORS.black },
  stepTime: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.7), color: COLORS.textMuted, marginTop: 2 },
  muted: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted, lineHeight: rem(1.15) },
  event: { flexDirection: "row", gap: SPACING.sm + 4, alignItems: "flex-start" },
  eventDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.grayHeavvy, marginTop: 5 },
  eventTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.black },
  addressName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
  detailsLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, padding: SPACING.sm },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.primary },
});
