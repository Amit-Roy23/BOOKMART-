import { api } from "@/api/clients";
import { type Author, authorInitials, mapAuthor, rolePlural } from "@/api/authors";
import { AuthorCardSkeleton } from "@/components/skeleton/SkeletonLoader";
import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { SPACING } from "@/constants/spacings";
import { rem } from "@/utils/responsive";
import { Ionicons } from "@expo/vector-icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useNavigation } from "expo-router";
import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const PAGE_SIZE = 20;
const AVATAR = rem(3.5);

/** One row: round photo (or initials), bold name, two lines of bio. */
const AuthorRow = memo(function AuthorRow({ author, onPress }: { author: Author; onPress: (a: Author) => void }) {
  const [failed, setFailed] = useState(false);
  const subtitle =
    author.shortBio ||
    (author.booksForSale
      ? `${author.designation} · ${author.booksForSale} ${author.booksForSale === 1 ? "book" : "books"} for sale`
      : author.designation);
  return (
    <TouchableOpacity style={styles.row} activeOpacity={0.7} onPress={() => onPress(author)}>
      {author.imageUri && !failed ? (
        <Image
          source={{ uri: author.imageUri }}
          style={styles.avatar}
          contentFit="cover"
          contentPosition="top"
          cachePolicy="memory-disk"
          transition={200}
          onError={() => setFailed(true)}
        />
      ) : (
        <View style={[styles.avatar, styles.initialsAvatar]}>
          <Text style={styles.initialsText}>{authorInitials(author.name)}</Text>
        </View>
      )}
      <View style={styles.rowText}>
        <Text style={styles.name} numberOfLines={1}>
          {author.name}
        </Text>
        <Text style={styles.bio} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
    </TouchableOpacity>
  );
});

const AuthorListScreen = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const [role, setRole] = useState<string>("All");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");

  // Search on the server, 350 ms after typing stops
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  const { data, isLoading, isError, isRefetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } =
    useInfiniteQuery({
      queryKey: ["authors-list", role, search],
      initialPageParam: 1,
      queryFn: async ({ pageParam }) => {
        const response = await api.get("/api/v1/book/authors/", {
          params: {
            page: pageParam,
            page_size: PAGE_SIZE,
            ...(role !== "All" ? { designation: role } : {}),
            ...(search ? { search } : {}),
          },
        });
        return response.data;
      },
      getNextPageParam: (last: any, pages) => (last?.next ? pages.length + 1 : undefined),
    });

  const authors = useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages ?? [])
      .flatMap((p: any) => p?.results ?? [])
      .map(mapAuthor)
      .filter((a: Author) => (seen.has(a.id) ? false : (seen.add(a.id), true)));
  }, [data]);

  // Tabs: every role among authors with books for sale (kept stable while a tab is selected)
  const [roles, setRoles] = useState<string[]>([]);
  const serverRoles: string[] | undefined = data?.pages?.[0]?.designations;
  useEffect(() => {
    if (role === "All" && !search && serverRoles) setRoles(serverRoles.filter((r) => r !== "Author"));
  }, [serverRoles, role, search]);
  const tabs = useMemo(() => ["All", ...roles], [roles]);

  const openAuthor = useCallback((author: Author) => {
    router.push({ pathname: "/(screens)/AuthorDetails", params: { id: author.id } });
  }, []);

  const toggleSearch = useCallback(() => {
    setSearchOpen((open) => {
      if (open) {
        setSearchText("");
        setSearch("");
      }
      return !open;
    });
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: Author }) => <AuthorRow author={item} onPress={openAuthor} />,
    [openAuthor]
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12}>
          <Ionicons name="arrow-back" size={26} color={COLORS.primary} />
        </TouchableOpacity>
        <TouchableOpacity onPress={toggleSearch} hitSlop={12}>
          <Ionicons name={searchOpen ? "close" : "search-outline"} size={26} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {searchOpen ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
          <TextInput
            autoFocus
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search authors"
            placeholderTextColor={COLORS.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
            autoCorrect={false}
          />
        </Animated.View>
      ) : (
        <View style={styles.titleSection}>
          <Text style={styles.titlePrefix}>Check the</Text>
          <Text style={styles.titleMain}>Authors</Text>
        </View>
      )}

      {tabs.length > 1 && (
        <View style={styles.tabsContainer}>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={tabs}
            keyExtractor={(item) => item}
            contentContainerStyle={styles.tabsContent}
            renderItem={({ item }) => {
              const active = role === item;
              return (
                <TouchableOpacity onPress={() => setRole(item)} style={styles.tabButton}>
                  <Text style={[styles.tabText, active && styles.activeTabText]}>
                    {item === "All" ? "All" : rolePlural(item)}
                  </Text>
                  <View style={[styles.tabIndicator, active && styles.tabIndicatorActive]} />
                </TouchableOpacity>
              );
            }}
          />
        </View>
      )}

      {isLoading ? (
        <View style={styles.listContent}>
          {Array.from({ length: 5 }).map((_, i) => (
            <AuthorCardSkeleton key={i} />
          ))}
        </View>
      ) : (
        <FlatList
          data={authors}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          onRefresh={() => refetch()}
          refreshing={isRefetching && !isFetchingNextPage}
          onEndReached={() => hasNextPage && !isFetchingNextPage && fetchNextPage()}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            isFetchingNextPage ? <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 16 }} /> : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="people-outline" size={40} color={COLORS.textMuted} />
              <Text style={styles.emptyText}>
                {isError
                  ? "Couldn't load authors. Pull down to try again."
                  : search
                    ? `No authors match "${search}".`
                    : "No authors yet. Authors appear here when their books are up for sale."}
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
};

