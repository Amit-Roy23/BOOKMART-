import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import React, { memo, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type BulkJob, type BulkRow } from "@/api/seller";
import {
  Footer,
  Note,
  Pill,
  PrimaryButton,
  Tabs,
  ZIP_TYPES,
  confirm,
  openDownload,
  pickFile,
  pickImage,
  s,
  useReference,
} from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatDateTime } from "@/utils/format";
import { rem } from "@/utils/responsive";

type Filter = "all" | "ready" | "review" | "failed" | "submitted";
const STATUS: Record<
  BulkRow["status"],
  { label: string; color: string; bg: string; icon: keyof typeof Ionicons.glyphMap }
> = {
  READY: { label: "Ready", color: COLORS.green, bg: COLORS.greenlight, icon: "checkmark-circle" },
  REVIEW: { label: "Needs review", color: COLORS.blue, bg: COLORS.blueLight, icon: "eye" },
  FAILED: { label: "Error", color: COLORS.red, bg: COLORS.redLight, icon: "alert-circle" },
  SUBMITTED: { label: "Submitted", color: COLORS.primary, bg: COLORS.secondary, icon: "cloud-done" },
};
const CATALOGUE: Record<BulkRow["catalogue_status"], string> = {
  MATCHED: "Matched in Bookmart catalogue",
  EXTERNAL_MATCH: "Found in an online book database",
  NOT_FOUND: "ISBN not found — will be reviewed",
  NO_ISBN: "No ISBN — will be reviewed",
};

