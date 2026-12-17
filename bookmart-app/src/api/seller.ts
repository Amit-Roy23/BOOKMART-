import { api } from "@/api/clients";
import type { Paginated, StoreProduct } from "@/api/store";
import { getApiUrl } from "@/utils/env";

/**
 * Seller side of the Bookmart Store (bookmart-web/src/server/routes/seller*.ts).
 * Every rule is enforced by the server; the app mirrors the common ones for instant feedback
 * and always shows the server's field errors.
 */

// ── Reference data ────────────────────────────────────────

export interface Option<T = string> {
  value: T;
  label: string;
}

export interface Reference {
  bindings: Option[];
  languages: string[];
  categories: { slug: string; name: string; subcategories: string[] }[];
  no_isbn_reasons: Option[];
  conditions: (Option & { code: string; help: string; conflicts: string[] })[];
  defects: (Option & { blocking: boolean; needs_photo: boolean })[];
  dispatch: Option<number>[];
  image_types: Option[];
  document_kinds: Option[];
  states: string[];
  limits: {
    price_max: number;
    new_quantity_max: number;
    used_quantity_max: number;
    min_order_qty_max: number;
    max_images: number;
    image_max_mb: number;
    bulk_rows_max: number;
  };
}

// ── Seller ────────────────────────────────────────────────

export interface PickupLocation {
  id: number;
  label: string;
  contact_name: string;
  line1: string;
  line2: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  is_default: boolean;
}

export type PickupInput = Omit<PickupLocation, "id" | "is_default"> & { is_default?: boolean };

export interface PayoutInput {
  method: "BANK" | "UPI";
  account_holder?: string;
  account_number?: string;
  confirm_account_number?: string;
  ifsc?: string;
  upi_id?: string;
}

export type TrustLevel = "NEW" | "STANDARD" | "TRUSTED";

export interface Seller {
  id: number;
  store_name: string;
  slug: string;
  description: string;
  logo_url: string | null;
  status: "ACTIVE" | "SUSPENDED";
  trust_level: TrustLevel;
  joined_at: string;
  seller_type: "INDIVIDUAL" | "BUSINESS";
  business_name: string;
  gstin: string;
  owner_name: string;
  phone: string;
  email: string;
  pan_masked: string;
  has_pan: boolean;
  suspension_reason: string | null;
  payout: {
    method: "BANK" | "UPI";
    account_holder: string;
    account_masked: string;
    ifsc: string;
    upi_id: string;
  } | null;
  pickup_locations: PickupLocation[];
}

export interface SellerMe {
  is_seller: boolean;
  is_store_admin: boolean;
  seller: Seller | null;
  prefill: { owner_name: string; email: string; phone: string };
}

export interface OnboardInput {
  store_name: string;
  seller_type: "INDIVIDUAL" | "BUSINESS";
  business_name?: string;
  gstin?: string;
  pan?: string;
  description?: string;
  owner_name: string;
  phone: string;
  email: string;
  pickup: PickupInput;
  payout?: PayoutInput | null;
  accept_terms: boolean;
}

// ── Catalogue ─────────────────────────────────────────────

export interface CatalogueInfo {
  catalogue_id: number | null;
  source: string;
  status: "APPROVED" | "PENDING_REVIEW";
  external_key: string | null;
  isbn_13: string | null;
  isbn_10: string | null;
  title: string;
  subtitle: string;
  authors: string[];
  publisher: string;
  translators: string[];
  languages: string[];
  category: string;
  subcategory: string;
  tags: string[];
  edition: string;
  publication_year: number | null;
  binding: string;
  page_count: number | null;
  description: string;
  country_of_origin: string;
  cover_url: string | null;
}

export interface IsbnLookup {
  status: "MATCHED" | "EXTERNAL_MATCH" | "NOT_FOUND";
  isbn13: string;
  isbn10: string | null;
  catalogue: CatalogueInfo | null;
  message: string;
  your_offers: { id: number; listing_type: string; condition: string; state: string }[];
}

// ── Listings ──────────────────────────────────────────────

export type ListingType = "NEW" | "USED";
export type ListingState =
  | "DRAFT"
  | "PENDING"
  | "CHANGES_REQUIRED"
  | "REJECTED"
  | "ACTIVE"
  | "OUT_OF_STOCK"
  | "PAUSED"
  | "SUSPENDED"
  | "ARCHIVED"
  | "UNPUBLISHED";

export interface Flag {
  code: string;
  label: string;
}

