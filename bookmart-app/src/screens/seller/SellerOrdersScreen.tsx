import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { memo, useCallback, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type SellerOrder, type SellerOrderTab } from "@/api/seller";
import { Pill, Tabs, s } from "@/components/seller/SellerUI";
import { BookCover, EmptyState, ErrorView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const TABS: { key: SellerOrderTab; label: string }[] = [
  { key: "to_pack", label: "To pack" },
  { key: "to_ship", label: "To ship" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
];

const EMPTY: Record<SellerOrderTab, string> = {
  to_pack: "No new orders to pack.",
  to_ship: "Nothing packed and waiting for pickup.",
  shipped: "No orders on the way.",
  delivered: "No delivered orders yet.",
  cancelled: "No cancelled orders.",
  all: "Orders for your books will appear here.",
};

export const statusColors = (status: string) =>
  status === "DELIVERED"
    ? { color: COLORS.green, bg: COLORS.greenlight }
    : status === "CANCELLED"
      ? { color: COLORS.red, bg: COLORS.redLight }
      : status === "CONFIRMED"
        ? { color: "#B7791F", bg: COLORS.yellowlight }
        : { color: COLORS.blue, bg: COLORS.blueLight };

export default function SellerOrdersScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<SellerOrderTab>(
    (TABS.find((t) => t.key === params.tab)?.key ?? "to_pack") as SellerOrderTab
  );
  const q = useInfiniteQuery({
    queryKey: SELLER_KEYS.orders(tab),
    queryFn: ({ pageParam }) => sellerApi.orders({ status: tab, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const { refetch } = q;
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );
  const rows = q.data?.pages.flatMap((p) => p.results) ?? [];

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Orders" backButton />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {q.isError ? (
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => refetch()} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(o) => String(o.shipment_id)}
          contentContainerStyle={[s.content, { paddingTop: SPACING.sm }]}
          refreshControl={
            <RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void refetch()} />
          }
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => <OrderCard order={item} />}
          ListEmptyComponent={
            q.isLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} />
            ) : (
              <EmptyState icon="cube-outline" title="No orders" message={EMPTY[tab]} />
            )
          }
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} /> : undefined}
        />
      )}
    </SafeAreaView>
  );
}

const OrderCard = memo(({ order }: { order: SellerOrder }) => {
  const c = statusColors(order.status);
  const first = order.items[0];
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      style={st.card}
      onPress={() => router.push({ pathname: "/(seller)/Order", params: { id: String(order.order_id) } })}
    >
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={st.number}>#{order.order_number}</Text>
        <Pill text={order.status_label} color={c.color} bg={c.bg} />
      </View>
      {first && (
        <View style={s.row}>
          <BookCover uri={first.cover_url} title={first.title} width={rem(2.8)} height={rem(4)} radius={6} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={st.title} numberOfLines={2}>
              {first.title}
            </Text>
            <Text style={s.hint}>
              Qty {first.quantity} · {first.condition_label}
              {order.items.length > 1 ? ` · +${order.items.length - 1} more` : ""}
            </Text>
          </View>
          <Text style={st.total}>{formatINR(order.total)}</Text>
        </View>
      )}
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={s.hint}>
          {order.address.city} · {order.payment_label}
        </Text>
        {order.dispatch_by && ["CONFIRMED", "PACKED"].includes(order.status) && (
          <View style={s.row}>
            <Ionicons name="time-outline" size={14} color={order.is_overdue ? COLORS.red : COLORS.textMuted} />
            <Text style={[s.hint, order.is_overdue && { color: COLORS.red }]}>
              {order.is_overdue ? "Overdue · " : "Ship by "}
              {formatDateTime(order.dispatch_by)}
            </Text>
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
});

const st = StyleSheet.create({
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 14, gap: 10, marginBottom: SPACING.sm },
  number: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.85), color: COLORS.black },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  total: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.9), color: COLORS.black },
});
