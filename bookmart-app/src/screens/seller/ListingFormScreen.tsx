import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  SELLER_KEYS,
  mediaUri,
  sellerApi,
  type BookForm,
  type CatalogueInfo,
  type IsbnLookup,
  type ListingForm,
  type ListingType,
  type Reference,
  type SaveResult,
  type ValidateResult,
} from "@/api/seller";
import IsbnScanner from "@/components/seller/IsbnScanner";
import {
  CheckRow,
  Chips,
  ErrorText,
  Field,
  Footer,
  FormScreen,
  KV,
  Label,
  Note,
  OptionCard,
  PhotoSlot,
  PrimaryButton,
  Section,
  SelectField,
  StepBar,
  YesNo,
  pickImage,
  s,
  useReference,
} from "@/components/seller/SellerUI";
import { BookCover, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage, apiFieldErrors, formatINR } from "@/utils/format";
import { rem } from "@/utils/responsive";

const STEPS = ["Identify the book", "Book details", "Photos & condition", "Price & stock", "Shipping", "Preview"];
type Errors = Record<string, string>;

// ── Form helpers ──────────────────────────────────────────

const EMPTY_BOOK: BookForm = {
  title: "",
  subtitle: "",
  authors: [],
  authors_unknown: false,
  publisher: "",
  self_published: false,
  translators: [],
  languages: [],
  category: "",
  subcategory: "",
  tags: [],
  edition: "",
  publication_year: "",
  binding: "",
  page_count: "",
  description: "",
  country_of_origin: "",
};

function emptyForm(type: ListingType): ListingForm {
  return {
    listing_type: type,
    listing_method: "INDIVIDUAL",
    isbn_available: "YES",
    isbn: "",
    no_isbn_reason: "",
    no_isbn_reason_other: "",
    catalogue_id: null,
    details_confirmed: false,
    book: { ...EMPTY_BOOK },
    mrp: "",
    original_price: "",
    price: "",
    quantity: type === "USED" ? "1" : "",
    sku: "",
    min_order_qty: "1",
    condition: "",
    defects: [],
    defects_none: false,
    defect_description: "",
    all_pages_present: null,
    all_pages_readable: null,
    reason_for_selling: "",
    rare: { printing: "", signed: false, provenance: "" },
    source: { publisher_distributor: "" },
    images: [],
    document_ids: [],
    publication_page_unavailable_reason: "",
    shipping: {
      pickup_location_id: null,
      packed_weight_g: "",
      length_cm: "",
      width_cm: "",
      height_cm: "",
      dispatch_hours: 24,
    },
    declarations: {
      authenticity: false,
      stock_available: false,
      listing_policy: false,
      actual_photos: false,
      condition_accuracy: false,
    },
  };
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Turns a saved form (draft or listing) back into editable state. */
function hydrate(type: ListingType, saved: Partial<ListingForm> | null | undefined): ListingForm {
  const base = emptyForm(type);
  if (!saved) return base;
  const b = (saved.book ?? {}) as Partial<BookForm>;
  return {
    ...base,
    ...saved,
    listing_type: type,
    listing_method: "INDIVIDUAL",
    isbn: str(saved.isbn),
    mrp: str(saved.mrp),
    original_price: str(saved.original_price),
    price: str(saved.price),
    quantity: str(saved.quantity) || base.quantity,
    min_order_qty: str(saved.min_order_qty) || "1",
    book: {
      ...EMPTY_BOOK,
      ...b,
      authors: Array.isArray(b.authors) ? b.authors : [],
      languages: Array.isArray(b.languages) ? b.languages : [],
      translators: Array.isArray(b.translators) ? b.translators : [],
      tags: Array.isArray(b.tags) ? b.tags : [],
      publication_year: str(b.publication_year),
      page_count: str(b.page_count),
    },
    defects: Array.isArray(saved.defects) ? saved.defects : [],
    images: Array.isArray(saved.images) ? saved.images : [],
    document_ids: Array.isArray(saved.document_ids) ? saved.document_ids : [],
    rare: { ...base.rare, ...(saved.rare ?? {}) },
    source: { ...base.source, ...(saved.source ?? {}) },
    shipping: {
      ...base.shipping,
      ...(saved.shipping ?? {}),
      packed_weight_g: str(saved.shipping?.packed_weight_g),
      length_cm: str(saved.shipping?.length_cm),
      width_cm: str(saved.shipping?.width_cm),
      height_cm: str(saved.shipping?.height_cm),
    },
    declarations: { ...base.declarations, ...(saved.declarations ?? {}) },
  };
}

function cleanIsbn(raw: string) {
  return raw.replace(/[\s-]/g, "").toUpperCase();
}

export function isbnValid(raw: string): boolean {
  const x = cleanIsbn(raw);
  if (/^\d{13}$/.test(x)) {
    const sum = x
      .slice(0, 12)
      .split("")
      .reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === Number(x[12]);
  }
  if (/^\d{9}[\dX]$/.test(x)) {
    const sum = x.split("").reduce((n, d, i) => n + (d === "X" ? 10 : Number(d)) * (10 - i), 0);
    return sum % 11 === 0;
  }
  return false;
}

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[,₹\s]/g, "")));

const STEP_OF: [RegExp, number][] = [
  [/^(isbn|isbn_available|no_isbn_reason|no_isbn_reason_other|catalogue_id)$/, 0],
  [
    /^(title|subtitle|authors|publisher|languages|category|subcategory|binding|description|publication_year|page_count|edition|details_confirmed|country_of_origin)$/,
    1,
  ],
  [
    /^(condition|defects|defect_description|all_pages_present|all_pages_readable|images|images\..*|document_ids|publication_page_unavailable_reason|rare.*)$/,
    2,
  ],
  [/^(price|mrp|original_price|quantity|sku|min_order_qty|duplicate)$/, 3],
  [/^(pickup_location_id|packed_weight_g|length_cm|width_cm|height_cm|dispatch_hours)$/, 4],
];
const stepOf = (key: string) => STEP_OF.find(([rx]) => rx.test(key))?.[1] ?? 5;