export interface ListingImage {
  type: string;
  url: string;
}

export interface BookForm {
  title: string;
  subtitle: string;
  authors: string[];
  authors_unknown: boolean;
  publisher: string;
  self_published: boolean;
  translators: string[];
  languages: string[];
  category: string;
  subcategory: string;
  tags: string[];
  edition: string;
  publication_year: string;
  binding: string;
  page_count: string;
  description: string;
  country_of_origin: string;
}

export interface ShippingForm {
  pickup_location_id: number | null;
  packed_weight_g: string;
  length_cm: string;
  width_cm: string;
  height_cm: string;
  dispatch_hours: number | null;
}

export interface Declarations {
  authenticity: boolean;
  stock_available: boolean;
  listing_policy: boolean;
  actual_photos: boolean;
  condition_accuracy: boolean;
}

/** The listing form exactly as the server reads it (readListingInput). */
export interface ListingForm {
  listing_type: ListingType;
  listing_method: "INDIVIDUAL";
  isbn_available: "YES" | "NO" | "CANNOT_LOCATE";
  isbn: string;
  no_isbn_reason: string;
  no_isbn_reason_other: string;
  catalogue_id: number | null;
  details_confirmed: boolean;
  book: BookForm;
  mrp: string;
  original_price: string;
  price: string;
  quantity: string;
  sku: string;
  min_order_qty: string;
  condition: string;
  defects: string[];
  defects_none: boolean;
  defect_description: string;
  all_pages_present: boolean | null;
  all_pages_readable: boolean | null;
  reason_for_selling: string;
  rare: { printing: string; signed: boolean; provenance: string };
  source: { publisher_distributor: string };
  images: ListingImage[];
  document_ids: number[];
  publication_page_unavailable_reason: string;
  shipping: ShippingForm;
  declarations: Declarations;
}

export interface SellerListing {
  id: number;
  sku: string | null;
  listing_type: ListingType;
  listing_method: "INDIVIDUAL" | "BULK";
  condition: string;
  condition_label: string;
  title: string;
  authors: string[];
  cover_url: string | null;
  isbn: string | null;
  catalogue: { id: number | null; status: string; source: string } | null;
  price: string | null;
  mrp: string | null;
  original_price: string | null;
  discount_percentage: number;
  stock: number;
  sold_count: number;
  min_order_qty: number;
  state: ListingState;
  state_label: string;
  listing_status: string;
  verification_status: string;
  verification_label: string;
  is_live: boolean;
  flags: Flag[];
  rejection_reason: string | null;
  review_note: string | null;
  requested_documents: string[];
  verification_code: string | null;
  dispatch_label: string | null;
  pickup_label: string;
  can_edit: boolean;
  can_pause: boolean;
  can_resume: boolean;
  can_archive: boolean;
  can_delete: boolean;
  can_appeal: boolean;
  can_respond: boolean;
  created_at: string | null;
  updated_at: string | null;
  published_at: string | null;
}

export interface SellerListingDetail extends SellerListing {
  form: Partial<ListingForm> | null;
  book: Partial<CatalogueInfo> & { title?: string };
  defects: Flag[];
  defect_description: string;
  all_pages_present: boolean | null;
  all_pages_readable: boolean | null;
  images: { type: string; label: string; url: string }[];
  documents: { id: number; kind: string; name: string; created_at: string }[];
  shipping: ShippingForm | null;
  edition_differences: string[];
  audit: { action: string; actor_role: string; note: string; fields: string[]; at: string }[];
}

export type Outcome = "AUTO_APPROVE" | "REVIEW" | "REJECT" | "BLOCKED" | "DRAFT";

export interface ValidateResult {
  ok: boolean;
  outcome: Outcome;
  message: string;
  errors: Record<string, string>;
  flags: Flag[];
  reject_reason: string | null;
  isbn_status: "MATCHED" | "EXTERNAL_MATCH" | "NOT_FOUND" | "NO_ISBN";
  catalogue: CatalogueInfo | null;
  edition_differences: string[];
}

export interface SaveResult {
  listing: SellerListingDetail;
  outcome: Outcome;
  message: string;
  flags?: Flag[];
}

export type ListingTab =
  "all" | "active" | "draft" | "pending" | "changes_required" | "rejected" | "out_of_stock" | "paused" | "archived";

export interface Dashboard {
  seller: Seller;
  counts: Record<ListingTab, number>;
  orders: {
    to_pack: number;
    to_ship: number;
    in_transit: number;
    delivered: number;
    cancelled: number;
    overdue: number;
    sales_total: string;
    pending_total: string;
  };
  low_stock: SellerListing[];
  actions: { key: string; title: string; route: string }[];
}

