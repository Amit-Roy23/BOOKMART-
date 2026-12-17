import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import React, { memo, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type KeyboardTypeOptions,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  SELLER_KEYS,
  mediaUri,
  sellerApi,
  type ListingState,
  type PickedFile,
  type Reference,
  type SellerListing,
} from "@/api/seller";
import { BookCover } from "@/components/store/StoreUI";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

// ── Data hooks & helpers ──────────────────────────────────

/** Reference lists (categories, conditions, defects …) from the server, cached for the session. */
export function useReference() {
  return useQuery<Reference>({
    queryKey: SELLER_KEYS.reference,
    queryFn: sellerApi.reference,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** Asks camera or gallery and returns the chosen photo, or null when cancelled. */
export function pickImage(): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    const fromCamera = async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Camera access needed", "Allow camera access in Settings to take photos.");
        return resolve(null);
      }
      const r = await ImagePicker.launchCameraAsync({ quality: 0.75, mediaTypes: ["images"] });
      resolve(r.canceled ? null : toPicked(r.assets[0]));
    };
    const fromLibrary = async () => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Photo access needed", "Allow photo access in Settings to choose photos.");
        return resolve(null);
      }
      const r = await ImagePicker.launchImageLibraryAsync({ quality: 0.75, mediaTypes: ["images"] });
      resolve(r.canceled ? null : toPicked(r.assets[0]));
    };
    Alert.alert("Add photo", "Use a clear, well-lit, uncropped photo of the actual book.", [
      { text: "Take photo", onPress: fromCamera },
      { text: "Choose from gallery", onPress: fromLibrary },
      { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
    ]);
  });
}

function toPicked(a: ImagePicker.ImagePickerAsset): PickedFile {
  const ext = (a.mimeType?.split("/")[1] ?? "jpg").replace("jpeg", "jpg");
  return { uri: a.uri, name: a.fileName || `photo-${Date.now()}.${ext}`, mimeType: a.mimeType ?? "image/jpeg" };
}

export const SHEET_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "text/comma-separated-values",
  "application/vnd.ms-excel",
  "application/octet-stream",
];
export const ZIP_TYPES = ["application/zip", "application/x-zip-compressed", "application/octet-stream"];
export const DOC_TYPES = ["application/pdf", "image/*"];

/** Picks one file; checks the extension and size because MIME types vary by phone. */
export async function pickFile(opts: {
  types: string[];
  extensions: string[];
  maxMb: number;
}): Promise<PickedFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: opts.types, copyToCacheDirectory: true, multiple: false });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  const ext = a.name.toLowerCase().split(".").pop() ?? "";
  if (!opts.extensions.includes(ext)) {
    Alert.alert("Unsupported file", `Choose a ${opts.extensions.map((e) => `.${e}`).join(" or ")} file.`);
    return null;
  }
  if (a.size && a.size > opts.maxMb * 1024 * 1024) {
    Alert.alert("File too large", `The file must be at most ${opts.maxMb} MB.`);
    return null;
  }
  return { uri: a.uri, name: a.name, mimeType: a.mimeType };
}

/** Opens a template, error file or private document through a short-lived signed link. */
export async function openDownload(input: Parameters<typeof sellerApi.downloadLink>[0]) {
  try {
    const { url } = await sellerApi.downloadLink(input);
    await Linking.openURL(url);
  } catch (err) {
    Alert.alert("Couldn't open the file", apiErrorMessage(err));
  }
}

export const confirm = (title: string, message: string, action: string, destructive = false) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: action, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
    ])
  );

// ── Form controls ─────────────────────────────────────────

