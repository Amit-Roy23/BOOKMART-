import { api } from "@/api/clients";
import { Button } from "@/components/ui/Button";
import Header from "@/components/ui/Header";
import { Input } from "@/components/ui/Input";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "expo-router";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const { width } = Dimensions.get("window");

const LISTING_CATEGORIES = [
  {
    id: "scam",
    title: "Scam / Fraud",
    subtitle: "Deceptive or fraudulent activity",
    icon: "alert-outline",
    color: COLORS.yellow,
    bg: COLORS.yellowlight,
  },
  {
    id: "fake",
    title: "Fake Listing",
    subtitle: "Listing doesn't exist or is misrepresented",
    icon: "alert-circle-outline",
    color: COLORS.blue,
    bg: COLORS.blueLight,
  },
  {
    id: "inappropriate",
    title: "Inappropriate",
    subtitle: "Offensive or harmful content",
    icon: "ban-outline",
    color: COLORS.red,
    bg: COLORS.redLight,
  },
  {
    id: "spam",
    title: "Spam",
    subtitle: "Unsolicited or repetitive content",
    icon: "chatbubble-ellipses-outline",
    color: COLORS.purple,
    bg: COLORS.purplelight,
  },
  {
    id: "wrong-category",
    title: "Wrong Category",
    subtitle: "Listed in the incorrect category",
    icon: "layers-outline",
    color: COLORS.green,
    bg: COLORS.greenlight,
  },
  {
    id: "others",
    title: "Others",
    subtitle: "Other issues",
    icon: "ellipsis-horizontal-outline",
    color: COLORS.grayHeavvy,
    bg: COLORS.grayLight,
  },
];

const USER_REASONS = [
  {
    id: "harassment",
    title: "Harassment",
    subtitle: "Threats or unwanted contact",
    icon: "shield-outline",
    color: COLORS.red,
    bg: COLORS.redLight,
  },
  {
    id: "fake_account",
    title: "Fake Account",
    subtitle: "Impersonation or false identity",
    icon: "person-remove-outline",
    color: COLORS.blue,
    bg: COLORS.blueLight,
  },
  {
    id: "spam_user",
    title: "Spam Activity",
    subtitle: "Posting excessive messages",
    icon: "chatbubble-ellipses-outline",
    color: COLORS.purple,
    bg: COLORS.purplelight,
  },
  {
    id: "abuse",
    title: "Abuse",
    subtitle: "Inappropriate profile or posts",
    icon: "alert-circle-outline",
    color: COLORS.yellow,
    bg: COLORS.yellowlight,
  },
];

// Reason codes accepted by POST /reports/ for each option above.
const LISTING_REASON_CODES: Record<string, string> = {
  scam: "SCAM",
  fake: "FAKE_LISTING",
  inappropriate: "INAPPROPRIATE",
  spam: "SPAM",
  "wrong-category": "WRONG_CATEGORY",
  others: "OTHER",
};

const USER_REASON_CODES: Record<string, string> = {
  harassment: "HARASSMENT",
  fake_account: "FAKE_ACCOUNT",
  spam_user: "SPAM_ACTIVITY",
  abuse: "ABUSE",
};

const REASON_OPTIONS = [
  "Information is inaccurate",
  "Images are misleading",
  "Price is suspiciously low",
  "Seller requested payment outside app",
  "Other",
];

const coverOf = (listing: any): string | undefined => {
  const images: any[] = listing?.listing_images ?? [];
  const front = images.find((img) => String(img.label || "").toUpperCase() === "FRONT_COVER");
  return front?.image_url || images[0]?.image_url || listing?.book?.cover_url || undefined;
};
const authorsOf = (listing: any): string =>
  (listing?.book?.authors ?? [])
    .map((a: any) => (typeof a === "string" ? a : a?.name))
    .filter(Boolean)
    .join(", ");
const initialsOf = (name?: string) =>
  (name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
const joinedOf = (iso?: string) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `Joined ${d.toLocaleString("en-IN", { month: "short", year: "numeric" })}`;
};