export default function BulkJobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const ref = useReference();
  const q = useQuery({ queryKey: SELLER_KEYS.bulkJob(id), queryFn: () => sellerApi.bulkJob(id) });
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<number | null>(null);
  const [busyRow, setBusyRow] = useState<number | null>(null);

  const apply = (job: BulkJob) => {
    queryClient.setQueryData(SELLER_KEYS.bulkJob(id), job);
    queryClient.invalidateQueries({ queryKey: SELLER_KEYS.bulkJobs });
  };
  const addZip = useMutation({
    mutationFn: async () => {
      const zip = await pickFile({ types: ZIP_TYPES, extensions: ["zip"], maxMb: 60 });
      return zip ? sellerApi.addBulkZip(Number(id), zip) : null;
    },
    onSuccess: (job) => job && apply(job),
    onError: (err) => Alert.alert("Couldn't read the ZIP", apiErrorMessage(err)),
  });
  const submit = useMutation({
    mutationFn: () => sellerApi.submitBulkJob(Number(id)),
    onSuccess: (job) => {
      apply(job);
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      const live = job.rows?.filter((r) => r.result === "LIVE").length ?? 0;
      const review = job.rows?.filter((r) => r.result === "IN_REVIEW").length ?? 0;
      Alert.alert(
        "Submitted",
        `${job.created ?? 0} listing${job.created === 1 ? "" : "s"} created. ${live} live, ${review} in review.${
          job.counts.failed ? ` Fix the ${job.counts.failed} rows with errors and upload them again.` : ""
        }`
      );
    },
    onError: (err) => Alert.alert("Couldn't submit", apiErrorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: () => sellerApi.deleteBulkJob(Number(id)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SELLER_KEYS.bulkJobs });
      router.back();
    },
    onError: (err) => Alert.alert("Couldn't delete", apiErrorMessage(err)),
  });

  const rows = useMemo(() => {
    const all = q.data?.rows ?? [];
    return filter === "all" ? all : all.filter((r) => r.status === filter.toUpperCase());
  }, [q.data, filter]);

  if (q.isLoading || !ref.data) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Bulk upload" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const job = q.data;
  const c = job.counts;
  const typeLabel = (t: string) => ref.data!.image_types.find((x) => x.value === t)?.label ?? t;
  const toSubmit = c.ready + c.review;

  const addPhoto = async (row: BulkRow, type: string) => {
    const f = await pickImage();
    if (!f) return;
    setBusyRow(row.row_number);
    try {
      apply(await sellerApi.addBulkRowImage(job.id, row.row_number, type, f));
    } catch (err) {
      Alert.alert("Upload failed", apiErrorMessage(err));
    } finally {
      setBusyRow(null);
    }
  };
  const removePhoto = async (row: BulkRow, url: string) => {
    setBusyRow(row.row_number);
    try {
      apply(await sellerApi.removeBulkRowImage(job.id, row.row_number, url));
    } catch (err) {
      Alert.alert("Couldn't remove", apiErrorMessage(err));
    } finally {
      setBusyRow(null);
    }
  };
  const pickType = (row: BulkRow) => {
    const options = row.missing_images.length
      ? row.missing_images
      : ref
          .data!.image_types.map((t) => t.value)
          .filter((t) => t !== "FRONT" || !row.images.some((i) => i.type === "FRONT"));
    Alert.alert("Which photo?", undefined, [
      ...options.slice(0, 6).map((t) => ({ text: typeLabel(t), onPress: () => void addPhoto(row, t) })),
      { text: "Cancel", style: "cancel" as const },
    ]);
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Check your file" backButton />
      <FlatList
        data={rows}
        keyExtractor={(r) => String(r.row_number)}
        contentContainerStyle={[s.content, { paddingBottom: 140 }]}
        ListHeaderComponent={
          <View style={{ gap: SPACING.md }}>
            <View style={st.summary}>
              <Text style={st.file} numberOfLines={1}>
                {job.file_name}
              </Text>
              <Text style={s.hint}>
                {job.listing_type === "USED" ? "Used books" : "New books"} · uploaded {formatDateTime(job.created_at)}
              </Text>
              <View style={st.counts}>
                <Count n={c.total} label="Rows" />
                <Count n={c.ready} label="Ready" color={COLORS.green} />
                <Count n={c.review} label="Review" color={COLORS.blue} />
                <Count n={c.failed} label="Errors" color={COLORS.red} />
                <Count n={c.submitted} label="Submitted" color={COLORS.primary} />
              </View>
            </View>
            {c.failed > 0 && (
              <Note kind="warn" title={`${c.failed} row${c.failed === 1 ? " has" : "s have"} errors`}>
                <Text style={s.hint}>
                  Fix photos here, or download the error file, correct those rows and upload it as a new file. Rows
                  already submitted are skipped, so nothing is listed twice.
                </Text>
                <PrimaryButton
                  title="Download error file"
                  icon="download-outline"
                  variant="outline"
                  onPress={() => openDownload({ kind: "errors", job_id: job.id, format: "xlsx" })}
                />
              </Note>
            )}
            {job.unmatched_images.length > 0 && (
              <Note
                kind="info"
                title="Some photos didn't match a row"
                text={`${job.unmatched_images.slice(0, 6).join(", ")}${job.unmatched_images.length > 6 ? "…" : ""}. Folder names must equal the image_group_id column.`}
              />
            )}
            <PrimaryButton
              title="Add photos from a ZIP"
              icon="images-outline"
              variant="outline"
              loading={addZip.isPending}
              onPress={() => addZip.mutate()}
            />
            <Tabs<Filter>
              tabs={[
                { key: "all", label: "All", count: c.total },
                { key: "failed", label: "Errors", count: c.failed },
                { key: "ready", label: "Ready", count: c.ready },
                { key: "review", label: "Review", count: c.review },
                { key: "submitted", label: "Submitted", count: c.submitted },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </View>
        }
        renderItem={({ item }) => (
          <RowCard
            row={item}
            expanded={open === item.row_number}
            busy={busyRow === item.row_number}
            onToggle={() => setOpen(open === item.row_number ? null : item.row_number)}
            onAddPhoto={() => pickType(item)}
            onRemovePhoto={(url) => removePhoto(item, url)}
          />
        )}
        ListEmptyComponent={<Text style={[s.hint, { textAlign: "center", marginTop: SPACING.lg }]}>No rows here.</Text>}
      />
      <Footer>
        {toSubmit > 0 ? (
          <PrimaryButton
            title={`Submit ${toSubmit} book${toSubmit === 1 ? "" : "s"}`}
            icon="cloud-upload-outline"
            loading={submit.isPending}
            onPress={async () => {
              const msg = `${c.ready} go live${c.ready ? " after final checks" : ""}, ${c.review} go to review.${
                c.failed ? ` ${c.failed} rows with errors are skipped.` : ""
              }`;
              if (await confirm("Submit these books?", msg, "Submit")) submit.mutate();
            }}
          />
        ) : job.status === "PREVIEW" ? (
          <PrimaryButton
            title="Discard this upload"
            variant="outline"
            danger
            loading={remove.isPending}
            onPress={async () => {
              if (await confirm("Discard this upload?", "Nothing from it has been listed.", "Discard", true))
                remove.mutate();
            }}
          />
        ) : (
          <PrimaryButton title="Manage books" onPress={() => router.replace("/(seller)/Listings")} />
        )}
      </Footer>
    </SafeAreaView>
  );
}

const Count = ({ n, label, color = COLORS.black }: { n: number; label: string; color?: string }) => (
  <View style={{ alignItems: "center", flex: 1 }}>
    <Text style={[st.countN, { color }]}>{n}</Text>
    <Text style={st.countL}>{label}</Text>
  </View>
);

const RowCard = memo(
  ({
    row,
    expanded,
    busy,
    onToggle,
    onAddPhoto,
    onRemovePhoto,
  }: {
    row: BulkRow;
    expanded: boolean;
    busy: boolean;
    onToggle: () => void;
    onAddPhoto: () => void;
    onRemovePhoto: (url: string) => void;
  }) => {
    const sc = STATUS[row.status];
    const editable = !row.listing_id;
    return (
      <View style={st.row}>
        <TouchableOpacity style={[s.row, { alignItems: "flex-start" }]} onPress={onToggle} activeOpacity={0.8}>
          <Ionicons name={sc.icon} size={20} color={sc.color} style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={st.title} numberOfLines={expanded ? undefined : 1}>
              Row {row.row_number} · {row.title}
            </Text>
            <Text style={s.hint} numberOfLines={1}>
              {[row.isbn ?? "No ISBN", row.sku, row.price && `₹${row.price}`, row.quantity && `Qty ${row.quantity}`]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {!expanded && row.errors.length > 0 && (
              <Text style={st.err} numberOfLines={1}>
                {row.errors[0].reason}
                {row.errors.length > 1 ? ` (+${row.errors.length - 1} more)` : ""}
              </Text>
            )}
          </View>
          <Pill
            text={row.result === "LIVE" ? "Live" : row.result === "IN_REVIEW" ? "In review" : sc.label}
            color={sc.color}
            bg={sc.bg}
          />
        </TouchableOpacity>

        {expanded && (
          <View style={{ gap: SPACING.sm, marginTop: SPACING.sm }}>
            <Text style={s.hint}>{CATALOGUE[row.catalogue_status]}</Text>
            {row.errors.map((e, i) => (
              <View key={i} style={st.errBox}>
                <Text style={st.errField}>{e.field}</Text>
                <Text style={st.errText}>{e.reason}</Text>
                <Text style={s.hint}>Fix: {e.fix}</Text>
              </View>
            ))}
            {row.flags.length > 0 && (
              <Note kind="info" text={`Reviewed for: ${row.flags.map((f) => f.label).join(", ")}`} />
            )}
            <Text style={st.sub}>Photos{row.image_group_id ? ` · group ${row.image_group_id}` : ""}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {row.images.map((img) => (
                <View key={img.url}>
                  <Image source={{ uri: img.url }} style={st.thumb} contentFit="cover" />
                  <Text style={[s.hint, { width: rem(4) }]} numberOfLines={1}>
                    {img.label}
                  </Text>
                  {editable && (
                    <TouchableOpacity style={st.remove} onPress={() => onRemovePhoto(img.url)} hitSlop={6}>
                      <Ionicons name="close" size={14} color={COLORS.white} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}
              {editable && (
                <TouchableOpacity style={[st.thumb, st.add]} onPress={onAddPhoto} disabled={busy}>
                  {busy ? (
                    <ActivityIndicator color={COLORS.primary} />
                  ) : (
                    <>
                      <Ionicons name="camera-outline" size={22} color={COLORS.primary} />
                      <Text style={st.addText}>Add</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
            </ScrollView>
            {row.listing_id && (
              <PrimaryButton
                title="Open listing"
                variant="ghost"
                onPress={() => router.push({ pathname: "/(seller)/Listing", params: { id: String(row.listing_id) } })}
              />
            )}
          </View>
        )}
      </View>
    );
  }
);

const st = StyleSheet.create({
  summary: { backgroundColor: COLORS.white, borderRadius: 16, padding: 14, gap: 4 },
  file: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
  counts: { flexDirection: "row", marginTop: 10 },
  countN: { fontFamily: FONTS.montserrat.extraBold, fontSize: rem(1.2) },
  countL: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.65), color: COLORS.textMuted },
  row: { backgroundColor: COLORS.white, borderRadius: 14, padding: 12, marginTop: SPACING.sm },
  title: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  sub: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.8), color: COLORS.text },
  err: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: COLORS.red },
  errBox: { backgroundColor: COLORS.redLight, borderRadius: 10, padding: 10, gap: 2 },
  errField: { fontFamily: "monospace", fontSize: rem(0.7), color: COLORS.red },
  errText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.8), color: COLORS.black },
  thumb: { width: rem(4), height: rem(5.2), borderRadius: 8, backgroundColor: COLORS.secondary },
  add: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: COLORS.primary,
  },
  addText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.7), color: COLORS.primary },
  remove: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
});