export const Field = memo(
  ({
    label,
    value,
    onChangeText,
    placeholder,
    error,
    hint,
    required,
    keyboardType,
    multiline,
    maxLength,
    editable = true,
    prefix,
    suffix,
    autoCapitalize,
    secure,
    style,
  }: {
    label: string;
    value: string;
    onChangeText?: (v: string) => void;
    placeholder?: string;
    error?: string;
    hint?: string;
    required?: boolean;
    keyboardType?: KeyboardTypeOptions;
    multiline?: boolean;
    maxLength?: number;
    editable?: boolean;
    prefix?: string;
    suffix?: string;
    autoCapitalize?: "none" | "sentences" | "words" | "characters";
    secure?: boolean;
    style?: ViewStyle;
  }) => (
    <View style={[s.field, style]}>
      <Label text={label} required={required} />
      <View
        style={[
          s.inputBox,
          multiline && { alignItems: "flex-start" },
          !!error && s.inputError,
          !editable && { backgroundColor: COLORS.grayLight },
        ]}
      >
        {!!prefix && <Text style={s.affix}>{prefix}</Text>}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={COLORS.textMuted}
          keyboardType={keyboardType}
          multiline={multiline}
          maxLength={maxLength}
          editable={editable}
          autoCapitalize={autoCapitalize}
          secureTextEntry={secure}
          style={[s.input, multiline && { minHeight: rem(5.5), textAlignVertical: "top", paddingTop: 12 }]}
        />
        {!!suffix && <Text style={s.affix}>{suffix}</Text>}
      </View>
      {error ? <ErrorText text={error} /> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  )
);

export const Label = ({ text, required }: { text: string; required?: boolean }) => (
  <Text style={s.label}>
    {text}
    {required ? <Text style={{ color: COLORS.red }}> *</Text> : null}
  </Text>
);

export const ErrorText = ({ text }: { text: string }) => (
  <View style={s.errorRow}>
    <Ionicons name="alert-circle" size={13} color={COLORS.red} />
    <Text style={s.errorText}>{text}</Text>
  </View>
);

export function Chips<T extends string | number>({
  options,
  value,
  onChange,
  multi,
  label,
  required,
  error,
  hint,
}: {
  options: { value: T; label: string; danger?: boolean }[];
  value: T | T[] | null;
  onChange: (v: T) => void;
  multi?: boolean;
  label?: string;
  required?: boolean;
  error?: string;
  hint?: string;
}) {
  const isOn = (v: T) => (multi ? ((value as T[]) ?? []).includes(v) : value === v);
  return (
    <View style={s.field}>
      {!!label && <Label text={label} required={required} />}
      <View style={s.chips}>
        {options.map((o) => {
          const on = isOn(o.value);
          return (
            <TouchableOpacity
              key={String(o.value)}
              onPress={() => onChange(o.value)}
              style={[s.chip, on && s.chipOn, on && o.danger && s.chipDanger]}
              activeOpacity={0.8}
            >
              {multi && (
                <Ionicons
                  name={on ? "checkbox" : "square-outline"}
                  size={15}
                  color={on ? COLORS.white : COLORS.textMuted}
                />
              )}
              <Text style={[s.chipText, on && s.chipTextOn]}>{o.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {error ? <ErrorText text={error} /> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export const OptionCard = ({
  icon,
  title,
  subtitle,
  selected,
  onPress,
  badge,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  selected?: boolean;
  onPress: () => void;
  badge?: string;
  disabled?: boolean;
}) => (
  <TouchableOpacity
    activeOpacity={0.85}
    onPress={onPress}
    disabled={disabled}
    style={[s.option, selected && s.optionOn, disabled && { opacity: 0.5 }]}
  >
    <View style={[s.optionIcon, selected && { backgroundColor: COLORS.primary }]}>
      <Ionicons name={icon} size={22} color={selected ? COLORS.white : COLORS.primary} />
    </View>
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={s.optionTitle}>{title}</Text>
        {!!badge && <Text style={s.optionBadge}>{badge}</Text>}
      </View>
      {!!subtitle && <Text style={s.optionSubtitle}>{subtitle}</Text>}
    </View>
    <Ionicons
      name={selected ? "radio-button-on" : "chevron-forward"}
      size={20}
      color={selected ? COLORS.primary : COLORS.textMuted}
    />
  </TouchableOpacity>
);

export const CheckRow = ({
  checked,
  onToggle,
  title,
  subtitle,
  error,
}: {
  checked: boolean;
  onToggle: () => void;
  title: string;
  subtitle?: string;
  error?: string;
}) => (
  <View>
    <TouchableOpacity activeOpacity={0.8} onPress={onToggle} style={s.checkRow}>
      <Ionicons
        name={checked ? "checkbox" : "square-outline"}
        size={22}
        color={checked ? COLORS.primary : error ? COLORS.red : COLORS.textMuted}
      />
      <View style={{ flex: 1 }}>
        <Text style={s.checkTitle}>{title}</Text>
        {!!subtitle && <Text style={s.hint}>{subtitle}</Text>}
      </View>
    </TouchableOpacity>
    {!!error && <ErrorText text={error} />}
  </View>
);

export const YesNo = ({
  label,
  value,
  onChange,
  error,
  required,
}: {
  label: string;
  value: boolean | null;
  onChange: (v: boolean) => void;
  error?: string;
  required?: boolean;
}) => (
  <View style={s.field}>
    <Label text={label} required={required} />
    <View style={s.chips}>
      {[true, false].map((v) => (
        <TouchableOpacity
          key={String(v)}
          onPress={() => onChange(v)}
          style={[s.chip, { flex: 1, justifyContent: "center" }, value === v && (v ? s.chipOn : s.chipDanger)]}
        >
          <Text style={[s.chipText, value === v && s.chipTextOn]}>{v ? "Yes" : "No"}</Text>
        </TouchableOpacity>
      ))}
    </View>
    {!!error && <ErrorText text={error} />}
  </View>
);

/** A field that opens a searchable list (states, languages, categories, pickup locations …). */
export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
  placeholder = "Select",
  error,
  hint,
  required,
  multi,
  searchable,
}: {
  label: string;
  value: T | T[] | null;
  options: { value: T; label: string; subtitle?: string }[];
  onChange: (v: T) => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  multi?: boolean;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const insets = useSafeAreaInsets();
  const values = multi ? ((value as T[]) ?? []) : value === null || value === undefined ? [] : [value as T];
  const shown = options
    .filter((o) => values.includes(o.value))
    .map((o) => o.label)
    .join(", ");
  const filtered = useMemo(
    () => (q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options),
    [q, options]
  );
  return (
    <View style={s.field}>
      <Label text={label} required={required} />
      <TouchableOpacity
        style={[s.inputBox, !!error && s.inputError, { paddingVertical: 13 }]}
        onPress={() => setOpen(true)}
        activeOpacity={0.8}
      >
        <Text numberOfLines={1} style={[s.selectText, !shown && { color: COLORS.textMuted }]}>
          {shown || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={COLORS.textMuted} />
      </TouchableOpacity>
      {error ? <ErrorText text={error} /> : hint ? <Text style={s.hint}>{hint}</Text> : null}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, SPACING.md) }]}>
          <View style={s.sheetHandle} />
          <View style={s.sheetHeader}>
            <Text style={s.sheetTitle}>{label}</Text>
            <TouchableOpacity onPress={() => setOpen(false)} hitSlop={10}>
              <Text style={s.sheetDone}>{multi ? "Done" : "Close"}</Text>
            </TouchableOpacity>
          </View>
          {(searchable ?? options.length > 10) && (
            <View style={[s.inputBox, { marginHorizontal: SPACING.md, marginBottom: SPACING.sm }]}>
              <Ionicons name="search" size={16} color={COLORS.textMuted} />
              <TextInput
                value={q}
                onChangeText={setQ}
                placeholder="Search"
                placeholderTextColor={COLORS.textMuted}
                style={s.input}
              />
            </View>
          )}
          <FlatList
            data={filtered}
            keyExtractor={(o) => String(o.value)}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const on = values.includes(item.value);
              return (
                <TouchableOpacity
                  style={s.sheetRow}
                  onPress={() => {
                    onChange(item.value);
                    if (!multi) {
                      setOpen(false);
                      setQ("");
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[s.sheetRowText, on && { color: COLORS.primary }]}>{item.label}</Text>
                    {!!item.subtitle && <Text style={s.hint}>{item.subtitle}</Text>}
                  </View>
                  {on && <Ionicons name={multi ? "checkbox" : "checkmark"} size={20} color={COLORS.primary} />}
                </TouchableOpacity>
              );
            }}
            ListEmptyComponent={<Text style={[s.hint, { padding: SPACING.md }]}>No matches.</Text>}
          />
        </View>
      </Modal>
    </View>
  );
}

// ── Layout pieces ─────────────────────────────────────────

export const Section = ({
  title,
  icon,
  children,
  right,
  subtitle,
  style,
}: {
  title?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
  right?: React.ReactNode;
  subtitle?: string;
  style?: ViewStyle;
}) => (
  <View style={[s.section, style]}>
    {!!title && (
      <View style={s.sectionHead}>
        {icon && <Ionicons name={icon} size={18} color={COLORS.primary} />}
        <View style={{ flex: 1 }}>
          <Text style={s.sectionTitle}>{title}</Text>
          {!!subtitle && <Text style={s.hint}>{subtitle}</Text>}
        </View>
        {right}
      </View>
    )}
    {children}
  </View>
);

const NOTE_STYLE = {
  info: { bg: COLORS.secondary, fg: COLORS.primary, icon: "information-circle" },
  warn: { bg: COLORS.yellowlight, fg: "#B7791F", icon: "warning" },
  error: { bg: COLORS.redLight, fg: COLORS.red, icon: "close-circle" },
  success: { bg: COLORS.greenlight, fg: COLORS.green, icon: "checkmark-circle" },
} as const;

export const Note = ({
  kind = "info",
  title,
  text,
  children,
}: {
  kind?: keyof typeof NOTE_STYLE;
  title?: string;
  text?: string;
  children?: React.ReactNode;
}) => {
  const st = NOTE_STYLE[kind];
  return (
    <View style={[s.note, { backgroundColor: st.bg }]}>
      <Ionicons name={st.icon} size={18} color={st.fg} />
      <View style={{ flex: 1, gap: 2 }}>
        {!!title && <Text style={[s.noteTitle, { color: st.fg }]}>{title}</Text>}
        {!!text && <Text style={s.noteText}>{text}</Text>}
        {children}
      </View>
    </View>
  );
};

export const KV = ({ k, v, bold }: { k: string; v?: string | number | null; bold?: boolean }) =>
  v === undefined || v === null || v === "" ? null : (
    <View style={s.kv}>
      <Text style={s.kvKey}>{k}</Text>
      <Text style={[s.kvValue, bold && { fontFamily: FONTS.montserrat.bold }]}>{String(v)}</Text>
    </View>
  );

export const StepBar = ({ steps, current }: { steps: string[]; current: number }) => (
  <View style={s.stepWrap}>
    <View style={s.stepTrack}>
      <View style={[s.stepFill, { width: `${((current + 1) / steps.length) * 100}%` }]} />
    </View>
    <Text style={s.stepText}>
      Step {current + 1} of {steps.length} · <Text style={{ color: COLORS.black }}>{steps[current]}</Text>
    </Text>
  </View>
);

export const PrimaryButton = ({
  title,
  onPress,
  loading,
  disabled,
  variant = "solid",
  icon,
  style,
  danger,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: "solid" | "outline" | "ghost";
  icon?: keyof typeof Ionicons.glyphMap;
  style?: ViewStyle;
  danger?: boolean;
}) => {
  const color = danger ? COLORS.red : COLORS.primary;
  const solid = variant === "solid";
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      disabled={disabled || loading}
      onPress={onPress}
      style={[
        s.btn,
        solid && { backgroundColor: color },
        variant === "outline" && { borderWidth: 1.5, borderColor: color, backgroundColor: COLORS.white },
        (disabled || loading) && { opacity: 0.55 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={solid ? COLORS.white : color} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={18} color={solid ? COLORS.white : color} />}
          <Text style={[s.btnText, { color: solid ? COLORS.white : color }]}>{title}</Text>
        </>
      )}
    </TouchableOpacity>
  );
};

export const Footer = ({ children }: { children: React.ReactNode }) => {
  const insets = useSafeAreaInsets();
  return <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, SPACING.md) }]}>{children}</View>;
};

