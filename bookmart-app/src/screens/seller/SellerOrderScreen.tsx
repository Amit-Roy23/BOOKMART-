import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type SellerOrder } from "@/api/seller";
import {
  CheckRow,
  Chips,
  Field,
  KV,
  Note,
  Pill,
  PrimaryButton,
  Section,
  confirm,
  s,
} from "@/components/seller/SellerUI";
import { BookCover, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { statusColors } from "@/screens/seller/SellerOrdersScreen";
import { apiErrorMessage, apiFieldErrors, formatDateTime, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const COURIERS = ["Delhivery", "Blue Dart", "DTDC", "India Post", "Ekart", "Xpressbees", "Shadowfax"];
const CANCEL_REASONS = ["Book is out of stock", "Book is damaged", "Cannot ship to this address", "Pricing error"];

export default function SellerOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: SELLER_KEYS.order(id), queryFn: () => sellerApi.order(id) });
  const [mode, setMode] = useState<null | "ship" | "cancel">(null);
  const [courier, setCourier] = useState("");
  const [tracking, setTracking] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const act = useMutation({
    mutationFn: (input: { action: "pack" | "ship" | "deliver" | "cancel"; body?: Record<string, unknown> }) =>
      sellerApi.orderAction(Number(id), input.action, input.body),
    onSuccess: (o: SellerOrder) => {
      queryClient.setQueryData(SELLER_KEYS.order(id), o);
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      setMode(null);
      setErrors({});
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).some((k) => k !== "message")) Alert.alert("Couldn't update", apiErrorMessage(err));
    },
  });

  if (q.isLoading) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Order" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const o = q.data;
  const c = statusColors(o.status);
  const a = o.address;

  const ship = () => {
    const e: Record<string, string> = {};
    if (courier.trim().length < 2) e.courier = "Enter the courier name.";
    if (!/^[A-Za-z0-9-]{5,40}$/.test(tracking.trim()))
      e.tracking_number = "Enter the tracking / AWB number (5–40 letters or digits).";
    if (!confirmed) e.package_confirmed = "Confirm the final package weight and size match the listing.";
    setErrors(e);
    if (!Object.keys(e).length)
      act.mutate({
        action: "ship",
        body: { courier: courier.trim(), tracking_number: tracking.trim(), package_confirmed: true },
      });
  };
  const cancel = () => {
    if (reason.trim().length < 5) return setErrors({ reason: "Tell the buyer why (at least 5 characters)." });
    act.mutate({ action: "cancel", body: { reason: reason.trim() } });
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title={`Order #${o.order_number}`} backButton />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Section>
          <View style={[s.row, { justifyContent: "space-between" }]}>
            <Pill text={o.status_label} color={c.color} bg={c.bg} />
            <Text style={s.hint}>Placed {formatDateTime(o.placed_at)}</Text>
          </View>
          {o.dispatch_by && ["CONFIRMED", "PACKED"].includes(o.status) && (
            <Note
              kind={o.is_overdue ? "error" : "info"}
              text={`${o.is_overdue ? "Past the dispatch time — ship as soon as possible." : "Ship by"} ${formatDateTime(o.dispatch_by)}.`}
            />
          )}
          {o.status === "CANCELLED" && !!o.cancel_reason && <Note kind="error" text={o.cancel_reason} />}
        </Section>

        <Section title={`Items (${o.items_count})`} icon="book-outline">
          {o.items.map((it) => (
            <View key={it.product_id} style={s.row}>
              <BookCover uri={it.cover_url} title={it.title} width={rem(3)} height={rem(4.3)} radius={6} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={st.title} numberOfLines={2}>
                  {it.title}
                </Text>
                <Text style={s.hint}>
                  {it.condition_label}
                  {it.sku ? ` · SKU ${it.sku}` : ""}
                </Text>
                <Text style={s.hint}>
                  {it.quantity} × {formatINR(it.unit_price)}
                </Text>
              </View>
              <Text style={st.title}>{formatINR(it.line_total)}</Text>
            </View>
          ))}
          <KV k="Your shipment total" v={formatINR(o.total)} bold />
          <KV k="Payment" v={o.payment_label} />
        </Section>

        <Section title="Ship to" icon="location-outline">
          <Text style={s.body}>{a.full_name}</Text>
          <Text style={s.hint}>
            {[a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`].filter(Boolean).join(", ")}
          </Text>
          <TouchableOpacity style={s.row} onPress={() => Linking.openURL(`tel:${a.phone}`)}>
            <Ionicons name="call-outline" size={16} color={COLORS.primary} />
            <Text style={st.link}>{a.phone}</Text>
          </TouchableOpacity>
        </Section>

        {(o.courier || o.tracking_number) && (
          <Section title="Shipping" icon="car-outline">
            <KV k="Courier" v={o.courier} />
            <KV k="Tracking" v={o.tracking_number} />
          </Section>
        )}

        {mode === "ship" && (
          <Section title="Ship this order" icon="send-outline">
            <Chips
              label="Courier"
              options={COURIERS.map((x) => ({ value: x, label: x }))}
              value={COURIERS.includes(courier) ? courier : null}
              onChange={(v) => {
                setCourier(v);
                setErrors((e) => ({ ...e, courier: "" }));
              }}
            />
            <Field label="Courier name" required value={courier} onChangeText={setCourier} error={errors.courier} />
            <Field
              label="Tracking / AWB number"
              required
              value={tracking}
              onChangeText={(v) => setTracking(v.replace(/[^A-Za-z0-9-]/g, ""))}
              autoCapitalize="characters"
              maxLength={40}
              error={errors.tracking_number}
            />
            <CheckRow
              checked={confirmed}
              onToggle={() => setConfirmed(!confirmed)}
              title="The package is sealed and its weight and size match the listing"
              error={errors.package_confirmed}
            />
            <View style={s.row}>
              <PrimaryButton title="Back" variant="outline" style={{ flex: 1 }} onPress={() => setMode(null)} />
              <PrimaryButton title="Mark shipped" style={{ flex: 2 }} loading={act.isPending} onPress={ship} />
            </View>
          </Section>
        )}

        {mode === "cancel" && (
          <Section title="Cancel your part of the order" icon="close-circle-outline">
            <Note
              kind="warn"
              text="The buyer is refunded for these items. Frequent cancellations lower your seller rating."
            />
            <Chips
              options={CANCEL_REASONS.map((x) => ({ value: x, label: x }))}
              value={CANCEL_REASONS.includes(reason) ? reason : null}
              onChange={(v) => {
                setReason(v);
                setErrors({});
              }}
            />
            <Field
              label="Reason for the buyer"
              required
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={200}
              error={errors.reason}
            />
            <View style={s.row}>
              <PrimaryButton title="Back" variant="outline" style={{ flex: 1 }} onPress={() => setMode(null)} />
              <PrimaryButton title="Cancel order" danger style={{ flex: 2 }} loading={act.isPending} onPress={cancel} />
            </View>
          </Section>
        )}

        {!mode && (
          <View style={{ gap: SPACING.sm }}>
            {o.can_pack && (
              <PrimaryButton
                title="Mark as packed"
                icon="cube-outline"
                loading={act.isPending}
                onPress={() => act.mutate({ action: "pack" })}
              />
            )}
            {o.can_ship && <PrimaryButton title="Ship order" icon="send-outline" onPress={() => setMode("ship")} />}
            {o.can_deliver && (
              <PrimaryButton
                title="Mark as delivered"
                icon="checkmark-done-outline"
                variant="outline"
                loading={act.isPending}
                onPress={async () => {
                  if (
                    await confirm("Mark as delivered?", "Only do this when the courier confirms delivery.", "Delivered")
                  )
                    act.mutate({ action: "deliver" });
                }}
              />
            )}
            {o.can_cancel && (
              <PrimaryButton title="Cancel order" variant="ghost" danger onPress={() => setMode("cancel")} />
            )}
          </View>
        )}

        {o.timeline.length > 0 && (
          <Section title="Timeline" icon="time-outline">
            {[...o.timeline].reverse().map((t, i) => (
              <View key={i} style={st.tl}>
                <View style={[st.dot, i === 0 && { backgroundColor: COLORS.primary }]} />
                <View style={{ flex: 1 }}>
                  <Text style={st.title}>{t.label}</Text>
                  {!!t.note && <Text style={s.hint}>{t.note}</Text>}
                  <Text style={s.hint}>{formatDateTime(t.at)}</Text>
                </View>
              </View>
            ))}
          </Section>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  link: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.primary },
  tl: { flexDirection: "row", gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.grayLight, marginTop: 4 },
});
