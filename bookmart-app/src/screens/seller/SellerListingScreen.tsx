import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type SellerListingDetail } from "@/api/seller";
import {
  DOC_TYPES,
  Field,
  KV,
  Note,
  Pill,
  PrimaryButton,
  Section,
  StateBadge,
  confirm,
  openDownload,
  pickFile,
  s,
  useReference,
} from "@/components/seller/SellerUI";
import { BookCover, ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors, formatDateTime, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const ACTION_LABEL: Record<string, string> = {
  CREATED: "Listing created",
  DRAFT_SAVED: "Draft saved",
  SUBMITTED: "Submitted",
  EDITED: "Edited",
  PAUSED: "Paused",
  RESUMED: "Resumed",
  ARCHIVED: "Archived",
  APPEALED: "Appeal sent",
  EVIDENCE_SUBMITTED: "Evidence sent",
  CORRECTION_REQUESTED: "Catalogue correction requested",
  APPROVED: "Approved by Bookmart",
  REJECTED: "Rejected by Bookmart",
  CHANGES_REQUESTED: "Changes requested by Bookmart",
  REVERIFICATION_OPENED: "Re-verification opened",
  INVENTORY_UPDATED: "Price / stock updated",
  CATALOGUE_CORRECTED: "Catalogue corrected",
  CORRECTION_DECLINED: "Correction declined",
};

type Sheet = null | "appeal" | "correction" | "stock";

export default function SellerListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const ref = useReference();
  const q = useQuery({ queryKey: SELLER_KEYS.listing(id), queryFn: () => sellerApi.listing(id) });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [uploaded, setUploaded] = useState<{ id: number; kind: string; name: string }[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);

  const refresh = (l?: SellerListingDetail) => {
    if (l) queryClient.setQueryData(SELLER_KEYS.listing(id), l);
    queryClient.invalidateQueries({ queryKey: ["seller"] });
  };

  const action = useMutation({
    mutationFn: (a: "pause" | "resume" | "archive") => sellerApi.listingAction(Number(id), a),
    onSuccess: (l) => refresh(l),
    onError: (err) => Alert.alert("Couldn't update", apiErrorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: () => sellerApi.deleteListing(Number(id)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      router.back();
    },
    onError: (err) => Alert.alert("Couldn't delete", apiErrorMessage(err)),
  });
  const respond = useMutation({
    mutationFn: (message: string) =>
      sellerApi.respond(
        Number(id),
        message,
        uploaded.map((d) => d.id)
      ),
    onSuccess: (l) => {
      setUploaded([]);
      refresh(l);
      Alert.alert("Sent for review", "We'll check your documents and update the listing.");
    },
    onError: (err) => Alert.alert("Couldn't send", apiErrorMessage(err)),
  });

  if (q.isLoading || !ref.data) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Listing" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const l = q.data;
  const docLabel = (k: string) => ref.data!.document_kinds.find((d) => d.value === k)?.label ?? k;

  const upload = async (kind: string) => {
    const file = await pickFile({
      types: DOC_TYPES,
      extensions: ["pdf", "jpg", "jpeg", "png", "webp", "heic"],
      maxMb: 5,
    });
    if (!file) return;
    setUploading(kind);
    try {
      const d = await sellerApi.uploadDocument(file, kind, l.id);
      setUploaded((x) => [...x.filter((y) => y.kind !== kind), d]);
    } catch (err) {
      Alert.alert("Upload failed", apiErrorMessage(err));
    } finally {
      setUploading(null);
    }
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header
        title="Listing"
        backButton
        rightElement={
          l.can_edit ? (
            <TouchableOpacity
              hitSlop={10}
              onPress={() => router.push({ pathname: "/(seller)/ListingForm", params: { id: String(l.id) } })}
            >
              <Ionicons name="create-outline" size={24} color={COLORS.primary} />
            </TouchableOpacity>
          ) : undefined
        }
      />
      <ScrollView contentContainerStyle={s.content}>
        <Section>
          <View style={[s.row, { alignItems: "flex-start" }]}>
            <BookCover uri={l.cover_url} title={l.title} width={rem(5.4)} height={rem(7.8)} radius={10} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={st.title}>{l.title}</Text>
              {!!l.authors.length && <Text style={s.hint}>{l.authors.join(", ")}</Text>}
              <Text style={s.body}>{l.listing_type === "USED" ? `Pre-owned · ${l.condition_label}` : "New"}</Text>
              <View style={[s.row, { flexWrap: "wrap" }]}>
                <StateBadge state={l.state} label={l.state_label} />
                <Pill text={l.verification_label} />
              </View>
            </View>
          </View>
          {l.images.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {l.images.map((img) => (
                <View key={img.url} style={{ gap: 4 }}>
                  <Image source={{ uri: img.url }} style={st.thumb} contentFit="cover" />
                  <Text style={[s.hint, { width: rem(4.4) }]} numberOfLines={1}>
                    {img.label}
                  </Text>
                </View>
              ))}
            </ScrollView>
          )}
        </Section>

        {l.state === "CHANGES_REQUIRED" && (
          <Section title="Bookmart needs something from you" icon="alert-circle-outline">
            <Note kind="warn" text={l.review_note ?? "Please update the listing."} />
            {!!l.verification_code && (
              <View style={st.code}>
                <Text style={s.hint}>Write this code on paper and photograph it next to the book:</Text>
                <Text style={st.codeText}>{l.verification_code}</Text>
              </View>
            )}
            {l.requested_documents.map((k) => {
              const done = uploaded.find((d) => d.kind === k);
              return (
                <TouchableOpacity key={k} style={st.docRow} onPress={() => upload(k)}>
                  <Ionicons
                    name={done ? "checkmark-circle" : "cloud-upload-outline"}
                    size={20}
                    color={done ? COLORS.green : COLORS.primary}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={st.docTitle}>{docLabel(k)}</Text>
                    <Text style={s.hint}>
                      {done ? done.name : uploading === k ? "Uploading…" : "PDF or photo, up to 5 MB"}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
            <Text style={s.hint}>
              To change the photos, condition or details, tap Edit (top right) and resubmit. To send documents only,
              upload them and send.
            </Text>
            {l.requested_documents.length > 0 && (
              <PrimaryButton
                title="Send for review"
                onPress={() => respond.mutate("")}
                loading={respond.isPending}
                disabled={l.requested_documents.some((k) => !uploaded.find((d) => d.kind === k))}
              />
            )}
          </Section>
        )}

        {l.state === "REJECTED" && (
          <Section title="Why it was rejected" icon="close-circle-outline">
            <Note kind="error" text={l.rejection_reason ?? "This listing did not meet the listing policy."} />
            {l.can_appeal ? (
              <PrimaryButton title="Appeal this decision" variant="outline" onPress={() => setSheet("appeal")} />
            ) : (
              <Text style={s.hint}>
                This decision is final. You can delete this listing and create a new, corrected one.
              </Text>
            )}
          </Section>
        )}

        {l.state === "PENDING" && (
          <Note
            kind="info"
            title="In review"
            text="We usually review within 24–48 hours. You'll get a notification when it's decided."
          />
        )}

        {l.flags.length > 0 && ["PENDING", "CHANGES_REQUIRED"].includes(l.state) && (
          <Section title="What we're checking" icon="search-outline">
            {l.flags.map((f) => (
              <Text key={f.code} style={s.body}>
                • {f.label}
              </Text>
            ))}
          </Section>
        )}

        <Section
          title="Price & stock"
          icon="pricetag-outline"
          right={
            l.can_edit && l.state !== "DRAFT" ? (
              <TouchableOpacity onPress={() => setSheet("stock")}>
                <Text style={st.link}>Update</Text>
              </TouchableOpacity>
            ) : undefined
          }
        >
          <KV k="Selling price" v={l.price ? formatINR(l.price) : "—"} bold />
          <KV
            k={l.listing_type === "USED" ? "Original price" : "MRP"}
            v={
              l.listing_type === "USED"
                ? l.original_price
                  ? formatINR(l.original_price)
                  : null
                : l.mrp
                  ? formatINR(l.mrp)
                  : null
            }
          />
          {l.discount_percentage > 0 && <KV k="Discount" v={`${l.discount_percentage}%`} />}
          <KV k="In stock" v={l.stock} />
          <KV k="Sold" v={l.sold_count} />
          <KV k="Min. order" v={l.min_order_qty} />
          <KV k="SKU" v={l.sku} />
        </Section>

        <Section title="Book" icon="book-outline">
          <KV k="ISBN" v={l.isbn ?? "No ISBN"} />
          <KV k="Publisher" v={l.book?.publisher} />
          <KV k="Edition" v={[l.book?.edition, l.book?.publication_year].filter(Boolean).join(" · ")} />
          <KV
            k="Catalogue"
            v={
              l.catalogue
                ? `#${l.catalogue.id} · ${l.catalogue.status === "APPROVED" ? "Approved" : "Pending review"}`
                : null
            }
          />
          {l.edition_differences.length > 0 && (
            <Note kind="warn" text={`Your copy differs from the catalogue: ${l.edition_differences.join(", ")}.`} />
          )}
          {l.listing_type === "USED" && (
            <>
              <KV k="Defects" v={l.defects.length ? l.defects.map((d) => d.label).join(", ") : "None"} />
              {!!l.defect_description && <Text style={s.hint}>{l.defect_description}</Text>}
            </>
          )}
          {!!l.catalogue && l.state !== "DRAFT" && (
            <TouchableOpacity onPress={() => setSheet("correction")}>
              <Text style={st.link}>Something wrong with the book details? Request a correction</Text>
            </TouchableOpacity>
          )}
        </Section>

        <Section title="Shipping" icon="cube-outline">
          <KV k="Pickup" v={l.pickup_label} />
          <KV k="Dispatch" v={l.dispatch_label} />
          {!!l.shipping && (
            <KV
              k="Packed"
              v={`${l.shipping.packed_weight_g} g · ${l.shipping.length_cm}×${l.shipping.width_cm}×${l.shipping.height_cm} cm`}
            />
          )}
        </Section>

        {l.documents.length > 0 && (
          <Section
            title="Documents"
            icon="document-attach-outline"
            subtitle="Private. Only you and Bookmart reviewers can open them."
          >
            {l.documents.map((d) => (
              <TouchableOpacity
                key={d.id}
                style={st.docRow}
                onPress={() => openDownload({ kind: "document", document_id: d.id })}
              >
                <Ionicons name="document-text-outline" size={20} color={COLORS.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={st.docTitle}>{docLabel(d.kind)}</Text>
                  <Text style={s.hint}>{d.name}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={COLORS.textMuted} />
              </TouchableOpacity>
            ))}
          </Section>
        )}

        <View style={{ gap: SPACING.sm }}>
          {l.is_live && (
            <PrimaryButton
              title="View in store"
              icon="eye-outline"
              variant="outline"
              onPress={() => router.push({ pathname: "/(store-screens)/StoreProduct", params: { id: String(l.id) } })}
            />
          )}
          {l.can_pause && (
            <PrimaryButton
              title="Pause selling"
              icon="pause"
              variant="outline"
              loading={action.isPending}
              onPress={() => action.mutate("pause")}
            />
          )}
          {l.can_resume && (
            <PrimaryButton
              title="Resume selling"
              icon="play"
              loading={action.isPending}
              onPress={() => action.mutate("resume")}
            />
          )}
          {l.can_archive && (
            <PrimaryButton
              title="Archive"
              icon="archive-outline"
              variant="ghost"
              danger
              onPress={async () => {
                if (
                  await confirm(
                    "Archive this listing?",
                    "It will be hidden from buyers and can't be edited again.",
                    "Archive",
                    true
                  )
                )
                  action.mutate("archive");
              }}
            />
          )}
          {l.can_delete && (
            <PrimaryButton
              title="Delete"
              icon="trash-outline"
              variant="ghost"
              danger
              loading={remove.isPending}
              onPress={async () => {
                if (await confirm("Delete this listing?", "This can't be undone.", "Delete", true)) remove.mutate();
              }}
            />
          )}
        </View>

        {l.audit.length > 0 && (
          <Section title="History" icon="time-outline">
            {l.audit.map((a, i) => (
              <View key={i} style={st.audit}>
                <View style={[st.auditDot, a.actor_role === "ADMIN" && { backgroundColor: COLORS.blue }]} />
                <View style={{ flex: 1 }}>
                  <Text style={st.docTitle}>{ACTION_LABEL[a.action] ?? a.action}</Text>
                  {!!a.note && <Text style={s.hint}>{a.note}</Text>}
                  <Text style={s.hint}>{formatDateTime(a.at)}</Text>
                </View>
              </View>
            ))}
          </Section>
        )}
      </ScrollView>

      <AppealSheet visible={sheet === "appeal"} listing={l} onClose={() => setSheet(null)} onDone={refresh} />
      <CorrectionSheet visible={sheet === "correction"} listing={l} onClose={() => setSheet(null)} />
      <StockSheet visible={sheet === "stock"} listing={l} onClose={() => setSheet(null)} onDone={() => q.refetch()} />
    </SafeAreaView>
  );
}

function BottomSheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable style={s.backdrop} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, SPACING.md), maxHeight: "85%" }]}>
          <View style={s.sheetHandle} />
          <View style={s.sheetHeader}>
            <Text style={s.sheetTitle}>{title}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <ScrollView
            contentContainerStyle={{ paddingHorizontal: SPACING.md, gap: SPACING.md }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function AppealSheet({
  visible,
  listing,
  onClose,
  onDone,
}: {
  visible: boolean;
  listing: SellerListingDetail;
  onClose: () => void;
  onDone: (l: SellerListingDetail) => void;
}) {
  const [message, setMessage] = useState("");
  const [docs, setDocs] = useState<{ id: number; name: string }[]>([]);
  const [error, setError] = useState("");
  const m = useMutation({
    mutationFn: () =>
      sellerApi.appeal(
        listing.id,
        message.trim(),
        docs.map((d) => d.id)
      ),
    onSuccess: (l) => {
      onDone(l);
      onClose();
      Alert.alert("Appeal sent", "A reviewer will look at it again. Appeals are decided once.");
    },
    onError: (err) => setError(apiFieldErrors(err).message ?? apiErrorMessage(err)),
  });
  const add = async () => {
    const f = await pickFile({ types: DOC_TYPES, extensions: ["pdf", "jpg", "jpeg", "png", "webp", "heic"], maxMb: 5 });
    if (!f) return;
    try {
      const d = await sellerApi.uploadDocument(f, "OTHER", listing.id);
      setDocs((x) => [...x, d]);
    } catch (err) {
      Alert.alert("Upload failed", apiErrorMessage(err));
    }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Appeal the decision">
      <Note
        kind="warn"
        text="You can appeal once. Explain clearly why the listing meets the policy and attach proof if you have it."
      />
      <Field
        label="Your explanation"
        required
        value={message}
        onChangeText={(v) => {
          setMessage(v);
          setError("");
        }}
        multiline
        maxLength={1000}
        error={error}
        hint={`${message.trim().length}/20 characters minimum`}
      />
      {docs.map((d) => (
        <Text key={d.id} style={s.hint}>
          📎 {d.name}
        </Text>
      ))}
      <PrimaryButton title="Attach a document (optional)" icon="attach" variant="outline" onPress={add} />
      <PrimaryButton
        title="Send appeal"
        onPress={() => (message.trim().length < 20 ? setError("Write at least 20 characters.") : m.mutate())}
        loading={m.isPending}
      />
    </BottomSheet>
  );
}

function CorrectionSheet({
  visible,
  listing,
  onClose,
}: {
  visible: boolean;
  listing: SellerListingDetail;
  onClose: () => void;
}) {
  const [message, setMessage] = useState("");
  const [p, setP] = useState({ title: "", publisher: "", edition: "", publication_year: "" });
  const [error, setError] = useState("");
  const m = useMutation({
    mutationFn: () =>
      sellerApi.correction(listing.id, message.trim(), {
        ...(p.title && { title: p.title }),
        ...(p.publisher && { publisher: p.publisher }),
        ...(p.edition && { edition: p.edition }),
        ...(p.publication_year && { publication_year: Number(p.publication_year) }),
      }),
    onSuccess: (r) => {
      onClose();
      Alert.alert("Correction requested", r.detail);
    },
    onError: (err) => setError(apiFieldErrors(err).message ?? apiErrorMessage(err)),
  });
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Request a correction">
      <Text style={s.body}>
        Catalogue records are shared by all sellers, so changes are checked by our team. Fill only what's wrong.
      </Text>
      <Field label="What is wrong?" required value={message} onChangeText={setMessage} multiline error={error} />
      <Field
        label="Correct title"
        value={p.title}
        onChangeText={(v) => setP({ ...p, title: v })}
        placeholder={listing.book?.title}
      />
      <Field label="Correct publisher" value={p.publisher} onChangeText={(v) => setP({ ...p, publisher: v })} />
      <View style={s.row}>
        <Field label="Edition" value={p.edition} onChangeText={(v) => setP({ ...p, edition: v })} style={{ flex: 1 }} />
        <Field
          label="Year"
          value={p.publication_year}
          onChangeText={(v) => setP({ ...p, publication_year: v.replace(/\D/g, "") })}
          keyboardType="number-pad"
          maxLength={4}
          style={{ flex: 1 }}
        />
      </View>
      <PrimaryButton
        title="Send request"
        onPress={() => (message.trim().length < 10 ? setError("Describe the problem (10+ characters).") : m.mutate())}
        loading={m.isPending}
      />
    </BottomSheet>
  );
}

function StockSheet({
  visible,
  listing,
  onClose,
  onDone,
}: {
  visible: boolean;
  listing: SellerListingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [price, setPrice] = useState(listing.price ?? "");
  const [qty, setQty] = useState(String(listing.stock));
  const [error, setError] = useState("");
  const m = useMutation({
    mutationFn: () => sellerApi.inventory([{ id: listing.id, price: Number(price), quantity: Number(qty) }]),
    onSuccess: (r) => {
      const res = r.results[0];
      if (!res?.ok) return setError(res?.error ?? "Couldn't update.");
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      onDone();
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Update price & stock">
      <Text style={s.hint}>Price and stock changes go live immediately and don't need review.</Text>
      <Field
        label="Selling price"
        prefix="₹"
        value={price}
        onChangeText={(v) => setPrice(v.replace(/[^\d.]/g, ""))}
        keyboardType="decimal-pad"
      />
      <Field
        label="Stock"
        value={qty}
        onChangeText={(v) => setQty(v.replace(/\D/g, ""))}
        keyboardType="number-pad"
        hint="0 marks it out of stock."
      />
      {!!error && <Note kind="error" text={error} />}
      <PrimaryButton title="Save" onPress={() => m.mutate()} loading={m.isPending} disabled={!price || qty === ""} />
    </BottomSheet>
  );
}

const st = StyleSheet.create({
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.black },
  thumb: { width: rem(4.4), height: rem(5.6), borderRadius: 8, backgroundColor: COLORS.secondary },
  link: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  code: { backgroundColor: COLORS.background, padding: 12, borderRadius: 12, gap: 4, alignItems: "center" },
  codeText: { fontFamily: FONTS.montserrat.extraBold, fontSize: rem(1.6), letterSpacing: 3, color: COLORS.black },
  docRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  docTitle: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.85), color: COLORS.black },
  audit: { flexDirection: "row", gap: 10 },
  auditDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.primary, marginTop: 4 },
});
