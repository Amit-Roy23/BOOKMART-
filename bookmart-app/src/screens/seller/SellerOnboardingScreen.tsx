import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type OnboardInput, type PayoutInput, type PickupInput } from "@/api/seller";
import {
  EMPTY_PICKUP,
  PayoutFields,
  PickupFields,
  validatePayout,
  validatePickup,
} from "@/components/seller/SellerForms";
import {
  CheckRow,
  Field,
  FormScreen,
  Footer,
  KV,
  Note,
  OptionCard,
  PrimaryButton,
  Section,
  StepBar,
  s,
} from "@/components/seller/SellerUI";
import { LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";

const STEPS = ["Your store", "Contact", "Pickup address", "Payouts", "Review"];

const STORE_FIELDS = ["store_name", "seller_type", "business_name", "gstin", "pan", "description"];
const CONTACT_FIELDS = ["owner_name", "phone", "email"];

type Store = Omit<OnboardInput, "pickup" | "payout" | "accept_terms">;

function validateStep(step: number, store: Store, pickup: PickupInput, payout: PayoutInput | null) {
  const e: Record<string, string> = {};
  if (step === 0) {
    const name = store.store_name.trim();
    if (name.length < 3 || name.length > 60) e.store_name = "Store name must be 3 to 60 characters.";
    if (store.seller_type === "BUSINESS" && (store.business_name ?? "").trim().length < 2)
      e.business_name = "Enter the registered business name.";
    if (store.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(store.gstin.toUpperCase()))
      e.gstin = "Enter a valid 15-character GSTIN, or leave it blank.";
    if (store.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(store.pan.toUpperCase()))
      e.pan = "Enter a valid 10-character PAN (e.g. ABCDE1234F), or leave it blank.";
  }
  if (step === 1) {
    if (store.owner_name.trim().length < 2) e.owner_name = "Enter your full name.";
    if (!/^[6-9]\d{9}$/.test(store.phone.replace(/[\s-]/g, "").replace(/^\+91/, "")))
      e.phone = "Enter a valid 10-digit mobile number.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(store.email.trim())) e.email = "Enter a valid email address.";
  }
  if (step === 2) Object.assign(e, validatePickup(pickup, "pickup."));
  if (step === 3) Object.assign(e, validatePayout(payout));
  return e;
}

const stepOfField = (key: string) =>
  STORE_FIELDS.includes(key)
    ? 0
    : CONTACT_FIELDS.includes(key)
      ? 1
      : key.startsWith("pickup.")
        ? 2
        : key.startsWith("payout.")
          ? 3
          : 4;

export default function SellerOnboardingScreen() {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: SELLER_KEYS.me, queryFn: sellerApi.me });
  const [step, setStep] = useState(0);
  const [store, setStore] = useState<Store>({
    store_name: "",
    seller_type: "INDIVIDUAL",
    business_name: "",
    gstin: "",
    pan: "",
    description: "",
    owner_name: "",
    phone: "",
    email: "",
  });
  const [pickup, setPickup] = useState<PickupInput>(EMPTY_PICKUP);
  const [payout, setPayout] = useState<PayoutInput | null>(null);
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const scroll = useRef<ScrollViewInstance>(null);

  // Prefill from the account once.
  const prefilled = useRef(false);
  useEffect(() => {
    const p = me.data?.prefill;
    if (p && !prefilled.current) {
      prefilled.current = true;
      setStore((x) => ({ ...x, owner_name: p.owner_name, email: p.email, phone: p.phone }));
      setPickup((x) => ({ ...x, contact_name: p.owner_name, phone: p.phone }));
    }
  }, [me.data]);

  const submit = useMutation({
    mutationFn: () =>
      sellerApi.onboard({
        ...store,
        gstin: store.gstin?.toUpperCase(),
        pan: store.pan?.toUpperCase(),
        pickup,
        payout,
        accept_terms: terms,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["seller"] });
      Alert.alert("Your store is open!", "Add your first books to start selling.", [
        { text: "Go to Seller Hub", onPress: () => router.replace("/(seller)/Hub") },
        { text: "Add a book", onPress: () => router.replace("/(seller)/AddBook") },
      ]);
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setErrors(fe);
      const keys = Object.keys(fe);
      if (keys.length) setStep(Math.min(...keys.map(stepOfField)));
      else Alert.alert("Couldn't create your store", apiErrorMessage(err));
    },
  });

  // Already a seller (e.g. opened from an old link): go to the hub instead.
  const alreadySeller = !!me.data?.is_seller && !submit.isSuccess && !submit.isPending;
  useEffect(() => {
    if (alreadySeller) router.replace("/(seller)/Hub");
  }, [alreadySeller]);

  if (me.isLoading || alreadySeller) return <LoadingView />;

  const next = () => {
    const e = validateStep(step, store, pickup, payout);
    setErrors(e);
    if (Object.keys(e).length) return;
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      scroll.current?.scrollTo({ y: 0, animated: false });
    } else if (!terms) setErrors({ accept_terms: "Accept the seller terms to continue." });
    else submit.mutate();
  };
  const set = (k: keyof Store) => (v: string) => setStore((x) => ({ ...x, [k]: v }));

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Become a seller" backButton onPress={() => (step ? setStep(step - 1) : router.back())} />
      <StepBar steps={STEPS} current={step} />
      <FormScreen>
        <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {step === 0 && (
            <Section title="Tell buyers about your store" icon="storefront-outline">
              <Field
                label="Store name"
                required
                value={store.store_name}
                onChangeText={set("store_name")}
                maxLength={60}
                placeholder="e.g. College Street Books"
                hint="Shown to buyers on every book you sell. Must be unique."
                error={errors.store_name}
              />
              <View style={{ gap: SPACING.sm }}>
                <OptionCard
                  icon="person-outline"
                  title="Individual"
                  subtitle="You sell your own books or run a small shop."
                  selected={store.seller_type === "INDIVIDUAL"}
                  onPress={() => setStore((x) => ({ ...x, seller_type: "INDIVIDUAL" }))}
                />
                <OptionCard
                  icon="business-outline"
                  title="Registered business"
                  subtitle="Bookstore, distributor or publisher with a business name."
                  selected={store.seller_type === "BUSINESS"}
                  onPress={() => setStore((x) => ({ ...x, seller_type: "BUSINESS" }))}
                />
              </View>
              {store.seller_type === "BUSINESS" && (
                <Field
                  label="Registered business name"
                  required
                  value={store.business_name ?? ""}
                  onChangeText={set("business_name")}
                  error={errors.business_name}
                />
              )}
              <Field
                label="GSTIN (optional)"
                value={store.gstin ?? ""}
                onChangeText={(v) => set("gstin")(v.toUpperCase())}
                maxLength={15}
                autoCapitalize="characters"
                error={errors.gstin}
              />
              <Field
                label="PAN (optional)"
                value={store.pan ?? ""}
                onChangeText={(v) => set("pan")(v.toUpperCase())}
                maxLength={10}
                autoCapitalize="characters"
                hint="Kept private. Needed later for payouts above tax limits."
                error={errors.pan}
              />
              <Field
                label="About your store (optional)"
                value={store.description ?? ""}
                onChangeText={set("description")}
                multiline
                maxLength={300}
                placeholder="What kind of books do you sell?"
                error={errors.description}
              />
            </Section>
          )}

          {step === 1 && (
            <Section
              title="How can we reach you?"
              icon="call-outline"
              subtitle="Used for order and verification updates."
            >
              <Field
                label="Your full name"
                required
                value={store.owner_name}
                onChangeText={set("owner_name")}
                autoCapitalize="words"
                error={errors.owner_name}
              />
              <Field
                label="Mobile number"
                required
                value={store.phone}
                onChangeText={set("phone")}
                keyboardType="phone-pad"
                prefix="+91"
                maxLength={14}
                error={errors.phone}
              />
              <Field
                label="Email"
                required
                value={store.email}
                onChangeText={set("email")}
                keyboardType="email-address"
                autoCapitalize="none"
                error={errors.email}
              />
            </Section>
          )}

          {step === 2 && (
            <Section
              title="Where do couriers pick up?"
              icon="location-outline"
              subtitle="Your first pickup location. You can add more later."
            >
              <PickupFields value={pickup} onChange={setPickup} errors={errors} prefix="pickup." />
            </Section>
          )}

          {step === 3 && (
            <Section title="Get paid" icon="wallet-outline" subtitle="Where we send your earnings after delivery.">
              <PayoutFields value={payout} onChange={setPayout} errors={errors} allowSkip />
              {!payout && <Note text="You can start listing now and add payout details before your first payout." />}
            </Section>
          )}

          {step === 4 && (
            <>
              <Section title="Review" icon="checkmark-done-outline">
                <KV k="Store" v={store.store_name} bold />
                <KV
                  k="Type"
                  v={store.seller_type === "BUSINESS" ? `Business · ${store.business_name}` : "Individual"}
                />
                <KV k="Owner" v={store.owner_name} />
                <KV k="Phone" v={store.phone} />
                <KV k="Email" v={store.email} />
                <KV k="Pickup" v={`${pickup.line1}, ${pickup.city} ${pickup.pincode}`} />
                <KV
                  k="Payout"
                  v={
                    payout
                      ? payout.method === "UPI"
                        ? payout.upi_id
                        : `Bank ••${(payout.account_number ?? "").slice(-4)}`
                      : "Add later"
                  }
                />
              </Section>
              <Section title="Selling on Bookmart" icon="shield-checkmark-outline">
                {[
                  "List only genuine books you physically have. Never list unauthorised copies or photocopies.",
                  "Describe the edition and condition accurately and use photos of the actual copy for used books.",
                  "New sellers' listings may be reviewed before going live; we may ask for invoices or proof.",
                  "Pack well and hand parcels to the courier within your promised dispatch time.",
                ].map((t) => (
                  <View key={t} style={[s.row, { alignItems: "flex-start" }]}>
                    <Ionicons name="checkmark-circle" size={16} color={COLORS.primary} style={{ marginTop: 2 }} />
                    <Text style={[s.body, { flex: 1 }]}>{t}</Text>
                  </View>
                ))}
                <CheckRow
                  checked={terms}
                  onToggle={() => setTerms(!terms)}
                  title="I accept the Bookmart seller terms and listing policy."
                  error={errors.accept_terms}
                />
              </Section>
            </>
          )}
        </ScrollView>
        <Footer>
          {step > 0 && <PrimaryButton title="Back" variant="outline" onPress={() => setStep(step - 1)} />}
          <PrimaryButton
            title={step === STEPS.length - 1 ? "Open my store" : "Continue"}
            onPress={next}
            loading={submit.isPending}
          />
        </Footer>
      </FormScreen>
    </SafeAreaView>
  );
}
