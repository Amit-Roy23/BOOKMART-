import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type ListingTab, type ListingType } from "@/api/seller";
import { Chips, ListingRow, Tabs, s } from "@/components/seller/SellerUI";
import { EmptyState, ErrorView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage } from "@/utils/format";

const TABS: { key: ListingTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Live" },
  { key: "draft", label: "Drafts" },
  { key: "pending", label: "In review" },
  { key: "changes_required", label: "Changes required" },
  { key: "rejected", label: "Rejected" },
  { key: "out_of_stock", label: "Out of stock" },
  { key: "paused", label: "Paused" },
  { key: "archived", label: "Archived" },
];

const EMPTY: Partial<Record<ListingTab, string>> = {
  all: "You haven't listed any books yet.",
  active: "No live books right now.",
  draft: "No drafts. Drafts you save while adding a book appear here.",
  pending: "Nothing waiting for review.",
  changes_required: "Nothing needs changes. 🎉",
  rejected: "No rejected listings.",
  out_of_stock: "Nothing is out of stock.",
};

export default function ManageListingsScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<ListingTab>((TABS.find((t) => t.key === params.tab)?.key ?? "all") as ListingTab);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [type, setType] = useState<ListingType | "">("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const dash = useQuery({ queryKey: SELLER_KEYS.dashboard, queryFn: sellerApi.dashboard });
  const q = useInfiniteQuery({
    queryKey: SELLER_KEYS.listings(tab, debounced, type),
    queryFn: ({ pageParam }) =>
      sellerApi.listings({ tab, search: debounced || undefined, type: type || undefined, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const { refetch } = q;
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );
  const items = q.data?.pages.flatMap((p) => p.results) ?? [];
  const counts = dash.data?.counts;

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header
        title="Manage books"
        backButton
        rightElement={
          <TouchableOpacity hitSlop={10} onPress={() => router.push("/(seller)/AddBook")}>
            <Ionicons name="add-circle" size={26} color={COLORS.primary} />
          </TouchableOpacity>
        }
      />
      <View style={{ paddingHorizontal: SPACING.md, gap: SPACING.sm }}>
        <View style={[s.inputBox]}>
          <Ionicons name="search" size={16} color={COLORS.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search title, ISBN or SKU"
            placeholderTextColor={COLORS.textMuted}
            style={s.input}
          />
          {!!search && (
            <TouchableOpacity onPress={() => setSearch("")}>
              <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}
        </View>
        <Chips<ListingType | "">
          options={[
            { value: "", label: "New & used" },
            { value: "NEW", label: "New" },
            { value: "USED", label: "Used" },
          ]}
          value={type}
          onChange={setType}
        />
      </View>
      <Tabs tabs={TABS.map((t) => ({ ...t, count: counts?.[t.key] }))} value={tab} onChange={setTab} />
      {q.isError ? (
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(l) => String(l.id)}
          contentContainerStyle={{ padding: SPACING.md, gap: SPACING.sm, paddingBottom: SPACING.xl * 2, flexGrow: 1 }}
          refreshControl={
            <RefreshControl
              refreshing={q.isRefetching && !q.isFetchingNextPage}
              onRefresh={() => void refetch()}
              tintColor={COLORS.primary}
            />
          }
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => (
            <ListingRow
              item={item}
              onPress={() =>
                item.state === "DRAFT"
                  ? router.push({ pathname: "/(seller)/ListingForm", params: { id: String(item.id) } })
                  : router.push({ pathname: "/(seller)/Listing", params: { id: String(item.id) } })
              }
            />
          )}
          ListEmptyComponent={
            q.isLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} />
            ) : (
              <EmptyState
                icon="library-outline"
                title={debounced ? "No matches" : "Nothing here"}
                message={debounced ? "Try a different title, ISBN or SKU." : EMPTY[tab]}
                action={tab === "all" && !debounced ? "Add books" : undefined}
                onAction={() => router.push("/(seller)/AddBook")}
              />
            )
          }
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} /> : undefined}
        />
      )}
    </SafeAreaView>
  );
}
