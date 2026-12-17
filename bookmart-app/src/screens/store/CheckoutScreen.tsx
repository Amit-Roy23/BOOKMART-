import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type Address, type PaymentMethod, type Pricing } from "@/api/store";
import { AddressFormModal, addressLines } from "@/components/store/AddressForm";
import {
  BookCover,
  BottomBar,
  Card,
  CardTitle,
  ErrorView,
  LoadingView,
  PriceSummary,
} from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const FREE_DELIVERY_ABOVE = 499;
const DELIVERY_FEE = 40;
const COD_LIMIT = 5000;

export const PAYMENT_OPTIONS: {
  key: PaymentMethod;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "UPI", title: "UPI", subtitle: "Google Pay, PhonePe, Paytm & more", icon: "phone-portrait-outline" },
  { key: "CARD", title: "Credit / Debit card", subtitle: "Visa, Mastercard, RuPay", icon: "card-outline" },
  { key: "NETBANKING", title: "Netbanking", subtitle: "All major banks", icon: "business-outline" },
  {
    key: "COD",
    title: "Cash on delivery",
    subtitle: `Pay when it arrives (up to ${formatINR(COD_LIMIT)})`,
    icon: "cash-outline",
  },
];

interface Line {
  product_id: number;
  title: string;
  author: string;
  cover_url: string | null;
  price: number;
  mrp: number;
  quantity: number;
}

function computePricing(lines: Line[]): Pricing {
  const subtotal = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const mrp = lines.reduce((s, l) => s + l.mrp * l.quantity, 0);
  const delivery = subtotal === 0 || subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
  return {
    items_count: lines.reduce((n, l) => n + l.quantity, 0),
    mrp_total: String(mrp),
    subtotal: String(subtotal),
    savings: String(mrp - subtotal),
    delivery_fee: String(delivery),
    total: String(subtotal + delivery),
    amount_to_free_delivery: String(
      subtotal > 0 && subtotal < FREE_DELIVERY_ABOVE ? FREE_DELIVERY_ABOVE - subtotal : 0
    ),
    free_delivery_above: String(FREE_DELIVERY_ABOVE),
  };
}