export default function ReportScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();

  // What is being reported. From a book page: the listing (and its seller can be reported
  // too). From a seller's profile: the user.
  const listingId: string | undefined = route.params?.listingId ? String(route.params.listingId) : undefined;

  // Same query keys as the book page / seller profile, so their data shows instantly from cache.
  const listingQuery = useQuery({
    queryKey: ["listing", listingId],
    queryFn: async () => (await api.get(`/api/v1/marketplace/listings/${listingId}/`)).data,
    enabled: !!listingId,
  });
  const listing = listingQuery.data;

  const reportedUserId: string | undefined = route.params?.userId
    ? String(route.params.userId)
    : listing?.seller?.id != null
      ? String(listing.seller.id)
      : undefined;

  const userQuery = useQuery({
    queryKey: ["public-profile", reportedUserId],
    queryFn: async () => (await api.get(`/api/v1/core/profile/user/${reportedUserId}/`)).data,
    enabled: !!reportedUserId,
  });
  const person = userQuery.data;

  const { data: me } = useQuery({
    queryKey: ["userProfile"],
    queryFn: async () => (await api.get("/api/v1/core/profile/me/")).data,
  });
  const myId = me?.user_id != null ? String(me.user_id) : undefined;

  const hasListing = !!listingId;
  const hasUser = !!reportedUserId;
  const showTabs = hasListing && hasUser;

  const requestedTab: "Listing" | "User" = route.params?.initialTab === "User" ? "User" : "Listing";
  const initialTab: "Listing" | "User" =
    requestedTab === "Listing"
      ? hasListing || !route.params?.userId
        ? "Listing"
        : "User"
      : hasUser
        ? "User"
        : "Listing";
  const [activeTab, setActiveTab] = useState<"Listing" | "User">(initialTab);

  // Listing Flow State
  const [listingStep, setListingStep] = useState(1);
  const [listingCategory, setListingCategory] = useState<string | null>(null);
  const [listingReason, setListingReason] = useState<string | null>(null);
  const [listingDetails, setListingDetails] = useState("");

  // User Flow State
  const [userStep, setUserStep] = useState(1);
  const [userReason, setUserReason] = useState<string | null>(null);
  const [userDetails, setUserDetails] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);

  const tabWidth = (width - SPACING.lg * 2 - 8) / 2;

  const translateX = useSharedValue(initialTab === "User" ? tabWidth : 0);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: translateX.value,
      },
    ],
  }));

  // You can't report your own book or yourself (the server refuses it too).
  const isOwnTarget =
    !!myId &&
    (activeTab === "Listing"
      ? listing?.seller?.id != null && String(listing.seller.id) === myId
      : reportedUserId === myId);
  const targetQuery = activeTab === "Listing" ? listingQuery : userQuery;
  const hasTarget = activeTab === "Listing" ? hasListing : hasUser;
  const targetReady = hasTarget && !!targetQuery.data && !isOwnTarget;

  const handleSubmit = async () => {
    const isListing = activeTab === "Listing";
    const targetId = isListing ? listingId : reportedUserId;
    if (!targetId) {
      Alert.alert(
        "Choose what to report",
        isListing
          ? "Open the book's page and tap “Report this listing”."
          : "Open the seller's profile, tap ⋮ and choose “Report User”."
      );
      return;
    }

    const reason = isListing ? LISTING_REASON_CODES[listingCategory ?? ""] : USER_REASON_CODES[userReason ?? ""];
    const subReason = isListing && listingReason ? `${listingReason}. ` : "";
    const details = `${subReason}${isListing ? listingDetails : userDetails}`.trim();

    setIsSubmitting(true);
    try {
      await api.post("/api/v1/reports/", {
        report_type: isListing ? "LISTING" : "USER",
        reason,
        details,
        ...(isListing ? { reported_listing: Number(targetId) } : { reported_user: Number(targetId) }),
      });
      Alert.alert("Report Submitted", "Thanks. Our team will review it.");
      navigation.goBack();
    } catch (error: any) {
      const data = error?.response?.data;
      const message =
        data?.detail ||
        (data && typeof data === "object" ? Object.values(data).flat().join("\n") : null) ||
        "Could not submit the report. Please try again.";
      Alert.alert("Report Failed", String(message));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNext = () => {
    if (!targetReady) return;
    if (activeTab === "Listing") {
      if (listingStep === 1 && !listingCategory) {
        Alert.alert("Please select a category.");
        return;
      }
      if (listingStep === 2 && !listingReason) {
        Alert.alert("Please select a reason.");
        return;
      }
      if (listingStep < 3) {
        setListingStep((prev) => prev + 1);
      } else {
        handleSubmit();
      }
    } else {
      if (userStep === 1 && !userReason) {
        Alert.alert("Please select a reason.");
        return;
      }
      if (userStep < 2) {
        setUserStep((prev) => prev + 1);
      } else {
        handleSubmit();
      }
    }
  };

  const handleBack = () => {
    if (activeTab === "Listing") {
      if (listingStep > 1) {
        setListingStep((prev) => prev - 1);
      } else {
        navigation.goBack();
      }
    } else {
      if (userStep > 1) {
        setUserStep((prev) => prev - 1);
      } else {
        navigation.goBack();
      }
    }
  };

  const renderTabs = () => (
    <View style={styles.tabContainer}>
      <Animated.View style={[styles.tabIndicator, indicatorStyle, { width: tabWidth }]} />

      <TouchableOpacity
        style={styles.tabButton}
        onPress={() => {
          setActiveTab("Listing");
          setListingStep(1);
          translateX.value = withTiming(0);
        }}
      >
        <Ionicons name="home-outline" size={18} color={activeTab === "Listing" ? COLORS.white : COLORS.textMuted} />

        <Text style={[styles.tabText, activeTab === "Listing" && styles.activeTabText]}>Listing</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.tabButton}
        onPress={() => {
          setActiveTab("User");
          setUserStep(1);
          translateX.value = withTiming(tabWidth);
        }}
      >
        <Ionicons name="person-outline" size={18} color={activeTab === "User" ? COLORS.white : COLORS.textMuted} />

        <Text style={[styles.tabText, activeTab === "User" && styles.activeTabText]}>User</Text>
      </TouchableOpacity>
    </View>
  );

  const renderWarning = () => (
    <View style={styles.warningContainer}>
      <Ionicons name="warning-outline" size={20} color={COLORS.yellow} />
      <Text style={styles.warningText}>
        <Text style={styles.warningBold}>False reports</Text> violate our Community Guidelines and may result in account
        suspension. Only report genuine violations.
      </Text>
    </View>
  );

  const renderItemCard = () => {
    if (!hasTarget) {
      return (
        <View style={[styles.itemCard, styles.noticeCard]}>
          <Ionicons name="flag-outline" size={22} color={COLORS.textMuted} />
          <View style={styles.itemInfo}>
            <Text style={styles.itemTitle}>Nothing selected to report</Text>
            <Text style={styles.noticeText}>
              To report a book, open it and tap “Report this listing”. To report a person, open their profile, tap ⋮ and
              choose “Report User”.
            </Text>
          </View>
        </View>
      );
    }

    if (targetQuery.isLoading) {
      return (
        <View style={[styles.itemCard, styles.noticeCard]}>
          <ActivityIndicator color={COLORS.primary} />
          <Text style={styles.noticeText}>Loading {activeTab === "Listing" ? "the book" : "the profile"}…</Text>
        </View>
      );
    }

    if (!targetQuery.data) {
      return (
        <View style={[styles.itemCard, styles.noticeCard]}>
          <Ionicons name="cloud-offline-outline" size={22} color={COLORS.textMuted} />
          <View style={styles.itemInfo}>
            <Text style={styles.itemTitle}>Couldn't load this {activeTab === "Listing" ? "book" : "profile"}</Text>
            <Text style={styles.noticeText}>It may have been removed, or you're offline.</Text>
          </View>
          <TouchableOpacity style={styles.changeBtn} onPress={() => targetQuery.refetch()}>
            <Ionicons name="refresh-outline" size={14} color={COLORS.textMuted} />
            <Text style={styles.changeBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }

    let card: React.ReactNode;
    if (activeTab === "Listing") {
      const cover = coverOf(listing);
      const authors = authorsOf(listing);
      const price = parseFloat(listing?.price);
      card = (
        <View style={styles.itemCard}>
          {cover ? (
            <Image source={{ uri: cover }} style={styles.itemImage} contentFit="cover" />
          ) : (
            <View style={[styles.itemImage, styles.placeholder]}>
              <Ionicons name="book-outline" size={24} color={COLORS.primary} />
            </View>
          )}
          <View style={styles.itemInfo}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {listing?.book?.title || "Untitled book"}
            </Text>
            {authors ? (
              <Text style={styles.itemSubtitle} numberOfLines={1}>
                by {authors}
              </Text>
            ) : null}
            <Text style={styles.itemSubtitle} numberOfLines={1}>
              Listed by {listing?.seller?.full_name || "a seller"}
              {Number.isFinite(price) ? ` · ₹${Math.round(price)}` : ""}
            </Text>
            <View style={styles.badgeContainer}>
              <Text style={styles.badgeText}>Listing #{listing?.id}</Text>
            </View>
          </View>
        </View>
      );
    } else {
      const avatar =
        person?.image ||
        (listing?.seller?.id != null && String(listing.seller.id) === reportedUserId
          ? listing.seller.profile_image
          : undefined);
      const details = [person?.city_location, person?.college?.name, joinedOf(person?.joined)].filter(Boolean);
      card = (
        <View style={styles.itemCard}>
          {avatar ? (
            <Image source={{ uri: avatar }} style={[styles.itemImage, { borderRadius: 30 }]} contentFit="cover" />
          ) : (
            <View style={[styles.itemImage, styles.placeholder, { borderRadius: 30 }]}>
              <Text style={styles.initials}>{initialsOf(person?.full_name)}</Text>
            </View>
          )}
          <View style={styles.itemInfo}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {person?.full_name || "Bookmart user"}
            </Text>
            {details.length ? (
              <Text style={styles.itemSubtitle} numberOfLines={2}>
                {details.join(" · ")}
              </Text>
            ) : null}
            {hasListing ? (
              <View style={styles.badgeContainer}>
                <Text style={styles.badgeText}>Seller of this book</Text>
              </View>
            ) : null}
          </View>
        </View>
      );
    }

    return (
      <>
        {card}
        {isOwnTarget ? (
          <View style={styles.ownNotice}>
            <Ionicons name="information-circle-outline" size={18} color={COLORS.primary} />
            <Text style={styles.ownNoticeText}>
              {activeTab === "Listing"
                ? "This is your own listing, so you can't report it."
                : "You can't report yourself."}
            </Text>
          </View>
        ) : null}
      </>
    );
  };

  const renderStepper = () => {
    const totalSteps = activeTab === "Listing" ? 3 : 2;
    const currentStep = activeTab === "Listing" ? listingStep : userStep;
    const stepLabelsListing = ["CATEGORY", "REASON", "DETAILS"];
    const stepLabelsUser = ["REASON", "DETAILS"];
    const labels = activeTab === "Listing" ? stepLabelsListing : stepLabelsUser;

    return (
      <View style={styles.stepperContainer}>
        {labels.map((label, index) => {
          const stepNum = index + 1;
          const isActive = stepNum === currentStep;
          const isCompleted = stepNum < currentStep;

          return (
            <View key={label} style={styles.stepWrapper}>
              <View style={styles.stepIndicator}>
                <View
                  style={[
                    styles.stepCircle,
                    isActive && styles.stepCircleActive,
                    isCompleted && styles.stepCircleCompleted,
                  ]}
                >
                  <Text style={[styles.stepNumber, (isActive || isCompleted) && styles.stepNumberActive]}>
                    {stepNum}
                  </Text>
                </View>
                <Text style={[styles.stepLabel, isActive && styles.stepLabelActive]}>{label}</Text>
              </View>
              {index < labels.length - 1 && <View style={[styles.stepLine, isCompleted && styles.stepLineCompleted]} />}
            </View>
          );
        })}
      </View>
    );
  };

  const renderListingStep1 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.stepHeader}>1 — SELECT CATEGORY</Text>
      <View style={styles.gridContainer}>
        {LISTING_CATEGORIES.map((cat) => (
          <TouchableOpacity
            key={cat.id}
            style={[styles.gridCard, listingCategory === cat.id && styles.gridCardSelected]}
            onPress={() => setListingCategory(cat.id)}
            activeOpacity={0.7}
          >
            <View style={[styles.iconWrapper, { backgroundColor: cat.bg }]}>
              <Ionicons name={cat.icon as any} size={24} color={cat.color} />
            </View>
            <Text style={styles.gridCardTitle}>{cat.title}</Text>
            <Text style={styles.gridCardSubtitle}>{cat.subtitle}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const renderListingStep2 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.stepHeader}>2 — SELECT REASON</Text>
      <View style={styles.radioGroup}>
        {REASON_OPTIONS.map((reason) => (
          <TouchableOpacity
            key={reason}
            style={styles.radioOption}
            onPress={() => setListingReason(reason)}
            activeOpacity={0.7}
          >
            <View style={[styles.radioCircle, listingReason === reason && styles.radioCircleSelected]}>
              {listingReason === reason && <View style={styles.radioInnerCircle} />}
            </View>
            <Text style={styles.radioText}>{reason}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const renderDetailsStep = (tab: "Listing" | "User") => (
    <View style={styles.stepContent}>
      <Text style={styles.stepHeader}>{tab === "Listing" ? "3" : "2"} — PROVIDE DETAILS</Text>
      <Input
        placeholder="Please describe the issue in detail..."
        multiline
        numberOfLines={6}
        value={tab === "Listing" ? listingDetails : userDetails}
        onChangeText={tab === "Listing" ? setListingDetails : setUserDetails}
        containerStyle={{ marginTop: SPACING.md }}
        style={{ height: 120, textAlignVertical: "top", paddingTop: SPACING.sm }}
      />
    </View>
  );

  const renderUserStep1 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.stepHeader}>1 — SELECT REASON</Text>
      <View style={styles.gridContainer}>
        {USER_REASONS.map((reason) => (
          <TouchableOpacity
            key={reason.id}
            style={[styles.gridCard, userReason === reason.id && styles.gridCardSelected]}
            onPress={() => setUserReason(reason.id)}
            activeOpacity={0.7}
          >
            <View style={[styles.iconWrapper, { backgroundColor: reason.bg }]}>
              <Ionicons name={reason.icon as any} size={24} color={reason.color} />
            </View>
            <Text style={styles.gridCardTitle}>{reason.title}</Text>
            <Text style={styles.gridCardSubtitle}>{reason.subtitle}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />
      <Header title="Report" backButton />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {renderWarning()}
          {showTabs && renderTabs()}
          {renderItemCard()}
          {targetReady && renderStepper()}

          {targetReady && activeTab === "Listing" && (
            <>
              {listingStep === 1 && renderListingStep1()}
              {listingStep === 2 && renderListingStep2()}
              {listingStep === 3 && renderDetailsStep("Listing")}
            </>
          )}

          {targetReady && activeTab === "User" && (
            <>
              {userStep === 1 && renderUserStep1()}
              {userStep === 2 && renderDetailsStep("User")}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {targetReady && (
        <View style={[styles.bottomContainer, { bottom: insets.bottom > 0 ? insets.bottom + 8 : rem(1.0) }]}>
          {(activeTab === "Listing" ? listingStep : userStep) === (activeTab === "Listing" ? 3 : 2) ? (
            <Button
              title="Submit Report"
              onPress={handleNext}
              loading={isSubmitting}
              style={{ backgroundColor: COLORS.red }}
            />
          ) : (
            <Button title="Next" onPress={handleNext} />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 120,
  },
  warningContainer: {
    flexDirection: "row",
    backgroundColor: COLORS.yellowlight, // Light amber background
    padding: SPACING.md,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.yellow,
    marginTop: SPACING.md,
    alignItems: "flex-start",
  },
  warningText: {
    flex: 1,
    marginLeft: SPACING.sm,
    fontSize: rem(0.6875),
    fontFamily: FONTS.manrope.medium,
    color: "#92400E", // Dark amber text
    lineHeight: 18,
  },
  warningBold: {
    fontFamily: FONTS.manrope.bold,
  },
  tabContainer: {
    flexDirection: "row",
    backgroundColor: COLORS.grayHeavvy,
    borderRadius: 14,
    padding: 4,
    marginTop: SPACING.lg,
    position: "relative",
    overflow: "hidden",
  },
  tabIndicator: {
    position: "absolute",
    top: 4,
    left: 4,
    bottom: 4,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },
  tabButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6,
  },
  activeTab: {
    backgroundColor: COLORS.primary,
  },
  tabText: {
    fontSize: rem(0.8125),
    fontFamily: FONTS.manrope.bold,
    color: COLORS.textMuted,
  },
  activeTabText: {
    color: COLORS.white,
  },
  itemCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    padding: SPACING.md,
    borderRadius: 16,
    marginTop: SPACING.lg,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  itemImage: {
    width: 60,
    height: 60,
    borderRadius: 8,
    marginRight: SPACING.md,
  },
  itemInfo: {
    flex: 1,
    justifyContent: "center",
  },
  itemTitle: {
    fontSize: rem(0.875),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.black,
    marginBottom: 2,
  },
  itemSubtitle: {
    fontSize: rem(0.6875),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
    marginBottom: 4,
  },
  badgeContainer: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.secondary,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  badgeText: {
    fontSize: rem(0.625),
    fontFamily: FONTS.manrope.bold,
    color: COLORS.primary,
  },
  noticeCard: {
    gap: SPACING.md,
  },
  noticeText: {
    fontSize: rem(0.72),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  placeholder: {
    backgroundColor: COLORS.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  initials: {
    fontSize: rem(1.1),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.primary,
  },
  ownNotice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: 12,
    backgroundColor: COLORS.secondary,
  },
  ownNoticeText: {
    flex: 1,
    fontSize: rem(0.75),
    fontFamily: FONTS.manrope.semibold,
    color: COLORS.primary,
  },
  changeBtn: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.grayHeavvy,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 4,
  },
  changeBtnText: {
    fontSize: rem(0.6875),
    fontFamily: FONTS.manrope.bold,
    color: COLORS.textMuted,
  },
  stepperContainer: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "flex-start",
    marginTop: SPACING.xl,
    marginBottom: SPACING.lg,
  },
  stepWrapper: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  stepIndicator: {
    alignItems: "center",
    width: 60,
  },
  stepCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.grayLight,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  stepCircleActive: {
    backgroundColor: COLORS.primary,
  },
  stepCircleCompleted: {
    backgroundColor: COLORS.primary,
  },
  stepNumber: {
    fontSize: rem(0.75),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.textMuted,
  },
  stepNumberActive: {
    color: COLORS.white,
  },
  stepLabel: {
    fontSize: rem(0.5625),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.textMuted,
    textAlign: "center",
    letterSpacing: 0.5,
  },
  stepLabelActive: {
    color: COLORS.primary,
  },
  stepLine: {
    width: 50,
    height: 2,
    backgroundColor: COLORS.grayLight,
    marginTop: 15, // Align with center of circles
    marginHorizontal: 4,
  },
  stepLineCompleted: {
    backgroundColor: COLORS.primary,
  },
  stepContent: {
    marginTop: SPACING.md,
  },
  stepHeader: {
    fontSize: rem(0.75),
    fontFamily: FONTS.montserrat.bold,
    color: "#6B7280", // grayish blue text
    marginBottom: SPACING.md,
    letterSpacing: 0.5,
  },
  gridContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    justifyContent: "space-between",
  },
  gridCard: {
    width: (width - SPACING.lg * 2 - SPACING.sm) / 2, // 2 items per row
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: SPACING.md,
    marginBottom: SPACING.sm,
    borderWidth: 1,
    borderColor: "transparent",
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
  },
  gridCardSelected: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.secondary,
  },
  iconWrapper: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.md,
  },
  gridCardTitle: {
    fontSize: rem(0.8125),
    fontFamily: FONTS.montserrat.bold,
    color: COLORS.black,
    marginBottom: 4,
  },
  gridCardSubtitle: {
    fontSize: rem(0.6875),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.textMuted,
  },
  radioGroup: {
    gap: SPACING.sm,
  },
  radioOption: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    padding: SPACING.md,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.grayLight,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.textMuted,
    alignItems: "center",
    justifyContent: "center",
    marginRight: SPACING.md,
  },
  radioCircleSelected: {
    borderColor: COLORS.primary,
  },
  radioInnerCircle: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.primary,
  },
  radioText: {
    fontSize: rem(0.8125),
    fontFamily: FONTS.manrope.medium,
    color: COLORS.text,
  },
  bottomContainer: {
    position: "absolute",
    left: rem(1.0),
    right: rem(1.0),
    backgroundColor: COLORS.white,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: 24,
    elevation: 8,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.04)",
  },
});
