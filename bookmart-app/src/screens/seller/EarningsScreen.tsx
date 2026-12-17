import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import React from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi } from "@/api/seller";
import { Note, Pill, PrimaryButton, Section, s } from "@/components/seller/SellerUI";
import { EmptyState, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { apiErrorMessage, formatDate, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const STATE = {
  AVAILABLE: { label: "Available", color: COLORS.green, bg: COLORS.greenlight },
  ON_HOLD: { label: "On hold", color: "#B7791F", bg: COLORS.yellowlight },
  IN_PROGRESS: { label: "Order in progress", color: COLORS.blue, bg: COLORS.blueLight },
};

export default function EarningsScreen() {
  const q = useQuery({ queryKey: SELLER_KEYS.earnings, queryFn: sellerApi.earnings });
  if (q.isLoading) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Earnings" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const e = q.data;

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Earnings" backButton />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
      >
        <View style={st.hero}>
          <Text style={st.heroLabel}>Available for payout</Text>
          <Text style={st.heroValue}>{formatINR(e.available)}</Text>
          <View style={[s.row, { marginTop: 8 }]}>
            <View style={{ flex: 1 }}>
              <Text style={st.heroLabel}>On hold</Text>
              <Text style={st.heroSmall}>{formatINR(e.on_hold)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.heroLabel}>Orders in progress</Text>
              <Text style={st.heroSmall}>{formatINR(e.in_progress)}</Text>
            </View>
          </View>
        </View>

        {!e.has_payout_method && (
          <Note kind="warn" title="No payout method" text="Add a bank account or UPI ID so we can pay you.">
            <PrimaryButton
              title="Add payout details"
              variant="outline"
              onPress={() => router.push("/(seller)/Settings")}
            />
          </Note>
        )}

        <Section title="How payouts work" icon="information-circle-outline">
          <Text style={s.body}>
            • Bookmart keeps a {e.fee_percent}% fee on each sale.{"\n"}• Money is held for {e.hold_days} days after
            delivery to cover returns.{"\n"}• After that it becomes available and is paid to your payout method.
          </Text>
        </Section>

        <Section title="Sales" icon="receipt-outline">
          {e.lines.length === 0 ? (
            <EmptyState icon="wallet-outline" title="No sales yet" message="Your earnings appear here once you sell." />
          ) : (
            e.lines.map((l) => {
              const sc = STATE[l.state];
              return (
                <TouchableOpacity
                  key={`${l.order_id}`}
                  style={st.line}
                  onPress={() => router.push({ pathname: "/(seller)/Order", params: { id: String(l.order_id) } })}
                >
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={st.title}>#{l.order_number}</Text>
                    <Text style={s.hint}>
                      {formatDate(l.date)} · {l.status_label}
                    </Text>
                    <Text style={s.hint}>
                      {formatINR(l.gross)} − fee {formatINR(l.fee)}
                    </Text>
                    {l.state === "ON_HOLD" && l.release_at && (
                      <Text style={s.hint}>Available on {formatDate(l.release_at)}</Text>
                    )}
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 4 }}>
                    <Text style={st.net}>{formatINR(l.net)}</Text>
                    <Pill text={sc.label} color={sc.color} bg={sc.bg} />
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  hero: { backgroundColor: COLORS.primary, borderRadius: 18, padding: 18, gap: 2 },
  heroLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: "rgba(255,255,255,0.8)" },
  heroValue: { fontFamily: FONTS.montserrat.extraBold, fontSize: rem(1.8), color: COLORS.white },
  heroSmall: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1), color: COLORS.white },
  line: {
    flexDirection: "row",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.grayLight,
  },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  net: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
});
