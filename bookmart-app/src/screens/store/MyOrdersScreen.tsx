import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type OrderSummary } from "@/api/store";
import { BookCover, EmptyState, ErrorView, LoadingView, StatusChip } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDate, formatDay, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "delivered", label: "Delivered" },
  { key: "cancelled", label: "Cancelled" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

const openOrder = (id: number) =>
  router.push({ pathname: "/(store-screens)/OrderDetails", params: { id: String(id) } });

function OrderCard({ order }: { order: OrderSummary }) {
  const extra = order.items_count - order.preview_items.reduce((n, i) => n + i.quantity, 0);
  const subtitle =
    order.status === "DELIVERED"
      ? `Delivered on ${formatDate(order.delivered_at)}`
      : order.can_track && order.estimated_delivery
        ? `Arriving by ${formatDay(order.estimated_delivery)}`
        : order.status === "PAYMENT_FAILED"
          ? "Payment failed. Retry to confirm your order."
          : order.status === "PENDING_PAYMENT"
            ? "Complete payment to confirm your order."
            : `Placed on ${formatDate(order.created_at)}`;
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={() => openOrder(order.id)} style={styles.card}>
      <View style={styles.cardTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.orderNo}>#{order.order_number}</Text>
          <Text style={styles.date}>{formatDate(order.created_at)}</Text>
        </View>
        <StatusChip status={order.status} label={order.status_label} />
      </View>
      <View style={styles.covers}>
        {order.preview_items.map((i, idx) => (
          <View key={idx} style={{ marginLeft: idx ? -rem(1) : 0 }}>
            <BookCover uri={i.cover_url} title={i.title} width={rem(3.2)} height={rem(4.6)} radius={6} />
          </View>
        ))}
        <View style={{ flex: 1, marginLeft: SPACING.sm + 4 }}>
          <Text numberOfLines={2} style={styles.titles}>
            {order.preview_items.map((i) => i.title).join(", ")}
            {extra > 0 ? ` +${extra} more` : ""}
          </Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
      </View>
      <View style={styles.cardBottom}>
        <View>
          <Text style={styles.total}>{formatINR(order.total)}</Text>
          <Text style={styles.date}>
            {order.items_count} {order.items_count === 1 ? "item" : "items"} · {order.payment_status_label}
          </Text>
        </View>
        {order.can_pay ? (
          <TouchableOpacity
            style={styles.action}
            onPress={() => router.push({ pathname: "/(store-screens)/Payment", params: { id: String(order.id) } })}
          >
            <Text style={styles.actionText}>Pay now</Text>
          </TouchableOpacity>
        ) : order.can_track ? (
          <TouchableOpacity
            style={styles.actionOutline}
            onPress={() =>
              router.push({ pathname: "/(store-screens)/OrderTracking", params: { id: String(order.id) } })
            }
          >
            <Ionicons name="navigate-outline" size={14} color={COLORS.primary} />
            <Text style={styles.actionOutlineText}>Track</Text>
          </TouchableOpacity>
        ) : (
          <Ionicons name="chevron-forward" size={20} color={COLORS.textMuted} />
        )}
      </View>
    </TouchableOpacity>
  );
}

export default function MyOrdersScreen({ showBack = false }: { showBack?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const query = useInfiniteQuery({
    queryKey: STORE_KEYS.orders(filter),
    queryFn: ({ pageParam }) => storeApi.orders({ status: filter, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );
  const orders = query.data?.pages.flatMap((p) => p.results) ?? [];

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      {showBack ? (
        <Header title="My Orders" backButton />
      ) : (
        <View style={styles.header}>
          <Text style={styles.headerTitle}>My Orders</Text>
          <TouchableOpacity style={styles.requestLink} onPress={() => router.push("/(store-screens)/RequestBook")}>
            <Ionicons name="book-outline" size={16} color={COLORS.primary} />
            <Text style={styles.requestLinkText}>Book requests</Text>
          </TouchableOpacity>
        </View>
      )}
      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <TouchableOpacity
            key={f.key}
            onPress={() => setFilter(f.key)}
            style={[styles.filter, filter === f.key && styles.filterActive]}
          >
            <Text style={[styles.filterText, filter === f.key && { color: COLORS.white }]}>{f.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {query.isLoading ? (
        <LoadingView />
      ) : query.error ? (
        <ErrorView message={apiErrorMessage(query.error)} onRetry={refetch} />
      ) : (
        <FlatList
          data={orders}
          keyExtractor={(o) => String(o.id)}
          renderItem={({ item }) => <OrderCard order={item} />}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={query.isRefetching && !query.isFetchingNextPage}
              onRefresh={() => void refetch()}
              tintColor={COLORS.primary}
              colors={[COLORS.primary]}
            />
          }
          onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            query.isFetchingNextPage ? (
              <ActivityIndicator color={COLORS.primary} style={{ margin: SPACING.md }} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="receipt-outline"
              title={filter === "all" ? "No orders yet" : `No ${filter} orders`}
              message={filter === "all" ? "Books you buy from the Bookmart Store show up here." : undefined}
              action="Browse the store"
              onAction={() => router.push("/(store)/shop")}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: SPACING.md, paddingVertical: SPACING.md },
  headerTitle: { flex: 1, fontFamily: FONTS.montserrat.bold, fontSize: rem(1.35), color: COLORS.black },
  requestLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  requestLinkText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.75), color: COLORS.primary },
  filters: { flexDirection: "row", gap: SPACING.sm, paddingHorizontal: SPACING.md, marginBottom: SPACING.sm + 4 },
  filter: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  filterActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  filterText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.text },
  list: { paddingHorizontal: SPACING.md, paddingBottom: rem(7), gap: SPACING.sm + 4, flexGrow: 1 },
  card: { backgroundColor: COLORS.white, borderRadius: 18, padding: SPACING.md, gap: SPACING.sm + 4 },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: SPACING.sm },
  orderNo: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.88), color: COLORS.black },
  date: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.72), color: COLORS.textMuted, marginTop: 2 },
  covers: { flexDirection: "row", alignItems: "center" },
  titles: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.black },
  subtitle: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), color: COLORS.primary, marginTop: 4 },
  cardBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: COLORS.grayLight,
    paddingTop: SPACING.sm + 4,
  },
  total: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1), color: COLORS.black },
  action: { backgroundColor: COLORS.primary, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  actionText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.white },
  actionOutline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  actionOutlineText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
});
