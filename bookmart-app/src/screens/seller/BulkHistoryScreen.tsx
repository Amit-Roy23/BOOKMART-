import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type BulkJob } from "@/api/seller";
import { Pill, PrimaryButton, s } from "@/components/seller/SellerUI";
import { EmptyState, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime } from "@/utils/format";
import { rem } from "@/utils/responsive";

const STATUS: Record<BulkJob["status"], { label: string; color: string; bg: string }> = {
  PREVIEW: { label: "Not submitted", color: "#B7791F", bg: COLORS.yellowlight },
  PARTIAL: { label: "Partly submitted", color: COLORS.blue, bg: COLORS.blueLight },
  SUBMITTED: { label: "Submitted", color: COLORS.green, bg: COLORS.greenlight },
};

export default function BulkHistoryScreen() {
  const q = useQuery({ queryKey: SELLER_KEYS.bulkJobs, queryFn: sellerApi.bulkJobs });
  const { refetch } = q;
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  if (q.isLoading) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Bulk uploads" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => refetch()} />
      </SafeAreaView>
    );

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Bulk uploads" backButton />
      <FlatList
        data={q.data.results}
        keyExtractor={(j) => String(j.id)}
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void refetch()} />}
        ListHeaderComponent={
          <View style={s.row}>
            <PrimaryButton
              title="New books file"
              icon="add"
              style={{ flex: 1 }}
              onPress={() => router.push({ pathname: "/(seller)/BulkUpload", params: { type: "NEW" } })}
            />
            <PrimaryButton
              title="Used books file"
              icon="add"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => router.push({ pathname: "/(seller)/BulkUpload", params: { type: "USED" } })}
            />
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon="cloud-upload-outline"
            title="No bulk uploads yet"
            message="List many books at once by filling our Excel or CSV template."
          />
        }
        renderItem={({ item }) => {
          const sc = STATUS[item.status];
          return (
            <TouchableOpacity
              style={st.card}
              activeOpacity={0.85}
              onPress={() => router.push({ pathname: "/(seller)/BulkJob", params: { id: String(item.id) } })}
            >
              <Ionicons name="document-text-outline" size={26} color={COLORS.primary} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={st.title} numberOfLines={1}>
                  {item.file_name}
                </Text>
                <Text style={s.hint}>
                  {item.listing_type === "USED" ? "Used" : "New"} · {formatDateTime(item.created_at)}
                </Text>
                <Text style={s.hint}>
                  {item.counts.total} rows · {item.counts.submitted} submitted
                  {item.counts.failed ? ` · ${item.counts.failed} errors` : ""}
                </Text>
              </View>
              <Pill text={sc.label} color={sc.color} bg={sc.bg} />
            </TouchableOpacity>
          );
        }}
      />
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 14,
    marginTop: SPACING.sm,
  },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.9), color: COLORS.black },
});
