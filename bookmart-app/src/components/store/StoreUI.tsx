import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import React, { memo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from "react-native";

import type { OrderStatus, Pricing, StoreProduct } from "@/api/store";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { formatINR } from "@/utils/format";
import { switchPlatformMode, type PlatformMode } from "@/utils/platformMode";
import { rem } from "@/utils/responsive";

// ── Mode switch (C2C marketplace ⇄ B2C store) ─────────────

export const ModeSwitch = memo(({ mode, style }: { mode: PlatformMode; style?: ViewStyle }) => {
  const options: { key: PlatformMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { key: "C2C", label: "Marketplace", icon: "people-outline" },
    { key: "B2C", label: "Bookmart Store", icon: "storefront-outline" },
  ];
  return (
    <View style={[ui.modeSwitch, style]}>
      {options.map((o) => {
        const active = o.key === mode;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (active) return;
              Haptics.selectionAsync();
              switchPlatformMode(o.key);
            }}
            style={[ui.modeOption, active && ui.modeOptionActive]}
          >
            <Ionicons name={o.icon} size={16} color={active ? COLORS.white : COLORS.primary} />
            <Text style={[ui.modeText, active && ui.modeTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

// ── Book cover with graceful fallback ─────────────────────

function coverSource(url: string | null | undefined): string | null {
  if (!url) return null;
  // OpenLibrary returns a blank 1×1 image for unknown covers unless asked not to.
  if (url.includes("covers.openlibrary.org") && !url.includes("default=false")) {
    return `${url}${url.includes("?") ? "&" : "?"}default=false`;
  }
  return url;
}

export const BookCover = memo(
  ({
    uri,
    title,
    width,
    height,
    radius = 10,
  }: {
    uri?: string | null;
    title?: string;
    width: number;
    height: number;
    radius?: number;
  }) => {
    const [failed, setFailed] = useState(false);
    const src = coverSource(uri);
    if (!src || failed) {
      return (
        <View style={[ui.coverFallback, { width, height, borderRadius: radius }]}>
          <Ionicons name="book" size={Math.min(width, height) * 0.28} color={COLORS.white} />
          {!!title && height > 90 && (
            <Text numberOfLines={3} style={[ui.coverFallbackText, { fontSize: Math.max(9, width / 9) }]}>
              {title}
            </Text>
          )}
        </View>
      );
    }
    return (
      <Image
        source={{ uri: src }}
        style={{ width, height, borderRadius: radius, backgroundColor: COLORS.secondary }}
        contentFit="cover"
        transition={200}
        onError={() => setFailed(true)}
      />
    );
  }
);

// ── Prices ────────────────────────────────────────────────

export const PriceRow = memo(
  ({
    price,
    mrp,
    discount,
    size = "md",
  }: {
    price: string | number;
    mrp?: string | number | null;
    discount?: number;
    size?: "sm" | "md" | "lg";
  }) => {
    const priceSize = size === "lg" ? rem(1.6) : size === "md" ? rem(1.05) : rem(0.9);
    const showMrp = mrp != null && Number(mrp) > Number(price);
    return (
      <View style={ui.priceRow}>
        <Text style={[ui.price, { fontSize: priceSize }]}>{formatINR(price)}</Text>
        {showMrp && <Text style={[ui.mrp, size === "lg" && { fontSize: rem(1) }]}>{formatINR(mrp)}</Text>}
        {showMrp && !!discount && (
          <Text style={[ui.discount, size === "lg" && { fontSize: rem(0.95) }]}>{discount}% off</Text>
        )}
      </View>
    );
  }
);

// ── Product cards ─────────────────────────────────────────

export const openProduct = (id: number) =>
  router.push({ pathname: "/(store-screens)/StoreProduct", params: { id: String(id) } });

export const ProductCard = memo(({ product, width = rem(9.25) }: { product: StoreProduct; width?: number }) => {
  const coverW = width - 20;
  const rating = product.rating ? Number(product.rating) : 0;
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={() => openProduct(product.id)} style={[ui.productCard, { width }]}>
      <View style={ui.coverStage}>
        <View style={ui.coverShadow}>
          <BookCover uri={product.cover_url} title={product.title} width={coverW} height={coverW * 1.42} radius={8} />
        </View>
        {product.discount_percentage > 0 && (
          <View style={ui.discountBadge}>
            <Text style={ui.discountBadgeText}>{product.discount_percentage}% OFF</Text>
          </View>
        )}
        {product.in_cart_quantity > 0 && (
          <View style={ui.inCartBadge}>
            <Ionicons name="bag-check" size={12} color={COLORS.white} />
          </View>
        )}
        {!product.in_stock && (
          <View style={ui.soldOutOverlay}>
            <Text style={ui.soldOutText}>Out of stock</Text>
          </View>
        )}
      </View>
      <View style={ui.productBody}>
        <Text numberOfLines={2} style={ui.productTitle}>
          {product.title}
        </Text>
        <Text numberOfLines={1} style={ui.productAuthor}>
          {product.author || "Unknown author"}
        </Text>
        {rating > 0 && (
          <View style={ui.ratingRow}>
            <Ionicons name="star" size={11} color="#F5A524" />
            <Text style={ui.ratingText}>{rating.toFixed(1)}</Text>
            {product.sold_count > 0 && <Text style={ui.soldText}>· {product.sold_count} sold</Text>}
          </View>
        )}
        <View style={{ marginTop: "auto", paddingTop: 4 }}>
          <PriceRow price={product.price} mrp={product.mrp} size="sm" />
          {product.in_stock && product.low_stock && <Text style={ui.lowStockSmall}>Only {product.stock} left</Text>}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export const ProductListItem = memo(({ product, right }: { product: StoreProduct; right?: React.ReactNode }) => (
  <TouchableOpacity activeOpacity={0.85} onPress={() => openProduct(product.id)} style={ui.listItem}>
    <BookCover uri={product.cover_url} title={product.title} width={rem(4.6)} height={rem(6.6)} />
    <View style={{ flex: 1, gap: 4 }}>
      <Text numberOfLines={2} style={ui.productTitle}>
        {product.title}
      </Text>
      <Text numberOfLines={1} style={ui.productAuthor}>
        {product.author || "Unknown author"}
      </Text>
      <PriceRow price={product.price} mrp={product.mrp} discount={product.discount_percentage} size="sm" />
      {product.in_stock ? (
        product.low_stock ? (
          <Text style={ui.lowStock}>Only {product.stock} left</Text>
        ) : (
          <Text style={ui.inStock}>In stock</Text>
        )
      ) : (
        <Text style={ui.outOfStock}>Out of stock</Text>
      )}
    </View>
    {right}
  </TouchableOpacity>
));

// ── Sections & cards ──────────────────────────────────────

export const SectionHeader = memo(
  ({
    title,
    subtitle,
    onSeeAll,
    style,
  }: {
    title: string;
    subtitle?: string;
    onSeeAll?: () => void;
    style?: ViewStyle;
  }) => (
    <View style={[ui.sectionHeader, style]}>
      <View style={{ flex: 1 }}>
        <Text style={ui.sectionTitle}>{title}</Text>
        {!!subtitle && <Text style={ui.sectionSubtitle}>{subtitle}</Text>}
      </View>
      {onSeeAll && (
        <TouchableOpacity onPress={onSeeAll} hitSlop={10} style={ui.seeAllRow}>
          <Text style={ui.seeAll}>See all</Text>
          <Ionicons name="chevron-forward" size={14} color={COLORS.primary} />
        </TouchableOpacity>
      )}
    </View>
  )
);

export const Card = ({ children, style }: { children: React.ReactNode; style?: ViewStyle }) => (
  <View style={[ui.card, style]}>{children}</View>
);

export const CardTitle = ({
  icon,
  title,
  right,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  right?: React.ReactNode;
}) => (
  <View style={ui.cardTitleRow}>
    {icon && <Ionicons name={icon} size={18} color={COLORS.primary} />}
    <Text style={ui.cardTitle}>{title}</Text>
    {right}
  </View>
);

export const EmptyState = ({
  icon,
  title,
  message,
  action,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  message?: string;
  action?: string;
  onAction?: () => void;
}) => (
  <View style={ui.empty}>
    <View style={ui.emptyIcon}>
      <Ionicons name={icon} size={rem(2.4)} color={COLORS.primary} />
    </View>
    <Text style={ui.emptyTitle}>{title}</Text>
    {!!message && <Text style={ui.emptyMessage}>{message}</Text>}
    {action && onAction && (
      <TouchableOpacity onPress={onAction} style={ui.emptyButton}>
        <Text style={ui.emptyButtonText}>{action}</Text>
      </TouchableOpacity>
    )}
  </View>
);

export const LoadingView = () => (
  <View style={ui.center}>
    <ActivityIndicator size="large" color={COLORS.primary} />
  </View>
);

export const ErrorView = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <EmptyState
    icon="cloud-offline-outline"
    title="Couldn't load this"
    message={message}
    action={onRetry ? "Try again" : undefined}
    onAction={onRetry}
  />
);

// ── Quantity stepper ──────────────────────────────────────

export const QtyStepper = memo(
  ({
    value,
    min = 1,
    max,
    onChange,
    busy,
  }: {
    value: number;
    min?: number;
    max: number;
    onChange: (v: number) => void;
    busy?: boolean;
  }) => (
    <View style={ui.stepper}>
      <TouchableOpacity
        disabled={busy || value <= min}
        onPress={() => onChange(value - 1)}
        style={[ui.stepperBtn, (busy || value <= min) && { opacity: 0.35 }]}
        hitSlop={6}
      >
        <Ionicons name="remove" size={16} color={COLORS.primary} />
      </TouchableOpacity>
      {busy ? (
        <ActivityIndicator size="small" color={COLORS.primary} style={{ width: 28 }} />
      ) : (
        <Text style={ui.stepperValue}>{value}</Text>
      )}
      <TouchableOpacity
        disabled={busy || value >= max}
        onPress={() => onChange(value + 1)}
        style={[ui.stepperBtn, (busy || value >= max) && { opacity: 0.35 }]}
        hitSlop={6}
      >
        <Ionicons name="add" size={16} color={COLORS.primary} />
      </TouchableOpacity>
    </View>
  )
);

// ── Order status chip ─────────────────────────────────────

const STATUS_STYLE: Record<OrderStatus, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  PENDING_PAYMENT: { bg: COLORS.yellowlight, fg: "#B7791F", icon: "time-outline" },
  PAYMENT_FAILED: { bg: COLORS.redLight, fg: COLORS.red, icon: "alert-circle-outline" },
  CONFIRMED: { bg: COLORS.secondary, fg: COLORS.primary, icon: "checkmark-circle-outline" },
  PACKED: { bg: COLORS.secondary, fg: COLORS.primary, icon: "cube-outline" },
  SHIPPED: { bg: COLORS.blueLight, fg: COLORS.blue, icon: "airplane-outline" },
  OUT_FOR_DELIVERY: { bg: COLORS.blueLight, fg: COLORS.blue, icon: "bicycle-outline" },
  DELIVERED: { bg: COLORS.greenlight, fg: COLORS.green, icon: "checkmark-done-outline" },
  CANCELLED: { bg: COLORS.lessTransparency, fg: COLORS.textMuted, icon: "close-circle-outline" },
};

export const StatusChip = memo(({ status, label }: { status: OrderStatus; label: string }) => {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.CONFIRMED;
  return (
    <View style={[ui.chip, { backgroundColor: s.bg }]}>
      <Ionicons name={s.icon} size={13} color={s.fg} />
      <Text style={[ui.chipText, { color: s.fg }]}>{label}</Text>
    </View>
  );
});

// ── Price breakdown ───────────────────────────────────────

export const PriceSummary = memo(({ pricing, title = "Price details" }: { pricing: Pricing; title?: string }) => {
  const savings = Number(pricing.savings);
  const delivery = Number(pricing.delivery_fee);
  return (
    <Card>
      <CardTitle icon="receipt-outline" title={title} />
      <SummaryLine
        label={`MRP (${pricing.items_count} ${pricing.items_count === 1 ? "item" : "items"})`}
        value={formatINR(pricing.mrp_total)}
      />
      {savings > 0 && <SummaryLine label="Discount" value={`− ${formatINR(savings)}`} valueColor={COLORS.green} />}
      <SummaryLine
        label="Delivery"
        value={delivery === 0 ? "FREE" : formatINR(delivery)}
        valueColor={delivery === 0 ? COLORS.green : undefined}
      />
      <View style={ui.divider} />
      <SummaryLine label="Total" value={formatINR(pricing.total)} bold />
      {savings > 0 && (
        <View style={ui.savingsBanner}>
          <Ionicons name="pricetag" size={14} color={COLORS.green} />
          <Text style={ui.savingsText}>You save {formatINR(savings)} on this order</Text>
        </View>
      )}
    </Card>
  );
});

export const SummaryLine = ({
  label,
  value,
  bold,
  valueColor,
}: {
  label: string;
  value: string;
  bold?: boolean;
  valueColor?: string;
}) => (
  <View style={ui.summaryLine}>
    <Text style={[ui.summaryLabel, bold && ui.summaryBold]}>{label}</Text>
    <Text style={[ui.summaryValue, bold && ui.summaryBold, valueColor ? { color: valueColor } : null]}>{value}</Text>
  </View>
);

// ── Bottom action bar ─────────────────────────────────────

export const BottomBar = ({ children, bottomInset }: { children: React.ReactNode; bottomInset: number }) => (
  <View style={[ui.bottomBar, { paddingBottom: Math.max(bottomInset, SPACING.md) }]}>{children}</View>
);

export const ui = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: SPACING.lg },
  modeSwitch: {
    flexDirection: "row",
    backgroundColor: COLORS.white,
    borderRadius: 999,
    padding: 4,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  modeOption: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 999,
  },
  modeOptionActive: { backgroundColor: COLORS.primary },
  modeText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  modeTextActive: { color: COLORS.white },

  coverFallback: {
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    gap: 4,
  },
  coverFallbackText: { color: COLORS.white, fontFamily: FONTS.montserrat.semibold, textAlign: "center" },

  priceRow: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: 6 },
  price: { fontFamily: FONTS.montserrat.bold, color: COLORS.black },
  mrp: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.78),
    color: COLORS.textMuted,
    textDecorationLine: "line-through",
  },
  discount: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.78), color: COLORS.green },

  productCard: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.08)",
  },
  coverStage: {
    backgroundColor: "#F2F7F7",
    alignItems: "center",
    paddingTop: 12,
    paddingBottom: 10,
    paddingHorizontal: 10,
  },
  coverShadow: {
    borderRadius: 8,
    backgroundColor: COLORS.white,
    shadowColor: "#00363A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 5,
  },
  productBody: { flex: 1, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10, gap: 2, minHeight: rem(6.4) },
  productTitle: {
    fontFamily: FONTS.montserrat.semibold,
    fontSize: rem(0.82),
    lineHeight: rem(1.08),
    color: COLORS.black,
  },
  productAuthor: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.72), color: COLORS.textMuted },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 },
  ratingText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.68), color: COLORS.text },
  soldText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.65), color: COLORS.textMuted },
  lowStockSmall: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.62), color: "#B7791F", marginTop: 2 },
  discountBadge: {
    position: "absolute",
    top: 0,
    left: 0,
    backgroundColor: COLORS.green,
    borderBottomRightRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  discountBadgeText: {
    color: COLORS.white,
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.58),
    letterSpacing: 0.3,
  },
  inCartBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  soldOutOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(255,255,255,0.7)",
    alignItems: "center",
    justifyContent: "center",
  },
  soldOutText: { fontFamily: FONTS.montserrat.bold, color: COLORS.red, fontSize: rem(0.75) },
  listItem: {
    flexDirection: "row",
    gap: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: SPACING.sm + 4,
    alignItems: "center",
  },
  inStock: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: COLORS.green },
  lowStock: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: "#B7791F" },
  outOfStock: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.72), color: COLORS.red },

  sectionHeader: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginBottom: SPACING.sm + 4,
    paddingHorizontal: SPACING.md,
  },
  sectionTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.black, letterSpacing: -0.2 },
  sectionSubtitle: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.75), color: COLORS.textMuted, marginTop: 2 },
  seeAllRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  seeAll: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },

  card: { backgroundColor: COLORS.white, borderRadius: 18, padding: SPACING.md, gap: SPACING.sm },
  cardTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
  cardTitle: { flex: 1, fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },

  empty: { alignItems: "center", justifyContent: "center", padding: SPACING.xl, gap: SPACING.sm, flexGrow: 1 },
  emptyIcon: {
    width: rem(5),
    height: rem(5),
    borderRadius: rem(2.5),
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.sm,
  },
  emptyTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.1), color: COLORS.black, textAlign: "center" },
  emptyMessage: {
    fontFamily: FONTS.manrope.regular,
    fontSize: rem(0.85),
    color: COLORS.textMuted,
    textAlign: "center",
    lineHeight: rem(1.3),
  },
  emptyButton: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.primary,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    borderRadius: 999,
  },
  emptyButtonText: { color: COLORS.white, fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.9) },

  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
    borderRadius: 999,
    backgroundColor: COLORS.white,
  },
  stepperBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  stepperValue: {
    minWidth: 28,
    textAlign: "center",
    fontFamily: FONTS.montserrat.bold,
    fontSize: rem(0.9),
    color: COLORS.black,
  },

  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.72) },

  divider: { height: 1, backgroundColor: COLORS.grayLight, marginVertical: 4 },
  summaryLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  summaryLabel: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.text },
  summaryValue: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.85), color: COLORS.black },
  summaryBold: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1), color: COLORS.black },
  savingsBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.greenlight,
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  savingsText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.green },

  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 4,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm + 4,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.grayLight,
  },
});
