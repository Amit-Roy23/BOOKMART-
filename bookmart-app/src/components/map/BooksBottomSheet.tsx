import CleanBottomSheet from "@/components/ui/CleanBottomSheet";
import { COLORS } from "@/constants/colors";
import { SPACING } from "@/constants/spacings";
interface NearestBook {
  id: string;
  title: string;
  price: number;
  imageUri: string;
  latitude?: number;
  longitude?: number;
  genre?: string;
  discount?: string;
  condition?: string;
}
import React, { useCallback, useEffect, useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import { FONTS } from "@/constants/fonts";
import { rem } from "@/utils/responsive";
import { FlatList, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import BookMapCard from "./BookMapCard";

interface BooksBottomSheetProps {
  books: NearestBook[];
  selectedBookId: string | null;
  onBookPress: (book: NearestBook) => void;
  userLocation: { latitude: number; longitude: number } | null;
  visible: boolean;
  onClose: () => void;
  /** Message above the list: loading, nothing found, or "showing books further away". */
  notice?: string | null;
}

const BooksBottomSheet: React.FC<BooksBottomSheetProps> = ({
  books,
  selectedBookId,
  onBookPress,
  userLocation,
  visible,
  onClose,
  notice,
}) => {
  const insets = useSafeAreaInsets();
  const flatListRef = useRef<FlatList<NearestBook>>(null);

  // Sync flatlist with marker selection
  useEffect(() => {
    if (selectedBookId) {
      const index = books.findIndex((b) => b.id === selectedBookId);
      if (index !== -1 && flatListRef.current) {
        flatListRef.current.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      }
    }
  }, [selectedBookId, books]);

  const renderItem = useCallback(
    ({ item }: { item: NearestBook }) => (
      <BookMapCard
        book={item}
        userLocation={userLocation}
        onPress={onBookPress}
        isSelected={selectedBookId === item.id}
      />
    ),
    [onBookPress, selectedBookId, userLocation]
  );

  return (
    <CleanBottomSheet
      visible={visible}
      onClose={onClose}
      backgroundColor={COLORS.white}
      borderRadius={24}
      showCross={true}
    >
      <FlatList
        ref={flatListRef}
        data={books}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + SPACING.xl }]}
        renderItem={renderItem}
        ListHeaderComponent={
          notice ? (
            <View style={styles.notice}>
              <Ionicons
                name={books.length ? "information-circle-outline" : "book-outline"}
                size={18}
                color={COLORS.primary}
              />
              <Text style={styles.noticeText}>{notice}</Text>
            </View>
          ) : undefined
        }
        initialNumToRender={5}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews={Platform.OS === "android"}
        onScrollToIndexFailed={(info) => {
          const wait = new Promise((resolve) => setTimeout(resolve, 50));
          wait.then(() => {
            flatListRef.current?.scrollToIndex({
              index: info.index,
              animated: true,
              viewPosition: 0.5,
            });
          });
        }}
      />
    </CleanBottomSheet>
  );
};

export default React.memo(BooksBottomSheet);

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
  },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#E6F4F4",
    borderRadius: 12,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    marginBottom: SPACING.md,
  },
  noticeText: {
    flex: 1,
    fontFamily: FONTS.manrope.medium,
    fontSize: rem(0.8),
    color: COLORS.text,
    lineHeight: rem(1.15),
  },
});
