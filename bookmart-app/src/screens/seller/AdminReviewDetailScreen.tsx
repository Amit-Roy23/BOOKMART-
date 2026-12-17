import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi } from "@/api/seller";
import {
  CheckRow,
  Chips,
  Field,
  Footer,
  FormScreen,
  KV,
  Note,
  Pill,
  PrimaryButton,
  Section,
  openDownload,
  s,
  useReference,
} from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { REQUEST_LABEL } from "@/screens/seller/AdminReviewScreen";
import { apiErrorMessage, apiFieldErrors, formatDateTime, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

type Decision = "APPROVE" | "CHANGES_REQUIRED" | "REJECT";
const TEMPLATES: Record<Exclude<Decision, "APPROVE">, string[]> = {
  CHANGES_REQUIRED: [
    "Photos are blurry or cropped. Upload clear photos of the actual book.",
    "Please upload the publication/copyright page photo.",
    "The condition grade does not match the photos. Choose the correct grade.",
    "Edition or publisher does not match the ISBN. Correct the book details.",
  ],
  REJECT: [
    "Photos suggest a pirated or photocopied book.",
    "The book has missing or unreadable pages.",
    "Prohibited item under the listing policy.",
    "Stock photos used instead of photos of the actual book.",
  ],
};
const DECL_LABEL: Record<string, string> = {
  authenticity: "Genuine and legally sourced",
  stock_available: "Stock available",
  listing_policy: "Listing policy accepted",
  actual_photos: "Photos of actual book",
  condition_accuracy: "Condition accurate",
};

export default function AdminReviewDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const ref = useReference();
  const q = useQuery({ queryKey: SELLER_KEYS.reviewDetail(id), queryFn: () => sellerApi.reviewDetail(id) });
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [docs, setDocs] = useState<string[]>([]);
  const [code, setCode] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);

  const done = (detail: string) => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    Alert.alert("Done", detail);
    router.back();
  };
  const decide = useMutation({
    mutationFn: () =>
      sellerApi.decide(Number(id), {
        decision: decision!,
        reason: reason.trim(),
        requested_documents: decision === "CHANGES_REQUIRED" ? docs : [],
        verification_code: decision === "CHANGES_REQUIRED" && code,
      }),
    onSuccess: (r) => done(r.detail),
    onError: (err) => setError(apiFieldErrors(err).reason ?? apiErrorMessage(err)),
  });
  const correction = useMutation({
    mutationFn: () =>
      sellerApi.decideCorrection(Number(id), {
        decision: decision === "APPROVE" ? "APPROVE" : "REJECT",
        reason: reason.trim(),
      }),
    onSuccess: (r) => done(r.detail),
    onError: (err) => setError(apiFieldErrors(err).reason ?? apiErrorMessage(err)),
  });

  if (q.isLoading || !ref.data) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Review" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );
  const { request: r, listing: l, catalogue: c, seller, history } = q.data;
  const isCorrection = r.type === "CATALOGUE_CORRECTION";
  const docLabel = (k: string) => ref.data!.document_kinds.find((d) => d.value === k)?.label ?? k;
  const reasonRequired = decision !== null && decision !== "APPROVE";

  const submit = () => {
    if (!decision) return;
    if (reasonRequired && reason.trim().length < 10)
      return setError("Tell the seller exactly what is wrong (at least 10 characters).");
    setError("");
    (isCorrection ? correction : decide).mutate();
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title={REQUEST_LABEL[r.type] ?? "Review"} backButton />
      <FormScreen>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <Section>
            <Text style={st.title}>{l.title}</Text>
            <Text style={s.hint}>
              {l.authors.join(", ") || "Unknown author"} · {l.isbn ?? `No ISBN (${l.no_isbn_reason ?? "—"})`}
            </Text>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              <Pill text={l.listing_type === "USED" ? `Used · ${l.condition_label}` : "New"} />
              <Pill text={r.origin === "BULK" ? "Bulk" : "Individual"} color={COLORS.blue} bg={COLORS.blueLight} />
              {l.risk_score > 0 && <Pill text={`Risk ${l.risk_score}`} color={COLORS.red} bg={COLORS.redLight} />}
            </View>
            {r.flags.length > 0 && (
              <Note kind="warn" title="Flags" text={r.flags.map((f) => `• ${f.label}`).join("\n")} />
            )}
            {!!r.seller_note && <Note kind="info" title="Seller says" text={r.seller_note} />}
            {!!l.appeal_message && r.type === "APPEAL" && <Note kind="info" title="Appeal" text={l.appeal_message} />}
          </Section>

          <Section title={`Photos (${l.images.length})`} icon="images-outline">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {l.images.map((img) => (
                <TouchableOpacity key={img.url} onPress={() => setZoom(img.url)}>
                  <Image source={{ uri: img.url }} style={st.photo} contentFit="cover" />
                  <Text style={[s.hint, { width: rem(6) }]} numberOfLines={1}>
                    {img.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {!!l.publication_page_unavailable_reason && (
              <KV k="No publication page" v={l.publication_page_unavailable_reason} />
            )}
          </Section>

          {isCorrection && r.proposed && (
            <Section title="Proposed correction" icon="git-compare-outline">
              {Object.entries(r.proposed).map(([k, v]) => (
                <KV
                  key={k}
                  k={k.replace(/_/g, " ")}
                  v={`${String((c as Record<string, unknown> | null)?.[k] ?? "—")} → ${Array.isArray(v) ? v.join(", ") : String(v)}`}
                />
              ))}
            </Section>
          )}

          <Section title="Offer" icon="pricetag-outline">
            <KV k="Price" v={l.price ? formatINR(l.price) : "—"} bold />
            <KV k={l.listing_type === "USED" ? "Original price" : "MRP"} v={l.mrp ?? l.original_price} />
            <KV k="Stock" v={l.stock} />
            <KV k="Publisher" v={l.book?.publisher} />
            <KV k="Edition / year" v={[l.book?.edition, l.book?.publication_year].filter(Boolean).join(" · ")} />
            <KV k="Binding" v={l.book?.binding} />
            {l.listing_type === "USED" && (
              <>
                <KV k="Defects" v={l.defects.map((d) => d.label).join(", ") || "None"} />
                <KV k="All pages present" v={l.all_pages_present === null ? "—" : l.all_pages_present ? "Yes" : "No"} />
                {!!l.defect_description && <Text style={s.hint}>{l.defect_description}</Text>}
              </>
            )}
            {l.edition_differences.length > 0 && (
              <Note kind="warn" text={`Differs from catalogue: ${l.edition_differences.join(", ")}`} />
            )}
          </Section>

          {c && (
            <Section title="Catalogue record" icon="library-outline">
              <KV k="Record" v={`#${c.catalogue_id} · ${c.status}`} />
              <KV k="Title" v={c.title} />
              <KV k="Publisher" v={c.publisher} />
              <KV k="Source" v={c.source} />
              <KV k="Other live offers" v={c.other_active_offers} />
              {c.created_by_seller_id === seller.id && c.status === "PENDING_REVIEW" && (
                <Note kind="info" text="Created by this seller. Approving the listing approves this record." />
              )}
            </Section>
          )}

          <Section title="Seller" icon="storefront-outline">
            <KV k="Store" v={seller.store_name} bold />
            <KV k="Trust" v={`${seller.trust_level} · ${seller.approved_listings} approved`} />
            <KV
              k="Type"
              v={
                seller.seller_type === "BUSINESS" ? `Business${seller.gstin ? ` · ${seller.gstin}` : ""}` : "Individual"
              }
            />
            <KV k="Joined" v={formatDateTime(seller.joined_at)} />
          </Section>

          {(l.documents.length > 0 || l.declarations) && (
            <Section title="Evidence & declarations" icon="shield-checkmark-outline">
              {l.documents.map((d) => (
                <TouchableOpacity
                  key={d.id}
                  style={s.row}
                  onPress={() => openDownload({ kind: "document", document_id: d.id })}
                >
                  <Ionicons name="document-text-outline" size={18} color={COLORS.primary} />
                  <Text style={[st.link, { flex: 1 }]} numberOfLines={1}>
                    {docLabel(d.kind)} · {d.name}
                  </Text>
                </TouchableOpacity>
              ))}
              {l.declarations &&
                Object.entries(DECL_LABEL).map(([k, label]) =>
                  k === "condition_accuracy" && l.listing_type !== "USED" ? null : (
                    <KV key={k} k={label} v={l.declarations![k as keyof typeof l.declarations] ? "✓" : "✗"} />
                  )
                )}
            </Section>
          )}

          {history.length > 0 && (
            <Section title="Earlier requests" icon="time-outline">
              {history.map((h) => (
                <KV
                  key={h.id}
                  k={`${REQUEST_LABEL[h.type] ?? h.type} · ${formatDateTime(h.created_at)}`}
                  v={h.decision ?? h.status}
                />
              ))}
            </Section>
          )}

          {q.data.can_decide ? (
            <Section title="Decision" icon="hammer-outline">
              <Chips<Decision>
                options={
                  isCorrection
                    ? [
                        { value: "APPROVE", label: "Apply correction" },
                        { value: "REJECT", label: "Decline", danger: true },
                      ]
                    : [
                        { value: "APPROVE", label: "Approve" },
                        { value: "CHANGES_REQUIRED", label: "Request changes" },
                        { value: "REJECT", label: "Reject", danger: true },
                      ]
                }
                value={decision}
                onChange={(d) => {
                  setDecision(d);
                  setError("");
                }}
              />
              {r.type === "APPEAL" && decision === "REJECT" && (
                <Note kind="warn" text="Rejecting an appeal is final. The seller cannot appeal again." />
              )}
              {decision && decision !== "APPROVE" && !isCorrection && (
                <Chips<string>
                  label="Quick reasons"
                  options={TEMPLATES[decision].map((t) => ({ value: t, label: t }))}
                  value={null}
                  onChange={(t) => setReason((cur) => (cur ? `${cur} ${t}` : t))}
                />
              )}
              {decision && (
                <Field
                  label={decision === "APPROVE" ? "Note (optional)" : "Message to the seller"}
                  required={reasonRequired}
                  value={reason}
                  onChangeText={setReason}
                  multiline
                  maxLength={1000}
                  error={error}
                />
              )}
              {decision === "CHANGES_REQUIRED" && (
                <>
                  <Chips<string>
                    multi
                    label="Ask for documents"
                    options={ref.data.document_kinds.filter((d) => d.value !== "VERIFICATION_PHOTO")}
                    value={docs}
                    onChange={(k) => setDocs((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]))}
                  />
                  <CheckRow
                    checked={code}
                    onToggle={() => setCode(!code)}
                    title="Ask for a verification-code photo"
                    subtitle="The seller photographs the book with a one-time code to prove they have it."
                  />
                </>
              )}
            </Section>
          ) : (
            <Note kind="info" title={`Decided: ${r.decision ?? r.status}`} text={r.reason || undefined} />
          )}
        </ScrollView>
        {q.data.can_decide && (
          <Footer>
            <PrimaryButton
              title={decision ? "Submit decision" : "Choose a decision"}
              disabled={!decision}
              danger={decision === "REJECT"}
              loading={decide.isPending || correction.isPending}
              onPress={submit}
            />
          </Footer>
        )}
      </FormScreen>

      <Modal visible={!!zoom} transparent animationType="fade" onRequestClose={() => setZoom(null)}>
        <Pressable style={st.zoomBg} onPress={() => setZoom(null)}>
          {zoom && <Image source={{ uri: zoom }} style={{ width: "100%", height: "80%" }} contentFit="contain" />}
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.black },
  photo: { width: rem(6), height: rem(8), borderRadius: 8, backgroundColor: COLORS.secondary },
  link: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.82), color: COLORS.primary },
  zoomBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.md,
  },
});
