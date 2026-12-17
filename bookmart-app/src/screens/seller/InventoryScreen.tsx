import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type InventoryResult, type ListingTab, type SellerListing } from "@/api/seller";
import {
  Footer,
  FormScreen,
  Note,
  PrimaryButton,
  SHEET_TYPES,
  Section,
  StateBadge,
  Tabs,
  openDownload,
  pickFile,
  s,
} from "@/components/seller/SellerUI";
import { BookCover, EmptyState } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage } from "@/utils/format";
import { rem } from "@/utils/responsive";

type Edit = { price: string; quantity: string };
const TABS: { key: ListingTab; label: string }[] = [
  { key: "active", label: "Live" },
  { key: "out_of_stock", label: "Out of stock" },
  { key: "paused", label: "Paused" },
  { key: "pending", label: "In review" },
];
const EDITABLE = new Set(["ACTIVE", "OUT_OF_STOCK", "PAUSED", "PENDING", "CHANGES_REQUIRED", "UNPUBLISHED"]);

export default function InventoryScreen() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ListingTab>("active");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const q = useInfiniteQuery({
    queryKey: [...SELLER_KEYS.listings(tab, debounced), "inventory"],
    queryFn: ({ pageParam }) => sellerApi.listings({ tab, search: debounced || undefined, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const rows = useMemo(
    () => (q.data?.pages.flatMap((p) => p.results) ?? []).filter((l) => EDITABLE.has(l.state)),
    [q.data]
  );
  const changed = Object.keys(edits).length;

  const save = useMutation({
    mutationFn: () =>
      sellerApi.inventory(
        Object.entries(edits).map(([id, e]) => ({
          id: Number(id),
          price: e.price === "" ? undefined : Number(e.price),
          quantity: e.quantity === "" ? undefined : Number(e.quantity),
        }))
      ),
    onSuccess: ({ results }) => {
      const failed: Record<number, string> = {};
      results.forEach((r: InventoryResult) => {
        const id = Number(r.ref.replace("#", ""));
        if (!r.ok) failed[id] = r.error ?? "Couldn't update.";
      });
      setErrors(failed);
      setEdits((cur) => Object.fromEntries(Object.entries(cur).filter(([id]) => failed[Number(id)])));
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      const ok = results.filter((r) => r.ok).length;
      if (!Object.keys(failed).length) Alert.alert("Saved", `${ok} offer${ok === 1 ? "" : "s"} updated.`);
    },
    onError: (err) => Alert.alert("Couldn't save", apiErrorMessage(err)),
  });

  const upload = useMutation({
    mutationFn: async () => {
      const file = await pickFile({ types: SHEET_TYPES, extensions: ["xlsx", "csv"], maxMb: 4 });
      return file ? sellerApi.inventoryFile(file) : null;
    },
    onSuccess: (r) => {
      if (!r) return;
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      const fails = r.results.filter((x) => !x.ok).slice(0, 8);
      Alert.alert(
        `${r.updated} updated, ${r.failed} failed`,
        fails.length ? fails.map((f) => `Row ${f.row_number}: ${f.error}`).join("\n") : "All rows were applied."
      );
    },
    onError: (err) => Alert.alert("Upload failed", apiErrorMessage(err)),
  });

  const setEdit = (l: SellerListing, k: keyof Edit, v: string) => {
    setErrors((e) => ({ ...e, [l.id]: "" }));
    setEdits((cur) => {
      const base = cur[l.id] ?? { price: l.price ?? "", quantity: String(l.stock) };
      const next = { ...base, [k]: k === "price" ? v.replace(/[^\d.]/g, "") : v.replace(/\D/g, "") };
      if (next.price === (l.price ?? "") && next.quantity === String(l.stock)) {
        const { [l.id]: _drop, ...rest } = cur;
        return rest;
      }
      return { ...cur, [l.id]: next };
    });
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Price & stock" backButton />
      <FormScreen>
        <FlatList
          data={rows}
          keyExtractor={(l) => String(l.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[s.content, { paddingBottom: 120 }]}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={
            <View style={{ gap: SPACING.md }}>
              <Section title="Update with a file" icon="document-outline" subtitle="Best for many offers at once.">
                <Text style={s.hint}>
                  Download the stock template, fill seller_sku, selling_price and quantity, then upload it. Price and
                  stock changes go live immediately — no review needed.
                </Text>
                <View style={s.row}>
                  <PrimaryButton
                    title="Template"
                    icon="download-outline"
                    variant="outline"
                    style={{ flex: 1 }}
                    onPress={() => openDownload({ kind: "template", listing_type: "INVENTORY", format: "xlsx" })}
                  />
                  <PrimaryButton
                    title="Upload"
                    icon="cloud-upload-outline"
                    style={{ flex: 1 }}
                    loading={upload.isPending}
                    onPress={() => upload.mutate()}
                  />
                </View>
              </Section>
              <View style={s.inputBox}>
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search title, ISBN or SKU"
                  placeholderTextColor={COLORS.textMuted}
                  style={s.input}
                />
              </View>
              <Tabs tabs={TABS} value={tab} onChange={setTab} />
            </View>
          }
          ListEmptyComponent={
            q.isLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} />
            ) : (
              <EmptyState
                icon="pricetags-outline"
                title="Nothing to update"
                message="Offers in this tab appear here."
              />
            )
          }
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} /> : undefined}
          renderItem={({ item }) => {
            const e = edits[item.id];
            const err = errors[item.id];
            return (
              <View style={[st.row, !!e && st.rowChanged]}>
                <TouchableOpacity
                  style={{ flexDirection: "row", gap: 10, flex: 1 }}
                  onPress={() => router.push({ pathname: "/(seller)/Listing", params: { id: String(item.id) } })}
                >
                  <BookCover uri={item.cover_url} title={item.title} width={rem(2.8)} height={rem(4)} radius={6} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={st.title} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text style={s.hint} numberOfLines={1}>
                      {item.listing_type === "USED" ? item.condition_label : "New"}
                      {item.mrp ? ` · MRP ₹${item.mrp}` : ""}
                      {item.sku ? ` · ${item.sku}` : ""}
                    </Text>
                    <StateBadge state={item.state} label={item.state_label} />
                  </View>
                </TouchableOpacity>
                <View style={{ gap: 6, width: rem(6) }}>
                  <View style={st.box}>
                    <Text style={st.affix}>₹</Text>
                    <TextInput
                      value={e?.price ?? item.price ?? ""}
                      onChangeText={(v) => setEdit(item, "price", v)}
                      keyboardType="decimal-pad"
                      style={st.input}
                    />
                  </View>
                  <View style={st.box}>
                    <Text style={st.affix}>Qty</Text>
                    <TextInput
                      value={e?.quantity ?? String(item.stock)}
                      onChangeText={(v) => setEdit(item, "quantity", v)}
                      keyboardType="number-pad"
                      style={st.input}
                    />
                  </View>
                </View>
                {!!err && (
                  <View style={{ width: "100%" }}>
                    <Note kind="error" text={err} />
                  </View>
                )}
              </View>
            );
          }}
        />
        {changed > 0 && (
          <Footer>
            <View style={s.row}>
              <PrimaryButton
                title="Discard"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => {
                  setEdits({});
                  setErrors({});
                }}
              />
              <PrimaryButton
                title={`Save ${changed} change${changed === 1 ? "" : "s"}`}
                style={{ flex: 2 }}
                loading={save.isPending}
                onPress={() => save.mutate()}
              />
            </View>
          </Footer>
        )}
      </FormScreen>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 12,
    marginTop: SPACING.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  rowChanged: { borderColor: COLORS.primary },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  box: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    height: rem(2.2),
  },
  affix: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: COLORS.textMuted, marginRight: 4 },
  input: { flex: 1, fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black, padding: 0 },
});
