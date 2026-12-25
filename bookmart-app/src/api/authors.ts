/** Author as the app uses it, built from GET /api/v1/book/authors/ (list or detail). */
export interface Author {
  id: string;
  name: string;
  imageUri: string;
  /** Main role, e.g. "Novelist". */
  designation: string;
  /** Every role, so an author who is a novelist and a poet shows under both tabs. */
  designations: string[];
  bio: string;
  shortBio: string;
  /** Real average of reviews on the author's books; null until someone reviews one. */
  rating: number | null;
  reviewCount: number;
  booksForSale: number | null;
  /** "wikipedia" | "openlibrary" | null: shown as a credit under the bio. */
  source: string | null;
  sourceUrl: string | null;
}

export function mapAuthor(raw: any): Author {
  const rating = raw?.rating === null || raw?.rating === undefined ? null : Number(raw.rating);
  return {
    id: String(raw.id),
    name: raw.name ?? "",
    imageUri: raw.image_url || "",
    designation: raw.designation || "Author",
    designations:
      Array.isArray(raw.designations) && raw.designations.length ? raw.designations : [raw.designation || "Author"],
    bio: raw.bio || "",
    shortBio: raw.short_bio || raw.bio || "",
    rating: rating !== null && Number.isFinite(rating) && rating > 0 ? rating : null,
    reviewCount: Number(raw.review_count) || 0,
    booksForSale: typeof raw.books_for_sale === "number" ? raw.books_for_sale : null,
    source: raw.source ?? null,
    sourceUrl: raw.source_url ?? null,
  };
}

export const authorInitials = (name: string) => {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "A";
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
};

const PLURALS: Record<string, string> = {
  Novelist: "Novelists",
  Poet: "Poets",
  Playwright: "Playwrights",
  Journalist: "Journalists",
  Essayist: "Essayists",
  Scholar: "Scholars",
  Writer: "Writers",
  Author: "Authors",
};
/** Tab label for a role: "Poet" → "Poets". */
export const rolePlural = (role: string) => PLURALS[role] ?? `${role}s`;