export const FormScreen = ({ children }: { children: React.ReactNode }) => (
  <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    {children}
  </KeyboardAvoidingView>
);

export const Tabs = <T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string; count?: number }[];
  value: T;
  onChange: (t: T) => void;
}) => (
  <FlatList
    horizontal
    data={tabs}
    keyExtractor={(t) => t.key}
    showsHorizontalScrollIndicator={false}
    contentContainerStyle={s.tabs}
    style={{ flexGrow: 0 }}
    renderItem={({ item }) => {
      const on = item.key === value;
      return (
        <TouchableOpacity onPress={() => onChange(item.key)} style={[s.tab, on && s.tabOn]}>
          <Text style={[s.tabText, on && s.tabTextOn]}>{item.label}</Text>
          {item.count !== undefined && item.count > 0 && (
            <View style={[s.tabCount, on && { backgroundColor: COLORS.white }]}>
              <Text style={[s.tabCountText, on && { color: COLORS.primary }]}>{item.count}</Text>
            </View>
          )}
        </TouchableOpacity>
      );
    }}
  />
);

// ── Listing pieces ────────────────────────────────────────

const STATE_STYLE: Record<ListingState, { bg: string; fg: string }> = {
  ACTIVE: { bg: COLORS.greenlight, fg: COLORS.green },
  PENDING: { bg: COLORS.blueLight, fg: COLORS.blue },
  CHANGES_REQUIRED: { bg: COLORS.yellowlight, fg: "#B7791F" },
  REJECTED: { bg: COLORS.redLight, fg: COLORS.red },
  DRAFT: { bg: COLORS.lessTransparency, fg: COLORS.text },
  OUT_OF_STOCK: { bg: COLORS.redLight, fg: COLORS.red },
  PAUSED: { bg: COLORS.lessTransparency, fg: COLORS.textMuted },
  SUSPENDED: { bg: COLORS.redLight, fg: COLORS.red },
  ARCHIVED: { bg: COLORS.lessTransparency, fg: COLORS.textMuted },
  UNPUBLISHED: { bg: COLORS.lessTransparency, fg: COLORS.textMuted },
};

