import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type Declarations, type ListingType, type PickedFile } from "@/api/seller";
import {
  CheckRow,
  Chips,
  DOC_TYPES,
  Footer,
  FormScreen,
  Note,
  PrimaryButton,
  SHEET_TYPES,
  Section,
  SelectField,
  ZIP_TYPES,
  openDownload,
  pickFile,
  s,
  useReference,
} from "@/components/seller/SellerUI";
import { LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";
import { rem } from "@/utils/responsive";

const DECL_NEW: { key: keyof Declarations; title: string }[] = [
  {
    key: "authenticity",
    title: "Every book in this file is genuine and legally sourced — no pirated or photocopied books.",
  },
  { key: "stock_available", title: "I have the quantities listed in the file ready to ship." },
  { key: "actual_photos", title: "My own photos (if any) show the actual books." },
  { key: "listing_policy", title: "I accept the Bookmart listing policy." },
];
const DECL_USED: { key: keyof Declarations; title: string }[] = [
  ...DECL_NEW.slice(0, 3),
  { key: "condition_accuracy", title: "Each condition grade and defect in the file is accurate." },
  DECL_NEW[3],
];

export default function BulkUploadScreen() {
  const params = useLocalSearchParams<{ type?: string }>();
  const queryClient = useQueryClient();
  const ref = useReference();
  const pickups = useQuery({ queryKey: SELLER_KEYS.pickups, queryFn: sellerApi.pickups });
  const [type, setType] = useState<ListingType>(params.type === "USED" ? "USED" : "NEW");
  const [file, setFile] = useState<PickedFile | null>(null);
  const [zip, setZip] = useState<PickedFile | null>(null);
  const [pickup, setPickup] = useState<number | null>(null);
  const [dispatch, setDispatch] = useState<number | null>(48);
  const [decl, setDecl] = useState<Declarations>({
    authenticity: false,
    stock_available: false,
    listing_policy: false,
    actual_photos: false,
    condition_accuracy: false,
  });
  const [docs, setDocs] = useState<{ id: number; name: string; kind: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (pickup === null && pickups.data?.length)
      setPickup((pickups.data.find((p) => p.is_default) ?? pickups.data[0]).id);
  }, [pickups.data, pickup]);

  const create = useMutation({
    mutationFn: () =>
      sellerApi.createBulkJob({
        file: file!,
        listing_type: type,
        default_pickup_location_id: pickup!,
        default_dispatch_hours: dispatch!,
        declarations: decl,
        images_zip: zip,
        document_ids: docs.map((d) => d.id),
      }),
    onSuccess: (job) => {
      queryClient.invalidateQueries({ queryKey: SELLER_KEYS.bulkJobs });
      queryClient.setQueryData(SELLER_KEYS.bulkJob(job.id), job);
      router.replace({ pathname: "/(seller)/BulkJob", params: { id: String(job.id) } });
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setErrors(fe);
      Alert.alert("Couldn't read the file", fe.file ?? fe.images_zip ?? apiErrorMessage(err));
    },
  });

  if (!ref.data || pickups.isLoading) return <LoadingView />;
  const declList = type === "USED" ? DECL_USED : DECL_NEW;
  const limits = ref.data.limits;

  const chooseSheet = async () => {
    const f = await pickFile({ types: SHEET_TYPES, extensions: ["xlsx", "csv"], maxMb: 4 });
    if (f) {
      setFile(f);
      setErrors((e) => ({ ...e, file: "" }));
    }
  };
  const chooseZip = async () => {
    const f = await pickFile({ types: ZIP_TYPES, extensions: ["zip"], maxMb: 60 });
    if (f) setZip(f);
  };
  const addDoc = async () => {
    const f = await pickFile({ types: DOC_TYPES, extensions: ["pdf", "jpg", "jpeg", "png", "webp", "heic"], maxMb: 5 });
    if (!f) return;
    try {
      const d = await sellerApi.uploadDocument(f, type === "USED" ? "OWNERSHIP" : "INVOICE");
      setDocs((x) => [...x, d]);
    } catch (err) {
      Alert.alert("Upload failed", apiErrorMessage(err));
    }
  };

  const submit = () => {
    const e: Record<string, string> = {};
    if (!file) e.file = "Choose the filled-in template (.xlsx or .csv).";
    if (!pickup) e.default_pickup_location_id = "Choose a default pickup location.";
    if (!dispatch) e.default_dispatch_hours = "Choose a default dispatch time.";
    declList.forEach((d) => {
      if (!decl[d.key]) e[`declarations.${d.key}`] = "Required";
    });
    setErrors(e);
    if (Object.keys(e).length)
      return Alert.alert(
        "Almost there",
        Object.values(e)[0] === "Required" ? "Accept all the declarations to continue." : Object.values(e)[0]
      );
    create.mutate();
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header
        title="Bulk upload"
        backButton
        rightElement={
          <TouchableOpacity hitSlop={10} onPress={() => router.push("/(seller)/BulkHistory")}>
            <Ionicons name="time-outline" size={22} color={COLORS.primary} />
          </TouchableOpacity>
        }
      />
      <FormScreen>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <Chips<ListingType>
            label="Books in this file"
            options={[
              { value: "NEW", label: "New books" },
              { value: "USED", label: "Used books" },
            ]}
            value={type}
            onChange={(t) => {
              setType(t);
              setFile(null);
            }}
          />

          <Section title="1. Download the template" icon="download-outline">
            <Text style={s.body}>
              Fill one book per row (up to {limits.bulk_rows_max}). The Instructions, Categories and Languages sheets
              list the allowed values. Keep the header row unchanged.
            </Text>
            <View style={s.row}>
              <PrimaryButton
                title="Excel (.xlsx)"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => openDownload({ kind: "template", listing_type: type, format: "xlsx" })}
              />
              <PrimaryButton
                title="CSV"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => openDownload({ kind: "template", listing_type: type, format: "csv" })}
              />
            </View>
            {type === "USED" && (
              <Note
                kind="info"
                text="Used books need their own photos: front, back, inside pages and publication page, plus a photo of each defect. Add them in a ZIP or per row after upload."
              />
            )}
          </Section>

          <Section title="2. Upload the filled file" icon="document-attach-outline">
            <FileTile
              file={file}
              placeholder="Choose .xlsx or .csv (max 4 MB)"
              onPress={chooseSheet}
              error={errors.file}
            />
          </Section>

          <Section
            title="3. Photos (optional ZIP)"
            icon="images-outline"
            subtitle="Put each book's photos in a folder named after its image_group_id."
          >
            <View style={st.example}>
              <Text style={st.mono}>
                photos.zip{"\n"}├─ OLD001/front.jpg{"\n"}├─ OLD001/back.jpg{"\n"}├─ OLD001/inside_1.jpg{"\n"}└─
                OLD002/front.jpg
              </Text>
            </View>
            <Text style={s.hint}>
              File names: front, back, spine, inside_1…, publication, damage_1… (jpg, png or webp, max{" "}
              {limits.image_max_mb} MB each). ZIP up to 60 MB — you can add more ZIPs after upload.
            </Text>
            <FileTile
              file={zip}
              placeholder="Choose a .zip (optional)"
              onPress={chooseZip}
              onClear={() => setZip(null)}
            />
          </Section>

          <Section title="4. Defaults for every row" icon="options-outline" subtitle="Rows can override these.">
            <SelectField<number>
              label="Pickup location"
              required
              value={pickup}
              options={(pickups.data ?? []).map((p) => ({
                value: p.id,
                label: p.label,
                subtitle: `${p.city} ${p.pincode}`,
              }))}
              onChange={setPickup}
              error={errors.default_pickup_location_id}
            />
            <Chips<number>
              label="Dispatch time"
              required
              options={ref.data.dispatch}
              value={dispatch}
              onChange={setDispatch}
              error={errors.default_dispatch_hours}
            />
          </Section>

          <Section
            title="Evidence (optional)"
            icon="shield-outline"
            subtitle="Invoices or proof of ownership. Use the document name in the evidence_reference column."
          >
            {docs.map((d) => (
              <Text key={d.id} style={s.body}>
                📎 {d.name} <Text style={s.hint}>(ID {d.id})</Text>
              </Text>
            ))}
            <PrimaryButton title="Upload a document" icon="attach" variant="outline" onPress={addDoc} />
          </Section>

          <Section title="Declarations" icon="checkmark-done-outline">
            {declList.map((d) => (
              <CheckRow
                key={d.key}
                checked={decl[d.key]}
                onToggle={() => setDecl({ ...decl, [d.key]: !decl[d.key] })}
                title={d.title}
                error={errors[`declarations.${d.key}`] && !decl[d.key] ? "Required" : undefined}
              />
            ))}
          </Section>
          <Note
            kind="info"
            text="Nothing is listed yet. Next you'll see every row checked, with errors and how to fix them, before you submit."
          />
        </ScrollView>
        <Footer>
          <PrimaryButton title="Check file" icon="scan-outline" onPress={submit} loading={create.isPending} />
        </Footer>
      </FormScreen>
    </SafeAreaView>
  );
}

