import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type AdminSeller, type TrustLevel } from "@/api/seller";
import { Chips, Field, KV, Pill, PrimaryButton, Section, Tabs, s } from "@/components/seller/SellerUI";
import { EmptyState, ErrorView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors, formatDate } from "@/utils/format";

type StatusTab = "" | "ACTIVE" | "SUSPENDED";

export default function AdminSellersScreen() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState<StatusTab>("");
  const [selected, setSelected] = useState<AdminSeller | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const q = useInfiniteQuery({
    queryKey: [...SELLER_KEYS.adminSellers(debounced), status],
    queryFn: ({ pageParam }) =>
      sellerApi.adminSellers({ search: debounced || undefined, status: status || undefined, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
  });
  const rows = q.data?.pages.flatMap((p) => p.results) ?? [];

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Sellers" backButton />
      <View style={{ paddingHorizontal: SPACING.md, gap: SPACING.sm }}>
        <View style={s.inputBox}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search store, owner, email or phone"
            placeholderTextColor={COLORS.textMuted}
            style={s.input}
          />
        </View>
      </View>
      <Tabs<StatusTab>
        tabs={[
          { key: "", label: "All" },
          { key: "ACTIVE", label: "Active" },
          { key: "SUSPENDED", label: "Suspended" },
        ]}
        value={status}
        onChange={setStatus}
      />
      {q.isError ? (
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(x) => String(x.id)}
          contentContainerStyle={[s.content, { paddingTop: SPACING.sm }]}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          renderItem={({ item }) => (
            <Pressable onPress={() => setSelected(item)}>
              <Section
                title={item.store_name}
                subtitle={`${item.owner_name} · joined ${formatDate(item.joined_at)}`}
                right={
                  item.status === "SUSPENDED" ? (
                    <Pill text="Suspended" color={COLORS.red} bg={COLORS.redLight} />
                  ) : (
                    <Pill text={item.trust_level} />
                  )
                }
              >
                <Text style={s.hint}>
                  Live {item.listings.active} · pending {item.listings.pending} · rejected {item.listings.rejected}
                </Text>
              </Section>
            </Pressable>
          )}
          ListEmptyComponent={
            q.isLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} />
            ) : (
              <EmptyState icon="people-outline" title="No sellers found" />
            )
          }
        />
      )}
      {selected && (
        <SellerSheet
          seller={selected}
          onClose={() => setSelected(null)}
          onSaved={() => {
            setSelected(null);
            queryClient.invalidateQueries({ queryKey: ["admin"] });
          }}
        />
      )}
    </SafeAreaView>
  );
}

function SellerSheet({ seller, onClose, onSaved }: { seller: AdminSeller; onClose: () => void; onSaved: () => void }) {
  const [trust, setTrust] = useState<TrustLevel>(seller.trust_level);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const suspend = seller.status === "ACTIVE";
  const m = useMutation({
    mutationFn: (input: { trust_level?: TrustLevel; status?: "ACTIVE" | "SUSPENDED"; reason?: string }) =>
      sellerApi.updateSeller(seller.id, input),
    onSuccess: onSaved,
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setError(fe.reason ?? "");
      if (!fe.reason) Alert.alert("Couldn't update", apiErrorMessage(err));
    },
  });
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.sheet, { padding: SPACING.md, gap: SPACING.md }]}>
        <Text style={s.sheetTitle}>{seller.store_name}</Text>
        <View>
          <KV k="Owner" v={seller.owner_name} />
          <KV k="Email" v={seller.email} />
          <KV k="Phone" v={seller.phone} />
          {!!seller.suspension_reason && <KV k="Suspended for" v={seller.suspension_reason} />}
        </View>
        <Chips<TrustLevel>
          label="Trust level"
          options={[
            { value: "NEW", label: "New" },
            { value: "STANDARD", label: "Standard" },
            { value: "TRUSTED", label: "Trusted" },
          ]}
          value={trust}
          onChange={setTrust}
          hint="New: every listing reviewed. Standard: matched new books go live. Trusted: most listings go live."
        />
        {trust !== seller.trust_level && (
          <PrimaryButton
            title="Save trust level"
            loading={m.isPending}
            onPress={() => m.mutate({ trust_level: trust })}
          />
        )}
        <Field
          label={suspend ? "Reason for suspension" : "Note for reinstating (optional)"}
          required={suspend}
          value={reason}
          onChangeText={setReason}
          multiline
          error={error}
        />
        <PrimaryButton
          title={suspend ? "Suspend seller" : "Reinstate seller"}
          variant={suspend ? "outline" : "solid"}
          danger={suspend}
          loading={m.isPending}
          onPress={() => {
            if (suspend && reason.trim().length < 10)
              return setError("Give the seller a reason (at least 10 characters).");
            m.mutate({ status: suspend ? "SUSPENDED" : "ACTIVE", reason: reason.trim() });
          }}
        />
      </View>
    </Modal>
  );
}
