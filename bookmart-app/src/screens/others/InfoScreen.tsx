import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { infoApi, type InfoSlug } from "@/api/info";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { apiErrorMessage } from "@/utils/format";
import { rem } from "@/utils/responsive";

const FALLBACK_TITLE: Record<InfoSlug, string> = {
  privacy: "Privacy policy",
  terms: "Terms & conditions",
  "delete-account": "Delete account",
  about: "About Bookmart",
  help: "Help & support",
  faqs: "FAQs",
};

/** About, Help, FAQs, Privacy policy and Terms — the same text as the website. */
export default function InfoScreen({ slug }: { slug: InfoSlug }) {
  const q = useQuery({ queryKey: ["info", slug], queryFn: () => infoApi.get(slug), staleTime: 60 * 60 * 1000 });
  const [open, setOpen] = useState<string | null>(null);
  const doc = q.data;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <Header title={doc?.title ?? FALLBACK_TITLE[slug]} backButton />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError || !doc ? (
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.intro}>{doc.intro}</Text>
          {["privacy", "terms", "delete-account"].includes(doc.slug) && (
            <Text style={styles.updated}>Last updated: {doc.updated}</Text>
          )}
          {doc.kind === "faq" ? (
            <View style={styles.card}>
              {doc.sections.map((s, i) => {
                const expanded = open === s.title;
                return (
                  <TouchableOpacity
                    key={s.title}
                    activeOpacity={0.8}
                    onPress={() => setOpen(expanded ? null : s.title)}
                    style={[styles.faq, i > 0 && styles.divider]}
                  >
                    <View style={styles.faqHead}>
                      <Text style={styles.faqQ}>{s.title}</Text>
                      <Ionicons name={expanded ? "remove" : "add"} size={20} color={COLORS.primary} />
                    </View>
                    {expanded &&
                      s.body.map((p) => (
                        <Text key={p} style={styles.p}>
                          {p}
                        </Text>
                      ))}
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            doc.sections.map((s) => (
              <View key={s.title} style={styles.card}>
                <Text style={styles.h2}>{s.title}</Text>
                {s.body.map((p) =>
                  p.startsWith("• ") ? (
                    <View key={p} style={styles.bullet}>
                      <Text style={styles.p}>•</Text>
                      <Text style={[styles.p, { flex: 1 }]}>{p.slice(2)}</Text>
                    </View>
                  ) : (
                    <Text key={p} style={styles.p}>
                      {p}
                    </Text>
                  )
                )}
              </View>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, gap: SPACING.md, paddingBottom: SPACING.xl },
  intro: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.88), color: COLORS.textMuted, lineHeight: rem(1.35) },
  updated: { fontFamily: FONTS.manrope.medium, fontSize: rem(0.75), color: COLORS.textMuted },
  card: { backgroundColor: COLORS.white, borderRadius: 16, padding: SPACING.md, gap: 8 },
  h2: { fontFamily: FONTS.montserrat.bold, fontSize: rem(0.95), color: COLORS.black },
  p: { fontFamily: FONTS.manrope.regular, fontSize: rem(0.85), color: COLORS.text, lineHeight: rem(1.35) },
  bullet: { flexDirection: "row", gap: 6 },
  faq: { paddingVertical: 10, gap: 6 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.grayLight },
  faqHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  faqQ: { flex: 1, fontFamily: FONTS.montserrat.semibold, fontSize: rem(0.88), color: COLORS.black },
});