export interface VerificationCentre {
  need_action: SellerListing[];
  in_review: SellerListing[];
  rejected: SellerListing[];
  history: {
    id: number;
    listing_id: number;
    title: string;
    type: string;
    decision: string;
    reason: string;
    decided_at: string;
  }[];
  trust_level: TrustLevel;
}

export interface InventoryResult {
  ref: string;
  ok: boolean;
  error?: string;
  id?: number;
  price?: string;
  stock?: number;
}

// ── Bulk ──────────────────────────────────────────────────

export interface BulkRowError {
  field: string;
  reason: string;
  fix: string;
}

export interface BulkRow {
  row_number: number;
  title: string;
  isbn: string | null;
  sku: string | null;
  image_group_id: string | null;
  catalogue_status: "MATCHED" | "EXTERNAL_MATCH" | "NOT_FOUND" | "NO_ISBN";
  status: "READY" | "REVIEW" | "FAILED" | "SUBMITTED";
  result: "LIVE" | "IN_REVIEW" | null;
  listing_id: number | null;
  errors: BulkRowError[];
  flags: Flag[];
  images: { type: string; label: string; url: string }[];
  missing_images: string[];
  price: string;
  quantity: string;
}

export interface BulkJob {
  id: number;
  listing_type: ListingType;
  file_name: string;
  status: "PREVIEW" | "PARTIAL" | "SUBMITTED";
  counts: { total: number; ready: number; review: number; failed: number; submitted: number };
  defaults: { pickup_location_id: number; dispatch_hours: number };
  unmatched_images: string[];
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  can_submit: boolean;
  rows?: BulkRow[];
  created?: number;
}

// ── Orders & earnings ─────────────────────────────────────

export type SellerOrderTab = "to_pack" | "to_ship" | "shipped" | "delivered" | "cancelled" | "all";

export interface SellerOrder {
  order_id: number;
  order_number: string;
  shipment_id: number;
  status: string;
  status_label: string;
  placed_at: string;
  confirmed_at: string | null;
  dispatch_by: string | null;
  is_overdue: boolean;
  payment_method: string;
  payment_label: string;
  buyer: { name: string; phone: string };
  address: {
    full_name: string;
    phone: string;
    line1: string;
    line2: string;
    landmark: string;
    city: string;
    state: string;
    pincode: string;
  };
  items: {
    product_id: number;
    title: string;
    author: string;
    cover_url: string | null;
    sku: string | null;
    condition_label: string;
    listing_type: ListingType;
    quantity: number;
    unit_price: string;
    line_total: string;
  }[];
  items_count: number;
  total: string;
  courier: string | null;
  tracking_number: string | null;
  cancel_reason: string | null;
  timeline: { status: string; label: string; note: string; at: string }[];
  can_pack: boolean;
  can_ship: boolean;
  can_deliver: boolean;
  can_cancel: boolean;
}

export interface Earnings {
  fee_percent: number;
  hold_days: number;
  available: string;
  on_hold: string;
  in_progress: string;
  has_payout_method: boolean;
  lines: {
    order_id: number;
    order_number: string;
    status: string;
    status_label: string;
    gross: string;
    fee: string;
    net: string;
    state: "IN_PROGRESS" | "ON_HOLD" | "AVAILABLE";
    release_at: string | null;
    date: string;
  }[];
}

export interface Storefront {
  seller: {
    id: number;
    name: string;
    slug: string;
    description: string;
    joined_at: string;
    city: string;
    books_sold: number;
    active_listings: number;
    trusted: boolean;
  };
  products: Paginated<StoreProduct>;
}

// ── Admin ─────────────────────────────────────────────────

export interface ReviewRow {
  id: number;
  type: string;
  status: "OPEN" | "CLOSED" | "SUPERSEDED";
  origin: "INDIVIDUAL" | "BULK";
  flags: Flag[];
  decision: string | null;
  reason: string;
  created_at: string;
  decided_at: string | null;
  age_hours: number;
  in_review_by_other: boolean;
  listing: {
    id: number;
    title: string;
    listing_type: ListingType;
    condition_label: string;
    price: string | null;
    stock: number;
    cover_url: string | null;
    verification_status: string;
  } | null;
  seller: { id: number; store_name: string; trust_level: TrustLevel; status: string } | null;
}

