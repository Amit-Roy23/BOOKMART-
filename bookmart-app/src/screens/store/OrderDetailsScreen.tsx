import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi } from "@/api/store";
import { addressLines } from "@/components/store/AddressForm";
import {
  BookCover,
  BottomBar,
  Card,
  CardTitle,
  ErrorView,
  LoadingView,
  PriceSummary,
  StatusChip,
  SummaryLine,
  openProduct,
} from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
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
const CANCEL_REASONS = [
  "Ordered by mistake",
  "Found a better price",
  "Delivery is too slow",
  "Want to change the address",
  "Other",
];
const STEPS = ["CONFIRMED", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];

export default function OrderDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  const [otherReason, setOtherReason] = useState("");
  const {
    data: order,
    isLoading,
    error,
    refetch,
    isRefetching,
  } = useQuery({ queryKey: STORE_KEYS.order(id), queryFn: () => storeApi.order(id) });

  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  const cancel = useMutation({
    mutationFn: () => storeApi.cancelOrder(id, reason === "Other" ? otherReason.trim() || "Other" : reason),
    onSuccess: (updated) => {
      setCancelOpen(false);
      queryClient.setQueryData(STORE_KEYS.order(id), updated);
      queryClient.invalidateQueries({ queryKey: ["store"] });
      Alert.alert(
        "Order cancelled",
        updated.payment.status === "REFUNDED"
          ? `Your refund of ${formatINR(updated.pricing.total)} has been started. It reaches your account in 3–5 working days.`
          : "Your order has been cancelled."
      );
    },
    onError: (err) => {
      setCancelOpen(false);
      Alert.alert("Couldn't cancel", apiErrorMessage(err));
      refetch();
    },
  });

  const reorder = useMutation({
    mutationFn: () => storeApi.reorder(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["store"] });
      if (!res.added.length) Alert.alert("Not available", "None of these books are in stock right now.");
      else {
        if (res.skipped.length)
          Alert.alert(
            "Some books were skipped",
            `${res.skipped.join(", ")} ${res.skipped.length === 1 ? "is" : "are"} out of stock.`
          );
        router.push("/(store)/cart");
      }
    },
    onError: (err) => Alert.alert("Couldn't add to cart", apiErrorMessage(err)),
  });

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Order details" backButton />
        <LoadingView />
      </SafeAreaView>
    );
  }
  if (error || !order) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Order details" backButton />
        <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
      </SafeAreaView>
    );
  }

  const stepIndex = STEPS.indexOf(order.status);
  // Show per-seller packages only when the order is split, or comes from a marketplace seller.
  const multiSeller = (order.shipments?.length ?? 0) > 1 || !!order.shipments?.some((sh) => sh.seller.id !== null);
  const headline =
    order.status === "DELIVERED"
      ? `Delivered on ${formatDay(order.delivered_at)}`
      : order.status === "CANCELLED"
        ? order.cancel_reason || "This order was cancelled."
        : order.status === "PAYMENT_FAILED"
          ? "Payment failed. Retry before the payment window closes."
          : order.status === "PENDING_PAYMENT"
            ? "Waiting for payment."
            : `Arriving by ${formatDay(order.estimated_delivery)}`;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title="Order details" backButton />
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
        <Card>
          <View style={styles.topRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.orderNo}>Order #{order.order_number}</Text>
              <Text style={styles.muted}>Placed {formatDateTime(order.created_at)}</Text>
            </View>
            <StatusChip status={order.status} label={order.status_label} />
          </View>
          <Text
            style={[
              styles.headline,
              order.status === "CANCELLED" || order.status === "PAYMENT_FAILED" ? { color: COLORS.red } : null,
            ]}
          >
            {headline}
          </Text>
          {stepIndex >= 0 && (
            <>
              <View style={styles.progress}>
                {STEPS.map((s, i) => (
                  <View key={s} style={[styles.progressSeg, i <= stepIndex && { backgroundColor: COLORS.primary }]} />
                ))}
              </View>
              <TouchableOpacity
                style={styles.trackLink}
                onPress={() =>
                  router.push({ pathname: "/(store-screens)/OrderTracking", params: { id: String(order.id) } })
                }
              >
                <Ionicons name="navigate-outline" size={16} color={COLORS.primary} />
                <Text style={styles.link}>Track this order</Text>
                <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
              </TouchableOpacity>
            </>
          )}
        </Card>

        <Card>
          <CardTitle icon="book-outline" title={`Items (${order.items_count})`} />
          {order.items.map((i) => (
            <TouchableOpacity key={i.product_id} style={styles.item} onPress={() => openProduct(i.product_id)}>
              <BookCover uri={i.cover_url} title={i.title} width={rem(3.6)} height={rem(5.2)} radius={8} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={2} style={styles.itemTitle}>
                  {i.title}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {i.author} · {i.format === "HARDCOVER" ? "Hardcover" : "Paperback"}
                  {i.listing_type === "USED" ? ` · Pre-owned (${i.condition_label})` : ""}
                </Text>
                {multiSeller && !!i.seller_name && (
                  <Text numberOfLines={1} style={styles.muted}>
                    Sold by {i.seller_name}
                  </Text>
                )}
                {i.cancelled && <Text style={[styles.muted, { color: COLORS.red }]}>Cancelled by the seller</Text>}
                <Text style={styles.itemQty}>
                  Qty {i.quantity} × {formatINR(i.unit_price)}
                  {Number(i.mrp) > Number(i.unit_price) ? <Text style={styles.strike}> {formatINR(i.mrp)}</Text> : null}
                </Text>
              </View>
              <Text style={styles.itemTotal}>{formatINR(i.line_total)}</Text>
            </TouchableOpacity>
          ))}
        </Card>

        {multiSeller && (
          <Card>
            <CardTitle icon="cube-outline" title={`Shipments (${order.shipments!.length})`} />
            <Text style={styles.muted}>Your books come from different sellers and arrive in separate packages.</Text>
            {order.shipments!.map((sh) => (
              <View key={sh.id} style={{ gap: 2, paddingVertical: 6 }}>
                <SummaryLine
                  label={`${sh.seller.name} · ${sh.items_count} item${sh.items_count === 1 ? "" : "s"}`}
                  value={sh.status_label}
                />
                {!!sh.tracking_number && (
                  <Text style={styles.muted}>
                    {sh.courier} · {sh.tracking_number}
                  </Text>
                )}
                {!!sh.cancel_reason && <Text style={[styles.muted, { color: COLORS.red }]}>{sh.cancel_reason}</Text>}
              </View>
            ))}
          </Card>
        )}

        <PriceSummary pricing={order.pricing} />

        <Card>
          <CardTitle icon="card-outline" title="Payment" />
          <SummaryLine label="Method" value={METHOD_LABEL[order.payment.method] ?? order.payment.method} />
          <SummaryLine
            label="Status"
            value={order.payment.status_label}
            valueColor={
              order.payment.status === "SUCCESS"
                ? COLORS.green
                : order.payment.status === "FAILED"
                  ? COLORS.red
                  : undefined
            }
          />
          {!!order.payment.transaction_id && (
            <SummaryLine label="Transaction ID" value={order.payment.transaction_id} />
          )}
          {!!order.payment.paid_at && <SummaryLine label="Paid on" value={formatDateTime(order.payment.paid_at)} />}
          {!!order.payment.refunded_at && (
            <SummaryLine label="Refund started" value={formatDateTime(order.payment.refunded_at)} />
          )}
          {!!order.payment.failure_reason && order.status === "PAYMENT_FAILED" && (
            <Text style={styles.fail}>{order.payment.failure_reason}</Text>
          )}
        </Card>

        <Card>
          <CardTitle icon="location-outline" title="Delivery address" />
          <Text style={styles.addressName}>
            {order.address.full_name} <Text style={styles.muted}>· {order.address.address_type}</Text>
          </Text>
          <Text style={styles.muted}>{addressLines(order.address)}</Text>
          <Text style={styles.muted}>📞 {order.address.phone}</Text>
        </Card>

        <Card>
          <CardTitle icon="time-outline" title="Order activity" />
          {[...order.timeline].reverse().map((t, i) => (
            <View key={`${t.status}-${t.at}`} style={styles.event}>
              <View style={[styles.eventDot, i === 0 && { backgroundColor: COLORS.primary }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.eventTitle}>{t.label}</Text>
                {!!t.note && <Text style={styles.muted}>{t.note}</Text>}
                <Text style={styles.eventTime}>{formatDateTime(t.at)}</Text>
              </View>
            </View>
          ))}
        </Card>

        <TouchableOpacity style={styles.help} onPress={() => router.push("/(screens)/HelpSupport")}>
          <Ionicons name="help-circle-outline" size={20} color={COLORS.primary} />
          <Text style={[styles.link, { flex: 1 }]}>Need help with this order?</Text>
          <Ionicons name="chevron-forward" size={18} color={COLORS.primary} />
        </TouchableOpacity>
      </ScrollView>

      {(order.can_pay || order.can_cancel || order.status === "DELIVERED" || order.status === "CANCELLED") && (
        <BottomBar bottomInset={insets.bottom}>
          {order.can_cancel && (
            <TouchableOpacity style={styles.outlineBtn} onPress={() => setCancelOpen(true)}>
              <Text style={[styles.outlineText, { color: COLORS.red }]}>Cancel order</Text>
            </TouchableOpacity>
          )}
          {order.can_pay ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => router.push({ pathname: "/(store-screens)/Payment", params: { id: String(order.id) } })}
            >
              <Text style={styles.primaryText}>{order.status === "PAYMENT_FAILED" ? "Retry payment" : "Pay now"}</Text>
            </TouchableOpacity>
          ) : order.status === "DELIVERED" || order.status === "CANCELLED" ? (
            <TouchableOpacity style={styles.primaryBtn} disabled={reorder.isPending} onPress={() => reorder.mutate()}>
              <Text style={styles.primaryText}>{reorder.isPending ? "Adding…" : "Buy again"}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() =>
                router.push({ pathname: "/(store-screens)/OrderTracking", params: { id: String(order.id) } })
              }
            >
              <Text style={styles.primaryText}>Track order</Text>
            </TouchableOpacity>
          )}
        </BottomBar>
      )}

      <Modal visible={cancelOpen} transparent animationType="fade" onRequestClose={() => setCancelOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setCancelOpen(false)}>
          <Pressable style={styles.dialog}>
            <Text style={styles.dialogTitle}>Cancel this order?</Text>
            <Text style={styles.muted}>
              {order.payment.status === "SUCCESS"
                ? `You'll get a full refund of ${formatINR(order.pricing.total)} to your original payment method.`
                : "Nothing has been charged for this order."}
            </Text>
            <Text style={[styles.itemTitle, { marginTop: SPACING.sm }]}>Reason</Text>
            {CANCEL_REASONS.map((r) => (
              <TouchableOpacity key={r} style={styles.reason} onPress={() => setReason(r)}>
                <Ionicons
                  name={reason === r ? "radio-button-on" : "radio-button-off"}
                  size={18}
                  color={COLORS.primary}
                />
                <Text style={styles.reasonText}>{r}</Text>
              </TouchableOpacity>
            ))}
            {reason === "Other" && (
              <TextInput
                value={otherReason}
                onChangeText={setOtherReason}
                placeholder="Tell us more (optional)"
                placeholderTextColor={COLORS.textMuted}
                maxLength={200}
                style={styles.reasonInput}
              />
            )}
            <View style={styles.dialogActions}>
              <TouchableOpacity style={[styles.outlineBtn, { flex: 1 }]} onPress={() => setCancelOpen(false)}>
                <Text style={styles.outlineText}>Keep order</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: COLORS.red }]}
                disabled={cancel.isPending}
                onPress={() => cancel.mutate()}
              >
                <Text style={styles.primaryText}>{cancel.isPending ? "Cancelling…" : "Cancel order"}</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.md },
  topRow: { flexDirection: "row", alignItems: "flex-start", gap: SPACING.sm },
  orderNo: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1), color: COLORS.black },
  headline: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9), color: COLORS.primary },
  progress: { flexDirection: "row", gap: 4 },
  progressSeg: { flex: 1, height: 6, borderRadius: 3, backgroundColor: COLORS.grayLight },
  trackLink: { flexDirection: "row", alignItems: "center", gap: 6 },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.primary },
  muted: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted, lineHeight: rem(1.15) },
  item: { flexDirection: "row", alignItems: "center", gap: SPACING.sm + 4 },
  itemTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.black },
  itemQty: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.text },
  strike: { fontFamily: FONTS.manrope.regular, color: COLORS.textMuted, textDecorationLine: "line-through" },
  itemTotal: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.88), color: COLORS.black },
  fail: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.red },
  addressName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
  event: { flexDirection: "row", gap: SPACING.sm + 4 },
  eventDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.grayHeavvy, marginTop: 5 },
  eventTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.black },
  eventTime: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.7), color: COLORS.textMuted, marginTop: 2 },
  help: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: SPACING.md,
  },
  outlineBtn: {
    borderWidth: 1.5,
    borderColor: COLORS.grayHeavvy,
    borderRadius: 999,
    height: 48,
    paddingHorizontal: SPACING.md,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.text },
  primaryBtn: {
    flex: 1,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.md,
  },
  primaryText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9), color: COLORS.white },
  backdrop: { flex: 1, backgroundColor: COLORS.completeTransparency, justifyContent: "center", padding: SPACING.lg },
  dialog: { backgroundColor: COLORS.white, borderRadius: 22, padding: SPACING.lg, gap: 6 },
  dialogTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.black },
  reason: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  reasonText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.text },
  reasonInput: {
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.85),
    color: COLORS.black,
  },
  dialogActions: { flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.md },
});
