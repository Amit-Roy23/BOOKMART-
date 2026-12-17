import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { Alert, ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type OnboardInput, type PayoutInput, type SellerMe } from "@/api/seller";
import { PayoutFields, validatePayout } from "@/components/seller/SellerForms";
import { Chips, Field, Footer, FormScreen, KV, Note, PrimaryButton, Section, s } from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";

type Details = Omit<OnboardInput, "pickup" | "payout" | "accept_terms">;

export default function SellerSettingsScreen() {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: SELLER_KEYS.me, queryFn: sellerApi.me });
  const seller = me.data?.seller;
  const [d, setD] = useState<Details | null>(null);
  const [changePayout, setChangePayout] = useState(false);
  const [payout, setPayout] = useState<PayoutInput | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (seller && !d)
      setD({
        store_name: seller.store_name,
        seller_type: seller.seller_type,
        business_name: seller.business_name,
        gstin: seller.gstin,
        pan: "",
        description: seller.description,
        owner_name: seller.owner_name,
        phone: seller.phone,
        email: seller.email,
      });
  }, [seller, d]);

  const save = useMutation({
    mutationFn: () => {
      const body: Partial<OnboardInput> = {
        ...d!,
        gstin: d!.gstin?.toUpperCase() ?? "",
        email: d!.email.trim().toLowerCase(),
      };
      if (!d!.pan) delete body.pan;
      else body.pan = d!.pan.toUpperCase();
      if (changePayout) body.payout = payout;
      return sellerApi.updateMe(body);
    },
    onSuccess: (updated) => {
      // Seed the cache with the saved values so the form re-fills with them, not stale data.
      queryClient.setQueryData<SellerMe>(SELLER_KEYS.me, (old) => (old ? { ...old, seller: updated } : old));
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      Alert.alert("Saved", "Your store details were updated.");
      setChangePayout(false);
      setPayout(null);
      setD(null);
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).some((k) => k !== "message")) Alert.alert("Couldn't save", apiErrorMessage(err));
    },
  });

  if (me.isLoading || (seller && !d)) return <LoadingView />;
  if (me.isError || !seller || !d)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Store settings" backButton />
        <ErrorView
          message={me.isError ? apiErrorMessage(me.error) : "You are not a seller yet."}
          onRetry={() => me.refetch()}
        />
      </SafeAreaView>
    );

  const set = (k: keyof Details) => (v: string) => {
    setErrors((e) => ({ ...e, [k]: "" }));
    setD({ ...d, [k]: v });
  };

  const submit = () => {
    const e: Record<string, string> = {};
    if (d.store_name.trim().length < 3) e.store_name = "Store name must be 3 to 60 characters.";
    if (d.seller_type === "BUSINESS" && (d.business_name ?? "").trim().length < 2)
      e.business_name = "Enter the registered business name.";
    if (d.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(d.gstin.toUpperCase()))
      e.gstin = "Enter a valid 15-character GSTIN, or leave it blank.";
    if (d.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(d.pan.toUpperCase()))
      e.pan = "Enter a valid 10-character PAN (e.g. ABCDE1234F).";
    if (d.owner_name.trim().length < 2) e.owner_name = "Enter the owner's name.";
    if (!/^[6-9]\d{9}$/.test(d.phone.replace(/\D/g, "").slice(-10))) e.phone = "Enter a valid 10-digit mobile number.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email.trim())) e.email = "Enter a valid email address.";
    if (changePayout) Object.assign(e, validatePayout(payout));
    setErrors(e);
    if (Object.keys(e).length) return Alert.alert("Check the form", Object.values(e)[0]);
    save.mutate();
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Store settings" backButton />
      <FormScreen>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {seller.status === "SUSPENDED" && (
            <Note
              kind="error"
              title="Store suspended"
              text={seller.suspension_reason ?? "Your offers are hidden. Contact Bookmart support."}
            />
          )}
          <Section title="Store" icon="storefront-outline">
            <Field
              label="Store name"
              required
              value={d.store_name}
              onChangeText={set("store_name")}
              maxLength={60}
              error={errors.store_name}
              hint="Changing it also changes your store link."
            />
            <Chips<"INDIVIDUAL" | "BUSINESS">
              label="Seller type"
              options={[
                { value: "INDIVIDUAL", label: "Individual" },
                { value: "BUSINESS", label: "Registered business" },
              ]}
              value={d.seller_type}
              onChange={(v) => setD({ ...d, seller_type: v })}
              error={errors.seller_type}
            />
            {d.seller_type === "BUSINESS" && (
              <Field
                label="Business name"
                required
                value={d.business_name ?? ""}
                onChangeText={set("business_name")}
                error={errors.business_name}
              />
            )}
            <Field
              label="GSTIN"
              value={d.gstin ?? ""}
              onChangeText={(v) => set("gstin")(v.toUpperCase())}
              autoCapitalize="characters"
              maxLength={15}
              error={errors.gstin}
              hint="Optional"
            />
            <Field
              label="PAN"
              value={d.pan ?? ""}
              onChangeText={(v) => set("pan")(v.toUpperCase())}
              autoCapitalize="characters"
              maxLength={10}
              placeholder={seller.has_pan ? seller.pan_masked : "ABCDE1234F"}
              hint={
                seller.has_pan
                  ? "Saved. Enter a new PAN only to replace it."
                  : "Optional, needed for payouts above tax limits."
              }
              error={errors.pan}
            />
            <Field
              label="About the store"
              value={d.description ?? ""}
              onChangeText={set("description")}
              multiline
              maxLength={300}
              error={errors.description}
            />
          </Section>

          <Section title="Contact" icon="call-outline">
            <Field
              label="Owner name"
              required
              value={d.owner_name}
              onChangeText={set("owner_name")}
              autoCapitalize="words"
              error={errors.owner_name}
            />
            <Field
              label="Mobile"
              required
              value={d.phone}
              onChangeText={(v) => set("phone")(v.replace(/[^\d+]/g, ""))}
              keyboardType="phone-pad"
              maxLength={13}
              error={errors.phone}
            />
            <Field
              label="Email"
              required
              value={d.email}
              onChangeText={set("email")}
              keyboardType="email-address"
              autoCapitalize="none"
              error={errors.email}
            />
          </Section>

          <Section title="Payouts" icon="wallet-outline">
            {seller.payout && !changePayout ? (
              <>
                <KV k="Method" v={seller.payout.method === "BANK" ? "Bank account" : "UPI"} />
                {seller.payout.method === "BANK" ? (
                  <>
                    <KV k="Account" v={`${seller.payout.account_holder} · ${seller.payout.account_masked}`} />
                    <KV k="IFSC" v={seller.payout.ifsc} />
                  </>
                ) : (
                  <KV k="UPI ID" v={seller.payout.upi_id} />
                )}
              </>
            ) : !changePayout ? (
              <Note kind="warn" text="Add payout details to receive your earnings." />
            ) : (
              <PayoutFields value={payout} onChange={setPayout} errors={errors} />
            )}
            <PrimaryButton
              title={
                changePayout
                  ? "Keep current payout details"
                  : seller.payout
                    ? "Change payout details"
                    : "Add payout details"
              }
              variant="outline"
              onPress={() => {
                setChangePayout(!changePayout);
                setPayout(changePayout ? null : { method: "BANK" });
              }}
            />
          </Section>

          <Section title="More" icon="ellipsis-horizontal-circle-outline">
            <PrimaryButton
              title="Pickup locations"
              icon="location-outline"
              variant="ghost"
              onPress={() => router.push("/(seller)/PickupLocations")}
            />
            <Text style={s.hint}>Store link: bookmart store / {seller.slug}</Text>
          </Section>
        </ScrollView>
        <Footer>
          <PrimaryButton title="Save changes" onPress={submit} loading={save.isPending} />
        </Footer>
      </FormScreen>
    </SafeAreaView>
  );
}