export interface ReviewDetail {
  request: {
    id: number;
    type: string;
    status: string;
    origin: string;
    flags: Flag[];
    seller_note: string;
    proposed: Record<string, unknown> | null;
    decision: string | null;
    reason: string;
    created_at: string;
    decided_at: string | null;
  };
  listing: SellerListingDetail & {
    declarations: (Declarations & { accepted_at?: string }) | null;
    isbn_verification_status: string | null;
    condition_verification_status: string | null;
    authenticity_verification_status: string | null;
    risk_score: number;
    appeal_message: string | null;
    seller_response: string | null;
    no_isbn_reason: string | null;
    publication_page_unavailable_reason: string;
  };
  catalogue: (CatalogueInfo & { created_by_seller_id: number | null; other_active_offers: number }) | null;
  seller: Seller & { approved_listings: number };
  history: {
    id: number;
    type: string;
    status: string;
    decision: string | null;
    reason: string;
    created_at: string;
    decided_at: string | null;
  }[];
  can_decide: boolean;
}

export interface AdminSeller {
  id: number;
  store_name: string;
  slug: string;
  status: "ACTIVE" | "SUSPENDED";
  trust_level: TrustLevel;
  joined_at: string;
  owner_name: string;
  email: string;
  phone: string;
  suspension_reason: string | null;
  listings: { active: number; pending: number; rejected: number };
}

// ── Helpers ───────────────────────────────────────────────

const API_ORIGIN = getApiUrl().replace(/\/api\/v1$/, "");

/** Server media paths ("/api/v1/media/12/") → absolute URLs the image component can load. */
export const mediaUri = (url: string | null | undefined): string | null =>
  !url ? null : /^https?:\/\//.test(url) ? url : `${API_ORIGIN}${url.startsWith("/") ? "" : "/"}${url}`;

export interface PickedFile {
  uri: string;
  name: string;
  mimeType?: string | null;
}

/** React Native FormData file part. */
const filePart = (f: PickedFile, fallbackType: string) =>
  ({ uri: f.uri, name: f.name, type: f.mimeType || fallbackType }) as unknown as Blob;

const multipart = { headers: { "Content-Type": "multipart/form-data" }, timeout: 90000 };

const get = async <T>(url: string, params?: object) => (await api.get<T>(url, { params })).data;