/** Client-side checks that mirror the server, for instant feedback per step. */
function validateStep(step: number, f: ListingForm, ref: Reference, lookup: IsbnLookup | null): Errors {
  const e: Errors = {};
  const used = f.listing_type === "USED";
  if (step === 0) {
    if (f.isbn_available === "YES") {
      if (!f.isbn.trim()) e.isbn = 'Enter the ISBN, or choose "No ISBN".';
      else if (!isbnValid(f.isbn)) e.isbn = "This ISBN is not valid. Check every digit (10 or 13 digits).";
    }
    if (f.isbn_available === "NO") {
      if (!f.no_isbn_reason) e.no_isbn_reason = "Tell us why the book has no ISBN.";
      else if (f.no_isbn_reason === "OTHER" && f.no_isbn_reason_other.trim().length < 3)
        e.no_isbn_reason_other = "Describe the reason in a few words.";
    }
    if (f.isbn_available === "YES" && !e.isbn && !lookup) e.isbn = "Tap “Find book” to look up this ISBN.";
  }
  if (step === 1) {
    const b = f.book;
    if (b.title.trim().length < 2) e.title = "Enter the title exactly as printed.";
    if (!b.authors.length && !b.authors_unknown) e.authors = 'Add the author, or tick "Author unknown".';
    if (!used && !b.publisher.trim() && !b.self_published)
      e.publisher = 'New books need the publisher, or tick "Self-published".';
    if (!b.languages.length) e.languages = "Choose the language.";
    if (!b.category) e.category = "Choose a category.";
    const subs = ref.categories.find((c) => c.slug === b.category)?.subcategories ?? [];
    if (subs.length && !subs.includes(b.subcategory)) e.subcategory = "Choose a subcategory.";
    if (!b.binding) e.binding = "Choose the binding.";
    if (b.description.trim().length < 20) e.description = "Write a short factual description (20+ characters).";
    const y = num(b.publication_year);
    if (y !== null && (!Number.isInteger(y) || y < 1450 || y > new Date().getFullYear() + 1))
      e.publication_year = "Enter a valid four-digit year.";
    const p = num(b.page_count);
    if (p !== null && (!Number.isInteger(p) || p < 1)) e.page_count = "Enter a whole number.";
    if (!f.details_confirmed) e.details_confirmed = "Confirm these details match your copy.";
  }
  if (step === 2) {
    const has = (t: string) => f.images.some((i) => i.type === t);
    if (used) {
      if (!f.condition) e.condition = "Choose the condition grade.";
      if (!f.defects.length && !f.defects_none) e.defects = 'Select the defects, or choose "No defects".';
      if (f.defects.length && f.defect_description.trim().length < 10)
        e.defect_description = "Describe the defects (at least 10 characters).";
      if (f.all_pages_present === null) e.all_pages_present = "Answer this question.";
      if (f.all_pages_readable === null) e.all_pages_readable = "Answer this question.";
      if (!has("FRONT")) e["images.FRONT"] = "Add the front cover.";
      if (!has("BACK")) e["images.BACK"] = "Add the back cover.";
      if (!has("INSIDE")) e["images.INSIDE"] = "Add a photo of typical inside pages.";
      if (!has("PUBLICATION") && f.publication_page_unavailable_reason.trim().length < 5)
        e["images.PUBLICATION"] = "Add the publication page, or explain why it is unavailable.";
      if ((f.defects.includes("DAMAGED_SPINE") || f.defects.includes("LOOSE_BINDING")) && !has("SPINE"))
        e["images.SPINE"] = "Add a photo of the spine.";
      const needsDamage = ref.defects.filter((d) => d.needs_photo).map((d) => d.value);
      if (f.defects.some((d) => needsDamage.includes(d)) && !has("DAMAGE"))
        e["images.DAMAGE"] = "Add a close-up of the defects.";
    } else {
      const matched = lookup?.status === "MATCHED" || lookup?.status === "EXTERNAL_MATCH" || !!f.catalogue_id;
      const cover = !!lookup?.catalogue?.cover_url;
      if (!cover && !has("FRONT")) e["images.FRONT"] = "This book has no catalogue cover: add the front cover.";
      if (!matched && !has("BACK")) e["images.BACK"] = "Unmatched book: add the back cover / barcode.";
      if (!matched && !has("PUBLICATION") && f.publication_page_unavailable_reason.trim().length < 5)
        e["images.PUBLICATION"] = "Add the publication page, or explain why it is unavailable.";
    }
  }
  if (step === 3) {
    const price = num(f.price);
    const max = ref.limits.price_max;
    if (price === null || isNaN(price) || price <= 0) e.price = "Enter a selling price above ₹0.";
    else if (price > max) e.price = `Selling price must be at most ₹${max}.`;
    const mrp = num(f.mrp);
    if (!used && mrp !== null) {
      if (isNaN(mrp) || mrp <= 0) e.mrp = "MRP must be more than ₹0.";
      else if (price !== null && price > mrp) e.price = "Selling price cannot be more than the printed MRP.";
    }
    const q = num(f.quantity);
    const qmax = used ? ref.limits.used_quantity_max : ref.limits.new_quantity_max;
    if (q === null || !Number.isInteger(q) || q < 1) e.quantity = "Enter how many copies you have (1 or more).";
    else if (q > qmax) e.quantity = `At most ${qmax} copies in one offer.`;
    const moq = num(f.min_order_qty) ?? 1;
    if (!Number.isInteger(moq) || moq < 1 || moq > ref.limits.min_order_qty_max)
      e.min_order_qty = `Use 1 to ${ref.limits.min_order_qty_max}.`;
    else if (q !== null && moq > q) e.min_order_qty = "Cannot be more than the stock.";
    if (f.sku && !/^[A-Za-z0-9][A-Za-z0-9._\-/]{0,39}$/.test(f.sku))
      e.sku = "Use up to 40 letters, numbers, dots, dashes, slashes or underscores.";
  }
  if (step === 4) {
    const sh = f.shipping;
    if (!sh.pickup_location_id) e.pickup_location_id = "Choose a pickup location.";
    const w = num(sh.packed_weight_g);
    if (w === null || isNaN(w) || w < 20 || w > 30000) e.packed_weight_g = "Enter 20 to 30,000 g (with packaging).";
    for (const k of ["length_cm", "width_cm", "height_cm"] as const) {
      const v = num(sh[k]);
      if (v === null || isNaN(v) || v <= 0 || v > 150) e[k] = "0.1 to 150 cm";
    }
    if (sh.dispatch_hours === null) e.dispatch_hours = "Choose a dispatch time.";
  }
  if (step === 5) {
    const d = f.declarations;
    if (!d.authenticity) e["declarations.authenticity"] = "Required.";
    if (!d.stock_available) e["declarations.stock_available"] = "Required.";
    if (!d.listing_policy) e["declarations.listing_policy"] = "Required.";
    if ((used || f.images.length > 0) && !d.actual_photos) e["declarations.actual_photos"] = "Required.";
    if (used && !d.condition_accuracy) e["declarations.condition_accuracy"] = "Required.";
  }
  return e;
}

/** Converts form strings to numbers for the API (the server re-validates everything). */
function payload(f: ListingForm): ListingForm {
  return {
    ...f,
    isbn: f.isbn_available === "YES" ? cleanIsbn(f.isbn) : "",
    sku: f.sku.trim(),
  };
}

// ── Screen ────────────────────────────────────────────────