export default AuthorListScreen;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    marginBottom: SPACING.md,
  },
  titleSection: { paddingHorizontal: SPACING.lg, marginBottom: SPACING.lg },
  titlePrefix: { fontSize: rem(0.9375), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted, marginBottom: 2 },
  titleMain: { fontSize: rem(1.5), fontFamily: FONTS.montserrat.bold, color: COLORS.primary },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.lg,
    paddingHorizontal: SPACING.md,
    height: rem(2.75),
    borderRadius: rem(1.375),
    backgroundColor: COLORS.grayLight,
  },
  searchInput: { flex: 1, fontFamily: FONTS.manrope.medium, fontSize: rem(0.9375), color: COLORS.text, padding: 0 },
  tabsContainer: { marginBottom: SPACING.lg },
  tabsContent: { paddingHorizontal: SPACING.lg, gap: SPACING.lg },
  tabButton: { alignItems: "center", paddingBottom: 6 },
  tabText: { fontSize: rem(0.9375), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted },
  activeTabText: { fontFamily: FONTS.montserrat.bold, color: COLORS.black },
  tabIndicator: { position: "absolute", bottom: 0, height: 2.5, width: "100%", borderRadius: 2 },
  tabIndicatorActive: { backgroundColor: COLORS.black },
  listContent: { paddingHorizontal: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.lg },
  row: { flexDirection: "row", alignItems: "center" },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    marginRight: SPACING.md,
    backgroundColor: COLORS.grayLight,
  },
  initialsAvatar: { backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  initialsText: { fontSize: rem(1.1), fontFamily: FONTS.montserrat.bold, color: COLORS.white, letterSpacing: 0.5 },
  rowText: { flex: 1 },
  name: { fontSize: rem(1), fontFamily: FONTS.montserrat.bold, color: COLORS.black, marginBottom: 3 },
  bio: { fontSize: rem(0.8125), fontFamily: FONTS.manrope.medium, color: COLORS.textMuted, lineHeight: rem(1.15) },
  empty: { alignItems: "center", marginTop: 60, gap: 10, paddingHorizontal: SPACING.xl },
  emptyText: { fontFamily: FONTS.manrope.medium, color: COLORS.textMuted, textAlign: "center" },
});