export const StateBadge = ({ state, label }: { state: ListingState; label: string }) => {
  const st = STATE_STYLE[state] ?? STATE_STYLE.DRAFT;
  return (
    <View style={[s.badge, { backgroundColor: st.bg }]}>
      <Text style={[s.badgeText, { color: st.fg }]}>{label}</Text>
    </View>
  );
};

export const Pill = ({
  text,
  color = COLORS.primary,
  bg = COLORS.secondary,
}: {
  text: string;
  color?: string;
  bg?: string;
}) => (
  <View style={[s.badge, { backgroundColor: bg }]}>
    <Text style={[s.badgeText, { color }]}>{text}</Text>
  </View>
);

export const ListingRow = memo(
  ({ item, onPress, right }: { item: SellerListing; onPress: () => void; right?: React.ReactNode }) => (
    <TouchableOpacity activeOpacity={0.85} onPress={onPress} style={s.listingRow}>
      <BookCover uri={item.cover_url} title={item.title} width={rem(3.6)} height={rem(5.2)} radius={8} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={2} style={s.listingTitle}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={s.hint}>
          {item.listing_type === "USED" ? `Pre-owned · ${item.condition_label}` : "New"}
          {item.sku ? ` · ${item.sku}` : ""}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Text style={s.listingPrice}>{item.price ? formatINR(item.price) : "—"}</Text>
          <Text style={s.hint}>Stock {item.stock}</Text>
          <StateBadge state={item.state} label={item.state_label} />
        </View>
      </View>
      {right ?? <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />}
    </TouchableOpacity>
  )
);