const FileTile = ({
  file,
  placeholder,
  onPress,
  onClear,
  error,
}: {
  file: PickedFile | null;
  placeholder: string;
  onPress: () => void;
  onClear?: () => void;
  error?: string;
}) => (
  <View style={{ gap: 4 }}>
    <TouchableOpacity style={[st.file, !!error && { borderColor: COLORS.red }]} onPress={onPress}>
      <Ionicons
        name={file ? "document-text" : "cloud-upload-outline"}
        size={22}
        color={file ? COLORS.primary : COLORS.textMuted}
      />
      <Text style={[s.body, { flex: 1 }, !file && { color: COLORS.textMuted }]} numberOfLines={1}>
        {file ? file.name : placeholder}
      </Text>
      {file && onClear ? (
        <TouchableOpacity hitSlop={10} onPress={onClear}>
          <Ionicons name="close-circle" size={20} color={COLORS.textMuted} />
        </TouchableOpacity>
      ) : (
        <Text style={st.change}>{file ? "Change" : "Browse"}</Text>
      )}
    </TouchableOpacity>
    {!!error && <Text style={st.error}>{error}</Text>}
  </View>
);

const st = StyleSheet.create({
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: COLORS.grayLight,
    borderRadius: 12,
    padding: 14,
  },
  change: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.primary },
  error: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.75), color: COLORS.red },
  example: { backgroundColor: COLORS.background, borderRadius: 10, padding: 10 },
  mono: { fontFamily: "monospace", fontSize: rem(0.75), color: COLORS.text },
});