export default function CheckoutScreen() {
  const { buyNow } = useLocalSearchParams<{ buyNow?: string }>();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const buyNowItems: { product_id: number; quantity: number }[] | null = useMemo(() => {
    try {
      return buyNow ? JSON.parse(buyNow) : null;
    } catch {
      return null;
    }
  }, [buyNow]);

  const [addressId, setAddressId] = useState<number | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("COD");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Address | null>(null);
  const [showAll, setShowAll] = useState(false);

  const addressesQuery = useQuery({ queryKey: STORE_KEYS.addresses, queryFn: storeApi.addresses });
  const cartQuery = useQuery({ queryKey: STORE_KEYS.cart, queryFn: storeApi.cart, enabled: !buyNowItems });
  const productQueries = useQueries({
    queries: (buyNowItems ?? []).map((i) => ({
      queryKey: STORE_KEYS.product(i.product_id),
      queryFn: () => storeApi.product(i.product_id),
    })),
  });

  const addresses = addressesQuery.data ?? [];
  useEffect(() => {
    if (addressId === null && addresses.length) setAddressId((addresses.find((a) => a.is_default) ?? addresses[0]).id);
  }, [addresses, addressId]);
  const selected = addresses.find((a) => a.id === addressId) ?? null;

  const lines: Line[] = useMemo(() => {
    if (buyNowItems) {
      return productQueries
        .map((q, i) => (q.data ? { ...q.data, quantity: buyNowItems[i].quantity } : null))
        .filter(Boolean)
        .map((p) => ({
          product_id: p!.id,
          title: p!.title,
          author: p!.author,
          cover_url: p!.cover_url,
          price: Number(p!.price),
          mrp: Number(p!.mrp ?? p!.price),
          quantity: p!.quantity,
        }));
    }
    return (cartQuery.data?.items ?? [])
      .filter((l) => !l.issue)
      .map((l) => ({
        product_id: l.product.id,
        title: l.product.title,
        author: l.product.author,
        cover_url: l.product.cover_url,
        price: Number(l.product.price),
        mrp: Number(l.product.mrp ?? l.product.price),
        quantity: l.quantity,
      }));
  }, [buyNowItems, productQueries, cartQuery.data]);
  const pricing = computePricing(lines);
  const loading = addressesQuery.isLoading || cartQuery.isLoading || productQueries.some((q) => q.isLoading);
  // The server decides which payment methods are live. Until online payments
  // are connected to a real gateway, production builds offer cash on delivery only.
  const configQuery = useQuery({ queryKey: STORE_KEYS.config, queryFn: storeApi.config, staleTime: 5 * 60_000 });
  const allowedMethods = configQuery.data?.payment_methods ?? ["COD"];
  const paymentOptions = PAYMENT_OPTIONS.filter((o) => allowedMethods.includes(o.key));
  const codAllowed = Number(pricing.total) <= COD_LIMIT;
  const usable = paymentOptions.filter((o) => o.key !== "COD" || codAllowed);
  const noMethod = !loading && lines.length > 0 && usable.length === 0;
  useEffect(() => {
    if (usable.length && !usable.some((o) => o.key === method)) setMethod(usable[0].key);
  }, [usable, method]);

  const placeOrder = useMutation({
    mutationFn: () =>
      storeApi.createOrder({ address_id: addressId!, payment_method: method, items: buyNowItems ?? undefined }),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ["store"] });
      if (order.status === "CONFIRMED" || order.status === "CANCELLED") {
        router.replace({
          pathname: "/(store-screens)/OrderResult",
          params: { id: String(order.id), result: order.status === "CONFIRMED" ? "SUCCESS" : "FAILED" },
        });
      } else {
        router.replace({ pathname: "/(store-screens)/Payment", params: { id: String(order.id), method } });
      }
    },
    onError: (err) => Alert.alert("Couldn't place the order", apiErrorMessage(err)),
  });

  const loadError = addressesQuery.error || cartQuery.error || productQueries.find((q) => q.error)?.error;

  const submit = () => {
    if (!selected) {
      setEditing(null);
      setFormOpen(true);
      return;
    }
    if (!lines.length) {
      Alert.alert("Nothing to order", "Your cart is empty.");
      return;
    }
    if (noMethod) {
      Alert.alert(
        "Order is above the cash on delivery limit",
        `Cash on delivery is available for orders up to ${formatINR(COD_LIMIT)}. Please remove a few items and try again.`
      );
      return;
    }
    placeOrder.mutate();
  };

  const visibleAddresses = showAll
    ? addresses
    : addresses.filter((a) => a.id === addressId).concat(addresses.length && !selected ? [addresses[0]] : []);

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title="Checkout" backButton />
      <View style={styles.steps}>
        {["Address", "Payment", "Done"].map((s, i) => (
          <React.Fragment key={s}>
            <View style={styles.step}>
              <View style={[styles.stepDot, i === 0 && styles.stepDotActive]}>
                <Text style={[styles.stepNum, i === 0 && { color: COLORS.white }]}>{i + 1}</Text>
              </View>
              <Text style={[styles.stepLabel, i === 0 && { color: COLORS.primary }]}>{s}</Text>
            </View>
            {i < 2 && <View style={styles.stepLine} />}
          </React.Fragment>
        ))}
      </View>

      {loading ? (
        <LoadingView />
      ) : loadError ? (
        <ErrorView
          message={apiErrorMessage(loadError)}
          onRetry={() => queryClient.invalidateQueries({ queryKey: ["store"] })}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Card>
            <CardTitle
              icon="location-outline"
              title="Deliver to"
              right={
                addresses.length > 1 ? (
                  <TouchableOpacity onPress={() => setShowAll(!showAll)}>
                    <Text style={styles.link}>{showAll ? "Done" : "Change"}</Text>
                  </TouchableOpacity>
                ) : undefined
              }
            />
            {addresses.length === 0 ? (
              <Text style={styles.muted}>Add an address so we know where to deliver.</Text>
            ) : (
              visibleAddresses.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  activeOpacity={0.8}
                  onPress={() => {
                    setAddressId(a.id);
                    setShowAll(false);
                  }}
                  style={[styles.address, a.id === addressId && styles.addressActive]}
                >
                  <Ionicons
                    name={a.id === addressId ? "radio-button-on" : "radio-button-off"}
                    size={20}
                    color={COLORS.primary}
                  />
                  <View style={{ flex: 1 }}>
                    <View style={styles.addressTop}>
                      <Text style={styles.addressName}>{a.full_name}</Text>
                      <View style={styles.typeTag}>
                        <Text style={styles.typeTagText}>{a.address_type}</Text>
                      </View>
                    </View>
                    <Text style={styles.addressText}>{addressLines(a)}</Text>
                    <Text style={styles.addressText}>📞 {a.phone}</Text>
                  </View>
                  <TouchableOpacity
                    hitSlop={8}
                    onPress={() => {
                      setEditing(a);
                      setFormOpen(true);
                    }}
                  >
                    <Ionicons name="create-outline" size={20} color={COLORS.textMuted} />
                  </TouchableOpacity>
                </TouchableOpacity>
              ))
            )}
            <TouchableOpacity
              style={styles.addAddress}
              onPress={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Ionicons name="add-circle-outline" size={20} color={COLORS.primary} />
              <Text style={styles.link}>Add a new address</Text>
            </TouchableOpacity>
          </Card>

          <Card>
            <CardTitle icon="book-outline" title={`Order summary (${pricing.items_count})`} />
            {lines.map((l) => (
              <View key={l.product_id} style={styles.item}>
                <BookCover uri={l.cover_url} title={l.title} width={rem(3)} height={rem(4.3)} radius={6} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.itemTitle}>
                    {l.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.muted}>
                    {l.author}
                  </Text>
                  <Text style={styles.itemQty}>
                    {l.quantity} × {formatINR(l.price)}
                  </Text>
                </View>
                <Text style={styles.itemTotal}>{formatINR(l.price * l.quantity)}</Text>
              </View>
            ))}
          </Card>

          <Card>
            <CardTitle icon="wallet-outline" title="Payment method" />
            {noMethod && (
              <Text style={[styles.muted, { color: COLORS.red, marginBottom: 6 }]}>
                Cash on delivery is available for orders up to {formatINR(COD_LIMIT)}. Please reduce your order to
                continue.
              </Text>
            )}
            {paymentOptions.map((o) => {
              const disabled = o.key === "COD" && !codAllowed;
              const active = method === o.key;
              return (
                <TouchableOpacity
                  key={o.key}
                  disabled={disabled}
                  onPress={() => setMethod(o.key)}
                  style={[styles.method, active && styles.methodActive, disabled && { opacity: 0.45 }]}
                >
                  <View style={[styles.methodIcon, active && { backgroundColor: COLORS.primary }]}>
                    <Ionicons name={o.icon} size={18} color={active ? COLORS.white : COLORS.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.methodTitle}>{o.title}</Text>
                    <Text style={styles.muted}>
                      {disabled ? `Not available above ${formatINR(COD_LIMIT)}` : o.subtitle}
                    </Text>
                  </View>
                  <Ionicons name={active ? "radio-button-on" : "radio-button-off"} size={20} color={COLORS.primary} />
                </TouchableOpacity>
              );
            })}
          </Card>

          <PriceSummary pricing={pricing} />
          <View style={styles.secure}>
            <Ionicons name="lock-closed" size={14} color={COLORS.textMuted} />
            <Text style={styles.muted}>
              {configQuery.data?.test_payments
                ? "Payments are secure. You can cancel before your order ships."
                : "You can cancel before your order ships."}
            </Text>
          </View>
        </ScrollView>
      )}

      <BottomBar bottomInset={insets.bottom}>
        <View style={{ flex: 1 }}>
          <Text style={styles.total}>{formatINR(pricing.total)}</Text>
          <Text style={styles.muted}>{method === "COD" ? "Pay on delivery" : "Pay on the next step"}</Text>
        </View>
        <TouchableOpacity
          disabled={placeOrder.isPending || loading || !lines.length || (!!selected && noMethod)}
          onPress={submit}
          style={[
            styles.placeBtn,
            (placeOrder.isPending || !lines.length || (!!selected && noMethod)) && { opacity: 0.6 },
          ]}
        >
          <Text style={styles.placeText}>
            {placeOrder.isPending
              ? "Placing…"
              : selected
                ? method === "COD"
                  ? "Place order"
                  : "Continue to pay"
                : "Add address"}
          </Text>
        </TouchableOpacity>
      </BottomBar>

      <AddressFormModal
        visible={formOpen}
        initial={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(a) => {
          setFormOpen(false);
          setAddressId(a.id);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  steps: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.xl,
    marginTop: -SPACING.sm,
    marginBottom: SPACING.md,
  },
  step: { alignItems: "center", gap: 4 },
  stepDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
  },
  stepDotActive: { backgroundColor: COLORS.primary },
  stepNum: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.72), color: COLORS.primary },
  stepLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.7), color: COLORS.textMuted },
  stepLine: { flex: 1, height: 1.5, backgroundColor: COLORS.darkerTeal, marginHorizontal: 6, marginBottom: 16 },
  content: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.md },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  muted: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.75), color: COLORS.textMuted },
  address: {
    flexDirection: "row",
    gap: SPACING.sm + 4,
    padding: SPACING.sm + 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
  },
  addressActive: { borderColor: COLORS.primary, backgroundColor: COLORS.secondary },
  addressTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  addressName: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
  typeTag: {
    backgroundColor: COLORS.white,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  typeTagText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.6), color: COLORS.primary },
  addressText: {
    fontFamily: FONTS.manrope.regular,
    fontSize: rem(0.78),
    color: COLORS.text,
    marginTop: 2,
    lineHeight: rem(1.15),
  },
  addAddress: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 4 },
  item: { flexDirection: "row", alignItems: "center", gap: SPACING.sm + 4 },
  itemTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.black },
  itemQty: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: COLORS.text, marginTop: 2 },
  itemTotal: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.85), color: COLORS.black },
  method: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 4,
    padding: SPACING.sm + 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
  },
  methodActive: { borderColor: COLORS.primary, backgroundColor: COLORS.secondary },
  methodIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  methodTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.black },
  secure: { flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center" },
  total: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.2), color: COLORS.black },
  placeBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    height: 50,
    paddingHorizontal: SPACING.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  placeText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.95), color: COLORS.white },
});
