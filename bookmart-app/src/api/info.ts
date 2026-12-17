import { api } from "@/api/clients";

/** Privacy policy, terms and help pages served by bookmart-web (src/server/legal.ts). */
export type InfoSlug = "privacy" | "terms" | "delete-account" | "about" | "help" | "faqs";

export interface InfoDoc {
  slug: InfoSlug;
  title: string;
  intro: string;
  updated: string;
  kind: "doc" | "faq";
  sections: { title: string; body: string[] }[];
}

export const infoApi = {
  get: async (slug: InfoSlug) => (await api.get<InfoDoc>(`/api/v1/info/${slug}/`)).data,
};
