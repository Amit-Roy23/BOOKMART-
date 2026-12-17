import { router } from "expo-router";
import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { ListingType } from "@/api/seller";
import { Footer, Note, OptionCard, PrimaryButton, Section, s } from "@/components/seller/SellerUI";
import Header from "@/components/ui/Header";
import { SPACING } from "@/constants/spacings";

type Method = "INDIVIDUAL" | "BULK";

/** Add books: choose one-by-one or spreadsheet, then new or pre-owned (spec §01). */
export default function AddBookScreen() {
  const [method, setMethod] = useState<Method | null>(null);
  const [type, setType] = useState<ListingType | null>(null);

  const go = () => {
    if (!method || !type) return;
    if (method === "INDIVIDUAL") router.push({ pathname: "/(seller)/ListingForm", params: { type } });
    else router.push({ pathname: "/(seller)/BulkUpload", params: { type } });
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Add books" backButton />
      <ScrollView contentContainerStyle={s.content}>
        <Section title="How do you want to add books?" icon="layers-outline">
          <View style={{ gap: SPACING.sm }}>
            <OptionCard
              icon="book-outline"
              title="Individual book"
              subtitle="Add one book at a time with guided steps: scan the ISBN, add photos, set price and stock."
              selected={method === "INDIVIDUAL"}
              onPress={() => setMethod("INDIVIDUAL")}
            />
            <OptionCard
              icon="grid-outline"
              title="Bulk books"
              subtitle="Upload many books with the Excel / CSV template. Fix errors row by row and submit the valid ones."
              badge="Up to 500"
              selected={method === "BULK"}
              onPress={() => setMethod("BULK")}
            />
          </View>
        </Section>

        {method && (
          <Section title="What are you selling?" icon="pricetag-outline">
            <View style={{ gap: SPACING.sm }}>
              <OptionCard
                icon="sparkles-outline"
                title="New book"
                subtitle="Unused copies in original condition. Priced against the printed MRP."
                selected={type === "NEW"}
                onPress={() => setType("NEW")}
              />
              <OptionCard
                icon="repeat-outline"
                title="Used book"
                subtitle="Pre-owned copies. Choose a condition grade, mark defects and add photos of the actual copy."
                selected={type === "USED"}
                onPress={() => setType("USED")}
              />
            </View>
          </Section>
        )}

        {method && type && (
          <Note
            title={method === "BULK" ? "Before you upload" : "What you'll need"}
            text={
              method === "BULK"
                ? type === "USED"
                  ? "The used-books template, packed size and weight for each row, and a ZIP of photos with one folder per row (front, back, publication page, inside pages and any damage)."
                  : "The new-books template with ISBN, price, quantity and packed size. Photos are only needed for books not in the catalogue."
                : type === "USED"
                  ? "The book's ISBN (if it has one), photos of the actual copy, its condition and defects, your price and packed size."
                  : "The book's ISBN (if it has one), the printed MRP, your price, quantity and packed size."
            }
          />
        )}
        {!method && <Text style={[s.hint, { textAlign: "center" }]}>Choose an option to continue.</Text>}
      </ScrollView>
      <Footer>
        <PrimaryButton title="Continue" onPress={go} disabled={!method || !type} />
      </Footer>
    </SafeAreaView>
  );
}
