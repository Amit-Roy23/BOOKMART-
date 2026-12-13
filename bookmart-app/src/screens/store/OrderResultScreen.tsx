import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type Order, type PaymentResult } from "@/api/store";
import { addressLines } from "@/components/store/AddressForm";
import {
  BookCover,
  Card,
  CardTitle,
  ErrorView,
  LoadingView,
  PriceSummary,
  SummaryLine,
} from "@/components/store/StoreUI";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime, formatDay, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const METHOD_LABEL: Record<string, string> = {
  UPI: "UPI",
  CARD: "Card",
  NETBANKING: "Netbanking",
  COD: "Cash on delivery",
};

/** What the user should see, from the order's real state (not only the navigation param). */
function outcomeOf(order: Order | undefined, fallback: PaymentResult): PaymentResult {
  if (!order) return fallback;
  if (order.status === "PAYMENT_FAILED" || order.status === "CANCELLED") return "FAILED";
  if (order.status === "PENDING_PAYMENT")
    return order.payment.status === "PENDING" && order.payment.attempts > 0 ? "PENDING" : "FAILED";
  return "SUCCESS";
}

const LOOK: Record<PaymentResult, { icon: keyof typeof Ionicons.glyphMap; color: string; bg: string }> = {
  SUCCESS: { icon: "checkmark", color: COLORS.green, bg: COLORS.greenlight },
  FAILED: { icon: "close", color: COLORS.red, bg: COLORS.redLight },
  PENDING: { icon: "time", color: "#B7791F", bg: COLORS.yellowlight },
};

