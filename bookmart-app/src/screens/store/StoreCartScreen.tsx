import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useState } from "react";
import { Alert, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type Cart } from "@/api/store";
import {
  BookCover,
  EmptyState,
  ErrorView,
  LoadingView,
  PriceRow,
  PriceSummary,
  QtyStepper,
  openProduct,
} from "@/components/store/StoreUI";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

export default function StoreCartScreen() {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<number | null>(null);
  const {
    data: cart,
    isLoading,
    error,
    refetch,
    isRefetching,
  } = useQuery({ queryKey: STORE_KEYS.cart, queryFn: storeApi.cart });

  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  const applyCart = (next: Cart) => {
    queryClient.setQueryData(STORE_KEYS.cart, next);
    queryClient.invalidateQueries({ queryKey: STORE_KEYS.home });
  };

  const changeQty = useMutation({
    mutationFn: ({ productId, quantity }: { productId: number; quantity: number }) =>
      storeApi.setCartQuantity(productId, quantity),
    onMutate: ({ productId }) => setBusyId(productId),
    onSuccess: applyCart,
    onError: (err) => Alert.alert("Couldn't update quantity", apiErrorMessage(err)),
    onSettled: () => setBusyId(null),
  });

  const remove = useMutation({
    mutationFn: (productId: number) => storeApi.removeFromCart(productId),
    onMutate: (productId) => setBusyId(productId),
    onSuccess: applyCart,
    onError: (err) => Alert.alert("Couldn't remove", apiErrorMessage(err)),
    onSettled: () => setBusyId(null),
  });

  const confirmRemove = (productId: number, title: string) =>
    Alert.alert("Remove from cart?", title, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => remove.mutate(productId) },
    ]);

  const freeAbove = Number(cart?.free_delivery_above ?? 499);
  const toFree = Number(cart?.amount_to_free_delivery ?? 0);
  const progress = cart && freeAbove > 0 ? Math.min(1, Number(cart.subtotal) / freeAbove) : 0;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>My Cart</Text>
        {!!cart?.items_count && <Text style={styles.headerCount}>{cart.items_count} items</Text>}
      </View>

      {isLoading ? (
        <LoadingView />
      ) : error || !cart ? (
        <ErrorView message={apiErrorMessage(error)} onRetry={refetch} />
      ) : cart.items.length === 0 ? (
        <EmptyState
          icon="cart-outline"
          title="Your cart is empty"
          message="Browse bestsellers and add the books you love."
          action="Start shopping"
          onAction={() => router.push("/(store)/shop")}
        />
      ) : (
        <>
          <FlatList
            data={cart.items}
            keyExtractor={(l) => String(l.product.id)}
            contentContainerStyle={styles.list}
            refreshControl={
              <RefreshControl
                refreshing={isRefetching}
                onRefresh={() => void refetch()}
                tintColor={COLORS.primary}
                colors={[COLORS.primary]}
              />
            }
            ListHeaderComponent={
              <View style={styles.freeBox}>
                <View style={styles.freeRow}>
                  <Ionicons name="bicycle" size={18} color={toFree > 0 ? COLORS.primary : COLORS.green} />
                  <Text style={styles.freeText}>
                    {toFree > 0 ? (
                      <>
                        Add <Text style={{ fontFamily: FONTS.manrope.bold }}>{formatINR(toFree)}</Text> more for FREE
                        delivery
                      </>
                    ) : (
                      "Yay! You get FREE delivery"
                    )}
                  </Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${progress * 100}%`, backgroundColor: toFree > 0 ? COLORS.primary : COLORS.green },
                    ]}
                  />
                </View>
              </View>
            }
            renderItem={({ item }) => (
              <View style={[styles.line, !!item.issue && styles.lineIssue]}>
                <TouchableOpacity onPress={() => openProduct(item.product.id)}>
                  <BookCover
                    uri={item.product.cover_url}
                    title={item.product.title}
                    width={rem(4.6)}
                    height={rem(6.6)}
                  />
                </TouchableOpacity>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text numberOfLines={2} style={styles.lineTitle}>
                    {item.product.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.lineAuthor}>
                    {item.product.author}
                  </Text>
                  <PriceRow
                    price={item.product.price}
                    mrp={item.product.mrp}
                    discount={item.product.discount_percentage}
                    size="sm"
                  />
                  {item.issue ? (
                    <Text style={styles.issue}>{item.issue}</Text>
                  ) : (
                    item.product.low_stock && <Text style={styles.low}>Only {item.product.stock} left</Text>
                  )}
                  <View style={styles.lineActions}>
                    {item.available_quantity > 0 ? (
                      <QtyStepper
                        value={Math.min(item.quantity, Math.max(item.available_quantity, 1))}
                        max={Math.min(10, item.available_quantity)}
                        busy={busyId === item.product.id}
                        onChange={(quantity) => changeQty.mutate({ productId: item.product.id, quantity })}
                      />
                    ) : (
                      <View />
                    )}
                    {item.issue && item.available_quantity > 0 && item.quantity > item.available_quantity && (
                      <TouchableOpacity
                        onPress={() =>
                          changeQty.mutate({ productId: item.product.id, quantity: item.available_quantity })
                        }
                      >
                        <Text style={styles.fix}>Set to {item.available_quantity}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => confirmRemove(item.product.id, item.product.title)} hitSlop={8}>
                      <Ionicons name="trash-outline" size={20} color={COLORS.red} />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}
            ListFooterComponent={<View style={{ marginTop: SPACING.sm }}>{<PriceSummary pricing={cart} />}</View>}
          />
          <View style={styles.checkoutBar}>
            <View style={{ flex: 1 }}>
              <Text style={styles.total}>{formatINR(cart.total)}</Text>
              <Text style={styles.totalHint}>{cart.has_issues ? "Fix the items marked in red" : "Total to pay"}</Text>
            </View>
            <TouchableOpacity
              disabled={!cart.can_checkout}
              style={[styles.checkoutBtn, !cart.can_checkout && { backgroundColor: COLORS.grayHeavvy }]}
              onPress={() => router.push("/(store-screens)/Checkout")}
            >
              <Text style={styles.checkoutText}>Checkout</Text>
              <Ionicons name="arrow-forward" size={18} color={COLORS.white} />
            </TouchableOpacity>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
  },
  headerTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.35), color: COLORS.black },
  headerCount: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.textMuted },
  list: { paddingHorizontal: SPACING.md, paddingBottom: rem(12), gap: SPACING.sm + 4 },
  freeBox: { backgroundColor: COLORS.white, borderRadius: 16, padding: SPACING.md, gap: SPACING.sm },
  freeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  freeText: { flex: 1, fontFamily: FONTS.manrope.medium, fontSize: rem(0.82), color: COLORS.text },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.grayLight, overflow: "hidden" },
  progressFill: { height: 6, borderRadius: 3 },
  line: {
    flexDirection: "row",
    gap: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: SPACING.sm + 4,
  },
  lineIssue: { borderWidth: 1, borderColor: COLORS.red },
  lineTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
  lineAuthor: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.75), color: COLORS.textMuted },
  issue: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.75), color: COLORS.red },
  low: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: "#B7791F" },
  lineActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
    gap: SPACING.sm,
  },
  fix: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.75), color: COLORS.primary },
  checkoutBar: {
    position: "absolute",
    left: SPACING.md,
    right: SPACING.md,
    bottom: rem(6.2),
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderRadius: 20,
    padding: SPACING.sm + 4,
    paddingLeft: SPACING.md,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  total: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.black },
  totalHint: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.72), color: COLORS.textMuted },
  checkoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    paddingHorizontal: SPACING.lg,
    height: 48,
  },
  checkoutText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.95), color: COLORS.white },
});
