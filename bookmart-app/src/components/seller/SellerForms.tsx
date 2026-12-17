import React from "react";
import { View } from "react-native";

import type { PayoutInput, PickupInput } from "@/api/seller";
import { Chips, Field, SelectField, useReference } from "@/components/seller/SellerUI";
import { SPACING } from "@/constants/spacings";

export const EMPTY_PICKUP: PickupInput = {
  label: "Main pickup",
  contact_name: "",
  line1: "",
  line2: "",
  landmark: "",
  city: "",
  state: "",
  pincode: "",
  phone: "",
};

const phoneOk = (p: string) => /^[6-9]\d{9}$/.test(p.replace(/[\s-]/g, "").replace(/^\+91/, ""));

/** Same rules as the server's readPickup, so most mistakes show before sending. */
export function validatePickup(p: PickupInput, prefix = ""): Record<string, string> {
  const e: Record<string, string> = {};
  if (p.contact_name.trim().length < 2) e[`${prefix}contact_name`] = "Enter the contact person's name.";
  if (p.line1.trim().length < 5) e[`${prefix}line1`] = "Enter the building and street (at least 5 characters).";
  if (p.city.trim().length < 2) e[`${prefix}city`] = "Enter the city.";
  if (!p.state) e[`${prefix}state`] = "Choose your state.";
  if (!/^[1-9]\d{5}$/.test(p.pincode.trim())) e[`${prefix}pincode`] = "Enter a valid 6-digit PIN code.";
  if (!phoneOk(p.phone)) e[`${prefix}phone`] = "Enter a valid 10-digit mobile number.";
  return e;
}

export function PickupFields({
  value,
  onChange,
  errors,
  prefix = "",
}: {
  value: PickupInput;
  onChange: (v: PickupInput) => void;
  errors: Record<string, string>;
  prefix?: string;
}) {
  const ref = useReference();
  const set = (k: keyof PickupInput) => (v: string) => onChange({ ...value, [k]: v });
  const err = (k: string) => errors[`${prefix}${k}`];
  return (
    <View style={{ gap: SPACING.md }}>
      <Field
        label="Location name"
        value={value.label}
        onChangeText={set("label")}
        placeholder="e.g. Shop, Warehouse, Home"
        maxLength={40}
        error={err("label")}
      />
      <Field
        label="Contact person"
        required
        value={value.contact_name}
        onChangeText={set("contact_name")}
        placeholder="Who hands over parcels to the courier"
        error={err("contact_name")}
        autoCapitalize="words"
      />
      <Field
        label="Pickup phone"
        required
        value={value.phone}
        onChangeText={set("phone")}
        keyboardType="phone-pad"
        maxLength={14}
        prefix="+91"
        error={err("phone")}
      />
      <Field
        label="Building, street"
        required
        value={value.line1}
        onChangeText={set("line1")}
        placeholder="Shop no., building, street"
        error={err("line1")}
      />
      <Field label="Area (optional)" value={value.line2} onChangeText={set("line2")} error={err("line2")} />
      <Field
        label="Landmark (optional)"
        value={value.landmark}
        onChangeText={set("landmark")}
        error={err("landmark")}
      />
      <View style={{ flexDirection: "row", gap: SPACING.sm }}>
        <Field
          label="City"
          required
          value={value.city}
          onChangeText={set("city")}
          error={err("city")}
          style={{ flex: 1 }}
          autoCapitalize="words"
        />
        <Field
          label="PIN code"
          required
          value={value.pincode}
          onChangeText={(v) => set("pincode")(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          maxLength={6}
          error={err("pincode")}
          style={{ flex: 1 }}
        />
      </View>
      <SelectField
        label="State"
        required
        value={value.state || null}
        options={(ref.data?.states ?? []).map((x) => ({ value: x, label: x }))}
        onChange={(v) => onChange({ ...value, state: v })}
        error={err("state")}
        searchable
      />
    </View>
  );
}

export function validatePayout(p: PayoutInput | null): Record<string, string> {
  const e: Record<string, string> = {};
  if (!p) return e;
  if (p.method === "BANK") {
    if ((p.account_holder ?? "").trim().length < 2) e["payout.account_holder"] = "Enter the account holder name.";
    const n = (p.account_number ?? "").replace(/\s/g, "");
    if (!/^\d{9,18}$/.test(n)) e["payout.account_number"] = "Account number must be 9 to 18 digits.";
    else if (n !== (p.confirm_account_number ?? "").replace(/\s/g, ""))
      e["payout.confirm_account_number"] = "Account numbers do not match.";
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test((p.ifsc ?? "").toUpperCase()))
      e["payout.ifsc"] = "Enter a valid 11-character IFSC (e.g. SBIN0001234).";
  } else if (!/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/.test((p.upi_id ?? "").trim().toLowerCase()))
    e["payout.upi_id"] = "Enter a valid UPI ID (e.g. name@okbank).";
  return e;
}

export function PayoutFields({
  value,
  onChange,
  errors,
  allowSkip,
}: {
  value: PayoutInput | null;
  onChange: (v: PayoutInput | null) => void;
  errors: Record<string, string>;
  allowSkip?: boolean;
}) {
  const method = value?.method ?? null;
  const set = (k: keyof PayoutInput) => (v: string) => onChange({ ...(value as PayoutInput), [k]: v });
  return (
    <View style={{ gap: SPACING.md }}>
      <Chips<"BANK" | "UPI" | "SKIP">
        label="Payout method"
        options={[
          { value: "BANK", label: "Bank account" },
          { value: "UPI", label: "UPI" },
          ...(allowSkip ? [{ value: "SKIP" as const, label: "Add later" }] : []),
        ]}
        value={method ?? (allowSkip ? "SKIP" : null)}
        onChange={(m) => onChange(m === "SKIP" ? null : { method: m })}
        error={errors["payout.method"]}
      />
      {method === "BANK" && (
        <>
          <Field
            label="Account holder name"
            required
            value={value?.account_holder ?? ""}
            onChangeText={set("account_holder")}
            autoCapitalize="words"
            error={errors["payout.account_holder"]}
          />
          <Field
            label="Account number"
            required
            value={value?.account_number ?? ""}
            onChangeText={(v) => set("account_number")(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={18}
            secure
            error={errors["payout.account_number"]}
          />
          <Field
            label="Confirm account number"
            required
            value={value?.confirm_account_number ?? ""}
            onChangeText={(v) => set("confirm_account_number")(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={18}
            error={errors["payout.confirm_account_number"]}
          />
          <Field
            label="IFSC"
            required
            value={value?.ifsc ?? ""}
            onChangeText={(v) => set("ifsc")(v.toUpperCase())}
            autoCapitalize="characters"
            maxLength={11}
            placeholder="SBIN0001234"
            error={errors["payout.ifsc"]}
          />
        </>
      )}
      {method === "UPI" && (
        <Field
          label="UPI ID"
          required
          value={value?.upi_id ?? ""}
          onChangeText={set("upi_id")}
          autoCapitalize="none"
          placeholder="name@okbank"
          error={errors["payout.upi_id"]}
        />
      )}
    </View>
  );
}
