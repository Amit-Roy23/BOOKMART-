import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi } from "@/api/store";
import { EmptyState, ErrorView, LoadingView, ProductCard } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage } from "@/utils/format";
import { rem } from "@/utils/responsive";
import { router } from "expo-router";

const SORTS = [
  { key: "-sold_count", label: "Popular" },
  { key: "price", label: "Price: low to high" },
  { key: "-price", label: "Price: high to low" },
  { key: "-discount", label: "Biggest discount" },
  { key: "-created_at", label: "Newest" },
];

export default function StoreProductsScreen() {
  const params = useLocalSearchParams<{
    genre?: string;
    ordering?: string;
    search?: string;
    title?: string;
    max_price?: string;
  }>();
  const [input, setInput] = useState(params.search ?? "");
  const [search, setSearch] = useState(params.search ?? "");
  const [genre, setGenre] = useState(params.genre ?? "");
  const [ordering, setOrdering] = useState(params.ordering ?? "-sold_count");
  const [inStock, setInStock] = useState(false);
  const [showSort, setShowSort] = useState(false);
  const maxPrice = params.max_price ? Number(params.max_price) : undefined;

  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), 400);
    return () => clearTimeout(t);
  }, [input]);

  const { data: home } = useQuery({ queryKey: STORE_KEYS.home, queryFn: storeApi.home });
  const filters = useMemo(
    () => ({
      search: search || undefined,
      genre: genre || undefined,
      ordering,
      in_stock: inStock || undefined,
      max_price: maxPrice,
    }),
    [search, genre, ordering, inStock, maxPrice]
  );

  const query = useInfiniteQuery({
    queryKey: STORE_KEYS.products(filters),
    queryFn: ({ pageParam }) => storeApi.products({ ...filters, page: pageParam, page_size: 20 }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const products = query.data?.pages.flatMap((p) => p.results) ?? [];
  const total = query.data?.pages[0]?.count ?? 0;
  const sortLabel = SORTS.find((s) => s.key === ordering)?.label ?? "Popular";

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title={params.title || "Browse books"} backButton />
      <View style={styles.searchBox}>
        <Ionicons name="search" size={20} color={COLORS.textMuted} />
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Search books, authors, ISBN…"
          placeholderTextColor={COLORS.textMuted}
          style={styles.searchInput}
          autoFocus={params.search === ""}
          returnKeyType="search"
          onSubmitEditing={() => setSearch(input.trim())}
        />
        {!!input && (
          <TouchableOpacity onPress={() => setInput("")} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={COLORS.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.chips}
      >
        <TouchableOpacity onPress={() => setGenre("")} style={[styles.chip, !genre && styles.chipActive]}>
          <Text style={[styles.chipText, !genre && styles.chipTextActive]}>All</Text>
        </TouchableOpacity>
        {(home?.categories ?? []).map((c) => (
          <TouchableOpacity
            key={c.slug}
            onPress={() => setGenre(genre === c.slug ? "" : c.slug)}
            style={[styles.chip, genre === c.slug && styles.chipActive]}
          >
            <Text style={[styles.chipText, genre === c.slug && styles.chipTextActive]}>
              {c.icon} {c.name}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.toolbar}>
        <Text style={styles.count}>{query.isLoading ? " " : `${total} ${total === 1 ? "book" : "books"}`}</Text>
        <TouchableOpacity style={styles.toolButton} onPress={() => setInStock(!inStock)}>
          <Ionicons name={inStock ? "checkbox" : "square-outline"} size={16} color={COLORS.primary} />
          <Text style={styles.toolText}>In stock</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.toolButton} onPress={() => setShowSort(!showSort)}>
          <Ionicons name="swap-vertical" size={16} color={COLORS.primary} />
          <Text style={styles.toolText}>{sortLabel}</Text>
        </TouchableOpacity>
      </View>
      {showSort && (
        <View style={styles.sortMenu}>
          {SORTS.map((s) => (
            <TouchableOpacity
              key={s.key}
              style={styles.sortItem}
              onPress={() => {
                setOrdering(s.key);
                setShowSort(false);
              }}
            >
              <Text
                style={[
                  styles.sortText,
                  s.key === ordering && { color: COLORS.primary, fontFamily: FONTS.manrope.bold },
                ]}
              >
                {s.label}
              </Text>
              {s.key === ordering && <Ionicons name="checkmark" size={18} color={COLORS.primary} />}
            </TouchableOpacity>
          ))}
        </View>
      )}

      {query.isLoading ? (
        <LoadingView />
      ) : query.error ? (
        <ErrorView message={apiErrorMessage(query.error)} onRetry={query.refetch} />
      ) : (
        <FlatList
          data={products}
          numColumns={2}
          keyExtractor={(p) => String(p.id)}
          columnWrapperStyle={{ gap: SPACING.sm + 4 }}
          contentContainerStyle={styles.grid}
          renderItem={({ item }) => (
            <View style={{ flex: 1 }}>
              <ProductCard product={item} width={rem(10.4)} />
            </View>
          )}
          onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            query.isFetchingNextPage ? (
              <ActivityIndicator color={COLORS.primary} style={{ margin: SPACING.md }} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              title="No books found"
              message={
                search
                  ? `We don't have "${search}" yet. Request it and we'll source it for you.`
                  : "Try another category or filter."
              }
              action="Request this book"
              onAction={() => router.push({ pathname: "/(store-screens)/RequestBook", params: { title: search } })}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: SPACING.md,
    height: 48,
  },
  searchInput: { flex: 1, fontFamily: FONTS.manrope.medium, fontSize: rem(0.9), color: COLORS.black },
  chips: { paddingHorizontal: SPACING.md, gap: SPACING.sm, paddingVertical: SPACING.sm + 4 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.text },
  chipTextActive: { color: COLORS.white },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.md,
    gap: SPACING.sm + 4,
    marginBottom: SPACING.sm,
  },
  count: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.textMuted },
  toolButton: { flexDirection: "row", alignItems: "center", gap: 4 },
  toolText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.primary },
  sortMenu: {
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.sm,
    backgroundColor: COLORS.white,
    borderRadius: 14,
    paddingVertical: 4,
  },
  sortItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  sortText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.text },
  grid: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.sm + 4, flexGrow: 1 },
});
