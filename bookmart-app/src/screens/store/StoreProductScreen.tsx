import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useState } from "react";
import { Image } from "expo-image";
import { Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi } from "@/api/store";
import {
  BookCover,
  BottomBar,
  Card,
  CardTitle,
  ErrorView,
  LoadingView,
  PriceRow,
  ProductCard,
  QtyStepper,
  SectionHeader,
} from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDay, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const MAX_PER_ORDER = 10;

export default function StoreProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [qty, setQty] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const {
    data: p,
    isLoading,
    error,
    refetch,
  } = useQuery({ queryKey: STORE_KEYS.product(id), queryFn: () => storeApi.product(id) });

  const moq = Math.max(1, p?.min_order_qty ?? 1);
  // The first copies added must meet the seller's minimum order; after that any amount.
  const minQty = p && p.in_cart_quantity > 0 ? 1 : moq;
  useEffect(() => setQty(minQty), [id, minQty]);

  const maxQty = p
    ? Math.max(minQty, Math.min(Math.max(MAX_PER_ORDER, moq) - p.in_cart_quantity, p.stock - p.in_cart_quantity))
    : 1;
  const canAdd =
    !!p &&
    p.in_stock &&
    p.in_cart_quantity < Math.min(Math.max(MAX_PER_ORDER, moq), p.stock) &&
    p.stock - p.in_cart_quantity >= minQty;

  const addToCart = useMutation({
    mutationFn: () => storeApi.addToCart(Number(id), qty),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      queryClient.invalidateQueries({ queryKey: ["store"] });
      Alert.alert("Added to cart", `${qty} × ${p?.title}`, [
        { text: "Keep shopping", style: "cancel" },
        { text: "Go to cart", onPress: () => router.push("/(store)/cart") },
      ]);
    },
    onError: (err) => Alert.alert("Couldn't add to cart", apiErrorMessage(err)),
  });

  const buyNow = () => {
    if (!p) return;
    router.push({
      pathname: "/(store-screens)/Checkout",
      params: { buyNow: JSON.stringify([{ product_id: p.id, quantity: qty }]) },
    });
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="" backButton />
        <LoadingView />
      </SafeAreaView>
    );
  }
  if (error || !p) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <Header title="" backButton />
        <ErrorView message={apiErrorMessage(error, "This book is not available.")} onRetry={refetch} />
      </SafeAreaView>
    );
  }

  const deliveryBy = new Date(Date.now() + p.delivery_days * 86_400_000).toISOString();
  const isUsed = p.listing_type === "USED";
  const bySeller = !!p.seller?.slug;
  const photos = p.images ?? [];
  const details: [string, string][] = [
    ["Format", p.format_label ?? (p.format === "HARDCOVER" ? "Hardcover" : "Paperback")],
    ["Language", p.language],
    ...(p.edition || p.publication_year
      ? ([["Edition", [p.edition, p.publication_year].filter(Boolean).join(" · ")]] as [string, string][])
      : []),
    ...(p.pages ? ([["Pages", String(p.pages)]] as [string, string][]) : []),
    ...(p.publisher ? ([["Publisher", p.publisher]] as [string, string][]) : []),
    ...(p.isbn_13 ? ([["ISBN-13", p.isbn_13]] as [string, string][]) : []),
    ...(p.genres.length ? ([["Category", p.genres.map((g) => g.name).join(", ")]] as [string, string][]) : []),
  ];

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header
        title=""
        backButton
        rightElement={
          <TouchableOpacity onPress={() => router.push("/(store)/cart")} hitSlop={10}>
            <Ionicons name="cart-outline" size={24} color={COLORS.text} />
          </TouchableOpacity>
        }
      />
      <ScrollView contentContainerStyle={{ paddingBottom: SPACING.xl }} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <BookCover uri={p.cover_url} title={p.title} width={rem(11)} height={rem(16)} radius={14} />
        </View>

        <View style={styles.body}>
          <Text style={styles.title}>{p.title}</Text>
          <Text style={styles.author}>by {p.author || "Unknown author"}</Text>
          <View style={styles.metaRow}>
            {p.rating != null && (
              <View style={styles.rating}>
                <Ionicons name="star" size={13} color={COLORS.white} />
                <Text style={styles.ratingText}>{p.rating.toFixed(1)}</Text>
              </View>
            )}
            {p.sold_count > 0 && <Text style={styles.sold}>{p.sold_count}+ sold</Text>}
            <View style={[styles.newBadge, isUsed && { backgroundColor: COLORS.yellowlight }]}>
              <Text style={[styles.newBadgeText, isUsed && { color: "#B7791F" }]}>
                {isUsed ? `Pre-owned · ${p.condition_label ?? "Used"}` : "Brand new"}
              </Text>
            </View>
          </View>

          <View style={{ marginTop: SPACING.md }}>
            <PriceRow price={p.price} mrp={p.mrp} discount={p.discount_percentage} size="lg" />
            {isUsed && !!p.original_price && Number(p.original_price) > Number(p.price) && (
              <Text style={styles.taxNote}>Original price {formatINR(p.original_price)}</Text>
            )}
            <Text style={styles.taxNote}>Inclusive of all taxes</Text>
            {moq > 1 && <Text style={styles.moq}>Minimum order: {moq} copies</Text>}
          </View>

          <View style={styles.stockRow}>
            {p.in_stock ? (
              <>
                <Ionicons name="checkmark-circle" size={16} color={p.low_stock ? "#B7791F" : COLORS.green} />
                <Text style={[styles.stockText, { color: p.low_stock ? "#B7791F" : COLORS.green }]}>
                  {p.low_stock ? `Hurry, only ${p.stock} left` : "In stock"}
                </Text>
              </>
            ) : (
              <>
                <Ionicons name="close-circle" size={16} color={COLORS.red} />
                <Text style={[styles.stockText, { color: COLORS.red }]}>Out of stock</Text>
              </>
            )}
            {p.in_cart_quantity > 0 && <Text style={styles.inCart}>· {p.in_cart_quantity} in your cart</Text>}
          </View>

          {isUsed && photos.length > 0 && (
            <Card style={{ marginTop: SPACING.md }}>
              <CardTitle icon="images-outline" title="Photos of this copy" />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {photos.map((img) => (
                  <TouchableOpacity key={img.url} onPress={() => setZoom(img.url)}>
                    <Image source={{ uri: img.url }} style={styles.photo} contentFit="cover" />
                    <Text style={styles.photoLabel} numberOfLines={1}>
                      {img.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </Card>
          )}

          {isUsed && (
            <Card style={{ marginTop: SPACING.md }}>
              <CardTitle icon="ribbon-outline" title={`Condition: ${p.condition_label ?? "Used"}`} />
              <Text style={styles.description}>
                {p.defects?.length
                  ? `Noted by the seller: ${p.defects.map((d) => d.label).join(", ")}.`
                  : "No defects reported by the seller."}
                {p.defect_description ? `\n${p.defect_description}` : ""}
              </Text>
              <Text style={styles.deliveryText}>The seller confirmed all pages are present and readable.</Text>
            </Card>
          )}

          <Card style={{ marginTop: SPACING.md }}>
            {bySeller && (
              <TouchableOpacity
                style={styles.deliveryRow}
                onPress={() =>
                  router.push({ pathname: "/(store-screens)/Storefront", params: { slug: p.seller!.slug! } })
                }
              >
                <Ionicons name="storefront-outline" size={20} color={COLORS.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.deliveryTitle}>Sold by {p.seller!.name}</Text>
                  {!!p.dispatch_label && (
                    <Text style={styles.deliveryText}>Ships {p.dispatch_label.toLowerCase()}</Text>
                  )}
                </View>
                <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
              </TouchableOpacity>
            )}
            <View style={styles.deliveryRow}>
              <Ionicons name="bicycle-outline" size={20} color={COLORS.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.deliveryTitle}>Delivery by {formatDay(deliveryBy)}</Text>
                <Text style={styles.deliveryText}>Free delivery on orders above ₹499</Text>
              </View>
            </View>
            <View style={styles.deliveryRow}>
              <Ionicons name="shield-checkmark-outline" size={20} color={COLORS.primary} />
              <Text style={[styles.deliveryText, { flex: 1 }]}>
                {bySeller
                  ? isUsed
                    ? "Verified pre-owned copy. Photos show the actual book you get."
                    : "Genuine new copy from a verified Bookmart seller"
                  : "Original new copy, sold and shipped by Bookmart"}
              </Text>
            </View>
            <View style={styles.deliveryRow}>
              <Ionicons name="cash-outline" size={20} color={COLORS.primary} />
              <Text style={[styles.deliveryText, { flex: 1 }]}>UPI, cards, netbanking & cash on delivery</Text>
            </View>
          </Card>

          {!!p.description && (
            <Card style={{ marginTop: SPACING.md }}>
              <CardTitle icon="document-text-outline" title="About this book" />
              <Text style={styles.description} numberOfLines={expanded ? undefined : 5}>
                {p.description}
              </Text>
              {p.description.length > 220 && (
                <TouchableOpacity onPress={() => setExpanded(!expanded)}>
                  <Text style={styles.readMore}>{expanded ? "Show less" : "Read more"}</Text>
                </TouchableOpacity>
              )}
            </Card>
          )}

          <Card style={{ marginTop: SPACING.md }}>
            <CardTitle icon="information-circle-outline" title="Book details" />
            {details.map(([k, v]) => (
              <View key={k} style={styles.detailRow}>
                <Text style={styles.detailKey}>{k}</Text>
                <Text style={styles.detailValue}>{v}</Text>
              </View>
            ))}
          </Card>
        </View>

        {!!p.other_offers?.length && (
          <View style={{ marginTop: SPACING.lg, paddingHorizontal: SPACING.md }}>
            <SectionHeader title={`Other offers (${p.other_offers.length})`} />
            <Card>
              {p.other_offers.map((o) => (
                <TouchableOpacity
                  key={o.id}
                  style={styles.offerRow}
                  onPress={() =>
                    router.push({ pathname: "/(store-screens)/StoreProduct", params: { id: String(o.id) } })
                  }
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.deliveryTitle}>{formatINR(o.price)}</Text>
                    <Text style={styles.deliveryText}>
                      {o.listing_type === "USED" ? `Pre-owned · ${o.condition_label}` : "New"} ·{" "}
                      {o.seller?.name ?? "Bookmart"}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
                </TouchableOpacity>
              ))}
            </Card>
          </View>
        )}

        {!!p.related?.length && (
          <View style={{ marginTop: SPACING.lg }}>
            <SectionHeader title="You may also like" />
            <FlatList
              horizontal
              data={p.related}
              keyExtractor={(r) => String(r.id)}
              renderItem={({ item }) => <ProductCard product={item} />}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: SPACING.md, gap: SPACING.sm + 4 }}
            />
          </View>
        )}
      </ScrollView>

      <BottomBar bottomInset={insets.bottom}>
        {p.in_stock ? (
          <>
            <QtyStepper value={qty} min={minQty} max={maxQty} onChange={setQty} />
            <TouchableOpacity
              style={[styles.outlineBtn, (!canAdd || addToCart.isPending) && { opacity: 0.5 }]}
              disabled={!canAdd || addToCart.isPending}
              onPress={() => addToCart.mutate()}
            >
              <Ionicons name="cart-outline" size={18} color={COLORS.primary} />
              <Text style={styles.outlineBtnText}>{canAdd ? "Add" : "In cart"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.primaryBtn} onPress={buyNow}>
              <Text style={styles.primaryBtnText}>Buy now</Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 1 }]}
            onPress={() =>
              router.push({ pathname: "/(store-screens)/RequestBook", params: { title: p.title, author: p.author } })
            }
          >
            <Text style={styles.primaryBtnText}>Notify me when available</Text>
          </TouchableOpacity>
        )}
      </BottomBar>

      <Modal visible={!!zoom} transparent animationType="fade" onRequestClose={() => setZoom(null)}>
        <Pressable style={styles.zoomBg} onPress={() => setZoom(null)}>
          {zoom && <Image source={{ uri: zoom }} style={{ width: "100%", height: "80%" }} contentFit="contain" />}
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  hero: {
    alignItems: "center",
    paddingVertical: SPACING.md,
    backgroundColor: COLORS.secondary,
    marginHorizontal: SPACING.md,
    borderRadius: 24,
  },
  body: { paddingHorizontal: SPACING.md, paddingTop: SPACING.md },
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.35), color: COLORS.black },
  author: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.9), color: COLORS.textMuted, marginTop: 4 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, marginTop: SPACING.sm },
  rating: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: COLORS.green,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  ratingText: { color: COLORS.white, fontFamily: FONTS.manrope.bold, fontSize: rem(0.75) },
  sold: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.78), color: COLORS.textMuted },
  newBadge: { backgroundColor: COLORS.secondary, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  newBadgeText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.7), color: COLORS.primary },
  moq: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.78), color: "#B7791F", marginTop: 4 },
  photo: { width: rem(5.5), height: rem(7.4), borderRadius: 10, backgroundColor: COLORS.secondary },
  photoLabel: {
    width: rem(5.5),
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.7),
    color: COLORS.textMuted,
    marginTop: 2,
  },
  offerRow: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  zoomBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.md,
  },
  taxNote: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.72), color: COLORS.textMuted, marginTop: 2 },
  stockRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: SPACING.sm },
  stockText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.82) },
  inCart: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.8), color: COLORS.primary },
  deliveryRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm + 4 },
  deliveryTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.black },
  deliveryText: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted },
  description: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.85), color: COLORS.text, lineHeight: rem(1.35) },
  readMore: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  detailRow: { flexDirection: "row", paddingVertical: 4 },
  detailKey: { width: rem(6.5), fontFamily: FONTS.manrope.medium, fontSize: rem(0.82), color: COLORS.textMuted },
  detailValue: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.82), color: COLORS.black },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    height: 46,
  },
  outlineBtnText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.85), color: COLORS.primary },
  primaryBtn: {
    flex: 1,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9), color: COLORS.white },
});