export const sellerApi = {
  reference: () => get<Reference>("/api/v1/store/seller/reference/"),
  me: () => get<SellerMe>("/api/v1/store/seller/me/"),
  onboard: async (input: OnboardInput) => (await api.post<SellerMe>("/api/v1/store/seller/onboard/", input)).data,
  updateMe: async (input: Partial<OnboardInput>) => (await api.patch<Seller>("/api/v1/store/seller/me/", input)).data,

  pickups: () => get<PickupLocation[]>("/api/v1/store/seller/pickup-locations/"),
  createPickup: async (input: PickupInput) =>
    (await api.post<PickupLocation>("/api/v1/store/seller/pickup-locations/", input)).data,
  updatePickup: async (id: number, input: Partial<PickupInput>) =>
    (await api.patch<PickupLocation>(`/api/v1/store/seller/pickup-locations/${id}/`, input)).data,
  deletePickup: async (id: number) => api.delete(`/api/v1/store/seller/pickup-locations/${id}/`),

  uploadImage: async (file: PickedFile) => {
    const form = new FormData();
    form.append("image", filePart(file, "image/jpeg"));
    return (
      await api.post<{ id: number; url: string; absolute_url: string }>(
        "/api/v1/store/seller/uploads/",
        form,
        multipart
      )
    ).data;
  },
  uploadDocument: async (file: PickedFile, kind: string, listingId?: number) => {
    const form = new FormData();
    form.append("file", filePart(file, "application/pdf"));
    form.append("kind", kind);
    form.append("name", file.name);
    if (listingId) form.append("listing_id", String(listingId));
    return (
      await api.post<{ id: number; kind: string; name: string; created_at: string }>(
        "/api/v1/store/seller/documents/",
        form,
        multipart
      )
    ).data;
  },
  downloadLink: async (input: {
    kind: "template" | "errors" | "document";
    listing_type?: "NEW" | "USED" | "INVENTORY";
    format?: "xlsx" | "csv";
    job_id?: number;
    document_id?: number;
  }) => (await api.post<{ url: string; expires_in: number }>("/api/v1/store/download-link/", input)).data,

  isbn: (isbn: string) => get<IsbnLookup>(`/api/v1/store/seller/catalogue/isbn/${encodeURIComponent(isbn)}/`),
  searchCatalogue: (q: string) =>
    get<{ results: CatalogueInfo[] } | CatalogueInfo[]>("/api/v1/store/seller/catalogue/search/", { q }).then((d) =>
      Array.isArray(d) ? d : d.results
    ),

  listings: (params: { tab: ListingTab; type?: ListingType; search?: string; page?: number }) =>
    get<Paginated<SellerListing>>("/api/v1/store/seller/listings/", params),
  listing: (id: number | string) => get<SellerListingDetail>(`/api/v1/store/seller/listings/${id}/`),
  validate: async (form: ListingForm) =>
    (await api.post<ValidateResult>("/api/v1/store/seller/listings/validate/", form, { timeout: 30000 })).data,
  createListing: async (form: ListingForm, action: "draft" | "submit") =>
    (await api.post<SaveResult>("/api/v1/store/seller/listings/", { ...form, action }, { timeout: 30000 })).data,
  updateListing: async (id: number, form: ListingForm, action: "draft" | "submit") =>
    (await api.patch<SaveResult>(`/api/v1/store/seller/listings/${id}/`, { ...form, action }, { timeout: 30000 })).data,
  deleteListing: async (id: number) => api.delete(`/api/v1/store/seller/listings/${id}/`),
  listingAction: async (id: number, action: "pause" | "resume" | "archive") =>
    (await api.post<SellerListingDetail>(`/api/v1/store/seller/listings/${id}/${action}/`)).data,
  appeal: async (id: number, message: string, documentIds: number[]) =>
    (
      await api.post<SellerListingDetail>(`/api/v1/store/seller/listings/${id}/appeal/`, {
        message,
        document_ids: documentIds,
      })
    ).data,
  respond: async (id: number, message: string, documentIds: number[]) =>
    (
      await api.post<SellerListingDetail>(`/api/v1/store/seller/listings/${id}/respond/`, {
        message,
        document_ids: documentIds,
      })
    ).data,
  correction: async (id: number, message: string, proposed: Record<string, unknown>) =>
    (
      await api.post<{ detail: string }>(`/api/v1/store/seller/listings/${id}/correction/`, {
        message,
        proposed,
      })
    ).data,
  inventory: async (items: { id?: number; sku?: string; price?: number; quantity?: number }[]) =>
    (await api.patch<{ results: InventoryResult[] }>("/api/v1/store/seller/inventory/", { items })).data,

  dashboard: () => get<Dashboard>("/api/v1/store/seller/dashboard/"),
  verification: () => get<VerificationCentre>("/api/v1/store/seller/verification/"),

  bulkJobs: () => get<{ results: BulkJob[] }>("/api/v1/store/seller/bulk/jobs/"),
  bulkJob: (id: number | string) => get<BulkJob>(`/api/v1/store/seller/bulk/jobs/${id}/`),
  createBulkJob: async (input: {
    file: PickedFile;
    listing_type: ListingType;
    default_pickup_location_id: number;
    default_dispatch_hours: number;
    declarations: Declarations;
    images_zip?: PickedFile | null;
    document_ids?: number[];
  }) => {
    const form = new FormData();
    form.append("file", filePart(input.file, "application/octet-stream"));
    form.append("listing_type", input.listing_type);
    form.append("default_pickup_location_id", String(input.default_pickup_location_id));
    form.append("default_dispatch_hours", String(input.default_dispatch_hours));
    form.append("declarations", JSON.stringify(input.declarations));
    form.append("document_ids", JSON.stringify(input.document_ids ?? []));
    if (input.images_zip) form.append("images_zip", filePart(input.images_zip, "application/zip"));
    return (await api.post<BulkJob>("/api/v1/store/seller/bulk/jobs/", form, multipart)).data;
  },
  addBulkZip: async (id: number, zip: PickedFile) => {
    const form = new FormData();
    form.append("images_zip", filePart(zip, "application/zip"));
    return (await api.post<BulkJob>(`/api/v1/store/seller/bulk/jobs/${id}/images/`, form, multipart)).data;
  },
  addBulkRowImage: async (id: number, row: number, type: string, file: PickedFile) => {
    const form = new FormData();
    form.append("type", type);
    form.append("image", filePart(file, "image/jpeg"));
    return (await api.post<BulkJob>(`/api/v1/store/seller/bulk/jobs/${id}/rows/${row}/images/`, form, multipart)).data;
  },
  removeBulkRowImage: async (id: number, row: number, url: string) =>
    (await api.delete<BulkJob>(`/api/v1/store/seller/bulk/jobs/${id}/rows/${row}/images/`, { params: { url } })).data,
  submitBulkJob: async (id: number) =>
    (await api.post<BulkJob>(`/api/v1/store/seller/bulk/jobs/${id}/submit/`, {}, { timeout: 120000 })).data,
  deleteBulkJob: async (id: number) => api.delete(`/api/v1/store/seller/bulk/jobs/${id}/`),
  inventoryFile: async (file: PickedFile) => {
    const form = new FormData();
    form.append("file", filePart(file, "application/octet-stream"));
    return (
      await api.post<{ updated: number; failed: number; results: (InventoryResult & { row_number: number })[] }>(
        "/api/v1/store/seller/bulk/inventory/",
        form,
        multipart
      )
    ).data;
  },

  orders: (params: { status: SellerOrderTab; page?: number }) =>
    get<Paginated<SellerOrder>>("/api/v1/store/seller/orders/", params),
  order: (id: number | string) => get<SellerOrder>(`/api/v1/store/seller/orders/${id}/`),
  orderAction: async (id: number, action: "pack" | "ship" | "deliver" | "cancel", body: Record<string, unknown> = {}) =>
    (await api.post<SellerOrder>(`/api/v1/store/seller/orders/${id}/${action}/`, body)).data,
  earnings: () => get<Earnings>("/api/v1/store/seller/earnings/"),
  storefront: (slug: string, page = 1) => get<Storefront>(`/api/v1/store/sellers/${slug}/`, { page }),

  // Admin
  reviewSummary: () =>
    get<{
      queues: { key: string; label: string; count: number | null }[];
      sellers: { total: number; new: number; suspended: number };
    }>("/api/v1/store/admin/review/summary/"),
  reviewQueue: (queue: string, page = 1) => get<Paginated<ReviewRow>>("/api/v1/store/admin/review/", { queue, page }),
  reviewDetail: (id: number | string) => get<ReviewDetail>(`/api/v1/store/admin/review/${id}/`),
  decide: async (
    id: number,
    input: {
      decision: "APPROVE" | "CHANGES_REQUIRED" | "REJECT";
      reason?: string;
      requested_documents?: string[];
      verification_code?: boolean;
      relink_catalogue_id?: number | null;
    }
  ) => (await api.post<{ detail: string }>(`/api/v1/store/admin/review/${id}/decision/`, input)).data,
  decideCorrection: async (id: number, input: { decision: "APPROVE" | "REJECT"; reason?: string }) =>
    (await api.post<{ detail: string }>(`/api/v1/store/admin/review/${id}/correction/`, input)).data,
  adminSellers: (params: { search?: string; status?: string; page?: number }) =>
    get<Paginated<AdminSeller>>("/api/v1/store/admin/sellers/", params),
  updateSeller: async (
    id: number,
    input: { trust_level?: TrustLevel; status?: "ACTIVE" | "SUSPENDED"; reason?: string }
  ) => (await api.patch<Seller>(`/api/v1/store/admin/sellers/${id}/`, input)).data,
  adminCatalogueSearch: (q: string) =>
    get<{ results: CatalogueInfo[] }>("/api/v1/store/admin/catalogue/search/", { q }).then((d) => d.results),
};

export const SELLER_KEYS = {
  reference: ["seller", "reference"] as const,
  me: ["seller", "me"] as const,
  dashboard: ["seller", "dashboard"] as const,
  listings: (tab: string, search = "", type = "") => ["seller", "listings", tab, search, type] as const,
  listing: (id: number | string) => ["seller", "listing", String(id)] as const,
  verification: ["seller", "verification"] as const,
  pickups: ["seller", "pickups"] as const,
  bulkJobs: ["seller", "bulk"] as const,
  bulkJob: (id: number | string) => ["seller", "bulk", String(id)] as const,
  orders: (tab: string) => ["seller", "orders", tab] as const,
  order: (id: number | string) => ["seller", "order", String(id)] as const,
  earnings: ["seller", "earnings"] as const,
  storefront: (slug: string) => ["seller", "storefront", slug] as const,
  reviewSummary: ["admin", "review", "summary"] as const,
  reviewQueue: (q: string) => ["admin", "review", q] as const,
  reviewDetail: (id: number | string) => ["admin", "review", "detail", String(id)] as const,
  adminSellers: (search: string) => ["admin", "sellers", search] as const,
};
