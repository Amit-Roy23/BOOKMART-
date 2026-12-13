import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { STORE_KEYS, storeApi, type Address, type AddressInput } from "@/api/store";
import { Button } from "@/components/ui/Button";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";
import { rem } from "@/utils/responsive";

const EMPTY: AddressInput = {
  full_name: "",
  phone: "",
  line1: "",
  line2: "",
  landmark: "",
  city: "",
  state: "",
  pincode: "",
  address_type: "HOME",
  is_default: false,
};

/** Checks the same rules as the server so most mistakes are caught before sending. */
function validate(a: AddressInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (!a.full_name.trim()) e.full_name = "Full name is required.";
  const phone = a.phone.replace(/[\s-]/g, "").replace(/^\+91/, "");
  if (!/^[6-9]\d{9}$/.test(phone)) e.phone = "Enter a valid 10-digit mobile number.";
  if (!a.line1.trim()) e.line1 = "House / street is required.";
  if (!a.city.trim()) e.city = "City is required.";
  if (!a.state.trim()) e.state = "State is required.";
  if (!/^[1-9]\d{5}$/.test(a.pincode.trim())) e.pincode = "Enter a valid 6-digit PIN code.";
  return e;
}

export function AddressFormModal({
  visible,
  initial,
  onClose,
  onSaved,
}: {
  visible: boolean;
  initial?: Address | null;
  onClose: () => void;
  onSaved: (address: Address) => void;
}) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AddressInput>(initial ? { ...initial } : EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  // Reset whenever the sheet opens for a different address.
  const [lastKey, setLastKey] = useState<string>("");
  const key = `${visible}-${initial?.id ?? "new"}`;
  if (key !== lastKey) {
    setLastKey(key);
    if (visible) {
      setForm(initial ? { ...initial } : EMPTY);
      setErrors({});
      setFormError("");
    }
  }

  const save = useMutation({
    mutationFn: (input: AddressInput) =>
      initial ? storeApi.updateAddress(initial.id, input) : storeApi.createAddress(input),
    onSuccess: (address) => {
      queryClient.invalidateQueries({ queryKey: STORE_KEYS.addresses });
      onSaved(address);
    },
    onError: (err) => {
      setErrors(apiFieldErrors(err));
      setFormError(apiErrorMessage(err));
    },
  });

  const set = (k: keyof AddressInput, v: string | boolean) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k as string]: "" }));
  };

  const submit = () => {
    const e = validate(form);
    setErrors(e);
    setFormError("");
    if (Object.keys(e).length) return;
    save.mutate({
      ...form,
      phone: form.phone.replace(/[\s-]/g, "").replace(/^\+91/, ""),
      pincode: form.pincode.trim(),
    });
  };

  const field = (
    k: keyof AddressInput,
    label: string,
    opts: { keyboard?: KeyboardTypeOptions; max?: number; placeholder?: string } = {}
  ) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={String(form[k] ?? "")}
        onChangeText={(v) => set(k, v)}
        placeholder={opts.placeholder}
        placeholderTextColor={COLORS.textMuted}
        keyboardType={opts.keyboard}
        maxLength={opts.max}
        style={[styles.input, !!errors[k as string] && styles.inputError]}
      />
      {!!errors[k as string] && <Text style={styles.error}>{errors[k as string]}</Text>}
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, SPACING.md) }]}>
          <View style={styles.handle} />
          <View style={styles.titleRow}>
            <Text style={styles.title}>{initial ? "Edit address" : "Add delivery address"}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: SPACING.md }}
          >
            {field("full_name", "Full name", { max: 80, placeholder: "Who will receive the order" })}
            {field("phone", "Mobile number", { keyboard: "phone-pad", max: 14, placeholder: "10-digit mobile number" })}
            {field("line1", "House no., building, street", { max: 150 })}
            {field("line2", "Area, locality (optional)", { max: 150 })}
            {field("landmark", "Landmark (optional)", { max: 100 })}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>{field("pincode", "PIN code", { keyboard: "number-pad", max: 6 })}</View>
              <View style={{ flex: 1 }}>{field("city", "City", { max: 60 })}</View>
            </View>
            {field("state", "State", { max: 60 })}
            <Text style={styles.label}>Save as</Text>
            <View style={styles.typeRow}>
              {(["HOME", "WORK", "OTHER"] as const).map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => set("address_type", t)}
                  style={[styles.typeChip, form.address_type === t && styles.typeChipActive]}
                >
                  <Ionicons
                    name={t === "HOME" ? "home-outline" : t === "WORK" ? "briefcase-outline" : "location-outline"}
                    size={14}
                    color={form.address_type === t ? COLORS.white : COLORS.primary}
                  />
                  <Text style={[styles.typeText, form.address_type === t && { color: COLORS.white }]}>
                    {t[0] + t.slice(1).toLowerCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity style={styles.defaultRow} onPress={() => set("is_default", !form.is_default)}>
              <Ionicons name={form.is_default ? "checkbox" : "square-outline"} size={20} color={COLORS.primary} />
              <Text style={styles.defaultText}>Make this my default address</Text>
            </TouchableOpacity>
            {!!formError && !Object.values(errors).some(Boolean) && (
              <Text style={[styles.error, { marginTop: SPACING.sm }]}>{formError}</Text>
            )}
          </ScrollView>
          <Button title={initial ? "Save changes" : "Save address"} onPress={submit} loading={save.isPending} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function addressLines(a: Pick<Address, "line1" | "line2" | "landmark" | "city" | "state" | "pincode">): string {
  return [a.line1, a.line2, a.landmark && `Near ${a.landmark}`, `${a.city}, ${a.state} ${a.pincode}`]
    .filter(Boolean)
    .join(", ");
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: COLORS.completeTransparency },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    backgroundColor: COLORS.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    maxHeight: "92%",
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.grayHeavvy,
    marginBottom: SPACING.sm,
  },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: SPACING.md },
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.black },
  field: { marginBottom: SPACING.sm + 4 },
  label: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.text, marginBottom: 6 },
  input: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === "ios" ? 13 : 10,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.9),
    color: COLORS.black,
  },
  inputError: { borderColor: COLORS.red },
  error: { color: COLORS.red, fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), marginTop: 4 },
  row: { flexDirection: "row", gap: SPACING.sm + 4 },
  typeRow: { flexDirection: "row", gap: SPACING.sm, marginBottom: SPACING.md },
  typeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.white,
  },
  typeChipActive: { backgroundColor: COLORS.primary },
  typeText: { fontFamily: FONTS.manrope.semibold, fontSize: rem(0.8), color: COLORS.primary },
  defaultRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  defaultText: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.85), color: COLORS.text },
});