export default function ListingFormScreen() {
  const params = useLocalSearchParams<{ type?: string; id?: string }>();
  const editId = params.id ? Number(params.id) : null;
  const queryClient = useQueryClient();
  const ref = useReference();
  const me = useQuery({ queryKey: SELLER_KEYS.me, queryFn: sellerApi.me });
  const existing = useQuery({
    queryKey: SELLER_KEYS.listing(editId ?? 0),
    queryFn: () => sellerApi.listing(editId!),
    enabled: !!editId,
  });

  const [type, setType] = useState<ListingType>(params.type === "USED" ? "USED" : "NEW");
  const [form, setForm] = useState<ListingForm>(() => emptyForm(type));
  const [listingId, setListingId] = useState<number | null>(editId);
  const [isDraft, setIsDraft] = useState(!editId);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [lookup, setLookup] = useState<IsbnLookup | null>(null);
  const [preview, setPreview] = useState<ValidateResult | null>(null);
  const [done, setDone] = useState<SaveResult | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  // Load an existing draft / listing for editing.
  const hydrated = useRef(false);
  useEffect(() => {
    const d = existing.data;
    if (!d || hydrated.current) return;
    hydrated.current = true;
    const t = d.listing_type;
    setType(t);
    const f = hydrate(t, d.form);
    setForm(f);
    setIsDraft(d.state === "DRAFT");
    if (d.catalogue?.id && d.form?.isbn) {
      sellerApi
        .isbn(String(d.form.isbn))
        .then(setLookup)
        .catch(() => undefined);
    } else if (d.catalogue?.id) {
      setLookup({
        status: "MATCHED",
        isbn13: "",
        isbn10: null,
        catalogue: d.book as CatalogueInfo,
        message: "",
        your_offers: [],
      });
    }
  }, [existing.data]);

  // Default pickup location.
  useEffect(() => {
    const locs = me.data?.seller?.pickup_locations ?? [];
    if (!form.shipping.pickup_location_id && locs.length) {
      const def = locs.find((l) => l.is_default) ?? locs[0];
      setForm((f) => ({ ...f, shipping: { ...f.shipping, pickup_location_id: def.id } }));
    }
  }, [me.data, form.shipping.pickup_location_id]);

  const used = type === "USED";
  const set = <K extends keyof ListingForm>(k: K, v: ListingForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => {
      if (!e[k as string]) return e;
      const n = { ...e };
      delete n[k as string];
      return n;
    });
  };
  const setBook = <K extends keyof BookForm>(k: K, v: BookForm[K]) =>
    setForm((f) => ({ ...f, book: { ...f.book, [k]: v }, details_confirmed: false }));

  const goStep = (n: number) => {
    setStep(n);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const validate = useMutation({
    mutationFn: () => sellerApi.validate(payload(form)),
    onSuccess: (r) => {
      setPreview(r);
      setErrors(r.errors);
    },
    onError: (err) => Alert.alert("Couldn't check the listing", apiErrorMessage(err)),
  });

  const save = useMutation({
    mutationFn: (action: "draft" | "submit") =>
      listingId
        ? sellerApi.updateListing(listingId, payload(form), action)
        : sellerApi.createListing(payload(form), action),
    onSuccess: (r, action) => {
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      setListingId(r.listing.id);
      if (action === "draft") {
        setIsDraft(true);
        Alert.alert("Draft saved", "Find it under Manage books → Drafts.");
        return;
      }
      setDone(r);
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      if (Object.keys(fe).length) {
        setErrors(fe);
        const first = Math.min(...Object.keys(fe).map(stepOf));
        if (first < 5) {
          goStep(first);
          Alert.alert("Please fix a few things", Object.values(fe)[0]);
        }
      } else Alert.alert("Couldn't save", apiErrorMessage(err));
    },
  });

  const next = () => {
    if (!ref.data) return;
    const e = validateStep(step, form, ref.data, lookup);
    setErrors(e);
    if (Object.keys(e).length) {
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    if (step === 4) {
      goStep(5);
      validate.mutate();
    } else if (step < 5) goStep(step + 1);
    else save.mutate("submit");
  };

  if (!ref.data || me.isLoading || (editId && existing.isLoading)) return <LoadingView />;
  const reference = ref.data;
  if (done) return <Success result={done} type={type} />;

  const canDraft = isDraft;

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header
        title={editId ? (isDraft ? "Finish draft" : "Edit listing") : used ? "Add a used book" : "Add a new book"}
        backButton
        onPress={() => (step ? goStep(step - 1) : router.back())}
      />
      <StepBar steps={STEPS} current={step} />
      <FormScreen>
        <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {editId && !isDraft && step === 0 && (
            <Note
              kind="info"
              text="Price and stock changes go live straight away. Changing the book, condition, defects or photos sends the listing for re-verification."
            />
          )}
          {step === 0 && (
            <IdentifyStep
              form={form}
              set={set}
              setForm={setForm}
              errors={errors}
              setErrors={setErrors}
              lookup={lookup}
              setLookup={setLookup}
              reference={reference}
            />
          )}
          {step === 1 && (
            <DetailsStep
              form={form}
              setBook={setBook}
              set={set}
              errors={errors}
              lookup={lookup}
              reference={reference}
            />
          )}
          {step === 2 && <PhotosStep form={form} set={set} errors={errors} lookup={lookup} reference={reference} />}
          {step === 3 && <PricingStep form={form} set={set} errors={errors} reference={reference} />}
          {step === 4 && (
            <ShippingStep
              form={form}
              set={set}
              errors={errors}
              reference={reference}
              pickups={me.data?.seller?.pickup_locations ?? []}
            />
          )}
          {step === 5 && (
            <PreviewStep
              form={form}
              set={set}
              errors={errors}
              lookup={lookup}
              reference={reference}
              preview={preview}
              checking={validate.isPending}
              onRecheck={() => validate.mutate()}
              onFix={(k) => goStep(stepOf(k))}
            />
          )}
        </ScrollView>
        <Footer>
          {canDraft && (
            <PrimaryButton
              title="Save draft"
              variant="outline"
              onPress={() => save.mutate("draft")}
              loading={save.isPending && save.variables === "draft"}
              style={{ flex: 0.8 }}
            />
          )}
          <PrimaryButton
            title={step === 5 ? (editId && !isDraft ? "Save changes" : "Submit listing") : "Continue"}
            onPress={next}
            loading={save.isPending && save.variables === "submit"}
            disabled={step === 5 && (validate.isPending || preview?.outcome === "BLOCKED")}
          />
        </Footer>
      </FormScreen>
    </SafeAreaView>
  );
}

// ── Steps ─────────────────────────────────────────────────

type SetFn = <K extends keyof ListingForm>(k: K, v: ListingForm[K]) => void;

