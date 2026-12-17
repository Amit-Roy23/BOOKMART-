import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type PayInput, type PaymentMethod } from "@/api/store";
import { BottomBar, Card, CardTitle, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";
import { PAYMENT_OPTIONS } from "./CheckoutScreen";

const BANKS = [
  { key: "SBI", label: "State Bank of India" },
  { key: "HDFC", label: "HDFC Bank" },
  { key: "ICICI", label: "ICICI Bank" },
  { key: "AXIS", label: "Axis Bank" },
  { key: "KOTAK", label: "Kotak Mahindra Bank" },
  { key: "PNB", label: "Punjab National Bank" },
  { key: "BOB", label: "Bank of Baroda" },
  { key: "OTHER", label: "Other bank" },
];
const UPI_APPS = ["okaxis", "oksbi", "okhdfcbank", "ybl", "paytm"];

function luhn(num: string): boolean {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = Number(num[num.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const formatCardNumber = (v: string) =>
  v
    .replace(/\D/g, "")
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
const formatExpiry = (v: string) => {
  const d = v.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
};

function useCountdown(deadline?: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  if (!deadline) return null;
  const left = Math.max(0, new Date(deadline).getTime() - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}:${String(s).padStart(2, "0")}` };
}

export default function PaymentScreen() {
  const params = useLocalSearchParams<{ id: string; method?: string }>();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const {
    data: order,
    isLoading,
    error,
    refetch,
  } = useQuery({ queryKey: STORE_KEYS.order(params.id), queryFn: () => storeApi.order(params.id) });

  const [method, setMethod] = useState<PaymentMethod>((params.method as PaymentMethod) || "UPI");
  const [upi, setUpi] = useState("");
  const [card, setCard] = useState({ card_number: "", expiry: "", cvv: "", name_on_card: "" });
  const [bank, setBank] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showTest, setShowTest] = useState(false);
  const { data: config } = useQuery({ queryKey: STORE_KEYS.config, queryFn: storeApi.config, staleTime: 5 * 60_000 });
  const allowedMethods = config?.payment_methods ?? ["COD"];
  useEffect(() => {
    if (config && !config.payment_methods.includes(method)) setMethod("COD");
  }, [config, method]);
  const countdown = useCountdown(order?.payment.pay_before);

  useEffect(() => {
    if (order && params.method !== "COD" && order.payment.method && !params.method) setMethod(order.payment.method);
  }, [order, params.method]);

  // Already paid / cancelled: nothing to pay here.
  useEffect(() => {
    if (order && !order.can_pay) {
      router.replace({
        pathname: "/(store-screens)/OrderResult",
        params: {
          id: String(order.id),
          result:
            order.status === "CANCELLED" || order.status === "PAYMENT_FAILED"
              ? "FAILED"
              : order.status === "PENDING_PAYMENT"
                ? "PENDING"
                : "SUCCESS",
        },
      });
    }
  }, [order]);

  const pay = useMutation({
    mutationFn: (input: PayInput) => storeApi.pay(params.id, input),
    onSuccess: ({ result, order: updated }) => {
      queryClient.setQueryData(STORE_KEYS.order(params.id), updated);
      queryClient.invalidateQueries({ queryKey: ["store"] });
      router.replace({ pathname: "/(store-screens)/OrderResult", params: { id: params.id, result } });
    },
    onError: (err) => {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!Object.keys(fields).length) Alert.alert("Payment couldn't start", apiErrorMessage(err));
      refetch();
    },
  });

  const validate = (): PayInput | null => {
    const e: Record<string, string> = {};
    let input: PayInput = { payment_method: method };
    if (method === "UPI") {
      if (!/^[a-z0-9._-]{1,256}@[a-z][a-z0-9]{1,64}$/i.test(upi.trim()))
        e.upi_id = "Enter a valid UPI ID, e.g. name@okbank.";
      input = { ...input, upi_id: upi.trim() };
    } else if (method === "CARD") {
      const digits = card.card_number.replace(/\s/g, "");
      if (!/^\d{13,19}$/.test(digits) || !luhn(digits)) e.card_number = "Enter a valid card number.";
      const m = /^(\d{2})\/(\d{2})$/.exec(card.expiry);
      if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) e.expiry = "Use MM/YY.";
      else if (new Date(2000 + Number(m[2]), Number(m[1]), 1) <= new Date()) e.expiry = "Card has expired.";
      if (!/^\d{3,4}$/.test(card.cvv)) e.cvv = "3 or 4 digits.";
      if (!card.name_on_card.trim()) e.name_on_card = "Enter the name on the card.";
      input = { ...input, card: { ...card, card_number: digits } };
    } else if (method === "NETBANKING") {
      if (!bank) e.bank = "Choose your bank.";
      input = { ...input, bank };
    }
    setErrors(e);
    return Object.keys(e).length ? null : input;
  };

  const submit = () => {
    const input = validate();
    if (input) pay.mutate(input);
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Payment" backButton />
        <LoadingView />
      </SafeAreaView>
    );
  }
  if (error || !order) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="Payment" backButton />
        <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
      </SafeAreaView>
    );
  }

  const codAllowed = Number(order.pricing.total) <= 5000;
  const expired = countdown?.left === 0;

  const input = (
    key: string,
    value: string,
    onChange: (v: string) => void,
    props: Partial<React.ComponentProps<typeof TextInput>> = {}
  ) => (
    <View style={{ flex: 1 }}>
      <TextInput
        value={value}
        onChangeText={(v) => {
          onChange(v);
          if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
        }}
        placeholderTextColor={COLORS.textMuted}
        style={[styles.input, !!errors[key] && { borderColor: COLORS.red }]}
        {...props}
      />
      {!!errors[key] && <Text style={styles.error}>{errors[key]}</Text>}
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header
        title="Payment"
        backButton
        onPress={() => router.replace({ pathname: "/(store-screens)/OrderDetails", params: { id: String(order.id) } })}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.amountCard}>
            <Text style={styles.amountLabel}>Amount to pay</Text>
            <Text style={styles.amount}>{formatINR(order.pricing.total)}</Text>
            <Text style={styles.amountSub}>
              Order {order.order_number} · {order.items_count} {order.items_count === 1 ? "book" : "books"}
            </Text>
            {countdown && (
              <View style={styles.timer}>
                <Ionicons name="time-outline" size={14} color={expired ? COLORS.red : COLORS.white} />
                <Text style={[styles.timerText, expired && { color: COLORS.red }]}>
                  {expired ? "Payment window closed" : `Complete payment in ${countdown.text}`}
                </Text>
              </View>
            )}
          </View>

          {order.status === "PAYMENT_FAILED" && !!order.payment.failure_reason && (
            <View style={styles.failBanner}>
              <Ionicons name="alert-circle" size={18} color={COLORS.red} />
              <View style={{ flex: 1 }}>
                <Text style={styles.failTitle}>Last attempt failed</Text>
                <Text style={styles.failText}>
                  {order.payment.failure_reason} {order.payment.attempts_left}{" "}
                  {order.payment.attempts_left === 1 ? "try" : "tries"} left. Try again or use another method.
                </Text>
              </View>
            </View>
          )}

          <Card>
            <CardTitle icon="wallet-outline" title="Pay with" />
            <View style={styles.tabs}>
              {PAYMENT_OPTIONS.filter((o) => allowedMethods.includes(o.key) && (o.key !== "COD" || codAllowed)).map(
                (o) => (
                  <TouchableOpacity
                    key={o.key}
                    onPress={() => setMethod(o.key)}
                    style={[styles.tab, method === o.key && styles.tabActive]}
                  >
                    <Ionicons name={o.icon} size={18} color={method === o.key ? COLORS.white : COLORS.primary} />
                    <Text style={[styles.tabText, method === o.key && { color: COLORS.white }]}>
                      {o.key === "NETBANKING" ? "Bank" : o.key === "CARD" ? "Card" : o.key === "COD" ? "Cash" : "UPI"}
                    </Text>
                  </TouchableOpacity>
                )
              )}
            </View>

            {method === "UPI" && (
              <View style={{ gap: SPACING.sm }}>
                <Text style={styles.label}>UPI ID</Text>
                {input("upi_id", upi, setUpi, {
                  placeholder: "yourname@okbank",
                  autoCapitalize: "none",
                  keyboardType: "email-address",
                  autoCorrect: false,
                })}
                <View style={styles.handles}>
                  {UPI_APPS.map((h) => (
                    <TouchableOpacity
                      key={h}
                      style={styles.handle}
                      onPress={() => setUpi(`${upi.split("@")[0] || ""}@${h}`)}
                    >
                      <Text style={styles.handleText}>@{h}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.hint}>You'll approve the payment in your UPI app.</Text>
              </View>
            )}

            {method === "CARD" && (
              <View style={{ gap: SPACING.sm }}>
                <Text style={styles.label}>Card number</Text>
                {input("card_number", card.card_number, (v) => setCard({ ...card, card_number: formatCardNumber(v) }), {
                  placeholder: "1234 5678 9012 3456",
                  keyboardType: "number-pad",
                  maxLength: 23,
                })}
                <View style={{ flexDirection: "row", gap: SPACING.sm + 4 }}>
                  <View style={{ flex: 1, gap: SPACING.sm }}>
                    <Text style={styles.label}>Expiry</Text>
                    {input("expiry", card.expiry, (v) => setCard({ ...card, expiry: formatExpiry(v) }), {
                      placeholder: "MM/YY",
                      keyboardType: "number-pad",
                      maxLength: 5,
                    })}
                  </View>
                  <View style={{ flex: 1, gap: SPACING.sm }}>
                    <Text style={styles.label}>CVV</Text>
                    {input("cvv", card.cvv, (v) => setCard({ ...card, cvv: v.replace(/\D/g, "").slice(0, 4) }), {
                      placeholder: "•••",
                      keyboardType: "number-pad",
                      secureTextEntry: true,
                      maxLength: 4,
                    })}
                  </View>
                </View>
                <Text style={styles.label}>Name on card</Text>
                {input("name_on_card", card.name_on_card, (v) => setCard({ ...card, name_on_card: v }), {
                  placeholder: "As printed on the card",
                  autoCapitalize: "characters",
                })}
              </View>
            )}

            {method === "NETBANKING" && (
              <View style={styles.banks}>
                {BANKS.map((b) => (
                  <TouchableOpacity
                    key={b.key}
                    onPress={() => {
                      setBank(b.key);
                      setErrors({});
                    }}
                    style={[styles.bank, bank === b.key && styles.bankActive]}
                  >
                    <Ionicons
                      name="business-outline"
                      size={16}
                      color={bank === b.key ? COLORS.white : COLORS.primary}
                    />
                    <Text numberOfLines={1} style={[styles.bankText, bank === b.key && { color: COLORS.white }]}>
                      {b.label}
                    </Text>
                  </TouchableOpacity>
                ))}
                {!!errors.bank && <Text style={styles.error}>{errors.bank}</Text>}
              </View>
            )}

            {method === "COD" && (
              <View style={styles.codBox}>
                <Ionicons name="cash-outline" size={22} color={COLORS.primary} />
                <Text style={[styles.hint, { flex: 1 }]}>
                  Pay {formatINR(order.pricing.total)} in cash or UPI when your books arrive. Your order is confirmed
                  right away.
                </Text>
              </View>
            )}
          </Card>

          {config?.test_payments && (
            <TouchableOpacity style={styles.testToggle} onPress={() => setShowTest(!showTest)}>
              <Ionicons name="flask-outline" size={16} color={COLORS.textMuted} />
              <Text style={styles.testToggleText}>Test mode: how to try each result</Text>
              <Ionicons name={showTest ? "chevron-up" : "chevron-down"} size={16} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}
          {config?.test_payments && showTest && (
            <View style={styles.testBox}>
              <Text style={styles.testLine}>✅ Success: any valid UPI ID, card 4111 1111 1111 1111, or any bank</Text>
              <Text style={styles.testLine}>❌ Failure: UPI failure@bookmart, or card 4000 0000 0000 0002</Text>
              <Text style={styles.testLine}>
                ⏳ Pending: UPI pending@bookmart, card 4000 0000 0000 0077, or "Other bank" (confirms in ~20 s)
              </Text>
              <Text style={styles.testLine}>Cards: any future expiry, any CVV.</Text>
            </View>
          )}

          <View style={styles.secure}>
            <Ionicons name="shield-checkmark" size={14} color={COLORS.green} />
            <Text style={styles.hint}>Secured payment · Bookmart never stores your card details</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <BottomBar bottomInset={insets.bottom}>
        <TouchableOpacity
          disabled={pay.isPending || expired}
          onPress={submit}
          style={[styles.payBtn, (pay.isPending || expired) && { opacity: 0.6 }]}
        >
          <Ionicons name="lock-closed" size={16} color={COLORS.white} />
          <Text style={styles.payText}>
            {pay.isPending
              ? "Processing…"
              : method === "COD"
                ? "Confirm cash on delivery"
                : `Pay ${formatINR(order.pricing.total)}`}
          </Text>
        </TouchableOpacity>
      </BottomBar>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.md },
  amountCard: { backgroundColor: COLORS.primary, borderRadius: 22, padding: SPACING.lg, alignItems: "center", gap: 4 },
  amountLabel: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.8), color: "rgba(255,255,255,0.85)" },
  amount: { fontFamily: FONTS.montserrat.bold, fontSize: rem(2), color: COLORS.white },
  amountSub: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.78), color: "rgba(255,255,255,0.85)" },
  timer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: SPACING.sm,
    backgroundColor: "rgba(255,255,255,0.18)",
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  timerText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.75), color: COLORS.white },
  failBanner: {
    flexDirection: "row",
    gap: SPACING.sm,
    backgroundColor: COLORS.redLight,
    borderRadius: 14,
    padding: SPACING.sm + 4,
  },
  failTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.red },
  failText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.78), color: COLORS.text, marginTop: 2 },
  tabs: { flexDirection: "row", gap: SPACING.sm, marginBottom: SPACING.sm },
  tab: {
    flex: 1,
    alignItems: "center",
    gap: 3,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  tabActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.72), color: COLORS.primary },
  label: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.text },
  input: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === "ios" ? 13 : 10,
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.92),
    color: COLORS.black,
  },
  error: { color: COLORS.red, fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), marginTop: 4 },
  handles: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  handle: { backgroundColor: COLORS.secondary, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  handleText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: COLORS.primary },
  hint: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.75), color: COLORS.textMuted },
  banks: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm },
  bank: {
    width: "48%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  bankActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  bankText: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: COLORS.text },
  codBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 4,
    backgroundColor: COLORS.secondary,
    borderRadius: 14,
    padding: SPACING.sm + 4,
  },
  testToggle: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  testToggleText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.textMuted },
  testBox: { backgroundColor: COLORS.yellowlight, borderRadius: 14, padding: SPACING.sm + 4, gap: 4 },
  testLine: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), color: COLORS.text },
  secure: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  payBtn: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  payText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(1), color: COLORS.white },
});
