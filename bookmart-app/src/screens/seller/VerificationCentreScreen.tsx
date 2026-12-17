import { useQuery } from "@tanstack/react-query";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type SellerListing, type TrustLevel } from "@/api/seller";
import { KV, ListingRow, Note, Pill, Section, s } from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { apiErrorMessage, formatDateTime } from "@/utils/format";

const TRUST: Record<TrustLevel, { label: string; text: string }> = {
  NEW: {
    label: "New seller",
    text: "Your first listings are checked by our team before they go live. After 5 approved listings, simple listings with a matched ISBN go live automatically.",
  },
  STANDARD: {
    label: "Standard seller",
    text: "New books with a matched ISBN go live automatically. Used books, non-ISBN books and anything unusual are still reviewed.",
  },
  TRUSTED: {
    label: "Trusted seller",
    text: "Most listings go live automatically. We may still spot-check listings at random.",
  },
};

const DECISION: Record<string, { label: string; color: string; bg: string }> = {
  APPROVE: { label: "Approved", color: COLORS.green, bg: COLORS.greenlight },
  CHANGES_REQUIRED: { label: "Changes requested", color: "#B7791F", bg: COLORS.yellowlight },
  REJECT: { label: "Rejected", color: COLORS.red, bg: COLORS.redLight },
};

export default function VerificationCentreScreen() {
  const q = useQuery({ queryKey: SELLER_KEYS.verification, queryFn: sellerApi.verification });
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
        <Header title="Verification centre" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => refetch()} />
      </SafeAreaView>
    );
  const d = q.data;
  const open = (l: SellerListing) => router.push({ pathname: "/(seller)/Listing", params: { id: String(l.id) } });
  const trust = TRUST[d.trust_level];

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Verification centre" backButton />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void refetch()} />}
      >
        <Section title={trust.label} icon="shield-checkmark-outline">
          <Text style={s.body}>{trust.text}</Text>
        </Section>

        <Section
          title="Needs your action"
          icon="alert-circle-outline"
          subtitle="Bookmart asked for changes or documents. Fix and resubmit."
        >
          {d.need_action.length ? (
            d.need_action.map((l) => <ListingRow key={l.id} item={l} onPress={() => open(l)} />)
          ) : (
            <Note kind="success" text="Nothing needs your action." />
          )}
        </Section>

        <Section title="In review" icon="hourglass-outline" subtitle="Usually decided within 24–48 hours.">
          {d.in_review.length ? (
            d.in_review.map((l) => <ListingRow key={l.id} item={l} onPress={() => open(l)} />)
          ) : (
            <Text style={s.hint}>No listings waiting for review.</Text>
          )}
        </Section>

        {d.rejected.length > 0 && (
          <Section title="Rejected" icon="close-circle-outline" subtitle="Open one to see why, or to appeal.">
            {d.rejected.map((l) => (
              <ListingRow key={l.id} item={l} onPress={() => open(l)} />
            ))}
          </Section>
        )}

        {d.history.length > 0 && (
          <Section title="Recent decisions" icon="time-outline">
            {d.history.map((h) => {
              const dec = DECISION[h.decision] ?? { label: h.decision, color: COLORS.text, bg: COLORS.background };
              return (
                <View key={h.id} style={{ gap: 4, paddingVertical: 6 }}>
                  <View style={[s.row, { justifyContent: "space-between" }]}>
                    <Text
                      style={[s.body, { flex: 1 }]}
                      numberOfLines={1}
                      onPress={() =>
                        router.push({ pathname: "/(seller)/Listing", params: { id: String(h.listing_id) } })
                      }
                    >
                      {h.title}
                    </Text>
                    <Pill text={dec.label} color={dec.color} bg={dec.bg} />
                  </View>
                  {!!h.reason && <Text style={s.hint}>{h.reason}</Text>}
                  <KV
                    k={h.type === "CATALOGUE_CORRECTION" ? "Catalogue correction" : "Listing review"}
                    v={formatDateTime(h.decided_at)}
                  />
                </View>
              );
            })}
          </Section>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