function IdentifyStep({
  form,
  set,
  setForm,
  errors,
  setErrors,
  lookup,
  setLookup,
  reference,
}: {
  form: ListingForm;
  set: SetFn;
  setForm: React.Dispatch<React.SetStateAction<ListingForm>>;
  errors: Errors;
  setErrors: (e: Errors) => void;
  lookup: IsbnLookup | null;
  setLookup: (l: IsbnLookup | null) => void;
  reference: Reference;
}) {
  const [scanning, setScanning] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogueInfo[] | null>(null);

  const applyCatalogue = (c: CatalogueInfo | null, catalogueId: number | null) => {
    setForm((f) => ({
      ...f,
      catalogue_id: catalogueId,
      details_confirmed: false,
      book: c
        ? {
            ...f.book,
            title: c.title || f.book.title,
            subtitle: c.subtitle || f.book.subtitle,
            authors: c.authors?.length ? c.authors : f.book.authors,
            publisher: c.publisher || f.book.publisher,
            languages: c.languages?.length ? c.languages : f.book.languages,
            category: c.category || f.book.category,
            subcategory: c.subcategory || f.book.subcategory,
            edition: c.edition || f.book.edition,
            publication_year: c.publication_year ? String(c.publication_year) : f.book.publication_year,
            binding: c.binding || f.book.binding,
            page_count: c.page_count ? String(c.page_count) : f.book.page_count,
            description: c.description || f.book.description,
          }
        : f.book,
    }));
  };

  const find = async (raw = form.isbn) => {
    const isbn = cleanIsbn(raw);
    if (!isbnValid(isbn)) {
      setErrors({ isbn: "This ISBN is not valid. Check every digit (10 or 13 digits)." });
      return;
    }
    setSearching(true);
    setLookup(null);
    try {
      const r = await sellerApi.isbn(isbn);
      setLookup(r);
      setErrors({});
      applyCatalogue(r.catalogue, r.status === "MATCHED" ? (r.catalogue?.catalogue_id ?? null) : null);
    } catch (err) {
      setErrors(apiFieldErrors(err).isbn ? apiFieldErrors(err) : { isbn: apiErrorMessage(err) });
    } finally {
      setSearching(false);
    }
  };

  const search = async () => {
    if (query.trim().length < 2) return;
    setSearching(true);
    try {
      setResults(await sellerApi.searchCatalogue(query.trim()));
    } catch (err) {
      Alert.alert("Search failed", apiErrorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const pick = (c: CatalogueInfo) => {
    setResults(null);
    if (c.isbn_13) {
      set("isbn_available", "YES");
      set("isbn", c.isbn_13);
      find(c.isbn_13);
    } else {
      setLookup({ status: "MATCHED", isbn13: "", isbn10: null, catalogue: c, message: "", your_offers: [] });
      applyCatalogue(c, c.catalogue_id);
    }
  };

  return (
    <>
      <Section
        title="Does the book have an ISBN?"
        icon="barcode-outline"
        subtitle="Usually on the back cover above the barcode, or on the publication page."
      >
        <Chips
          options={[
            { value: "YES" as const, label: "Yes" },
            { value: "NO" as const, label: "No ISBN" },
            { value: "CANNOT_LOCATE" as const, label: "Can't find it" },
          ]}
          value={form.isbn_available}
          onChange={(v) => {
            set("isbn_available", v);
            if (v !== "YES") {
              setLookup(null);
              set("isbn", "");
            }
          }}
        />
        {form.isbn_available === "YES" && (
          <>
            <View style={[s.row, { alignItems: "flex-start" }]}>
              <Field
                label="ISBN"
                required
                value={form.isbn}
                onChangeText={(v) => {
                  set("isbn", v);
                  setLookup(null);
                }}
                keyboardType="number-pad"
                maxLength={17}
                placeholder="978…"
                error={errors.isbn}
                hint="ISBN-10 or ISBN-13. Hyphens are fine."
                style={{ flex: 1 }}
              />
              <TouchableOpacity onPress={() => setScanning(true)} style={st.scanBtn}>
                <Ionicons name="scan" size={22} color={COLORS.white} />
              </TouchableOpacity>
            </View>
            <PrimaryButton
              title="Find book"
              icon="search"
              onPress={() => find()}
              loading={searching}
              variant="outline"
            />
          </>
        )}
        {form.isbn_available === "NO" && (
          <>
            <SelectField
              label="Why is there no ISBN?"
              required
              value={form.no_isbn_reason || null}
              options={reference.no_isbn_reasons}
              onChange={(v) => set("no_isbn_reason", v)}
              error={errors.no_isbn_reason}
            />
            {form.no_isbn_reason === "OTHER" && (
              <Field
                label="Describe the reason"
                required
                value={form.no_isbn_reason_other}
                onChangeText={(v) => set("no_isbn_reason_other", v)}
                error={errors.no_isbn_reason_other}
              />
            )}
            <Note text="Books without an ISBN are matched on title, author, publisher, edition, year, language and binding, and reviewed by our team before going live." />
          </>
        )}
        {form.isbn_available === "CANNOT_LOCATE" && (
          <Note
            kind="warn"
            text="Search the catalogue by title below. If you can't find it, enter the details yourself; the listing will be reviewed."
          />
        )}
      </Section>

      {lookup && <LookupCard lookup={lookup} />}

      {(form.isbn_available !== "YES" || lookup?.status === "NOT_FOUND") && (
        <Section
          title="Search the Bookmart catalogue"
          icon="library-outline"
          subtitle="Pick your book if it's already listed, so buyers see one record per edition."
        >
          <View style={[s.row, { alignItems: "flex-end" }]}>
            <Field label="Title, author or ISBN" value={query} onChangeText={setQuery} style={{ flex: 1 }} />
            <TouchableOpacity onPress={search} style={st.scanBtn}>
              {searching ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Ionicons name="search" size={20} color={COLORS.white} />
              )}
            </TouchableOpacity>
          </View>
          {results && results.length === 0 && (
            <Text style={s.hint}>No matches. Continue and enter the details yourself.</Text>
          )}
          {results?.map((c, i) => (
            <TouchableOpacity key={`${c.catalogue_id ?? c.isbn_13 ?? i}`} style={st.result} onPress={() => pick(c)}>
              <BookCover uri={c.cover_url} title={c.title} width={rem(2.6)} height={rem(3.8)} radius={6} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={st.resultTitle}>
                  {c.title}
                </Text>
                <Text numberOfLines={1} style={s.hint}>
                  {[c.authors?.join(", "), c.publisher, c.edition, c.publication_year].filter(Boolean).join(" · ")}
                </Text>
                {!!c.isbn_13 && <Text style={s.hint}>ISBN {c.isbn_13}</Text>}
              </View>
              <Ionicons name="add-circle" size={24} color={COLORS.primary} />
            </TouchableOpacity>
          ))}
          {form.catalogue_id && !form.isbn && (
            <TouchableOpacity
              onPress={() => {
                setLookup(null);
                setForm((f) => ({ ...f, catalogue_id: null }));
              }}
            >
              <Text style={[s.hint, { color: COLORS.red }]}>Not my book — clear the selection</Text>
            </TouchableOpacity>
          )}
        </Section>
      )}

      <IsbnScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onScanned={(isbn) => {
          set("isbn", isbn);
          find(isbn);
        }}
      />
    </>
  );
}

function LookupCard({ lookup }: { lookup: IsbnLookup }) {
  const c = lookup.catalogue;
  const tone =
    lookup.status === "MATCHED"
      ? { kind: "success" as const, title: "Found in the Bookmart catalogue" }
      : lookup.status === "EXTERNAL_MATCH"
        ? { kind: "info" as const, title: "Found in a public book database" }
        : { kind: "warn" as const, title: "ISBN is valid but not in any catalogue" };
  return (
    <Section>
      <Note kind={tone.kind} title={tone.title} text={lookup.message || undefined} />
      {c && (
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <BookCover uri={c.cover_url} title={c.title} width={rem(4.2)} height={rem(6.2)} radius={8} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={st.resultTitle}>{c.title}</Text>
            {!!c.authors?.length && <Text style={s.body}>{c.authors.join(", ")}</Text>}
            <Text style={s.hint}>
              {[c.publisher, c.edition && `Edition ${c.edition}`, c.publication_year, c.binding]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {!!lookup.isbn13 && <Text style={s.hint}>ISBN-13 {lookup.isbn13}</Text>}
          </View>
        </View>
      )}
      {lookup.status === "NOT_FOUND" && (
        <Text style={s.hint}>
          That's fine — a valid ISBN that isn't found is not invalid. Enter the details on the next step; we'll review
          the listing.
        </Text>
      )}
      {lookup.your_offers.length > 0 && (
        <Note
          kind="warn"
          title="You already sell this book"
          text={`You have ${lookup.your_offers.length} offer(s) for it. To add more copies, update the stock of the existing offer instead (Price & stock).`}
        />
      )}
    </Section>
  );
}

function DetailsStep({
  form,
  setBook,
  set,
  errors,
  lookup,
  reference,
}: {
  form: ListingForm;
  setBook: <K extends keyof BookForm>(k: K, v: BookForm[K]) => void;
  set: SetFn;
  errors: Errors;
  lookup: IsbnLookup | null;
  reference: Reference;
}) {
  const b = form.book;
  const used = form.listing_type === "USED";
  const c = lookup?.catalogue;
  // Values on an approved shared record can't be changed by one seller (request a correction instead).
  const locked = (k: keyof CatalogueInfo) =>
    lookup?.status === "MATCHED" &&
    c?.status === "APPROVED" &&
    !!c &&
    (Array.isArray(c[k]) ? (c[k] as string[]).length > 0 : !!c[k]);
  const subs = reference.categories.find((x) => x.slug === b.category)?.subcategories ?? [];
  const [authorText, setAuthorText] = useState(b.authors.join(", "));
  const anyLocked = locked("title");

  return (
    <>
      {anyLocked && (
        <Note text="Details from the Bookmart catalogue are locked. If something is wrong, submit the listing and use “Request correction” on it. If your copy's edition, binding or language differs, change those below." />
      )}
      <Section title="About the book" icon="book-outline">
        <Field
          label="Title"
          required
          value={b.title}
          onChangeText={(v) => setBook("title", v)}
          editable={!locked("title")}
          error={errors.title}
        />
        <Field
          label="Subtitle"
          value={b.subtitle}
          onChangeText={(v) => setBook("subtitle", v)}
          editable={!locked("subtitle")}
        />
        <Field
          label="Author(s)"
          required={!b.authors_unknown}
          value={b.authors_unknown ? "" : authorText}
          onChangeText={(v) => {
            setAuthorText(v);
            setBook(
              "authors",
              v
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean)
            );
          }}
          editable={!locked("authors") && !b.authors_unknown}
          hint="Separate several authors with commas."
          error={errors.authors}
        />
        {!locked("authors") && (
          <CheckRow
            checked={b.authors_unknown}
            onToggle={() => setBook("authors_unknown", !b.authors_unknown)}
            title="Author unknown / anonymous"
          />
        )}
        <Field
          label="Publisher"
          required={!used && !b.self_published}
          value={b.self_published ? "" : b.publisher}
          onChangeText={(v) => setBook("publisher", v)}
          editable={!locked("publisher") && !b.self_published}
          error={errors.publisher}
        />
        {!locked("publisher") && (
          <CheckRow
            checked={b.self_published}
            onToggle={() => setBook("self_published", !b.self_published)}
            title="Self-published"
          />
        )}
        <SelectField
          label="Language(s)"
          required
          multi
          value={b.languages}
          options={reference.languages.map((l) => ({ value: l, label: l }))}
          onChange={(l) =>
            setBook(
              "languages",
              b.languages.includes(l) ? b.languages.filter((x) => x !== l) : [...b.languages, l].slice(0, 4)
            )
          }
          error={errors.languages}
        />
        <SelectField
          label="Category"
          required
          value={b.category || null}
          options={reference.categories.map((x) => ({ value: x.slug, label: x.name }))}
          onChange={(v) => setForm2(setBook, v)}
          error={errors.category}
        />
        {subs.length > 0 && (
          <SelectField
            label="Subcategory"
            required
            value={b.subcategory || null}
            options={subs.map((x) => ({ value: x, label: x }))}
            onChange={(v) => setBook("subcategory", v)}
            error={errors.subcategory}
          />
        )}
        <Chips
          label="Binding"
          required
          options={reference.bindings}
          value={b.binding || null}
          onChange={(v) => setBook("binding", v)}
          error={errors.binding}
        />
        <Field
          label="Description"
          required
          value={b.description}
          onChangeText={(v) => setBook("description", v)}
          multiline
          maxLength={3000}
          editable={!locked("description")}
          placeholder="What the book is about. Keep it factual; condition goes in the next step."
          error={errors.description}
        />
      </Section>
      <Section
        title="Edition details"
        icon="information-circle-outline"
        subtitle="Optional, but helps buyers pick the right copy."
      >
        <View style={s.row}>
          <Field
            label="Edition"
            value={b.edition}
            onChangeText={(v) => setBook("edition", v)}
            placeholder="e.g. 3rd"
            style={{ flex: 1 }}
          />
          <Field
            label="Year"
            value={b.publication_year}
            onChangeText={(v) => setBook("publication_year", v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={4}
            error={errors.publication_year}
            style={{ flex: 1 }}
          />
        </View>
        <View style={s.row}>
          <Field
            label="Pages"
            value={b.page_count}
            onChangeText={(v) => setBook("page_count", v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={5}
            error={errors.page_count}
            style={{ flex: 1 }}
          />
          <Field
            label="Country of origin"
            value={b.country_of_origin}
            onChangeText={(v) => setBook("country_of_origin", v)}
            style={{ flex: 1 }}
          />
        </View>
      </Section>
      <Section>
        <CheckRow
          checked={form.details_confirmed}
          onToggle={() => set("details_confirmed", !form.details_confirmed)}
          title="I checked my copy: the title, edition, language and binding above match it."
          error={errors.details_confirmed}
        />
      </Section>
    </>
  );
}

/** Changing the category clears a subcategory that no longer belongs to it. */
function setForm2(setBook: <K extends keyof BookForm>(k: K, v: BookForm[K]) => void, category: string) {
  setBook("category", category);
  setBook("subcategory", "");
}

function PhotosStep({
  form,
  set,
  errors,
  lookup,
  reference,
}: {
  form: ListingForm;
  set: SetFn;
  errors: Errors;
  lookup: IsbnLookup | null;
  reference: Reference;
}) {
  const used = form.listing_type === "USED";
  const [busy, setBusy] = useState<string | null>(null);
  const matched = lookup?.status === "MATCHED" || lookup?.status === "EXTERNAL_MATCH" || !!form.catalogue_id;
  const cover = !!lookup?.catalogue?.cover_url;
  const spineNeeded = form.defects.includes("DAMAGED_SPINE") || form.defects.includes("LOOSE_BINDING");
  const damageNeeded = form.defects.some((d) => reference.defects.find((x) => x.value === d)?.needs_photo);

  const add = async (type: string) => {
    if (form.images.length >= reference.limits.max_images) {
      Alert.alert("Photo limit", `Add at most ${reference.limits.max_images} photos.`);
      return;
    }
    const file = await pickImage();
    if (!file) return;
    setBusy(type);
    try {
      const up = await sellerApi.uploadImage(file);
      const repeatable = type === "DAMAGE" || type === "ADDITIONAL";
      set("images", [
        ...(repeatable ? form.images : form.images.filter((i) => i.type !== type)),
        { type, url: up.url },
      ]);
    } catch (err) {
      Alert.alert("Upload failed", apiErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const remove = (url: string) =>
    set(
      "images",
      form.images.filter((i) => i.url !== url)
    );
  const urlOf = (t: string) => form.images.find((i) => i.type === t)?.url;

  const slots: { type: string; required: boolean; show: boolean }[] = used
    ? [
        { type: "FRONT", required: true, show: true },
        { type: "BACK", required: true, show: true },
        { type: "PUBLICATION", required: !form.publication_page_unavailable_reason, show: true },
        { type: "INSIDE", required: true, show: true },
        { type: "SPINE", required: spineNeeded, show: true },
      ]
    : [
        { type: "FRONT", required: !cover, show: true },
        { type: "BACK", required: !matched, show: true },
        { type: "PUBLICATION", required: !matched && !form.publication_page_unavailable_reason, show: true },
      ];
  const label = (t: string) => reference.image_types.find((x) => x.value === t)?.label ?? t;
  const multi = (t: string) => form.images.filter((i) => i.type === t);
  const conflicts = reference.conditions.find((c) => c.value === form.condition)?.conflicts ?? [];
  const inconsistent = form.defects.filter((d) => conflicts.includes(d));
  const blocking = form.defects.filter((d) => reference.defects.find((x) => x.value === d)?.blocking);
  const notEligible = blocking.length > 0 || form.all_pages_present === false || form.all_pages_readable === false;

  return (
    <>
      {used && (
        <Section title="Condition" icon="ribbon-outline">
          <View style={{ gap: SPACING.sm }}>
            {reference.conditions.map((c) => (
              <OptionCard
                key={c.value}
                icon={
                  c.code === "A"
                    ? "star"
                    : c.code === "B"
                      ? "star-half"
                      : c.code === "C"
                        ? "thumbs-up-outline"
                        : "construct-outline"
                }
                title={`${c.label} (${c.code})`}
                subtitle={c.help}
                selected={form.condition === c.value}
                onPress={() => set("condition", c.value)}
              />
            ))}
          </View>
          {!!errors.condition && <ErrorText text={errors.condition} />}
        </Section>
      )}

      {used && (
        <Section
          title="Defects"
          icon="alert-circle-outline"
          subtitle="Select every defect that applies. Honest listings get fewer returns."
        >
          <CheckRow
            checked={form.defects_none}
            onToggle={() => {
              set("defects_none", !form.defects_none);
              if (!form.defects_none) set("defects", []);
            }}
            title="No defects"
          />
          <Chips
            multi
            options={reference.defects.map((d) => ({ value: d.value, label: d.label, danger: d.blocking }))}
            value={form.defects}
            onChange={(d) => {
              set("defects_none", false);
              set("defects", form.defects.includes(d) ? form.defects.filter((x) => x !== d) : [...form.defects, d]);
            }}
            error={errors.defects}
          />
          {form.defects.length > 0 && (
            <Field
              label="Describe the defects"
              required
              value={form.defect_description}
              onChangeText={(v) => set("defect_description", v)}
              multiline
              maxLength={1000}
              placeholder="Where and how bad, e.g. “pencil notes on pages 10–40, light fold on the cover corner”"
              error={errors.defect_description}
            />
          )}
          <YesNo
            label="Are all pages present?"
            required
            value={form.all_pages_present}
            onChange={(v) => set("all_pages_present", v)}
            error={errors.all_pages_present}
          />
          <YesNo
            label="Are all pages readable?"
            required
            value={form.all_pages_readable}
            onChange={(v) => set("all_pages_readable", v)}
            error={errors.all_pages_readable}
          />
          {notEligible && (
            <Note
              kind="error"
              title="Not eligible for a standard listing"
              text="Books with missing or unreadable pages or active mould can't be sold as standard used books."
            />
          )}
          {!notEligible && inconsistent.length > 0 && (
            <Note
              kind="warn"
              text="These defects don't usually fit the chosen grade. Consider a lower grade, or the listing will be checked by our team."
            />
          )}
        </Section>
      )}

      <Section
        title="Photos"
        icon="camera-outline"
        subtitle={
          used
            ? "Photos of the actual copy: clear, well-lit and uncropped."
            : cover
              ? "The catalogue cover will be used. Add your own photos if you like."
              : "Add photos so buyers can recognise the edition."
        }
      >
        <View style={st.slots}>
          {slots
            .filter((x) => x.show)
            .map((x) => (
              <PhotoSlot
                key={x.type}
                label={label(x.type)}
                url={urlOf(x.type)}
                required={x.required}
                error={!!errors[`images.${x.type}`]}
                busy={busy === x.type}
                onAdd={() => add(x.type)}
                onRemove={() => remove(urlOf(x.type)!)}
              />
            ))}
          {(used ? (["DAMAGE", "ADDITIONAL"] as const) : (["ADDITIONAL"] as const)).map((t) => (
            <React.Fragment key={t}>
              {multi(t).map((i) => (
                <PhotoSlot
                  key={i.url}
                  label={label(t)}
                  url={i.url}
                  onAdd={() => undefined}
                  onRemove={() => remove(i.url)}
                />
              ))}
              <PhotoSlot
                label={`${label(t)}${t === "DAMAGE" && damageNeeded ? "" : " (optional)"}`}
                required={t === "DAMAGE" && damageNeeded && !multi(t).length}
                error={!!errors[`images.${t}`]}
                busy={busy === t}
                onAdd={() => add(t)}
              />
            </React.Fragment>
          ))}
        </View>
        {Object.entries(errors)
          .filter(([k]) => k.startsWith("images"))
          .map(([k, v]) => (
            <ErrorText key={k} text={v} />
          ))}
        {!urlOf("PUBLICATION") && (used || !matched) && (
          <Field
            label="Publication page unavailable? Explain why"
            value={form.publication_page_unavailable_reason}
            onChangeText={(v) => set("publication_page_unavailable_reason", v)}
            placeholder="e.g. Page torn out in an older binding"
            error={errors.publication_page_unavailable_reason}
          />
        )}
      </Section>

      {used && (
        <Section title="Rare or signed copy? (optional)" icon="diamond-outline">
          <CheckRow
            checked={form.rare.signed}
            onToggle={() => set("rare", { ...form.rare, signed: !form.rare.signed })}
            title="Signed by the author"
            subtitle="Signed and rare copies are listed one at a time and reviewed."
          />
          <Field
            label="Printing (e.g. first printing)"
            value={form.rare.printing}
            onChangeText={(v) => set("rare", { ...form.rare, printing: v })}
          />
          <Field
            label="Provenance"
            value={form.rare.provenance}
            onChangeText={(v) => set("rare", { ...form.rare, provenance: v })}
            multiline
            placeholder="History of the copy, if relevant"
          />
        </Section>
      )}
    </>
  );
}

function PricingStep({
  form,
  set,
  errors,
  reference,
}: {
  form: ListingForm;
  set: SetFn;
  errors: Errors;
  reference: Reference;
}) {
  const used = form.listing_type === "USED";
  const price = num(form.price);
  const ref = used ? num(form.original_price) : num(form.mrp);
  const discount = price && ref && ref > price ? Math.round(((ref - price) / ref) * 100) : 0;
  return (
    <>
      <Section title="Price" icon="pricetag-outline">
        {used ? (
          <Field
            label="Original price (optional)"
            value={form.original_price}
            onChangeText={(v) => set("original_price", v.replace(/[^\d.]/g, ""))}
            keyboardType="decimal-pad"
            prefix="₹"
            hint="The price printed on the book, if you know it."
            error={errors.original_price}
          />
        ) : (
          <Field
            label="MRP (printed price)"
            value={form.mrp}
            onChangeText={(v) => set("mrp", v.replace(/[^\d.]/g, ""))}
            keyboardType="decimal-pad"
            prefix="₹"
            hint="Leave blank only if the book has no printed price."
            error={errors.mrp}
          />
        )}
        <Field
          label="Your selling price"
          required
          value={form.price}
          onChangeText={(v) => set("price", v.replace(/[^\d.]/g, ""))}
          keyboardType="decimal-pad"
          prefix="₹"
          error={errors.price}
        />
        {!used && discount > 0 && <Note kind="success" text={`Buyers will see ${discount}% off MRP.`} />}
        {!used && !!price && !!ref && price < ref * 0.25 && (
          <Note kind="warn" text="This is far below MRP. Very low prices are checked by our team before going live." />
        )}
      </Section>
      <Section title="Stock" icon="cube-outline">
        <Field
          label={used ? "Number of similar copies" : "Quantity in stock"}
          required
          value={form.quantity}
          onChangeText={(v) => set("quantity", v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          maxLength={5}
          hint={
            used
              ? `Group only genuinely similar copies (same grade and defects), up to ${reference.limits.used_quantity_max}.`
              : "Only copies you physically have right now."
          }
          error={errors.quantity}
        />
        <View style={s.row}>
          <Field
            label="SKU (optional)"
            value={form.sku}
            onChangeText={(v) => set("sku", v)}
            autoCapitalize="characters"
            maxLength={40}
            hint="Your own stock code. Generated if blank."
            error={errors.sku ?? errors.duplicate}
            style={{ flex: 1.4 }}
          />
          <Field
            label="Min. order"
            value={form.min_order_qty}
            onChangeText={(v) => set("min_order_qty", v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={2}
            error={errors.min_order_qty}
            style={{ flex: 1 }}
          />
        </View>
        {used && (
          <Field
            label="Reason for selling (optional)"
            value={form.reason_for_selling}
            onChangeText={(v) => set("reason_for_selling", v)}
            maxLength={200}
          />
        )}
      </Section>
    </>
  );
}

function ShippingStep({
  form,
  set,
  errors,
  reference,
  pickups,
}: {
  form: ListingForm;
  set: SetFn;
  errors: Errors;
  reference: Reference;
  pickups: { id: number; label: string; city: string; pincode: string; line1: string }[];
}) {
  const sh = form.shipping;
  const setSh = (k: keyof typeof sh, v: string | number | null) => set("shipping", { ...sh, [k]: v });
  return (
    <>
      <Section
        title="Pickup location"
        icon="location-outline"
        right={
          <TouchableOpacity onPress={() => router.push("/(seller)/PickupLocations")}>
            <Text style={st.link}>Manage</Text>
          </TouchableOpacity>
        }
      >
        <SelectField
          label="Courier picks up from"
          required
          value={sh.pickup_location_id}
          options={pickups.map((p) => ({
            value: p.id,
            label: `${p.label} · ${p.city}`,
            subtitle: `${p.line1}, ${p.pincode}`,
          }))}
          onChange={(v) => setSh("pickup_location_id", v)}
          error={errors.pickup_location_id}
        />
      </Section>
      <Section
        title="Packed size"
        icon="cube-outline"
        subtitle="Measure the parcel after packing. Used for courier charges."
      >
        <Field
          label="Packed weight"
          required
          value={sh.packed_weight_g}
          onChangeText={(v) => setSh("packed_weight_g", v.replace(/[^\d.]/g, ""))}
          keyboardType="decimal-pad"
          suffix="g"
          error={errors.packed_weight_g}
        />
        <View style={s.row}>
          {(["length_cm", "width_cm", "height_cm"] as const).map((k) => (
            <Field
              key={k}
              label={k === "length_cm" ? "Length" : k === "width_cm" ? "Width" : "Height"}
              required
              value={sh[k]}
              onChangeText={(v) => setSh(k, v.replace(/[^\d.]/g, ""))}
              keyboardType="decimal-pad"
              suffix="cm"
              error={errors[k]}
              style={{ flex: 1 }}
            />
          ))}
        </View>
      </Section>
      <Section
        title="Dispatch time"
        icon="time-outline"
        subtitle="How soon you hand the parcel to the courier after an order."
      >
        <Chips
          options={reference.dispatch}
          value={sh.dispatch_hours}
          onChange={(v) => setSh("dispatch_hours", v)}
          error={errors.dispatch_hours}
        />
      </Section>
    </>
  );
}

function PreviewStep({
  form,
  set,
  errors,
  lookup,
  reference,
  preview,
  checking,
  onRecheck,
  onFix,
}: {
  form: ListingForm;
  set: SetFn;
  errors: Errors;
  lookup: IsbnLookup | null;
  reference: Reference;
  preview: ValidateResult | null;
  checking: boolean;
  onRecheck: () => void;
  onFix: (key: string) => void;
}) {
  const used = form.listing_type === "USED";
  const d = form.declarations;
  const setD = (k: keyof typeof d) => set("declarations", { ...d, [k]: !d[k] });
  const front = form.images.find((i) => i.type === "FRONT")?.url;
  const cover = used && front ? mediaUri(front) : (lookup?.catalogue?.cover_url ?? mediaUri(front));
  const condition = reference.conditions.find((c) => c.value === form.condition);
  const blockingErrors = useMemo(
    () => Object.entries(preview?.errors ?? {}).filter(([k]) => !k.startsWith("declarations.")),
    [preview]
  );
  const dispatch = reference.dispatch.find((x) => x.value === form.shipping.dispatch_hours)?.label;

  return (
    <>
      <Section title="How buyers will see it" icon="eye-outline">
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <BookCover uri={cover} title={form.book.title} width={rem(5.6)} height={rem(8.2)} radius={10} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={st.resultTitle}>{form.book.title || "Untitled"}</Text>
            <Text style={s.hint}>{form.book.authors_unknown ? "Unknown author" : form.book.authors.join(", ")}</Text>
            <Text style={st.previewPrice}>{form.price ? formatINR(form.price) : "—"}</Text>
            {!used && !!form.mrp && Number(form.mrp) > Number(form.price) && (
              <Text style={[s.hint, { textDecorationLine: "line-through" }]}>MRP {formatINR(form.mrp)}</Text>
            )}
            <Text style={s.body}>{used ? `Pre-owned · ${condition?.label ?? "—"}` : "New"}</Text>
          </View>
        </View>
        <KV k="Edition" v={[form.book.edition, form.book.publication_year].filter(Boolean).join(" · ") || "—"} />
        <KV k="Binding" v={reference.bindings.find((b) => b.value === form.book.binding)?.label} />
        <KV k="Language" v={form.book.languages.join(", ")} />
        {used && (
          <KV
            k="Defects"
            v={
              form.defects.length
                ? form.defects.map((x) => reference.defects.find((r) => r.value === x)?.label).join(", ")
                : "None"
            }
          />
        )}
        <KV k="Stock" v={form.quantity} />
        <KV k="Dispatch" v={dispatch} />
        <KV k="Photos" v={`${form.images.length}`} />
      </Section>

      <Section
        title="Listing check"
        icon="shield-checkmark-outline"
        right={
          checking ? (
            <ActivityIndicator color={COLORS.primary} />
          ) : (
            <TouchableOpacity onPress={onRecheck}>
              <Text style={st.link}>Re-check</Text>
            </TouchableOpacity>
          )
        }
      >
        {preview && !checking && (
          <>
            <Note
              kind={
                preview.outcome === "AUTO_APPROVE"
                  ? "success"
                  : preview.outcome === "REVIEW"
                    ? "info"
                    : preview.outcome === "REJECT"
                      ? "error"
                      : "warn"
              }
              title={
                preview.outcome === "AUTO_APPROVE"
                  ? "Ready to go live"
                  : preview.outcome === "REVIEW"
                    ? "Will be reviewed before going live"
                    : preview.outcome === "REJECT"
                      ? "Not eligible"
                      : "Needs a few fixes"
              }
              text={preview.message}
            />
            {preview.flags.length > 0 && preview.outcome !== "BLOCKED" && (
              <View style={{ gap: 4 }}>
                <Label text="Why it will be reviewed" />
                {preview.flags.map((f) => (
                  <Text key={f.code} style={s.hint}>
                    • {f.label}
                  </Text>
                ))}
              </View>
            )}
            {blockingErrors.map(([k, v]) => (
              <TouchableOpacity key={k} style={st.fixRow} onPress={() => onFix(k)}>
                <Ionicons name="alert-circle" size={16} color={COLORS.red} />
                <Text style={[s.body, { flex: 1 }]}>{v}</Text>
                <Text style={st.link}>Fix</Text>
              </TouchableOpacity>
            ))}
          </>
        )}
      </Section>

      <Section title="Declarations" icon="document-text-outline">
        <CheckRow
          checked={d.authenticity}
          onToggle={() => setD("authenticity")}
          title="This book is genuine and lawfully sourced. It is not a photocopy, pirated or unauthorised copy."
          error={errors["declarations.authenticity"]}
        />
        <CheckRow
          checked={d.stock_available}
          onToggle={() => setD("stock_available")}
          title="The quantity listed is physically available with me now."
          error={errors["declarations.stock_available"]}
        />
        {(used || form.images.length > 0) && (
          <CheckRow
            checked={d.actual_photos}
            onToggle={() => setD("actual_photos")}
            title="The photos show the actual copy I will send."
            error={errors["declarations.actual_photos"]}
          />
        )}
        {used && (
          <CheckRow
            checked={d.condition_accuracy}
            onToggle={() => setD("condition_accuracy")}
            title="The condition and defects are described accurately."
            error={errors["declarations.condition_accuracy"]}
          />
        )}
        <CheckRow
          checked={d.listing_policy}
          onToggle={() => setD("listing_policy")}
          title="I accept the Bookmart listing policy. I may be asked for invoices or proof of ownership."
          error={errors["declarations.listing_policy"]}
        />
      </Section>
    </>
  );
}

function Success({ result, type }: { result: SaveResult; type: ListingType }) {
  const live = result.outcome === "AUTO_APPROVE" && result.listing.is_live;
  const rejected = result.outcome === "REJECT";
  return (
    <SafeAreaView style={[s.screen, { justifyContent: "center" }]}>
      <ScrollView contentContainerStyle={[s.content, { alignItems: "center", paddingTop: rem(4) }]}>
        <View style={[st.doneIcon, rejected && { backgroundColor: COLORS.redLight }]}>
          <Ionicons
            name={rejected ? "close-circle" : live ? "checkmark-circle" : "time"}
            size={rem(3.4)}
            color={rejected ? COLORS.red : live ? COLORS.green : COLORS.primary}
          />
        </View>
        <Text style={[s.h1, { textAlign: "center" }]}>
          {rejected
            ? "Not eligible"
            : live
              ? "Your book is live!"
              : result.listing.state === "ACTIVE"
                ? "Saved"
                : "Submitted for review"}
        </Text>
        <Text style={[s.body, { textAlign: "center" }]}>{result.message}</Text>
        {!!result.flags?.length && !rejected && !live && (
          <View style={{ alignSelf: "stretch" }}>
            <Note title="What we'll check">
              {result.flags.map((f) => (
                <Text key={f.code} style={s.hint}>
                  • {f.label}
                </Text>
              ))}
            </Note>
          </View>
        )}
        <View style={{ alignSelf: "stretch", gap: SPACING.sm, marginTop: SPACING.md }}>
          <PrimaryButton
            title={`Add another ${type === "USED" ? "used" : "new"} book`}
            icon="add"
            onPress={() => router.replace({ pathname: "/(seller)/ListingForm", params: { type } })}
          />
          <PrimaryButton
            title="View listing"
            variant="outline"
            onPress={() => router.replace({ pathname: "/(seller)/Listing", params: { id: String(result.listing.id) } })}
          />
          <PrimaryButton title="Back to Seller Hub" variant="ghost" onPress={() => router.replace("/(seller)/Hub")} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = {
  scanBtn: {
    marginTop: 26,
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
  result: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.grayLight,
  },
  resultTitle: { fontFamily: "Montserrat-Bold", fontSize: rem(0.92), color: COLORS.black },
  link: { fontFamily: "Montserrat-SemiBold", fontSize: rem(0.8), color: COLORS.primary },
  slots: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 10 },
  previewPrice: { fontFamily: "Montserrat-Bold", fontSize: rem(1.15), color: COLORS.black },
  fixRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, paddingVertical: 6 },
  doneIcon: {
    width: rem(6),
    height: rem(6),
    borderRadius: rem(3),
    backgroundColor: COLORS.secondary,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
};