export default function OrderResultScreen() {
  const params = useLocalSearchParams<{ id: string; result?: PaymentResult }>();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const {
    data: order,
    isLoading,
    error,
    refetch,
  } = useQuery({ queryKey: STORE_KEYS.order(params.id), queryFn: () => storeApi.order(params.id) });
  const outcome = outcomeOf(order, params.result ?? "PENDING");
  const look = LOOK[outcome];

  // Pending: ask the server every few seconds until the bank confirms either way.
  useEffect(() => {
    if (outcome !== "PENDING") return;
    const t = setInterval(async () => {
      try {
        const res = await storeApi.paymentStatus(params.id);
        queryClient.setQueryData(STORE_KEYS.order(params.id), res.order);
      } catch {
        // Keep polling; the next tick may succeed.
      }
    }, 4000);
    return () => clearInterval(t);
  }, [outcome, params.id, queryClient]);

  // Celebrate / pop the status icon whenever the outcome changes.
  const scale = useSharedValue(0.4);
  const prev = useRef<PaymentResult | null>(null);
  useEffect(() => {
    if (!order || prev.current === outcome) return;
    prev.current = outcome;
    scale.value = withSequence(withTiming(0.4, { duration: 1 }), withSpring(1.12), withSpring(1));
    if (outcome === "SUCCESS") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (outcome === "FAILED") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    queryClient.invalidateQueries({ queryKey: ["store"] });
  }, [order, outcome, scale, queryClient]);
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  // Hardware back goes to the order, not back into the payment form.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      router.replace("/(store)/shop");
      return true;
    });
    return () => sub.remove();
  }, []);

  const checkNow = async () => {
    setChecking(true);
    try {
      const res = await storeApi.paymentStatus(params.id);
      queryClient.setQueryData(STORE_KEYS.order(params.id), res.order);
    } finally {
      setChecking(false);
    }
  };

  if (isLoading) return <LoadingView />;
  if (error || !order) {
    return (
      <SafeAreaView style={styles.container}>
        <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
      </SafeAreaView>
    );
  }

  const cancelled = order.status === "CANCELLED";
  const title =
    outcome === "SUCCESS"
      ? order.payment.method === "COD"
        ? "Order placed!"
        : "Payment successful!"
      : outcome === "PENDING"
        ? "Payment pending"
        : cancelled
          ? "Order cancelled"
          : "Payment failed";
  const message =
    outcome === "SUCCESS"
      ? `Your order is confirmed and will arrive by ${formatDay(order.estimated_delivery)}.`
      : outcome === "PENDING"
        ? "We're waiting for your bank to confirm. This usually takes under a minute; this page updates by itself. Please don't pay again."
        : cancelled
          ? order.cancel_reason || "This order was cancelled."
          : `${order.payment.failure_reason || "Your payment didn't go through."} No money was taken. You can retry or choose another method.`;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + SPACING.xl }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Animated.View style={[styles.iconRing, { backgroundColor: look.bg }, iconStyle]}>
            <View style={[styles.iconCircle, { backgroundColor: look.color }]}>
              {outcome === "PENDING" ? (
                <ActivityIndicator color={COLORS.white} size="large" />
              ) : (
                <Ionicons name={look.icon} size={rem(2.6)} color={COLORS.white} />
              )}
            </View>
          </Animated.View>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>
          <View style={styles.orderChip}>
            <Text style={styles.orderChipText}>Order #{order.order_number}</Text>
          </View>
        </View>

        <View style={styles.actions}>
          {outcome === "SUCCESS" && (
            <>
              <PrimaryButton
                icon="navigate-outline"
                label="Track order"
                onPress={() =>
                  router.replace({ pathname: "/(store-screens)/OrderTracking", params: { id: String(order.id) } })
                }
              />
              <SecondaryButton
                label="View order details"
                onPress={() =>
                  router.replace({ pathname: "/(store-screens)/OrderDetails", params: { id: String(order.id) } })
                }
              />
            </>
          )}
          {outcome === "FAILED" && !cancelled && order.can_pay && (
            <>
              <PrimaryButton
                icon="refresh"
                label={`Retry payment · ${formatINR(order.pricing.total)}`}
                onPress={() =>
                  router.replace({ pathname: "/(store-screens)/Payment", params: { id: String(order.id) } })
                }
              />
              <SecondaryButton
                label="View order details"
                onPress={() =>
                  router.replace({ pathname: "/(store-screens)/OrderDetails", params: { id: String(order.id) } })
                }
              />
            </>
          )}
          {outcome === "FAILED" && cancelled && (
            <PrimaryButton icon="cart-outline" label="Go to cart" onPress={() => router.replace("/(store)/cart")} />
          )}
          {outcome === "PENDING" && (
            <PrimaryButton icon="sync" label={checking ? "Checking…" : "Check status now"} onPress={checkNow} />
          )}
          <SecondaryButton label="Continue shopping" onPress={() => router.replace("/(store)/shop")} />
        </View>

        <Card>
          <CardTitle icon="book-outline" title="Order summary" />
          {order.items.map((i) => (
            <View key={i.product_id} style={styles.item}>
              <BookCover uri={i.cover_url} title={i.title} width={rem(3)} height={rem(4.3)} radius={6} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={styles.itemTitle}>
                  {i.title}
                </Text>
                <Text style={styles.muted}>
                  {i.quantity} × {formatINR(i.unit_price)}
                </Text>
              </View>
              <Text style={styles.itemTotal}>{formatINR(i.line_total)}</Text>
            </View>
          ))}
        </Card>

        <PriceSummary pricing={order.pricing} title="Payment summary" />

        <Card>
          <CardTitle icon="card-outline" title="Payment" />
          <SummaryLine label="Method" value={METHOD_LABEL[order.payment.method] ?? order.payment.method} />
          <SummaryLine
            label="Status"
            value={order.payment.status_label}
            valueColor={outcome === "SUCCESS" ? COLORS.green : outcome === "FAILED" ? COLORS.red : "#B7791F"}
          />
          {!!order.payment.transaction_id && (
            <SummaryLine label="Transaction ID" value={order.payment.transaction_id} />
          )}
          {!!order.payment.paid_at && <SummaryLine label="Paid on" value={formatDateTime(order.payment.paid_at)} />}
        </Card>

        <Card>
          <CardTitle icon="location-outline" title="Delivering to" />
          <Text style={styles.addressName}>{order.address.full_name}</Text>
          <Text style={styles.muted}>{addressLines(order.address)}</Text>
          <Text style={styles.muted}>📞 {order.address.phone}</Text>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const PrimaryButton = ({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) => (
  <TouchableOpacity style={styles.primary} onPress={onPress}>
    <Ionicons name={icon} size={18} color={COLORS.white} />
    <Text style={styles.primaryText}>{label}</Text>
  </TouchableOpacity>
);
const SecondaryButton = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <TouchableOpacity style={styles.secondary} onPress={onPress}>
    <Text style={styles.secondaryText}>{label}</Text>
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { paddingHorizontal: SPACING.md, gap: SPACING.md },
  hero: { alignItems: "center", paddingTop: SPACING.xl, gap: SPACING.sm },
  iconRing: {
    width: rem(7.5),
    height: rem(7.5),
    borderRadius: rem(3.75),
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.sm,
  },
  iconCircle: {
    width: rem(5.2),
    height: rem(5.2),
    borderRadius: rem(2.6),
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.5), color: COLORS.black, textAlign: "center" },
  message: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.88),
    color: COLORS.textMuted,
    textAlign: "center",
    lineHeight: rem(1.35),
    paddingHorizontal: SPACING.md,
  },
  orderChip: {
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 4,
  },
  orderChipText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.78), color: COLORS.text },
  actions: { gap: SPACING.sm },
  primary: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.95), color: COLORS.white },
  secondary: {
    borderRadius: 999,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.white,
  },
  secondaryText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9), color: COLORS.primary },
  item: { flexDirection: "row", alignItems: "center", gap: SPACING.sm + 4 },
  itemTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.black },
  itemTotal: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.85), color: COLORS.black },
  muted: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted, lineHeight: rem(1.15) },
  addressName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
});