/** A photo tile: empty slot with an add button, or the photo with a remove button. */
export const PhotoSlot = ({
  label,
  url,
  required,
  error,
  busy,
  onAdd,
  onRemove,
}: {
  label: string;
  url?: string | null;
  required?: boolean;
  error?: boolean;
  busy?: boolean;
  onAdd: () => void;
  onRemove?: () => void;
}) => (
  <View style={s.slotWrap}>
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={url ? undefined : onAdd}
      style={[s.slot, error && !url && { borderColor: COLORS.red }]}
    >
      {busy ? (
        <ActivityIndicator color={COLORS.primary} />
      ) : url ? (
        <Image source={{ uri: mediaUri(url) ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <>
          <Ionicons name="camera-outline" size={24} color={error ? COLORS.red : COLORS.primary} />
          <Text style={[s.slotAdd, error && { color: COLORS.red }]}>Add</Text>
        </>
      )}
      {!!url && !!onRemove && (
        <TouchableOpacity onPress={onRemove} style={s.slotRemove} hitSlop={8}>
          <Ionicons name="close" size={14} color={COLORS.white} />
        </TouchableOpacity>
      )}
    </TouchableOpacity>
    <Text numberOfLines={2} style={s.slotLabel}>
      {label}
      {required ? <Text style={{ color: COLORS.red }}> *</Text> : null}
    </Text>
  </View>
);

export const s = StyleSheet.create({
  field: { gap: 6 },
  label: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.82), color: COLORS.black },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.grayHeavvy,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  inputError: { borderColor: COLORS.red },
  input: {
    flex: 1,
    paddingVertical: Platform.OS === "ios" ? 13 : 10,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.9),
    color: COLORS.black,
  },
  affix: { fontFamily: FONTS.manrope.semibold, color: COLORS.textMuted, fontSize: rem(0.88) },
  selectText: { flex: 1, fontFamily: FONTS.manrope.medium, fontSize: rem(0.9), color: COLORS.black },
  hint: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.76), color: COLORS.textMuted, lineHeight: rem(1.1) },
  errorRow: { flexDirection: "row", gap: 4, alignItems: "flex-start" },
  errorText: { flex: 1, fontFamily: FONTS.manrope.semibold, fontSize: rem(0.76), color: COLORS.red },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.grayHeavvy,
    backgroundColor: COLORS.white,
  },
  chipOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipDanger: { backgroundColor: COLORS.red, borderColor: COLORS.red },
  chipText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.text },
  chipTextOn: { color: COLORS.white },

  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: SPACING.md,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.white,
  },
  optionOn: { borderColor: COLORS.primary, backgroundColor: "#F2FAFA" },
  optionIcon: {
    width: rem(2.8),
    height: rem(2.8),
    borderRadius: 14,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  optionTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
  optionSubtitle: {
    fontFamily: FONTS.manrope.regular,
    fontSize: rem(0.78),
    color: COLORS.textMuted,
    lineHeight: rem(1.15),
  },
  optionBadge: {
    fontFamily: FONTS.manrope.bold,
    fontSize: rem(0.65),
    color: COLORS.primary,
    backgroundColor: COLORS.secondary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },

  checkRow: { flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 4 },
  checkTitle: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.85), color: COLORS.black, lineHeight: rem(1.25) },

  backdrop: { flex: 1, backgroundColor: COLORS.completeTransparency },
  sheet: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: "75%",
    paddingTop: 8,
  },
  sheetHandle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: COLORS.grayHeavvy },
  sheetHeader: { flexDirection: "row", alignItems: "center", padding: SPACING.md },
  sheetTitle: { flex: 1, fontFamily: FONTS.montserrat.bold, fontSize: rem(1), color: COLORS.black },
  sheetDone: { fontFamily: FONTS.montserrat.semibold, color: COLORS.primary, fontSize: rem(0.9) },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.md,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.grayLight,
  },
  sheetRowText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.9), color: COLORS.black },

  section: { backgroundColor: COLORS.white, borderRadius: 18, padding: SPACING.md, gap: SPACING.md },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.98), color: COLORS.black },

  note: { flexDirection: "row", gap: 10, padding: 12, borderRadius: 14, alignItems: "flex-start" },
  noteTitle: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.85) },
  noteText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.8), color: COLORS.text, lineHeight: rem(1.2) },

  kv: { flexDirection: "row", justifyContent: "space-between", gap: SPACING.md, paddingVertical: 3 },
  kvKey: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.82), color: COLORS.textMuted },
  kvValue: {
    flex: 1,
    textAlign: "right",
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.82),
    color: COLORS.black,
  },

  stepWrap: { paddingHorizontal: SPACING.md, gap: 6, paddingBottom: SPACING.sm },
  stepTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.darkerTeal, overflow: "hidden" },
  stepFill: { height: 6, borderRadius: 3, backgroundColor: COLORS.primary },
  stepText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.78), color: COLORS.textMuted },

  btn: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 14,
    minHeight: 50,
  },
  btnText: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.9) },
  footer: {
    flexDirection: "row",
    gap: SPACING.sm + 4,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm + 4,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.grayLight,
  },

  tabs: { paddingHorizontal: SPACING.md, gap: 8, paddingVertical: SPACING.sm },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.darkerTeal,
  },
  tabOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.text },
  tabTextOn: { color: COLORS.white },
  tabCount: {
    minWidth: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    backgroundColor: COLORS.secondary,
    alignItems: "center",
  },
  tabCountText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.68), color: COLORS.primary },

  badge: { alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.68) },

  listingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: COLORS.white,
    padding: 12,
    borderRadius: 16,
  },
  listingTitle: { fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
  listingPrice: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.9), color: COLORS.black },

  slotWrap: { width: rem(5.4), gap: 4 },
  slot: {
    width: rem(5.4),
    height: rem(6.6),
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: COLORS.primary,
    backgroundColor: "#F2FAFA",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    gap: 2,
  },
  slotAdd: { fontFamily: FONTS.manrope.bold, fontSize: rem(0.72), color: COLORS.primary },
  slotRemove: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#000000AA",
    alignItems: "center",
    justifyContent: "center",
  },
  slotLabel: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.68), color: COLORS.text, textAlign: "center" },

  screen: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, gap: SPACING.md, paddingBottom: SPACING.xl * 2 },
  h1: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.25), color: COLORS.black },
  body: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.text, lineHeight: rem(1.3) },
  row: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
});
