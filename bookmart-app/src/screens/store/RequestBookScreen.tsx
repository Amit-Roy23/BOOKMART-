import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type BookRequest } from "@/api/store";
import { Card, CardTitle, ProductListItem, QtyStepper } from "@/components/store/StoreUI";
import { Button } from "@/components/ui/Button";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors, formatDate, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const FORMATS = [
  { key: "ANY", label: "Any" },
  { key: "PAPERBACK", label: "Paperback" },
  { key: "HARDCOVER", label: "Hardcover" },
];

const REQUEST_LOOK: Record<BookRequest["status"], { color: string; bg: string; icon: keyof typeof Ionicons.glyphMap }> =
  {
    OPEN: { color: COLORS.primary, bg: COLORS.secondary, icon: "hourglass-outline" },
    SOURCING: { color: COLORS.blue, bg: COLORS.blueLight, icon: "search-outline" },
    AVAILABLE: { color: COLORS.green, bg: COLORS.greenlight, icon: "checkmark-circle-outline" },
    CLOSED: { color: COLORS.red, bg: COLORS.redLight, icon: "close-circle-outline" },
    CANCELLED: { color: COLORS.textMuted, bg: COLORS.lessTransparency, icon: "ban-outline" },
  };

export default function RequestBookScreen() {
  const params = useLocalSearchParams<{ title?: string; author?: string }>();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(params.title ?? "");
  const [author, setAuthor] = useState(params.author ?? "");
  const [isbn, setIsbn] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [budget, setBudget] = useState("");
  const [format, setFormat] = useState("ANY");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [justCreated, setJustCreated] = useState<BookRequest | null>(null);

  const requests = useQuery({ queryKey: STORE_KEYS.requests, queryFn: storeApi.bookRequests });

  const create = useMutation({
    mutationFn: () =>
      storeApi.createBookRequest({
        title: title.trim(),
        author: author.trim() || undefined,
        isbn: isbn.trim() || undefined,
        quantity,
        max_price: budget ? Number(budget) : undefined,
        preferred_format: format,
        notes: notes.trim() || undefined,
      }),
    onSuccess: (req) => {
      queryClient.invalidateQueries({ queryKey: STORE_KEYS.requests });
      setJustCreated(req);
      if (!req.already_available) {
        setTitle("");
        setAuthor("");
        setIsbn("");
        setQuantity(1);
        setBudget("");
        setNotes("");
        setFormat("ANY");
      }
    },
    onError: (err) => {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!Object.keys(fields).length) Alert.alert("Couldn't send request", apiErrorMessage(err));
    },
  });

  const cancel = useMutation({
    mutationFn: (id: number) => storeApi.cancelBookRequest(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STORE_KEYS.requests }),
    onError: (err) => Alert.alert("Couldn't cancel", apiErrorMessage(err)),
  });

  const submit = () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = "Book title is required.";
    const cleanIsbn = isbn.replace(/[\s-]/g, "");
    if (cleanIsbn && !/^(\d{9}[\dXx]|\d{13})$/.test(cleanIsbn)) e.isbn = "ISBN must be 10 or 13 digits.";
    if (budget && !(Number(budget) > 0)) e.max_price = "Enter a valid amount.";
    setErrors(e);
    setJustCreated(null);
    if (!Object.keys(e).length) create.mutate();
  };

  const field = (
    key: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    opts: { placeholder?: string; keyboard?: KeyboardTypeOptions; multiline?: boolean; max?: number } = {}
  ) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={(v) => {
          onChange(v);
          if (errors[key]) setErrors((x) => ({ ...x, [key]: "" }));
        }}
        placeholder={opts.placeholder}
        placeholderTextColor={COLORS.textMuted}
        keyboardType={opts.keyboard}
        multiline={opts.multiline}
        maxLength={opts.max}
        style={[
          styles.input,
          opts.multiline && { minHeight: 80, textAlignVertical: "top" },
          !!errors[key] && { borderColor: COLORS.red },
        ]}
      />
      {!!errors[key] && <Text style={styles.error}>{errors[key]}</Text>}
    </View>
  );

  const list = requests.data?.results ?? [];

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title="Request a book" backButton />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.intro}>
            <Ionicons name="sparkles-outline" size={22} color={COLORS.primary} />
            <Text style={styles.introText}>
              Tell us the book you need. We'll source a new copy and notify you as soon as it's in the store.
            </Text>
          </View>

          {justCreated && (
            <View
              style={[styles.notice, justCreated.already_available ? { backgroundColor: COLORS.greenlight } : null]}
            >
              <Ionicons
                name={justCreated.already_available ? "checkmark-circle" : "paper-plane"}
                size={20}
                color={justCreated.already_available ? COLORS.green : COLORS.primary}
              />
              <Text style={styles.noticeText}>
                {justCreated.already_available
                  ? `Good news! "${justCreated.title}" is already in stock.`
                  : `Request sent for "${justCreated.title}". We'll notify you when it's available.`}
              </Text>
            </View>
          )}
          {justCreated?.already_available && justCreated.product && <ProductListItem product={justCreated.product} />}

          <Card>
            <CardTitle icon="create-outline" title="Book details" />
            {field("title", "Book title *", title, setTitle, { placeholder: "e.g. Godan", max: 200 })}
            {field("author", "Author", author, setAuthor, { placeholder: "e.g. Munshi Premchand", max: 120 })}
            {field("isbn", "ISBN (if you know it)", isbn, setIsbn, {
              placeholder: "10 or 13 digits",
              keyboard: "number-pad",
              max: 17,
            })}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Copies</Text>
                <QtyStepper value={quantity} max={10} onChange={setQuantity} />
              </View>
              <View style={{ flex: 1.3 }}>
                {field("max_price", "Budget per copy (₹)", budget, (v) => setBudget(v.replace(/[^\d]/g, "")), {
                  placeholder: "Optional",
                  keyboard: "number-pad",
                  max: 6,
                })}
              </View>
            </View>
            <Text style={styles.label}>Format</Text>
            <View style={styles.formats}>
              {FORMATS.map((f) => (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => setFormat(f.key)}
                  style={[styles.formatChip, format === f.key && styles.formatChipActive]}
                >
                  <Text style={[styles.formatText, format === f.key && { color: COLORS.white }]}>{f.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {field("notes", "Notes", notes, setNotes, {
              placeholder: "Edition, language, anything else…",
              multiline: true,
              max: 500,
            })}
            <Button title="Send request" onPress={submit} loading={create.isPending} />
          </Card>

          <Text style={styles.sectionTitle}>My requests</Text>
          {requests.isLoading ? (
            <Text style={styles.muted}>Loading…</Text>
          ) : list.length === 0 ? (
            <Text style={styles.muted}>You haven't requested any books yet.</Text>
          ) : (
            list.map((r) => {
              const look = REQUEST_LOOK[r.status];
              return (
                <Card key={r.id}>
                  <View style={styles.reqTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.reqTitle}>{r.title}</Text>
                      <Text style={styles.muted}>
                        {[
                          r.author,
                          `${r.quantity} ${r.quantity === 1 ? "copy" : "copies"}`,
                          r.max_price && `up to ${formatINR(r.max_price)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      <Text style={styles.reqDate}>Requested {formatDate(r.created_at)}</Text>
                    </View>
                    <View style={[styles.reqChip, { backgroundColor: look.bg }]}>
                      <Ionicons name={look.icon} size={13} color={look.color} />
                      <Text style={[styles.reqChipText, { color: look.color }]}>{r.status_label}</Text>
                    </View>
                  </View>
                  {!!r.admin_note && <Text style={styles.adminNote}>{r.admin_note}</Text>}
                  {r.status === "AVAILABLE" && r.product && <ProductListItem product={r.product} />}
                  {r.can_cancel && (
                    <TouchableOpacity
                      onPress={() =>
                        Alert.alert("Cancel this request?", r.title, [
                          { text: "Keep", style: "cancel" },
                          { text: "Cancel request", style: "destructive", onPress: () => cancel.mutate(r.id) },
                        ])
                      }
                    >
                      <Text style={styles.cancelText}>Cancel request</Text>
                    </TouchableOpacity>
                  )}
                </Card>
              );
            })
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xl, gap: SPACING.md },
  intro: {
    flexDirection: "row",
    gap: SPACING.sm + 4,
    alignItems: "center",
    backgroundColor: COLORS.secondary,
    borderRadius: 16,
    padding: SPACING.md,
  },
  introText: {
    flex: 1,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.82),
    color: COLORS.text,
    lineHeight: rem(1.25),
  },
  notice: {
    flexDirection: "row",
    gap: SPACING.sm,
    alignItems: "center",
    backgroundColor: COLORS.secondary,
    borderRadius: 14,
    padding: SPACING.sm + 4,
  },
  noticeText: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.82), color: COLORS.text },
  field: { marginBottom: 4 },
  label: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.text, marginBottom: 6 },
  input: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === "ios" ? 13 : 10,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.9),
    color: COLORS.black,
  },
  error: { color: COLORS.red, fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), marginTop: 4 },
  row: { flexDirection: "row", gap: SPACING.md, alignItems: "flex-start" },
  formats: { flexDirection: "row", gap: SPACING.sm, marginBottom: SPACING.sm },
  formatChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  formatChipActive: { backgroundColor: COLORS.primary },
  formatText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.primary },
  sectionTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.05), color: COLORS.black, marginTop: SPACING.sm },
  muted: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.78), color: COLORS.textMuted },
  reqTop: { flexDirection: "row", gap: SPACING.sm, alignItems: "flex-start" },
  reqTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.92), color: COLORS.black },
  reqDate: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.7), color: COLORS.textMuted, marginTop: 2 },
  reqChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  reqChipText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.7) },
  adminNote: {
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.78),
    color: COLORS.text,
    backgroundColor: COLORS.background,
    borderRadius: 10,
    padding: 10,
  },
  cancelText: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.8), color: COLORS.red },
});
