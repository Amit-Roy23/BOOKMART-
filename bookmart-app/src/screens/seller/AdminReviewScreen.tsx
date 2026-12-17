import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { router, useFocusEffect } from "expo-router";
import React, { memo, useCallback, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type ReviewRow } from "@/api/seller";
import { Pill, Tabs, s } from "@/components/seller/SellerUI";
import { BookCover, EmptyState, ErrorView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

export const REQUEST_LABEL: Record<string, string> = {
  LISTING_REVIEW: "Listing review",
  APPEAL: "Appeal",
  EVIDENCE: "Evidence",
  REVERIFICATION: "Re-verification",
  CATALOGUE_CORRECTION: "Catalogue correction",
};

export default function AdminReviewScreen() {
  const [queue, setQueue] = useState("all");
  const summary = useQuery({ queryKey: SELLER_KEYS.reviewSummary, queryFn: sellerApi.reviewSummary });
  const q = useInfiniteQuery({
    queryKey: SELLER_KEYS.reviewQueue(queue),
    queryFn: ({ pageParam }) => sellerApi.reviewQueue(queue, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const refetchAll = useCallback(() => {
    void summary.refetch();
    void q.refetch();
  }, [summary.refetch, q.refetch]);
  useFocusEffect(refetchAll);
  const rows = q.data?.pages.flatMap((p) => p.results) ?? [];
  const tabs = (summary.data?.queues ?? [{ key: "all", label: "All pending", count: null }]).map((x) => ({
    key: x.key,
    label: x.label,
    count: x.count ?? undefined,
  }));

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Review queue" backButton />
      {summary.data && (
        <View style={st.stats}>
          <Text style={s.hint}>
            Sellers {summary.data.sellers.total} · new {summary.data.sellers.new} · suspended{" "}
            {summary.data.sellers.suspended}
          </Text>
          <TouchableOpacity onPress={() => router.push("/(seller)/AdminSellers")}>
            <Text style={st.link}>Manage sellers</Text>
          </TouchableOpacity>
        </View>
      )}
      <Tabs tabs={tabs} value={queue} onChange={setQueue} />
      {q.isError ? (
        <ErrorView message={apiErrorMessage(q.error)} onRetry={refetchAll} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => String(r.id)}
          contentContainerStyle={[s.content, { paddingTop: SPACING.sm }]}
          refreshControl={
            <RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={refetchAll} />
          }
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => <ReviewCard row={item} />}
          ListEmptyComponent={
            q.isLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} />
            ) : (
              <EmptyState icon="checkmark-done-outline" title="Queue is clear" message="Nothing waiting here." />
            )
          }
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} /> : undefined}
        />
      )}
    </SafeAreaView>
  );
}

const ReviewCard = memo(({ row }: { row: ReviewRow }) => {
  const l = row.listing;
  const overdue = row.status === "OPEN" && row.age_hours >= 48;
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      style={st.card}
      onPress={() => router.push({ pathname: "/(seller)/AdminReviewDetail", params: { id: String(row.id) } })}
    >
      <BookCover uri={l?.cover_url ?? null} title={l?.title ?? "?"} width={rem(3.2)} height={rem(4.6)} radius={6} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={[s.row, { flexWrap: "wrap", gap: 6 }]}>
          <Pill text={REQUEST_LABEL[row.type] ?? row.type} />
          {row.origin === "BULK" && <Pill text="Bulk" color={COLORS.blue} bg={COLORS.blueLight} />}
          {row.in_review_by_other && <Pill text="Opened by another admin" color="#B7791F" bg={COLORS.yellowlight} />}
        </View>
        <Text style={st.title} numberOfLines={2}>
          {l?.title ?? "Listing removed"}
        </Text>
        <Text style={s.hint} numberOfLines={1}>
          {l
            ? `${l.listing_type === "USED" ? l.condition_label : "New"} · ${l.price ? formatINR(l.price) : "—"} · qty ${l.stock}`
            : ""}
        </Text>
        <Text style={s.hint} numberOfLines={1}>
          {row.seller?.store_name ?? "—"} · {row.seller?.trust_level ?? ""}
        </Text>
        {row.flags.length > 0 && (
          <Text style={st.flags} numberOfLines={2}>
            {row.flags.map((f) => f.label).join(" · ")}
          </Text>
        )}
        <Text style={[s.hint, overdue && { color: COLORS.red }]}>
          {row.status === "OPEN"
            ? `Waiting ${row.age_hours < 1 ? "<1" : Math.round(row.age_hours)}h`
            : `${row.decision ?? row.status} · ${formatDateTime(row.decided_at)}`}
        </Text>
      </View>
    </TouchableOpacity>
  );
});

const st = StyleSheet.create({
  stats: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.md,
    paddingBottom: 4,
  },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.78), color: COLORS.primary },
  card: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 12,
    marginBottom: SPACING.sm,
  },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.88), color: COLORS.black },
  flags: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: "#B7791F" },
});
